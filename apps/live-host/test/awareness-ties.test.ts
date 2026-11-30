/**
 * Awareness ties (#310): which ws connection announced which awareness
 * client. Hocuspocus keeps that tie (Document.getClients) and, since 4.9.0
 * (ueberdosis/hocuspocus#1198), gives a client to the connection that last
 * sent it a state. The room cases run the REAL hooks (makeCollabHooks in a
 * real Hocuspocus server, as server.ts wires them) with real sessions over
 * ws: a peer that reconnected is tied to its new connection, so get_presence
 * names its login and a drop without a close removes it at once instead of
 * after the 30 s awareness timeout. Whose login a state carries runs on a
 * real Hocuspocus Document. A replay of a colleague's client id from another
 * login (any clock, 2^53 included), of an AI client's lease or of the room's
 * own id changes nothing in a real room (awareness-claims.ts).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { Document, Server } from "@hocuspocus/server";
import WebSocket from "ws";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { peersOfDocument, roomPresence } from "../src/application/room-presence.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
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
const ROOM = `${REPO.fullName}/processes/order.bpmn`;
const SESSIONS = new Map<string, Session>(
  ["alice", "bob", "carol"].map((login) => [
    `sess-${login}`,
    { id: `sess-${login}`, user: { login, name: login, avatarUrl: null, provider: "github" }, createdAt: Date.now() },
  ]),
);

const servers: Server[] = [];
const sessions: LiveSession[] = [];
const relays: Array<{ close(): void }> = [];
after(async () => {
  for (const session of sessions) session.destroy();
  for (const relay of relays) relay.close();
  await Promise.all(servers.map((server) => server.destroy()));
});

/** a Live Host on a tmpdir content repo, its ws rooms behind the real hooks */
async function liveHost() {
  const workspace = tempDir("designiq-ties-");
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<definitions />\n");
  const server = new Server({
    port: 0,
    quiet: true,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: (id) => (id === undefined ? undefined : SESSIONS.get(id)) },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: { ensure: async () => workspace },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs: new Set<string>(),
    }),
  });
  servers.push(server);
  await server.listen();
  return { server, port: server.address.port };
}

/**
 * A TCP relay in front of the host. `abandon` cuts the current link on the
 * peer's side only and hands back the host's side, still open and silent:
 * the host keeps a connection the peer already gave up, as after a half-open
 * link. While `down`, new links are refused.
 */
async function relay(hostPort: number) {
  const links: Array<{ peer: Socket; host: Socket; abandoned: boolean }> = [];
  const state = { down: false };
  const proxy = createServer((peerSocket) => {
    peerSocket.on("error", () => {});
    if (state.down) return void peerSocket.destroy();
    const hostSocket = connect(hostPort, "127.0.0.1");
    hostSocket.on("error", () => {});
    const link = { peer: peerSocket, host: hostSocket, abandoned: false };
    links.push(link);
    peerSocket.pipe(hostSocket);
    hostSocket.pipe(peerSocket);
    peerSocket.on("close", () => {
      if (!link.abandoned) hostSocket.destroy();
    });
    hostSocket.on("close", () => peerSocket.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const handle = {
    port: (proxy.address() as AddressInfo).port,
    goDown: () => {
      state.down = true;
    },
    abandon(): Socket {
      const link = links.at(-1)!;
      link.abandoned = true;
      link.peer.unpipe(link.host);
      link.host.unpipe(link.peer);
      link.peer.destroy();
      return link.host;
    },
    close() {
      for (const link of links) {
        link.peer.destroy();
        link.host.destroy();
      }
      proxy.close();
    },
  };
  relays.push(handle);
  return handle;
}

/** a live session whose current socket the test can terminate (no close frame) */
function peer(port: number, token: string, name: string) {
  const sockets: WebSocket[] = [];
  class TrackedWebSocket extends WebSocket {
    constructor(...args: ConstructorParameters<typeof WebSocket>) {
      super(...args);
      sockets.push(this);
    }
  }
  const session = openLiveSession({
    url: `ws://127.0.0.1:${port}`,
    room: ROOM,
    token,
    WebSocketPolyfill: TrackedWebSocket,
  });
  sessions.push(session);
  session.setUser({ name, color: "#335de5" });
  let syncs = 0;
  session.onSynced(() => syncs++);
  return {
    session,
    id: session.doc.clientID,
    syncs: () => syncs,
    drop: () => sockets.at(-1)?.terminate(),
    /** a frame of the test's own making, over this peer's signed-in socket */
    sendRaw: (frame: Uint8Array) => sockets.at(-1)!.send(frame),
  };
}

type Peer = ReturnType<typeof peer>;
const sees = (viewer: Peer, other: Peer): boolean => viewer.session.awareness?.getStates().has(other.id) ?? false;
const clockOf = (viewer: Peer, other: Peer): number => viewer.session.awareness?.meta.get(other.id)?.clock ?? -1;

/** the room's peers as get_presence reads them (server.ts: peersOf) */
const roomPeers = (server: Server) => {
  const doc = server.hocuspocus.documents.get(ROOM);
  return doc ? peersOfDocument(doc) : [];
};
const loginOf = (server: Server, p: Peer): string | undefined =>
  roomPeers(server).find((roomPeer) => roomPeer.clientId === p.id)?.login;
const connectionsOf = (server: Server): number => server.hocuspocus.documents.get(ROOM)?.getConnections().length ?? 0;

// lib0's variable-length encoding, as y-protocols and Hocuspocus write it (exact up to 2^56)
const varUint = (n: number): number[] => {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push(0x80 | (n % 128));
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
const varBytes = (bytes: Uint8Array | number[]): number[] => [...varUint(bytes.length), ...bytes];
const varString = (text: string): number[] => varBytes(new TextEncoder().encode(text));

/** an awareness message for ROOM, as a client sends it (Hocuspocus message type 1) */
const awarenessFrame = (entries: Array<{ clientId: number; clock: number; state: unknown }>): Uint8Array => {
  const update = [...varUint(entries.length)];
  for (const { clientId, clock, state } of entries) {
    update.push(...varUint(clientId), ...varUint(clock), ...varString(JSON.stringify(state)));
  }
  return new Uint8Array([...varString(ROOM), ...varUint(1), ...varBytes(update)]);
};

async function until(what: string, condition: () => boolean, timeoutMs: number): Promise<number> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`not within ${timeoutMs} ms: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return Date.now() - start;
}

test("a peer that reconnected: get_presence names its login, and its next drop removes it at once", async () => {
  const { server, port } = await liveHost();
  const link = await relay(port);
  const a = peer(port, "sess-alice", "Alice");
  const b = peer(link.port, "sess-bob", "Bob");
  await Promise.all([a, b].map((p) => p.session.whenSynced()));
  await until("a sees b", () => sees(a, b), 5000);
  assert.equal(loginOf(server, b), "bob");

  const synced = b.syncs();
  b.drop();
  await until("the host removes b after the first drop", () => !sees(a, b), 1500);
  await until("b re-syncs", () => b.syncs() > synced, 10_000);
  await until("a sees b again", () => sees(a, b), 3000);
  assert.equal(loginOf(server, b), "bob", "get_presence names the reconnected peer's login");

  // b's link stays down this time: whatever removes b is the host, not a renewal
  link.goDown();
  b.drop();
  await until("the host removes b after the drop that followed the reconnect", () => !sees(a, b), 1500);
  assert.equal(
    roomPeers(server).some((roomPeer) => roomPeer.clientId === b.id),
    false,
    "the room no longer holds b",
  );
});

test("a half-open reconnect: closing the connection the peer left behind keeps the peer in the room", async () => {
  const { server, port } = await liveHost();
  const link = await relay(port);
  const a = peer(port, "sess-alice", "Alice");
  const b = peer(link.port, "sess-bob", "Bob");
  await Promise.all([a, b].map((p) => p.session.whenSynced()));
  await until("a sees b", () => sees(a, b), 5000);

  const synced = b.syncs();
  const clock = clockOf(a, b);
  const leftBehind = link.abandon();
  await until("b re-syncs over a new connection", () => b.syncs() > synced, 10_000);
  await until("the host relays b's renewed state", () => clockOf(a, b) > clock, 3000);
  assert.equal(connectionsOf(server), 3, "the host still holds the connection b left behind");

  // the host notices at last (in production: Hocuspocus' 60 s idle check)
  leftBehind.destroy();
  await until("the host closes the connection b left behind", () => connectionsOf(server) === 2, 2000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(sees(a, b), true, "b, live on its new connection, is still in the room");
  assert.equal(loginOf(server, b), "bob");
});

test("a state carries the login of the connection that sent it: a replay of Petra's client id from another login is the sender's, not Petra's, at the room", () => {
  const doc = new Document(ROOM);
  // context as onAuthenticate admits it; address + send because the document
  // broadcasts its awareness updates to every registered connection
  const connection = (login: string) => {
    const it = { context: { user: { login, provider: "github" } }, messageAddress: ROOM, send: () => {} };
    doc.addConnection(it as never);
    return it;
  };
  const petra = connection("petra");
  const mallory = connection("mallory");
  const petraAgain = connection("petra");
  const tab = new Awareness(new Y.Doc());
  /** the tab's current state, as it reaches the room over `over` */
  const send = (over: object) =>
    applyAwarenessUpdate(doc.awareness, encodeAwarenessUpdate(tab, [tab.clientID]), {
      source: "connection",
      connection: over,
    });
  const connectionName = (c: object) => (c === petra ? "petra" : c === mallory ? "mallory" : "petraAgain");
  /** the connections the room ties the tab's client to */
  const holders = () =>
    [petra, mallory, petraAgain].filter((c) => doc.getClients(c as never).has(tab.clientID)).map(connectionName);
  /** the peers Petra's agent hears as `you` (get_presence) */
  const petrasOwn = () => roomPresence({ peersOf: () => peersOfDocument(doc) }, ROOM, "petra").filter((p) => p.you);
  try {
    tab.setLocalState({ user: { name: "Petra", color: "#fa8100" } });
    send(petra);
    assert.deepEqual(holders(), ["petra"]);
    assert.equal(petrasOwn().length, 1);

    // the same client id with a newer clock and a selection of Mallory's choice, applied to the
    // Document as Hocuspocus alone would. A real room drops it before this point (collab.ts
    // beforeHandleAwareness, awareness-claims.ts: the next test), and a tab that still gets one
    // answers it with its own state under a newer clock (live-client test/own-presence.test.ts)
    tab.setLocalState({ user: { name: "Petra", color: "#fa8100" }, canvas: { selection: ["Task_1"] } });
    send(mallory);
    assert.deepEqual(holders(), ["mallory"], "the client is the sender's");
    assert.deepEqual(petrasOwn(), [], "the room does not give Mallory's state Petra's login");

    tab.setLocalState({ user: { name: "Petra", color: "#fa8100" } });
    send(petraAgain);
    assert.deepEqual(holders(), ["petraAgain"], "Petra's newer state takes it back, on her newer connection");
    assert.equal(petrasOwn().length, 1);
  } finally {
    tab.destroy();
    // Hocuspocus' Document.destroy() leaves the y-protocols check interval
    // running: the suite must end its own awareness or the runner never exits
    doc.awareness.destroy();
    doc.destroy();
  }
});

test("a replay of a colleague's client id from another login changes nothing in the room, at a clock of 2^53 too: her state, her login, her way back after a page hide", async () => {
  const { server, port } = await liveHost();
  const alice = peer(port, "sess-alice", "Alice");
  const carol = peer(port, "sess-carol", "Carol");
  const bob = peer(port, "sess-bob", "Bob");
  await Promise.all([alice, carol, bob].map((p) => p.session.whenSynced()));
  await until("carol sees alice", () => sees(carol, alice), 5000);
  const own = alice.session.awareness!.getLocalState();
  const stateAt = (viewer: Peer, clientId: number) => viewer.session.awareness?.getStates().get(clientId);
  const ownClock = () => alice.session.awareness!.meta.get(alice.id)!.clock;

  /** Bob's frame, then a state of his own over the same connection: once Carol sees that, the
   *  room has handled the frame (one connection's messages are handled in order) */
  let marks = 0;
  const bobSends = async (frame: Uint8Array) => {
    bob.sendRaw(frame);
    const mark = `mark-${++marks}`;
    bob.session.awareness!.setLocalStateField("canvas", { selection: [mark] });
    await until(`carol sees ${mark}`, () => JSON.stringify(stateAt(carol, bob.id)).includes(mark), 3000);
  };
  const mallorys = { user: { name: "Alice", color: "#335de5" }, canvas: { selection: ["Task_Mallory"] } };

  // a state at 2^53: Alice could not outbid it (2^53 + 1 is 2^53), so the room must not take it
  await bobSends(awarenessFrame([{ clientId: alice.id, clock: 2 ** 53, state: mallorys }]));
  assert.deepEqual(stateAt(carol, alice.id), own, "carol still sees alice's own state");
  assert.ok(clockOf(carol, alice) < 1000, "carol holds alice's own clock");
  assert.equal(loginOf(server, alice), "alice", "the room still ties her client id to her login");
  assert.ok(ownClock() < 1000, "alice's tab never got the replay");

  // a removal at 2^53
  await bobSends(awarenessFrame([{ clientId: alice.id, clock: 2 ** 53, state: null }]));
  assert.equal(sees(carol, alice), true, "alice is still in the room");
  assert.equal(loginOf(server, alice), "alice");

  // her tab holds no state for a while (a page hide), so the room holds none for her either
  alice.session.awareness!.setLocalState(null);
  await until("the room removes alice", () => !sees(carol, alice), 3000);
  await bobSends(awarenessFrame([{ clientId: alice.id, clock: 2 ** 53, state: mallorys }]));
  assert.equal(sees(carol, alice), false, "nobody else announces her client id meanwhile");
  assert.equal(
    roomPeers(server).some((roomPeer) => roomPeer.clientId === alice.id),
    false,
  );
  // and back
  alice.session.awareness!.setLocalState(own);
  await until("carol sees alice again", () => sees(carol, alice), 3000);
  assert.deepEqual(stateAt(carol, alice.id), own);
  assert.equal(loginOf(server, alice), "alice");

  // the states no connection announced: an AI client's lease (agent-presence.ts), the room's own id
  const doc = server.hocuspocus.documents.get(ROOM)!;
  const lease = new Awareness(new Y.Doc());
  try {
    lease.setLocalState({ user: { name: "Claude", color: "#335de5", kind: "agent" } });
    applyAwarenessUpdate(doc.awareness, encodeAwarenessUpdate(lease, [lease.clientID]), {
      source: "local",
      context: "agent-presence",
    });
    await until("carol sees the agent", () => stateAt(carol, lease.clientID) !== undefined, 3000);
    const agent = stateAt(carol, lease.clientID);
    await bobSends(
      awarenessFrame([
        { clientId: lease.clientID, clock: 2 ** 53, state: mallorys },
        { clientId: doc.awareness.clientID, clock: 2 ** 53, state: mallorys },
      ]),
    );
    assert.deepEqual(stateAt(carol, lease.clientID), agent, "the agent's lease is the host's");
    assert.equal(stateAt(carol, doc.awareness.clientID), undefined, "the room's own id is the host's");
    assert.equal(doc.awareness.getLocalState(), null);
  } finally {
    lease.destroy();
  }
});
