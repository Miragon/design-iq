/**
 * A socket that is down tries again when asked (LiveSession.reconnect,
 * LiveSessionGroup.reconnect), instead of after the provider's backoff, which
 * grows to 30 s while the host is away. The page asks once it knows the host
 * is back: a reload after a deploy waits for the changes the tab holds, and
 * they reach the host only over a socket that is up again (review of M67).
 *
 * - down between two attempts: a new attempt at once, never only after the
 *   provider's next wait (at least a second);
 * - an attempt under way is left to finish: no second socket beside it;
 * - a session that ended, a group that ended, a socket ended for a message
 *   past the host's limit: nothing tries again.
 *
 * The sockets are fakes that never open: each attempt is one new socket.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { openLiveSession, openLiveSessionGroup } from "../src/session.ts";

/** a WebSocket that connects nowhere: the test fails or keeps each attempt */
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
  /** the attempt failed, as a browser reports a host that is not there */
  refuse(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event("error"));
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "" }));
  }
}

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

function session() {
  const opened = openLiveSession({ ...options, room: "acme/models:processes/order.bpmn" });
  cleanups.push(() => opened.destroy());
  return opened;
}

test("a socket that is down tries again at once when asked, not after the provider's wait", async () => {
  const live = session();
  await until("the first attempt", () => attempts() === 1);
  last().refuse();
  await settle();
  assert.equal(attempts(), 1, "the provider waits a second or more before it tries again");
  live.reconnect();
  await until("the attempt it asked for", () => attempts() === 2);
  // the new attempt is under way: asking again adds no second socket beside it
  live.reconnect();
  await settle();
  assert.equal(attempts(), 2, "an attempt under way is left to finish");
});

test("a session that ended, or whose socket was ended for a message past the limit, tries nothing", async () => {
  const live = session();
  await until("the first attempt", () => attempts() === 1);
  last().refuse();
  await settle();
  live.destroy();
  live.reconnect();
  await settle();
  assert.equal(attempts(), 1, "destroyed: nothing tries again");

  const other = session();
  await until("its first attempt", () => attempts() === 2);
  // the host ended the socket for a message past its limit (1009): the session stops it
  last().readyState = 3;
  last().dispatchEvent(Object.assign(new Event("close"), { code: 1009, reason: "" }));
  await settle();
  other.reconnect();
  await settle();
  assert.equal(attempts(), 2, "a socket stopped for a message past the limit stays down");
});

test("a group's socket that is down tries again at once when asked; an ended group tries nothing", async () => {
  const group = openLiveSessionGroup(options);
  cleanups.push(() => group.destroy());
  group.open("acme/models:processes/order.bpmn");
  await until("the first attempt", () => attempts() === 1);
  last().refuse();
  await settle();
  assert.equal(attempts(), 1);
  group.reconnect();
  await until("the attempt it asked for", () => attempts() === 2);
  last().refuse();
  await settle();
  group.destroy();
  group.reconnect();
  await settle();
  assert.equal(attempts(), 2, "an ended group tries nothing");
});
