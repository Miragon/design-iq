/**
 * One Beluga at a time (L44): a second start shows the first one's window and
 * quits, instead of listening to the same meeting next to it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { claimSingleInstance, type InstanceApp } from "../src/main/single-instance.ts";

function fakeApp(locked: boolean) {
  const calls: string[] = [];
  const listeners: Array<() => void> = [];
  const app: InstanceApp = {
    requestSingleInstanceLock: () => {
      calls.push("lock");
      return locked;
    },
    on: (_event, listener) => listeners.push(listener),
    quit: () => void calls.push("quit"),
  };
  return { app, calls, listeners };
}

test("the first Beluga holds the lock and shows its window when another one starts", () => {
  const { app, calls, listeners } = fakeApp(true);
  let shown = 0;
  assert.equal(
    claimSingleInstance(app, () => shown++),
    true,
  );
  assert.deepEqual(calls, ["lock"]);
  for (const listener of listeners) listener(); // a second start
  assert.equal(shown, 1);
});

test("a second Beluga quits at once", () => {
  const { app, calls, listeners } = fakeApp(false);
  assert.equal(
    claimSingleInstance(app, () => assert.fail("it shows nothing")),
    false,
  );
  assert.deepEqual(calls, ["lock", "quit"]);
  assert.equal(listeners.length, 0);
});
