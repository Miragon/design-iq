/**
 * How many permission checks an hour of typical traffic sends GitHub, and what a burst
 * of GitHub's secondary rate limit does to the people who may write. Not part of the
 * test suite (test/*.test.ts): a measurement, run by hand.
 *
 *   node apps/live-host/test/load/permission-checks.ts [--repos 10,100]
 *
 * It drives the host's real access path (repos/access.ts AccessCache over the real
 * GitHub App source, adapters/github/app-source.ts) through the real entrances: the
 * REST and MCP gate (application/authz.ts), the room join (application/collab.ts), the
 * overview (application/overview.ts) and the open connections' re-checks
 * (application/live-grants.ts). GitHub is an in-process stub that counts every
 * collaborator-permission check. The clock is simulated (Date.now), so the hour runs in
 * seconds and every five-minute cache expiry happens as it would.
 *
 * Traffic: 30 people, each with a browser session and two MCP sessions (an AI client
 * each), writing three of the connected repositories. Per person and hour: 6 overview
 * loads (every 10 minutes), 12 room joins (every 5 minutes, at most two open at once),
 * 60 MCP tool calls per MCP session (every minute, each on one repository), one refused
 * request (half of them a name that is not connected, half a connected repository the
 * person may not write), and the open connections re-checked every 30 s.
 *
 * Burst: 10 repositories, everybody's answers known (an overview and a room each), then
 * GitHub answers every permission check for 3 minutes with 403 "You have exceeded a
 * secondary rate limit" and neither header, while the traffic goes on for 10 minutes.
 *
 * It uses only what the host had before 5.18.1 too, so the same file measures both.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";

// types only: erased, so no host module loads before the clock is set
import type { Session } from "../../src/adapters/sqlite/sessions.ts";
import type { ConnectedRepo } from "../../src/repos/registry.ts";
import type { TokenService } from "../../src/repos/token-minter.ts";

// the simulated clock, set before the host's modules load (some take Date.now once)
const START = Date.UTC(2026, 11, 1, 8, 0, 0);
let clock = START;
Date.now = () => clock;

const { createGitHubAppSource } = await import("../../src/adapters/github/app-source.ts");
const { LineageStore } = await import("../../src/adapters/sqlite/lineage-store.ts");
const { authorizeRepo } = await import("../../src/application/authz.ts");
const { makeCollabHooks } = await import("../../src/application/collab.ts");
const { LiveGrants } = await import("../../src/application/live-grants.ts");
const { listRepos } = await import("../../src/application/overview.ts");
const { DocSizeGuard } = await import("../../src/domain/doc-size-guard.ts");
const { AccessCache } = await import("../../src/repos/access.ts");

const MINUTE = 60_000;
const PEOPLE = 30;
const repoArg = process.argv.indexOf("--repos");
const REPO_COUNTS = (repoArg > 0 ? process.argv[repoArg + 1]! : "10,100").split(",").map(Number);
const SECONDARY = "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.";

// ── the stub GitHub ─────────────────────────────────────────────────────────
const stub = {
  checks: 0,
  limitedAnswers: 0,
  byKind: {} as Record<string, number>,
  kind: "setup",
  limited: (): boolean => false,
  writes: (_login: string, _repo: string): boolean => false,
};
const github = createServer((req, res) => {
  const m = /^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(req.url ?? "");
  if (!m) {
    res.writeHead(404).end();
    return;
  }
  stub.checks++;
  stub.byKind[stub.kind] = (stub.byKind[stub.kind] ?? 0) + 1;
  const json = (status: number, body: unknown): void =>
    void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (stub.limited()) {
    stub.limitedAnswers++;
    return json(403, { message: SECONDARY, documentation_url: "https://docs.github.com/rest/overview/rate-limits" });
  }
  if (stub.writes(decodeURIComponent(m[2]!), m[1]!)) return json(200, { permission: "write", role_name: "write" });
  return json(404, { message: "Not Found" });
});
await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
const API = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;

// every fetch the host sends, so a step waits for the checks it started in the background
let fetching = 0;
let fetchesStarted = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
  fetching++;
  fetchesStarted++;
  return realFetch(...args).finally(() => fetching--);
}) as typeof fetch;
/** until no check is on its way and none started for a few milliseconds */
async function idle(): Promise<void> {
  let quiet = 0;
  let seen = fetchesStarted;
  while (quiet < 4) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (fetching === 0 && fetchesStarted === seen) quiet++;
    else {
      quiet = 0;
      seen = fetchesStarted;
    }
  }
}

// the host's lines: counted, not printed
const lines = { pauses: 0, resumes: 0, errored: 0 };
console.log = (...args: unknown[]) => {
  const line = args.join(" ");
  if (line.startsWith("GitHub answers the permission checks")) lines.resumes++;
  if (/^app-side access check \S+ for @\S+ errored/.test(line)) lines.errored++;
};
console.warn = (...args: unknown[]) => {
  if (args.join(" ").startsWith("GitHub rate-limited the permission checks")) lines.pauses++;
};
const print = (text: string): void => void process.stdout.write(`${text}\n`);

/** a deterministic random number source */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── one host ────────────────────────────────────────────────────────────────
function host(repoCount: number) {
  const repos: ConnectedRepo[] = Array.from({ length: repoCount }, (_, i) => ({
    fullName: `acme/repo-${String(i).padStart(3, "0")}`,
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: 1,
    suspended: false,
  }));
  const people = Array.from({ length: PEOPLE }, (_, i) => {
    const login = `p${String(i).padStart(2, "0")}`;
    const mine = [0, 1, 2].map((k) => repos[(3 * i + k) % repoCount]!);
    let other = (3 * i + 5) % repoCount;
    while (mine.some((r) => r === repos[other])) other = (other + 1) % repoCount;
    const user = { login, name: login, avatarUrl: null, provider: "oidc" };
    const session = (id: string): Session => ({ id, user, createdAt: START });
    return {
      login,
      mine,
      notMine: repos[other]!,
      browser: session(`cookie-${login}`),
      mcp: [session(`mcp-a-${login}`), session(`mcp-b-${login}`)],
      open: [] as Array<() => void>,
    };
  });
  const writable = new Map(people.map((p) => [p.login, new Set(p.mine.map((r) => r.fullName))]));
  stub.writes = (login, repo) => writable.get(login)?.has(repo) ?? false;
  const stored = new Map<string, { ok: boolean; at: number }>();
  const source = createGitHubAppSource({
    apiUrl: API,
    baseUrl: API,
    tokens: { mint: async () => "stub-installation-token" } as unknown as TokenService,
  });
  const access = new AccessCache(source, {
    get: (user, repo) => stored.get(`${user}|${repo.toLowerCase()}`),
    set: (user, repo, ok, at) => void stored.set(`${user}|${repo.toLowerCase()}`, { ok, at }),
  });
  const registry = {
    list: () => repos,
    get: (name: string) => repos.find((r) => r.fullName.toLowerCase() === name.toLowerCase()),
  };
  const sessions = new Map(people.flatMap((p) => [p.browser, ...p.mcp].map((s) => [s.id, s] as const)));
  let ended = 0;
  const grants = new LiveGrants({
    sessions: { get: (id) => (id === undefined ? undefined : sessions.get(id)) },
    access,
    registry,
    now: () => clock,
    log: () => {},
  });
  const hooks = makeCollabHooks({
    lineage: new LineageStore(new DatabaseSync(":memory:"), "acme"),
    docGuard: new DocSizeGuard(8_000_000),
    maxDocBytes: 8_000_000,
    sessions: { get: (id) => (id === undefined ? undefined : sessions.get(id)) },
    access,
    registry,
    workspaces: { ensure: async () => "/nonexistent" },
    contentConfig: () => ({ processes: "processes" }),
    liveDocs: new Set<string>(),
    grants,
  });
  const overviewDeps = {
    registry,
    access,
    liveDocs: () => [],
    workspaces: {
      dir: () => "/nonexistent/designiq-load",
      changedPaths: async () => [],
      changedFiles: async () => [],
    },
  };
  let writerRefused = 0;
  const ops = {
    async overview(p: (typeof people)[number]): Promise<void> {
      await listRepos(overviewDeps, p.browser);
    },
    async join(p: (typeof people)[number], repo: ConnectedRepo, k: number): Promise<void> {
      const room = `${repo.fullName}/processes/p${k}.bpmn`;
      let ctx: { grant?: Parameters<typeof grants.track>[1] };
      try {
        ctx = (await hooks.onAuthenticate({ token: p.browser.id, documentName: room })) as typeof ctx;
      } catch {
        writerRefused++;
        return;
      }
      if (!ctx.grant) return;
      let closed: () => void = () => {};
      grants.track(
        {
          messageAddress: room,
          send: () => {},
          close: () => void ended++,
          onClose: (callback) => void (closed = callback),
        },
        ctx.grant,
      );
      p.open.push(() => closed());
      while (p.open.length > 2) p.open.shift()!();
    },
    async mcp(session: Session, name: string, mayWrite: boolean): Promise<void> {
      try {
        await authorizeRepo({ registry, access }, session, name);
      } catch {
        if (mayWrite) writerRefused++;
      }
    },
    async sweep(): Promise<void> {
      await grants.check();
    },
  };
  return {
    people,
    ops,
    stored,
    writable,
    counts: () => ({ writerRefused, ended }),
  };
}

type Host = ReturnType<typeof host>;
const countsAs = (c: { writerRefused: number; ended: number }) => ({ refused: c.writerRefused, ended: c.ended });
interface Event {
  at: number;
  kind: string;
  run: () => Promise<void>;
}

/** an hour (or `minutes`) of typical traffic from `from` */
function traffic(h: Host, from: number, minutes = 60, refusals = true): Event[] {
  const events: Event[] = [];
  const span = minutes * MINUTE;
  h.people.forEach((p, i) => {
    const random = rng(1000 + i);
    const every = (period: number, kind: string, run: (k: number) => Promise<void>): void => {
      const offset = Math.floor(random() * period);
      for (let k = 0; offset + k * period < span; k++)
        events.push({ at: from + offset + k * period, kind, run: () => run(k) });
    };
    every(10 * MINUTE, "overview loads", () => h.ops.overview(p));
    every(5 * MINUTE, "room joins", (k) => h.ops.join(p, p.mine[k % 3]!, k));
    p.mcp.forEach((session, s) => every(MINUTE, "MCP tool calls", () => h.ops.mcp(session, p.mine[s]!.fullName, true)));
    if (refusals) {
      const name = i % 2 === 0 ? `acme/not-connected-${i}` : p.notMine.fullName;
      events.push({
        at: from + Math.floor(random() * span),
        kind: "refusals",
        run: () => h.ops.mcp(p.mcp[0]!, name, false),
      });
    }
  });
  for (let t = 30_000; t < span; t += 30_000)
    events.push({ at: from + t, kind: "live-grants re-checks", run: () => h.ops.sweep() });
  return events.sort((a, b) => a.at - b.at);
}

async function play(events: readonly Event[]): Promise<void> {
  for (const event of events) {
    clock = event.at;
    stub.kind = event.kind;
    await event.run();
    await idle();
  }
}

// ── an hour of typical traffic ──────────────────────────────────────────────
print(`designIQ permission checks, ${PEOPLE} people x (1 browser + 2 MCP sessions), one hour of traffic`);
for (const repoCount of REPO_COUNTS) {
  clock = START;
  stub.checks = 0;
  stub.byKind = {};
  stub.limited = () => false;
  const h = host(repoCount);
  const began = performance.now();
  await play(traffic(h, START));
  const kinds = Object.entries(stub.byKind)
    .map(([kind, n]) => `${kind} ${n}`)
    .join(", ");
  print(
    `  ${repoCount} repositories: ${stub.checks} checks in the hour (${kinds}); ` +
      `writers refused ${h.counts().writerRefused}, connections ended ${h.counts().ended} ` +
      `[${Math.round(performance.now() - began)} ms]`,
  );
}

// ── a burst of the secondary rate limit ─────────────────────────────────────
{
  clock = START;
  stub.checks = 0;
  stub.byKind = {};
  stub.limited = () => false;
  lines.pauses = 0;
  lines.resumes = 0;
  lines.errored = 0;
  const h = host(10);
  // everybody's answers known: an overview each and a room each
  for (const p of h.people) {
    stub.kind = "warm-up";
    await h.ops.overview(p);
    await h.ops.join(p, p.mine[0]!, 0);
    await idle();
  }
  const burstFrom = START + 6 * MINUTE;
  const burstTo = burstFrom + 3 * MINUTE;
  stub.limited = () => clock >= burstFrom && clock < burstTo;
  const events = traffic(h, burstFrom, 10, false);
  /** the stored answers that say no to a person who may write */
  const storedNos = (): number =>
    [...h.stored].filter(([key, answer]) => {
      const [user, repo] = key.split("|") as [string, string];
      return !answer.ok && h.writable.get(user.replace(/^oidc:/, "").replace(/#.*$/, ""))?.has(repo);
    }).length;
  let during: { checks: number; storedNo: number; refused: number; ended: number } | undefined;
  let checksBefore = stub.checks;
  for (const event of events) {
    if (event.at >= burstTo && !during) {
      during = { checks: stub.checks - checksBefore, storedNo: storedNos(), ...countsAs(h.counts()) };
      checksBefore = stub.checks;
    }
    clock = event.at;
    stub.kind = event.kind;
    await event.run();
    await idle();
  }
  const after = stub.checks - checksBefore;
  const freshAfter = [...h.stored.values()].filter((answer) => answer.at >= burstTo).length;
  print(
    `  burst (10 repositories, 403 "secondary rate limit" without headers for 3 of 10 minutes): ` +
      `during it: writers refused ${during?.refused}, writers' connections ended ${during?.ended}, ` +
      `a no stored for a writer ${during?.storedNo}, checks ${during?.checks} (${stub.limitedAnswers} answered 403); ` +
      `after it: checks ${after}, answers stored ${freshAfter}, writers refused ${h.counts().writerRefused} in all; ` +
      `log: ${lines.pauses} pause line(s), ${lines.resumes} resume line(s), ${lines.errored} access line(s)`,
  );
}

github.close();
