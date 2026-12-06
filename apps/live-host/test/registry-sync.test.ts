/**
 * When the registry syncs with its connection source (src/repos/registry.ts), and what
 * it says when one cannot be listed. The acceptance run on a GitLab CE (2026-11-30)
 * found a project created 3 s after another missing for good: the webhook of the second
 * fell into the 10 s window of the first sync and was dropped, and nothing synced on its
 * own. A boot whose GitLab was unreachable said so in one INFO line and never tried again.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import type { ConnectionSnapshot, RepoConnectionSource } from "../src/ports/connection-source.ts";
import { RepoRegistry } from "../src/repos/registry.ts";
import { virtualClock } from "./virtual-clock.ts";

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** a source whose listing is what `projects` holds when it is asked, after `delayMs` (none: at once) */
function source(state: {
  projects: string[];
  fail?: string;
  delayMs?: number;
  listings: number;
}): RepoConnectionSource {
  return {
    id: "gitlab",
    canEnumerate: true,
    async listConnectedRepos(): Promise<ConnectionSnapshot> {
      state.listings++;
      const projects = [...state.projects];
      const fail = state.fail;
      if (state.delayMs) await settle(state.delayMs);
      if (fail) throw new Error(fail);
      return {
        repos: projects.map((fullName, i) => ({
          fullName,
          defaultBranch: "main",
          private: true,
          avatarUrl: null,
          connectionRef: -1,
          providerId: i + 1,
        })),
        knownRefs: new Set([-1]),
        enumeratedRefs: new Set([-1]),
        suspendedRefs: new Set(),
      };
    },
    cloneToken: async () => undefined,
    connectUrl: () => undefined,
    verifyWebhook: () => undefined,
  };
}

test("an authenticated event in the coalescing window gets one sync after it: a project created seconds after another is not missed", async (t) => {
  t.mock.method(console, "log", () => {});
  const state = { projects: ["acme/a"], listings: 0 };
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), source(state), undefined, { coalesceMs: 200 });
  await registry.requestSync(false, true);
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/a"],
  );
  // project b arrives 3 s later in the real run: within the window here
  state.projects.push("acme/b");
  const first = registry.requestSync(false, true);
  const second = registry.requestSync(false, true);
  // an unauthenticated trigger (/setup/installed) still reuses the window
  await registry.requestSync(false, false);
  assert.equal(state.listings, 1, "nothing lists before the window ends");
  await Promise.all([first, second]);
  assert.equal(state.listings, 2, "one trailing sync for both events");
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/a", "acme/b"],
  );
});

test("an authenticated event during a sync that already listed gets a sync after it", async (t) => {
  t.mock.method(console, "log", () => {});
  const state = { projects: ["acme/a"], listings: 0, delayMs: 80 };
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), source(state), undefined, { coalesceMs: 0 });
  const running = registry.requestSync(true);
  await settle(10);
  // created after the running sync asked GitLab
  state.projects.push("acme/late");
  await registry.requestSync(false, true);
  await running;
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/a", "acme/late"],
  );
  assert.equal(state.listings, 2);
});

test("a connection that cannot be listed: one ERROR line when it starts, the health says since when, a line when it lists again", async (t) => {
  const errors: string[] = [];
  const logs: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => void errors.push(args.join(" ")));
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  const state = { projects: ["acme/a"], listings: 0, fail: "fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE)" };
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), source(state), undefined);
  assert.deepEqual(registry.syncHealth(), { at: 0, problems: [] });
  await assert.rejects(registry.sync());
  await assert.rejects(registry.sync());
  const health = registry.syncHealth();
  assert.equal(health.problems.length, 1);
  assert.equal(health.problems[0]!.source, "gitlab");
  assert.match(health.problems[0]!.reason, /UNABLE_TO_VERIFY_LEAF_SIGNATURE/);
  assert.equal(errors.length, 1, "once, not at every try");
  assert.match(errors[0]!, /^registry sync: the repositories of gitlab could not be listed \(fetch failed/);
  state.fail = undefined as unknown as string;
  await registry.sync();
  assert.deepEqual(registry.syncHealth().problems, []);
  assert.ok(logs.includes("registry sync: gitlab lists again"));
});

test("a composed source's connection that failed to list is a problem of the sync, by its name", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  const composed: RepoConnectionSource = {
    ...source({ projects: [], listings: 0 }),
    id: "github-app+gitlab",
    listConnectedRepos: async () => ({
      repos: [],
      knownRefs: new Set([-1]),
      enumeratedRefs: new Set(),
      suspendedRefs: new Set(),
      failed: [{ source: "gitlab", reason: "GitLab /projects → 401 invalid_token" }],
    }),
  };
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), composed, undefined);
  await registry.sync();
  assert.deepEqual(
    registry.syncHealth().problems.map((p) => [p.source, p.reason]),
    [["gitlab", "GitLab /projects → 401 invalid_token"]],
  );
});

test("keepFresh: a sync every interval without any event, and a failed one tried again sooner, at doubling waits", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  // the waits are a virtual clock's (test/virtual-clock.ts): exact, whatever the load
  const clock = virtualClock(t);
  const state = { projects: ["acme/a"], listings: 0, fail: "down" as string | undefined };
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), source(state), undefined, { coalesceMs: 0 });
  await registry.sync().catch(() => undefined);
  const at: number[] = [];
  const start = Date.now();
  const listed = state.listings;
  const original = registry.requestSync.bind(registry);
  registry.requestSync = (force, trailing) => {
    at.push(Date.now() - start);
    return original(force, trailing);
  };
  const stop = registry.keepFresh(400, 40);
  t.after(stop);
  await clock.advance(200);
  // failing: after 40, then 80 ms later (doubling), then 160 ms later (at 280)
  assert.deepEqual(at, [40, 120], "the first retry after 40 ms, then after twice that");
  // it lists again (at 280): from now on every interval only
  state.fail = undefined;
  await clock.advance(400);
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/a"],
  );
  assert.deepEqual(at, [40, 120, 280], "the doubled retry listed");
  await clock.advance(250);
  assert.deepEqual(at, [40, 120, 280, 680], "no more retries once it lists: the next sync 400 ms after it");
  assert.ok(state.listings > listed);
  stop();
  await clock.advance(500);
  assert.equal(at.length, 4, "stopped");
});
