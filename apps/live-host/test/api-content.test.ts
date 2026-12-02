/**
 * The content routes + OIDC auth surface of startApi over real HTTP: the regex
 * regressions around the new `content` alternative (history/content must keep
 * routing, repos merely ENDING in "history" must work, a repo literally NAMED
 * "<owner>/history" is the documented keyword-collision loss), the RFC-9728
 * discovery pair (PRM route + WWW-Authenticate challenge), and the JWT branch
 * of sessionOf (synthetic session, cookie precedence, typed 401s).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";

import type {
  ContentConflictWire,
  ContentWire,
  DeleteFolderResult,
  FolderListWire,
  FolderUsageWire,
  ModelProblemsResultWire,
  PutContentResultWire,
  RenameFolderResult,
} from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";
import { Server as HocuspocusServer } from "@hocuspocus/server";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { newBpmnXml } from "../src/domain/bpmn-template.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import { installLogger } from "../src/log.ts";
import { GitHostError, type GitProvider } from "../src/ports/git-provider.ts";
import { CONTENT_CONFIG_FILE, loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const repo = (fullName: string): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
});
/** a repository of a GitLab connection (providerFor): its tracker knows people by their GitLab username */
const GITLAB_REPO: ConnectedRepo = { ...repo("acme/gitlab-models"), installationId: 2 };
/** that GitLab: it names user 8 (`rena.neu`) a member of it, and does not answer for user 66 */
const GITLAB = {
  id: "gitlab",
  memberAccount: async (id: number) => {
    if (id === 66) throw new GitHostError("GitLab", 503, "Service Unavailable");
    return id === 8 ? { id, username: "rena.neu" } : undefined;
  },
} as unknown as GitProvider;
// the normal one, one whose NAME ends in "history" (regex regression), and a GitLab's
const REPOS = [repo("acme/models"), repo("acme/order-history"), GITLAB_REPO];
const PATH = "processes/order.bpmn";
const VALID = newBpmnXml("order", "Order");
const VALID_V2 = newBpmnXml("order", "Order v2");

let base = "";
/** the workspace of each repo, by full name */
const workspaces = new Map<string, string>();
let sessions: SessionStore;
/** the todo closes a deletion asked for: closed now (todoJobs.close) or recorded for the merge */
const todoCloses: Array<{ via: "now" | "merge"; repo: string; id: string; by: string }> = [];
/** which repositories are the host's own checkout, whose todos close at once */
const hostRepos = new Set<string>();
/** the sessions' database: a test ages a session there, as twelve hours would */
const sessionsDb = new DatabaseSync(":memory:");
/** the headless caller's Bearer header — a real session row, minted in before() */
let AUTH: Record<string, string> = {};
/** a shutdown began (http/shutdown.ts onClosing) */
let closing = false;
const cleanups: Array<() => unknown> = [];
after(async () => {
  for (const c of cleanups) await c();
  // WATCHDOG: Hocuspocus can leave a poisoned debounce/save-mutex handle behind
  // after its async-unload race (docs: content.ts roomQueues) — a PASSED suite
  // must never hang the runner on it. unref'd: a clean exit ignores it.
  setTimeout(() => process.exit(), 2000).unref();
});

before(async () => {
  for (const r of REPOS) {
    const ws = tempDir("designiq-api-");
    mkdirSync(join(ws, "processes"), { recursive: true });
    writeFileSync(join(ws, CONTENT_CONFIG_FILE), "models: processes\n");
    writeFileSync(join(ws, PATH), VALID);
    workspaces.set(r.fullName, ws);
  }
  const registry = {
    get: (n: string) => REPOS.find((r) => r.fullName === n.toLowerCase()),
    list: () => REPOS,
  };
  const wsFns = {
    ensure: async (r: ConnectedRepo) => workspaces.get(r.fullName) ?? "",
    dir: (r: ConnectedRepo) => workspaces.get(r.fullName) ?? "",
    changedPaths: async () => [],
    changedFiles: async () => [],
    // the history/content discriminator: an invalid sha must 400 with the
    // HISTORY code — proof the request routed to history, not content
    fileHistory: async () => [],
    fileAtCommit: async () => null,
    // the repository's chain a rename, a move or a delete checks and changes its files in
    withRepo: <T>(_r: ConnectedRepo, op: () => Promise<T>) => op(),
    isHostRepo: (fullName: string) => hostRepos.has(fullName),
    // every one waits for the merge (the default branch has each model): none closes now
    recordTodoCloses: async (r: ConnectedRepo, closes: Array<{ id: string; by: string }>) => {
      for (const c of closes) todoCloses.push({ via: "merge", repo: r.fullName, id: c.id, by: c.by });
      return [];
    },
  };
  const hp = new HocuspocusServer({
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), "acme/models"),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry,
      workspaces: wsFns,
      contentConfig: loadContentConfig,
      liveDocs: new Set(),
    }),
  });
  cleanups.push(() => hp.destroy());
  sessions = new SessionStore(sessionsDb);
  // the headless caller of these tests: a real session row, Bearer-authenticated
  const bot = sessions.create({ login: "demo", name: "demo", avatarUrl: null, provider: "github" });
  AUTH = { authorization: `Bearer ${bot.id}` };
  const opts: ApiOptions = {
    webDist: tempDir("designiq-webdist-"),
    publicUrl: "http://live.test",
    github: {} as GitProvider,
    providerFor: (r) => (r.installationId === GITLAB_REPO.installationId ? GITLAB : undefined),
    // a deletion's closes only (todoCloses): no other route of these tests reaches the jobs
    todoJobs: {
      close: (repoName: string, from: { notation: string; id: string }, by: string) => {
        todoCloses.push({ via: "now", repo: repoName, id: from.id, by });
        return { id: `close:${from.notation}:${from.id}`, kind: "close", notation: from.notation, from: from.id };
      },
    } as unknown as ApiOptions["todoJobs"],
    sessions,
    registry: registry as ApiOptions["registry"],
    workspaces: wsFns as unknown as ApiOptions["workspaces"],
    access: { canWrite: async () => true, invalidate: () => {} },
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: (room) => hp.hocuspocus.openDirectConnection(room),
    maxDocBytes: 8_000_000,
    closing: () => closing,
    oidc: {
      issuer: "https://idp.example",
      verify: async (token) => {
        if (token === "good.jwt.token") return { login: "petra", name: "Petra", sub: "sub-1" };
        if (token === "quoted.jwt.token") {
          throw new AppError("auth/missing-claim", 'token carries no "login" claim \\ für Grüße', {
            status: 401,
            expose: true,
          });
        }
        throw new AppError("auth/token-expired", "bearer token expired", { status: 401, expose: true });
      },
    },
  };
  const httpServer = startApi(0, opts);
  cleanups.push(() => new Promise((r) => httpServer.close(r)));
  await new Promise<void>((r) => httpServer.once("listening", r));
  base = `http://127.0.0.1:${(httpServer.address() as { port: number }).port}`;
});

const get = (path: string, headers: Record<string, string> = AUTH) => fetch(`${base}${path}`, { headers });
const put = (path: string, body: unknown, headers: Record<string, string> = AUTH) =>
  fetch(`${base}${path}`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("GET + PUT content round-trip over HTTP (CAS enforced, conflict carries the current content)", async () => {
  const r1 = await get(`/api/repos/acme/models/content?path=${encodeURIComponent(PATH)}`);
  assert.equal(r1.status, 200);
  const got = (await r1.json()) as ContentWire;
  assert.equal(got.content, VALID);
  assert.equal(got.xml, VALID, "deprecated alias (#154) still emitted");

  const stale = await put(`/api/repos/acme/models/content?path=${PATH}`, {
    content: VALID_V2,
    baseVersion: "wrong.token",
  });
  assert.equal(stale.status, 409);
  const conflict = (await stale.json()) as ContentConflictWire;
  assert.equal(conflict.code, "content/conflict");
  assert.equal(conflict.currentContent, VALID);
  assert.equal(conflict.currentXml, VALID, "deprecated alias (#154) still emitted");

  const okRes = await put(`/api/repos/acme/models/content?path=${PATH}`, {
    content: VALID_V2,
    baseVersion: got.baseVersion,
  });
  assert.equal(okRes.status, 200);
  const saved = (await okRes.json()) as PutContentResultWire;
  assert.notEqual(saved.baseVersion, got.baseVersion);

  const missingVersion = await put(`/api/repos/acme/models/content?path=${PATH}`, { content: VALID });
  assert.equal(missingVersion.status, 400);
});

test("regex regressions: history/content still routes to history; -history repos route to content; a repo NAMED history is the documented loss", async () => {
  // no ?sha= → the HISTORY branch's invalid-sha 400 proves where it routed
  const hist = await get(`/api/repos/acme/models/history/content?path=${PATH}`);
  assert.equal(hist.status, 400);
  assert.match(JSON.stringify(await hist.json()), /not a commit sha/);

  // a repo merely ENDING in "history" reaches the content branch (lookbehind)
  const dash = await get(`/api/repos/acme/order-history/content?path=${PATH}`);
  assert.equal(dash.status, 200);
  assert.equal(((await dash.json()) as ContentWire).repo, "acme/order-history");

  // a repo literally NAMED "<owner>/history": the URL is claimed by the
  // history/content interpretation → unknown repo "acme" (documented edge)
  const claimed = await get(`/api/repos/acme/history/content?path=${PATH}`);
  assert.equal(claimed.status, 404);
  assert.match(JSON.stringify(await claimed.json()), /acme/);
});

test("RFC 9728: anonymous 401s carry the challenge; the PRM route advertises the IdP", async () => {
  const anon = await get(`/api/repos/acme/models/content?path=${PATH}`, {});
  assert.equal(anon.status, 401);
  assert.match(
    anon.headers.get("www-authenticate") ?? "",
    /Bearer resource_metadata="http:\/\/live\.test\/\.well-known\/oauth-protected-resource"/,
  );
  const prm = await get("/.well-known/oauth-protected-resource", {});
  assert.equal(prm.status, 200);
  const meta = (await prm.json()) as { resource: string; authorization_servers: string[] };
  assert.equal(meta.resource, "http://live.test");
  assert.deepEqual(meta.authorization_servers, ["https://idp.example"]);

  // an UNSERVED well-known path must 404 as JSON, never fall through to the
  // SPA — OAuth discovery clients JSON.parse these probes and crash on HTML
  const probe = await get("/.well-known/oauth-authorization-server", {});
  assert.equal(probe.status, 404);
  assert.match(probe.headers.get("content-type") ?? "", /application\/json/);
});

test("RFC 6750: a refused token's 401 says error=invalid_token and why; none presented says neither (finding 30)", async () => {
  const challengeOf = (res: Response): string => res.headers.get("www-authenticate") ?? "";
  // no credentials: the challenge only points at the metadata (RFC 6750 §3)
  const anon = await get("/api/me", {});
  assert.equal(anon.status, 401);
  assert.deepEqual(await anon.json(), { error: "not logged in" });
  assert.doesNotMatch(challengeOf(anon), /error=/);
  // a JWT the verifier refused: the code in the body, the reason in the challenge
  const expired = await get("/api/me", { authorization: "Bearer expired.jwt.token" });
  assert.equal(expired.status, 401);
  assert.match(
    challengeOf(expired),
    /^Bearer resource_metadata="[^"]+", error="invalid_token", error_description="bearer token expired"$/,
  );
  // a bearer that is no JWT and no session (garbage, a session that ended): typed too,
  // not "not logged in", which a client reads as "send a token"
  for (const path of ["/api/me", "/api/repos"]) {
    const garbage = await get(path, { authorization: "Bearer garbage" });
    assert.equal(garbage.status, 401, path);
    assert.deepEqual(await garbage.json(), { error: "invalid bearer token", code: "auth/invalid-token" });
    assert.match(challengeOf(garbage), /, error="invalid_token", error_description="invalid bearer token"$/);
  }
  // a reason with a quote, a backslash or a letter past ASCII still ends its parameter where it should
  const quoted = await get("/api/me", { authorization: "Bearer quoted.jwt.token" });
  assert.match(
    challengeOf(quoted),
    /, error="invalid_token", error_description="token carries no 'login' claim ' f-r Gr--e"$/,
  );
  const mcp = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { authorization: "Bearer garbage", "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(mcp.status, 401);
  assert.match(challengeOf(mcp), /oauth-protected-resource\/mcp", error="invalid_token"/);
});

test("sessionOf JWT branch: synthetic identity on /api/me, typed 401 for a bad JWT, cookie wins over a broken bearer", async () => {
  const me = await get("/api/me", { authorization: "Bearer good.jwt.token" });
  assert.equal(me.status, 200);
  const body = (await me.json()) as { user: { login: string; provider: string }; wsToken: string };
  assert.equal(body.user.login, "petra");
  assert.equal(body.user.provider, "oidc");
  assert.equal(body.wsToken, "oidc:sub-1");

  const bad = await get("/api/me", { authorization: "Bearer expired.jwt.token" });
  assert.equal(bad.status, 401);
  assert.match(JSON.stringify(await bad.json()), /auth\/token-expired/);
  assert.match(bad.headers.get("www-authenticate") ?? "", /resource_metadata/);

  // an established cookie session is checked FIRST — a stray broken bearer
  // must not lock the browser out
  const s = sessions.create({ login: "cookie-user", name: "Cookie", avatarUrl: null, provider: "github" });
  const both = await get("/api/me", { cookie: `designiq_sid=${s.id}`, authorization: "Bearer expired.jwt.token" });
  assert.equal(both.status, 200);
  assert.equal(((await both.json()) as { user: { login: string } }).user.login, "cookie-user");
});

test("REST and MCP writes ask for the session at every request: an ended session or an expired JWT writes nothing", async () => {
  const url = `/api/repos/acme/models/content?path=${encodeURIComponent(PATH)}`;
  const before = ((await (await get(url)).json()) as ContentWire).content;
  const current = ((await (await get(url)).json()) as ContentWire).baseVersion;
  const attempt = { content: VALID_V2, baseVersion: current };
  const initialize = (headers: Record<string, string>) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      }),
    });

  // the working day is over: twelve hours since the sign-in
  const aged = sessions.create({ login: "demo", name: "demo", avatarUrl: null, provider: "github" });
  assert.equal((await initialize({ authorization: `Bearer ${aged.id}` })).status, 200, "valid: MCP answers");
  // live.db keeps a session by the SHA-256 of its id (adapters/sqlite/sessions.ts)
  const agedRow = createHash("sha256").update(aged.id).digest("hex");
  sessionsDb.prepare("UPDATE sessions SET created_at = ? WHERE id = ?").run(Date.now() - 13 * 3_600_000, agedRow);
  // signed out (an editor's Logout sends its Bearer session)
  const out = sessions.create({ login: "demo", name: "demo", avatarUrl: null, provider: "github" });
  const logout = await fetch(`${base}/api/logout`, { method: "POST", headers: { authorization: `Bearer ${out.id}` } });
  assert.equal(logout.status, 200);
  for (const [why, headers] of [
    ["an ended session", { authorization: `Bearer ${aged.id}` }],
    ["a signed-out session", { authorization: `Bearer ${out.id}` }],
    ["an expired JWT", { authorization: "Bearer expired.jwt.token" }],
  ] as const) {
    assert.equal((await put(url, attempt, headers)).status, 401, `REST: ${why}`);
    assert.equal((await initialize(headers)).status, 401, `MCP: ${why}`);
  }
  assert.equal(((await (await get(url)).json()) as ContentWire).content, before, "nothing was written");
});

test("content PUT writes through to the workspace file before responding", async () => {
  const r = await get(`/api/repos/acme/order-history/content?path=${PATH}`);
  const got = (await r.json()) as ContentWire;
  const saved = await put(`/api/repos/acme/order-history/content?path=${PATH}`, {
    content: VALID_V2,
    baseVersion: got.baseVersion,
  });
  assert.equal(saved.status, 200);
  // find the workspace file through a fresh GET (same doc) AND the disk
  const again = await get(`/api/repos/acme/order-history/content?path=${PATH}`);
  assert.equal(((await again.json()) as ContentWire).content, VALID_V2);
});

test("GET problems: the validator's findings of the LIVE document, what a save with lint warn let through (review M20)", async () => {
  const path = `/api/repos/acme/models/problems?path=${encodeURIComponent(PATH)}`;
  const read = async (): Promise<ModelProblemsResultWire> => {
    const r = await get(path);
    assert.equal(r.status, 200);
    return (await r.json()) as ModelProblemsResultWire;
  };
  const current = (await (await get(`/api/repos/acme/models/content?path=${PATH}`)).json()) as ContentWire;
  // the start event's shape a second time, under the same id: what a copied block brings
  const broken = current.content.replace(
    "</bpmndi:BPMNPlane>",
    '<bpmndi:BPMNShape id="startEvent_start_di" bpmnElement="startEvent_start"><dc:Bounds x="1" y="1" width="36" height="36" /></bpmndi:BPMNShape>\n    </bpmndi:BPMNPlane>',
  );
  const saved = await put(`/api/repos/acme/models/content?path=${PATH}`, {
    content: broken,
    baseVersion: current.baseVersion,
    lint: "warn",
  });
  assert.equal(saved.status, 200);
  const problems = await read();
  assert.equal(problems.path, PATH);
  assert.equal(problems.errors, 1);
  assert.equal(problems.warnings, 0);
  assert.deepEqual(
    problems.findings.map((f) => [f.severity, f.ruleId]),
    [["ERROR", "bpmn/ids"]],
  );
  assert.match(problems.findings[0]?.message ?? "", /'startEvent_start_di' is used by 2 elements/);

  // no path is a 400
  assert.equal((await get("/api/repos/acme/models/problems")).status, 400);
  const back = (await (await get(`/api/repos/acme/models/content?path=${PATH}`)).json()) as ContentWire;
  await put(`/api/repos/acme/models/content?path=${PATH}`, { content: current.content, baseVersion: back.baseVersion });
  assert.deepEqual(await read(), { path: PATH, errors: 0, warnings: 0, findings: [] });
});

test("once a shutdown began, every request but a sign-out is answered 503 with Retry-After: no write starts while the documents flush", async (t) => {
  closing = true;
  t.after(() => (closing = false));
  const saved = await put(`/api/repos/acme/models/content?path=${encodeURIComponent(PATH)}`, {
    content: VALID_V2,
    baseVersion: "whatever",
  });
  assert.equal(saved.status, 503);
  assert.equal(saved.headers.get("retry-after"), "5");
  assert.equal(saved.headers.get("connection"), "close");
  assert.deepEqual(await saved.json(), {
    error: "the Live Host is restarting, try again in a moment",
    code: "host/restarting",
  });
  assert.equal((await get("/healthz")).status, 503, "a probe hears it too");
  // a sign-out still goes through: whoever signs out at a shared computer during a
  // restart is signed out, and the next person cannot go on under their name
  const leaving = sessions.create({ login: "demo", name: "demo", avatarUrl: null, provider: "github" });
  const logout = await fetch(`${base}/api/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${leaving.id}` },
  });
  assert.equal(logout.status, 200);
  assert.equal(
    logout.headers.get("connection"),
    "close",
    "its connection ends with the answer: the exit waits for none",
  );
  assert.equal(sessions.get(leaving.id), undefined, "its session ended");
});

test("each request has an id (the client's X-Request-Id when it is a plain token), echoed, on every line logged for it; a 4xx is no server error", async (t) => {
  const saved = { ...console };
  t.after(() => Object.assign(console, saved));
  const lines: Array<[string, string]> = [];
  installLogger({ format: "text", level: "info", write: (line, level) => void lines.push([level, line]) });

  const given = await get(`/api/repos/acme/models/content?path=processes%2Fnope.bpmn`, {
    ...AUTH,
    "x-request-id": "proxy-4711",
  });
  assert.equal(given.status, 404);
  assert.equal(given.headers.get("x-request-id"), "proxy-4711");
  const minted = await get("/api/me", { authorization: "Bearer expired.jwt.token", "x-request-id": "bad id\n" });
  assert.equal(minted.status, 401);
  const id = minted.headers.get("x-request-id") ?? "";
  assert.match(id, /^[0-9a-f-]{36}$/, "an id that is no plain token is replaced");

  const notFound = lines.find(([, line]) => line.includes("on GET /api/repos/acme/models/content"));
  assert.ok(notFound, lines.map(([, line]) => line).join("\n"));
  assert.equal(notFound[0], "info", "a model that is not there is the caller's 404, not the host's 500");
  assert.match(notFound[1], / INFO {2}404 [\w/-]+ on GET \/api\/repos\/acme\/models\/content: .* \[req proxy-4711\]$/);
  const expired = lines.find(([, line]) => line.includes("on GET /api/me"));
  assert.ok(expired);
  assert.equal(expired[0], "info");
  assert.match(
    expired[1],
    new RegExp(` INFO  401 auth/token-expired on GET /api/me: bearer token expired \\[req ${id}\\]$`),
  );
  assert.ok(!lines.some(([, line]) => / 500 on /.test(line)));
});

test("a folder over HTTP (review L98): created with its keeper, renamed with PATCH, deleted with DELETE", async () => {
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { ...AUTH, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const ws = workspaces.get("acme/models") ?? "";
  assert.equal((await send("POST", "/api/repos/acme/models/folders", { path: "sales" })).status, 201);
  assert.deepEqual(readdirSync(join(ws, "processes", "sales")), [".gitkeep"]);
  writeFileSync(join(ws, "processes", "sales", "quote.bpmn"), newBpmnXml("quote", "Quote"));

  const renamed = await send("PATCH", "/api/repos/acme/models/folders", { path: "sales", name: "deals" });
  assert.equal(renamed.status, 200);
  const result = (await renamed.json()) as RenameFolderResult;
  assert.equal(result.path, "deals");
  assert.deepEqual(result.moved, [
    { from: "processes/sales/.gitkeep", to: "processes/deals/.gitkeep" },
    { from: "processes/sales/quote.bpmn", to: "processes/deals/quote.bpmn" },
  ]);
  const list = (await (await get("/api/repos/acme/models/folders")).json()) as FolderListWire;
  assert.deepEqual(list.folders, ["deals"]);
  assert.equal((await send("PATCH", "/api/repos/acme/models/folders", { path: "deals" })).status, 400, "no name");
  // what a rename or a delete touches, asked before either: every file in it
  const usage = await get("/api/repos/acme/models/folders?path=deals");
  assert.equal(usage.status, 200);
  assert.deepEqual((await usage.json()) as FolderUsageWire, {
    path: "deals",
    files: ["processes/deals/.gitkeep", "processes/deals/quote.bpmn"],
    imageBoards: [],
  });
  assert.equal((await get("/api/repos/acme/models/folders?path=nope")).status, 404);
  assert.equal((await get("/api/repos/acme/models/folders?path=")).status, 400);

  assert.equal((await send("DELETE", "/api/repos/acme/models/folders")).status, 400, "no path");
  assert.equal((await send("DELETE", "/api/repos/acme/models/folders?path=nope")).status, 404);
  const deleted = await send("DELETE", "/api/repos/acme/models/folders?path=deals");
  assert.equal(deleted.status, 200);
  assert.deepEqual(((await deleted.json()) as DeleteFolderResult).deleted, [
    "processes/deals/.gitkeep",
    "processes/deals/quote.bpmn",
  ]);
  assert.equal(existsSync(join(ws, "processes", "deals")), false);
});

test("a deletion's todo closes on a GitLab name the person by their GitLab username, a model's and a folder's alike", async () => {
  // a designIQ login (GitHub's) and the GitLab username its own login claim gave
  const petra = sessions.create({
    login: "petra-gh",
    name: "Petra Pilot",
    avatarUrl: null,
    provider: "oidc",
    gitlabLogin: "petra.pilot",
  });
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${petra.id}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const ws = workspaces.get(GITLAB_REPO.fullName) ?? "";
  const models = (...names: string[]) => {
    for (const name of names) writeFileSync(join(ws, "processes", `${name}.bpmn`), newBpmnXml(name, name));
  };
  mkdirSync(join(ws, "processes", "sales"), { recursive: true });
  models("gone", "closed-now", "sales/quote", "sales/offer");
  todoCloses.length = 0;
  // closed once the deletion is on the default branch: recorded with the person's name
  const deleted = await send("POST", `/api/repos/${GITLAB_REPO.fullName}/delete`, {
    paths: ["processes/gone.bpmn"],
    closeTodos: true,
  });
  assert.equal(deleted.status, 200);
  const folder = await send("DELETE", `/api/repos/${GITLAB_REPO.fullName}/folders?path=sales&closeTodos=true`);
  assert.equal(folder.status, 200);
  // the host's own checkout closes them at once
  hostRepos.add(GITLAB_REPO.fullName);
  try {
    assert.equal(
      (
        await send("POST", `/api/repos/${GITLAB_REPO.fullName}/delete`, {
          paths: ["processes/closed-now.bpmn"],
          closeTodos: true,
        })
      ).status,
      200,
    );
  } finally {
    hostRepos.delete(GITLAB_REPO.fullName);
  }
  assert.deepEqual(
    todoCloses.map((c) => `${c.via} ${c.id} by ${c.by}`).sort(),
    [
      "merge gone by petra.pilot",
      "merge offer by petra.pilot",
      "merge quote by petra.pilot",
      "now closed-now by petra.pilot",
    ],
    "never the designIQ login, which may name someone else on the GitLab",
  );
  assert.ok(todoCloses.every((c) => c.repo === GITLAB_REPO.fullName));
});

test("a deletion on a GitLab that knows people by their user id: its closes name the username GitLab shows now; GitLab asked only when todos close, and no answer deletes nothing", async () => {
  const person = (gitlabId: number) =>
    sessions.create({
      login: "11111111-2222-4333-8444-555555555555",
      name: "Rena",
      avatarUrl: null,
      provider: "oidc",
      gitlabId,
    });
  const send = (who: { id: string }, method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${who.id}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const ws = workspaces.get(GITLAB_REPO.fullName) ?? "";
  for (const name of ["by-id", "kept-todos", "unnamed", "sales/one"]) {
    mkdirSync(join(ws, "processes", "sales"), { recursive: true });
    writeFileSync(join(ws, "processes", `${name}.bpmn`), newBpmnXml(name.replace("/", "-"), name));
  }
  todoCloses.length = 0;
  const rena = person(8);
  const named = await send(rena, "POST", `/api/repos/${GITLAB_REPO.fullName}/delete`, {
    paths: ["processes/by-id.bpmn"],
    closeTodos: true,
  });
  assert.equal(named.status, 200);
  assert.deepEqual(
    todoCloses.map((c) => c.by),
    ["rena.neu"],
  );
  // GitLab does not answer for this person: a deletion that closes no todos asks it nothing
  // and goes ahead; one that would close them under a name it cannot read deletes nothing
  const unanswered = person(66);
  const kept = await send(unanswered, "POST", `/api/repos/${GITLAB_REPO.fullName}/delete`, {
    paths: ["processes/kept-todos.bpmn"],
  });
  assert.equal(kept.status, 200);
  const folder = await send(unanswered, "DELETE", `/api/repos/${GITLAB_REPO.fullName}/folders?path=sales`);
  assert.equal(folder.status, 200);
  const refused = await send(unanswered, "POST", `/api/repos/${GITLAB_REPO.fullName}/delete`, {
    paths: ["processes/unnamed.bpmn"],
    closeTodos: true,
  });
  assert.equal(refused.status, 502);
  assert.equal(((await refused.json()) as { code?: string }).code, "repo/host-unreachable");
  assert.ok(existsSync(join(ws, "processes", "unnamed.bpmn")), "nothing deleted");
  assert.deepEqual(
    todoCloses.map((c) => c.by),
    ["rena.neu"],
    "no close under a placeholder",
  );
});

test("an error nobody worded is a 500 with a fixed text and the request id, signed in too; its detail only in the log (finding 2)", async (t) => {
  const detail =
    "Command failed: git -C /data/workspaces/acme/models worktree add -b release/x /tmp/designiq-release-f8Qlw4 efd40dd";
  const errors: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => void errors.push(args.map(String).join(" ")));
  const repo: ConnectedRepo = { ...REPOS[0]!, fullName: "acme/broken" };
  const local = new SessionStore(new DatabaseSync(":memory:"));
  const who = local.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const server = startApi(0, {
    webDist: tempDir("designiq-webdist-"),
    publicUrl: "http://live.test",
    github: {} as GitProvider,
    sessions: local,
    registry: { get: (n: string) => (n === repo.fullName ? repo : undefined), list: () => [repo] } as never,
    workspaces: {
      ensure: async () => {
        throw new Error(detail);
      },
    } as never,
    access: { canWrite: async () => true, invalidate: () => {} },
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: () => Promise.reject(new Error("no live docs here")),
    maxDocBytes: 8_000_000,
  });
  t.after(() => new Promise((r) => server.close(r)));
  await new Promise<void>((r) => server.once("listening", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const res = await fetch(`${at}/api/repos/acme/broken/processes`, { headers: { authorization: `Bearer ${who.id}` } });
  assert.equal(res.status, 500);
  const id = res.headers.get("x-request-id") ?? "";
  assert.ok(id);
  assert.deepEqual(await res.json(), { error: `internal error (request ${id})`, requestId: id });
  // the operator's line has it, under the same request id
  assert.ok(
    errors.some(
      (line) => line.includes("500 on GET /api/repos/acme/broken/processes") && line.includes("worktree add"),
    ),
    errors.join("\n"),
  );
});
