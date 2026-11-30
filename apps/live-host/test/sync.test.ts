/**
 * Sync-to-default use-case (src/application/sync.ts) — the two safety gates and
 * the lineage invalidation, against injected fakes (no git). The git mechanics
 * of resetToDefault are covered separately in workspaces.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { type SyncDeps, syncPreview, syncRepo, unstoredPaths } from "../src/application/sync.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { ChangesMovedError, NotKeptError, ResetIncompleteError } from "../src/repos/workspaces.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};

/** deps that would happily reset — each test overrides one gate */
function deps(over: Partial<SyncDeps> = {}) {
  const calls = { ensure: 0, reset: 0 };
  const dropped: string[] = [];
  const base: SyncDeps = {
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => {
        calls.ensure++;
        return "/ws";
      },
      resetToDefault: async () => {
        calls.reset++;
        return { changed: ["processes/order.bpmn", "processes/sub/check-credit.bpmn"] };
      },
    },
    liveDocs: () => [],
    lineageFollowsFile: (repo, path) => dropped.push(`${repo.fullName}/${path}`),
  };
  return { deps: { ...base, ...over } as SyncDeps, calls, dropped };
}

test("syncRepo: happy path resets, drops each changed file's lineage, returns the wire shape", async () => {
  const { deps: d, calls, dropped } = deps();
  const result = await syncRepo(d, REPO);
  assert.deepEqual(result, {
    branch: "main",
    changed: ["processes/order.bpmn", "processes/sub/check-credit.bpmn"],
  });
  assert.equal(calls.ensure, 1, "provisions the checkout before resetting");
  assert.equal(calls.reset, 1);
  assert.deepEqual(
    dropped,
    ["acme/models/processes/order.bpmn", "acme/models/processes/sub/check-credit.bpmn"],
    "each reset file's room lineage is invalidated (repo-qualified room name)",
  );
});

test("syncRepo: the in-place host checkout is refused (422) before any git", async () => {
  const { deps: d, calls } = deps({
    workspaces: {
      isHostRepo: () => true,
      ensure: async () => "/ws",
      resetToDefault: async () => {
        throw new Error("must not run");
      },
    },
  });
  await assert.rejects(syncRepo(d, REPO), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "sync/host-repo");
    assert.equal(e.status, 422);
    return true;
  });
  assert.equal(calls.reset, 0);
});

test("syncRepo: a repo with an open live session is refused (409) — never races a reseed", async () => {
  const { deps: d, calls } = deps({
    // an open doc of THIS repo blocks; a foreign repo's session does not
    liveDocs: () => ["other/repo/processes/x.bpmn", "acme/models/processes/order.bpmn"],
  });
  await assert.rejects(syncRepo(d, REPO), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "sync/live-sessions");
    assert.equal(e.status, 409);
    return true;
  });
  assert.equal(calls.ensure, 0, "gated before provisioning");
  assert.equal(calls.reset, 0);
});

test("syncRepo: a foreign repo's live session does not block", async () => {
  const { deps: d, calls } = deps({ liveDocs: () => ["other/repo/processes/order.bpmn"] });
  await syncRepo(d, REPO);
  assert.equal(calls.reset, 1, "only THIS repo's sessions gate the reset");
});

test("syncRepo: a discarded model rename sends its todos back to the old id; decisions, moves and merged renames need nothing (#208)", async () => {
  const moves: Array<{ notation: string; from: string; to: string; file: string }> = [];
  const order: string[] = [];
  const { deps: base } = deps();
  const d: SyncDeps = {
    ...base,
    workspaces: {
      ...base.workspaces,
      renames: async () => {
        order.push("renames");
        return [
          { from: "processes/invoice-handling.bpmn", to: "processes/billing.bpmn" },
          { from: "processes/credit.dmn", to: "processes/credit-limit.dmn" },
          { from: "processes/tea.owm", to: "processes/tea-house.owm" },
          { from: "processes/order.bpmn", to: "processes/archive/order.bpmn" },
          // released and merged meanwhile — the reset keeps delivery.bpmn
          { from: "processes/shipping.bpmn", to: "processes/delivery.bpmn" },
        ];
      },
      resetToDefault: async () => {
        order.push("reset");
        // what the reset restores or removes — the merged rename is no change
        return {
          changed: [
            "processes/archive/order.bpmn",
            "processes/billing.bpmn",
            "processes/credit-limit.dmn",
            "processes/credit.dmn",
            "processes/invoice-handling.bpmn",
            "processes/order.bpmn",
            "processes/tea.owm",
          ],
        };
      },
    },
    todoJobs: {
      move: (_repo, from, to) =>
        void moves.push({ notation: from.notation, from: from.id, to: to.model, file: to.file }),
    },
  };
  await syncRepo(d, REPO, "petra");
  assert.deepEqual(order, ["renames", "reset"], "the journal is read BEFORE the reset clears it");
  assert.deepEqual(moves, [
    { notation: "bpmn", from: "billing", to: "invoice-handling", file: "processes/invoice-handling.bpmn" },
    { notation: "wardley", from: "tea-house", to: "tea", file: "processes/tea.owm" },
  ]);
});

test("syncRepo: a loaded room nobody is in is retired, its loads held until the reset is done; one a person is in still refuses", async () => {
  const events: string[] = [];
  const previews = {
    attended: (room: string) => room === "acme/models/processes/kai.bpmn",
    retire: (room: string) => {
      events.push(`retire:${room}`);
      return undefined;
    },
    hold: (rooms: string[]) => {
      events.push(`hold:${rooms.join(",")}`);
      return () => void events.push("release");
    },
  };
  // a room kept loaded while its store fails, nobody in it (and a board's preview alike)
  const held = "acme/models/processes/order.bpmn";
  // its change only in live.db (its file refused it): a file the reset leaves alone
  const fileRefused = "acme/models/processes/ship.bpmn";
  const { deps: d, calls } = deps({
    liveDocs: () => [held, fileRefused, "other/repo/processes/x.bpmn"],
    previews,
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async () => {
        events.push("reset");
        calls.reset++;
        return { changed: ["processes/order.bpmn"] };
      },
    },
    lineageFollowsFile: (_repo, path) => void events.push(`follows:${path}`),
  });
  await syncRepo(d, REPO);
  assert.deepEqual(events, [
    `hold:${held},${fileRefused}`,
    `retire:${held}`,
    `retire:${fileRefused}`,
    "reset",
    "follows:processes/order.bpmn",
    // its lineage takes the reset file in too, or the discarded change would come back
    "follows:processes/ship.bpmn",
    "release",
  ]);

  // Kai has a model open: refused, nothing retired
  events.length = 0;
  const open = deps({ liveDocs: () => [held, "acme/models/processes/kai.bpmn"], previews });
  await assert.rejects(syncRepo(open.deps, REPO), (e: unknown) => e instanceof AppError && e.status === 409);
  assert.deepEqual(events, []);
  assert.equal(open.calls.reset, 0);

  // a reset that fails still releases the held loads
  events.length = 0;
  const failing = deps({
    liveDocs: () => [held],
    previews,
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async () => {
        throw new Error("fetch failed");
      },
    },
  });
  await assert.rejects(syncRepo(failing.deps, REPO), /fetch failed/);
  assert.deepEqual(events, [`hold:${held}`, `retire:${held}`, "release"]);
});

test("syncRepo: what a retired room held goes into its lineage first; a reset that fails names what live.db refused", async () => {
  const kept = "acme/models/processes/order.bpmn";
  const refused = "acme/models/processes/ship.bpmn";
  const tooLarge = "acme/models/processes/big.bpmn";
  const events: string[] = [];
  const states: Record<string, Uint8Array> = {
    [kept]: new Uint8Array(4),
    [refused]: new Uint8Array(4),
    [tooLarge]: new Uint8Array(64),
  };
  let resetFails = false;
  const { deps: d } = deps({
    liveDocs: () => [kept, refused, tooLarge],
    maxDocBytes: 32,
    previews: {
      attended: () => false,
      retire: async (room) => states[room],
      hold: () => () => undefined,
      saveLineage: (room) => {
        if (room === refused) throw new Error("database is locked");
        events.push(`saved:${room}`);
      },
    },
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async () => {
        events.push("reset");
        if (resetFails) throw new Error("fetch failed");
        return { changed: [] };
      },
    },
    lineageFollowsFile: () => undefined,
  });
  const errors: string[] = [];
  const original = console.error;
  console.error = (line: unknown) => void errors.push(String(line));
  try {
    await syncRepo(d, REPO);
    assert.deepEqual(events, [`saved:${kept}`, "reset"], "kept before the reset, never past the size limit");
    assert.deepEqual(errors, [], "a reset that went through discarded them as confirmed");
    events.length = 0;
    resetFails = true;
    await assert.rejects(syncRepo(d, REPO), /fetch failed/);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? "", /failed after it closed .*ship\.bpmn.*big\.bpmn.*is lost/);
  assert.doesNotMatch(errors[0] ?? "", /order\.bpmn/, "the kept one is not lost");
});

test("syncRepo: a snapshot other than the one confirmed is a 409; no copy is a 503; the kept ref comes back", async () => {
  let fail: "copy" | undefined;
  const { deps: d } = deps({
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async (_repo, opts) => {
        if (opts?.token !== "tree-now") throw new ChangesMovedError(["processes/order.bpmn", "processes/new.bpmn"]);
        if (fail === "copy") throw new NotKeptError("disk full");
        return { changed: ["processes/order.bpmn"], kept: "refs/designiq/discarded/2026-11-28T10-00-00-000Z-ab12cd34" };
      },
    },
  });
  await assert.rejects(
    () => syncRepo(d, REPO, "petra", "tree-then"),
    (e: AppError) => e.code === "sync/changes-moved" && e.status === 409 && !/processes\//.test(e.message),
  );
  fail = "copy";
  await assert.rejects(
    () => syncRepo(d, REPO, "petra", "tree-now"),
    (e: AppError) => e.code === "sync/not-kept" && e.status === 503 && /nothing was discarded/.test(e.message),
  );
  fail = undefined;
  const ok = await syncRepo(d, REPO, "petra", "tree-now");
  assert.equal(ok.kept, "refs/designiq/discarded/2026-11-28T10-00-00-000Z-ab12cd34");
});

test("a change the host could not store is in no file: the confirmation lists it, and its token refuses one that starts failing after", async () => {
  const held = "acme/models/processes/order.bpmn";
  const failing = new Set([held]);
  const tokens: Array<string | undefined> = [];
  const previews = {
    attended: () => false,
    retire: () => undefined,
    hold: () => () => undefined,
  };
  const { deps: d } = deps({
    liveDocs: () => [held, "acme/models/processes/ship.bpmn", "other/repo/processes/order.bpmn"],
    previews,
    unstored: (room) => failing.has(room),
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async (_repo, opts) => {
        tokens.push(opts?.token);
        return { changed: [] };
      },
    },
  });
  // the checkout has nothing unreleased: without the room, no confirmation would be asked for
  const unstored = unstoredPaths(d, REPO);
  assert.deepEqual(unstored, ["processes/order.bpmn"]);
  const shown = syncPreview({ discard: [], token: "tree-1" }, unstored);
  assert.deepEqual(shown.discard, ["processes/order.bpmn"]);
  assert.match(shown.token, /^tree-1:[0-9a-f]{16}$/);

  // a second room starts failing after the person looked: not what they confirmed
  failing.add("acme/models/processes/ship.bpmn");
  await assert.rejects(
    () => syncRepo(d, REPO, "petra", shown.token),
    (e: AppError) => e.code === "sync/changes-moved" && e.status === 409,
  );
  assert.deepEqual(tokens, [], "nothing reset");

  // what they saw: the reset gets the checkout's snapshot alone
  failing.delete("acme/models/processes/ship.bpmn");
  await syncRepo(d, REPO, "petra", shown.token);
  assert.deepEqual(tokens, ["tree-1"]);

  // nothing unstored: the token is the snapshot as before (an older client's too)
  assert.deepEqual(syncPreview({ discard: ["processes/a.bpmn"], token: "tree-2" }, []), {
    discard: ["processes/a.bpmn"],
    token: "tree-2",
  });
  failing.clear();
  await syncRepo(d, REPO, "petra", "tree-2");
  assert.deepEqual(tokens, ["tree-1", "tree-2"]);
  // a token that names unstored rooms nobody has any more: refused
  await assert.rejects(
    () => syncRepo(d, REPO, "petra", shown.token),
    (e: AppError) => e.code === "sync/changes-moved",
  );
});

test("syncRepo: a person who opened a loaded room while the rooms before it were retired refuses the reset; what those held stays", async () => {
  const order = "acme/models/processes/order.bpmn";
  const ship = "acme/models/processes/ship.bpmn";
  const events: string[] = [];
  const attended = new Set<string>();
  const { deps: d, calls } = deps({
    liveDocs: () => [order, ship],
    previews: {
      attended: (room) => attended.has(room),
      retire: async (room) => {
        events.push(`retire:${room}`);
        // the retire waits for a store on its way: meanwhile someone opens the next model,
        // and Hocuspocus hands them its loaded room at once
        attended.add(ship);
        return new Uint8Array(4);
      },
      hold: () => () => void events.push("release"),
      saveLineage: (room) => void events.push(`saved:${room}`),
    },
    lineageFollowsFile: (_repo, path) => void events.push(`follows:${path}`),
  });
  await assert.rejects(syncRepo(d, REPO), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "sync/live-sessions");
    assert.equal(e.status, 409);
    return true;
  });
  assert.equal(calls.reset, 0, "nothing reset");
  // the room retired before is kept in live.db and loads from there once released; the one
  // the person is in was never retired
  assert.deepEqual(events, [`retire:${order}`, `saved:${order}`, "release"]);
});

test("syncRepo: a reset whose cleanup failed after git reset --hard: every reset file and retired room follows main's file, and the error says so", async () => {
  const order = "acme/models/processes/order.bpmn";
  const ship = "acme/models/processes/ship.bpmn";
  const followed: string[] = [];
  const moves: string[] = [];
  const { deps: d } = deps({
    liveDocs: () => [order, ship],
    previews: {
      attended: () => false,
      retire: async () => new Uint8Array(4),
      hold: () => () => undefined,
      saveLineage: () => undefined,
    },
    todoJobs: { move: (_repo, from, to) => void moves.push(`${to.file} <- ${from.id}`) },
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      renames: async () => [{ from: "processes/old.bpmn", to: "processes/new.bpmn" }],
      resetToDefault: async () => {
        throw new ResetIncompleteError(
          ["processes/order.bpmn", "processes/old.bpmn", "processes/new.bpmn"],
          undefined,
          "warning: failed to remove processes/drafts/a.bpmn: Permission denied",
        );
      },
    },
    lineageFollowsFile: (_repo, path) => void followed.push(path),
  });
  await assert.rejects(syncRepo(d, REPO, "petra"), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "sync/incomplete");
    assert.equal(e.status, 500);
    assert.equal(e.expose, true);
    assert.match(e.message, /files were reset to the default branch, but the cleanup after the reset failed/);
    assert.match(e.message, /Load the latest state again/);
    return true;
  });
  // the reset's files, then the retired room the reset did not touch: none writes its old state back
  assert.deepEqual(followed, [
    "processes/order.bpmn",
    "processes/old.bpmn",
    "processes/new.bpmn",
    "processes/ship.bpmn",
  ]);
  // the renamed model's old file is back: its todos went back with it
  assert.deepEqual(moves, ["processes/old.bpmn <- new"]);
});

test("syncRepo: a model opened while main was fetched refuses the reset right before it, after the fetch (review L20)", async () => {
  const live: string[] = [];
  let resetDone = false;
  const { deps: d } = deps({
    liveDocs: () => live,
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async (_repo, o) => {
        // the fetch took a while: a colleague opened a model meanwhile
        live.push("acme/models/processes/order.bpmn");
        o?.check?.();
        resetDone = true;
        return { changed: ["processes/order.bpmn"] };
      },
    },
  });
  await assert.rejects(syncRepo(d, REPO), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "sync/live-sessions");
    assert.equal(e.status, 409);
    return true;
  });
  assert.equal(resetDone, false, "nothing was reset under the new editor");
  // another repository's room, or a preview nobody is in, does not refuse it
  live.splice(0, live.length);
  const other = deps({
    liveDocs: () => live,
    previews: { attended: () => false, retire: () => undefined, hold: () => () => undefined },
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async (_repo, o) => {
        live.push("acme/other/processes/x.bpmn", "acme/models/processes/previewed.bpmn");
        o?.check?.();
        return { changed: [] };
      },
    },
  });
  assert.deepEqual(await syncRepo(other.deps, REPO), { branch: "main", changed: [] });
});
