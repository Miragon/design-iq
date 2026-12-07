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

/** what widget_list_models answers over `models`: the query's matches (every word in the path or the name), the
 *  first `cap` by path, and how many more */
function serverList(models: typeof MODELS, cap: number, query = "") {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...models]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .filter((m) => words.every((w) => `${m.path}\n${m.name ?? ""}`.toLowerCase().includes(w)));
  return {
    repo: "models@1a2b3c4d",
    root: "/w",
    models: matches.slice(0, cap),
    more: Math.max(0, matches.length - cap),
  };
}

async function panelOf(
  o: {
    models?: typeof MODELS;
    /** answer as the server does, at most this many rows */
    cap?: number;
    /** each list answer waits for this (a slow server) */
    slow?: (query: string | undefined) => Promise<void>;
    debounceMs?: number;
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
    list: async (query) => {
      calls.push(query === undefined ? "list" : `list ${query}`);
      await o.slow?.(query);
      return o.cap === undefined
        ? { repo: "models@1a2b3c4d", root: "/w", models: o.models ?? MODELS, more: 0 }
        : serverList(o.models ?? MODELS, o.cap, query);
    },
    ...(o.debounceMs !== undefined ? { debounceMs: o.debounceMs } : {}),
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

// ── a folder with more models than one answer holds ─────────────────────────

/** 600 maps, maps/m-000.owm … maps/m-599.owm, "Map 000" …, and maps/one.owm, the open one */
const MANY = [
  ...Array.from({ length: 600 }, (_, i) => {
    const n = String(i).padStart(3, "0");
    return { path: `maps/m-${n}.owm`, notation: "wardley", name: `Map ${n}` as string | null };
  }),
  { path: "maps/one.owm", notation: "wardley", name: null },
];

test("Open… over more models than an answer holds: the hint, the server asked with the filter, a model beyond the cap opened by typing", async () => {
  const p = await panelOf({ models: MANY, cap: 500, debounceMs: 20 });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  const note = p.$(".models-note")!;
  assert.equal(p.options().length, 500, "the first answer's rows");
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, "Showing 500 of 601. Type to filter.");
  assert.equal(note.getAttribute("role"), "status", "a status, read out politely");

  p.type(filter, "map 555");
  // at once: the rows the first answer holds that match, none here; the server's answer follows
  assert.deepEqual(p.options(), []);
  assert.equal(note.textContent, "Searching the Wardley Maps in this folder…");
  assert.deepEqual(p.calls, ["list"], "not yet: the filter waits for the typing to pause");
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list map 555"]);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 555maps/m-555.owm"],
  );
  assert.equal(note.hidden, true, "every match shown: nothing to say");
  assert.equal(p.document.activeElement, filter, "the focus stays in the filter");
  assert.equal(p.options()[0]!.selected, true, "the first match is chosen");
  assert.equal(p.key(filter, "Enter"), true);
  await tick();
  assert.deepEqual(p.calls, ["list", "list map 555", "open models@1a2b3c4d maps/m-555.owm /w"]);
  assert.equal(p.aside.hidden, true, "opened: the picker closes");
  p.close();
});

test("Open… over more models: a query many match keeps the hint; the keys work on the server's rows; a cleared filter needs no call", async () => {
  const p = await panelOf({ models: MANY, cap: 500, debounceMs: 20 });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  const note = p.$(".models-note")!;
  // every map's path holds "m-", maps/one.owm's does not
  p.type(filter, "m-");
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list m-"]);
  assert.equal(p.options().length, 500);
  assert.equal(note.textContent, "Showing 500 of 600. Type to filter.", "the query's own total");
  p.key(filter, "ArrowDown");
  assert.equal(p.options()[1]!.selected, true, "↓ from the first match");
  p.key(filter, "PageDown");
  assert.equal(p.options()[499]!.selected, true, "the end");
  assert.equal(filter.getAttribute("aria-activedescendant"), p.options()[499]!.id);
  // the typing pauses only once: one call, with the last text
  p.type(filter, "map 59");
  p.type(filter, "map 598");
  p.type(filter, "map 5989");
  p.type(filter, "map 598");
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list m-", "list map 598"]);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 598maps/m-598.owm"],
  );
  p.type(filter, "");
  await tick(60);
  assert.deepEqual(p.calls.length, 3, "a cleared filter shows the first answer again, without a call");
  assert.equal(p.options().length, 500);
  assert.equal(note.textContent, "Showing 500 of 601. Type to filter.");
  assert.equal(filter.getAttribute("aria-activedescendant"), null, "nothing chosen without a filter");
  p.key(filter, "Escape");
  assert.equal(p.aside.hidden, true);
  assert.equal(p.document.activeElement, p.trigger, "Escape: the focus back on the menu button");
  p.close();
});

test("Open… over more models: a slow answer to an older filter never replaces a newer one; a match nobody has says so", async () => {
  const waits = new Map<string, () => void>();
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: (query) => (query === "map 1" ? new Promise<void>((done) => waits.set("map 1", done)) : Promise.resolve()),
  });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  p.type(filter, "map 1");
  await tick(30);
  p.type(filter, "map 123");
  await tick(30);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 123maps/m-123.owm"],
  );
  waits.get("map 1")!();
  await tick(10);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 123maps/m-123.owm"],
    "the older answer came last and changed nothing",
  );
  p.type(filter, "tea");
  await tick(30);
  assert.deepEqual(p.options(), []);
  assert.equal(p.$(".models-note")!.textContent, "No Wardley Maps match “tea”.");
  p.close();
});

test("Open… over more models: an answer to a text the field no longer holds is dropped, also when the field went back", async () => {
  const waits: Array<() => void> = [];
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: (query) => (query === undefined ? Promise.resolve() : new Promise<void>((done) => waits.push(done))),
  });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  // cleared while its request is out: the first answer stays, the late one changes nothing
  p.type(filter, "map 5");
  await tick(30);
  p.type(filter, "");
  waits.shift()!();
  await tick(10);
  assert.equal(p.options().length, 500, "the first answer's rows");
  assert.equal(p.$(".models-note")!.textContent, "Showing 500 of 601. Type to filter.");
  // answered for "map 59", out for "map 591", back to "map 59": the late answer for "map 591" is dropped
  p.type(filter, "map 59");
  await tick(30);
  waits.shift()!();
  await tick(10);
  assert.equal(p.options().length, 16, "Map 059, 159 … 559 and Map 590 … 599");
  p.type(filter, "map 591");
  await tick(30);
  p.type(filter, "map 59");
  waits.shift()!();
  await tick(10);
  assert.equal(p.options().length, 16, "still every match of the field's text");
  assert.equal(p.calls.length, 4, "no request for a text the newest answer already answers");
  p.close();
});

test("Open… with every model in one answer filters as it did: no second call", async () => {
  const p = await panelOf({ models: MANY.slice(0, 120), cap: 500, debounceMs: 10 });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  assert.equal(p.$(".models-note")!.hidden, true, "no hint");
  p.type(filter, "map 042");
  await tick(30);
  assert.deepEqual(p.calls, ["list"]);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 042maps/m-042.owm"],
  );
  p.close();
});

test("Open… over more models: a query the server cannot answer says so and keeps the rows", async () => {
  let fail = false;
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: async (query) => {
      if (fail && query !== undefined) throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  fail = true;
  p.type(p.$<HTMLInputElement>("#models-filter")!, "map 00");
  await tick(30);
  const error = p.$(".models-error")!;
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, "Could not list the Wardley Maps: The host bridge is gone.");
  // Map 000 … Map 009, and m-100, m-200, m-300 and m-400 by their paths
  assert.equal(p.options().length, 14, "the first answer's matches stay");
  fail = false;
  p.type(p.$<HTMLInputElement>("#models-filter")!, "map 001");
  await tick(30);
  assert.equal(error.hidden, true, "the next answer clears it");
  assert.equal(p.options().length, 1);
  p.close();
});

test("Open… over more models: a text whose query failed is asked again when typed again, never on its own", async () => {
  let fail = true;
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: async (query) => {
      if (fail && query !== undefined) throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  const note = p.$(".models-note")!;
  const error = p.$(".models-error")!;
  p.type(filter, "map 555");
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list map 555"], "asked once: a failure is not retried on its own");
  assert.equal(error.hidden, false);
  assert.equal(note.textContent, "Showing 0 of 601. Type to filter.", "no search said to be under way");
  // a character added and taken back before the pause is over: the same text, typed again
  fail = false;
  p.type(filter, "map 5555");
  p.type(filter, "map 555");
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list map 555", "list map 555"]);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 555maps/m-555.owm"],
  );
  assert.equal(error.hidden, true, "the answer clears the failure");
  // the very text typed over itself asks again too
  fail = true;
  p.type(filter, "map 556");
  await tick(60);
  fail = false;
  p.type(filter, "map 556");
  await tick(60);
  assert.deepEqual(p.calls.slice(3), ["list map 556", "list map 556"]);
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 556maps/m-556.owm"],
  );
  p.close();
});

test("Open… over more models: a text typed while the first answer loads is asked for once it arrives", async () => {
  let release: (() => void) | undefined;
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: (query) => (query === undefined ? new Promise<void>((done) => (release = done)) : Promise.resolve()),
  });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  // the user types before the folder's first answer is there
  p.type(filter, "map 555");
  await tick(30);
  assert.deepEqual(p.calls, ["list"], "nothing to ask yet: whether the folder has more is not known");
  release!();
  await tick(60);
  assert.deepEqual(p.calls, ["list", "list map 555"], "the typed text reaches the server");
  assert.deepEqual(
    p.options().map((o) => o.text),
    ["Map 555maps/m-555.owm"],
  );
  assert.equal(p.options()[0]!.selected, true, "the first match is chosen, as when typed later");
  // every model in one answer: the typed text filters it, and the first match is chosen
  const all = await panelOf({
    models: MANY.slice(0, 120),
    cap: 500,
    slow: (query) => (query === undefined ? new Promise<void>((done) => (release = done)) : Promise.resolve()),
  });
  all.panel.showOpen();
  await tick();
  all.type(all.$<HTMLInputElement>("#models-filter")!, "map 042");
  release!();
  await tick(30);
  assert.deepEqual(all.calls, ["list"]);
  assert.deepEqual(
    all.options().map((o) => [o.text, o.selected]),
    [["Map 042maps/m-042.owm", true]],
  );
  all.close();
  p.close();
});

test("Open… then New …: the picker's requests still out are dropped, a failure never shows in the name form", async () => {
  const waits: Array<() => void> = [];
  let first = true;
  const p = await panelOf({
    models: MANY,
    cap: 500,
    debounceMs: 10,
    slow: async (query) => {
      if (query === undefined && first) {
        first = false;
        return;
      }
      await new Promise<void>((done) => waits.push(done));
      throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  const filter = p.$<HTMLInputElement>("#models-filter")!;
  const error = p.$(".models-error")!;
  // a query out when the user picks New …
  p.type(filter, "map 555");
  await tick(30);
  assert.deepEqual(p.calls, ["list", "list map 555"]);
  p.panel.showNew();
  waits.shift()!();
  await tick(10);
  assert.equal(p.$("#models-h")!.textContent, "New Wardley Map");
  assert.equal(error.hidden, true, "the late query's failure is not the name form's");
  // the folder's list still out when the user picks New …
  p.panel.showOpen();
  await tick();
  assert.deepEqual(p.calls, ["list", "list map 555", "list"]);
  p.panel.showNew();
  waits.shift()!();
  await tick(10);
  assert.equal(error.hidden, true, "the late first list's failure is not the name form's either");
  // a pause not yet over when the user picks New …: no request follows
  first = true;
  p.panel.showOpen();
  await tick();
  p.type(filter, "map 556");
  p.panel.showNew();
  await tick(40);
  assert.deepEqual(
    p.calls,
    ["list", "list map 555", "list", "list"],
    "the pause asks nothing once the name form shows",
  );
  assert.equal(error.hidden, true);
  p.close();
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
