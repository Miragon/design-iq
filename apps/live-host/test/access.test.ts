/**
 * AccessCache authorization logic (ADR 0001 — the one path since ADR 0007):
 * pure unit test with fakes. Proves: the app-side installation-token check is
 * the only path; a repository nobody can vouch for is closed; source errors
 * reuse the last known answer instead of locking users out; denials are
 * cached, errors are not.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Session } from "../src/adapters/sqlite/sessions.ts";
import {
  DefiniteDenial,
  PlatformCredentialRefused,
  type RepoConnectionSource,
  type RepoPermission,
} from "../src/ports/connection-source.ts";
import { AccessCache } from "../src/repos/access.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const session = (login = "petra"): Session => ({
  id: `sess-${login}`,
  user: { login, name: login, avatarUrl: null, provider: "oidc" },
  createdAt: Date.now(),
});
const repo = (fullName = "acme/processes", installationId: number | null = 1): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: true,
  avatarUrl: null,
  installationId,
  suspended: false,
});

const baseSource = {
  id: "github-app",
  canEnumerate: true,
  listConnectedRepos: async () => ({
    repos: [],
    knownRefs: new Set<number>(),
    enumeratedRefs: new Set<number>(),
    suspendedRefs: new Set<number>(),
  }),
  cloneToken: async () => undefined,
  connectUrl: () => undefined,
  verifyWebhook: () => undefined,
};

function fakeSource(
  fn: (ref: number, user: string, repo: string) => Promise<RepoPermission>,
): RepoConnectionSource & { calls: number } {
  const s = {
    ...baseSource,
    calls: 0,
    async checkUserPermission(ref: number, user: string, r: string) {
      this.calls++;
      return fn(ref, user, r);
    },
  };
  return s as unknown as RepoConnectionSource & { calls: number };
}

test("app-side path grants write for write/admin/maintain, denies read/none", async () => {
  for (const [perm, expected] of [
    ["admin", true],
    ["write", true],
    ["maintain", true],
    ["read", false],
    ["none", false],
  ] as const) {
    const source = fakeSource(async () => perm);
    const cache = new AccessCache(source);
    assert.equal(await cache.canWrite(session(), repo()), expected, `perm ${perm}`);
    assert.equal(source.calls, 1);
  }
});

test("result is cached: a second call does not re-hit the source", async () => {
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  const r = repo();
  await cache.canWrite(session(), r);
  await cache.canWrite(session(), r);
  assert.equal(source.calls, 1, "second call served from cache");
});

test("app-side error reuses the last known answer, does not cache the error", async () => {
  let fail = false;
  const source = fakeSource(async () => {
    if (fail) throw new Error("GitHub 503");
    return "write";
  });
  const cache = new AccessCache(source);
  const r = repo();
  const s = session();
  assert.equal(await cache.canWrite(s, r), true); // primes the cache (write)
  fail = true;
  cache.invalidate(); // drop the cache so the next call must call the source (which now errors)
  assert.equal(await cache.canWrite(s, r), false, "no prior answer after invalidate + error → deny, not cached");
  assert.equal(await cache.canWrite(s, r), false);
  assert.equal(source.calls, 3, "an error is never cached — every call asks again");
});

test("a refused platform credential is logged once per repository until the provider answers again; an outage at every check; neither is cached (review of combining security)", async (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void lines.push(args.join(" ")));
  let failure: Error | undefined = new PlatformCredentialRefused("GitLab refused GITLAB_TOKEN (401)");
  const source = fakeSource(async () => {
    if (failure) throw failure;
    return "write";
  });
  const cache = new AccessCache(source);
  const errored = (): string[] =>
    lines.flatMap((line) => /^app-side access check (\S+) for @\S+ errored/.exec(line)?.[1] ?? []);
  // each gated request asks for every repository (application/authz.ts): five people, two repositories, twice
  const people = ["petra", "max", "lena", "jonas", "mia"];
  for (let round = 0; round < 2; round++) {
    for (const login of people) {
      for (const name of ["acme/processes", "acme/decisions"]) {
        assert.equal(await cache.canWrite(session(login), repo(name)), false);
      }
    }
  }
  assert.equal(source.calls, 20, "never cached: every check asks again");
  assert.deepEqual(errored(), ["acme/processes", "acme/decisions"], "the adapter named the credential at ERROR");
  assert.match(lines[0]!, /further checks of acme\/processes are not logged until the provider answers again$/);

  // the provider answers for acme/processes: its refusal is over, the next one is named
  // again; acme/decisions (another provider's answer ends none of its refusal) stays quiet
  failure = undefined;
  assert.equal(await cache.canWrite(session("noah"), repo("acme/processes")), true);
  failure = new PlatformCredentialRefused("GitLab refused GITLAB_TOKEN (401)");
  for (const login of ["emma", "emil"]) {
    await cache.canWrite(session(login), repo("acme/processes"));
    await cache.canWrite(session(login), repo("acme/decisions"));
  }
  assert.deepEqual(errored(), ["acme/processes", "acme/decisions", "acme/processes"]);

  // a provider that does not answer (an outage) is still a line per check: each says what stood in
  failure = new Error("connect ETIMEDOUT");
  await cache.canWrite(session("emma"), repo("acme/processes"));
  await cache.canWrite(session("emil"), repo("acme/processes"));
  assert.equal(errored().length, 5);
});

test("nobody can vouch → closed: no source, a source without the check, a repo without an installation", async () => {
  assert.equal(await new AccessCache(undefined).canWrite(session(), repo()), false, "no connection source");
  const noCheck = new AccessCache(baseSource as unknown as RepoConnectionSource);
  assert.equal(await noCheck.canWrite(session(), repo()), false, "source cannot answer app-side");
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  assert.equal(await cache.canWrite(session(), repo("host/repo", null)), false, "static repo, no installation");
  assert.equal(source.calls, 0, "there is no user-token fallback to fall back to");
  assert.equal(await cache.canWrite(session(), repo("host/repo", null)), false, "the denial is cached");
});

test("concurrent checks for the same (session, repo) share one round trip (#212)", async () => {
  let release: (perm: RepoPermission) => void = () => {};
  const source = fakeSource(() => new Promise<RepoPermission>((resolve) => (release = resolve)));
  const cache = new AccessCache(source);
  const checks = [cache.canWrite(session(), repo()), cache.canWrite(session(), repo())];
  release("write");
  assert.deepEqual(await Promise.all(checks), [true, true]);
  assert.equal(source.calls, 1, "the second caller joined the first round trip");
  assert.equal(await cache.canWrite(session(), repo()), true);
  assert.equal(source.calls, 1, "…and its answer landed in the cache");
});

test("invalidate(sessionId) drops only that session's answers (the overview refresh, #212)", async () => {
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  await cache.canWrite(session("petra"), repo());
  await cache.canWrite(session("paul"), repo());
  assert.equal(source.calls, 2);
  cache.invalidate("sess-petra");
  await cache.canWrite(session("paul"), repo());
  assert.equal(source.calls, 2, "paul's answer stays cached");
  await cache.canWrite(session("petra"), repo());
  assert.equal(source.calls, 3, "petra asks the provider again");
});

test("a round trip that straddles invalidate() answers its caller but is not cached", async () => {
  let release: (perm: RepoPermission) => void = () => {};
  const source = fakeSource(() => new Promise<RepoPermission>((resolve) => (release = resolve)));
  const cache = new AccessCache(source);
  const before = cache.canWrite(session(), repo());
  cache.invalidate();
  release("write");
  assert.equal(await before, true);
  const after = cache.canWrite(session(), repo());
  assert.equal(source.calls, 2, "the pre-invalidate answer never reached the cache");
  release("read");
  assert.equal(await after, false);
});

test("invalidate(sessionId) discards only that session's in-flight round trips (#212)", async () => {
  const releases: Array<(perm: RepoPermission) => void> = [];
  const source = fakeSource(() => new Promise<RepoPermission>((resolve) => releases.push(resolve)));
  const cache = new AccessCache(source);
  const checks = [cache.canWrite(session("petra"), repo()), cache.canWrite(session("paul"), repo())];
  cache.invalidate("sess-petra");
  for (const release of releases) release("write");
  assert.deepEqual(await Promise.all(checks), [true, true]);
  assert.equal(await cache.canWrite(session("paul"), repo()), true);
  assert.equal(source.calls, 2, "paul's round trip straddled petra's refresh — its answer still landed");
  const again = cache.canWrite(session("petra"), repo());
  assert.equal(source.calls, 3, "petra's pre-refresh answer never reached the cache");
  releases[2]?.("write");
  assert.equal(await again, true);
});

test("a restart during a provider outage: the person's stored answer stands in, if at most a day old (review H20, M22)", async () => {
  const rows = new Map<string, { ok: boolean; at: number }>();
  const answers = {
    get: (user: string, r: string) => rows.get(`${user}|${r.toLowerCase()}`),
    set: (user: string, r: string, ok: boolean, at: number) => void rows.set(`${user}|${r.toLowerCase()}`, { ok, at }),
  };
  // before the restart: the provider answers, the answer is stored per person
  const before = new AccessCache(
    fakeSource(async () => "write"),
    answers,
  );
  assert.equal(await before.canWrite(session("petra"), repo()), true);
  assert.deepEqual([...rows.keys()], ["oidc:petra|acme/processes"]);

  // after it: the provider is down, nothing is in memory
  const down = fakeSource(async () => {
    throw new Error("connect ETIMEDOUT");
  });
  const after = new AccessCache(down, answers);
  assert.equal(await after.canWrite({ ...session("petra"), id: "sess-new" }, repo()), true, "the stored answer");
  assert.equal(await after.canWrite(session("max"), repo()), false, "no answer stored for this person");
  // a day and more old: no longer trusted
  rows.set("oidc:petra|acme/processes", { ok: true, at: Date.now() - 25 * 60 * 60_000 });
  assert.equal(await new AccessCache(down, answers).canWrite(session("petra"), repo()), false);
  // a stored denial stays one
  rows.set("oidc:petra|acme/processes", { ok: false, at: Date.now() });
  assert.equal(await new AccessCache(down, answers).canWrite(session("petra"), repo()), false);
});

test("a definite no from the provider (installation gone, token revoked) beats every earlier grant (review of H20)", async () => {
  const rows = new Map<string, { ok: boolean; at: number }>();
  const answers = {
    get: (user: string, r: string) => rows.get(`${user}|${r.toLowerCase()}`),
    set: (user: string, r: string, ok: boolean, at: number) => void rows.set(`${user}|${r.toLowerCase()}`, { ok, at }),
  };
  rows.set("oidc:petra|acme/processes", { ok: true, at: Date.now() });
  const gone = fakeSource(async () => {
    throw new DefiniteDenial("installation 1: 404");
  });
  const cache = new AccessCache(gone, answers);
  assert.equal(await cache.canWrite(session("petra"), repo()), false);
  assert.deepEqual(rows.get("oidc:petra|acme/processes")?.ok, false, "the no is what is kept");
});

test("revoked (an open connection's re-check): only a definite no; a provider that cannot answer revokes nothing (review H24)", async () => {
  let answer: RepoPermission | "error" | "gone" = "write";
  const source = fakeSource(async () => {
    if (answer === "error") throw new Error("GitHub 503");
    if (answer === "gone") throw new DefiniteDenial("installation 1: 404");
    return answer;
  });
  const cache = new AccessCache(source);
  const s = session();
  const r = repo();
  assert.equal(await cache.revoked(s, r), false, "may write");

  // an outage with nothing known (the webhook's invalidation dropped the cache): a join
  // is denied, an open connection is not ended
  answer = "error";
  cache.invalidate();
  assert.equal(await cache.canWrite(s, r), false);
  assert.equal(await cache.revoked(s, r), false);

  // the provider says no: read, or the installation is gone
  answer = "read";
  assert.equal(await cache.revoked(s, r), true);
  answer = "error";
  assert.equal(await cache.revoked(s, r), true, "cached for its TTL");
  cache.invalidate();
  assert.equal(await cache.revoked(s, r), false, "after an invalidation an outage knows nothing again");
  answer = "gone";
  assert.equal(await cache.revoked(s, r), true);
  // a repository with no installation (disconnected): nobody writes it
  assert.equal(await cache.revoked(s, repo("host/repo", null)), true);
});

test("an invalidation is heard by whoever checks the open connections again, with its session id", () => {
  const cache = new AccessCache(fakeSource(async () => "write"));
  const heard: Array<string | undefined> = [];
  const off = cache.onInvalidate((sessionId) => heard.push(sessionId));
  cache.invalidate();
  cache.invalidate("sess-petra");
  off();
  cache.invalidate();
  assert.deepEqual(heard, [undefined, "sess-petra"]);
});

test("sweep: the answers of ended sessions go, so the cache does not grow for good (review L43)", async () => {
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  await cache.canWrite(session("petra"), repo());
  await cache.canWrite(session("max"), repo());
  const later = Date.now() + 13 * 60 * 60_000;
  assert.equal(cache.sweep(12 * 60 * 60_000, Date.now()), 0, "an answer of a live session stays");
  assert.equal(cache.sweep(12 * 60 * 60_000, later), 2);
  await cache.canWrite(session("petra"), repo());
  assert.equal(source.calls, 3, "swept: the next check asks the provider again");
});

test("knowsOf: a writer and a reader at the provider know the repository; no access, no installation, an outage do not (finding 17)", async () => {
  const levels: Record<string, RepoPermission> = { wanda: "write", rita: "read", nora: "none" };
  const cache = new AccessCache(fakeSource(async (_ref, user) => levels[user] ?? "none"));
  assert.equal(await cache.knowsOf(session("wanda"), repo()), true);
  assert.equal(await cache.canWrite(session("rita"), repo()), false);
  assert.equal(await cache.knowsOf(session("rita"), repo()), true, "a reader hears why it does not open");
  assert.equal(await cache.knowsOf(session("nora"), repo()), false, "no access: as if it were not connected");
  assert.equal(
    await cache.knowsOf(session("rita"), repo("acme/other", null)),
    false,
    "nobody can vouch: nothing shown",
  );

  const gone = new AccessCache(
    fakeSource(async () => {
      throw new DefiniteDenial("installation removed");
    }),
  );
  assert.equal(await gone.knowsOf(session("rita"), repo()), false);
  const down = new AccessCache(
    fakeSource(async () => {
      throw new Error("provider unreachable");
    }),
  );
  assert.equal(await down.knowsOf(session("rita"), repo()), false, "an outage with nothing known shows nothing");
});
