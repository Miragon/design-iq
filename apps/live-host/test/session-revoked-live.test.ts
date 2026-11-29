/**
 * An open room connection ends with what admitted it (review H24, M53, M79),
 * on a real Hocuspocus with the real room hooks (src/application/collab.ts),
 * a real SessionStore and LiveGrants (src/application/live-grants.ts), and
 * @designiq/live-client:
 *
 * - a sign-out ends every room of the session at once, readers included; the
 *   client hears SESSION_EXPIRED as a refused sign-in (no doc close), keeps
 *   its document, and a new sign-in brings what it changed meanwhile;
 * - the end of a session (its age, its row deleted) refuses the next edit and
 *   ends the connection; the sweep ends a reader's;
 * - a write right the provider takes away ends the connection
 *   ("permission-denied"); a provider that cannot answer ends nothing and the
 *   edits keep landing;
 * - a board's rooms on one socket end together and sign in again together;
 * - a widget ticket's connection ends with the session that minted it, or
 *   at its bearer JWT's expiry.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { SESSION_EXPIRED } from "@designiq/contracts/live";
import { type LiveSession, type LiveSessionGroup, openLiveSession, openLiveSessionGroup } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { type Session, SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { ACCESS_REVOKED, LiveGrants } from "../src/application/live-grants.ts";
import { WsTicketStore } from "../src/application/ws-tickets.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const ALICE = { login: "alice", name: "Alice", avatarUrl: null, provider: "oidc" };
const BOB = { login: "bob", name: "Bob", avatarUrl: null, provider: "oidc" };
const HOURS = 60 * 60 * 1000;

const servers: Server[] = [];
const sessions: LiveSession[] = [];
const groups: LiveSessionGroup[] = [];
const stops: Array<() => void> = [];
after(async () => {
  for (const session of sessions) session.destroy();
  for (const group of groups) group.destroy();
  for (const stop of stops) stop();
  await Promise.all(servers.map((server) => server.destroy()));
});

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** the provider's answer to "may write" per login; "error": it cannot answer */
type Right = boolean | "error";

/**
 * A Live Host's room side with its real session store and grants. The
 * provider's answers are the test's (`rights`); the access check behaves as
 * AccessCache does for an open connection: a definite no revokes, an error
 * does not. `checks` counts how often the provider was asked.
 */
async function liveHost(files: Record<string, string>) {
  const workspace = mkdtempSync(join(tmpdir(), "designiq-session-revoked-"));
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  for (const [path, text] of Object.entries(files)) writeFileSync(join(workspace, path), text);
  const db = new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const rights = new Map<string, Right>();
  const listeners = new Set<(sessionId?: string) => void>();
  const access = {
    checks: 0,
    canWrite: async (session: Session) => rights.get(session.user.login) === true,
    revoked: async (session: Session) => {
      access.checks++;
      const right = rights.get(session.user.login);
      if (right === "error") throw new Error("the provider does not answer");
      return right === false;
    },
    onInvalidate: (listener: (sessionId?: string) => void) => listeners.add(listener),
    /** what AccessCache.invalidate() does for the open connections */
    invalidate: (sessionId?: string) => listeners.forEach((listener) => listener(sessionId)),
  };
  const registry = { get: (name: string) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) };
  const grants = new LiveGrants({ sessions: store, access, registry, log: () => {} });
  const wsTickets = new WsTicketStore();
  const server = new Server({
    port: 0,
    quiet: true,
    debounce: 20,
    maxDebounce: 100,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: store,
      access,
      registry,
      workspaces: { ensure: async () => workspace },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs: new Set<string>(),
      wsTickets,
      grants,
    }),
  });
  servers.push(server);
  await server.listen();
  const signIn = (user = ALICE): Session => {
    rights.set(user.login, true);
    return store.create(user);
  };
  /** the session's age, set back: it ended `ago` ms ago (a session lasts 12 h from its sign-in) */
  const age = (session: Session, ago = 1000): void =>
    void db.prepare("UPDATE sessions SET created_at = ? WHERE id = ?").run(Date.now() - 12 * HOURS - ago, session.id);
  return {
    server,
    store,
    grants,
    rights,
    access,
    wsTickets,
    signIn,
    age,
    url: `ws://127.0.0.1:${server.address.port}`,
    text: (room: string): string => server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "",
  };
}

/** a client's session on one room, with what it heard */
function open(url: string, room: string, token: () => string) {
  const heard = { refusals: [] as string[], closes: [] as string[], syncs: 0, unsynced: -1, online: false };
  const session = openLiveSession({
    url,
    room,
    token,
    WebSocketPolyfill: WebSocket,
    onAuthenticationFailed: (reason) => heard.refusals.push(reason),
  });
  sessions.push(session);
  session.onSynced(() => heard.syncs++);
  session.onUnsynced((count) => (heard.unsynced = count));
  session.onDocClose((reason) => heard.closes.push(reason));
  session.onOnline((up) => (heard.online = up));
  return { session, heard };
}

const ROOM = (name: string): string => `${REPO.fullName}/processes/${name}.bpmn`;
const model = (name: string): Record<string, string> => ({
  [`processes/${name}.bpmn`]: `<definitions id="${name}" />\n`,
});

test("a sign-out ends the session's open room at once: the client hears SESSION_EXPIRED, keeps its edit, and a new sign-in brings it", async () => {
  const host = await liveHost(model("signout"));
  const morning = host.signIn();
  let token = morning.id;
  const alice = open(host.url, ROOM("signout"), () => token);
  await until("first sync", () => alice.heard.syncs === 1 && alice.heard.unsynced === 0);
  assert.equal(host.grants.size, 1, "the connection carries its grant");

  // the sign-out, as POST /api/logout does it
  host.store.delete(morning.id);
  host.grants.endSession(morning.id);
  await until("refused", () => alice.heard.refusals.length === 1);
  assert.deepEqual(alice.heard.refusals, [SESSION_EXPIRED], "the editor asks for a sign-in");
  assert.deepEqual(alice.heard.closes, [], "a refusal, not a closed room: no reload asked for");
  assert.equal(alice.heard.online, true, "the socket stays");
  assert.equal(host.grants.size, 0);

  // what is typed now goes nowhere: the host takes nothing from a signed-out session
  updateText(alice.session.content, '<definitions id="signout" v="after the sign-out" />\n');
  await pause(300);
  assert.doesNotMatch(host.text(ROOM("signout")), /after the sign-out/);
  assert.ok(alice.heard.unsynced > 0, "held in the tab");

  // signed in again: the same document signs in with the new token and sends what it kept
  token = host.signIn().id;
  alice.session.reauthenticate();
  await until("synced again", () => alice.heard.syncs === 2 && alice.heard.unsynced === 0);
  await until("the edit is in the room", () => host.text(ROOM("signout")).includes("after the sign-out"));
});

test("a session that ends while its connection is open: the next edit is refused, the sweep ends a reader", async () => {
  const host = await liveHost({ ...model("ended"), ...model("read") });
  const writer = host.signIn();
  const reader = host.signIn(BOB);
  const alice = open(host.url, ROOM("ended"), () => writer.id);
  const bob = open(host.url, ROOM("read"), () => reader.id);
  await until("both synced", () => alice.heard.syncs === 1 && bob.heard.syncs === 1);

  // twelve hours since the sign-in, while the tab stayed open
  host.age(writer);
  await pause(1100); // a document change reads its session at most once a second
  updateText(alice.session.content, '<definitions id="ended" v="after the end" />\n');
  await until("refused at the edit", () => alice.heard.refusals.length === 1);
  assert.deepEqual(alice.heard.refusals, [SESSION_EXPIRED]);
  await pause(200);
  assert.doesNotMatch(host.text(ROOM("ended")), /after the end/, "the edit did not land");
  assert.ok(alice.heard.unsynced > 0, "the refused edit is held in the tab");

  // a reader sends no edit: the sweep ends it
  host.age(reader);
  assert.deepEqual(bob.heard.refusals, []);
  await host.grants.check();
  await until("the reader is ended", () => bob.heard.refusals.length === 1);
  assert.deepEqual(bob.heard.refusals, [SESSION_EXPIRED]);
  assert.equal(host.grants.size, 0);
});

test("a right taken away ends the connection; a provider that cannot answer ends nothing", async () => {
  const host = await liveHost(model("rights"));
  const s = host.signIn();
  const alice = open(host.url, ROOM("rights"), () => s.id);
  await until("synced", () => alice.heard.syncs === 1);

  // an outage: the webhook's invalidation and a sweep ask, nobody answers
  host.rights.set("alice", "error");
  host.access.invalidate();
  await host.grants.check();
  assert.ok(host.access.checks >= 2, "the provider was asked");
  updateText(alice.session.content, '<definitions id="rights" v="during the outage" />\n');
  await until("the edit lands", () => host.text(ROOM("rights")).includes("during the outage"));
  assert.deepEqual(alice.heard.refusals, [], "a writer stays connected through an outage");

  // the provider says no: the invalidation (a webhook, a membership change) ends it at once
  host.rights.set("alice", false);
  host.access.invalidate();
  await until("ended", () => alice.heard.refusals.length === 1);
  assert.deepEqual(alice.heard.refusals, [ACCESS_REVOKED], "a refused right, as at a join");
  updateText(alice.session.content, '<definitions id="rights" v="after the revocation" />\n');
  await pause(300);
  assert.doesNotMatch(host.text(ROOM("rights")), /after the revocation/);
});

test("an invalidation for one session checks that session's connections only", async () => {
  const host = await liveHost({ ...model("one"), ...model("other") });
  const a = host.signIn();
  const b = host.signIn(BOB);
  const alice = open(host.url, ROOM("one"), () => a.id);
  const bob = open(host.url, ROOM("other"), () => b.id);
  await until("both synced", () => alice.heard.syncs === 1 && bob.heard.syncs === 1);
  host.rights.set("alice", false);
  host.rights.set("bob", false);
  host.access.invalidate(b.id); // bob's overview refresh
  await until("bob ended", () => bob.heard.refusals.length === 1);
  await pause(200);
  assert.deepEqual(alice.heard.refusals, [], "alice's connection was not asked about");
});

test("a board's rooms on one socket end together at the sign-out and sign in again together", async () => {
  const host = await liveHost({ ...model("a"), ...model("b") });
  let token = host.signIn().id;
  const group = openLiveSessionGroup({ url: host.url, token: () => token, WebSocketPolyfill: WebSocket });
  groups.push(group);
  const refusals: string[] = [];
  const closes: string[] = [];
  const opened = ["a", "b"].map((name) => {
    const session = group.open(ROOM(name), { onAuthenticationFailed: (reason) => refusals.push(reason) });
    const state = { syncs: 0, unsynced: -1 };
    session.onSynced(() => state.syncs++);
    session.onUnsynced((count) => (state.unsynced = count));
    session.onDocClose((reason) => closes.push(reason));
    return { session, state };
  });
  await until("both synced", () => opened.every((o) => o.state.syncs === 1));
  assert.equal(host.grants.size, 2);

  host.grants.endSession(token);
  await until("both refused", () => refusals.length === 2);
  assert.deepEqual(refusals, [SESSION_EXPIRED, SESSION_EXPIRED]);
  assert.deepEqual(closes, [], "no model node reads its document as closed");
  updateText(opened[0]!.session.content, '<definitions id="a" v="on the board" />\n');

  token = host.signIn().id;
  group.reauthenticate();
  await until("both back", () => opened.every((o) => o.state.syncs === 2 && o.state.unsynced === 0));
  await until("the board's edit is in its model's room", () => host.text(ROOM("a")).includes("on the board"));
});

test("a widget ticket's connection ends with the session that minted it, or at its bearer's expiry", async () => {
  const host = await liveHost({ ...model("widget"), ...model("bearer") });
  const minter = host.signIn();
  const ticket = host.wsTickets.issue(ALICE, ROOM("widget"), minter);
  const widget = open(host.url, ROOM("widget"), () => ticket);
  await until("synced", () => widget.heard.syncs === 1);
  host.store.delete(minter.id);
  host.grants.endSession(minter.id);
  await until("ended with its session", () => widget.heard.refusals.length === 1);
  assert.deepEqual(widget.heard.refusals, [SESSION_EXPIRED]);

  // a ticket minted on a bearer JWT (an MCP client's): the connection lasts until the token expires
  host.rights.set("alice", true);
  const jwt: Session = { id: "oidc:alice", user: ALICE, createdAt: Date.now(), expiresAt: Date.now() + 600 };
  const second = host.wsTickets.issue(ALICE, ROOM("bearer"), jwt);
  const bearer = open(host.url, ROOM("bearer"), () => second);
  await until("synced", () => bearer.heard.syncs === 1);
  await pause(700);
  updateText(bearer.session.content, '<definitions id="bearer" v="after the token expired" />\n');
  await until("refused once the token expired", () => bearer.heard.refusals.length === 1);
  assert.deepEqual(bearer.heard.refusals, [SESSION_EXPIRED]);
  await pause(200);
  assert.doesNotMatch(host.text(ROOM("bearer")), /after the token expired/);

  // a ticket whose minting session ended before it was redeemed admits nothing
  const gone = host.signIn();
  const late = host.wsTickets.issue(ALICE, ROOM("widget"), gone);
  host.store.delete(gone.id);
  const refused = open(host.url, ROOM("widget"), () => late);
  await until("refused at the join", () => refused.heard.refusals.length === 1);
  assert.deepEqual(refused.heard.refusals, [SESSION_EXPIRED]);
});
