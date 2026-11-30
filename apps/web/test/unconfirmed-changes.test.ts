/**
 * What the mounted editors hold that the Live Host has not confirmed
 * (src/lib/unconfirmed-changes.ts): the one place the unload guard, the route
 * blocker (components/leave-guard.tsx) and the sign-out of routes/root.tsx
 * read (review of the connection state, findings 2 and 4), and the reload for
 * a new version of the app, which hurries the reconnect of what the editors
 * hold (lib/new-version.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { guardUnload, type Unconfirmed, unconfirmedChanges } from "../src/lib/unconfirmed-changes.ts";

test("the strongest answer of the mounted editors: held over sending over none", () => {
  const changes = unconfirmedChanges();
  assert.equal(changes.state(), "none");
  assert.equal(changes.mounted(), false);
  let a: Unconfirmed = "none";
  let b: Unconfirmed = "none";
  const first = changes.register(() => a);
  const second = changes.register(() => b);
  assert.equal(changes.mounted(), true);
  a = "sending";
  assert.equal(changes.state(), "sending");
  b = "held";
  assert.equal(changes.state(), "held");
  second.release();
  assert.equal(changes.state(), "sending", "an editor that unmounted holds nothing here");
  first.release();
  assert.equal(changes.mounted(), false);
  assert.equal(changes.state(), "none");
});

test("listeners hear every register, change and release, and nothing after they unsubscribe", () => {
  const changes = unconfirmedChanges();
  let heard = 0;
  const off = changes.subscribe(() => heard++);
  const source = changes.register(() => "none");
  source.changed();
  source.release();
  source.release();
  assert.equal(heard, 3, "a second release changes nothing");
  off();
  changes.register(() => "held");
  assert.equal(heard, 3);
});

test("reconnect: every mounted editor's sockets that are down try again now, an unmounted one's never", () => {
  const changes = unconfirmedChanges();
  const asked: string[] = [];
  const first = changes.register(
    () => "held",
    () => void asked.push("first"),
  );
  changes.register(
    () => "held",
    () => void asked.push("second"),
  );
  // an editor without sockets of its own to hurry
  changes.register(() => "none");
  changes.reconnect();
  assert.deepEqual(asked, ["first", "second"]);
  first.release();
  changes.reconnect();
  assert.deepEqual(asked, ["first", "second", "second"], "the unmounted editor is not asked");
});

test("leaving asks at once for changes only the tab has, and never when nothing is held", async () => {
  const changes = unconfirmedChanges();
  assert.equal(await changes.unconfirmedAfter(10_000), false);
  changes.register(() => "held");
  assert.equal(await changes.unconfirmedAfter(10_000), true);
});

test("leaving waits for changes on their way: confirmed meanwhile, it goes; still on their way, it asks", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const changes = unconfirmedChanges();
  let now: Unconfirmed = "sending";
  const source = changes.register(() => now);
  const confirmed = changes.unconfirmedAfter(1500);
  t.mock.timers.tick(200);
  now = "none";
  source.changed();
  assert.equal(await confirmed, false, "the host confirmed them within the wait");

  now = "sending";
  const slow = changes.unconfirmedAfter(1500);
  t.mock.timers.tick(1500);
  assert.equal(await slow, true, "a socket that looks up but answers nothing");

  const dropped = changes.unconfirmedAfter(1500);
  now = "held";
  source.changed();
  assert.equal(await dropped, true, "the socket dropped meanwhile: no need to wait any longer");
});

/** a window as far as the guard needs one */
function fakeWindow() {
  const listeners = new Set<(event: Event) => void>();
  return {
    addEventListener: (_type: string, listener: (event: Event) => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: Event) => void) => void listeners.delete(listener),
    /** a close or reload: whether the browser asks */
    unload(): boolean {
      const event = new Event("beforeunload", { cancelable: true }) as Event & { returnValue: unknown };
      for (const listener of listeners) listener(event);
      return event.defaultPrevented;
    },
    count: () => listeners.size,
  };
}

test("closing or reloading the tab asks while anything is unconfirmed, in any state, and not after the uninstall", () => {
  const changes = unconfirmedChanges();
  const win = fakeWindow();
  const uninstall = guardUnload(win as unknown as EventTarget, changes);
  assert.equal(win.unload(), false, "no editor, no question");
  let now: Unconfirmed = "none";
  const source = changes.register(() => now);
  assert.equal(win.unload(), false, "an editor with everything confirmed");
  now = "sending";
  assert.equal(win.unload(), true);
  now = "held";
  assert.equal(win.unload(), true, "Offline with stranded changes asks too (finding 2)");
  source.release();
  assert.equal(win.unload(), false);
  changes.register(() => "held");
  uninstall();
  assert.equal(win.count(), 0);
  assert.equal(win.unload(), false);
});

test("a logout anyway leaves what the mounted editors hold: no second question; an editor mounted later counts", () => {
  const changes = unconfirmedChanges();
  changes.register(() => "held");
  assert.equal(changes.state(), "held");
  let heard = 0;
  changes.subscribe(() => heard++);
  changes.abandon();
  assert.equal(changes.state(), "none");
  assert.equal(heard, 1, "the guards read it again");
  assert.equal(changes.mounted(), true, "still mounted until the page goes");
  changes.register(() => "sending");
  assert.equal(changes.state(), "sending");
});
