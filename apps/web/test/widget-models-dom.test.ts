/**
 * designIQ local's "Open…" and "New <noun>…" in the widget, under jsdom on
 * the real skeletons (docs/local-designiq-design.md "Widget changes" 9): the
 * two entries in the document menu of a local widget and in no Live Host
 * widget's, what choosing them reaches, and Open…'s Recent above the tree.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { ChromeActions, WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { StateCard } from "../src/mcp-app/core/lifecycle.ts";
import type { ModelsPanel } from "../src/mcp-app/models-panel.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";
import { type ENTRIES, idleActions, page } from "./widget-page.ts";

after(closeDom);

const NOTATION = { miragon: "wardley", bpmn: "bpmn", dmn: "dmn" } as const;

async function chromeOf(
  kind: keyof typeof ENTRIES,
  actions: Partial<ChromeActions>,
  o: { local?: boolean; landed?: boolean } = {},
) {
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
  // a model landed (the default): later cards float over its canvas
  if (o.landed !== false) chrome.setSync({ kind: "saved", mode: "autosave-local" });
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
      models: {
        open: () => void chosen.push("open"),
        openAt: (folder) => void chosen.push(`open at ${folder}`),
        create: () => void chosen.push("create"),
        back: () => void chosen.push("back"),
        previous: () => undefined,
      },
    });
    w.trigger.click();
    assert.deepEqual(w.labels().slice(0, 2), ["Open…", `New ${noun}…`], kind);
    assert.equal(w.item("open-model")!.getAttribute("aria-haspopup"), "dialog", "it opens the tree");
    w.item("open-model")!.click();
    w.trigger.click();
    w.item("new-model")!.click();
    assert.deepEqual(chosen, ["open", "create"], kind);
    w.close();
  }
});

test("the Live Host's widgets: no Open… and no New … in the menu, and the path is text", async () => {
  for (const kind of ["miragon", "bpmn", "dmn"] as const) {
    const w = await chromeOf(kind, {}, { local: false });
    w.trigger.click();
    assert.equal(w.item("open-model"), null, kind);
    assert.equal(w.item("new-model"), null, kind);
    assert.ok(!w.labels().some((l) => /^(Open…|New )/.test(l)), kind);
    // the header's path stays one line of text: no folder to choose
    const path = w.document.querySelector<HTMLElement>("#menu .menu-head .path")!;
    assert.deepEqual(
      [path.localName, path.textContent, path.childElementCount],
      ["span", "processes/one.owm", 0],
      kind,
    );
    assert.equal(w.document.querySelector('#menu [data-key^="folder:"]'), null, kind);
    w.close();
  }
});

// ── the tree and the name form (models-panel.ts) ────────────────────────────

type Model = { path: string; notation: string; name: string | null };
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** a folder widget_list_folder's gate refuses (listFolder): a control character or a backslash in it */
// eslint-disable-next-line no-control-regex -- control characters are what the gate refuses
const refusedFolder = (path: string): boolean => /[\u0000-\u001f\u007f\u2028\u2029\\]/.test(path);

/** what widget_list_folder answers over `models` in the models folder `maps`: its direct folders with counts, then
 *  its direct models, at most `cap` rows, and how many of each it left out; a folder its gate refuses is no entry
 *  and counts in moreFolders */
function serverFolder(models: readonly Model[], cap: number, folder = "maps") {
  const inside = models.filter((m) => m.path.startsWith(`${folder}/`)).sort(byPath);
  const counts = new Map<string, number>();
  const refused = new Set<string>();
  const direct: Model[] = [];
  for (const m of inside) {
    const rest = m.path.slice(folder.length + 1);
    const cut = rest.indexOf("/");
    if (cut < 0) direct.push(m);
    else {
      const sub = `${folder}/${rest.slice(0, cut)}`;
      if (refusedFolder(sub)) refused.add(sub);
      else counts.set(sub, (counts.get(sub) ?? 0) + 1);
    }
  }
  const all = [...counts].map(([path, n]) => ({ path, models: n })).sort(byPath);
  const folders = all.slice(0, cap);
  const shown = direct.slice(0, Math.max(0, cap - folders.length));
  return {
    repo: "models@1a2b3c4d",
    root: "/w",
    folder,
    folders,
    models: shown,
    moreFolders: all.length - folders.length + refused.size,
    more: direct.length - shown.length,
  };
}

/** what widget_list_models answers over `models` across notations: the query's matches (every word in the path or
 *  the name), the first `cap` by path, and how many more */
function serverList(models: readonly Model[], cap: number, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...models]
    .sort(byPath)
    .filter((m) => words.every((w) => `${m.path}\n${m.name ?? ""}`.toLowerCase().includes(w)));
  return {
    repo: "models@1a2b3c4d",
    root: "/w",
    models: matches.slice(0, cap),
    more: Math.max(0, matches.length - cap),
  };
}

/** 600 maps, maps/m-000.owm … maps/m-599.owm, "Map 000" …, and maps/one.owm, the open one */
const MANY: Model[] = [
  ...Array.from({ length: 600 }, (_, i) => {
    const n = String(i).padStart(3, "0");
    return { path: `maps/m-${n}.owm`, notation: "wardley", name: `Map ${n}` as string | null };
  }),
  { path: "maps/one.owm", notation: "wardley", name: null },
];

async function panelOf(
  o: {
    models?: readonly Model[];
    /** answer as the server does, at most this many rows */
    cap?: number;
    /** each answer waits for this (a slow server): a folder's as `folder <path>`, the filter's as `list <query>` */
    slow?: (call: string) => Promise<void>;
    debounceMs?: number;
    open?: (to: { repo: string; path: string; root: string }) => Promise<string | undefined>;
    create?: (path: string) => Promise<string | undefined>;
    /** the models folder's Recent, as designIQ local answers it from the modelers' records */
    recent?: readonly Model[];
    /** the notation and the model on screen (designIQ local's one widget swaps them); default a Wardley Map */
    shown?: { notation: string; path: string };
  } = {},
) {
  const calls: string[] = [];
  const models = o.models ?? MANY;
  const cap = o.cap ?? 500;
  // the menu's entries reach the panel mounted after the chrome
  const late: { panel?: ModelsPanel } = {};
  const w = await chromeOf("miragon", {
    models: {
      open: () => late.panel?.showOpen(),
      openAt: (folder) => late.panel?.showOpen(folder),
      create: () => late.panel?.showNew(),
      back() {},
      previous: () => undefined,
    },
  });
  const { mountModelsPanel } = await import("../src/mcp-app/models-panel.ts");
  const panel = mountModelsPanel({
    chrome: w.chrome,
    notation: () => o.shown?.notation ?? "wardley",
    noun: () => (o.shown?.notation === "bpmn" ? "process" : "Wardley Map"),
    current: () => o.shown?.path ?? "maps/one.owm",
    folder: async (path) => {
      const call = path === undefined ? "folder" : `folder ${path}`;
      calls.push(call);
      await o.slow?.(call);
      const answer = serverFolder(models, cap, path ?? "maps");
      return path === undefined && o.recent !== undefined ? { ...answer, recent: [...o.recent] } : answer;
    },
    list: async (query) => {
      calls.push(`list ${query}`);
      await o.slow?.(`list ${query}`);
      return serverList(models, cap, query);
    },
    ...(o.debounceMs !== undefined ? { debounceMs: o.debounceMs } : {}),
    open: async (to) => {
      calls.push(`open ${to.repo} ${to.path} ${to.root}`);
      return o.open?.(to);
    },
    create: async (path, notation) => {
      calls.push(`create ${path} ${notation}`);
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
  const tree = () => $<HTMLElement>("#models-tree")!;
  const filter = () => $<HTMLInputElement>("#models-filter")!;
  const items = () =>
    [...w.document.querySelectorAll<HTMLElement>('#models-tree [role="treeitem"]')].map((li) => ({
      text: (li.textContent ?? "").replace(/\s+/g, " ").trim(),
      disabled: li.getAttribute("aria-disabled") === "true",
      selected: li.getAttribute("aria-selected") === "true",
      id: li.id,
    }));
  /** the rows that are models, as their labels */
  const labels = () =>
    [...w.document.querySelectorAll<HTMLElement>('#models-tree [role="treeitem"] .tree-label')].map(
      (s) => s.textContent ?? "",
    );
  /** what a screen reader hears as an element's description: the text of the elements its aria-describedby names */
  const described = (el: HTMLElement): string =>
    (el.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => w.document.getElementById(id)?.textContent ?? "")
      .join(" ");
  return { ...w, panel, calls, $, aside, key, type, tree, filter, items, labels, described };
}

/** a few models of every notation in two folders: what the tree is for */
const MIXED: Model[] = [
  { path: "maps/one.owm", notation: "wardley", name: null },
  { path: "maps/tea.owm", notation: "wardley", name: "Tea shop" },
  { path: "maps/flows/order.bpmn", notation: "bpmn", name: "Order" },
  { path: "maps/flows/notes.md", notation: "markdown", name: "Notes" },
  { path: "maps/teams/shop.ttm.json", notation: "team-topology", name: "Shop" },
];

test("Open… shows the models folder as a tree of every notation; a folder is asked for when it first opens; nothing reaches the model", async () => {
  const p = await panelOf({ models: MIXED });
  p.trigger.click();
  p.item("open-model")!.click();
  await tick();
  assert.equal(p.aside.hidden, false, "the menu's Open… opens the tree");
  assert.equal(p.$("#models-h")!.textContent, "Open a model");
  assert.equal(p.document.activeElement, p.filter(), "the filter takes the focus");
  assert.equal(p.filter().getAttribute("aria-controls"), "models-tree");
  assert.deepEqual(
    p.items().map((i) => i.text),
    ["flows2", "teams1", "one, Wardley MapOpen now", "Tea shop, Wardley Map"],
  );
  assert.deepEqual(p.calls, ["folder"], "the models folder; the open model's folder is it");
  assert.equal(p.items()[2]!.selected, true, "the open model is the active row");
  assert.equal(p.tree().getAttribute("aria-activedescendant"), p.items()[2]!.id);
  assert.equal(p.$(".models-note")!.hidden, true);
  // ↓ into the tree, ↑↑ to flows, → opens it
  assert.equal(p.key(p.filter(), "ArrowDown"), true);
  assert.equal(p.document.activeElement, p.tree());
  p.key(p.tree(), "ArrowUp");
  p.key(p.tree(), "ArrowUp");
  assert.equal(p.key(p.tree(), "ArrowRight"), true);
  assert.deepEqual(p.labels().slice(0, 2), ["flows", "Loading…"], "a note while the folder is asked for");
  await tick();
  assert.deepEqual(p.labels().slice(0, 3), ["flows", "Notes", "Order"]);
  // each row says beforehand what choosing it does: a document no modeler opens yet; a process opens in place
  assert.deepEqual(
    p.items().map((i) => i.text),
    [
      "flows2",
      "Notes, documentNo modeler yet",
      "Order, process",
      "teams1",
      "one, Wardley MapOpen now",
      "Tea shop, Wardley Map",
    ],
  );
  assert.deepEqual(p.calls, ["folder", "folder maps/flows"]);
  p.close();
});

test("a model of another notation says nothing, as one of the notation on screen, and a click opens it in place", async () => {
  const p = await panelOf({ models: MIXED });
  p.panel.showOpen();
  await tick();
  // open teams: a team topology, which the one widget opens as it opens the Wardley Map on screen
  p.$<HTMLElement>('#models-tree [aria-label="teams, 1 model"]')!.click();
  await tick();
  for (const path of ["maps/teams/shop.ttm.json", "maps/tea.owm"]) {
    const row = p.$<HTMLElement>(`#models-tree [title="${path}"]`)!;
    assert.equal(row.querySelector(".models-tag"), null, `${path}: no tag`);
    assert.equal(row.hasAttribute("aria-describedby"), false, `${path}: no description`);
    assert.equal(p.described(row), "", `${path}: nothing to hear but the row`);
    assert.equal(row.hasAttribute("aria-disabled"), false, `${path}: it can be chosen`);
  }
  assert.equal(p.$("#models-hint-hand-off"), null, "no line says a model goes to Claude");
  assert.equal(p.document.body.textContent?.includes("Claude in the chat to open"), false);
  p.$<HTMLElement>('#models-tree [title="maps/teams/shop.ttm.json"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["folder", "folder maps/teams", "open models@1a2b3c4d maps/teams/shop.ttm.json /w"]);
  assert.equal(p.aside.hidden, true, "opened in place: the panel closes");
  p.close();
});

test("Open… makes the first Recent row active; Enter in the field opens it", async () => {
  const p = await panelOf({
    models: MIXED,
    // newest first; the model the modeler shows is left out
    recent: [
      { path: "maps/one.owm", notation: "wardley", name: null },
      { path: "maps/tea.owm", notation: "wardley", name: "Tea shop" },
      { path: "maps/flows/order.bpmn", notation: "bpmn", name: "Order" },
    ],
  });
  p.panel.showOpen();
  await tick();
  assert.deepEqual(
    p.items().map((i) => [i.text, i.selected]),
    [
      ["Recent2", false],
      ["Tea shop, Wardley Map", true],
      ["Order, in flows, process", false],
      ["flows2", false],
      ["teams1", false],
      ["one, Wardley MapOpen now", false],
      ["Tea shop, Wardley Map", false],
    ],
    "Recent above the tree, its first row active, the open model's row as before",
  );
  const group = p.$<HTMLElement>('#models-tree [role="treeitem"]')!;
  assert.equal(group.getAttribute("aria-expanded"), "true");
  assert.equal(group.getAttribute("aria-label"), "Recent, 2 models");
  assert.equal(group.title, "Models shown recently in this folder on this computer");
  const first = p.items()[1]!;
  assert.equal(p.filter().getAttribute("aria-activedescendant"), first.id, "the field points to it");
  assert.equal(p.tree().getAttribute("aria-activedescendant"), first.id);
  // a Recent row of another notation opens in place too: no tag, no description, as the tree's rows
  const order = p.$<HTMLElement>(`#${p.items()[2]!.id}`)!;
  assert.equal(order.querySelector(".models-tag"), null);
  assert.equal(p.described(order), "");
  assert.equal(order.querySelector(".tree-dir")?.textContent, "flows", "its folder beside its name");
  assert.deepEqual(p.calls, ["folder"], "Recent comes with the models folder's answer");
  assert.equal(p.key(p.filter(), "Enter"), true);
  await tick();
  assert.equal(p.calls.at(-1), "open models@1a2b3c4d maps/tea.owm /w");
  assert.equal(p.aside.hidden, true, "opened: the panel closes");
  p.close();

  // a Recent of the model shown alone: no group, the open model active as before
  const alone = await panelOf({ models: MIXED, recent: [{ path: "maps/one.owm", notation: "wardley", name: null }] });
  alone.panel.showOpen();
  await tick();
  assert.equal(alone.items()[0]!.text, "flows2");
  assert.equal(alone.items().find((i) => i.selected)?.text, "one, Wardley MapOpen now");
  alone.close();
});

test("a text typed while the models folder loads, then cleared: the first Recent row is active, not the open model", async () => {
  let release: (() => void) | undefined;
  const p = await panelOf({
    models: MIXED,
    debounceMs: 5,
    recent: [
      { path: "maps/tea.owm", notation: "wardley", name: "Tea shop" },
      { path: "maps/flows/order.bpmn", notation: "bpmn", name: "Order" },
    ],
    slow: (call) => (call === "folder" ? new Promise<void>((done) => (release = done)) : Promise.resolve()),
  });
  p.panel.showOpen();
  await tick();
  p.type(p.filter(), "t");
  release!();
  await tick(30);
  assert.ok(!p.items().some((i) => i.text.startsWith("Recent")), "fixture: the filter's rows, no group");
  p.type(p.filter(), "");
  await tick();
  const rows = p.items().slice(0, 2);
  assert.deepEqual(
    rows.map((i) => [i.text, i.selected]),
    [
      ["Recent2", false],
      ["Tea shop, Wardley Map", true],
    ],
    "as when the answer came before the typing",
  );
  assert.equal(p.filter().getAttribute("aria-activedescendant"), rows[1]!.id, "the field points to it");
  p.close();
});

test("the group folds with the arrow keys without a server call", async () => {
  const p = await panelOf({
    models: MIXED,
    recent: [
      { path: "maps/tea.owm", notation: "wardley", name: "Tea shop" },
      { path: "maps/teams/shop.ttm.json", notation: "team-topology", name: "Shop" },
    ],
  });
  p.panel.showOpen();
  await tick();
  const texts = () => p.items().map((i) => i.text);
  const activeText = () => p.items().find((i) => i.selected)?.text;
  assert.equal(p.key(p.filter(), "ArrowDown"), true, "into the tree");
  assert.equal(activeText(), "Tea shop, Wardley Map", "at the first Recent row");
  p.key(p.tree(), "ArrowLeft");
  assert.equal(activeText(), "Recent2", "← on a Recent row: the group");
  p.key(p.tree(), "ArrowLeft");
  assert.deepEqual(texts().slice(0, 2), ["Recent2", "flows2"], "← on the open group: folded");
  assert.equal(p.items()[0]!.id, p.tree().getAttribute("aria-activedescendant"), "the group stays active");
  assert.equal(p.$('#models-tree [role="treeitem"]')!.getAttribute("aria-expanded"), "false");
  p.key(p.tree(), "ArrowRight");
  assert.deepEqual(texts().slice(0, 3), ["Recent2", "Tea shop, Wardley Map", "Shop, in teams, Team Topology"]);
  p.key(p.tree(), "ArrowRight");
  assert.equal(activeText(), "Tea shop, Wardley Map", "→ on the open group: its first row");
  // Enter and a click fold it too
  p.key(p.tree(), "Home");
  p.key(p.tree(), "Enter");
  assert.equal(texts()[1], "flows2", "Enter folds it");
  p.$<HTMLElement>('#models-tree [role="treeitem"]')!.click();
  assert.equal(texts()[1], "Tea shop, Wardley Map", "a click unfolds it");
  await tick();
  assert.deepEqual(p.calls, ["folder"], "the group is the client's own: no server call");
  // the filter hides the group; a blank filter brings it back as it was
  p.type(p.filter(), "shop");
  assert.ok(!texts().some((t) => t.startsWith("Recent")), "no Recent while filtering");
  p.type(p.filter(), "");
  assert.equal(texts()[0], "Recent2");
  p.close();
});

/** MIXED with a folder in a folder: maps/flows/old */
const NESTED: Model[] = [...MIXED, { path: "maps/flows/old/first.bpmn", notation: "bpmn", name: "First" }];

test("showOpen(at) opens the folders down to at with it active; the models folder opens the top", async () => {
  const p = await panelOf({ models: NESTED });
  p.panel.showOpen("maps/flows/old");
  await tick();
  assert.deepEqual(
    p.items().map((i) => [i.text, i.selected]),
    [
      ["flows3", false],
      ["old1", true],
      ["First, process", false],
      ["Notes, documentNo modeler yet", false],
      ["Order, process", false],
      ["teams1", false],
      ["one, Wardley MapOpen now", false],
      ["Tea shop, Wardley Map", false],
    ],
    "the folders down to it open, it is the active row, the open model's place as before",
  );
  assert.deepEqual(p.calls, ["folder", "folder maps/flows", "folder maps/flows/old"]);
  const old = p.$<HTMLElement>('#models-tree [title="maps/flows/old"]')!;
  assert.equal(old.getAttribute("aria-expanded"), "true");
  assert.equal(p.filter().getAttribute("aria-activedescendant"), old.id, "the field points to it");
  assert.equal(p.tree().getAttribute("aria-activedescendant"), old.id);
  assert.equal(p.document.activeElement, p.filter(), "the filter takes the focus, as with Open…");
  assert.equal(p.$("#models-h")!.textContent, "Open a model");
  // Enter in the field folds it, as on any folder; ↓ into the tree starts at it
  p.key(p.filter(), "Enter");
  assert.equal(p.$('#models-tree [title="maps/flows/old"]')!.getAttribute("aria-expanded"), "false");

  // the models folder itself: the top, no folder opened, its first row active
  p.calls.length = 0;
  p.panel.showOpen("maps");
  await tick();
  assert.deepEqual(
    p.items().map((i) => [i.text, i.selected]),
    [
      ["flows3", true],
      ["teams1", false],
      ["one, Wardley MapOpen now", false],
      ["Tea shop, Wardley Map", false],
    ],
  );
  assert.deepEqual(p.calls, ["folder"], "the listing asked afresh, no folder below it");
  // a folder outside the models folder (a model Claude opened there): the top too
  p.panel.showOpen("docs");
  await tick();
  assert.deepEqual([p.items()[0]!.text, p.items()[0]!.selected], ["flows3", true]);
  assert.deepEqual(p.calls, ["folder", "folder"]);
  p.close();

  // Recent stays first: a folder below it is active, the models folder's top is Recent's first row
  const r = await panelOf({
    models: NESTED,
    recent: [{ path: "maps/tea.owm", notation: "wardley", name: "Tea shop" }],
  });
  r.panel.showOpen("maps/flows");
  await tick();
  assert.deepEqual(
    r.items().map((i) => [i.text, i.selected]),
    [
      ["Recent1", false],
      ["Tea shop, Wardley Map", false],
      ["flows3", true],
      ["old1", false],
      ["Notes, documentNo modeler yet", false],
      ["Order, process", false],
      ["teams1", false],
      ["one, Wardley MapOpen now", false],
      ["Tea shop, Wardley Map", false],
    ],
  );
  r.panel.showOpen("maps");
  await tick();
  assert.deepEqual(
    r
      .items()
      .slice(0, 3)
      .map((i) => [i.text, i.selected]),
    [
      ["Recent1", false],
      ["Tea shop, Wardley Map", true],
      ["flows3", false],
    ],
  );
  r.close();
});

test("showOpen(at) at a folder the tree does not list: the callout says so and the tree opens at its top", async () => {
  // gone since, or holding no model the tree lists: the server answers it empty, without a refusal
  // (apps/local widget-folder.test.ts), as serverFolder does
  const g = await panelOf({ models: NESTED });
  g.panel.showOpen("maps/gone");
  await tick();
  assert.deepEqual(g.calls, ["folder", "folder maps/gone"]);
  assert.equal(g.$(".models-error")!.hidden, false);
  assert.equal(g.$(".models-error")!.textContent, "The tree lists no model in maps/gone.");
  assert.deepEqual(
    g.items().map((i) => [i.text, i.selected]),
    [
      ["flows3", true],
      ["teams1", false],
      ["one, Wardley MapOpen now", false],
      ["Tea shop, Wardley Map", false],
    ],
    "the top: its first row active",
  );
  assert.equal(g.filter().getAttribute("aria-activedescendant"), g.items()[0]!.id, "Enter in the field reaches it");
  // the same answer from the server's refusal: its words, and the top
  g.close();
  const refused = await panelOf({
    models: NESTED,
    slow: (call) => (call === "folder maps/gone" ? Promise.reject(new Error("no such folder")) : Promise.resolve()),
  });
  refused.panel.showOpen("maps/gone");
  await tick();
  assert.equal(refused.$(".models-error")!.textContent, "Could not list the models in maps/gone: no such folder");
  assert.equal(refused.items()[0]!.selected, true);
  refused.close();

  // below a folder that is there, with Recent: its folder shows open, Recent's first row is active
  const r = await panelOf({
    models: NESTED,
    recent: [{ path: "maps/tea.owm", notation: "wardley", name: "Tea shop" }],
  });
  r.panel.showOpen("maps/flows/gone");
  await tick();
  assert.deepEqual(r.calls, ["folder", "folder maps/flows", "folder maps/flows/gone"]);
  assert.equal(r.$(".models-error")!.textContent, "The tree lists no model in maps/flows/gone.");
  assert.deepEqual(
    r
      .items()
      .slice(0, 4)
      .map((i) => [i.text, i.selected]),
    [
      ["Recent1", false],
      ["Tea shop, Wardley Map", true],
      ["flows3", false],
      ["old1", false],
    ],
  );
  // a folder the tree finds again clears it, as a new Open… does
  r.panel.showOpen("maps/flows");
  await tick();
  assert.equal(r.$(".models-error")!.hidden, true);
  r.close();

  // left out of its folder's answer, which holds more than it lists: the filter finds its models
  const c = await panelOf({ models: NESTED, cap: 1 });
  c.panel.showOpen("maps/teams");
  await tick();
  assert.deepEqual(c.calls, ["folder", "folder maps/teams"]);
  assert.equal(c.$(".models-error")!.textContent, "maps/teams is not among the folders shown. Type to filter.");
  assert.deepEqual(
    c.items().map((i) => [i.text, i.selected]),
    [
      ["flows3", true],
      ["Showing 1 of 4. Type to filter.", false],
    ],
  );
  c.close();
});

test("the filter is a combobox over the tree: a screen reader hears the row Enter in the field chooses, and what it does", async () => {
  const p = await panelOf({ models: MIXED, debounceMs: 5 });
  p.panel.showOpen();
  await tick();
  const filter = p.filter();
  assert.equal(filter.getAttribute("role"), "combobox");
  assert.equal(filter.getAttribute("aria-haspopup"), "tree");
  assert.equal(filter.getAttribute("aria-expanded"), "true");
  assert.equal(filter.getAttribute("aria-autocomplete"), "list");
  assert.equal(filter.getAttribute("aria-controls"), "models-tree");
  const active = () => p.items().find((i) => i.selected)?.id;
  assert.equal(filter.getAttribute("aria-activedescendant"), active(), "the open model, as the tree points to it");
  // a match of another notation: the field points to it; it opens in place, so no line under the tree shows
  p.type(filter, "order");
  await tick(20);
  const row = p.$<HTMLElement>(`#${filter.getAttribute("aria-activedescendant")!}`)!;
  assert.match(row.textContent ?? "", /^Order/);
  assert.equal(p.described(row), "");
  assert.deepEqual(
    [...p.document.querySelectorAll<HTMLElement>(".models-hint")].filter((l) => !l.hidden),
    [],
    "no line under the tree",
  );
  // the keys in the tree move the field's pointer too
  p.key(filter, "ArrowDown");
  p.key(p.tree(), "Home");
  assert.equal(filter.getAttribute("aria-activedescendant"), p.tree().getAttribute("aria-activedescendant"));
  // no match: no row to point to
  p.type(filter, "nothing like it");
  await tick(20);
  assert.equal(filter.hasAttribute("aria-activedescendant"), false);
  assert.equal(p.tree().hasAttribute("aria-activedescendant"), false);
  p.close();
});

test("the filter makes its first match in tree order active, of any notation a modeler opens; Enter opens it in place", async () => {
  const p = await panelOf({
    models: [
      ...MIXED,
      { path: "maps/flows/tea.bpmn", notation: "bpmn", name: "Tea" },
      { path: "maps/flows/tea-notes.md", notation: "markdown", name: "Tea notes" },
    ],
    debounceMs: 5,
  });
  p.panel.showOpen();
  await tick();
  p.type(p.filter(), "tea");
  await tick(20);
  // the folders' rows come first, by path in each; a document no modeler opens yet is passed over
  assert.deepEqual(
    p.items().map((i) => [i.text, i.selected]),
    [
      ["flows2", false],
      ["Tea notes, documentNo modeler yet", false],
      ["Tea, process", true],
      ["teams1", false],
      ["Shop, Team Topology", false],
      ["Tea shop, Wardley Map", false],
    ],
  );
  p.key(p.filter(), "Enter");
  await tick();
  assert.equal(p.calls.at(-1), "open models@1a2b3c4d maps/flows/tea.bpmn /w");
  p.close();
});

test("a folder that cannot be listed says so and closes; a models folder that cannot be listed says so; Open… again asks afresh", async () => {
  let fail = "folder maps/flows";
  const p = await panelOf({
    models: MIXED,
    slow: async (call) => {
      if (call === fail) throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  p.$<HTMLElement>('#models-tree [aria-expanded="false"]')!.click();
  await tick();
  const error = p.$(".models-error")!;
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, "Could not list the models in maps/flows: The host bridge is gone.");
  assert.equal(p.$('#models-tree [role="treeitem"]')!.getAttribute("aria-expanded"), "false", "closed again");
  fail = "folder";
  p.panel.showOpen();
  await tick();
  assert.equal(error.textContent, "Could not list the models: The host bridge is gone.");
  assert.deepEqual(p.items(), []);
  assert.equal(p.$(".models-note")!.hidden, true, "no Loading… under the failure");
  fail = "";
  p.panel.showOpen();
  await tick();
  assert.equal(error.hidden, true);
  assert.equal(p.items().length, 4);
  p.close();
});

test("an empty models folder says so; a click on the open model or a Markdown document does nothing; Escape closes", async () => {
  const none = await panelOf({ models: [] });
  none.panel.showOpen();
  await tick();
  assert.equal(none.$(".models-note")!.textContent, "No models in this folder yet.");
  assert.deepEqual(none.items(), []);
  none.close();

  const p = await panelOf({ models: MIXED });
  p.panel.showOpen();
  await tick();
  p.$<HTMLElement>('#models-tree [aria-expanded="false"]')!.click();
  await tick();
  for (const li of p.document.querySelectorAll<HTMLElement>('#models-tree [aria-disabled="true"]')) li.click();
  await tick();
  assert.deepEqual(p.calls, ["folder", "folder maps/flows"]);
  p.key(p.filter(), "Escape");
  assert.equal(p.aside.hidden, true);
  assert.equal(p.document.activeElement, p.trigger);
  p.close();
});

test("a folder with more models than its answer holds: the note in it, the server asked with the filter, a model beyond the cap opened by typing", async () => {
  const p = await panelOf({ debounceMs: 20 });
  p.panel.showOpen();
  await tick();
  const note = p.$(".models-note")!;
  assert.equal(p.items().length, 501, "the answer's rows and its note");
  assert.deepEqual(p.items().at(-1), {
    text: "Showing 500 of 601. Type to filter.",
    disabled: true,
    selected: false,
    id: p.items().at(-1)!.id,
  });
  assert.equal(note.hidden, true);

  p.type(p.filter(), "map 555");
  // at once: the rows at hand that match, none here; the server's answer follows
  assert.deepEqual(p.items(), []);
  assert.equal(note.textContent, "Searching the models in this folder…");
  assert.equal(note.getAttribute("role"), "status", "a status, read out politely");
  assert.deepEqual(p.calls, ["folder"], "not yet: the filter waits for the typing to pause");
  await tick(60);
  assert.deepEqual(p.calls, ["folder", "list map 555"]);
  assert.deepEqual(
    p.items().map((i) => [i.text, i.selected]),
    [["Map 555, Wardley Map", true]],
    "the first match is chosen",
  );
  assert.equal(note.hidden, true, "every match shown: nothing to say");
  assert.equal(p.document.activeElement, p.filter(), "the focus stays in the filter");
  assert.equal(p.key(p.filter(), "Enter"), true);
  await tick();
  assert.deepEqual(p.calls.at(-1), "open models@1a2b3c4d maps/m-555.owm /w");
  assert.equal(p.aside.hidden, true, "opened: the panel closes");
  p.close();
});

test("the filter over more matches than an answer holds keeps the note; the typing pauses once; a cleared filter needs no call", async () => {
  const p = await panelOf({ debounceMs: 20 });
  p.panel.showOpen();
  await tick();
  const note = p.$(".models-note")!;
  // every map's path holds "m-", maps/one.owm's does not
  p.type(p.filter(), "m-");
  await tick(60);
  assert.deepEqual(p.calls, ["folder", "list m-"]);
  assert.equal(p.items().length, 500);
  assert.equal(note.textContent, "Showing 500 of 600. Type to filter.", "the query's own total");
  p.type(p.filter(), "map 59");
  p.type(p.filter(), "map 598");
  p.type(p.filter(), "map 5989");
  p.type(p.filter(), "map 598");
  await tick(60);
  assert.deepEqual(p.calls, ["folder", "list m-", "list map 598"]);
  assert.deepEqual(p.labels(), ["Map 598"]);
  p.type(p.filter(), "");
  await tick(60);
  assert.equal(p.calls.length, 3, "a cleared filter shows the folders again, without a call");
  assert.equal(p.items().length, 501);
  assert.equal(
    p.tree().getAttribute("aria-activedescendant"),
    null,
    "the open model is past the answer: no row active",
  );
  p.close();
});

test("the filter: an answer to a text the field no longer holds is dropped, also when the field went back", async () => {
  const waits: Array<() => void> = [];
  const p = await panelOf({
    debounceMs: 10,
    slow: (call) => (call === "folder" ? Promise.resolve() : new Promise<void>((done) => waits.push(done))),
  });
  p.panel.showOpen();
  await tick();
  // cleared while its request is out: the folders stay, the late answer changes nothing
  p.type(p.filter(), "map 5");
  await tick(30);
  p.type(p.filter(), "");
  waits.shift()!();
  await tick(10);
  assert.equal(p.items().length, 501, "the folder's rows");
  // answered for "map 59", out for "map 591", back to "map 59": the late answer for "map 591" is dropped
  p.type(p.filter(), "map 59");
  await tick(30);
  waits.shift()!();
  await tick(10);
  assert.equal(p.items().length, 16, "Map 059, 159 … 559 and Map 590 … 599");
  p.type(p.filter(), "map 591");
  await tick(30);
  p.type(p.filter(), "map 59");
  waits.shift()!();
  await tick(10);
  assert.equal(p.items().length, 16, "still every match of the field's text");
  assert.equal(p.calls.length, 4, "no request for a text the newest answer already answers");
  p.close();
});

test("the filter over a tree that is all at hand asks no server; a text typed while the models folder loads counts once it arrives", async () => {
  const p = await panelOf({ models: MIXED, debounceMs: 10 });
  p.panel.showOpen();
  await tick();
  // flows and teams open: every folder is in, none holds more than its answer
  for (const li of p.document.querySelectorAll<HTMLElement>('#models-tree [aria-expanded="false"]')) li.click();
  await tick();
  p.type(p.filter(), "order");
  await tick(30);
  assert.deepEqual(p.calls, ["folder", "folder maps/flows", "folder maps/teams"]);
  assert.deepEqual(p.labels(), ["flows", "Order"]);
  p.type(p.filter(), "zzz");
  assert.equal(p.$(".models-note")!.textContent, "No models match “zzz”.");
  p.close();

  let release: (() => void) | undefined;
  const q = await panelOf({
    debounceMs: 10,
    slow: (call) => (call === "folder" ? new Promise<void>((done) => (release = done)) : Promise.resolve()),
  });
  q.panel.showOpen();
  await tick();
  assert.equal(q.$(".models-note")!.textContent, "Loading the models in this folder…");
  q.type(q.filter(), "map 555");
  await tick(30);
  assert.deepEqual(q.calls, ["folder"], "nothing to ask yet: what the folder holds is not known");
  release!();
  await tick(60);
  assert.deepEqual(q.calls, ["folder", "list map 555"], "the typed text reaches the server");
  assert.deepEqual(
    q.items().map((i) => [i.text, i.selected]),
    [["Map 555, Wardley Map", true]],
    "the first match is chosen, as when typed later",
  );
  q.close();
});

test("the filter asks the server for a model in a folder the tree cannot open: a tab or a backslash in its name", async () => {
  const models: Model[] = [
    ...MIXED,
    // the model path gate takes a tab, so a switch to it works; the folder gate refuses both
    { path: "maps/Q4\tdraft/pricing.owm", notation: "wardley", name: null },
    { path: "maps/a\\b/hidden-x.owm", notation: "wardley", name: null },
  ];
  const p = await panelOf({ models, debounceMs: 10 });
  p.panel.showOpen();
  await tick();
  // every folder the tree lists opened: what it holds is all in
  for (const li of p.document.querySelectorAll<HTMLElement>('#models-tree [aria-expanded="false"]')) li.click();
  await tick();
  p.type(p.filter(), "pricing");
  await tick(40);
  assert.equal(p.$(".models-note")!.hidden, true, p.$(".models-note")!.textContent ?? "");
  assert.deepEqual(p.calls, ["folder", "folder maps/flows", "folder maps/teams", "list pricing"]);
  assert.deepEqual(p.labels(), ["Q4\tdraft", "pricing"]);
  p.type(p.filter(), "hidden-x");
  await tick(40);
  assert.equal(p.calls.at(-1), "list hidden-x");
  assert.deepEqual(p.labels(), ["a\\b", "hidden-x"]);
  // the folders the tree cannot open are counted, so its note says how to reach their models
  p.type(p.filter(), "");
  assert.equal(p.items().at(-1)!.text, "Showing 4 of 6. Type to filter.");
  p.close();
});

test("the filter: a query the server cannot answer says so and keeps the rows; it is asked again when typed again, never on its own", async () => {
  let fail = true;
  const p = await panelOf({
    debounceMs: 10,
    slow: async (call) => {
      if (fail && call.startsWith("list")) throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  const error = p.$(".models-error")!;
  p.type(p.filter(), "map 00");
  await tick(60);
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, "Could not list the models: The host bridge is gone.");
  // Map 000 … Map 009, and m-100, m-200, m-300 and m-400 by their paths
  assert.equal(p.items().length, 14, "the rows at hand that match stay");
  assert.deepEqual(p.calls, ["folder", "list map 00"], "asked once: a failure is not retried on its own");
  p.type(p.filter(), "map 555");
  await tick(60);
  assert.equal(p.$(".models-note")!.hidden, true, "no search said to be under way, nor no match");
  // a character added and taken back before the pause is over: the same text, typed again
  fail = false;
  p.type(p.filter(), "map 5555");
  p.type(p.filter(), "map 555");
  await tick(60);
  assert.deepEqual(p.calls.slice(2), ["list map 555", "list map 555"]);
  assert.deepEqual(p.labels(), ["Map 555"]);
  assert.equal(error.hidden, true, "the answer clears the failure");
  // the very text typed over itself asks again too
  fail = true;
  p.type(p.filter(), "map 556");
  await tick(60);
  fail = false;
  p.type(p.filter(), "map 556");
  await tick(60);
  assert.deepEqual(p.calls.slice(4), ["list map 556", "list map 556"]);
  assert.deepEqual(p.labels(), ["Map 556"]);
  p.close();
});

test("Open… then New …: the tree's requests still out are dropped, a failure never shows in the name form", async () => {
  const waits: Array<() => void> = [];
  let first = true;
  const p = await panelOf({
    debounceMs: 10,
    slow: async (call) => {
      if (call === "folder" && first) {
        first = false;
        return;
      }
      await new Promise<void>((done) => waits.push(done));
      throw new Error("The host bridge is gone.");
    },
  });
  p.panel.showOpen();
  await tick();
  const error = p.$(".models-error")!;
  // a query out when the user picks New …
  p.type(p.filter(), "map 555");
  await tick(30);
  assert.deepEqual(p.calls, ["folder", "list map 555"]);
  p.panel.showNew();
  waits.shift()!();
  await tick(10);
  assert.equal(p.$("#models-h")!.textContent, "New Wardley Map");
  assert.equal(error.hidden, true, "the late query's failure is not the name form's");
  // the models folder still out when the user picks New …
  p.panel.showOpen();
  await tick();
  assert.deepEqual(p.calls, ["folder", "list map 555", "folder"]);
  p.panel.showNew();
  waits.shift()!();
  await tick(10);
  assert.equal(error.hidden, true, "the late folder's failure is not the name form's either");
  // a pause not yet over when the user picks New …: no request follows
  first = true;
  p.panel.showOpen();
  await tick();
  p.type(p.filter(), "map 556");
  p.panel.showNew();
  await tick(40);
  assert.deepEqual(
    p.calls,
    ["folder", "list map 555", "folder", "folder"],
    "the pause asks nothing once the name form shows",
  );
  assert.equal(error.hidden, true);
  p.close();
});

test("a switch that may not go ahead keeps the tree open and says why", async () => {
  const reason = "Your last change could not be saved, so this model stays open.";
  const p = await panelOf({ models: MIXED, open: async () => reason });
  p.panel.showOpen();
  await tick();
  p.$<HTMLElement>('#models-tree [title="maps/tea.owm"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["folder", "open models@1a2b3c4d maps/tea.owm /w"]);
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
  assert.deepEqual(p.calls, ["create maps/Tea shop.owm wardley"]);
  assert.equal(p.$(".models-error")!.textContent, refuse);
  assert.equal(name.value, "Tea shop", "the typed name stays");
  assert.equal(p.aside.hidden, false);
  refuse = undefined;
  p.type(name, "Tea house");
  p.$<HTMLButtonElement>('#models-new button[type="submit"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["create maps/Tea shop.owm wardley", "create maps/Tea house.owm wardley"]);
  assert.equal(p.aside.hidden, true, "created and opened: the panel closes");
  p.close();
});

test("New <noun>… makes a model of any notation a modeler opens: the choice, the heading and the path follow it", async () => {
  const p = await panelOf();
  p.panel.showNew();
  await tick();
  const select = p.$<HTMLSelectElement>("#models-notation")!;
  const name = p.$<HTMLInputElement>("#models-name")!;
  assert.equal(p.$('label[for="models-notation"]')!.textContent, "Notation");
  assert.deepEqual(
    [...select.options].map((o) => [o.value, o.textContent]),
    [
      ["bpmn", "BPMN process"],
      ["dmn", "DMN decision"],
      ["wardley", "Wardley Map"],
      ["team-topology", "Team Topology"],
      ["event-storming", "Event Storming"],
      ["context-map", "Context Map"],
      ["value-chain", "Value Chain"],
    ],
    "the seven a designIQ modeler opens; no board, no Markdown",
  );
  assert.equal(select.value, "wardley", "the widget's own by default");
  assert.equal(p.document.activeElement, name, "the name field takes the focus");
  const choose = (value: string): void => {
    select.value = value;
    select.dispatchEvent(new p.window.Event("change", { bubbles: true }));
  };
  choose("bpmn");
  assert.equal(p.$("#models-h")!.textContent, "New process");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/….bpmn");
  p.type(name, "Order");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/Order.bpmn");
  choose("team-topology");
  assert.equal(p.$("#models-h")!.textContent, "New Team Topology");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/Order.tt", "the typed name stays, the first extension");
  choose("bpmn");
  p.$<HTMLButtonElement>('#models-new button[type="submit"]')!.click();
  await tick();
  assert.deepEqual(p.calls, ["create maps/Order.bpmn bpmn"]);
  assert.equal(p.aside.hidden, true, "created and opened: the panel closes");
  // shown again: the widget's own notation
  p.panel.showNew();
  await tick();
  assert.equal(select.value, "wardley");
  assert.equal(p.$("#models-h")!.textContent, "New Wardley Map");
  assert.equal(p.$(".models-where")!.textContent, "Creates maps/….owm");
  p.close();
});

test("New <noun>… on designIQ local's one widget defaults to the notation on screen, after a switch too", async () => {
  const shown = { notation: "wardley", path: "maps/one.owm" };
  const p = await panelOf({ shown });
  p.panel.showNew();
  await tick();
  const select = p.$<HTMLSelectElement>("#models-notation")!;
  assert.equal(select.value, "wardley");
  assert.equal(p.$("#models-h")!.textContent, "New Wardley Map");
  p.panel.close();
  // Open… a .bpmn: the one widget shows bpmn-js now
  Object.assign(shown, { notation: "bpmn", path: "processes/order.bpmn" });
  p.panel.showNew();
  await tick();
  assert.equal(select.value, "bpmn", "the notation on screen");
  assert.equal(p.$("#models-h")!.textContent, "New process");
  assert.equal(p.$(".models-where")!.textContent, "Creates processes/….bpmn");
  p.close();
});

// ── a file that is gone ─────────────────────────────────────────────────────

test("a failed load over a landed canvas: its card offers Open another model, which opens the tree with the card", async () => {
  const opened: Array<StateCard | "menu"> = [];
  const retried: string[] = [];
  const models = {
    open: (from?: StateCard) => void opened.push(from ?? "menu"),
    openAt: () => undefined,
    create: () => undefined,
    back: () => undefined,
    previous: () => undefined,
  };
  const w = await chromeOf("miragon", { models, retry: () => void retried.push("retry") });
  const state = w.document.getElementById("state")!;
  const buttons = () => [...state.querySelectorAll("button")];
  for (const kind of ["read-failed", "import-failed", "renderer-failed"] as const) {
    opened.length = 0;
    w.chrome.showState({ kind, error: "boom" });
    assert.equal(w.document.getElementById("app")!.dataset.state, kind);
    assert.equal(w.trigger.hidden, true, `${kind}: the menu button waits for a load`);
    const labels = buttons().map((b) => [b.textContent, b.classList.contains("primary")]);
    assert.deepEqual(labels.at(-1), ["Open another model", false], `${kind}: the second action`);
    assert.equal(labels.length, 2, kind);
    buttons().at(-1)!.click();
    assert.equal(opened.length, 1, kind);
    const from = opened[0] as StateCard;
    assert.equal(from.kind, kind, `${kind}: the card it was opened from, for the composition to bring back`);
    assert.equal(from.error, "boom");
  }
  w.close();

  // before anything landed the card is the widget's first answer: no tree to go to from it
  const first = await chromeOf("miragon", { models }, { landed: false });
  first.chrome.showState({ kind: "read-failed", error: "boom" });
  assert.deepEqual(
    [...first.document.getElementById("state")!.querySelectorAll("button")].map((b) => b.textContent),
    ["Try again"],
  );
  first.close();
});

test("a gone file's card: what happened, Open another model and New <noun>…; back, the menu button is there", async () => {
  const chosen: string[] = [];
  const w = await chromeOf("miragon", {
    models: {
      open: () => void chosen.push("open"),
      openAt: (folder) => void chosen.push(`open at ${folder}`),
      create: () => void chosen.push("create"),
      back: () => void chosen.push("back"),
      previous: () => undefined,
    },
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
