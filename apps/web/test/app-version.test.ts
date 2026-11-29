/**
 * Which build of the web app a tab runs, and whether the Live Host serves
 * another one now (src/lib/app-version.ts, review M67, L56). A tab opened
 * before a deploy edited on with its own build and learned of the new one only
 * when a chunk it had not loaded yet was gone: an editor that showed text
 * alone, without a word about a reload.
 *
 * - the tab's own build is its page's entry script, as the host reads it;
 * - it asks the host at the start, when it comes into view, gets the focus or
 *   goes online, every few minutes in view, and when asked to (a chunk
 *   failed); the first other build calls back once and the asking stops; a
 *   failed ask says nothing; asks that meet share one request;
 * - the browsers' words for a chunk that could not load are recognized;
 * - the reload waits for changes on their way to the host, never for the ones
 *   only this tab holds (the browser asks about those).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { VersionWire } from "@designiq/contracts/live-host";

import {
  isChunkLoadError,
  ownBuild,
  reloadWhenSaved,
  VERSION_POLL_MS,
  type VersionWatchHost,
  watchVersion,
} from "../src/lib/app-version.ts";
import { type Unconfirmed, unconfirmedChanges } from "../src/lib/unconfirmed-changes.ts";

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function fakeHost() {
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const window = new EventTarget();
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 1;
  const host: VersionWatchHost = {
    document,
    window: window as unknown as VersionWatchHost["window"],
    setInterval: (run, ms) => {
      timers.set(next, { run, ms });
      return next++;
    },
    clearInterval: (handle) => void timers.delete(handle as number),
  };
  return { host, document, window, timers };
}

function fakeHostAnswers(...answers: Array<VersionWire | Error>) {
  let asked = 0;
  const fetchVersion = async (): Promise<VersionWire> => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    if (answer instanceof Error) throw answer;
    return answer ?? { web: null };
  };
  return { fetchVersion, asked: () => asked };
}

test("the tab's own build is the entry script of its page", () => {
  const doc = {
    querySelector: (selector: string) =>
      selector === 'script[type="module"][src]' ? { getAttribute: () => "/assets/index-AbC123.js" } : null,
  } as unknown as Pick<Document, "querySelector">;
  assert.equal(ownBuild(doc), "/assets/index-AbC123.js");
  assert.equal(ownBuild({ querySelector: () => null } as unknown as Pick<Document, "querySelector">), undefined);
});

test("the same build: no reload offered, however often the tab asks", async () => {
  const { host, document, window, timers } = fakeHost();
  const versions = fakeHostAnswers({ web: "/assets/index-OLD.js" });
  const found: string[] = [];
  const watch = watchVersion({ own: "/assets/index-OLD.js", ...versions, onOther: (b) => found.push(b), host });
  await tick();
  assert.equal(versions.asked(), 1, "it asks at the start");
  window.dispatchEvent(new Event("focus"));
  await tick();
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  window.dispatchEvent(new Event("online"));
  await tick();
  const [timer] = [...timers.values()];
  assert.equal(timer?.ms, VERSION_POLL_MS);
  timer?.run();
  await tick();
  assert.equal(await watch.check(), false);
  assert.equal(versions.asked(), 6);
  assert.deepEqual(found, []);
  watch.stop();
});

test("another build: offered once, and the asking stops", async () => {
  const { host, window, timers } = fakeHost();
  const versions = fakeHostAnswers({ web: "/assets/index-OLD.js" }, { web: "/assets/index-NEW.js" });
  const found: string[] = [];
  const watch = watchVersion({ own: "/assets/index-OLD.js", ...versions, onOther: (b) => found.push(b), host });
  await tick();
  assert.deepEqual(found, []);
  window.dispatchEvent(new Event("focus"));
  await tick();
  assert.deepEqual(found, ["/assets/index-NEW.js"]);
  assert.equal(timers.size, 0, "no more polling");
  window.dispatchEvent(new Event("focus"));
  await tick();
  assert.equal(versions.asked(), 2, "no more asking");
  assert.equal(await watch.check(), true, "a failed chunk learns the tab is out of date");
  assert.deepEqual(found, ["/assets/index-NEW.js"], "once");
});

test("a failed ask (the host restarting) and a host without a built app say nothing", async () => {
  const { host } = fakeHost();
  const versions = fakeHostAnswers(new Error("Failed to fetch"), { web: null }, { web: "/assets/index-NEW.js" });
  const found: string[] = [];
  const watch = watchVersion({ own: "/assets/index-OLD.js", ...versions, onOther: (b) => found.push(b), host });
  await tick();
  assert.equal(await watch.check(), false);
  assert.deepEqual(found, []);
  assert.equal(await watch.check(), true, "the next ask finds it");
  assert.deepEqual(found, ["/assets/index-NEW.js"]);
});

test("a hidden tab does not poll; asks that meet share one request", async () => {
  const { host, document, window, timers } = fakeHost();
  const versions = fakeHostAnswers({ web: "/assets/index-OLD.js" });
  const watch = watchVersion({ own: "/assets/index-OLD.js", ...versions, onOther: () => {}, host });
  await tick();
  document.visibilityState = "hidden";
  [...timers.values()][0]?.run();
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  assert.equal(versions.asked(), 1, "hidden: no ask");
  document.visibilityState = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await watch.check();
  assert.equal(versions.asked(), 2, "visible, focused and a check at once: one request");
  watch.stop();
  window.dispatchEvent(new Event("focus"));
  await tick();
  assert.equal(versions.asked(), 2, "stopped");
});

test("the browsers' words for a chunk that could not load", () => {
  for (const message of [
    "Failed to fetch dynamically imported module: https://designiq.example/assets/editor-B1hm2d4K.js",
    "error loading dynamically imported module: https://designiq.example/assets/editor-B1hm2d4K.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/editor-DB_ddKn0.css",
  ]) {
    assert.equal(isChunkLoadError(new TypeError(message)), true, message);
  }
  assert.equal(isChunkLoadError("Failed to fetch dynamically imported module: x"), true);
  for (const other of [new Error("boom"), new TypeError("Failed to fetch"), undefined, null, 42]) {
    assert.equal(isChunkLoadError(other), false, String(other));
  }
});

test("the reload waits for changes on their way, never for the ones only this tab holds", async () => {
  const run = async (holds: Unconfirmed, confirmAfterMs?: number) => {
    const changes = unconfirmedChanges();
    let now: Unconfirmed = holds;
    const source = changes.register(() => now);
    const steps: string[] = [];
    if (confirmAfterMs !== undefined) {
      setTimeout(() => {
        now = "none";
        steps.push("confirmed");
        source.changed();
      }, confirmAfterMs);
    }
    await reloadWhenSaved({
      changes,
      waiting: () => void steps.push("waiting"),
      reload: () => void steps.push("reload"),
      waitMs: 200,
    });
    return steps;
  };
  assert.deepEqual(await run("none"), ["reload"]);
  assert.deepEqual(await run("sending", 20), ["waiting", "confirmed", "reload"]);
  // not confirmed within the wait: the reload goes ahead, the browser asks (guardUnload)
  assert.deepEqual(await run("sending"), ["waiting", "reload"]);
  assert.deepEqual(await run("held"), ["reload"]);
});
