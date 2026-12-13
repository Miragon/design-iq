/**
 * designIQ local's "Open…" as a folder tree, in Chromium with the chrome's and the
 * panel's stylesheets (docs/local-designiq-design.md "Widget changes" 9): the real
 * chrome (shell.ts mountChrome, its keys and its panel shell) of one widget in a frame
 * of the side panel's size, the models panel mounted on it as core/widget.ts mounts
 * it, and a scenario per test behind the panel's calls (widget_list_folder,
 * widget_list_models). The keys are Playwright's, so focus, the WAI-ARIA tree keys and
 * the scrolling are the browser's own. Recent, when the models folder's answer has it,
 * heads the tree. A folder of the menu's path opens the tree at that folder.
 */
import "../../src/mcp-app/chrome.css";
import "../../src/mcp-app/models.css";

import type { WidgetFolderWire, WidgetListModelsWire, WidgetModelWire } from "@designiq/contracts/live-host";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import skeleton from "../../mcp-app-miragon.html?raw";
import type { ChromeActions, WidgetChrome } from "../../src/mcp-app/chrome/contracts.ts";
import type { ToastSpec } from "../../src/mcp-app/core/lifecycle.ts";
import { modelsActions } from "../../src/mcp-app/core/models-actions.ts";
import type { SwitchHost } from "../../src/mcp-app/core/switch.ts";
import { LUCIDE_ICONS, notationIcon } from "../../src/mcp-app/icons.ts";
import { type ModelsPanel, type ModelsPanelDeps, mountModelsPanel } from "../../src/mcp-app/models-panel.ts";
import { mountChrome } from "../../src/mcp-app/shell.ts";

const REPO = "models@1a2b3c4d";
const ROOT_DIR = "/Users/someone/designIQ";
const CURRENT = "processes/maps/tea.owm";
const LONG = `processes/maps/old/${"a-very-long-file-name-of-a-map-".repeat(4)}2019.owm`;

const m = (path: string, notation: string, name: string | null = null): WidgetModelWire => ({ path, notation, name });

/** the line under the tree while a model of another notation is the active row, and while one no modeler opens is */
const HAND_OFF_HINT = "Choosing it asks Claude in the chat to open it in its own designIQ modeler.";
const NO_MODELER_HINT = "No designIQ modeler opens it yet. To work on it, ask Claude in the chat.";
const folderAnswer = (
  folder: string,
  folders: Array<[string, number]>,
  models: WidgetModelWire[],
  more = { moreFolders: 0, more: 0 },
): WidgetFolderWire => ({
  repo: REPO,
  root: ROOT_DIR,
  folder,
  folders: folders.map(([path, n]) => ({ path, models: n })),
  models,
  ...more,
});

/** the models folder: two folders, a Markdown document, a process and a board */
const FOLDERS: Record<string, WidgetFolderWire> = {
  processes: folderAnswer(
    "processes",
    [
      ["processes/maps", 4],
      ["processes/sales", 2],
    ],
    [
      m("processes/notes.md", "markdown", "Release notes"),
      m("processes/order.bpmn", "bpmn", "Order"),
      m("processes/wall.board", "board"),
    ],
  ),
  "processes/maps": folderAnswer(
    "processes/maps",
    [["processes/maps/old", 2]],
    [m("processes/maps/coffee.owm", "wardley", "Coffee"), m(CURRENT, "wardley", "Tea shop")],
  ),
  "processes/maps/old": folderAnswer(
    "processes/maps/old",
    [],
    [m(LONG, "wardley"), m("processes/maps/old/tea-2019.owm", "wardley", "Tea shop 2019")],
  ),
  "processes/sales": folderAnswer(
    "processes/sales",
    [],
    [m("processes/sales/discount.dmn", "dmn", "Discount"), m("processes/sales/flow.storm", "event-storming")],
  ),
};
const EVERY = Object.values(FOLDERS).flatMap((f) => f.models);

/** what widget_list_models answers across notations: the matches by path, the first `cap`, and how many more */
function serverList(query: string, cap = 500): WidgetListModelsWire {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...EVERY]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .filter((x) => words.every((w) => `${x.path}\n${x.name ?? ""}`.toLowerCase().includes(w)));
  return { repo: REPO, root: ROOT_DIR, models: matches.slice(0, cap), more: Math.max(0, matches.length - cap) };
}

/** what one test's server and switch do */
interface Scenario {
  calls: string[];
  folder(path?: string): Promise<WidgetFolderWire>;
  list(query: string): Promise<WidgetListModelsWire>;
  open(to: { repo: string; path: string; root: string }): Promise<string | undefined>;
  handOff(to: { path: string; notation: string }): Promise<string | undefined>;
  create(path: string, notation: string): Promise<string | undefined>;
  current: string | undefined;
}

function scenario(o: Partial<Omit<Scenario, "calls">> = {}): Scenario {
  const calls: string[] = [];
  const s: Scenario = {
    calls,
    current: CURRENT,
    folder: async (path) => FOLDERS[path ?? "processes"] ?? folderAnswer(path ?? "processes", [], []),
    list: async (query) => serverList(query),
    open: async () => undefined,
    handOff: async () => undefined,
    create: async () => undefined,
    ...o,
  };
  return s;
}

/**
 * The server's answers held until the test lets them go: what the filter shows at once is read before any answer
 * lands, however long the typing takes (Playwright's keys outlast the panel's 20 ms pause on a loaded runner)
 */
function held(answer: Scenario["list"]): { list: Scenario["list"]; go(): void } {
  let go!: () => void;
  const open = new Promise<void>((resolve) => (go = resolve));
  return {
    list: async (query) => {
      await open;
      return answer(query);
    },
    go,
  };
}

let now: Scenario = scenario();
let chrome: WidgetChrome;
let panel: ModelsPanel;
let host: HTMLElement;

const idle: ChromeActions = {
  save() {},
  reload() {},
  flushNow: async () => {},
  openInDesignIQ() {},
  deepLink: () => false,
  retry() {},
  askAssistant() {},
  state: () => ({ dirty: false, live: false, saving: false, paused: false, inactive: false, editable: true }),
  displayName: () => undefined,
  modelerMenu: () => undefined,
  models: {
    open: () => panel.showOpen(),
    openAt: (folder) => panel.showOpen(folder),
    create: () => panel.showNew(),
    back() {},
    previous: () => undefined,
  },
};

beforeAll(() => {
  // the side panel's size (widget-side-panel.browser.test.ts)
  host = document.createElement("div");
  host.style.cssText = "position: relative; width: 400px; height: 760px";
  const app = new DOMParser().parseFromString(skeleton, "text/html").getElementById("app")!;
  host.append(document.adoptNode(app));
  document.body.append(host);
  const fakeApp = {
    addEventListener() {},
    getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
    getHostCapabilities: () => ({}),
    requestDisplayMode: async () => ({ mode: "inline" }),
    sendSizeChanged: async () => ({}),
    openLink: async () => ({ isError: false }),
  };
  chrome = mountChrome({
    app: fakeApp as never,
    notation: "wardley",
    noun: "Wardley Map",
    readonly: false,
    local: true,
    actions: idle,
  });
  chrome.setDocument({ repo: REPO, path: CURRENT });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const deps: ModelsPanelDeps = {
    chrome,
    notation: () => "wardley",
    noun: () => "Wardley Map",
    current: () => now.current,
    folder: (path) => {
      now.calls.push(path === undefined ? "folder" : `folder ${path}`);
      return now.folder(path);
    },
    list: (query) => {
      now.calls.push(`list ${query}`);
      return now.list(query);
    },
    debounceMs: 20,
    open: (to) => {
      now.calls.push(`open ${to.repo} ${to.path} ${to.root}`);
      return now.open(to);
    },
    handOff: (to) => {
      now.calls.push(`hand-off ${to.path}`);
      return now.handOff(to);
    },
    create: (path, notation) => {
      now.calls.push(`create ${path} ${notation}`);
      return now.create(path, notation);
    },
  };
  panel = mountModelsPanel(deps);
});

afterAll(() => host.remove());

beforeEach(() => {
  panel.close();
  now = scenario();
});

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const tree = (): HTMLElement => $("#models-tree");
const filter = (): HTMLInputElement => $("#models-filter");
const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#models-tree [role="treeitem"]')];
/** a row as the eye reads it: the indent, the folder's state, the text */
const view = (): string[] =>
  items().map((li) => {
    const indent = "  ".repeat(Number(li.getAttribute("aria-level")) - 1);
    const state = li.getAttribute("aria-expanded");
    const mark = state === "true" ? "v " : state === "false" ? "> " : "";
    return `${indent}${mark}${(li.textContent ?? "").replace(/\s+/g, " ").trim()}`;
  });
const active = (): string => {
  const id = tree().getAttribute("aria-activedescendant");
  return id ? (document.getElementById(id)?.querySelector(".tree-label")?.textContent ?? "") : "";
};
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function showOpen(): Promise<void> {
  panel.showOpen();
  await expect.poll(() => items().length).toBeGreaterThan(0);
  await tick(10);
}

test("Open… shows the models folder as a tree: folders first with counts, every notation's models with its icon, the open one's folders open", async () => {
  await showOpen();
  expect($("#models-h").textContent).toBe("Open a model");
  expect(tree().getAttribute("role")).toBe("tree");
  expect(tree().getAttribute("aria-label")).toBe("Models in this folder");
  expect(document.activeElement, "the filter takes the focus").toBe(filter());
  expect(view()).toEqual([
    "v maps4",
    "  > old2",
    "  Coffee, Wardley Map",
    "  Tea shop, Wardley MapOpen now",
    "> sales2",
    "Release notes, documentNo modeler yet",
    "Order, processOpens through Claude",
    "wall, boardNo modeler yet",
  ]);
  expect(now.calls, "the models folder, then the folders down to the open model").toEqual([
    "folder",
    "folder processes/maps",
  ]);
  expect(active(), "the open model is the active row").toBe("Tea shop");
  // the ARIA a screen reader reads: level, set size and place, open or closed, no action
  const tea = items()[3]!;
  expect([tea.getAttribute("aria-level"), tea.getAttribute("aria-setsize"), tea.getAttribute("aria-posinset")]).toEqual(
    ["2", "3", "3"],
  );
  expect(tea.getAttribute("aria-selected")).toBe("true");
  expect(tea.getAttribute("aria-disabled"), "the open model: nothing to do").toBe("true");
  expect(tea.title, "the path on hover").toBe(CURRENT);
  // each row's icon is its notation's, the SPA's; an open folder shows folder-open, a closed one folder
  const icon = (li: HTMLElement): string => li.querySelector(".tree-icon svg")?.innerHTML ?? "";
  const svg = (name: keyof typeof LUCIDE_ICONS): string => {
    const probe = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    probe.innerHTML = LUCIDE_ICONS[name];
    return probe.innerHTML;
  };
  expect(icon(items()[0]!)).toBe(svg("folder-open"));
  expect(icon(items()[1]!)).toBe(svg("folder"));
  expect(icon(items()[3]!)).toBe(svg(notationIcon("wardley")));
  expect(icon(items()[5]!)).toBe(svg(notationIcon("markdown")));
  expect(icon(items()[6]!)).toBe(svg(notationIcon("bpmn")));
  expect(icon(items()[7]!)).toBe(svg(notationIcon("board")));
  expect(tree().scrollWidth, "nothing in the tree scrolls sideways").toBeLessThanOrEqual(tree().clientWidth);
});

test("the WAI-ARIA tree keys: into the tree from the filter, ↓/↑, → and ← open, enter and close a folder (asked once), Home/End, type-ahead, Escape", async () => {
  await showOpen();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement, "↓ in the filter: into the tree").toBe(tree());
  expect(active(), "at the active row").toBe("Tea shop");
  await userEvent.keyboard("{ArrowDown}");
  expect(active()).toBe("sales");
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => view()).toContain("  Discount, decisionOpens through Claude");
  expect(active(), "→ opens the folder and stays on it").toBe("sales");
  await userEvent.keyboard("{ArrowRight}");
  expect(active(), "→ on an open folder: its first row").toBe("Discount");
  await userEvent.keyboard("{ArrowLeft}");
  expect(active(), "← on a model: its folder").toBe("sales");
  await userEvent.keyboard("{ArrowLeft}");
  expect(view()).toContain("> sales2");
  await userEvent.keyboard("{ArrowRight}");
  expect(view(), "opened again from what it holds").toContain("  Discount, decisionOpens through Claude");
  expect(
    now.calls.filter((c) => c === "folder processes/sales"),
    "a folder is asked for once",
  ).toHaveLength(1);
  await userEvent.keyboard("{Home}");
  expect(active()).toBe("maps");
  await userEvent.keyboard("{End}");
  expect(active(), "the last row: a board, no modeler").toBe("wall");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard(" ");
  await userEvent.keyboard("{ArrowUp}");
  expect(active(), "a row without an action keeps nothing: ↑ goes on").toBe("Order");
  expect(
    now.calls.some((c) => c.startsWith("open")),
    "Enter and Space on a board open nothing",
  ).toBe(false);
  await userEvent.keyboard("c");
  expect(active(), "type-ahead: the next row that starts with c").toBe("Coffee");
  await userEvent.keyboard("{Home}{Enter}");
  expect(view()[0], "Enter on a folder closes it").toBe("> maps4");
  await userEvent.keyboard("{Enter}");
  expect(view()[0], "and opens it").toBe("v maps4");
  await userEvent.keyboard("{Escape}");
  expect($("#models").hidden, "Escape closes the panel").toBe(true);
  expect(document.activeElement, "the focus back on the menu button").toBe($("#menu-trigger"));
});

test("a model of the widget's notation opens in place: Enter or a click switches, a switch that may not go ahead keeps the panel and says why", async () => {
  await showOpen();
  await userEvent.click(items().find((li) => li.textContent?.startsWith("Coffee"))!);
  await expect.poll(() => $("#models").hidden).toBe(true);
  expect(now.calls.at(-1)).toBe(`open ${REPO} processes/maps/coffee.owm ${ROOT_DIR}`);

  const reason = "Your last change could not be saved, so this model stays open.";
  now = scenario({ open: async () => reason });
  await showOpen();
  // from the filter: ↓ into the tree at the open model, ↑ to Coffee
  await userEvent.keyboard("{ArrowDown}{ArrowUp}{Enter}");
  await expect.poll(() => $(".models-error").textContent).toBe(reason);
  expect($("#models").hidden).toBe(false);
  expect($(".models-error").getAttribute("role")).toBe("alert");
});

test("a row deep in the tree keeps more of its name than its tag; a row with room shows its tag whole", async () => {
  const deep = "processes/a/b/c/d/e";
  const long = "Order intake for wholesale customers";
  const answers: Record<string, WidgetFolderWire> = {
    processes: folderAnswer("processes", [["processes/a", 3]], [m("processes/order.bpmn", "bpmn", "Order")]),
    "processes/a": folderAnswer("processes/a", [["processes/a/b", 2]], []),
    "processes/a/b": folderAnswer("processes/a/b", [["processes/a/b/c", 2]], []),
    "processes/a/b/c": folderAnswer("processes/a/b/c", [["processes/a/b/c/d", 2]], []),
    "processes/a/b/c/d": folderAnswer("processes/a/b/c/d", [[deep, 2]], []),
    [deep]: folderAnswer(deep, [], [m(`${deep}/intake.bpmn`, "bpmn", long), m(`${deep}/tea.owm`, "wardley", "Tea")]),
  };
  now = scenario({ current: `${deep}/tea.owm`, folder: async (path) => answers[path ?? "processes"]! });
  await showOpen();
  await expect.poll(() => items().length).toBe(8);
  const parts = (path: string) => {
    const row = items().find((li) => li.title === path)!;
    return {
      row,
      label: row.querySelector<HTMLElement>(".tree-label")!,
      tag: row.querySelector<HTMLElement>(".models-tag")!,
    };
  };
  const intake = parts(`${deep}/intake.bpmn`);
  expect(intake.row.getAttribute("aria-level")).toBe("6");
  expect(intake.label.scrollWidth, "the name does not fit whole").toBeGreaterThan(intake.label.clientWidth);
  expect(intake.label.clientWidth, "the name keeps more room than the tag").toBeGreaterThan(intake.tag.clientWidth);
  expect(intake.row.textContent, "a screen reader still hears the whole tag").toContain("Opens through Claude");
  const order = parts("processes/order.bpmn");
  expect(order.tag.scrollWidth, "a row with room: the whole tag").toBeLessThanOrEqual(order.tag.clientWidth);
  expect(order.label.scrollWidth, "and the whole name").toBeLessThanOrEqual(order.label.clientWidth);
  expect(tree().scrollWidth, "nothing in the tree scrolls sideways").toBeLessThanOrEqual(tree().clientWidth);
});

test("Markdown documents and boards stand in the tree with no modeler yet and no action, by click", async () => {
  await showOpen();
  for (const label of ["Release notes", "wall"]) {
    const row = items().find((li) => li.querySelector(".tree-label")?.textContent === label)!;
    expect(row.getAttribute("aria-disabled"), label).toBe("true");
    expect(row.querySelector(".models-tag")?.textContent, label).toBe("No modeler yet");
    // Playwright clicks no element that says it is disabled unless forced: the user's mouse does
    await userEvent.click(row, { force: true });
  }
  expect($("#models").hidden).toBe(false);
  expect(now.calls).toEqual(["folder", "folder processes/maps"]);
});

test("a click on a row keeps it in view: the line under the tree it shows takes no room from it, and the focus it moves into the tree scrolls nothing away", async () => {
  const notes = Array.from({ length: 40 }, (_, i) => {
    const n = String(i).padStart(2, "0");
    return m(`processes/note-${n}.md`, "markdown", `Note ${n}`);
  });
  const open = m("processes/a-tea.owm", "wardley", "Tea shop");
  now = scenario({ current: open.path, folder: async () => folderAnswer("processes", [], [open, ...notes]) });
  await showOpen();
  const scroller = $(".models-open .panel-scroll");
  expect(scroller.scrollHeight, "more rows than the scroller shows").toBeGreaterThan(scroller.clientHeight);
  const inView = (li: HTMLElement): boolean => {
    const at = li.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    return at.top >= box.top - 0.5 && at.bottom <= box.bottom + 0.5;
  };
  /** the last row the scroller shows whole */
  const foot = (): HTMLElement => {
    const bottom = scroller.getBoundingClientRect().bottom;
    return items()
      .filter((li) => li.getBoundingClientRect().bottom <= bottom)
      .at(-1)!;
  };
  /** what a focus reveals after the pointer's release waits a frame */
  const settled = (): Promise<void> =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  // Playwright clicks no element that says it is disabled unless forced: the user's mouse does

  // from the filter: the click moves the focus into the tree, and the line under the tree shows
  expect(shownHint()).toBeUndefined();
  let row = foot();
  await userEvent.click(row, { force: true });
  await settled();
  expect(document.activeElement).toBe(tree());
  expect(shownHint()).toBe(NO_MODELER_HINT);
  expect(inView(row), "the row clicked from the filter").toBe(true);

  // in the tree already: the open model hides the line, a row at the foot shows it again
  await userEvent.click(items()[0]!, { force: true });
  await settled();
  expect(shownHint()).toBeUndefined();
  row = foot();
  await userEvent.click(row, { force: true });
  await settled();
  expect(shownHint()).toBe(NO_MODELER_HINT);
  expect(inView(row), "the row clicked in the tree").toBe(true);

  // from the filter again, the tree scrolled: the row clicked stays where it was
  await userEvent.click(filter());
  scroller.scrollTop = 300;
  row = items()[20]!;
  expect(inView(row)).toBe(true);
  const top = row.getBoundingClientRect().top;
  await userEvent.click(row, { force: true });
  await settled();
  expect(document.activeElement).toBe(tree());
  expect(active()).toBe("Note 19");
  expect(row.getBoundingClientRect().top, "the row clicked does not move").toBeCloseTo(top, 0);
});

test("the filter: the rows at hand at once, then the server's matches of every notation under their folders; a match no row has says so", async () => {
  const tea = held(async (query) => serverList(query));
  now = scenario({ list: tea.list });
  await showOpen();
  await userEvent.click(filter());
  await userEvent.keyboard("tea");
  // at once: what the open folders hold
  expect(view()).toEqual(["v maps1", "  Tea shop, Wardley MapOpen now"]);
  await expect.poll(() => now.calls).toContain("list tea");
  tea.go();
  await expect
    .poll(() => view())
    .toEqual(["v maps2", "  v old1", "    Tea shop 2019, Wardley Map", "  Tea shop, Wardley MapOpen now"]);
  expect(active(), "the first match that opens is chosen").toBe("Tea shop 2019");
  expect(document.activeElement, "the focus stays in the filter").toBe(filter());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => now.calls.at(-1)).toBe(`open ${REPO} processes/maps/old/tea-2019.owm ${ROOT_DIR}`);

  const discount = held(async (query) => serverList(query));
  now = scenario({ list: discount.list });
  await showOpen();
  await userEvent.click(filter());
  await userEvent.keyboard("discount");
  expect(view(), "nothing at hand matches").toEqual([]);
  expect($(".models-note").textContent).toBe("Searching the models in this folder…");
  discount.go();
  await expect.poll(() => view()).toEqual(["v sales1", "  Discount, decisionOpens through Claude"]);
  expect($(".models-note").hidden, "every match shown: nothing to say").toBe(true);
  await userEvent.keyboard("zzz");
  await expect.poll(() => $(".models-note").textContent).toBe("No models match “discountzzz”.");
  const asked = now.calls.length;
  await userEvent.clear(filter());
  await expect.poll(() => view()[0]).toBe("v maps4");
  await tick(60);
  expect(now.calls.length, "a cleared filter shows the folders again, without a call").toBe(asked);
  expect(active(), "and the row that was active there").toBe("Tea shop");
});

test("the filter over more matches than an answer holds says so; a failed answer says so and keeps the rows; an older answer never replaces a newer one", async () => {
  now = scenario({ list: async (query) => serverList(query, 1) });
  await showOpen();
  await userEvent.click(filter());
  await userEvent.keyboard("tea");
  await expect.poll(() => $(".models-note").textContent).toBe("Showing 1 of 2. Type to filter.");
  expect(view()).toEqual(["v maps1", "  v old1", "    Tea shop 2019, Wardley Map"]);

  now = scenario({
    list: async () => {
      throw new Error("The host bridge is gone.");
    },
  });
  await showOpen();
  await userEvent.click(filter());
  await userEvent.keyboard("coffee");
  await expect.poll(() => $(".models-error").textContent).toBe("Could not list the models: The host bridge is gone.");
  expect($(".models-error").hidden).toBe(false);
  expect(view(), "the rows at hand stay").toEqual(["v maps1", "  Coffee, Wardley Map"]);

  const waits = new Map<string, () => void>();
  now = scenario({
    list: async (query) => {
      if (query === "te") await new Promise<void>((done) => waits.set(query, done));
      return serverList(query);
    },
  });
  await showOpen();
  await userEvent.click(filter());
  await userEvent.keyboard("te");
  await expect.poll(() => waits.has("te")).toBe(true);
  await userEvent.keyboard("a 2019");
  await expect.poll(() => view()).toEqual(["v maps1", "  v old1", "    Tea shop 2019, Wardley Map"]);
  waits.get("te")!();
  await tick(30);
  expect(view(), "the older answer came last and changed nothing").toEqual([
    "v maps1",
    "  v old1",
    "    Tea shop 2019, Wardley Map",
  ]);
});

/** a host behind the real composition (core/models-actions.ts): what it is sent by ui/message, and whether it takes it */
function fakeHost(o: { refuse?: boolean } = {}) {
  const messages: Array<{ role: string; text: string }> = [];
  const toasts: ToastSpec[] = [];
  const created: Array<{ path: unknown; notation: unknown }> = [];
  let flushes = 0;
  const app = {
    // widget_create_model, as designIQ local answers it
    async callServerTool(p: { name: string; arguments?: Record<string, unknown> }) {
      const args = p.arguments ?? {};
      created.push({ path: args.path, notation: args.notation });
      const made = { repo: REPO, path: args.path, version: "n1", notation: args.notation, root: ROOT_DIR };
      return { content: [{ type: "text", text: JSON.stringify(made) }] };
    },
    async sendMessage(p: { role: string; content: Array<{ type: string; text: string }> }) {
      for (const block of p.content) messages.push({ role: p.role, text: block.text });
      return o.refuse ? { isError: true } : {};
    },
  };
  const host: SwitchHost = {
    flushNow: async () => void flushes++,
    state: () => ({
      dirty: false,
      live: false,
      inactive: false,
      paused: false,
      saving: false,
      failed: false,
      baseVersion: "b1",
    }),
    load: async () => {},
    document: () => ({ repo: REPO, path: CURRENT }),
  };
  const actions = modelsActions({
    app: app as never,
    notation: () => "wardley",
    host,
    linkTarget: () => ({ repo: REPO, path: CURRENT }),
    lastInput: () => undefined,
    gone: () => false,
    loadFailed: () => {},
    toast: (t) => {
      toasts.push(t);
      chrome.toast(t);
    },
  });
  return { messages, toasts, created, actions, flushes: () => flushes };
}

const toastText = (): string =>
  [...document.querySelectorAll<HTMLElement>(".toast")].map((t) => t.textContent ?? "").join(" | ");

/** the text of the line under the tree that shows, undefined while none does; never two at once */
function shownHint(): string | undefined {
  const shown = [...document.querySelectorAll<HTMLElement>(".models-hint")].filter((line) => !line.hidden);
  expect(shown.length, "one line under the tree at most").toBeLessThanOrEqual(1);
  return shown[0]?.textContent ?? undefined;
}

test("Recent sits above the tree, Home reaches it, the filter hides it, its rows switch or hand off like the tree's", async () => {
  const host = fakeHost();
  const tea = "processes/zz-tea.owm";
  // forty maps before the open model, so the tree scrolls and today's rule would show the open model far below
  const many = Array.from({ length: 40 }, (_, i) => {
    const n = String(i).padStart(2, "0");
    return m(`processes/m-${n}.owm`, "wardley", `Map ${n}`);
  });
  const top = folderAnswer("processes", [["processes/maps", 4]], [...many, m(tea, "wardley", "Tea shop")]);
  // newest first, the model the modeler shows among them
  const recent = [
    m(tea, "wardley", "Tea shop"),
    m("processes/maps/coffee.owm", "wardley", "Coffee"),
    m("processes/order.bpmn", "bpmn", "Order"),
  ];
  now = scenario({
    current: tea,
    folder: async (path) => (path === undefined ? { ...top, recent } : (FOLDERS[path] ?? folderAnswer(path, [], []))),
    handOff: (to) => host.actions.handOff(to),
  });
  await showOpen();
  expect(view().slice(0, 4)).toEqual([
    "v Recent2",
    "  Coffee, in maps, Wardley Map",
    "  Order, processOpens through Claude",
    "> maps4",
  ]);
  expect(active(), "the first Recent row is active").toBe("Coffee");
  const scroller = $("#models .panel-scroll");
  expect(scroller.scrollHeight, "fixture: the tree scrolls").toBeGreaterThan(scroller.clientHeight);
  expect(scroller.scrollTop, "scrolled to the top: Recent in view").toBe(0);
  const group = items()[0]!;
  expect(group.getAttribute("aria-label")).toBe("Recent, 2 models");
  expect(group.title).toBe("Models shown recently in this folder on this computer");
  const probe = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  probe.innerHTML = LUCIDE_ICONS["rotate-ccw-clock"];
  expect(group.querySelector(".tree-icon svg")?.innerHTML, "Lucide rotate-ccw-clock (history)").toBe(probe.innerHTML);
  expect(tree().scrollWidth, "nothing in the tree scrolls sideways").toBeLessThanOrEqual(tree().clientWidth);
  // the keys: the open model is the last row, Home goes up to Recent, a Recent row of the modeler's notation switches
  await userEvent.keyboard("{ArrowDown}{End}");
  expect(active()).toBe("Tea shop");
  await userEvent.keyboard("{Home}");
  expect(active(), "Home reaches Recent").toBe("Recent");
  const inView = scroller.getBoundingClientRect();
  const row = items()[0]!.getBoundingClientRect();
  expect(row.top >= inView.top && row.bottom <= inView.bottom, "and scrolls it into view").toBe(true);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.poll(() => now.calls.at(-1)).toBe(`open ${REPO} processes/maps/coffee.owm ${ROOT_DIR}`);
  await expect.poll(() => $("#models").hidden, { message: "switched: the panel closes" }).toBe(true);
  // a Recent row of another notation goes to Claude, as the tree's row does
  await showOpen();
  expect(active()).toBe("Coffee");
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  expect(active()).toBe("Order");
  expect(shownHint()).toBe(HAND_OFF_HINT);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => $("#models").hidden).toBe(true);
  expect(host.messages).toEqual([{ role: "user", text: "Open `processes/order.bpmn` in its designIQ modeler." }]);
  // the filter hides Recent, a cleared filter brings it back
  await showOpen();
  await userEvent.keyboard("coffee");
  await expect.poll(() => view().some((row) => row.includes("Recent"))).toBe(false);
  await userEvent.clear(filter());
  await expect.poll(() => view()[0]).toBe("v Recent2");
});

test("choosing finance in the menu path shows the tree with finance active and in view at 400 px", async () => {
  // forty folders before finance, so the tree scrolls and finance lies far below its top
  const areas = Array.from({ length: 40 }, (_, i): [string, number] => [
    `processes/area-${String(i).padStart(2, "0")}`,
    1,
  ]);
  const invoice = `processes/finance/${"quarterly-invoice-run-".repeat(3)}2026.owm`;
  const finance = folderAnswer(
    "processes/finance",
    [],
    [m("processes/finance/budget.owm", "wardley", "Budget"), m(invoice, "wardley")],
  );
  now = scenario({
    current: invoice,
    folder: async (path) =>
      path === undefined
        ? folderAnswer("processes", [...areas, ["processes/finance", 2]], [m("processes/order.bpmn", "bpmn", "Order")])
        : path === "processes/finance"
          ? finance
          : folderAnswer(path, [], []),
  });
  chrome.setDocument({ repo: REPO, path: invoice });
  try {
    await userEvent.click($("#menu-trigger"));
    const menu = $("#menu");
    expect(menu.hidden).toBe(false);
    const path = $(".menu-head .path");
    const folder = $('#menu [data-key="folder:processes/finance"]');
    const file = $(".menu-head .path-file");
    expect(folder.textContent).toBe("finance");
    expect(folder.getAttribute("aria-label")).toBe("Show the folder processes/finance");
    // link-styled in the path's mono, the file name muted
    const probe = document.createElement("span");
    probe.style.color = "var(--link)";
    path.append(probe);
    const link = getComputedStyle(probe).color;
    probe.remove();
    expect(getComputedStyle(folder).color, "--link").toBe(link);
    expect(getComputedStyle(file).color, "the file name muted").toBe(getComputedStyle(path).color);
    expect(getComputedStyle(file).color).not.toBe(link);
    expect(getComputedStyle(folder).fontFamily).toBe(getComputedStyle(path).fontFamily);
    expect(getComputedStyle(folder).fontSize).toBe("11px");
    // a long name wraps inside the menu; a short folder stays on one line
    expect(path.scrollWidth, "nothing in the path scrolls sideways").toBeLessThanOrEqual(path.clientWidth);
    expect(path.getBoundingClientRect().right).toBeLessThanOrEqual(menu.getBoundingClientRect().right);
    expect(folder.getClientRects()).toHaveLength(1);
    expect(folder.getBoundingClientRect().height, "one line").toBeLessThan(20);

    // the keys: the menu opened on its first command, ↑ reaches the last folder, Enter chooses it
    expect(document.activeElement, "the first command").toBe($('#menu [data-key="open-model"]'));
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement, "↑: the last folder").toBe(folder);
    await userEvent.keyboard("{Enter}");
    expect(menu.hidden, "the menu closes").toBe(true);
    await expect.poll(() => active()).toBe("finance");
    await expect.poll(() => view()).toContain("v finance2");
    await tick(10);
    expect(now.calls, "the models folder, then finance alone").toEqual(["folder", "folder processes/finance"]);
    expect(document.activeElement, "the filter takes the focus").toBe(filter());
    const scroller = $("#models .panel-scroll");
    expect(scroller.scrollHeight, "fixture: the tree scrolls").toBeGreaterThan(scroller.clientHeight);
    const row = items().find((li) => li.title === "processes/finance")!;
    const box = scroller.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    expect(at.top >= box.top - 0.5 && at.bottom <= box.bottom + 0.5, "finance in view").toBe(true);
    expect(tree().getAttribute("aria-activedescendant")).toBe(row.id);
    expect(filter().getAttribute("aria-activedescendant")).toBe(row.id);
    // Enter in the field folds it, as on any folder
    await userEvent.keyboard("{Enter}");
    expect(view()).toContain("> finance2");
  } finally {
    chrome.setDocument({ repo: REPO, path: CURRENT });
  }
});

test("a Markdown document and a board say No modeler yet; choosing one sends nothing and the line under the tree says to ask Claude in the chat", async () => {
  const host = fakeHost();
  now = scenario({ handOff: (to) => host.actions.handOff(to) });
  await showOpen();
  const row = (label: string): HTMLElement =>
    items().find((li) => li.querySelector(".tree-label")?.textContent === label)!;
  for (const label of ["Release notes", "wall"]) {
    expect(row(label).querySelector(".models-tag")?.textContent, label).toBe("No modeler yet");
    expect(row(label).getAttribute("aria-disabled"), label).toBe("true");
    await expect
      .element(row(label), { message: "a screen reader hears the hint with the row" })
      .toHaveAccessibleDescription(NO_MODELER_HINT);
  }
  // by key: the board is the last row, Enter and Space choose nothing there
  await userEvent.keyboard("{ArrowDown}{End}");
  expect(active()).toBe("wall");
  expect(shownHint()).toBe(NO_MODELER_HINT);
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard(" ");
  // by click: Playwright clicks no element that says it is disabled unless forced, the user's mouse does
  await userEvent.click(row("Release notes"), { force: true });
  expect(active(), "the click makes the row active").toBe("Release notes");
  expect(shownHint()).toBe(NO_MODELER_HINT);
  await userEvent.keyboard("{Enter}");
  await tick(30);
  expect($("#models").hidden, "the panel stays open").toBe(false);
  expect(host.messages, "no message").toEqual([]);
  expect(host.flushes(), "no flush").toBe(0);
  expect(host.toasts).toEqual([]);
  expect(now.calls, "neither a switch nor a hand-off").toEqual(["folder", "folder processes/maps"]);
});

test("the hint follows the active row: a hand-off row, a board row, a row this modeler opens", async () => {
  now = scenario({
    current: "processes/d-tea.owm",
    folder: async () =>
      folderAnswer(
        "processes",
        [],
        [
          m("processes/a-order.bpmn", "bpmn", "Order"),
          m("processes/b-wall.board", "board", "Wall"),
          m("processes/c-coffee.owm", "wardley", "Coffee"),
          m("processes/d-tea.owm", "wardley", "Tea shop"),
        ],
      ),
  });
  await showOpen();
  expect(active()).toBe("Tea shop");
  expect(shownHint(), "the open model: no hint").toBeUndefined();
  await userEvent.keyboard("{ArrowDown}{Home}");
  const steps: Array<[string, string | undefined]> = [
    ["Order", HAND_OFF_HINT],
    ["Wall", NO_MODELER_HINT],
    ["Coffee", undefined],
  ];
  for (const [i, [label, text]] of steps.entries()) {
    if (i > 0) await userEvent.keyboard("{ArrowDown}");
    expect(active()).toBe(label);
    expect(shownHint(), label).toBe(text);
    const at = tree().getAttribute("aria-activedescendant");
    expect(at, label).toBe(items().find((li) => li.querySelector(".tree-label")?.textContent === label)!.id);
    expect(filter().getAttribute("aria-activedescendant"), "the field points to the active row too").toBe(at);
  }
});

test("a row of another notation and one with no modeler yet are each described by what choosing them does, whichever row is active", async () => {
  await showOpen();
  const row = (label: string): HTMLElement =>
    items().find((li) => li.querySelector(".tree-label")?.textContent === label)!;
  /** what a screen reader hears after a row's name, the browser's own reading */
  async function described(when: string): Promise<void> {
    await expect.element(row("Order"), { message: when }).toHaveAccessibleDescription(HAND_OFF_HINT);
    await expect.element(row("Release notes"), { message: when }).toHaveAccessibleDescription(NO_MODELER_HINT);
    await expect.element(row("wall"), { message: when }).toHaveAccessibleDescription(NO_MODELER_HINT);
    // a model this modeler opens in place: its path on hover, nothing of Claude
    await expect.element(row("Coffee"), { message: when }).toHaveAccessibleDescription("processes/maps/coffee.owm");
  }
  expect(active()).toBe("Tea shop");
  await described("the open model is active");
  await userEvent.keyboard("{ArrowDown}{End}");
  expect(active()).toBe("wall");
  await described("the board is active");
  await userEvent.keyboard("{ArrowUp}");
  expect(active()).toBe("Order");
  await described("the process is active");
});

test("a model of another notation: the row says what choosing it does; Enter saves, asks Claude through the host with its path, closes the panel and a toast says so", async () => {
  const host = fakeHost();
  now = scenario({ handOff: (to) => host.actions.handOff(to) });
  await showOpen();
  expect(shownHint(), "the open model is active: no hint").toBeUndefined();
  await userEvent.keyboard("{ArrowDown}{End}{ArrowUp}");
  expect(active()).toBe("Order");
  expect(shownHint()).toBe(HAND_OFF_HINT);
  const order = items().find((li) => li.title === "processes/order.bpmn")!;
  await expect
    .element(order, { message: "a screen reader hears it with the row" })
    .toHaveAccessibleDescription(HAND_OFF_HINT);
  expect(order.getAttribute("aria-disabled")).toBeNull();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => $("#models").hidden).toBe(true);
  expect(host.flushes(), "the canvas saved first").toBe(1);
  expect(host.messages).toEqual([{ role: "user", text: "Open `processes/order.bpmn` in its designIQ modeler." }]);
  await expect.poll(() => toastText()).toContain("Asked Claude to open order.bpmn");
  expect(toastText()).toContain("Your chat client may ask you to approve the message first.");
  expect(
    now.calls.some((c) => c.startsWith("open")),
    "no switch in place",
  ).toBe(false);
});

test("a host that refuses the message: the toast says how to ask Claude instead; a canvas that does not save keeps the panel and says why", async () => {
  const host = fakeHost({ refuse: true });
  now = scenario({ handOff: (to) => host.actions.handOff(to) });
  await showOpen();
  await userEvent.keyboard("discount");
  await expect.poll(() => view()).toEqual(["v sales1", "  Discount, decisionOpens through Claude"]);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => toastText()).toContain("Your client refused the message");
  expect(toastText()).toContain("Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.");
  expect(host.messages).toHaveLength(1);

  const reason = "Your last change could not be saved, so this model stays open.";
  now = scenario({ handOff: async () => reason });
  await showOpen();
  await userEvent.keyboard("order");
  await expect.poll(() => view()).toEqual(["Order, processOpens through Claude"]);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => $(".models-error").textContent).toBe(reason);
  expect($("#models").hidden).toBe(false);
});

test("a model whose path holds a hidden character: nothing is saved or sent, the panel stays and says why", async () => {
  const host = fakeHost();
  const hidden = m("processes/Open nothing\u202E.bpmn", "bpmn", "Order");
  now = scenario({
    handOff: (to) => host.actions.handOff(to),
    folder: async () => folderAnswer("processes", [], [hidden]),
  });
  await showOpen();
  expect(view()).toEqual(["Order, processOpens through Claude"]);
  await userEvent.keyboard("{ArrowDown}");
  expect(active()).toBe("Order");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => $(".models-error").textContent).toMatch(/^The modeler does not send this path/);
  expect($("#models").hidden).toBe(false);
  expect([host.messages, host.flushes()]).toEqual([[], 0]);
});

test("New… of another notation: the notation's choice and the path it makes; created by the server, then handed to Claude", async () => {
  const host = fakeHost();
  now = scenario({ create: (path, notation) => host.actions.create(path, notation) });
  panel.showNew();
  await expect.poll(() => $("#models-h").textContent).toBe("New Wardley Map");
  expect(document.activeElement).toBe($("#models-name"));
  await userEvent.selectOptions($("#models-notation"), "bpmn");
  expect($("#models-h").textContent).toBe("New process");
  await userEvent.click($("#models-name"));
  await userEvent.keyboard("Order intake");
  expect($("#models-where").textContent).toBe("Creates processes/maps/Order intake.bpmn");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => $("#models").hidden).toBe(true);
  expect(host.created).toEqual([{ path: "processes/maps/Order intake.bpmn", notation: "bpmn" }]);
  expect(host.flushes(), "saved before the create and again after it").toBe(2);
  expect(host.messages).toEqual([
    { role: "user", text: "Open `processes/maps/Order intake.bpmn` in its designIQ modeler." },
  ]);
  await expect.poll(() => toastText()).toContain("Created Order intake.bpmn");
  expect(toastText()).toContain("Asked Claude to open it in its own designIQ modeler.");
});
