/**
 * A page's live connection signs in with a ticket, not with the session id (finding
 * 1), over real HTTP (http/api.ts) and a real Hocuspocus with the real room hooks
 * (application/collab.ts) and @designiq/live-client:
 *
 * - /api/me answers a cookie session without its id: page script never holds the
 *   credential the HttpOnly cookie keeps from it; a bearer that sent the id (an
 *   editor) still gets it back;
 * - POST /api/ws-ticket gives the cookie a single-use ticket of one room, which signs
 *   one join of that room in, within a minute, and nothing else: no other room, no
 *   second join, no REST route;
 * - the join checks the write right as for the session itself: no right, no join;
 * - the session ended: no ticket, the join is refused as SESSION_EXPIRED; a new
 *   sign-in signs the open session in again over its socket.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { SESSION_EXPIRED } from "@designiq/contracts/live";
import type { Me, WsTicketWire } from "@designiq/contracts/live-host";
import { type LiveSession, type LiveSessionGroup, openLiveSession, openLiveSessionGroup } from "@designiq/live-client";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { WsTicketStore } from "../src/application/ws-tickets.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import type { GitProvider } from "../src/ports/git-provider.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const repo = (fullName: string): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: true,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
});
const MODELS = repo("acme/models");
const SECRET = repo("acme/secret");
const PATH = "processes/order.bpmn";
const ROOM = `${MODELS.fullName}/${PATH}`;

const cleanups: Array<() => unknown> = [];
const live: LiveSession[] = [];
const groups: LiveSessionGroup[] = [];
after(async () => {
  for (const session of live) session.destroy();
  for (const group of groups) group.destroy();
  for (const c of cleanups.reverse()) await c();
});

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** a Live Host: its REST side and its WebSocket side on one session store and one ticket store */
async function host() {
  const workspace = mkdtempSync(join(tmpdir(), "designiq-ws-ticket-"));
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(workspace, PATH), '<definitions id="order" />\n');
  writeFileSync(join(workspace, "processes/invoice.bpmn"), '<definitions id="invoice" />\n');
  const sessions = new SessionStore(new DatabaseSync(":memory:"));
  const wsTickets = new WsTicketStore();
  const registry = {
    get: (name: string) => [MODELS, SECRET].find((r) => r.fullName === name.toLowerCase()),
    list: () => [MODELS, SECRET],
  };
  // acme/secret: the person cannot write it
  const access = { canWrite: async (_s: unknown, r: ConnectedRepo) => r.fullName !== SECRET.fullName };
  const ws = new Server({
    port: 0,
    quiet: true,
    debounce: 20,
    maxDebounce: 100,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), MODELS.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions,
      access,
      registry,
      workspaces: { ensure: async () => workspace },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs: new Set<string>(),
      wsTickets,
    }),
  });
  await ws.listen();
  cleanups.push(() => ws.destroy());
  const http = startApi(0, {
    webDist: mkdtempSync(join(tmpdir(), "designiq-webdist-")),
    publicUrl: "http://live.test",
    github: {} as GitProvider,
    sessions,
    registry: registry as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: { ...access, invalidate: () => {} },
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: () => Promise.reject(new Error("no direct connections here")),
    maxDocBytes: 8_000_000,
    wsTickets,
  });
  cleanups.push(() => new Promise((r) => http.close(r)));
  await new Promise<void>((r) => http.once("listening", r));
  const api = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  return { api, wsUrl: `ws://127.0.0.1:${ws.address.port}`, sessions, ws };
}

/** what a page does: its cookie, never the id itself, asks for a ticket of the room */
const ticketOf = async (api: string, cookie: string, room: string): Promise<Response> =>
  fetch(`${api}/api/ws-ticket`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ room }),
  });

/** the token getter of the web app (components/live-editor.tsx): a ticket, or "" when there is none */
const pageToken = (api: string, jar: { cookie: string }) => async (room: string) => {
  const res = await ticketOf(api, jar.cookie, room);
  return res.ok ? ((await res.json()) as WsTicketWire).ticket : "";
};

test("/api/me gives a cookie session no session id; a bearer that sent it gets it back", async () => {
  const { api, sessions } = await host();
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const byCookie = await fetch(`${api}/api/me`, { headers: { cookie: `designiq_sid=${petra.id}` } });
  assert.equal(byCookie.status, 200);
  const page = (await byCookie.json()) as Me;
  assert.equal(page.user.login, "petra");
  assert.equal("wsToken" in page, false, "page script gets no credential");
  const byBearer = (await (
    await fetch(`${api}/api/me`, { headers: { authorization: `Bearer ${petra.id}` } })
  ).json()) as Me;
  assert.equal(byBearer.wsToken, petra.id, "an editor's own bearer comes back to it");
});

test("a ticket signs one join of its room in, once, and is no REST bearer", async () => {
  const { api, wsUrl, sessions } = await host();
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const cookie = `designiq_sid=${petra.id}`;

  // the page's own way: the getter asks for a ticket at its sign-in, and the room syncs
  const session = openLiveSession({
    url: wsUrl,
    room: ROOM,
    token: pageToken(api, { cookie }),
    WebSocketPolyfill: WebSocket,
  });
  live.push(session);
  await session.whenSynced(8000);
  assert.match(session.content.toString(), /<definitions id="order"/);

  // a ticket by hand: nothing but one join of its room
  const minted = await ticketOf(api, cookie, ROOM);
  assert.equal(minted.status, 200);
  const { ticket } = (await minted.json()) as WsTicketWire;
  const asBearer = await fetch(`${api}/api/me`, { headers: { authorization: `Bearer ${ticket}` } });
  assert.equal(asBearer.status, 401, "a ticket is no REST bearer");
  assert.equal(((await asBearer.json()) as { code?: string }).code, "auth/invalid-token");
  const refusals: string[] = [];
  const elsewhere = openLiveSession({
    url: wsUrl,
    room: `${MODELS.fullName}/processes/other.bpmn`,
    token: ticket,
    WebSocketPolyfill: WebSocket,
    onAuthenticationFailed: (reason) => refusals.push(reason),
  });
  live.push(elsewhere);
  await until("the other room refused", () => refusals.length === 1);
  assert.deepEqual(refusals, [SESSION_EXPIRED], "a ticket of another room signs nothing in");
  // a ticket dies at its first try, the wrong room's too: its own room refuses it now
  const replay: string[] = [];
  const again = openLiveSession({
    url: wsUrl,
    room: ROOM,
    token: ticket,
    WebSocketPolyfill: WebSocket,
    onAuthenticationFailed: (reason) => replay.push(reason),
  });
  live.push(again);
  await until("the replay refused", () => replay.length === 1);
  assert.deepEqual(replay, [SESSION_EXPIRED]);

  // a ticket is asked for with the cookie (or a bearer) only
  assert.equal((await ticketOf(api, "", ROOM)).status, 401);
  assert.equal((await fetch(`${api}/api/ws-ticket`, { headers: { cookie } })).status, 405);
  assert.equal((await ticketOf(api, cookie, "")).status, 400);
});

test("a ticket is minted for a room's shape only, alike for every repository name (review of finding 1)", async () => {
  const { api, sessions } = await host();
  const nobody = sessions.create({ login: "nobody", name: "Nobody", avatarUrl: null, provider: "oidc" });
  const cookie = `designiq_sid=${nobody.id}`;
  for (const room of [
    "x",
    MODELS.fullName,
    `${MODELS.fullName}/`,
    `${MODELS.fullName}//order.bpmn`,
    `${MODELS.fullName}/processes/../order.bpmn`,
    `${MODELS.fullName}/processes/.order.bpmn`,
    `${MODELS.fullName}/processes/order.txt`,
    `${MODELS.fullName}/processes/${"a".repeat(1024)}.bpmn`,
  ]) {
    assert.equal((await ticketOf(api, cookie, room)).status, 400, `no ticket for ${room.slice(0, 60)}`);
  }
  // a connected repository and one that is not get the same answer: the mint tells
  // nobody which repositories are connected, the join decides (finding 17)
  for (const room of [ROOM, `${SECRET.fullName}/${PATH}`, `acme/nope/${PATH}`, `acme/.github/${PATH}`]) {
    const res = await ticketOf(api, cookie, room);
    assert.equal(res.status, 200, room);
    assert.equal(typeof ((await res.json()) as WsTicketWire).ticket, "string");
  }
});

test("a ticket's join checks the write right as the session's would, and an ended session gets none", async () => {
  const { api, wsUrl, sessions } = await host();
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const jar = { cookie: `designiq_sid=${petra.id}` };

  // a repository the person cannot write: the ticket is given, the join refused
  const denied: string[] = [];
  const secret = openLiveSession({
    url: wsUrl,
    room: `${SECRET.fullName}/${PATH}`,
    token: pageToken(api, jar),
    WebSocketPolyfill: WebSocket,
    onAuthenticationFailed: (reason) => denied.push(reason),
  });
  live.push(secret);
  await until("the join refused", () => denied.length === 1);
  assert.deepEqual(denied, ["permission-denied"]);

  // the session ends (a sign-out in another tab): no ticket, SESSION_EXPIRED; a new
  // sign-in, and the open session signs in again with a ticket of the new cookie
  const session = openLiveSession({ url: wsUrl, room: ROOM, token: pageToken(api, jar), WebSocketPolyfill: WebSocket });
  live.push(session);
  let syncs = 0;
  session.onSynced(() => syncs++);
  await until("first sync", () => syncs === 1);
  sessions.delete(petra.id);
  assert.equal((await ticketOf(api, jar.cookie, ROOM)).status, 401, "no ticket for an ended session");
  const blocked: string[] = [];
  const late = openLiveSession({
    url: wsUrl,
    room: ROOM,
    token: pageToken(api, jar),
    WebSocketPolyfill: WebSocket,
    onAuthenticationFailed: (reason) => blocked.push(reason),
  });
  live.push(late);
  await until("the late join refused", () => blocked.length === 1);
  assert.deepEqual(blocked, [SESSION_EXPIRED], "the page is asked to sign in again");

  const fresh = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  jar.cookie = `designiq_sid=${fresh.id}`;
  late.reauthenticate();
  await until("signed in again over the same socket", () => late.content.toString().includes("order"));
});

test("a board's models on one socket: each room signs in with a ticket of its own", async () => {
  const { api, wsUrl, sessions } = await host();
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const asked: string[] = [];
  const getter = pageToken(api, { cookie: `designiq_sid=${petra.id}` });
  const group = openLiveSessionGroup({
    url: wsUrl,
    token: (room: string) => {
      asked.push(room);
      return getter(room);
    },
    WebSocketPolyfill: WebSocket,
  });
  groups.push(group);
  const order = group.open(ROOM);
  const invoice = group.open(`${MODELS.fullName}/processes/invoice.bpmn`);
  await Promise.all([order.whenSynced(8000), invoice.whenSynced(8000)]);
  assert.match(invoice.content.toString(), /id="invoice"/);
  assert.deepEqual(asked.sort(), [ROOM, `${MODELS.fullName}/processes/invoice.bpmn`].sort());
});
