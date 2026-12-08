/**
 * designIQ local's change probe (src/mcp-app/core/change-probe.ts, design
 * notes "Widget changes" 4) on the real widget lifecycle with the DOM-free
 * fakes: a visible widget asks for the file's version on a short interval, on
 * becoming visible and on focus, and reloads only while nothing is at stake;
 * an unsaved edit is left to the conflict card of the next save. Hidden, it
 * asks nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ChangeProbeDeps,
  probeMayAsk,
  probeMayReload,
  startChangeProbe,
} from "../src/mcp-app/core/change-probe.ts";
import { createWidgetLifecycle, type DocRef } from "../src/mcp-app/core/lifecycle.ts";
import { fakeBridge, fakeChrome, fakeClaim, fakeEngine, fakeMounts, tick, TIMING } from "./fakes.ts";

const ROOT = "models@1a2b3c4d";
const PATH = "processes/a.owm";
const INTERVAL = 20;

function fakeSignals(visible = true) {
  const listeners = { visibility: new Set<() => void>(), focus: new Set<() => void>() };
  const s = {
    shown: visible,
    signals: {
      visible: () => s.shown,
      onVisibility(cb: () => void) {
        listeners.visibility.add(cb);
        return () => listeners.visibility.delete(cb);
      },
      onFocus(cb: () => void) {
        listeners.focus.add(cb);
        return () => listeners.focus.delete(cb);
      },
    },
    show(next: boolean) {
      s.shown = next;
      for (const cb of listeners.visibility) cb();
    },
    focus() {
      for (const cb of listeners.focus) cb();
    },
    listeners: () => listeners.visibility.size + listeners.focus.size,
  };
  return s;
}

/** a loaded local widget (lifecycle + fakes) and a probe on it; the disk's
 *  version and content are the test's to move */
async function setup(
  o: {
    visible?: boolean;
    autosaveMs?: number;
    version?: ChangeProbeDeps["version"];
    onGone?: ChangeProbeDeps["onGone"];
    onBack?: ChangeProbeDeps["onBack"];
  } = {},
) {
  const engine = fakeEngine({ live: false });
  const bridge = fakeBridge();
  let disk = { content: "v1", baseVersion: "b1" };
  bridge.onLoad(async () => ({ repo: ROOT, path: PATH, ...disk }));
  const chrome = fakeChrome();
  const claim = fakeClaim();
  const lc = createWidgetLifecycle({
    readonly: false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    bridge: bridge.bridge,
    claim: claim.claim,
    chrome: chrome.port,
    timing: { ...TIMING, ...(o.autosaveMs !== undefined ? { autosaveMs: o.autosaveMs } : {}) },
  });
  await lc.load({ path: PATH });
  const asked: DocRef[] = [];
  const reloaded: DocRef[] = [];
  const signals = fakeSignals(o.visible ?? true);
  const probe = startChangeProbe({
    target: {
      doc: () => lc.linkTarget(),
      state: () => lc.state(),
      reload: () => lc.reload().then(() => true),
    },
    version:
      o.version ??
      (async (doc) => {
        asked.push(doc);
        return disk.baseVersion;
      }),
    signals: signals.signals,
    onReloaded: (doc) => void reloaded.push(doc),
    ...(o.onGone ? { onGone: o.onGone } : {}),
    ...(o.onBack ? { onBack: o.onBack } : {}),
    intervalMs: INTERVAL,
  });
  return {
    lc,
    chrome,
    engine,
    bridge,
    probe,
    signals,
    asked,
    reloaded,
    claim,
    setDisk: (next: typeof disk) => void (disk = next),
  };
}

test("clean and the file changed: the probe reloads it, once, and says so", async () => {
  const t = await setup();
  await tick(INTERVAL * 2);
  assert.equal(t.bridge.loads.length, 1, "an unchanged file is not read again");
  assert.ok(t.asked.length >= 1, "the visible widget asked");
  assert.deepEqual(t.asked[0], { repo: ROOT, path: PATH });
  t.setDisk({ content: "v2 by the assistant", baseVersion: "b2" });
  await tick(INTERVAL * 3);
  assert.equal(t.bridge.loads.length, 2, "read again once");
  assert.deepEqual(t.bridge.loads[1], { path: PATH, repo: ROOT }, "from the adopted root id");
  assert.deepEqual(t.engine.imported, ["v1", "v2 by the assistant"]);
  assert.equal(t.lc.state().baseVersion, "b2");
  assert.equal(t.lc.state().dirty, false);
  assert.deepEqual(t.reloaded, [{ repo: ROOT, path: PATH }]);
  t.probe.stop();
});

test("an unsaved edit: the probe asks nothing and reloads nothing; the next save's conflict card decides", async () => {
  // the autosave timer outlasts the test: the edit stays unsaved
  const t = await setup({ autosaveMs: 60_000 });
  t.engine.fire.dirty();
  const asked = t.asked.length;
  t.setDisk({ content: "v2", baseVersion: "b2" });
  await tick(INTERVAL * 3);
  await t.probe.check();
  assert.equal(t.asked.length, asked, "no question while dirty");
  assert.equal(t.bridge.loads.length, 1);
  assert.deepEqual(t.engine.imported, ["v1"], "the edit stays on the canvas");
  t.probe.stop();
  // the widget's teardown saves it: the autosave timer, a minute, would keep the file's process alive
  await t.lc.flushNow();
});

test("a save that lands while the question is out: its own version never reloads the canvas", async () => {
  let answer!: (v: string) => void;
  let calls = 0;
  const t = await setup({
    visible: false,
    version: () => {
      calls++;
      return new Promise<string>((r) => (answer = r));
    },
  });
  t.signals.show(true); // asks at once
  assert.equal(calls, 1);
  // the user edits and saves meanwhile: the save moves baseVersion to b2
  t.engine.fire.dirty();
  await tick(TIMING.autosaveMs * 4);
  assert.equal(t.lc.state().baseVersion, "b2");
  answer("b1"); // the disk's version before that save
  await tick(5);
  assert.equal(t.bridge.loads.length, 1, "no reload on a stale answer");
  t.probe.stop();
});

test("the same version, a file that is gone, a failing question: no reload, and the next question still comes", async () => {
  const answers: Array<string | null | Error> = ["b1", null, new Error("bridge down")];
  const t = await setup({
    visible: false,
    version: async () => {
      const next = answers.shift();
      if (next === undefined) return "b2";
      if (next instanceof Error) throw next;
      return next;
    },
  });
  t.setDisk({ content: "v2", baseVersion: "b2" });
  t.signals.show(true); // the same version
  await tick(1);
  await t.probe.check(); // gone
  await t.probe.check(); // the question failed
  assert.equal(t.bridge.loads.length, 1, "nothing reloaded");
  await t.probe.check(); // moved
  assert.equal(t.bridge.loads.length, 2, "the next answer moved: reloaded");
  assert.deepEqual(t.engine.imported, ["v1", "v2"]);
  t.probe.stop();
});

test("hidden: no polling; shown: it asks at once and on the interval; hidden again: it stops", async () => {
  let calls = 0;
  const t = await setup({
    visible: false,
    version: async () => {
      calls++;
      return "b1";
    },
  });
  await tick(INTERVAL * 3);
  assert.equal(calls, 0, "a hidden widget asks nothing");
  await t.probe.check();
  assert.equal(calls, 0, "not even when called");
  t.signals.show(true);
  assert.equal(calls, 1, "asked on becoming visible");
  await tick(INTERVAL * 3.5);
  assert.ok(calls >= 3, "and on the interval");
  t.signals.show(false);
  const stopped = calls;
  await tick(INTERVAL * 3);
  assert.equal(calls, stopped, "stopped while hidden");
  t.probe.stop();
});

test("focus asks at once; stop() ends the questions and lets go of the signals", async () => {
  let calls = 0;
  const t = await setup({
    visible: true,
    version: async () => {
      calls++;
      return "b1";
    },
  });
  await tick(1);
  const before = calls;
  t.signals.focus();
  assert.equal(calls, before + 1, "asked on focus");
  t.probe.stop();
  assert.equal(t.signals.listeners(), 0);
  await tick(INTERVAL * 3);
  t.signals.focus();
  assert.equal(calls, before + 1);
});

test("one question at a time: a slow answer is never overtaken", async () => {
  let calls = 0;
  let answer!: (v: string) => void;
  const t = await setup({
    visible: false,
    version: () => {
      calls++;
      return new Promise<string>((r) => (answer = r));
    },
  });
  t.signals.show(true); // the first question
  t.signals.focus();
  void t.probe.check();
  t.signals.show(false);
  t.signals.show(true);
  await tick(INTERVAL * 2);
  assert.equal(calls, 1, "focus, a call, a re-show and the interval waited for the first answer");
  answer("b1");
  await tick(1);
  void t.probe.check();
  assert.equal(calls, 2, "the next question once it came");
  t.probe.stop();
});

test("a reload that fails is not announced", async () => {
  const t = await setup({ visible: false });
  let failing = true;
  const probe = startChangeProbe({
    target: { doc: () => t.lc.linkTarget(), state: () => t.lc.state(), reload: async () => !failing },
    version: async () => "b9",
    signals: { visible: () => true, onVisibility: () => () => {}, onFocus: () => () => {} },
    onReloaded: (doc) => void t.reloaded.push(doc),
    intervalMs: 60_000,
  });
  await tick(1); // the question it asked on start: its reload failed
  assert.deepEqual(t.reloaded, []);
  failing = false;
  await probe.check();
  assert.equal(t.reloaded.length, 1);
  probe.stop();
  t.probe.stop();
});

test("a superseded widget, a decision card or a save in flight: no question, no reload", async () => {
  let calls = 0;
  const t = await setup({
    visible: false,
    version: async () => {
      calls++;
      return "b9";
    },
  });
  t.claim.supersede();
  await tick(1);
  assert.equal(t.lc.state().inactive, true);
  t.signals.show(true);
  await tick(INTERVAL * 2);
  await t.probe.check();
  assert.equal(calls, 0, "the superseded copy asks nothing");
  assert.equal(t.bridge.loads.length, 1, "and never reloads");
  for (const flag of ["inactive", "paused", "failed", "saving", "dirty", "live"] as const) {
    assert.equal(probeMayReload({ ...t.lc.state(), inactive: false, [flag]: true }), false, flag);
  }
  assert.equal(probeMayReload({ ...t.lc.state(), inactive: false }), true);
  t.probe.stop();
});

test("a file that is gone: the probe says so once and when it is back, and never reads a gone file", async () => {
  const gone: DocRef[] = [];
  const back: DocRef[] = [];
  let answer: string | null = null;
  const t = await setup({
    visible: false,
    version: async () => answer,
    onGone: (doc) => void gone.push(doc),
    onBack: (doc) => void back.push(doc),
  });
  const doc = { repo: ROOT, path: PATH };
  t.signals.show(true); // asks at once
  await tick(1);
  await t.probe.check();
  assert.deepEqual(gone, [doc], "said once");
  assert.equal(t.bridge.loads.length, 1, "nothing read");
  answer = "b1"; // back as it was: nothing to read
  await t.probe.check();
  assert.deepEqual(back, [doc]);
  assert.equal(t.bridge.loads.length, 1);
  answer = null;
  await t.probe.check();
  assert.equal(gone.length, 2, "gone again");
  t.setDisk({ content: "v2", baseVersion: "b2" });
  answer = "b2"; // back, and changed meanwhile: a clean canvas reads it
  await t.probe.check();
  assert.equal(back.length, 2);
  assert.deepEqual(t.engine.imported, ["v1", "v2"]);
  t.probe.stop();
});

test("a save that failed: the probe still asks whether the file is there, and reloads nothing over the edit", async () => {
  const gone: DocRef[] = [];
  let calls = 0;
  let answer: string | null = "b9";
  const t = await setup({
    visible: false,
    version: async () => {
      calls++;
      return answer;
    },
    onGone: (doc) => void gone.push(doc),
  });
  t.bridge.onSave(async () => {
    throw new Error(`Not found: ${PATH}. list_models shows the models of this repository.`);
  });
  t.engine.fire.dirty();
  // the autosave ran and failed; its first automatic retry is still ahead
  await tick(TIMING.autosaveMs + 5);
  assert.equal(t.lc.state().failed, true);
  t.signals.show(true); // asks at once
  await tick(1);
  assert.equal(calls, 1, "asked while the save failed");
  assert.equal(t.bridge.loads.length, 1, "a moved version never reloads over the unsaved edit");
  answer = null;
  await t.probe.check();
  assert.deepEqual(gone, [{ repo: ROOT, path: PATH }]);
  assert.equal(probeMayAsk({ ...t.lc.state(), failed: true, dirty: true }), true);
  for (const flag of ["inactive", "paused", "saving", "live"] as const) {
    assert.equal(probeMayAsk({ ...t.lc.state(), failed: true, [flag]: true }), false, flag);
  }
  t.probe.stop();
});
