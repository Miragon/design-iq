/**
 * A person's Refresh of their overview (GET /api/repos?refresh, src/http/api.ts) over
 * real HTTP, the real registry and the real access cache: it lists the connections
 * again unless a listing ran within the last minute, and drops that person's answers
 * at most once per 5 minutes per person; in between it answers from what is known, and
 * asks about a repository a listing added. A Refresh in a loop asked the git host about
 * every connected repository each time, and any signed-in person could use up the
 * installation's quota for everyone.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";

import type { RepoInfo } from "@designiq/contracts/live-host";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import type { ConnectionSnapshot, RepoConnectionSource } from "../src/ports/connection-source.ts";
import type { GitProvider } from "../src/ports/git-provider.ts";
import { AccessCache, REFRESH_EVERY_MS } from "../src/repos/access.ts";
import { REFRESH_SYNC_MS, RepoRegistry } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const NAMES = Array.from({ length: 12 }, (_, i) => `acme/repo-${String(i).padStart(2, "0")}`);
/** a repository added on the git host later in the test, which petra may write */
const ADDED = "acme/repo-added";
const counts = { listings: 0, checks: 0 };
const source: RepoConnectionSource = {
  id: "github-app",
  canEnumerate: true,
  async listConnectedRepos(): Promise<ConnectionSnapshot> {
    counts.listings++;
    return {
      repos: NAMES.map((fullName, i) => ({
        fullName,
        defaultBranch: "main",
        private: true,
        avatarUrl: null,
        connectionRef: 1,
        providerId: i + 1,
      })),
      knownRefs: new Set([1]),
      enumeratedRefs: new Set([1]),
      suspendedRefs: new Set(),
    };
  },
  async checkUserPermission(_ref, login, repo) {
    counts.checks++;
    return login.toLowerCase() === "petra" && (repo === NAMES[0] || repo === ADDED) ? "write" : "none";
  },
  cloneToken: async () => undefined,
  connectUrl: () => undefined,
  verifyWebhook: () => undefined,
};

let base = "";
const as: Record<"petra" | "petraMcp" | "omar", Record<string, string>> = { petra: {}, petraMcp: {}, omar: {} };
const cleanups: Array<() => unknown> = [];
let clock = Date.now();
const realNow = Date.now;

before(async () => {
  // the 5 minutes and the minute read the clock the test moves
  Date.now = () => clock;
  cleanups.push(() => (Date.now = realNow));
  const db = new DatabaseSync(":memory:");
  const registry = new RepoRegistry(db, source, undefined);
  await registry.sync();
  const access = new AccessCache(source);
  const sessions = new SessionStore(db);
  for (const [key, login] of [
    ["petra", "petra"],
    ["petraMcp", "Petra"],
    ["omar", "omar"],
  ] as const) {
    as[key] = {
      authorization: `Bearer ${sessions.create({ login, name: login, avatarUrl: null, provider: "oidc" }).id}`,
    };
  }
  const ws = tempDir("designiq-refresh-");
  const opts: ApiOptions = {
    webDist: tempDir("designiq-webdist-"),
    publicUrl: "http://live.test",
    github: {} as GitProvider,
    sessions,
    registry,
    workspaces: {
      ensure: async () => ws,
      dir: () => `${ws}/none`,
      changedPaths: async () => [],
      changedFiles: async () => [],
    } as unknown as ApiOptions["workspaces"],
    access,
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: () => {
      throw new Error("no rooms here");
    },
    maxDocBytes: 8_000_000,
  };
  const httpServer = startApi(0, opts);
  cleanups.push(() => new Promise((r) => httpServer.close(r)));
  await new Promise<void>((r) => httpServer.once("listening", r));
  base = `http://127.0.0.1:${(httpServer.address() as { port: number }).port}`;
});
after(async () => {
  for (const c of cleanups.reverse()) await c();
});

const repos = async (headers: Record<string, string>, refresh = false): Promise<string[]> => {
  const res = await fetch(`${base}/api/repos${refresh ? "?refresh=1" : ""}`, { headers });
  assert.equal(res.status, 200);
  return ((await res.json()) as RepoInfo[]).map((r) => r.fullName);
};

test("a Refresh drops the person's answers at most once per 5 minutes, and lists the connections again at most once a minute (review of the access cache)", async (t) => {
  t.mock.method(console, "log", () => {});
  assert.equal(REFRESH_EVERY_MS, 5 * 60_000);
  assert.equal(REFRESH_SYNC_MS, 60_000);
  // the overview: one check per connected repository
  assert.deepEqual(await repos(as.petra), [NAMES[0]]);
  assert.equal(counts.checks, NAMES.length);

  // the boot's listing is long past: her Refresh lists again and asks about every repository again
  clock += 2 * 60_000;
  let { listings, checks } = counts;
  assert.deepEqual(await repos(as.petra, true), [NAMES[0]]);
  assert.equal(counts.listings, listings + 1, "listed again");
  assert.equal(counts.checks, checks + NAMES.length, "her answers asked again");

  // a loop of Refreshes, from any session of hers: nothing more is asked or listed
  ({ listings, checks } = counts);
  for (let i = 0; i < 20; i++) await repos(i % 2 === 0 ? as.petra : as.petraMcp, true);
  assert.equal(counts.checks, checks, "within the 5 minutes her answers are what is known");
  assert.equal(counts.listings, listings);

  // another person's Refresh within the minute: their answers asked, the listing reused
  clock += 30_000;
  assert.deepEqual(await repos(as.omar, true), []);
  assert.equal(counts.checks, checks + NAMES.length, "omar's own answers");
  assert.equal(counts.listings, listings, "a listing ran within the minute");

  // 5 minutes after her Refresh: another one counts again
  clock += REFRESH_EVERY_MS - 30_000;
  ({ listings, checks } = counts);
  await repos(as.petraMcp, true);
  assert.equal(counts.listings, listings + 1);
  assert.equal(counts.checks, checks + NAMES.length);

  // a minute later, within her 5 minutes, a repository was added on the git host: her
  // Refresh lists the connections again, and the overview asks about the new one alone
  clock += REFRESH_SYNC_MS;
  NAMES.push(ADDED);
  ({ listings, checks } = counts);
  assert.deepEqual((await repos(as.petra, true)).sort(), [ADDED, NAMES[0]].sort());
  assert.equal(counts.listings, listings + 1, "the last listing is a minute old");
  assert.equal(counts.checks, checks + 1, "her other answers are younger than her last Refresh");
});
