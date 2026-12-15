/**
 * designIQ local's gone file on the real widget lifecycle with the DOM-free
 * fakes (docs/local-designiq-design.md "Widget changes" 9): when the change
 * probe finds the file gone, lifecycle.fileGone shows its card, and nothing
 * saves to the file while it is gone; the canvas keeps the unsaved change
 * and the card says so. Back, the card goes and the change saves; the next
 * load owns the widget as always.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createWidgetLifecycle, type LifecycleDeps } from "../src/mcp-app/core/lifecycle.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import { fakeApp, fakeChrome, fakeClaim, type FakeEngine, fakeEngine, fakeMounts, tick, TIMING } from "./fakes.ts";

const ONE = "maps/one.owm";
const TWO = "maps/two.owm";

function setup() {
  const f = fakeApp();
  const engine: FakeEngine = fakeEngine();
  const chrome = fakeChrome();
  let there = true;
  f.reply("get_model_content", (args) => ({
    repo: "r",
    path: args.path,
    content: `text of ${args.path}`,
    baseVersion: "b1",
  }));
  f.reply("save_model_content", (args) =>
    there || args.path !== ONE
      ? { ok: true, path: args.path, baseVersion: "b2", warnings: [] }
      : new Error(`Not found: ${ONE}. list_models shows the models of this repository.`),
  );
  const ports = widgetPorts(f.app, { readonly: false, local: true }, { notation: () => "wardley" });
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    bridge: ports.bridge,
    claim: fakeClaim().claim,
    chrome: chrome.port,
    timing: TIMING,
  };
  const lc = createWidgetLifecycle(deps);
  const saves = (): string[] => f.calls.filter((c) => c.name === "save_model_content").map((c) => String(c.args.path));
  return { lc, engine, chrome, saves, gone: (next: boolean) => void (there = !next) };
}

test("a clean model whose file is gone: its card, and back, the card goes", async () => {
  const { lc, chrome } = setup();
  await lc.load({ path: ONE });
  lc.fileGone(true);
  assert.deepEqual(chrome.states.at(-1), { kind: "file-gone", unsaved: false });
  lc.fileGone(true);
  assert.equal(chrome.states.filter((s) => s?.kind === "file-gone").length, 2, "shown again (the picker closed)");
  lc.fileGone(false);
  assert.equal(chrome.states.at(-1), undefined, "back: the card goes");
  lc.fileGone(false);
  assert.equal(chrome.states.length, 3, "nothing to take away twice");
});

test("an unsaved change on a gone file: the card says so, nothing saves while it is gone, back it saves", async () => {
  const { lc, engine, chrome, saves, gone } = setup();
  await lc.load({ path: ONE });
  gone(true);
  engine.fire.dirty();
  await tick(TIMING.autosaveMs + 5); // the autosave ran into the gone file
  assert.equal(lc.state().failed, true);
  assert.deepEqual(saves(), [ONE]);
  lc.fileGone(true);
  assert.deepEqual(chrome.states.at(-1), { kind: "file-gone", unsaved: true });
  assert.ok(chrome.dismissed.includes("save-failed"), "the failed save's toast goes: the card says it");
  await tick(TIMING.retryMs.reduce((a, b) => a + b) + 20);
  await lc.save();
  await lc.flushNow();
  assert.deepEqual(saves(), [ONE], "no retry, no Save now, no flush into a gone file");
  assert.equal(lc.state().dirty, true, "the change stays on the canvas");
  gone(false);
  lc.fileGone(false);
  await tick(TIMING.autosaveMs + 5);
  assert.deepEqual(saves(), [ONE, ONE], "back: the change saves");
  assert.equal(lc.state().dirty, false);
});

test("the next load owns the widget: a gone file's card and its hold on saving end", async () => {
  const { lc, engine, saves, gone } = setup();
  await lc.load({ path: ONE });
  gone(true);
  lc.fileGone(true);
  await lc.load({ path: TWO });
  engine.fire.dirty();
  await tick(TIMING.autosaveMs + 5);
  assert.deepEqual(saves(), [TWO], "the other model saves");
});
