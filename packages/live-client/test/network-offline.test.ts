/**
 * The device lost its network (the browser's window says "offline"). A socket
 * whose network is gone stays open in the browser until its messages time
 * out: the editor kept saying Live for about 37 s, and its peers kept showing
 * the person (acceptance). The session closes its socket at once instead, the
 * way a dropped connection closes it, and tries nothing until the window says
 * "online", which reconnects at once.
 *
 * - offline: the session reads Disconnected now, and no attempt is made while
 *   the network is gone; the socket's own close, when the browser reports it
 *   later, changes nothing;
 * - online: a new attempt at once, not after the provider's backoff;
 * - a group's one socket follows the network the same way;
 * - an ended session hears nothing any more.
 *
 * The sockets are fakes: the test opens or keeps each attempt.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { openLiveSession, openLiveSessionGroup } from "../src/session.ts";

class FakeSocket extends EventTarget {
  static made: FakeSocket[] = [];
  readyState = 0;
  binaryType = "blob";
  closed = false;
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.made.push(this);
  }
  send(): void {}
  /** a socket whose network is gone: close() reports nothing until the browser gives up on it */
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  /** the browser gave up on the socket, long after its network went */
  reportClosed(): void {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "" }));
  }
}

/** the browser's window as the session hears it */
const network = () => {
  const window = new EventTarget();
  return {
    events: window as unknown as { addEventListener(): void; removeEventListener(): void },
    offline: () => window.dispatchEvent(new Event("offline")),
    online: () => window.dispatchEvent(new Event("online")),
  };
};

const settle = (ms = 50): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(5);
  }
}
const attempts = (): number => FakeSocket.made.length;
const last = (): FakeSocket => FakeSocket.made.at(-1)!;

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  FakeSocket.made = [];
});

const options = { url: "ws://designiq.test", token: "t", WebSocketPolyfill: FakeSocket };

test("offline: the session reads Disconnected at once and tries nothing; online: it reconnects at once", async () => {
  const net = network();
  const live = openLiveSession({ ...options, room: "acme/models:processes/order.bpmn", network: net.events });
  cleanups.push(() => live.destroy());
  const states: boolean[] = [];
  live.onOnline((up) => states.push(up));
  let disconnects = 0;
  live.onDisconnect(() => disconnects++);
  await until("the first attempt", () => attempts() === 1);
  last().open();
  await until("connected", () => states.at(-1) === true);

  net.offline();
  assert.equal(states.at(-1), false, "Disconnected the moment the network went");
  assert.equal(disconnects, 1, "the session's peers drop out of its view as on any dropped connection");
  assert.ok(FakeSocket.made[0]!.closed, "the socket is closed");
  await settle(1500);
  assert.equal(attempts(), 1, "no attempt while the network is gone");
  FakeSocket.made[0]!.reportClosed();
  await settle(1500);
  assert.deepEqual([attempts(), disconnects], [1, 1], "the browser's late close changes nothing");

  net.online();
  await until("the attempt at once", () => attempts() === 2);
  last().open();
  await until("connected again", () => states.at(-1) === true);
});

test("offline while an attempt is under way: it stops; online starts one at once", async () => {
  const net = network();
  const live = openLiveSession({ ...options, room: "acme/models:processes/order.bpmn", network: net.events });
  cleanups.push(() => live.destroy());
  await until("the first attempt", () => attempts() === 1);
  net.offline();
  last().reportClosed();
  await settle(1500);
  assert.equal(attempts(), 1, "no attempt while the network is gone");
  net.online();
  await until("the attempt at once", () => attempts() === 2);
});

test("a group's socket follows the network; an ended group and an ended session hear nothing", async () => {
  const net = network();
  const group = openLiveSessionGroup({ ...options, network: net.events });
  cleanups.push(() => group.destroy());
  const live = group.open("acme/models:processes/order.bpmn");
  const states: boolean[] = [];
  live.onOnline((up) => states.push(up));
  await until("the first attempt", () => attempts() === 1);
  last().open();
  await until("connected", () => states.at(-1) === true);
  net.offline();
  assert.equal(states.at(-1), false, "the group's sessions read Disconnected at once");
  net.online();
  await until("the attempt at once", () => attempts() === 2);

  group.destroy();
  net.offline();
  net.online();
  await settle(200);
  assert.equal(attempts(), 2, "an ended group tries nothing");

  const own = openLiveSession({ ...options, room: "acme/models:processes/order.bpmn", network: net.events });
  await until("its first attempt", () => attempts() === 3);
  own.destroy();
  net.online();
  await settle(200);
  assert.equal(attempts(), 3, "an ended session tries nothing");
});
