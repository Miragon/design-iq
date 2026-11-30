/**
 * Only a client speaks for its own client id. A Live Host drops a replay of
 * Ana's client id from another login's connection (live-host
 * awareness-claims.ts, test/awareness-ties.test.ts); a room that relays one
 * anyway (Hocuspocus 4.9 alone ties an awareness client to the connection that
 * last sent its state) sends it to every connection, hers included, and
 * y-protocols takes a newer state for its own id as its own. Her tab then showed the replayed state as hers and, with
 * its next renewal 15 to 18 s later, sent it under her login; a replay without
 * a state took her out of the room until then (wave A, review of #466).
 *
 * - a replay of her id with another state: her tab keeps her own state and
 *   sends it at once, under a clock newer than the replay's;
 * - a replay of her id without a state: she stays in the room, her state sent
 *   at once under a newer clock;
 * - the room's echo of her own update (no newer clock) sends nothing, so the
 *   tab and the room never answer each other;
 * - another client's state is taken as the room sends it.
 *
 * The socket is a fake: the test opens it, reads what the session sends and
 * delivers what the room would send.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { type LiveSession, openLiveSession } from "../src/session.ts";

/** Hocuspocus's message type of an awareness update */
const AWARENESS = 1;

// lib0's variable-length encoding, as y-protocols and Hocuspocus write it
const varUint = (n: number): number[] => {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push(0x80 | (n & 0x7f));
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
const varBytes = (bytes: Uint8Array | number[]): number[] => [...varUint(bytes.length), ...bytes];
const varString = (s: string): number[] => varBytes(new TextEncoder().encode(s));

class Reader {
  private at = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  uint(): number {
    let n = 0;
    let mult = 1;
    for (;;) {
      const byte = this.bytes[this.at++]!;
      n += (byte & 0x7f) * mult;
      if (byte < 0x80) return n;
      mult *= 128;
    }
  }
  bytesOf(): Uint8Array {
    const len = this.uint();
    const out = this.bytes.subarray(this.at, this.at + len);
    this.at += len;
    return out;
  }
  string(): string {
    return new TextDecoder().decode(this.bytesOf());
  }
}

interface Entry {
  clientId: number;
  clock: number;
  state: unknown;
}

/** an awareness message of the room for `room` */
const awarenessMessage = (room: string, entries: Entry[]): ArrayBuffer => {
  const update = [...varUint(entries.length)];
  for (const { clientId, clock, state } of entries) {
    update.push(...varUint(clientId), ...varUint(clock), ...varString(JSON.stringify(state)));
  }
  return new Uint8Array([...varString(room), ...varUint(AWARENESS), ...varBytes(update)]).buffer;
};

/** the awareness entries of what the session sent, in order */
const awarenessSent = (sent: Uint8Array[]): Entry[] => {
  const entries: Entry[] = [];
  for (const message of sent) {
    const reader = new Reader(message);
    reader.string(); // the room
    if (reader.uint() !== AWARENESS) continue;
    const update = new Reader(reader.bytesOf());
    const count = update.uint();
    for (let i = 0; i < count; i++) {
      entries.push({ clientId: update.uint(), clock: update.uint(), state: JSON.parse(update.string()) });
    }
  }
  return entries;
};

class FakeSocket extends EventTarget {
  static made: FakeSocket[] = [];
  readyState = 0;
  binaryType = "blob";
  readonly sent: Uint8Array[] = [];
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.made.push(this);
  }
  send(data: Uint8Array): void {
    this.sent.push(new Uint8Array(data));
  }
  close(): void {
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  deliver(data: ArrayBuffer): void {
    this.dispatchEvent(Object.assign(new Event("message"), { data }));
  }
}

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(5);
  }
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  FakeSocket.made = [];
});

const ROOM = "acme/models:processes/order.bpmn";
const ana = { login: "ana", name: "Ana", color: "#1d4ed8" };
const mallory = { login: "mallory", name: "Ana", color: "#1d4ed8" };

/** Ana's session on an open socket, her user announced; returns it with her socket */
async function anasSession(): Promise<{ live: LiveSession; socket: FakeSocket; self: number }> {
  const live = openLiveSession({ url: "ws://designiq.test", room: ROOM, token: "t", WebSocketPolyfill: FakeSocket });
  cleanups.push(() => live.destroy());
  await until("the socket", () => FakeSocket.made.length === 1);
  const socket = FakeSocket.made[0]!;
  socket.open();
  live.setUser(ana);
  const self = live.awareness!.clientID;
  await until("her state sent", () => awarenessSent(socket.sent).some((e) => e.clientId === self));
  return { live, socket, self };
}

const latestOf = (socket: FakeSocket, clientId: number): Entry | undefined =>
  awarenessSent(socket.sent)
    .filter((e) => e.clientId === clientId)
    .at(-1);

test("a replay of her client id with another state: she keeps her own and sends it at once, newer", async () => {
  const { live, socket, self } = await anasSession();
  const replayClock = live.awareness!.meta.get(self)!.clock + 5;
  const sentBefore = socket.sent.length;

  socket.deliver(
    awarenessMessage(ROOM, [
      { clientId: self, clock: replayClock, state: { user: mallory, canvas: { selection: ["x"] } } },
    ]),
  );

  assert.deepEqual(live.awareness!.getLocalState(), { user: ana }, "her own state, not the replayed one");
  assert.ok(socket.sent.length > sentBefore, "sent at once, not with the next renewal");
  const latest = latestOf(socket, self)!;
  assert.deepEqual(latest.state, { user: ana }, "what she sends is her own state");
  assert.ok(latest.clock > replayClock, "under a clock newer than the replay's, so every peer takes it");
});

test("a replay of her client id without a state: she stays in the room and says so at once", async () => {
  const { live, socket, self } = await anasSession();
  const replayClock = live.awareness!.meta.get(self)!.clock + 5;

  socket.deliver(awarenessMessage(ROOM, [{ clientId: self, clock: replayClock, state: null }]));

  assert.deepEqual(live.awareness!.getLocalState(), { user: ana });
  const latest = latestOf(socket, self)!;
  assert.deepEqual(latest.state, { user: ana }, "her state goes out again");
  assert.ok(latest.clock > replayClock, "newer than the replay's removal");
});

test("the room's echo of her own update sends nothing back", async () => {
  const { live, socket, self } = await anasSession();
  const { clock } = live.awareness!.meta.get(self)!;
  const sentBefore = socket.sent.length;

  socket.deliver(awarenessMessage(ROOM, [{ clientId: self, clock, state: { user: ana } }]));
  await settle();

  assert.equal(socket.sent.length, sentBefore, "no answer to her own echo");
  assert.equal(live.awareness!.meta.get(self)!.clock, clock);
});

test("another client's state is taken as the room sends it", async () => {
  const { live, socket, self } = await anasSession();
  const peer = self + 1;
  const sentBefore = socket.sent.length;

  socket.deliver(awarenessMessage(ROOM, [{ clientId: peer, clock: 3, state: { user: mallory } }]));
  await settle();

  assert.deepEqual(live.awareness!.getStates().get(peer), { user: mallory });
  assert.equal(socket.sent.length, sentBefore, "a peer's update is not answered");
});

test("a session that set no user keeps that: a replay of its id is taken back out", async () => {
  const live = openLiveSession({ url: "ws://designiq.test", room: ROOM, token: "t", WebSocketPolyfill: FakeSocket });
  cleanups.push(() => live.destroy());
  await until("the socket", () => FakeSocket.made.length === 1);
  const socket = FakeSocket.made[0]!;
  socket.open();
  const self = live.awareness!.clientID;
  const own = live.awareness!.getLocalState();
  const replayClock = live.awareness!.meta.get(self)!.clock + 2;

  socket.deliver(awarenessMessage(ROOM, [{ clientId: self, clock: replayClock, state: { user: mallory } }]));

  assert.deepEqual(live.awareness!.getLocalState(), own, "no user it never announced");
  assert.ok(latestOf(socket, self)!.clock > replayClock);
});
