/**
 * designIQ local's origin line under jsdom on the real skeletons
 * (chrome/origin.ts through shell.ts, core/origin.ts; docs/local-designiq-design.md
 * "Widget changes" 10): while the modeler shows another model than the one
 * Claude opened in it, a line under the menu button says which one Claude
 * opened, and its button opens it again. Absent outside local mode.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { DocRef, LifecycleState, ToastSpec } from "../src/mcp-app/core/lifecycle.ts";
import { modelerMemory } from "../src/mcp-app/core/modeler-memory.ts";
import { originLine } from "../src/mcp-app/core/origin.ts";
import type { SwitchHost } from "../src/mcp-app/core/switch.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";
import { type ENTRIES, idleActions, page } from "./widget-page.ts";

after(closeDom);

const REPO = "models@1a2b3c4d";
const NOTATION = { miragon: "wardley", bpmn: "bpmn", dmn: "dmn" } as const;
const FILE = { miragon: "owm", bpmn: "bpmn", dmn: "dmn" } as const;

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const clean: LifecycleState = {
  dirty: false,
  live: false,
  inactive: false,
  paused: false,
  saving: false,
  failed: false,
  baseVersion: "b1",
};

async function chromeOf(kind: keyof typeof ENTRIES, o: { local?: boolean } = {}) {
  const p = page(kind);
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    notation: NOTATION[kind],
    noun: kind === "bpmn" ? "model" : kind === "dmn" ? "decision" : "Wardley Map",
    readonly: false,
    local: o.local ?? true,
    actions: idleActions(),
  });
  chrome.setDocument({ repo: REPO, path: `models/coffee.${FILE[kind]}` });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const line = (): HTMLElement => p.document.getElementById("origin")!;
  const button = (): HTMLButtonElement | null => line().querySelector("button");
  return { ...p, chrome, line, button };
}

/** a modeler that Claude opened on `opened` and that shows `shown` now, with a host that switches */
function modelerOn(chrome: WidgetChrome, opened: string, shown: string, o: { version?: string | null } = {}) {
  const calls: string[] = [];
  const toasts: ToastSpec[] = [];
  const memory = modelerMemory({
    notationOf: () => "wardley",
    moved: async (a) => ({ modeler: a.modeler, known: false }),
  });
  memory.openedWith(opened);
  let doc: DocRef = { repo: REPO, path: shown };
  memory.landed(doc);
  const host: SwitchHost = {
    flushNow: async () => void calls.push("flush"),
    state: () => clean,
    document: () => doc,
    load: async (input) => {
      calls.push(`load ${String(input.path)}`);
      memory.navigated();
      doc = { repo: input.repo!, path: input.path! };
      chrome.setDocument(doc);
      memory.landed(doc);
    },
  };
  originLine({
    memory,
    document: () => doc,
    version: async (d) => {
      calls.push(`version ${d.path}`);
      return o.version === undefined ? "v1" : o.version;
    },
    host,
    discard: () => false,
    toast: (t) => void toasts.push(t),
    loadFailed: (err) => void calls.push(`failed ${String(err)}`),
    show: (view) => chrome.setOrigin(view),
  });
  return { calls, toasts, memory };
}

test("the origin line names the file Claude opened; its button checks the version, switches, moves focus to the menu button and hides", async () => {
  for (const kind of ["miragon", "bpmn", "dmn"] as const) {
    const w = await chromeOf(kind);
    assert.equal(w.line().hidden, true, `${kind}: hidden before anything is known`);
    const opened = `models/tea.${FILE[kind]}`;
    const m = modelerOn(w.chrome, opened, `models/coffee.${FILE[kind]}`);
    assert.equal(w.line().hidden, false, kind);
    const button = w.button()!;
    assert.equal(button.textContent, `Claude opened tea.${FILE[kind]} here`, kind);
    assert.equal(button.title, `Open ${opened}`, kind);
    assert.ok(button.classList.contains("pb"), kind);
    assert.ok(button.querySelector("svg.icon"), `${kind}: the corner-up-left icon`);
    assert.equal(w.line().previousElementSibling?.id, "tl", `${kind}: right after the corner row's left cluster`);
    button.focus();
    button.click();
    assert.equal(w.document.activeElement?.id, "menu-trigger", `${kind}: the focus is on the menu button at once`);
    await tick();
    await tick();
    assert.deepEqual(m.calls, [`version ${opened}`, "flush", `load ${opened}`], kind);
    assert.equal(w.line().hidden, true, `${kind}: the canvas shows what Claude opened`);
    assert.equal(w.document.activeElement?.id, "menu-trigger", kind);
    w.close();
  }
});

test("a model with the same file name as the one Claude opened: the line names the path", async () => {
  const w = await chromeOf("miragon");
  modelerOn(w.chrome, "models/old/tea.owm", "models/tea.owm");
  assert.equal(w.button()!.textContent, "Claude opened models/old/tea.owm here");
  assert.equal(w.button()!.title, "Open models/old/tea.owm");
  w.close();
});

test("a hidden or format character in the path Claude opened shows as a space in the title too, as in the line", async () => {
  const w = await chromeOf("miragon");
  modelerOn(w.chrome, "models/te‮a​.owm", "models/coffee.owm");
  assert.equal(w.button()!.textContent, "Claude opened te a .owm here");
  assert.equal(w.button()!.title, "Open models/te a .owm");
  w.close();
});

test("the file Claude opened is gone: a toast says so and the line stays hidden for this mount", async () => {
  const w = await chromeOf("miragon");
  const m = modelerOn(w.chrome, "models/tea.owm", "models/coffee.owm", { version: null });
  w.button()!.click();
  await tick();
  await tick();
  assert.deepEqual(m.calls, ["version models/tea.owm"], "no switch to a file that is gone");
  assert.deepEqual(m.toasts, [
    {
      tone: "warning",
      title: "tea.owm is gone",
      detail: "It was moved, renamed or deleted since Claude opened it here.",
      key: "origin",
    },
  ]);
  assert.equal(w.line().hidden, true);
  m.memory.expect("open");
  m.memory.landed({ repo: REPO, path: "models/water.owm" });
  assert.equal(w.line().hidden, true, "still hidden on the next model");
  w.close();
});

test("a switch the canvas holds back: the line stays and a toast says why", async () => {
  const w = await chromeOf("miragon");
  const toasts: ToastSpec[] = [];
  const memory = modelerMemory({
    notationOf: () => "wardley",
    moved: async (a) => ({ modeler: a.modeler, known: false }),
  });
  memory.openedWith("models/tea.owm");
  const doc: DocRef = { repo: REPO, path: "models/coffee.owm" };
  memory.landed(doc);
  const loads: string[] = [];
  originLine({
    memory,
    document: () => doc,
    version: async () => "v1",
    host: {
      flushNow: async () => {},
      state: () => ({ ...clean, failed: true }),
      document: () => doc,
      load: async (input) => void loads.push(String(input.path)),
    },
    discard: () => false,
    toast: (t) => void toasts.push(t),
    loadFailed: () => {},
    show: (view) => w.chrome.setOrigin(view),
  });
  w.button()!.click();
  await tick();
  await tick();
  assert.deepEqual(loads, []);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.title, "Stayed on coffee.owm");
  assert.equal(toasts[0]?.tone, "warning");
  assert.equal(toasts[0]?.key, "origin");
  assert.match(toasts[0]?.detail ?? "", /could not be saved, so this model stays open/);
  assert.equal(w.line().hidden, false);
  w.close();
});

test("the line takes its 32px only while it shows: a state card or a gone file's panel hides it, and the room goes with it", async () => {
  const w = await chromeOf("miragon");
  const app = w.document.getElementById("app")!;
  const room = (): string[] => ["--under-row", "--panel-top"].map((k) => app.style.getPropertyValue(k));
  const plain = room();
  const view = { file: "tea.owm", path: "models/tea.owm", onOpen: () => {} };
  w.chrome.setOrigin(view);
  const shown = room();
  assert.deepEqual(
    shown.map((v, i) => parseFloat(v) - parseFloat(plain[i]!)),
    [32, 32],
    "the line's room",
  );
  app.dataset.gone = "";
  w.chrome.setDocument({ repo: REPO, path: "models/coffee.owm" });
  assert.deepEqual(room(), plain, "a gone file's panel starts under the corner row");
  delete app.dataset.gone;
  w.chrome.setDocument({ repo: REPO, path: "models/coffee.owm" });
  assert.deepEqual(room(), shown, "back with the line");
  w.chrome.showState({ kind: "no-input" });
  w.chrome.setDocument({ repo: REPO, path: "models/coffee.owm" });
  assert.deepEqual(room(), plain, "under a state card");
  w.close();
});

test("absent outside local mode", async () => {
  const w = await chromeOf("bpmn", { local: false });
  assert.equal(w.line().hidden, true);
  w.chrome.setOrigin({ file: "tea.bpmn", path: "models/tea.bpmn", onOpen: () => {} });
  assert.equal(w.line().hidden, true, "the Live Host's widgets have no origin line");
  assert.equal(w.button(), null);
  w.close();
});

test("the sr-only description says what the button does", async () => {
  const w = await chromeOf("dmn");
  modelerOn(w.chrome, "models/tea.dmn", "models/coffee.dmn");
  const id = w.button()!.getAttribute("aria-describedby");
  assert.ok(id, "described");
  const description = w.document.getElementById(id);
  assert.equal(description?.textContent, "Opens it in this modeler.");
  assert.ok(description?.classList.contains("sr-only"));
  assert.ok(w.line().contains(description), "it goes with the line");
  w.close();
});

test("the line is announced once, politely", async () => {
  const w = await chromeOf("miragon");
  await tick(100); // the mount's own words are spoken
  const announce = w.document.getElementById("announce")!;
  const alert = w.document.getElementById("alert")!;
  announce.textContent = "";
  const view = { file: "tea.owm", path: "models/tea.owm", onOpen: () => {} };
  w.chrome.setOrigin(view);
  w.chrome.setOrigin({ ...view });
  await tick(100);
  assert.equal(announce.textContent, "Claude opened tea.owm here");
  assert.equal(alert.textContent, "");
  announce.textContent = "";
  w.chrome.setOrigin({ ...view, onOpen: () => {} });
  await tick(100);
  assert.equal(announce.textContent, "", "the same line again says nothing");
  w.close();
});
