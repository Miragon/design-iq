/**
 * designIQ local's "Open…" and "New <noun>…" in the widget, under jsdom on
 * the real skeletons (docs/local-designiq-design.md "Widget changes" 9): the
 * two entries in the document menu of a local widget and in no Live Host
 * widget's, and what choosing them reaches.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { ChromeActions, WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { ModelsPanel } from "../src/mcp-app/models-panel.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";
import { type ENTRIES, idleActions, page } from "./widget-page.ts";

after(closeDom);

const NOTATION = { miragon: "wardley", bpmn: "bpmn", dmn: "dmn" } as const;

async function chromeOf(kind: keyof typeof ENTRIES, actions: Partial<ChromeActions>, o: { local?: boolean } = {}) {
  const p = page(kind);
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    notation: NOTATION[kind],
    noun: kind === "bpmn" ? "model" : kind === "dmn" ? "decision" : "Wardley Map",
    readonly: false,
    local: o.local ?? true,
    actions: idleActions(actions),
  });
  chrome.setDocument({ repo: "models@1a2b3c4d", path: "processes/one.owm" });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const trigger = p.document.getElementById("menu-trigger")!;
  const labels = (): string[] =>
    [...p.document.querySelectorAll<HTMLElement>("#menu .mi")].map((b) => b.textContent ?? "");
  const item = (key: string) => p.document.querySelector<HTMLElement>(`#menu [data-key="${key}"]`);
  return { ...p, chrome, trigger, labels, item };
}

test("a local widget's menu opens with Open… and New <noun>…; choosing one reaches the composition", async () => {
  for (const [kind, noun] of [
    ["miragon", "Wardley Map"],
    ["bpmn", "process"],
    ["dmn", "decision"],
  ] as const) {
    const chosen: string[] = [];
    const w = await chromeOf(kind, {
      models: { open: () => void chosen.push("open"), create: () => void chosen.push("create") },
    });
    w.trigger.click();
    assert.deepEqual(w.labels().slice(0, 2), ["Open…", `New ${noun}…`], kind);
    assert.equal(w.item("open-model")!.getAttribute("aria-haspopup"), "dialog", "it opens the picker");
    w.item("open-model")!.click();
    w.trigger.click();
    w.item("new-model")!.click();
    assert.deepEqual(chosen, ["open", "create"], kind);
    w.close();
  }
});

test("the Live Host's widgets: no Open… and no New … in the menu", async () => {
  for (const kind of ["miragon", "bpmn", "dmn"] as const) {
    const w = await chromeOf(kind, {}, { local: false });
    w.trigger.click();
    assert.equal(w.item("open-model"), null, kind);
    assert.equal(w.item("new-model"), null, kind);
    assert.ok(!w.labels().some((l) => /^(Open…|New )/.test(l)), kind);
    w.close();
  }
});

// ── the picker and the name form (models-panel.ts) ──────────────────────────

const MODELS = [
  { path: "maps/zeta.owm", notation: "wardley", name: "Zeta" },
  { path: "maps/alpha.owm", notation: "wardley", name: "Tea shop" },
  { path: "maps/one.owm", notation: "wardley", name: null },
];
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function panelOf(
  o: {
    models?: typeof MODELS;
    open?: (to: { repo: string; path: string; root: string }) => Promise<string | undefined>;
    create?: (path: string) => Promise<string | undefined>;
  } = {},
) {
  const calls: string[] = [];
  // the menu's entries reach the panel mounted after the chrome
  const late: { panel?: ModelsPanel } = {};
  const w = await chromeOf("miragon", {
    models: { open: () => late.panel?.showOpen(), create: () => late.panel?.showNew() },
  });
  const { mountModelsPanel } = await import("../src/mcp-app/models-panel.ts");
  const panel = mountModelsPanel({
    chrome: w.chrome,
    notation: "wardley",
    noun: "Wardley Map",
    plural: "Wardley Maps",
    current: () => "maps/one.owm",
    list: async () => {
      calls.push("list");
      return { repo: "models@1a2b3c4d", root: "/w", models: o.models ?? MODELS, more: 0 };
    },
    open: async (to) => {
      calls.push(`open ${to.repo} ${to.path} ${to.root}`);
      return o.open?.(to);
    },
    create: async (path) => {
      calls.push(`create ${path}`);
      return o.create?.(path);
    },
  });
  late.panel = panel;
  const $ = <T extends HTMLElement>(sel: string) => w.document.querySelector<T>(sel);
  const aside = $("#models")!;
  const key = (target: HTMLElement, k: string): boolean => {
    const e = new w.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const type = (input: HTMLInputElement, text: string): void => {
    input.value = text;
    input.dispatchEvent(new w.window.Event("input", { bubbles: true }));
  };
  const options = () =>
    [...w.document.querySelectorAll<HTMLElement>('#models [role="option"]')].map((li) => ({
      text: li.textContent,
      disabled: li.getAttribute("aria-disabled") === "true",
      selected: li.getAttribute("aria-selected") === "true",
      id: li.id,
    }));
  return { ...w, panel, calls, $, aside, key, type, options };
}

test("Open… lists the notation's models by path, the open one marked and not selectable; the filter, the arrows and Enter choose", async () => {
  const p = await panelOf();
  p.trigger.click();
  p.item("open-model")!.click();
  await tick();
  assert.equal(p.aside.hidden, false, "the menu's Open… opens the picker");
  assert.equal(p.$("#models-h")!.textContent, "Open a Wardley Map");
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  assert.equal(p.document.activeElement, filter, "the filter takes the focus");
  assert.equal(filter.getAttribute("role"), "combobox");
  assert.equal(p.$("#models-list")!.getAttribute("aria-label"), "Wardley Maps in this folder");
  assert.deepEqual(
    p.options().map((o) => [o.text, o.disabled]),
    [
      ["Tea shopmaps/alpha.owm", false],
      ["onemaps/one.owmOpen now", true],
      ["Zetamaps/zeta.owm", false],
    ],
  );
  assert.equal(p.key(filter, "ArrowDown"), true);
  assert.equal(filter.getAttribute("aria-activedescendant"), p.options()[0]!.id);
  assert.equal(p.options()[0]!.selected, true);
  p.key(filter, "ArrowDown");
  assert.equal(filter.getAttribute("aria-activedescendant"), p.options()[2]!.id, "the open model is stepped over");
  p.key(filter, "ArrowUp");
  assert.equal(filter.getAttribute("aria-activedescendant"), p.options()[0]!.id);

  p.type(filter, "zet");
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Zetamaps/zeta.owm"],
  );
  assert.equal(p.options()[0]!.selected, true, "the first match is chosen");
  p.key(filter, "Enter");
  await tick();
  assert.deepEqual(p.calls, ["list", "open models@1a2b3c4d maps/zeta.owm /w"]);
  assert.equal(p.aside.hidden, true, "a switch that went ahead closes the picker");
  p.close();
});

test("a long path keeps its file name in view: the folder part is cut, the file name never, the full path on hover", async () => {
  const deep = "processes/order-management/fulfilment/ship-order.bpmn.owm";
  const p = await panelOf({ models: [{ path: deep, notation: "wardley", name: "Ship order" }, MODELS[2]!] });
  p.panel.showOpen();
  await tick();
  // maps/one.owm (open now) sorts first
  const row = p.$<HTMLElement>('#models [role="option"]:not([aria-disabled])')!;
  assert.equal(row.getAttribute("title"), deep, "the full path on hover");
  const path = row.querySelector<HTMLElement>(".models-path")!;
  assert.equal(path.textContent, deep, "screen readers read the whole path");
  assert.equal(path.querySelector(".models-dir")?.textContent, "processes/order-management/fulfilment/");
  assert.equal(path.querySelector(".models-file")?.textContent, "ship-order.bpmn.owm", "the part that is never cut");
  const top = p.options().find((o) => o.disabled)!;
  assert.equal(top.text, "onemaps/one.owmOpen now");
  p.close();
});

test("the picker: a click on the open model does nothing; Escape closes it and the focus goes back to the menu button", async () => {
  const p = await panelOf();
  p.panel.showOpen();
  await tick();
  p.$<HTMLElement>('#models [aria-disabled="true"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["list"]);
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  p.key(filter, "Escape");
  assert.equal(p.aside.hidden, true);
  assert.equal(p.document.activeElement, p.trigger);
  p.close();
});

test("the picker says when there is nothing to choose: an empty folder, only the open model, a filter that matches nothing", async () => {
  const only = await panelOf({ models: [MODELS[2]!] });
  only.panel.showOpen();
  await tick();
  assert.equal(only.$(".models-note")!.textContent, "No other Wardley Maps in this folder yet.");
  only.type(only.$<HTMLInputElement>("#models-filter")!, "nothing");
  assert.equal(only.$(".models-note")!.textContent, "No Wardley Maps match “nothing”.");
  assert.equal(only.key(only.$<HTMLInputElement>("#models-filter")!, "Enter"), true);
  await tick();
  assert.deepEqual(only.calls, ["list"], "Enter on nothing opens nothing");
  only.close();
  const none = await panelOf({ models: [] });
  none.panel.showOpen();
  await tick();
  assert.equal(none.$(".models-note")!.textContent, "No Wardley Maps in this folder yet.");
  assert.equal(none.options().length, 0);
  none.close();
});

test("a switch that may not go ahead keeps the picker open and says why", async () => {
  const reason = "Your last change could not be saved, so this model stays open.";
  const p = await panelOf({ open: async () => reason });
  p.panel.showOpen();
  await tick();
  p.$<HTMLElement>('#models [role="option"]')!.click();
  await tick();
  assert.equal(p.aside.hidden, false);
  const error = p.$(".models-error")!;
  assert.equal(error.hidden, false);
  assert.equal(error.getAttribute("role"), "alert");
  assert.equal(error.textContent, reason);
  p.close();
});

test("New <noun>… asks for a name in the panel: the open model's folder and extension, the server's refusal keeps the name", async () => {
  let refuse: string | undefined = "Refused: maps/Tea shop.owm already exists; pick another name.";
  const p = await panelOf({ create: async () => refuse });
  p.trigger.click();
  p.item("new-model")!.click();
  await tick();
  assert.equal(p.aside.hidden, false);
  assert.equal(p.$("#models-h")!.textContent, "New Wardley Map");
  const name = p.$<HTMLInputElement>("#models-name")!;
  assert.equal(p.document.activeElement, name, "the name field takes the focus");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/….owm");
  p.$<HTMLButtonElement>('#models-new button[type="submit"]')!.click();
  await tick();
  assert.equal(p.$(".models-error")!.textContent, "Enter a name.");
  assert.deepEqual(p.calls, [], "nothing asked of the server");
  p.type(name, "Tea shop");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/Tea shop.owm");
  p.$<HTMLButtonElement>('#models-new button[type="submit"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["create maps/Tea shop.owm"]);
  assert.equal(p.$(".models-error")!.textContent, refuse);
  assert.equal(name.value, "Tea shop", "the typed name stays");
  assert.equal(p.aside.hidden, false);
  refuse = undefined;
  p.type(name, "Tea house");
  p.$<HTMLButtonElement>('#models-new button[type="submit"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["create maps/Tea shop.owm", "create maps/Tea house.owm"]);
  assert.equal(p.aside.hidden, true, "created and opened: the panel closes");
  p.close();
});

// ── a file that is gone ─────────────────────────────────────────────────────

test("a gone file's card: what happened, Open another model and New <noun>…; back, the menu button is there", async () => {
  const chosen: string[] = [];
  const w = await chromeOf("miragon", {
    models: { open: () => void chosen.push("open"), create: () => void chosen.push("create") },
  });
  w.chrome.showState({ kind: "file-gone", unsaved: true });
  const state = w.document.getElementById("state")!;
  assert.equal(w.document.getElementById("app")!.dataset.state, "file-gone");
  assert.equal(state.querySelector("h2")!.textContent, "one is gone");
  assert.match(state.textContent ?? "", /Your last change is still on the canvas behind this card/);
  const buttons = [...state.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map((b) => [b.textContent, b.classList.contains("primary")]),
    [
      ["Open another model", true],
      ["New Wardley Map…", false],
    ],
  );
  buttons[0]!.click();
  buttons[1]!.click();
  assert.deepEqual(chosen, ["open", "create"]);
  w.chrome.showState(undefined);
  assert.equal(w.trigger.hidden, false, "the file is back: the menu button is there without a load");
  w.close();
});
