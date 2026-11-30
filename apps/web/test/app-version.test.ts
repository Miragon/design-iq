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
 * - the reload waits for every change the tab holds to reach the host: those
 *   on their way, and those held while the socket is down (right after a
 *   deploy the host answers the version check before the socket is back),
 *   whose reconnect it hurries; what is still not saved at the end is the
 *   person's call, and Reload anyway leaves the browser nothing to ask.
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

test("the reload waits for the changes the tab holds, on their way or held while the socket is down", async () => {
  const run = async (holds: Unconfirmed, savedAfterMs?: number, answer?: boolean) => {
    const changes = unconfirmedChanges();
    let now: Unconfirmed = holds;
    const steps: string[] = [];
    const source = changes.register(
      () => now,
      () => void steps.push("reconnect"),
    );
    if (savedAfterMs !== undefined) {
      setTimeout(() => {
        now = "none";
        steps.push("saved");
        source.changed();
      }, savedAfterMs);
    }
    const reloads = await reloadWhenSaved({
      changes,
      waiting: () => void steps.push("waiting"),
      confirm: async () => {
        steps.push("asked");
        return answer ?? false;
      },
      reload: () => void steps.push("reload"),
      waitMs: 200,
    });
    return { steps, reloads, after: changes.state() };
  };
  assert.deepEqual(await run("none"), { steps: ["reload"], reloads: true, after: "none" });
  assert.deepEqual(await run("sending", 20), {
    steps: ["waiting", "reconnect", "saved", "reload"],
    reloads: true,
    after: "none",
  });
  // held while the socket is down (a deploy restarted the host): the reconnect is
  // hurried, and the reload comes once they reached the host, never before
  assert.deepEqual(await run("held", 50), {
    steps: ["waiting", "reconnect", "saved", "reload"],
    reloads: true,
    after: "none",
  });
  // still not saved when the wait is over: the person is asked; Stay keeps the page
  assert.deepEqual(await run("held"), { steps: ["waiting", "reconnect", "asked"], reloads: false, after: "held" });
  assert.deepEqual(await run("sending"), {
    steps: ["waiting", "reconnect", "asked"],
    reloads: false,
    after: "sending",
  });
  // Reload anyway: they are dropped, so the browser's unload guard does not ask a second time
  assert.deepEqual(await run("held", undefined, true), {
    steps: ["waiting", "reconnect", "asked", "reload"],
    reloads: true,
    after: "none",
  });
});
