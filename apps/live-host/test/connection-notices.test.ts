/**
 * What GET /api/me tells every signed-in person about the git connections
 * (src/application/connection-notices.ts): a listing that fails only once a listing
 * made the grace /healthz waits too after it began to fail failed again, so a blip or
 * a short rate limit alarms nobody, nor a failure that ended before the grace; a
 * refused GITLAB_TOKEN or GitHub App key at once, in its own words. And the registry
 * lists again when a failure's grace ends (src/repos/registry.ts keepFresh).
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { CONNECTION_GRACE_MS, connectionNotices, listingDegraded } from "../src/application/connection-notices.ts";
import type { RepoConnectionSource } from "../src/ports/connection-source.ts";
import { RepoRegistry } from "../src/repos/registry.ts";
import { virtualClock } from "./virtual-clock.ts";

const NOW = 1_800_000_000_000;
const CANNOT_REACH_GITHUB = /^designIQ cannot reach GitHub right now: repositories added there do not show up yet/;

test("a failing listing is told once a listing the grace /healthz waits after it began failed too, not before", () => {
  assert.equal(CONNECTION_GRACE_MS, 5 * 60_000);
  const listing = (ago: number) => [{ source: "github-app", since: NOW - ago }];
  assert.deepEqual(connectionNotices({ problems: listing(0), checkedAt: NOW }), [], "a blip: nobody is told");
  assert.deepEqual(connectionNotices({ problems: listing(CONNECTION_GRACE_MS - 1), checkedAt: NOW }), []);
  const lasting = connectionNotices({ problems: listing(CONNECTION_GRACE_MS), checkedAt: NOW });
  assert.equal(lasting.length, 1);
  assert.match(lasting[0]!, CANNOT_REACH_GITHUB);
  const gitlab = connectionNotices({
    problems: [{ source: "gitlab", since: NOW - CONNECTION_GRACE_MS }],
    checkedAt: NOW,
  });
  assert.match(gitlab[0]!, /^designIQ cannot reach GitLab right now/);
});

test("a refused token or key is told at once, and says it better than a failing listing", () => {
  const tokenProblem = "designIQ's connection to GitLab is broken: GitLab refused its access token.";
  const keyProblem = "designIQ's connection to GitHub is broken: GitHub refused the GitHub App's key.";
  const fresh = [
    { source: "gitlab", since: NOW },
    { source: "github-app", since: NOW },
  ];
  assert.deepEqual(connectionNotices({ problems: fresh, tokenProblem, keyProblem, checkedAt: NOW }), [
    tokenProblem,
    keyProblem,
  ]);
  assert.deepEqual(connectionNotices({ problems: [], tokenProblem, checkedAt: NOW }), [tokenProblem]);
  // the GitLab's listing fails for long, its token is fine: told; GitHub's key refused: no second line for GitHub
  const old = fresh.map((p) => ({ ...p, since: NOW - CONNECTION_GRACE_MS }));
  const notices = connectionNotices({ problems: old, keyProblem, checkedAt: NOW });
  assert.equal(notices.length, 2);
  assert.equal(notices[0], keyProblem);
  assert.match(notices[1]!, /^designIQ cannot reach GitLab right now/);
});

test("a failure that ended after the last listing but before its grace is told to nobody: the grace counts to the last listing, not to now (review of the access cache)", () => {
  // the listings after a failure: 0, 30, 90 and 210 s; GitHub recovered at 250 s, and at
  // 310 s (now) the last listing (210 s) is still the failed one
  const since = Date.now() - 310_000;
  const problems = [{ source: "github-app", since }];
  assert.deepEqual(
    connectionNotices({ problems, checkedAt: since + 210_000 }),
    [],
    "the listing at 210 s is in the grace",
  );
  assert.equal(listingDegraded(problems[0]!, since + 210_000), false, "nor does /healthz count it");
  // the listing at the grace's end still fails: told, and counted
  assert.equal(connectionNotices({ problems, checkedAt: since + CONNECTION_GRACE_MS }).length, 1);
  assert.equal(listingDegraded(problems[0]!, since + CONNECTION_GRACE_MS), true);
});

test("keepFresh lists again when a failure's grace ends, between its doubling retries", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  // the waits are a virtual clock's (test/virtual-clock.ts): exact, whatever the load
  const clock = virtualClock(t);
  let failing = true;
  const source = {
    id: "github-app",
    canEnumerate: true,
    listConnectedRepos: async () => {
      if (failing) throw new Error("GitHub 502");
      return { repos: [], knownRefs: new Set(), enumeratedRefs: new Set(), suspendedRefs: new Set() };
    },
  } as unknown as RepoConnectionSource;
  // the failure fails the whole sync of a source without fixedRefs: noted as the source's problem
  const registry = new RepoRegistry(new DatabaseSync(":memory:"), source, undefined, { coalesceMs: 0 });
  await registry.sync().catch(() => undefined);
  const since = registry.syncHealth().problems[0]?.since;
  assert.ok(since !== undefined, "the failed listing is a problem");
  const listings: number[] = [];
  const original = registry.requestSync.bind(registry);
  registry.requestSync = (force, trailing, within) => {
    listings.push(Date.now() - since);
    return original(force, trailing, within);
  };
  // retries after 1 s, then 2 s (at 3 s); the grace ends at 1.5 s: a listing 1 s after
  // it (GRACE_SLACK_MS of src/repos/registry.ts), as a real timer may fire a little early
  // and a listing made inside the grace must not count as what the grace tells
  const stop = registry.keepFresh(60_000, 1_000, 1_500);
  t.after(stop);
  await clock.advance(3_200);
  stop();
  assert.equal(listings.length, 2, `listings at ${listings.join(", ")} ms`);
  assert.equal(listings[0], 1_000, "the first retry after 1 s");
  assert.equal(listings[1], 2_500, "then one 1 s after the grace ended, before the doubled retry at 3 s");
  const health = registry.syncHealth();
  assert.ok(listingDegraded(health.problems[0]!, health.at, 1_500), "that listing still failed: it counts");
  failing = false;
});
