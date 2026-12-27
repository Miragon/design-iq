/**
 * The presence hub (presence-hub.ts): what the designIQ API hands other
 * extensions, against scripted sessions and a scripted clock, so a test says
 * exactly when the room's states arrive and when 33 ms have passed.
 *
 * "The room shows" is what the hub last wrote into the session's canvas field
 * (setCanvasPresence): the provider sends that local state to the room, now or
 * at its next sync.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type CanvasPresence, FALLBACK_PRESENCE_COLOR, PRESENCE_CURSOR_INTERVAL_MS } from "@designiq/contracts/live";
import { openLiveSession } from "@designiq/live-client";

import type { DocumentPresence, Peer } from "../../../api/design-iq-api.d.ts";
import { type PresenceClock, PresenceHub, type PresenceSession } from "../../presence-hub.ts";

/** one client's awareness state as the room sends it: anything */
interface AwarenessState {
  clientId: number;
  user?: unknown;
  canvas?: unknown;
}

const ROOM = "acme/models/processes/order.bpmn";

/** a scripted clock: timers run when the test advances it */
function scriptedClock(): PresenceClock & { advance(ms: number): void } {
  let now = 1_000;
  let next = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    setTimeout(run, ms) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(timer) {
      timers.delete(timer as number);
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= until).sort(([, a], [, b]) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
      }
      now = until;
    },
  };
}

/** a scripted session: the test emits the room's states and the socket's state */
interface ScriptedSession {
  session: PresenceSession;
  /** every write of the canvas field, in order */
  writes: Array<CanvasPresence | null>;
  /** the canvas field as written last (null when never written); a call, so no assertion narrows it */
  canvas(): CanvasPresence | null;
  /** setUser calls (the hub must make none) */
  userCalls: number;
  states(states: AwarenessState[]): void;
  online(up: boolean): void;
  synced(): void;
  refuse(reason: string): void;
  /** live awareness subscriptions */
  readonly following: number;
}

function scriptedSession(clientID: number, opts: { online?: boolean } = {}): ScriptedSession {
  const on = {
    change: new Set<() => void>(),
    online: new Set<(up: boolean) => void>(),
    synced: new Set<() => void>(),
    refused: new Set<(reason: string) => void>(),
  };
  /** the awareness's states as y-protocols holds them: by client id, its own included */
  const states = new Map<number, unknown>([[clientID, {}]]);
  const change = () => {
    for (const cb of [...on.change]) cb();
  };
  let up = opts.online ?? true;
  const add =
    <T>(set: Set<T>) =>
    (cb: T) => {
      set.add(cb);
      return () => void set.delete(cb);
    };
  const script: ScriptedSession = {
    writes: [],
    canvas: () => script.writes.at(-1) ?? null,
    userCalls: 0,
    session: {
      awareness: {
        clientID,
        getStates: () => states,
        on: (_event, cb) => void on.change.add(cb),
        off: (_event, cb) => void on.change.delete(cb),
      },
      setCanvasPresence: (c) => {
        script.writes.push(c === null ? null : structuredClone(c));
        // as y-protocols: the own state changes, and every listener hears of it
        states.set(clientID, { canvas: c });
        change();
      },
      onOnline: (cb) => {
        const off = add(on.online)(cb);
        cb(up);
        return off;
      },
      onSynced: add(on.synced),
      onSignInRefused: add(on.refused),
      // not in the port: a trap for a hub that would announce the person
      ...{ setUser: () => void script.userCalls++ },
    },
    states(next) {
      for (const id of [...states.keys()]) if (id !== clientID) states.delete(id);
      for (const { clientId, ...state } of next) states.set(clientId, state);
      change();
    },
    online(next) {
      up = next;
      for (const cb of [...on.online]) cb(next);
    },
    synced() {
      for (const cb of [...on.synced]) cb();
    },
    refuse(reason) {
      for (const cb of [...on.refused]) cb(reason);
    },
    get following() {
      return on.change.size;
    },
  };
  return script;
}

function setup(options: { sharing?: boolean } = {}) {
  const clock = scriptedClock();
  const logged: unknown[] = [];
  const hub = new PresenceHub({ ...options, clock, log: (_message, err) => logged.push(err) });
  return { hub, clock, logged };
}

const take = (hub: PresenceHub, room = ROOM): DocumentPresence => {
  const handle = hub.handle(room);
  assert.ok(handle);
  return handle;
};

/** a listener that records every delivery */
const recorder = () => {
  const calls: Peer[][] = [];
  return { calls, listener: (peers: Peer[]) => void calls.push(peers) };
};

const guest = (clientId: number, selection: string[] = [], cursor: { x: number; y: number } | null = null) => ({
  clientId,
  user: { name: `Guest ${clientId}`, color: "#0e7490" },
  canvas: { cursor, selection },
});

test("taking a handle opens nothing, announces no one and writes nothing; after deactivation there is none", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  assert.ok(hub.handle(ROOM));
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  assert.equal(s.userCalls, 0);
  assert.deepEqual(s.writes, [], "no handle published: the canvas field is left alone");
  assert.equal(s.following, 0, "nobody listens: no awareness subscription");
  hub.deactivate();
  assert.equal(hub.handle(ROOM), undefined);
  // the old handle is inert, never throws
  handle.publish({ selection: ["a"] });
  assert.doesNotThrow(() => handle.onPeers(() => assert.fail("called after deactivation")).dispose());
  assert.deepEqual(s.writes, []);
});

test("arbitration: one canvas field per room, the selecting handle holds it", () => {
  const { hub, clock } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const a = take(hub);
  const b = take(hub);
  b.publish({ selection: [], cursor: { x: 1, y: 1 } });
  assert.deepEqual(s.canvas(), { cursor: { x: 1, y: 1 }, selection: [] }, "nobody held the field: B takes it");
  a.publish({ selection: ["a"] });
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] });
  b.publish({ selection: [], cursor: { x: 2, y: 2 } });
  clock.advance(100);
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] }, "a cursor-only publish never takes the field");
  const c = take(hub);
  c.publish({ selection: [], cursor: { x: 3, y: 3 } });
  clock.advance(100);
  assert.deepEqual(s.canvas()?.selection, ["a"], "a fresh cursor-only handle does not take it either");
  b.publish({ selection: ["b"], cursor: { x: 2, y: 2 } });
  assert.deepEqual(s.canvas(), { cursor: { x: 2, y: 2 }, selection: ["b"] }, "a selection change takes it at once");
  b.publish(null);
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] }, "back to the handle that took it most recently");
  a.publish(null);
  assert.deepEqual(s.canvas(), { cursor: { x: 3, y: 3 }, selection: [] }, "else the one that published most recently");
  const writes = s.writes.length;
  c.publish({ selection: [], cursor: { x: 3, y: 3 } });
  clock.advance(100);
  assert.equal(s.writes.length, writes, "an identical republish changes nothing");
  c.dispose();
  assert.equal(s.canvas(), null, "nothing left: the field is withdrawn");
});

test("caps: 50 ids, 16,000 bytes, a finite cursor; malformed input counts as null and nothing throws", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  handle.publish({ selection: Array.from({ length: 10_000 }, (_, i) => `id-${i}`) });
  assert.equal(s.canvas()?.selection.length, 50);
  assert.equal(s.canvas()?.selection[49], "id-49");
  const wide = Array.from({ length: 50 }, (_, i) => `${i}-${"ä".repeat(256)}`);
  handle.publish({ selection: wide, cursor: { x: 1, y: 2 } });
  const capped = s.canvas()?.selection.length ?? 0;
  assert.ok(capped > 0 && capped < 50, `${capped} ids`);
  assert.ok(new TextEncoder().encode(JSON.stringify(s.canvas())).length <= 16_000);
  handle.publish({ selection: ["a"], cursor: { x: Number.NaN, y: 1 } });
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] });
  const hostile = {
    get selection(): string[] {
      throw new Error("hostile");
    },
  };
  for (const [label, bad] of Object.entries({
    text: "a",
    number: 42,
    empty: {},
    "no array": { selection: "a" },
    array: [],
    hostile,
  })) {
    handle.publish({ selection: ["a"] });
    assert.doesNotThrow(() => handle.publish(bad as never));
    assert.equal(s.canvas(), null, `${label} counts as null`);
  }
  // the caller's objects are not kept: changing them later changes nothing
  const mine = { selection: ["x"], cursor: { x: 1, y: 1 } };
  handle.publish(mine);
  mine.selection.push("y");
  mine.cursor.x = 9;
  assert.deepEqual(s.canvas(), { cursor: { x: 1, y: 1 }, selection: ["x"] });
});

test("incoming peers arrive in the closed shape", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const { calls, listener } = recorder();
  take(hub).onPeers(listener);
  s.states([
    { clientId: 2, user: { name: "Ann", color: "rgb(0,0,0)", avatarUrl: "https://x/y.png", role: "admin" } },
    { clientId: 3, user: { name: "Bob", color: "#92610A" }, canvas: { cursor: null, selection: ["t1"], extra: 1 } },
    { clientId: 4, user: { name: "Cy", color: "#92610aff", kind: "agent" } },
    { clientId: 5, user: { name: `\u0001Ze"\\${"x".repeat(37)}\u0007`, color: "#29408b" } },
    { clientId: 6, canvas: { cursor: null, selection: ["nobody"] } },
  ]);
  const peers = calls.at(-1);
  assert.deepEqual(peers, [
    { clientId: 2, user: { name: "Ann", color: FALLBACK_PRESENCE_COLOR, colorSlot: null, kind: "human" } },
    {
      clientId: 3,
      user: { name: "Bob", color: "#92610A", colorSlot: 0, kind: "human" },
      canvas: { cursor: null, selection: ["t1"] },
    },
    { clientId: 4, user: { name: "Cy", color: "#92610aff", colorSlot: 0, kind: "agent" } },
    { clientId: 5, user: { name: `Ze${"x".repeat(22)}`, color: "#29408b", colorSlot: 2, kind: "human" } },
  ]);
  assert.equal(peers?.[3]?.user.name.length, 24);
});

/** what the closed shape makes of a user whose name or colour is no string, and of a canvas without a selection array */
const MALFORMED: AwarenessState[] = [
  { clientId: 7, user: { name: "Ann", color: 42 } },
  { clientId: 8, user: { name: 7, color: "#0e7490" } },
  { clientId: 9, user: { name: "Cy", color: "#0e7490" }, canvas: { cursor: { x: 1, y: 2 }, selection: "x" } },
];
const MALFORMED_DELIVERED: Peer[] = [
  { clientId: 7, user: { name: "Ann", color: FALLBACK_PRESENCE_COLOR, colorSlot: null, kind: "human" } },
  { clientId: 8, user: { name: "?", color: "#0e7490", colorSlot: 1, kind: "human" } },
  { clientId: 9, user: { name: "Cy", color: "#0e7490", colorSlot: 1, kind: "human" } },
];

test("a user whose colour or name is no string still arrives; a canvas without a selection array is absent", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const { calls, listener } = recorder();
  take(hub).onPeers(listener);
  s.states(MALFORMED);
  assert.deepEqual(calls.at(-1), MALFORMED_DELIVERED);
});

// ── a real live session: the hub reads the states as the room sent them ──

/** lib0's variable-length encoding, as y-protocols and Hocuspocus write it */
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
const varString = (text: string): number[] => varBytes(new TextEncoder().encode(text));

/** the room's awareness message (Hocuspocus message type 1) with these states */
const awarenessMessage = (room: string, states: AwarenessState[]): ArrayBuffer => {
  const update = [...varUint(states.length)];
  for (const { clientId, ...state } of states)
    update.push(...varUint(clientId), ...varUint(1), ...varString(JSON.stringify(state)));
  return new Uint8Array([...varString(room), ...varUint(1), ...varBytes(update)]).buffer;
};

/** a socket the test opens and speaks for the room on */
class FakeSocket extends EventTarget {
  static made: FakeSocket[] = [];
  readyState = 0;
  binaryType = "blob";
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.made.push(this);
  }
  send(): void {}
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

test("a real live session: the peers are closed from the states as the room sent them, not the session's filtered ones", async (t) => {
  FakeSocket.made = [];
  const live = openLiveSession({ url: "ws://designiq.test", room: ROOM, token: "t", WebSocketPolyfill: FakeSocket });
  t.after(() => live.destroy());
  for (let i = 0; FakeSocket.made.length === 0; i++) {
    if (i > 200) throw new Error("timed out: the socket");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  FakeSocket.made[0]!.open();
  const { hub } = setup();
  hub.attach(ROOM, live);
  const { calls, listener } = recorder();
  const handle = take(hub);
  handle.onPeers(listener);
  FakeSocket.made[0]!.deliver(awarenessMessage(ROOM, MALFORMED));
  assert.deepEqual(calls.at(-1), MALFORMED_DELIVERED);
  handle.dispose();
  hub.detach(ROOM, live);
});

test("cursor moves: a default listener is not called, cursors: true at most every 33 ms", () => {
  const { hub, clock } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const plain = recorder();
  const withCursors = recorder();
  const times: number[] = [];
  s.states([guest(2, ["t1"], { x: 0, y: 0 })]);
  handle.onPeers(plain.listener);
  handle.onPeers(
    (peers) => {
      times.push(clock.now());
      withCursors.listener(peers);
    },
    { cursors: true },
  );
  assert.equal(plain.calls.length, 1);
  assert.deepEqual(plain.calls[0]?.[0]?.canvas, { cursor: null, selection: ["t1"] }, "no cursor by default");
  assert.deepEqual(withCursors.calls[0]?.[0]?.canvas?.cursor, { x: 0, y: 0 });
  for (let i = 1; i <= 30; i++) {
    clock.advance(1000 / 30);
    s.states([guest(2, ["t1"], { x: i, y: i })]);
  }
  clock.advance(100);
  assert.equal(plain.calls.length, 1, "cursor moves are no change for a default listener");
  assert.ok(withCursors.calls.length > 5 && withCursors.calls.length <= 31);
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i]! - times[i - 1]! >= PRESENCE_CURSOR_INTERVAL_MS, `call ${i} came early`);
  }
  assert.deepEqual(
    withCursors.calls.at(-1)?.[0]?.canvas?.cursor,
    { x: 30, y: 30 },
    "the trailing edge brings the last",
  );
  s.states([guest(2, ["t2"], { x: 30, y: 30 })]);
  assert.equal(plain.calls.length, 2, "a selection change goes at once");
  assert.equal(withCursors.calls.at(-1)?.[0]?.canvas?.selection[0], "t2");
});

test("S1-S4: at once, only on a change, a throwing listener is logged, never re-entrant", () => {
  const { hub, logged } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const order: string[] = [];
  handle.onPeers(() => {
    order.push("thrower");
    throw new Error("listener broke");
  });
  const next = recorder();
  const sub = handle.onPeers(next.listener);
  assert.deepEqual(next.calls, [[]], "S1: called once at once, with the current value");
  s.states([guest(2, ["t1"])]);
  assert.deepEqual(order, ["thrower", "thrower"]);
  assert.equal(next.calls.length, 2, "S3: the next listener still runs");
  assert.equal(logged.length, 2);
  s.states([guest(2, ["t1"])]);
  assert.equal(next.calls.length, 2, "only on a change");
  sub.dispose();
  sub.dispose();
  s.states([guest(2, ["t2"])]);
  assert.equal(next.calls.length, 2, "S4: a disposed subscription ends silently");

  // S2: a change during a delivery leads to exactly one more call, with the value current then
  const seen: string[][] = [];
  let running = false;
  let changed = false;
  take(hub).onPeers((peers) => {
    assert.equal(running, false, "never re-entrant");
    running = true;
    seen.push(peers.map((p) => p.canvas?.selection.join() ?? ""));
    if (!changed && peers[0]?.canvas?.selection[0] === "t3") {
      changed = true;
      s.states([guest(2, ["t4"])]);
    }
    running = false;
  });
  s.states([guest(2, ["t3"])]);
  assert.deepEqual(seen, [["t2"], ["t3"], ["t4"]]);
});

test("publish and dispose inside a listener are fine", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const calls = recorder();
  handle.onPeers((peers) => {
    calls.listener(peers);
    if (peers.length > 0) {
      handle.publish({ selection: ["mine"] });
      handle.dispose();
    }
  });
  s.states([guest(2, ["t1"])]);
  assert.equal(calls.calls.length, 2);
  assert.deepEqual(s.writes, [{ cursor: null, selection: ["mine"] }, null]);
  s.states([guest(2, ["t2"])]);
  assert.equal(calls.calls.length, 2, "the disposed handle's listener ended");
});

test("a session swap gets the record without a new publish; an old session's client is never a peer", () => {
  const { hub } = setup();
  const first = scriptedSession(1);
  hub.attach(ROOM, first.session);
  const handle = take(hub);
  const { calls, listener } = recorder();
  handle.onPeers(listener);
  handle.publish({ selection: ["a"] });
  // sign-out: the room's session is torn down, the document stays open
  hub.detach(ROOM, first.session);
  assert.deepEqual(calls.at(-1), [], "no session: []");
  // a session opened and destroyed before it became the room's (an open overtaken by a sign-in)
  hub.registerClient(7);
  const second = scriptedSession(2);
  second.states([guest(1, ["old"]), guest(7, ["overtaken"]), guest(3, ["t1"])]);
  hub.attach(ROOM, second.session);
  assert.deepEqual(second.writes, [{ cursor: null, selection: ["a"] }], "the record is back at once");
  assert.deepEqual(
    calls.at(-1)?.map((p) => p.clientId),
    [3],
  );
  assert.equal(first.following, 0, "the old session is no longer followed");
  // a second session of the room registered while the first is still the room's
  const third = scriptedSession(4);
  hub.registerClient(4);
  second.states([guest(4, ["echo"]), guest(3, ["t1"])]);
  assert.deepEqual(
    calls.at(-1)?.map((p) => p.clientId),
    [3],
  );
  hub.attach(ROOM, third.session);
  assert.deepEqual(third.canvas(), { cursor: null, selection: ["a"] });
});

test("a kept refused session: peers stop, a publish waits on it, the sign-in's sync brings both back", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const { calls, listener } = recorder();
  handle.onPeers(listener);
  s.states([guest(2, ["t1"])]);
  assert.equal(calls.at(-1)?.length, 1);
  s.refuse("session-expired");
  assert.deepEqual(calls.at(-1), [], "refused: []");
  handle.publish({ selection: ["a"] });
  assert.deepEqual(
    s.canvas(),
    { cursor: null, selection: ["a"] },
    "in the session's local state, sent at its next sync",
  );
  // signedIn: reauthenticate on the same session, then its sync
  s.synced();
  assert.equal(calls.at(-1)?.length, 1, "peers again");
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] });
});

test("the record stays on the wire while the session does, also with no document open", () => {
  const { hub, clock } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  handle.publish({ selection: ["a"] });
  // the file system drops the binding of a closed TextDocument and keeps the session:
  // nothing reaches the hub, which keeps the record
  clock.advance(60_000);
  s.online(false);
  s.online(true);
  s.synced();
  assert.deepEqual(s.writes, [{ cursor: null, selection: ["a"] }]);
});

test("dispose or sharing off while refused or offline, then a resync: the canvas stays null", () => {
  for (const state of ["refused", "offline"] as const) {
    for (const how of ["dispose", "sharing"] as const) {
      const { hub } = setup();
      const s = scriptedSession(1);
      hub.attach(ROOM, s.session);
      const handle = take(hub);
      handle.publish({ selection: ["a"] });
      if (state === "refused") s.refuse("session-expired");
      else s.online(false);
      if (how === "dispose") handle.dispose();
      else hub.setSharing(false);
      assert.equal(s.canvas(), null, `${how} while ${state}: withdrawn at once`);
      if (state === "offline") s.online(true);
      s.synced();
      assert.equal(s.canvas(), null, `${how} while ${state}: still null after the resync`);
      assert.equal(s.writes.at(-1), null);
    }
  }
});

test("a publish while offline is in the session's state for its reconnect", () => {
  const { hub } = setup();
  const s = scriptedSession(1, { online: false });
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const { calls, listener } = recorder();
  s.states([guest(2)]);
  handle.onPeers(listener);
  assert.deepEqual(calls.at(-1), [], "offline: []");
  handle.publish({ selection: ["a"] });
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["a"] });
  s.online(true);
  assert.equal(calls.at(-1)?.length, 1);
});

test("a publish without a session waits for the room's session", () => {
  const { hub } = setup();
  const handle = take(hub);
  const { calls, listener } = recorder();
  handle.onPeers(listener);
  handle.publish({ selection: ["a"] });
  assert.deepEqual(calls, [[]]);
  const s = scriptedSession(1);
  s.states([guest(2, ["t1"])]);
  hub.attach(ROOM, s.session);
  assert.deepEqual(s.writes, [{ cursor: null, selection: ["a"] }]);
  assert.equal(calls.at(-1)?.length, 1);
});

test("sharing off sets the canvas to null and keeps the records; on again re-sends the holder", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const a = take(hub);
  const b = take(hub);
  a.publish({ selection: ["a"] });
  hub.setSharing(false);
  assert.equal(s.canvas(), null);
  b.publish({ selection: ["b"] });
  assert.equal(s.canvas(), null, "kept, not sent");
  hub.setSharing(true);
  assert.deepEqual(s.canvas(), { cursor: null, selection: ["b"] });
  assert.equal(s.userCalls, 0, "the person stays announced: the hub never touches user");

  const off = setup({ sharing: false });
  const t = scriptedSession(2);
  off.hub.attach(ROOM, t.session);
  take(off.hub).publish({ selection: ["x"] });
  assert.deepEqual(t.writes, [], "off from the start: nothing goes out");
  off.hub.setSharing(true);
  assert.deepEqual(t.canvas(), { cursor: null, selection: ["x"] });
});

test("a cursor-only change of the holder goes out at most every 33 ms, its last state at the trailing edge", () => {
  const { hub, clock } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  handle.publish({ selection: ["a"], cursor: { x: 0, y: 0 } });
  for (let i = 1; i <= 10; i++) handle.publish({ selection: ["a"], cursor: { x: i, y: 0 } });
  assert.equal(s.writes.length, 1, "the moves wait");
  clock.advance(PRESENCE_CURSOR_INTERVAL_MS);
  assert.equal(s.writes.length, 2);
  assert.deepEqual(s.canvas()?.cursor, { x: 10, y: 0 });
  handle.publish({ selection: ["a"], cursor: { x: 11, y: 0 } });
  handle.publish({ selection: ["b"], cursor: { x: 12, y: 0 } });
  assert.deepEqual(s.canvas(), { cursor: { x: 12, y: 0 }, selection: ["b"] }, "a selection change goes at once");
  const writes = s.writes.length;
  clock.advance(100);
  assert.equal(s.writes.length, writes, "the pending move was overtaken");
});

test("a system clock that is set back holds up neither the last cursor sent nor the last one delivered", async (t) => {
  const hub = new PresenceHub(); // on its own clock, not the scripted one
  t.after(() => hub.deactivate()); // ends the waits a failure leaves behind
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const handle = take(hub);
  const { calls, listener } = recorder();
  s.states([guest(2, ["t"], { x: 0, y: 0 })]);
  handle.onPeers(listener, { cursors: true });
  handle.publish({ selection: ["a"], cursor: { x: 0, y: 0 } });
  assert.equal(calls.length, 1);
  assert.equal(s.writes.length, 1, "the first of each goes at once");

  const wall = Date.now;
  t.mock.method(Date, "now", () => wall() - 600_000);
  handle.publish({ selection: ["a"], cursor: { x: 1, y: 0 } });
  s.states([guest(2, ["t"], { x: 1, y: 0 })]);
  const sent = () => s.canvas()?.cursor?.x === 1;
  const delivered = () => calls.at(-1)?.[0]?.canvas?.cursor?.x === 1;
  const end = performance.now() + 2_000;
  while (!(sent() && delivered()) && performance.now() < end) await new Promise((next) => setTimeout(next, 5));
  assert.deepEqual({ sent: sent(), delivered: delivered() }, { sent: true, delivered: true });
});

test("a rename withdraws every handle of the old room; the handles stay callable and deliver []", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const a = take(hub);
  const b = take(hub);
  const { calls, listener } = recorder();
  a.onPeers(listener);
  s.states([guest(2, ["t1"])]);
  a.publish({ selection: ["a"] });
  b.publish({ selection: ["b"] });
  hub.moved(ROOM);
  hub.detach(ROOM);
  assert.equal(s.canvas(), null);
  assert.deepEqual(calls.at(-1), []);
  assert.doesNotThrow(() => a.publish({ selection: ["a"] }));
  const next = scriptedSession(2);
  hub.attach("acme/models/processes/renamed.bpmn", next.session);
  assert.deepEqual(next.writes, [], "the new room has its own handles");
});

test("deactivation withdraws every publish, calls each listener once with [] and ends everything", () => {
  const { hub } = setup();
  const s = scriptedSession(1);
  hub.attach(ROOM, s.session);
  const a = take(hub);
  const b = take(hub, "acme/models/processes/other.bpmn");
  const one = recorder();
  const two = recorder();
  a.onPeers(one.listener);
  b.onPeers(two.listener);
  s.states([guest(2, ["t1"])]);
  a.publish({ selection: ["a"] });
  hub.deactivate();
  assert.equal(s.canvas(), null);
  assert.deepEqual(one.calls.at(-1), []);
  assert.deepEqual(two.calls, [[], []], "called once more with [], also where [] was the last value");
  assert.equal(s.following, 0);
  s.states([guest(2, ["t2"])]);
  a.publish({ selection: ["again"] });
  hub.deactivate();
  assert.equal(one.calls.length, 3);
  assert.equal(s.canvas(), null);
});
