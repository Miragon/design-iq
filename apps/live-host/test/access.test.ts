/**
 * AccessCache authorization logic (ADR 0001 — the one path since ADR 0007):
 * pure unit test with fakes. Proves: the app-side installation-token check is
 * the only path; a repository nobody can vouch for is closed; source errors
 * reuse the last known answer instead of locking users out; denials are
 * cached, errors are not; an answer is the person's (every input the provider is
 * asked with), shared by every session of theirs.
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
import { AccessCache, MAX_CHECK_MS, REFRESH_EVERY_MS, UNMEASURED_CHECK_MS } from "../src/repos/access.ts";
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

test("a refused platform credential is logged once per connection until the provider answers again; an outage at every check; neither is cached (review of combining security, review of the access cache)", async (t) => {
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
  // each overview asks for every repository: five people, two repositories of the GitLab and one of GitHub, twice
  const people = ["petra", "max", "lena", "jonas", "mia"];
  const gitlab = [repo("acme/processes", -1), repo("acme/decisions", -1)];
  const github = repo("initech/models", 1);
  for (let round = 0; round < 2; round++) {
    for (const login of people) {
      for (const r of [...gitlab, github]) assert.equal(await cache.canWrite(session(login), r), false);
    }
  }
  assert.equal(source.calls, 30, "never cached: every check asks again");
  assert.deepEqual(
    errored(),
    ["acme/processes", "initech/models"],
    "a line per connection; the adapter named the credential at ERROR",
  );
  assert.match(
    lines[0]!,
    /further checks of its connection's repositories are not logged until the provider answers again$/,
  );

  // the provider answers for the GitLab: its refusal is over, the next one is named
  // again; GitHub's (another provider's answer ends none of its refusal) stays quiet
  failure = undefined;
  assert.equal(await cache.canWrite(session("noah"), gitlab[1]!), true);
  failure = new PlatformCredentialRefused("GitLab refused GITLAB_TOKEN (401)");
  for (const login of ["emma", "emil"]) {
    for (const r of [...gitlab, github]) await cache.canWrite(session(login), r);
  }
  assert.deepEqual(errored(), ["acme/processes", "initech/models", "acme/processes"]);

  // a provider that does not answer (an outage) is still a line per check: each says what stood in
  failure = new Error("connect ETIMEDOUT");
  await cache.canWrite(session("emma"), gitlab[0]!);
  await cache.canWrite(session("emil"), gitlab[0]!);
  assert.equal(errored().length, 5);
});

test("a no that the person cannot even read the repository is kept for the hour, every other answer for 5 minutes; an invalidation drops it (review of the access cache)", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const levels: Record<string, RepoPermission> = { nora: "none", rita: "read", wanda: "write" };
  const asked: string[] = [];
  const cache = new AccessCache(
    fakeSource(async (_ref, user) => {
      asked.push(user);
      return levels[user] ?? "none";
    }),
  );
  const all = async (): Promise<void> => {
    for (const login of ["nora", "rita", "wanda"]) await cache.canWrite(session(login), repo());
  };
  await all();
  assert.deepEqual(asked.splice(0), ["nora", "rita", "wanda"]);
  t.mock.timers.tick(5 * 60_000);
  await all();
  assert.deepEqual(asked.splice(0), ["rita", "wanda"], "a reader and a writer are asked again after 5 minutes");
  assert.equal(cache.known(session("nora"), repo()), true);
  t.mock.timers.tick(55 * 60_000 - 1);
  await cache.canWrite(session("nora"), repo());
  assert.deepEqual(asked.splice(0), [], "within the hour nora's no stands");
  t.mock.timers.tick(1);
  await cache.canWrite(session("nora"), repo());
  assert.deepEqual(asked.splice(0), ["nora"], "after it she is asked again");
  // her Refresh (or a webhook) drops it at once
  cache.invalidate(session("nora"));
  levels.nora = "write";
  assert.equal(await cache.canWrite(session("nora"), repo()), true);
  // an error is not an answer to keep for long: the definite no of a gone installation keeps 5 minutes
  const gone = new AccessCache(
    fakeSource(async () => {
      throw new DefiniteDenial("installation 1: 404");
    }),
  );
  t.mock.method(console, "log", () => {});
  await gone.canWrite(session("petra"), repo());
  t.mock.timers.tick(5 * 60_000);
  assert.equal(gone.known(session("petra"), repo()), false);
});

test("mayRefresh: a person's Refresh drops their answers at most once per 5 minutes, from any session of theirs; another person's is their own (review of the access cache)", () => {
  const cache = new AccessCache(fakeSource(async () => "write"));
  const now = 1_800_000_000_000;
  assert.equal(cache.mayRefresh(session("petra"), now), true);
  const mcp: Session = { ...session("Petra"), id: "mcp-1" };
  assert.equal(cache.mayRefresh(mcp, now + 1_000), false, "her AI client's session too");
  assert.equal(cache.mayRefresh(session("paul"), now + 1_000), true, "paul's is his own");
  assert.equal(cache.mayRefresh(session("petra"), now + REFRESH_EVERY_MS - 1), false);
  assert.equal(cache.mayRefresh(session("petra"), now + REFRESH_EVERY_MS), true);
  assert.equal(REFRESH_EVERY_MS, 5 * 60_000);
});

test("checkTime: the slowest check lately of any connection a refusal could be about; one never timed counts as a second; none to ask, nothing (review of the access cache)", async (t) => {
  // each check takes its connection's latency on a clock of the test's own, as the
  // cache measures it: exact, whatever else the machine is doing
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const latency: Record<number, number> = { 1: 40, 2: 5 };
  const cache = new AccessCache(
    fakeSource(async (ref) => {
      clock += latency[ref]!;
      return "write";
    }),
  );
  const github = repo("acme/models", 1);
  const gitlab = repo("group/models", 2);
  const fallback = repo("host/repo", null);
  assert.equal(cache.checkTime([github, gitlab]), UNMEASURED_CHECK_MS, "never timed: a second");
  await cache.canWrite(session(), gitlab);
  assert.equal(cache.checkTime([github, gitlab]), UNMEASURED_CHECK_MS, "the GitLab's is known, GitHub's not");
  assert.equal(cache.checkTime([gitlab]), 5, "the GitLab alone");
  await cache.canWrite(session(), github);
  assert.equal(cache.checkTime([github, gitlab, fallback]), 40, "GitHub's, the slower");
  assert.equal(cache.checkTime([gitlab]), 5, "the GitLab alone still: its own checks only");
  assert.equal(cache.checkTime([fallback]), 0, "a repository without an installation asks nobody");
  assert.equal(new AccessCache(undefined).checkTime([github]), 0, "no source to ask");
});

test("checkTime counts a failed check's time too, a time-out's up to the longest a refusal waits (review of the access cache)", async (t) => {
  t.mock.method(console, "log", () => {});
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const cache = new AccessCache(
    fakeSource(async () => {
      clock += 20_000;
      throw new Error("The operation was aborted due to timeout");
    }),
  );
  await cache.canWrite(session(), repo());
  assert.equal(cache.checkTime([repo()]), 20_000, "a hidden repository's check on it waits for the time-out too");
  const longer = new AccessCache(
    fakeSource(async () => {
      clock += 45_000;
      return "none";
    }),
  );
  await longer.canWrite(session(), repo());
  assert.equal(longer.checkTime([repo()]), MAX_CHECK_MS);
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

test("concurrent checks for the same (person, repo) share one round trip (#212)", async () => {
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

test("invalidate(session) drops only that person's answers, those of every session of theirs (the overview refresh, #212)", async () => {
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  await cache.canWrite(session("petra"), repo());
  await cache.canWrite(session("paul"), repo());
  assert.equal(source.calls, 2);
  cache.invalidate(session("petra"));
  await cache.canWrite(session("paul"), repo());
  assert.equal(source.calls, 2, "paul's answer stays cached");
  await cache.canWrite({ ...session("petra"), id: "sess-petra-mcp" }, repo());
  assert.equal(source.calls, 3, "petra asks the provider again, from any of her sessions");
  await cache.canWrite(session("petra"), repo());
  assert.equal(source.calls, 3, "…once for all of them");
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

test("invalidate(session) discards only that person's in-flight round trips (#212)", async () => {
  const releases: Array<(perm: RepoPermission) => void> = [];
  const source = fakeSource(() => new Promise<RepoPermission>((resolve) => releases.push(resolve)));
  const cache = new AccessCache(source);
  const checks = [cache.canWrite(session("petra"), repo()), cache.canWrite(session("paul"), repo())];
  cache.invalidate(session("petra"));
  for (const release of releases) release("write");
  assert.deepEqual(await Promise.all(checks), [true, true]);
  assert.equal(await cache.canWrite(session("paul"), repo()), true);
  assert.equal(source.calls, 2, "paul's round trip straddled petra's refresh — its answer still landed");
  const again = cache.canWrite(session("petra"), repo());
  assert.equal(source.calls, 3, "petra's pre-refresh answer never reached the cache");
  releases[2]?.("write");
  assert.equal(await again, true);
});

test("one person's sessions share one answer and one round trip: a browser, an editor and AI clients, whatever their session ids (a refreshed token's new session too)", async () => {
  let release: (perm: RepoPermission) => void = () => {};
  const source = fakeSource(() => new Promise<RepoPermission>((resolve) => (release = resolve)));
  const cache = new AccessCache(source);
  const petra = (id: string, login = "petra"): Session => ({ ...session(login), id });
  // the browser and an AI client at once: one round trip
  const both = [cache.canWrite(petra("cookie-1"), repo()), cache.canWrite(petra("oidc:sub-1"), repo())];
  release("write");
  assert.deepEqual(await Promise.all(both), [true, true]);
  assert.equal(source.calls, 1, "the second session joined the first one's round trip");
  // an editor's session, an AI client's next session, the login in another case: cached
  for (const s of [petra("editor-2"), petra("mcp-3"), petra("refreshed-4", "Petra")]) {
    assert.equal(await cache.canWrite(s, repo()), true);
  }
  assert.equal(source.calls, 1, "every session of the person reads the one answer");
  assert.equal(cache.known(petra("mcp-5"), repo()), true);
  assert.equal(cache.known(session("paul"), repo()), false, "another person has no answer at hand");
  // another person, and another repository, ask for themselves
  const paul = cache.canWrite(session("paul"), repo());
  release("read");
  assert.equal(await paul, false);
  assert.equal(source.calls, 2);
});

test("the person is everything the provider is asked with: a GitLab user id or username that changed for the same login never reuses the old answer, in memory or in live.db (#481)", async () => {
  const rows = new Map<string, { ok: boolean; at: number }>();
  const answers = {
    get: (user: string, r: string) => rows.get(`${user}|${r.toLowerCase()}`),
    set: (user: string, r: string, ok: boolean, at: number) => void rows.set(`${user}|${r.toLowerCase()}`, { ok, at }),
  };
  // the GitLab id route: GitLab answers by the user id the session carries
  const levels = new Map<number | null | undefined, RepoPermission>([
    [7, "write"],
    [8, "none"],
  ]);
  const asked: Array<number | null | undefined> = [];
  const source = {
    ...baseSource,
    async checkUserPermission(_ref: number, _login: string, _repo: string, user?: Session["user"]) {
      asked.push(user?.gitlabId);
      return levels.get(user?.gitlabId) ?? "none";
    },
  } as unknown as RepoConnectionSource;
  const byId = (id: string, gitlabId: number | null): Session => ({
    id,
    user: { login: "oid-1", name: "Petra", avatarUrl: null, provider: "oidc", gitlabId },
    createdAt: Date.now(),
  });
  const cache = new AccessCache(source, answers);
  assert.equal(await cache.canWrite(byId("s1", 7), repo()), true);
  assert.equal(await cache.canWrite(byId("s2", 7), repo()), true, "the same id: the same person");
  assert.equal(await cache.canWrite(byId("s3", 8), repo()), false, "another GitLab user under the same login");
  assert.equal(await cache.canWrite(byId("s4", null), repo()), false, "a session without a GitLab id");
  assert.deepEqual(asked, [7, 8, null], "each identity asked once, none answered by another's answer");
  assert.deepEqual(
    [...rows.keys()].sort(),
    [
      "oidc:oid-1#gitlab-id=7|acme/processes",
      "oidc:oid-1#gitlab-id=8|acme/processes",
      "oidc:oid-1#gitlab-id=none|acme/processes",
    ],
    "each stored under its own key",
  );
  // a restart while GitLab cannot answer: only the identity's own stored answer stands in
  const down = new AccessCache(
    fakeSource(async () => {
      throw new Error("connect ETIMEDOUT");
    }),
    answers,
  );
  assert.equal(await down.canWrite(byId("s5", 7), repo()), true, "id 7's stored yes");
  assert.equal(await down.canWrite(byId("s6", 9), repo()), false, "id 9 has none: id 7's yes is not theirs");
  // the username route: another GitLab username under the same login is another person
  const byName = new AccessCache(
    fakeSource(async () => "write"),
    answers,
  );
  const named = (gitlabLogin: string | null): Session => ({
    id: "s7",
    user: { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc", gitlabLogin },
    createdAt: Date.now(),
  });
  await byName.canWrite(named("petra.gl"), repo());
  assert.equal(byName.known(named("Petra.GL"), repo()), true, "a username in another case: the same person");
  assert.equal(byName.known(named("other.gl"), repo()), false);
  assert.equal(byName.known(named(null), repo()), false);
  assert.equal(byName.known(session("petra"), repo()), false, "no GitLab claim at all: yet another key");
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

test("an invalidation is heard by whoever checks the open connections again, with the sessions it covers: every one of the person's", () => {
  const cache = new AccessCache(fakeSource(async () => "write"));
  const heard: Array<((s: Pick<Session, "user">) => boolean) | undefined> = [];
  const off = cache.onInvalidate((covers) => heard.push(covers));
  cache.invalidate();
  cache.invalidate(session("petra"));
  off();
  cache.invalidate();
  assert.equal(heard.length, 2);
  assert.equal(heard[0], undefined, "all of them");
  const covers = heard[1]!;
  const another: Session = { ...session("petra"), id: "another-session" };
  assert.equal(covers(another), true, "petra's other sessions too");
  assert.equal(covers(session("Petra")), true);
  assert.equal(covers(session("paul")), false);
});

test("sweep: the answers nobody asked for in a session's lifetime go, so the cache does not grow for good (review L43)", async () => {
  const source = fakeSource(async () => "write");
  const cache = new AccessCache(source);
  await cache.canWrite(session("petra"), repo());
  await cache.canWrite(session("max"), repo());
  const later = Date.now() + 13 * 60 * 60_000;
  assert.equal(cache.sweep(12 * 60 * 60_000, Date.now()), 0, "an answer asked for lately stays");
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

test("an overview refresh of one person re-checks the open connections of every session of theirs and nobody else's (live-grants.ts on the real cache)", async () => {
  const { LiveGrants } = await import("../src/application/live-grants.ts");
  const levels: Record<string, RepoPermission> = { bob: "write", alice: "write" };
  const asked: string[] = [];
  const cache = new AccessCache(
    fakeSource(async (_ref, user) => {
      asked.push(user);
      return levels[user] ?? "none";
    }),
  );
  const r = repo();
  const sessions = [session("bob"), { ...session("bob"), id: "sess-bob-editor" }, session("alice")];
  const grants = new LiveGrants({
    sessions: { get: (id) => sessions.find((s) => s.id === id) },
    access: cache,
    registry: { get: () => r },
    log: () => {},
  });
  const closed: string[] = [];
  for (const s of sessions) {
    const grant = grants.ofSession(s, r.fullName, `${r.fullName}/processes/a.bpmn`)!;
    grants.track(
      {
        messageAddress: grant.room,
        send: () => {},
        close: () => void closed.push(s.id),
        onClose: () => {},
      },
      grant,
    );
  }
  // the joins' answers, cached: bob asked once for both of his sessions
  for (const s of sessions) assert.equal(await cache.canWrite(s, r), true);
  assert.deepEqual(asked.sort(), ["alice", "bob"]);
  // bob's right is taken away; his refresh (in his browser) drops his answers
  levels.bob = "read";
  asked.length = 0;
  cache.invalidate(sessions[0]!);
  for (let i = 0; i < 20 && closed.length < 2; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(closed.sort(), ["sess-bob", "sess-bob-editor"], "both of bob's connections ended");
  assert.deepEqual(asked, ["bob"], "bob asked once for both, alice not at all");
  assert.equal(grants.size, 1, "alice's connection stays");
});
