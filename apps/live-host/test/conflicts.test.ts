/**
 * Conflict resolution use-case (src/application/conflicts.ts, #185) — the
 * gates and the lineage invalidation against injected fakes (no git). The git
 * mechanics of takeUpstream / keepWorkspace are covered in workspaces.test.ts.
 */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { type ConflictDeps, conflictVersions, resolveConflict } from "../src/application/conflicts.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};

/** one flagged file, nothing open — each test overrides what it probes */
function deps(over: Partial<ConflictDeps> = {}) {
  const calls: string[] = [];
  const dropped: string[] = [];
  const base: ConflictDeps = {
    workspaces: {
      ensure: async () => "/ws",
      conflicts: async () => ["processes/order.bpmn"],
      takeUpstream: async (_repo, path) => void calls.push(`main:${path}`),
      keepWorkspace: async (_repo, path) => void calls.push(`workspace:${path}`),
    },
    liveDocs: () => [],
    lineageFollowsFile: (repo, path) => dropped.push(`${repo.fullName}/${path}`),
  };
  return { deps: { ...base, ...over }, calls, dropped };
}

const rejectsWith = (code: string, status: number) => (e: unknown) => {
  assert.ok(e instanceof AppError);
  assert.equal(e.code, code);
  assert.equal(e.status, status);
  return true;
};

test("resolveConflict: keep main takes upstream's version of that one file and drops its lineage", async () => {
  const { deps: d, calls, dropped } = deps();
  const result = await resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "main" });
  assert.deepEqual(result, { path: "processes/order.bpmn", keep: "main" });
  assert.deepEqual(calls, ["main:processes/order.bpmn"]);
  assert.deepEqual(dropped, ["acme/models/processes/order.bpmn"], "the next open reseeds from main's version");
});

test("resolveConflict: keep workspace only clears the flag — no rewrite, no lineage drop", async () => {
  const { deps: d, calls, dropped } = deps();
  await resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "workspace" });
  assert.deepEqual(calls, ["workspace:processes/order.bpmn"]);
  assert.deepEqual(dropped, []);
});

test("resolveConflict: an unflagged path is a 404 — the flag list is the path-safety gate", async () => {
  const { deps: d, calls } = deps();
  for (const path of ["processes/other.bpmn", "../../etc/passwd"]) {
    await assert.rejects(resolveConflict(d, REPO, { path, keep: "main" }), rejectsWith("conflict/not-found", 404));
  }
  assert.deepEqual(calls, []);
});

test("resolveConflict: taking main's version of a file open in a live session is refused (409)", async () => {
  const { deps: d, calls } = deps({ liveDocs: () => ["acme/models/processes/order.bpmn"] });
  await assert.rejects(
    resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "main" }),
    rejectsWith("conflict/live-session", 409),
  );
  assert.deepEqual(calls, []);
  // keeping the workspace's version never rewrites the file — an open editor is fine
  await resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "workspace" });
  assert.deepEqual(calls, ["workspace:processes/order.bpmn"]);
});

test("resolveConflict: what a retired room held goes into its lineage before main's version replaces the file", async () => {
  // an edit inside the store's debounce: a "main" that fails keeps it, one that goes through
  // takes main's file in on top of it, so a board that rejoins with it brings none back
  const room = "acme/models/processes/order.bpmn";
  const state = new Uint8Array([1, 2, 3]);
  for (const fails of [false, true]) {
    const events: string[] = [];
    const { deps: d } = deps({
      liveDocs: () => [room],
      previews: {
        attended: () => false,
        retire: async () => state,
        hold: () => () => undefined,
        saveLineage: (r, s) => void events.push(`saved:${r}:${s.length}`),
      },
      workspaces: {
        ensure: async () => "/ws",
        conflicts: async () => ["processes/order.bpmn"],
        takeUpstream: async () => {
          events.push("main");
          if (fails) throw new Error("git: index.lock exists");
        },
        keepWorkspace: async () => undefined,
      },
    });
    const done = resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "main" });
    if (fails) await assert.rejects(done, /index\.lock/);
    else await done;
    assert.deepEqual(events, [`saved:${room}:3`, "main"]);
  }
});

test("resolveConflict: main's version over a loaded room nobody is in retires it first, its loads held meanwhile", async () => {
  const events: string[] = [];
  const room = "acme/models/processes/order.bpmn";
  const {
    deps: d,
    calls,
    dropped,
  } = deps({
    liveDocs: () => [room],
    previews: {
      attended: () => false, // a room kept loaded while its store fails, or a board's preview
      retire: (r) => {
        events.push(`retire:${r}`);
        return undefined;
      },
      hold: (rooms) => {
        events.push(`hold:${rooms.join(",")}`);
        return () => void events.push("release");
      },
    },
  });
  await resolveConflict(d, REPO, { path: "processes/order.bpmn", keep: "main" });
  assert.deepEqual(events, [`hold:${room}`, `retire:${room}`, "release"]);
  assert.deepEqual(calls, ["main:processes/order.bpmn"]);
  assert.deepEqual(dropped, [room]);

  // a person in it: refused as before
  const open = deps({
    liveDocs: () => [room],
    previews: { attended: () => true, retire: () => undefined, hold: () => () => undefined },
  });
  await assert.rejects(
    resolveConflict(open.deps, REPO, { path: "processes/order.bpmn", keep: "main" }),
    rejectsWith("conflict/live-session", 409),
  );
  assert.deepEqual(open.calls, []);
});

test("resolveConflict: main's version over a room only the person asking has open closes their editor with it (acceptance: their own tab blocked it)", async () => {
  const events: string[] = [];
  const room = "acme/models/processes/order.bpmn";
  const previews = {
    attended: () => true,
    retire: (r: string) => {
      events.push(`retire:${r}`);
      return undefined;
    },
    hold: () => () => void events.push("release"),
  };
  const mine = deps({ liveDocs: () => [room], previews, openBy: () => ({ people: ["@petra"], onlyCaller: true }) });
  await resolveConflict(mine.deps, REPO, { path: "processes/order.bpmn", keep: "main" });
  assert.deepEqual(events, [`retire:${room}`, "release"]);
  assert.deepEqual(mine.calls, ["main:processes/order.bpmn"]);

  // a colleague in it too: refused, naming who
  const theirs = deps({
    liveDocs: () => [room],
    previews,
    openBy: () => ({ people: ["@petra", "Ana Example (@ana)"], onlyCaller: false }),
  });
  await assert.rejects(resolveConflict(theirs.deps, REPO, { path: "processes/order.bpmn", keep: "main" }), (e) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "conflict/live-session");
    assert.match(e.message, /open in a live editing session \(by @petra, Ana Example \(@ana\)\)/);
    assert.deepEqual(e.details, { people: ["@petra", "Ana Example (@ana)"] });
    return true;
  });
  assert.deepEqual(theirs.calls, []);
});

test("conflictVersions: both versions of a flagged file and who has it open; an unflagged path, or a link, reads nothing", async () => {
  const ws = tempDir("designiq-conflict-");
  mkdirSync(join(ws, "processes"));
  writeFileSync(join(ws, "processes", "order.bpmn"), "<bpmn>ours</bpmn>");
  // a file outside the workspace, in a folder of its own that the run removes
  const secret = join(tempDir("designiq-outside-"), "designiq-secret.txt");
  writeFileSync(secret, "secret");
  symlinkSync(secret, join(ws, "processes", "linked.bpmn"));
  const asked: string[] = [];
  const d = {
    ...deps().deps,
    workspaces: {
      ...deps().deps.workspaces,
      ensure: async () => ws,
      conflicts: async () => ["processes/order.bpmn", "processes/linked.bpmn"],
      fileAtCommit: async (_repo: ConnectedRepo, path: string, sha: string) => {
        asked.push(`${sha}:${path}`);
        return path === "processes/order.bpmn" ? "<bpmn>main's</bpmn>" : null;
      },
    },
    openBy: () => ({ people: ["Ana Example (@ana)"], onlyCaller: false }),
  };
  assert.deepEqual(await conflictVersions(d, REPO, "processes/order.bpmn"), {
    path: "processes/order.bpmn",
    main: "<bpmn>main's</bpmn>",
    workspace: "<bpmn>ours</bpmn>",
    openBy: ["Ana Example (@ana)"],
    openOnlyByYou: false,
  });
  assert.deepEqual(asked, ["origin/main:processes/order.bpmn"]);
  assert.equal((await conflictVersions(d, REPO, "processes/linked.bpmn")).workspace, null, "a link is not followed");
  await assert.rejects(conflictVersions(d, REPO, "../../etc/passwd"), rejectsWith("conflict/not-found", 404));
});
