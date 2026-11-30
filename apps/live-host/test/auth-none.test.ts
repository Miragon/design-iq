/**
 * LIVE_AUTH=none (ADR 0007): the local principal replaces the retired dev
 * token — every request resolves to it, whatever credential it carries, and
 * there is nothing to sign in to. Exercises the REST funnel end to end
 * (startApi with `local`); the ws join's twin lives in collab.test.ts.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";

import type {
  AppConfig,
  ChangedFileWire,
  ConflictVersionsWire,
  FolderUsageWire,
  Me,
} from "@designiq/contracts/live-host";
import { Document } from "@hocuspocus/server";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as Y from "yjs";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { attendedDocument, occupantsOf, peersOfDocument } from "../src/application/room-presence.ts";
import {
  allowAllAccess,
  allowHosts,
  isCrossSite,
  LOCAL_PROVIDER,
  LOCAL_SESSION_ID,
  makeLocalPrincipal,
} from "../src/auth/none.ts";
import { type ApiOptions, mcpGuideOf, startApi } from "../src/http/api.ts";
import type { GitProvider } from "../src/ports/git-provider.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import type { OpenRelease } from "../src/repos/workspaces.ts";
import { tempDir } from "./temp-dir.ts";

test("makeLocalPrincipal: LIVE_LOCAL_USER wins, else the OS user — never empty", () => {
  const named = makeLocalPrincipal("  petra ");
  assert.equal(named.user.login, "petra");
  assert.equal(named.user.name, "petra");
  assert.equal(named.user.provider, LOCAL_PROVIDER);
  assert.equal(named.id, LOCAL_SESSION_ID);
  const fallback = makeLocalPrincipal(undefined);
  assert.ok(fallback.user.login.length > 0);
  assert.equal(makeLocalPrincipal("   ").user.login, fallback.user.login, "blank counts as unset");
});

test("isCrossSite: Fetch Metadata decides; the Origin header is the fallback; no headers = not a browser", () => {
  const h = (headers: Record<string, string>) => (n: string) => headers[n];
  const host = "http://live.test";
  assert.equal(isCrossSite(h({}), host), false, "curl / extension host / MCP client");
  assert.equal(isCrossSite(h({ "sec-fetch-site": "same-origin" }), host), false);
  assert.equal(isCrossSite(h({ "sec-fetch-site": "none" }), host), false, "typed URL / bookmark");
  assert.equal(isCrossSite(h({ "sec-fetch-site": "same-site" }), host), false, "another port of the host");
  assert.equal(isCrossSite(h({ "sec-fetch-site": "cross-site" }), host), true);
  assert.equal(isCrossSite(h({ "sec-fetch-site": "cross-site", origin: host }), host), true, "metadata wins");
  assert.equal(isCrossSite(h({ origin: "https://evil.example" }), host), true, "no metadata (ws handshake): Origin");
  assert.equal(isCrossSite(h({ origin: "http://live.test" }), host), false);
  assert.equal(isCrossSite(h({ origin: "http://live.test" }), "http://live.test/"), false, "trailing slash");
  assert.equal(
    isCrossSite(h({ origin: "http://localhost:8301" }), "http://localhost:8080"),
    false,
    "same site, other port — a container published under -p 8301:8080",
  );
  assert.equal(isCrossSite(h({ origin: "https://live.test" }), host), true, "scheme is part of the site");
  assert.equal(isCrossSite(h({ origin: "http://other.test:8080" }), "http://live.test:8080"), true, "another host");
  assert.equal(isCrossSite(h({ origin: "null" }), host), true, "opaque origin (sandboxed iframe, file:)");
  assert.equal(isCrossSite(h({ origin: "https://evil.example" }), undefined), false, "no public URL to compare");
});

test("allowAllAccess: every repo is writable, invalidate is a no-op", async () => {
  assert.equal(await allowAllAccess.canWrite(), true);
  assert.doesNotThrow(() => allowAllAccess.invalidate());
});

let base = "";
let apiOptions: ApiOptions | undefined;
const cleanups: Array<() => Promise<unknown> | void> = [];
after(async () => {
  for (const c of cleanups.reverse()) await c();
});

before(async () => {
  const opts: ApiOptions = {
    webDist: tempDir("designiq-webdist-"),
    publicUrl: "http://live.test",
    githubBaseUrl: "https://ghe.example.com",
    github: {} as GitProvider,
    sessions: new SessionStore(new DatabaseSync(":memory:")),
    // one connected repository, for a route that answers before its workspace is read
    registry: {
      get: (name: string) =>
        name === "acme/models"
          ? {
              fullName: "acme/models",
              defaultBranch: "main",
              private: true,
              avatarUrl: null,
              installationId: null,
              suspended: false,
            }
          : undefined,
      list: () => [],
    } as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: allowAllAccess,
    local: makeLocalPrincipal("petra"),
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: () => Promise.reject(new Error("not needed here")),
    maxDocBytes: 8_000_000,
  };
  apiOptions = opts;
  const httpServer = startApi(0, opts);
  cleanups.push(() => new Promise((r) => httpServer.close(r)));
  await new Promise<void>((r) => httpServer.once("listening", r));
  base = `http://127.0.0.1:${(httpServer.address() as { port: number }).port}`;
});

test("none mode: /api/config says so, /api/me answers without any credential", async () => {
  const config = (await (await fetch(`${base}/api/config`)).json()) as AppConfig;
  assert.equal(config.auth, "none");
  assert.deepEqual(config.providers, [], "nothing to sign in with");
  const me = await fetch(`${base}/api/me`);
  assert.equal(me.status, 200);
  const body = (await me.json()) as Me;
  assert.equal(body.user.login, "petra");
  assert.equal(body.user.provider, LOCAL_PROVIDER);
  assert.equal(body.wsToken, LOCAL_SESSION_ID);
});

test("/api/config names the GitHub the repositories live on, for a document's links to them", async () => {
  const config = (await (await fetch(`${base}/api/config`)).json()) as AppConfig;
  assert.equal(config.githubBaseUrl, "https://ghe.example.com");
});

test("/api/config says a host without a git connection opens no releases and files no todos (review L95)", async () => {
  const config = (await (await fetch(`${base}/api/config`)).json()) as AppConfig;
  assert.equal(config.releases, false, "no connection source: no release pull requests");
  assert.equal(config.todos, false, "no issue tracker: no todos");
  // asked anyway, the todo routes say why in words and with a code
  const todos = await fetch(`${base}/api/repos/acme/models/todos`);
  assert.equal(todos.status, 501);
  const body = (await todos.json()) as { error: string; code: string };
  assert.equal(body.code, "todos/not-configured");
  assert.match(body.error, /^Todos are off on this Live Host: it has no git connection/);
});

test("/api/config: an installation of its own is no hosted service, and names the AI client guide of its release (acceptance)", async () => {
  const config = (await (await fetch(`${base}/api/config`)).json()) as AppConfig;
  assert.equal(config.hosted, false, "no cell: the header links no vendor site");
  assert.equal(config.mcpGuideUrl, "https://github.com/Miragon/design-iq/blob/main/docs/mcp-integration.md");
  // a page of another site is nobody here (auth/none.ts): it learns no guide, nor the release it names
  const foreign = (await (
    await fetch(`${base}/api/config`, { headers: { "sec-fetch-site": "cross-site" } })
  ).json()) as AppConfig;
  assert.equal(foreign.auth, "none");
  assert.equal("mcpGuideUrl" in foreign, false);
  assert.equal(mcpGuideOf("5.17.0"), "https://github.com/Miragon/design-iq/blob/v5.17.0/docs/mcp-integration.md");
  assert.equal(mcpGuideOf("5.17.0-dev"), "https://github.com/Miragon/design-iq/blob/main/docs/mcp-integration.md");
});

test("the routes of the release dialog and the editor's notice answer: the conflict's versions, and main's version taken in", async () => {
  // a workspace that knows no conflict and has nothing waiting: the routes answer by their own codes
  const asked: string[] = [];
  const workspaces = {
    ensure: async () => "/nowhere",
    conflicts: async () => [],
    upstreamVersions: async (_repo: unknown, path: string) => void asked.push(`upstream:${path}`),
  } as unknown as ApiOptions["workspaces"];
  const server = startApi(0, { ...apiOptions!, workspaces });
  await new Promise<void>((r) => server.once("listening", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const versions = await fetch(`${at}/api/repos/acme/models/conflicts?path=processes%2Forder.bpmn`);
    assert.equal(versions.status, 404);
    assert.equal(((await versions.json()) as { code: string }).code, "conflict/not-found");
    const take = await fetch(`${at}/api/repos/acme/models/upstream`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://live.test" },
      body: JSON.stringify({ path: "processes/order.bpmn" }),
    });
    assert.equal(take.status, 404);
    assert.equal(((await take.json()) as { code: string }).code, "upstream/not-waiting");
    assert.deepEqual(asked, ["upstream:processes/order.bpmn"]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

/**
 * The release dialog's selection pool over the /changes route, wired as server.ts wires it:
 * a repository with a git connection (`connectionSource`, its token), a provider that finds
 * a release branch's request while it is open (GitProvider.findPullRequest), and the
 * workspace's record of the releases each file is in
 */
async function changesHost(
  releases: Map<string, OpenRelease[]>,
  find: GitProvider["findPullRequest"],
): Promise<{ at: string; changes: () => Promise<Map<string, ChangedFileWire>>; close: () => Promise<unknown> }> {
  const ws = tempDir("designiq-changes-");
  mkdirSync(join(ws, "processes"));
  writeFileSync(join(ws, CONTENT_CONFIG_FILE), "models: processes\n");
  const paths = [...releases.keys()];
  for (const path of paths) writeFileSync(join(ws, path), "# Notes\n");
  const connected: ConnectedRepo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: 7,
    suspended: false,
  };
  const server = startApi(0, {
    ...apiOptions!,
    registry: {
      get: (name: string) => (name === connected.fullName ? connected : undefined),
      list: () => [connected],
    } as unknown as ApiOptions["registry"],
    workspaces: {
      ensure: async () => ws,
      dir: () => ws,
      changedPaths: async () => paths,
      changedFiles: async () => paths.map((path) => ({ path, status: "modified" as const })),
      openReleases: async () => releases,
    } as unknown as ApiOptions["workspaces"],
    providerFor: () => ({ id: "gitlab", ...(find ? { findPullRequest: find } : {}) }) as GitProvider,
    connectionSource: {
      cloneToken: async (ref: number | null) => (ref === 7 ? "token-of-7" : undefined),
      connectUrl: () => undefined,
    } as unknown as ApiOptions["connectionSource"],
  });
  await new Promise<void>((r) => server.once("listening", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const changes = async (): Promise<Map<string, ChangedFileWire>> => {
    const res = await fetch(`${at}/api/repos/acme/models/changes`);
    assert.equal(res.status, 200);
    return new Map(((await res.json()) as ChangedFileWire[]).map((c) => [c.path, c]));
  };
  return { at, changes, close: () => new Promise((r) => server.close(r)) };
}

const mergeRequest = (number: number, branch: string, edited = false): OpenRelease => ({
  url: `https://gitlab.acme.internal/acme/models/-/merge_requests/${number}`,
  number,
  branch,
  edited,
});

test("the release dialog's changes call a file in review only while its request is open on the git host (review of combining collab)", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  /** the release branches whose request is open on the git host; every question asked, as the host saw it */
  const openOnHost = new Set(["designiq/release-4", "designiq/release-2"]);
  const asked: string[] = [];
  const host = await changesHost(
    new Map([
      ["processes/open.md", [mergeRequest(4, "designiq/release-4", true)]],
      // newest first: !5 was closed without a merge, the older !2 still waits
      ["processes/older.md", [mergeRequest(5, "designiq/release-5"), mergeRequest(2, "designiq/release-2")]],
      ["processes/closed.md", [mergeRequest(3, "designiq/release-3")]],
    ]),
    async (token, repo, branch) => {
      asked.push(`${token} ${repo} ${branch}`);
      return openOnHost.has(branch) ? { url: `https://gitlab.acme.internal/${branch}`, number: 1 } : undefined;
    },
  );
  t.after(host.close);

  const first = await host.changes();
  assert.deepEqual(first.get("processes/open.md")?.inReview, {
    url: "https://gitlab.acme.internal/acme/models/-/merge_requests/4",
    number: 4,
    edited: true,
  });
  assert.equal(first.get("processes/older.md")?.inReview?.number, 2, "the closed !5 no longer counts, !2 does");
  assert.equal(first.get("processes/closed.md")?.inReview, undefined, "closed without a merge: in no review");
  assert.deepEqual(
    asked.sort(),
    ["release-2", "release-3", "release-4", "release-5"].map((b) => `token-of-7 acme/models designiq/${b}`),
    "with the connection's token, once per request",
  );

  // !4 is closed on the git host: for a minute the dialog reuses the answer (every open lists anew)
  openOnHost.delete("designiq/release-4");
  asked.length = 0;
  assert.equal((await host.changes()).get("processes/open.md")?.inReview?.number, 4);
  assert.deepEqual(asked, [], "no question again within the minute");
  t.mock.timers.tick(60_001);
  const later = await host.changes();
  assert.equal(later.get("processes/open.md")?.inReview, undefined, "a minute later the git host is asked again");
  assert.equal(later.get("processes/older.md")?.inReview?.number, 2);
  assert.equal(asked.length, 4);
});

test("the release dialog's changes count a request as open where the git host cannot be asked (review of combining collab)", async (t) => {
  const releases = new Map([["processes/order.md", [mergeRequest(3, "designiq/release-3")]]]);
  // a provider that cannot find a request, and one whose question fails
  for (const find of [
    undefined,
    async (): Promise<undefined> => {
      throw new Error("GitLab did not answer");
    },
  ]) {
    const host = await changesHost(releases, find);
    t.after(host.close);
    assert.equal((await host.changes()).get("processes/order.md")?.inReview?.number, 3, String(find));
  }
});

test("the git host's answers whether a request is open are kept for at most 2000 release branches (review of combining collab)", async (t) => {
  const paths = Array.from({ length: 2001 }, (_, i) => `processes/m${i}.md`);
  const asked: string[] = [];
  const host = await changesHost(
    new Map(paths.map((path, i) => [path, [mergeRequest(i + 1, `designiq/release-${i}`)]])),
    async (_token, _repo, branch) => void asked.push(branch),
  );
  t.after(host.close);
  await host.changes();
  assert.equal(asked.length, 2001);
  // the first answer made room for the last: asked again, where a kept one would not be
  asked.length = 0;
  await host.changes();
  assert.ok(asked.includes("designiq/release-0"), "the oldest answer was let go");
});

test("Use main's version refuses while a colleague's editor is still connected though her presence lapsed (review)", async (t) => {
  const path = "processes/order.bpmn";
  const room = `acme/models/${path}`;
  // the room as server.ts reads it: a real Hocuspocus document, Petra (this host's local user) and Ana in it
  const doc = new Document(room);
  t.after(() => {
    doc.awareness.destroy(); // the check interval Document.destroy() leaves running
    doc.destroy();
  });
  const join = (login: string, name: string) => {
    const connection = { context: { user: { login, provider: "github" } }, messageAddress: room, send: () => {} };
    doc.addConnection(connection as never);
    const tab = new Awareness(new Y.Doc());
    tab.setLocalState({ user: { name, color: "#335de5" } });
    applyAwarenessUpdate(doc.awareness, encodeAwarenessUpdate(tab, [tab.clientID]), {
      source: "connection",
      connection,
    });
    const id = tab.clientID;
    tab.destroy();
    return { id, connection };
  };
  join("petra", "Petra");
  const ana = join("ana", "Ana Example");
  // her tab went to the background: the room's awareness dropped her state, her socket stays open
  removeAwarenessStates(doc.awareness, [ana.id], "timeout");

  const taken: string[] = [];
  const retired: string[] = [];
  const workspaces = {
    ensure: async () => "/nowhere",
    conflicts: async () => [path],
    fileAtCommit: async () => "<bpmn>main's</bpmn>",
    takeUpstream: async (_repo: unknown, p: string) => void taken.push(p),
    keepWorkspace: async () => {},
  } as unknown as ApiOptions["workspaces"];
  const server = startApi(0, {
    ...apiOptions!,
    workspaces,
    liveDocs: () => [room],
    // wired as server.ts wires them
    peersOf: () => peersOfDocument(doc),
    attended: () => attendedDocument(doc),
    occupants: (_room, login) => occupantsOf(doc, login),
    rooms: { retire: (r: string) => void retired.push(r), hold: () => () => {} },
  });
  await new Promise<void>((r) => server.once("listening", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const versions = async () =>
    (await (
      await fetch(`${at}/api/repos/acme/models/conflicts?path=${encodeURIComponent(path)}`)
    ).json()) as ConflictVersionsWire;
  const takeMain = () =>
    fetch(`${at}/api/repos/acme/models/conflicts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://live.test" },
      body: JSON.stringify({ path, keep: "main" }),
    });
  try {
    const shown = await versions();
    assert.equal(shown.openOnlyByYou, false, "the dialog keeps the button off");
    assert.deepEqual(shown.openBy, ["Petra (@petra)", "@ana"], "and names her by her login");
    const refused = await takeMain();
    assert.equal(refused.status, 409);
    const body = (await refused.json()) as { code: string; error: string };
    assert.equal(body.code, "conflict/live-session");
    assert.match(body.error, /\(by Petra \(@petra\), @ana\)/);
    assert.deepEqual([taken, retired], [[], []], "her editor keeps its room, main's version waits");

    // once her editor is gone, Petra's own is the only one: closed with the room, main's version taken
    doc.removeConnection(ana.connection as never);
    assert.equal((await versions()).openOnlyByYou, true);
    const done = await takeMain();
    assert.equal(done.status, 200);
    assert.deepEqual([taken, retired], [[path], [room]]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("a move, a delete and a folder's rename or delete refused for a colleague whose presence lapsed name her by her login (review of wave A)", async (t) => {
  const path = "processes/sales/quote.bpmn";
  const room = `acme/models/${path}`;
  const ws = tempDir("designiq-lapsed-");
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  mkdirSync(join(ws, "processes", "sales"), { recursive: true });
  writeFileSync(join(ws, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(ws, path), "<bpmn/>");
  // the room as server.ts reads it: Ana has the model open, her tab went to the background,
  // the room's awareness dropped her state, her socket stays open
  const doc = new Document(room);
  t.after(() => {
    doc.awareness.destroy(); // the check interval Document.destroy() leaves running
    doc.destroy();
  });
  const connection = { context: { user: { login: "ana", provider: "github" } }, messageAddress: room, send: () => {} };
  doc.addConnection(connection as never);
  const tab = new Awareness(new Y.Doc());
  tab.setLocalState({ user: { name: "Ana Example", color: "#335de5" } });
  applyAwarenessUpdate(doc.awareness, encodeAwarenessUpdate(tab, [tab.clientID]), {
    source: "connection",
    connection,
  });
  removeAwarenessStates(doc.awareness, [tab.clientID], "timeout");
  tab.destroy();

  const retired: string[] = [];
  const workspaces = {
    ensure: async () => ws,
    withRepo: <T>(_repo: unknown, op: () => Promise<T>) => op(),
    recordRenames: async () => {},
    isHostRepo: () => false,
  } as unknown as ApiOptions["workspaces"];
  const server = startApi(0, {
    ...apiOptions!,
    workspaces,
    liveDocs: () => [room],
    // wired as server.ts wires them
    peersOf: () => peersOfDocument(doc),
    attended: () => attendedDocument(doc),
    occupants: (_room, login) => occupantsOf(doc, login),
    rooms: { retire: (r: string) => void retired.push(r), hold: () => () => {} },
  });
  t.after(() => new Promise((r) => server.close(r)));
  await new Promise<void>((r) => server.once("listening", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (method: string, route: string, body?: unknown) =>
    fetch(`${at}/api/repos/acme/models/${route}`, {
      method,
      headers: { "content-type": "application/json", origin: "http://live.test" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  // the folder dialog names her
  const usage = (await (await call("GET", "folders?path=sales")).json()) as FolderUsageWire;
  assert.deepEqual(usage.openBy, [{ path, people: ["@ana"] }], "the dialog names her by her login");

  // and so does every refusal
  for (const [what, method, route, body, code] of [
    ["the folder's rename", "PATCH", "folders", { path: "sales", name: "deals" }, "folder/live-session"],
    ["the folder's delete", "DELETE", "folders?path=sales", undefined, "folder/live-session"],
    ["the move", "POST", "move", { paths: [path], folder: "" }, "move/live-session"],
    ["the delete", "POST", "delete", { paths: [path] }, "delete/live-session"],
  ] as const) {
    const refused = await call(method, route, body);
    assert.equal(refused.status, 409, what);
    const answer = (await refused.json()) as { code: string; error: string; details?: { people?: string[] } };
    assert.equal(answer.code, code, what);
    assert.match(answer.error, /@ana/, `${what} names her`);
    assert.deepEqual(answer.details?.people, ["@ana"], what);
  }
  assert.deepEqual(retired, [], "her editor keeps its room");
  assert.ok(existsSync(join(ws, path)), "nothing moved or went");
});

test("a repository route names why it refuses: the code with the message (review M72)", async () => {
  const res = await fetch(`${base}/api/repos/acme/other/processes`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "not a connected repository: acme/other", code: "repo/not-connected" });
});

test("none mode: a credential is ignored, not rejected — and the repo routes pass the gate", async () => {
  // a JWS-shaped bearer would hit the JWT branch on an authenticated host
  const bogus = await fetch(`${base}/api/me`, { headers: { authorization: "Bearer not.a.session" } });
  assert.equal(bogus.status, 200);
  assert.equal(((await bogus.json()) as Me).user.login, "petra");
  const stale = await fetch(`${base}/api/me`, { headers: { cookie: "designiq_sid=stale" } });
  assert.equal(stale.status, 200);
  const repos = await fetch(`${base}/api/repos`);
  assert.equal(repos.status, 200);
  assert.deepEqual(await repos.json(), []);
  const logout = await fetch(`${base}/api/logout`, { method: "POST" });
  assert.equal(logout.status, 200, "sign-out is a harmless no-op");
});

test("none mode: a browser request from another site is nobody — the local host is not the web's", async () => {
  const foreign: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, { origin: "https://evil.example" }];
  for (const headers of foreign) {
    const me = await fetch(`${base}/api/me`, { headers });
    assert.equal(me.status, 401, JSON.stringify(headers));
    const repos = await fetch(`${base}/api/repos`, { headers });
    assert.equal(repos.status, 401, JSON.stringify(headers));
  }
  const own: Record<string, string>[] = [
    { "sec-fetch-site": "same-origin" },
    { origin: "http://live.test" },
    { "sec-fetch-site": "none" },
  ];
  for (const headers of own) {
    const me = await fetch(`${base}/api/me`, { headers });
    assert.equal(me.status, 200, JSON.stringify(headers));
  }
});

test("isCrossSite: a Host this machine is not published under is another site, even same-origin to the browser (DNS rebinding, review L66, L74)", () => {
  const h = (headers: Record<string, string>) => (n: string) => headers[n];
  const pub = "http://designiq.local:8301";
  // rebinding: evil.example resolves to this machine, the page is same-origin to itself
  assert.equal(isCrossSite(h({ host: "evil.example:8301", "sec-fetch-site": "same-origin" }), pub), true);
  assert.equal(isCrossSite(h({ host: "evil.example:8301" }), pub), true);
  for (const ours of [
    "designiq.local:8301",
    "localhost:8301",
    "127.0.0.1:8080",
    "[::1]:8301",
    "DESIGNIQ.local",
    "10.77.0.15:8301",
    "app.localhost:8301",
    "designiq.local.:8301",
  ]) {
    assert.equal(isCrossSite(h({ host: ours, "sec-fetch-site": "same-origin" }), pub), false, ours);
  }
  // a compose service name or another DNS name, once the operator names it
  assert.equal(isCrossSite(h({ host: "live-host:8080" }), pub), true);
  allowHosts("live-host, host.docker.internal");
  assert.equal(isCrossSite(h({ host: "live-host:8080" }), pub), false);
  assert.equal(isCrossSite(h({ host: "HOST.docker.internal:8301" }), pub), false);
  allowHosts(undefined);
});

test("isCrossSite: same-site is another site unless the Origin is this host on another port (review of L66)", () => {
  const h = (headers: Record<string, string>) => (n: string) => headers[n];
  const pub = "http://designiq.example:8301";
  const host = "designiq.example:8301";
  assert.equal(
    isCrossSite(h({ host, "sec-fetch-site": "same-site", origin: "http://wiki.designiq.example" }), pub),
    true,
    "a sibling host",
  );
  assert.equal(
    isCrossSite(h({ host, "sec-fetch-site": "same-site", origin: "http://designiq.example:5173" }), pub),
    false,
    "the dev server on another port",
  );
  assert.equal(isCrossSite(h({ host, "sec-fetch-site": "same-site" }), pub), false, "a link followed from a sibling");
});
