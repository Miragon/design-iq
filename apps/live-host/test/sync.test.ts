/**
 * Sync-to-default use-case (src/application/sync.ts) — the two safety gates and
 * the lineage invalidation, against injected fakes (no git). The git mechanics
 * of resetToDefault are covered separately in workspaces.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { type SyncDeps, syncRepo } from "../src/application/sync.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { ChangesMovedError } from "../src/repos/workspaces.ts";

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

test("syncRepo: more to discard than the person confirmed is a 409; the kept ref comes back on success", async () => {
  const { deps: d } = deps({
    workspaces: {
      isHostRepo: () => false,
      ensure: async () => "/ws",
      resetToDefault: async (_repo, opts) => {
        const now = ["processes/order.bpmn", "processes/new.bpmn"];
        if (opts?.expected && now.some((p) => !opts.expected!.includes(p))) throw new ChangesMovedError(now);
        return { changed: now, kept: "refs/designiq/discarded/2026-11-28T10-00-00-000Z" };
      },
    },
  });
  await assert.rejects(
    () => syncRepo(d, REPO, "petra", ["processes/order.bpmn"]),
    (e: AppError) => e.code === "sync/changes-moved" && e.status === 409 && /processes\/new\.bpmn/.test(e.message),
  );
  const ok = await syncRepo(d, REPO, "petra", ["processes/new.bpmn", "processes/order.bpmn"]);
  assert.equal(ok.kept, "refs/designiq/discarded/2026-11-28T10-00-00-000Z");
});
