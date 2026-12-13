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
 *   at its bearer JWT's expiry, and a fresh ticket signs the same document in
 *   again;
 * - a sign-out while a join is checked or its room loads: the messages the
 *   client queued behind its sign-in neither land nor are answered.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { SESSION_EXPIRED } from "@designiq/contracts/live";
import { type LiveSession, type LiveSessionGroup, openLiveSession, openLiveSessionGroup } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import { type Session, SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { ACCESS_REVOKED, LiveGrants } from "../src/application/live-grants.ts";
import { WsTicketStore } from "../src/application/ws-tickets.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { installLogger, type LogLevel } from "../src/log.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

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
/** removed once every server is destroyed: a removal that throws ends the hook, and a server
 *  not yet destroyed then kept the process listening until the exit guard ended the run */
const dirs: string[] = [];
after(async () => {
  for (const session of sessions) session.destroy();
  for (const group of groups) group.destroy();
  for (const stop of stops) stop();
  await Promise.all(servers.map((server) => server.destroy()));
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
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

/** a step of a join the test holds until it says so: `reached` once the join is there */
function holdable() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const hold = { held: false, reached: false, release: () => open() };
  return {
    hold,
    /** what the host awaits at that step: nothing unless `held` */
    step: async (): Promise<void> => {
      if (!hold.held) return;
      hold.reached = true;
      await gate;
    },
  };
}

/**
 * A Live Host's room side with its real session store and grants. The
 * provider's answers are the test's (`rights`); the access check behaves as
 * AccessCache does for an open connection: a definite no revokes, an error
 * does not. `checks` counts how often the provider was asked. `asking` holds a
 * join while its write right is asked, `loading` while its room loads.
 * `dataDir`: the sessions live in its live.db, which the host's tools open too.
 */
async function liveHost(files: Record<string, string>, { dataDir }: { dataDir?: string } = {}) {
  const asking = holdable();
  const loading = holdable();
  const workspace = tempDir("designiq-session-revoked-");
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  for (const [path, text] of Object.entries(files)) writeFileSync(join(workspace, path), text);
  const db = dataDir ? openLiveDb(join(dataDir, "live.db")) : new DatabaseSync(":memory:");
  const store = new SessionStore(db);
  const rights = new Map<string, Right>();
  const listeners = new Set<(covers?: (session: Session) => boolean) => void>();
  const access = {
    checks: 0,
    canWrite: async (session: Session) => {
      await asking.step();
      return rights.get(session.user.login) === true;
    },
    revoked: async (session: Session) => {
      access.checks++;
      const right = rights.get(session.user.login);
      if (right === "error") throw new Error("the provider does not answer");
      return right === false;
    },
    onInvalidate: (listener: (covers?: (session: Session) => boolean) => void) => listeners.add(listener),
    /** what AccessCache.invalidate() does for the open connections: all of them, or
     *  every one of the person `of` is (the answers are the person's) */
    invalidate: (of?: Session) =>
      listeners.forEach((listener) =>
        listener(of === undefined ? undefined : (session) => session.user.login === of.user.login),
      ),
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
      // a room's load starts with this wait (a rename in flight): the test holds it there
      migrations: { settled: loading.step, isRetired: () => false, forget: () => {} },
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
    void db
      .prepare("UPDATE sessions SET created_at = ? WHERE id = ?")
      // live.db keeps a session by the SHA-256 of its id (adapters/sqlite/sessions.ts)
      .run(Date.now() - 12 * HOURS - ago, createHash("sha256").update(session.id).digest("hex"));
  return {
    server,
    store,
    grants,
    rights,
    access,
    wsTickets,
    signIn,
    age,
    asking: asking.hold,
    loading: loading.hold,
    workspace,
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

/** lib0's variable-length unsigned integer, as Hocuspocus frames every message */
function varUint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  for (;;) {
    const byte = rest & 0x7f;
    rest = Math.floor(rest / 128);
    if (rest === 0) return [...bytes, byte];
    bytes.push(byte | 0x80);
  }
}
const varBytes = (bytes: Uint8Array): number[] => [...varUint(bytes.length), ...bytes];
const varString = (text: string): number[] => varBytes(new TextEncoder().encode(text));

/** what a raw client hears of the host: one entry per message, `kind` and what it says */
interface Heard {
  kind: "authenticated" | "refused" | "closed" | "sync-step-1" | "document" | "update" | "other";
  says?: string;
}

/**
 * A client on the wire itself (Hocuspocus' protocol, by hand): it sends what it
 * likes the moment it likes, so a test can queue messages behind its sign-in,
 * which @designiq/live-client never does (it waits for the answer).
 */
async function rawClient(url: string, room: string) {
  const ws = new WebSocket(url);
  const heard: Heard[] = [];
  ws.on("message", (data: Buffer) => {
    let at = 0;
    const uint = (): number => {
      let value = 0;
      for (let shift = 1; ; shift *= 128) {
        const byte = data[at++]!;
        value += (byte & 0x7f) * shift;
        if (byte < 0x80) return value;
      }
    };
    const text = (): string => {
      const length = uint();
      at += length;
      return data.subarray(at - length, at).toString("utf8");
    };
    text(); // the room
    const type = uint();
    if (type === 2) {
      const auth = uint();
      heard.push(
        auth === 2 ? { kind: "authenticated" } : auth === 1 ? { kind: "refused", says: text() } : { kind: "other" },
      );
    } else if (type === 7) heard.push({ kind: "closed", says: text() });
    else if (type === 0 || type === 4) {
      const step = uint();
      heard.push({ kind: step === 0 ? "sync-step-1" : step === 1 ? "document" : "update" });
    } else heard.push({ kind: "other" });
  });
  await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
  stops.push(() => ws.terminate());
  const send = (type: number, payload: number[]): void =>
    ws.send(new Uint8Array([...varString(room), type, ...payload]));
  return {
    heard,
    /** the sign-in: the token */
    signIn: (token: string) => send(2, [0, ...varString(token)]),
    /** a Yjs update that inserts `text` at the start of the room's content */
    write: (text: string) => {
      const doc = new Y.Doc();
      doc.getText("content").insert(0, text);
      send(0, [2, ...varBytes(Y.encodeStateAsUpdate(doc))]);
    },
    /** asks for the whole document (sync step 1 with an empty state) */
    ask: () => send(0, [0, ...varBytes(Y.encodeStateVector(new Y.Doc()))]),
  };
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

test("a connection that ends with its session is an info line, no error line operators alert on", async (t) => {
  const saved = { ...console };
  t.after(() => Object.assign(console, saved));
  const lines: Array<[LogLevel, string]> = [];
  installLogger({ format: "text", level: "info", write: (line, level) => void lines.push([level, line]) });
  const host = await liveHost(model("logged"));
  const writer = host.signIn();
  const alice = open(host.url, ROOM("logged"), () => writer.id);
  await until("synced", () => alice.heard.syncs === 1 && alice.heard.unsynced === 0);

  // the session ends while the tab is open, and the tab sends an edit
  host.age(writer);
  await pause(1100); // a document change reads its session at most once a second
  updateText(alice.session.content, '<definitions id="logged" v="after the end" />\n');
  await until("refused at the edit", () => alice.heard.refusals.length === 1);
  await until("Hocuspocus logged the close", () => lines.some(([, line]) => line.includes("because of exception")));
  const closing = lines.filter(([, line]) => line.includes("because of exception"));
  assert.match(closing[0]![1], /ConnectionEnded: acme\/models\/processes\/logged\.bpmn: session-expired/);
  assert.deepEqual(
    closing.map(([level]) => level),
    closing.map(() => "info"),
  );
  assert.deepEqual(
    lines.filter(([level]) => level === "error" || level === "warn"),
    [],
  );
});

test("a session the hourly sweep deletes ends its open connections at the check that follows (server.ts)", async () => {
  const host = await liveHost(model("swept"));
  const reader = host.signIn(BOB);
  const bob = open(host.url, ROOM("swept"), () => reader.id);
  await until("synced", () => bob.heard.syncs === 1);

  // past its working day: the sweep deletes the row, then the connections of stored
  // sessions are checked again, as server.ts does after a sweep that deleted any
  host.age(reader);
  assert.equal(host.store.sweep(), 1, "the sweep deleted the ended session");
  await host.grants.check((grant) => grant.sessionId !== undefined);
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

test("an invalidation for one person checks that person's connections only, those of each of their sessions", async () => {
  const host = await liveHost({ ...model("one"), ...model("other") });
  const a = host.signIn();
  const b = host.signIn(BOB);
  // bob in a second browser (or an editor): another session of the same person
  const b2 = host.signIn(BOB);
  const alice = open(host.url, ROOM("one"), () => a.id);
  const bob = open(host.url, ROOM("other"), () => b.id);
  const bobElsewhere = open(host.url, ROOM("one"), () => b2.id);
  await until("all synced", () => alice.heard.syncs === 1 && bob.heard.syncs === 1 && bobElsewhere.heard.syncs === 1);
  host.rights.set("alice", false);
  host.rights.set("bob", false);
  host.access.invalidate(b); // bob's overview refresh, in his first browser
  await until("bob ended", () => bob.heard.refusals.length === 1);
  await until("bob's other session ended too", () => bobElsewhere.heard.refusals.length === 1);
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

test("a widget ticket's connection ends with the session that minted it, or at its bearer's expiry; a fresh ticket signs it in again", async () => {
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
  let second = host.wsTickets.issue(ALICE, ROOM("bearer"), jwt);
  const bearer = open(host.url, ROOM("bearer"), () => second);
  // a colleague edits the same model in the web app meanwhile
  const bob = host.signIn(BOB);
  const colleague = open(host.url, ROOM("bearer"), () => bob.id);
  await until("synced", () => bearer.heard.syncs === 1 && colleague.heard.syncs === 1);
  await pause(700);
  updateText(bearer.session.content, '<definitions id="bearer" v="after the token expired" />\n');
  await until("refused once the token expired", () => bearer.heard.refusals.length === 1);
  assert.deepEqual(bearer.heard.refusals, [SESSION_EXPIRED]);
  await pause(200);
  assert.doesNotMatch(host.text(ROOM("bearer")), /after the token expired/);
  colleague.session.content.insert(0, "<!-- the colleague's -->\n");

  // the widget mints a fresh ticket with the client's renewed token and signs the same
  // session in again (apps/web mcp-app/core/live.ts): what it held lands next to the colleague's
  const renewed: Session = { ...jwt, expiresAt: Date.now() + 60_000 };
  second = host.wsTickets.issue(ALICE, ROOM("bearer"), renewed);
  bearer.session.reauthenticate();
  await until("live again", () => bearer.heard.syncs === 2 && bearer.heard.unsynced === 0);
  await until("both edits in the room", () => {
    const text = host.text(ROOM("bearer"));
    return text.includes("after the token expired") && text.includes("the colleague's");
  });
  await until("the widget has the colleague's", () => bearer.session.content.toString() === host.text(ROOM("bearer")));
  assert.equal(bearer.heard.refusals.length, 1);

  // a ticket whose minting session ended before it was redeemed admits nothing
  const gone = host.signIn();
  const late = host.wsTickets.issue(ALICE, ROOM("widget"), gone);
  host.store.delete(gone.id);
  const refused = open(host.url, ROOM("widget"), () => late);
  await until("refused at the join", () => refused.heard.refusals.length === 1);
  assert.deepEqual(refused.heard.refusals, [SESSION_EXPIRED]);
});

test("a join's first message tracks its connection: a sign-out right after reaches it, the client hears why before the close", () => {
  const store = new SessionStore(new DatabaseSync(":memory:"));
  const grants = new LiveGrants({
    sessions: store,
    access: { revoked: async () => false },
    registry: { get: () => REPO },
    log: () => {},
  });
  const said: string[] = [];
  const connection = {
    messageAddress: ROOM("first"),
    send: () => void said.push("why"),
    close: (event?: { reason: string }) => void said.push(`closed: ${event?.reason}`),
    onClose: () => undefined,
  };
  const s = store.create(ALICE);
  const grant = grants.ofSession(s, REPO.fullName, ROOM("first"));
  assert.ok(grant, "the session holds: the join is admitted");
  // a message Hocuspocus applies before the join completes (connected)
  assert.equal(grants.refusal(grant, false, connection), undefined);
  assert.equal(grants.size, 1, "tracked from its first message on");
  store.delete(s.id);
  grants.endSession(s.id);
  assert.deepEqual(said, ["why", `closed: ${SESSION_EXPIRED}`], "the sign-out reached it");
  grants.track(connection, grant); // the join completes: tracked once, nothing said twice
  assert.deepEqual(said, ["why", `closed: ${SESSION_EXPIRED}`]);

  // no connection handed over: every message reads the session until the join tracks it
  const t = store.create(ALICE);
  const pending = grants.ofSession(t, REPO.fullName, ROOM("first"));
  assert.ok(pending);
  store.delete(t.id);
  assert.equal(grants.refusal(pending, false), SESSION_EXPIRED, "an awareness message right after the sign-out");
  assert.equal(grants.ofSession(t, REPO.fullName, ROOM("first")), undefined, "a session gone by then admits no join");
});

test("a sign-out while a join's write right is asked: the join is refused, nothing it queued lands or is answered", async () => {
  const host = await liveHost(model("asked"));
  const s = host.signIn();
  host.asking.held = true;
  const client = await rawClient(host.url, ROOM("asked"));
  client.signIn(s.id);
  // queued behind the sign-in while the host asks the provider
  client.write("written after the sign-out ");
  client.ask();
  await until("the right is asked", () => host.asking.reached);
  // the sign-out, as POST /api/logout does it, while the provider answers
  host.store.delete(s.id);
  host.grants.endSession(s.id);
  host.asking.release();
  await until("refused", () => client.heard.some((h) => h.kind === "refused"));
  await pause(300);
  assert.deepEqual(client.heard, [{ kind: "refused", says: SESSION_EXPIRED }], "refused at the join, never signed in");
  assert.doesNotMatch(host.text(ROOM("asked")), /after the sign-out/);
  assert.doesNotMatch(readFileSync(join(host.workspace, "processes/asked.bpmn"), "utf8"), /after the sign-out/);
  assert.equal(host.grants.size, 0);
});

test("a sign-out while a joining room loads: the messages queued behind the sign-in neither land nor are answered", async () => {
  const host = await liveHost(model("loads"));
  const s = host.signIn();
  host.loading.held = true;
  const client = await rawClient(host.url, ROOM("loads"));
  client.signIn(s.id);
  await until("signed in, the room loads", () => host.loading.reached);
  // queued behind the sign-in: the room is not there yet
  client.write("written after the sign-out ");
  client.ask();
  await pause(100);
  host.store.delete(s.id);
  host.grants.endSession(s.id);
  host.loading.release();
  await until("refused", () => client.heard.some((h) => h.kind === "refused"));
  await pause(300);
  assert.deepEqual(
    client.heard.filter((h) => h.kind !== "other"),
    [{ kind: "authenticated" }, { kind: "refused", says: SESSION_EXPIRED }, { kind: "closed", says: SESSION_EXPIRED }],
    "the client hears why, then the room closes: no document served, no update confirmed",
  );
  assert.doesNotMatch(host.text(ROOM("loads")), /after the sign-out/);
  assert.doesNotMatch(readFileSync(join(host.workspace, "processes/loads.bpmn"), "utf8"), /after the sign-out/);
  assert.equal(host.grants.size, 0);
});

test("forget-user.ts ends what designIQ stores, a bearer JWT's widget room lasts until the token expires (as docs/on-prem says)", async () => {
  const dataDir = tempDir("designiq-forget-");
  dirs.push(dataDir);
  const host = await liveHost({ ...model("tab"), ...model("agent") }, { dataDir });
  const stored = host.signIn();
  const tab = open(host.url, ROOM("tab"), () => stored.id);
  // a widget's ticket minted on an MCP client's bearer JWT, which designIQ does not store
  const jwt: Session = { id: "oidc:alice", user: ALICE, createdAt: Date.now(), expiresAt: Date.now() + 60_000 };
  const ticket = host.wsTickets.issue(ALICE, ROOM("agent"), jwt);
  const widget = open(host.url, ROOM("agent"), () => ticket);
  await until("both synced", () => tab.heard.syncs === 1 && widget.heard.syncs === 1);

  // offboarding: the operator's tool, against the host's own live.db
  execFileSync(process.execPath, [join(import.meta.dirname, "../src/tools/forget-user.ts"), "oidc:alice"], {
    env: { ...process.env, LIVE_DATA_DIR: dataDir },
    stdio: "ignore",
  });
  await host.grants.check(); // the sweep
  await until("the stored session's tab ended", () => tab.heard.refusals.length === 1);
  assert.deepEqual(tab.heard.refusals, [SESSION_EXPIRED]);
  updateText(widget.session.content, '<definitions id="agent" v="after forget-user" />\n');
  await until("the bearer's widget still writes", () => host.text(ROOM("agent")).includes("after forget-user"));
  assert.deepEqual(widget.heard.refusals, []);

  // the operator's guide says so instead of promising a cut-off forget-user does not make
  const guide = readFileSync(join(import.meta.dirname, "../../../docs/on-prem/configuration.md"), "utf8");
  assert.match(guide, /designIQ ends only what it stores\. Two things outlive a sign-out and `forget-user\.ts`/);
  assert.match(guide, /\*\*An MCP client's access token\.\*\*/);
  assert.match(guide, /\*\*A sign-out or a disabled account at the IdP\.\*\*/);
});
