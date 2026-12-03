/**
 * The repo gate of REST and MCP (src/application/authz.ts): a name that is not
 * connected and a connected repository the person cannot reach get the same answer
 * (finding 17), and after the same time (its review): from the request's start, as long
 * as the slowest connection's access checks take, whichever connection the hidden
 * repository is on, whatever was cached, and whatever else the person asks meanwhile.
 * A request let in waits for, and asks about, its own repository only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { GitLabTokenRefused } from "../src/adapters/gitlab/source.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { authorizeRepo } from "../src/application/authz.ts";
import type { RepoConnectionSource } from "../src/ports/connection-source.ts";
import { AccessCache, UNMEASURED_CHECK_MS } from "../src/repos/access.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const repo = (fullName: string, installationId = 1): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: true,
  avatarUrl: null,
  installationId,
  suspended: false,
});
const MODELS = repo("acme/models");
const SECRET = repo("acme/secret");
const person = (login: string): Session => ({
  id: `sess-${login}`,
  user: { login, name: login, avatarUrl: null, provider: "oidc" },
  createdAt: 0,
});
const NOBODY = person("nobody");

/** an access whose answers come when the test says, one round trip per repository, and a check time */
function slowProvider(rights: Record<string, boolean>, checkTime = 0) {
  const answers = new Map<string, Promise<boolean>>();
  const release = new Map<string, () => void>();
  const access = {
    canWrite: (_s: Session, r: ConnectedRepo): Promise<boolean> => {
      let answer = answers.get(r.fullName);
      if (!answer) {
        answer = new Promise<boolean>((resolve) => release.set(r.fullName, () => resolve(rights[r.fullName] ?? false)));
        answers.set(r.fullName, answer);
      }
      return answer;
    },
    checkTime: () => checkTime,
  };
  const registry = {
    get: (name: string) => [MODELS, SECRET].find((r) => r.fullName === name),
    list: () => [MODELS, SECRET],
  };
  const answer = (fullName: string) => release.get(fullName)?.();
  return { deps: { registry, access }, answer, asked: () => [...release.keys()].sort() };
}

/** whether `p` has settled after the event loop had its turn */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((r) => setImmediate(r));
  return done;
}

const notConnected = (name: string) => (e: unknown) =>
  e instanceof AppError && e.status === 404 && e.code === "repo/not-connected" && e.message.endsWith(name);

test("a name that is not connected asks the provider nothing and is refused once the slowest connection's check time has passed (review of finding 17)", async () => {
  const { deps, asked } = slowProvider({ "acme/models": true }, 80);
  const began = performance.now();
  await assert.rejects(authorizeRepo(deps, NOBODY, "acme/nope"), notConnected("acme/nope"));
  assert.ok(performance.now() - began >= 79, `waited ${performance.now() - began} ms`);
  assert.deepEqual(asked(), [], "no check of any repository");
});

test("a connected repository without access is refused once its own check is in and the same time has passed since the request began", async () => {
  const { deps, answer, asked } = slowProvider({ "acme/models": true }, 80);
  const began = performance.now();
  const hidden = authorizeRepo(deps, NOBODY, "acme/secret");
  assert.equal(await settled(hidden), false);
  assert.deepEqual(asked(), ["acme/secret"], "its own repository, and no other");
  answer("acme/secret");
  await assert.rejects(hidden, notConnected("acme/secret"));
  assert.ok(performance.now() - began >= 79, `waited ${performance.now() - began} ms`);
  assert.deepEqual(asked(), ["acme/secret"]);
});

test("a request let in waits for, and asks about, its own repository only", async () => {
  const { deps, answer, asked } = slowProvider({ "acme/models": true }, 10_000);
  const allowed = authorizeRepo(deps, NOBODY, "acme/models");
  answer("acme/models");
  assert.equal(await allowed, MODELS, "no refusal's wait");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(asked(), ["acme/models"], "no check of any other connected repository");
});

test("a provider that fails for one repository delays no refusal for good", async () => {
  const deps = {
    registry: { get: () => undefined, list: () => [MODELS, SECRET] },
    access: {
      canWrite: async (_s: Session, r: ConnectedRepo) => {
        if (r.fullName === SECRET.fullName) throw new Error("provider unreachable");
        return true;
      },
    },
  };
  await assert.rejects(authorizeRepo(deps, NOBODY, "acme/nope"), notConnected("acme/nope"));
});

test("a provider that cannot answer (GitLab refusing the platform's token): the hidden repository's refusal asks its own once, an unknown name's none, and the log says it could not be checked (review of the access cache)", async (t) => {
  const logs: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  // every permission check waits until the test lets GitLab refuse the token; the cache
  // keeps no answer of a check that could not be answered
  const asked: Array<{ repo: string; refuse: () => void }> = [];
  const source = {
    checkUserPermission: (_installation: number, _login: string, fullName: string) =>
      new Promise<never>((_resolve, reject) => {
        asked.push({ repo: fullName, refuse: () => reject(new GitLabTokenRefused("401 Unauthorized", null)) });
      }),
  } as unknown as RepoConnectionSource;
  const deps = {
    registry: {
      get: (name: string) => [MODELS, SECRET].find((r) => r.fullName === name),
      list: () => [MODELS, SECRET],
    },
    access: new AccessCache(source),
  };
  /** GitLab answers every check asked so far; the repositories they were about */
  const refuseAll = (): string[] => asked.splice(0).map((a) => (a.refuse(), a.repo));

  await assert.rejects(authorizeRepo(deps, NOBODY, "acme/nope"), notConnected("acme/nope"));
  assert.deepEqual(refuseAll(), [], "an unknown name asks nothing");

  const hidden = authorizeRepo(deps, NOBODY, "acme/secret");
  assert.deepEqual(refuseAll(), ["acme/secret"], "its own check, shared by the write check and knowsOf");
  await assert.rejects(hidden, notConnected("acme/secret"));
  assert.deepEqual(asked, [], "acme/secret was asked once, and nothing else");
  assert.ok(
    logs.includes(
      "@nobody's access to acme/secret could not be checked (the provider gave no answer): answered as a repository not connected",
    ),
    logs.join("\n"),
  );

  // a provider's no is told as one
  const said = new AccessCache({
    checkUserPermission: async () => "none",
  } as unknown as RepoConnectionSource);
  await assert.rejects(authorizeRepo({ ...deps, access: said }, NOBODY, "acme/secret"), notConnected("acme/secret"));
  assert.ok(logs.includes("@nobody has no access to acme/secret: answered as a repository not connected"));
});

/**
 * A provider behind the real AccessCache whose checks of each connection (installation)
 * take that connection's latency, and the registry of `blocks`: each a run of
 * repositories of one connection, in the registry's order.
 */
function timedHost(blocks: ReadonlyArray<{ owner: string; installation: number; latencyMs: number }>) {
  const latency = new Map(blocks.map((b) => [b.installation, b.latencyMs]));
  const sent: string[] = [];
  const source = {
    checkUserPermission: (installation: number, login: string, fullName: string) => {
      sent.push(fullName);
      const permission = login === "colleague" ? "write" : "none";
      return new Promise((resolve) => setTimeout(() => resolve(permission), latency.get(installation)));
    },
  } as unknown as RepoConnectionSource;
  const repos = blocks.flatMap((b) =>
    Array.from({ length: 10 }, (_, i) => repo(`${b.owner}/repo-${String(i).padStart(2, "0")}`, b.installation)),
  );
  const access = new AccessCache(source);
  const deps = {
    registry: { get: (name: string) => repos.find((r) => r.fullName === name), list: () => repos },
    access,
  };
  /** a colleague's overview: every repository read once, so each connection's checks are timed */
  const overview = async (): Promise<void> => {
    await Promise.all(repos.map((r) => access.canWrite(person("colleague"), r)));
  };
  /** one refusal of `name` for `who`: how long it took */
  const refusal = async (who: Session, name: string): Promise<number> => {
    const began = performance.now();
    await assert.rejects(authorizeRepo(deps, who, name), notConnected(name));
    return performance.now() - began;
  };
  return { deps, sent, overview, refusal };
}

const SLOW = 200;
const FAST = 20;
/** how far two refusals' times may lie apart: a timer's jitter on a busy machine, far below SLOW - FAST */
const TOLERANCE = 60;

test("both refusals take the same time when the connections differ in latency (GitHub beside a slower GitLab), whichever connection the hidden repository is on, cold and warm, in both orders of the registry (review of the access cache)", async (t) => {
  t.mock.method(console, "log", () => {});
  const orders = {
    "the slow connection first": [
      { owner: "a-org", installation: 1, latencyMs: SLOW },
      { owner: "z-group", installation: 2, latencyMs: FAST },
    ],
    "the fast connection first": [
      { owner: "a-org", installation: 1, latencyMs: FAST },
      { owner: "z-group", installation: 2, latencyMs: SLOW },
    ],
  };
  for (const [order, blocks] of Object.entries(orders)) {
    const host = timedHost(blocks);
    await host.overview();
    const times: Record<string, number> = {};
    times.unknown = await host.refusal(person("p1"), "a-org/no-such-repo");
    times["unknown, another name"] = await host.refusal(person("p2"), "m-team/models");
    times["hidden on a-org, cold"] = await host.refusal(person("p3"), "a-org/repo-03");
    times["hidden on z-group, cold"] = await host.refusal(person("p4"), "z-group/repo-03");
    times["hidden on a-org, warm"] = await host.refusal(person("p3"), "a-org/repo-03");
    times["hidden on z-group, warm"] = await host.refusal(person("p4"), "z-group/repo-03");
    const values = Object.values(times);
    const spread = Math.max(...values) - Math.min(...values);
    assert.ok(spread < TOLERANCE, `${order}: ${JSON.stringify(times)}`);
    assert.ok(Math.min(...values) >= SLOW - 1, `${order}: no refusal before the slow connection's time`);
  }
});

test("a connection not timed since the start: a hidden repository on it is refused no sooner than an unknown name, though its own check is far quicker (the wait is read at the request's start)", async (t) => {
  t.mock.method(console, "log", () => {});
  const blocks = [{ owner: "a-org", installation: 1, latencyMs: FAST }];
  // each on a host where nothing was asked yet
  const hidden = await timedHost(blocks).refusal(person("p1"), "a-org/repo-03");
  const unknown = await timedHost(blocks).refusal(person("p1"), "a-org/no-such-repo");
  // on one host: the unknown name first (it times nothing), then the hidden repository
  const host = timedHost(blocks);
  const unknownFirst = await host.refusal(person("p2"), "a-org/no-such-repo");
  const hiddenAfter = await host.refusal(person("p2"), "a-org/repo-03");
  const times = { hidden, unknown, unknownFirst, hiddenAfter };
  const values = Object.values(times);
  assert.ok(Math.max(...values) - Math.min(...values) < TOLERANCE, JSON.stringify(times));
  assert.ok(Math.min(...values) >= UNMEASURED_CHECK_MS - 1, `no refusal before a second: ${JSON.stringify(times)}`);
});

test("two refusals of the same person at once take the same time whether the first was a hidden repository or an unknown name (review of the access cache)", async (t) => {
  t.mock.method(console, "log", () => {});
  const LATENCY = 60;
  for (const count of [2, 10]) {
    const owner = `acme${count}`;
    const host = timedHost([{ owner, installation: 1, latencyMs: LATENCY }]);
    await host.overview();
    // a registry of `count` repositories
    const repos = host.deps.registry.list().slice(0, count);
    host.deps.registry.list = () => repos;
    /** a probe, and 2 ms later a random name from the same person: how long each took */
    const pair = async (who: Session, first: string): Promise<[number, number]> => {
      const a = host.refusal(who, first);
      await new Promise((resolve) => setTimeout(resolve, 2));
      const b = host.refusal(who, `${owner}/random-${who.user.login}`);
      return Promise.all([a, b]);
    };
    const hidden = await pair(person(`h${count}`), repos[count - 1]!.fullName);
    const unknown = await pair(person(`u${count}`), `${owner}/no-such-repo`);
    assert.ok(
      Math.abs(hidden[0] - unknown[0]) < TOLERANCE / 2 && Math.abs(hidden[1] - unknown[1]) < TOLERANCE / 2,
      `${count} repositories: after a hidden repository ${hidden.map(Math.round)} ms, after an unknown name ${unknown.map(Math.round)} ms`,
    );
  }
});
