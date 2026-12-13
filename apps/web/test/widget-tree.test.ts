/**
 * designIQ local's "Open…" tree as DOM-free rules (src/mcp-app/core/tree.ts,
 * docs/local-designiq-design.md "Widget changes" 9): what choosing a model does
 * in this widget, the rows of the browsed folders (one widget_list_folder answer
 * each, opened on demand) and of a filter (widget_list_models across notations,
 * its matches under their folders), the WAI-ARIA tree keys and type-ahead, the
 * folders down to the open model, and the group "Recent" above the folders.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { WidgetFolderWire, WidgetModelWire } from "@designiq/contracts/live-host";

import {
  ancestorsOf,
  browseRows,
  filterModels,
  type FolderState,
  hasModeler,
  listsFolder,
  modelAction,
  searchRows,
  treeKey,
  type TreeRow,
  typeAhead,
} from "../src/mcp-app/core/tree.ts";

const REPO = "models@1a2b3c4d";
const HERE = { current: "processes/maps/tea.owm" };

const answer = (
  folder: string,
  folders: Array<[string, number]>,
  models: WidgetModelWire[],
  more = { moreFolders: 0, more: 0 },
): WidgetFolderWire => ({
  repo: REPO,
  root: "/work",
  folder,
  folders: folders.map(([path, n]) => ({ path, models: n })),
  models,
  ...more,
});
const m = (path: string, notation: string, name: string | null = null): WidgetModelWire => ({ path, notation, name });

/** a row as one line: indent, kind, label, the rest (a Recent row's folder in angle brackets) */
function lines(rows: readonly TreeRow[]): string[] {
  return rows.map((r) => {
    const indent = "  ".repeat(r.level - 1);
    if (r.kind === "folder" || r.kind === "group") return `${indent}${r.expanded ? "v" : ">"} ${r.label} (${r.count})`;
    if (r.kind === "note") return `${indent}- ${r.text}`;
    const where = r.folder !== undefined ? ` <${r.folder}>` : "";
    return `${indent}${r.label}${r.file ? ` [${r.file}]` : ""}${where} {${r.notation} ${r.action}}`;
  });
}

const ROOT = answer(
  "processes",
  [
    ["processes/maps", 3],
    ["processes/sales", 1],
  ],
  [
    m("processes/notes.md", "markdown", "Release notes"),
    m("processes/order.bpmn", "bpmn", "Order"),
    m("processes/wall.board", "board"),
  ],
);
const MAPS = answer(
  "processes/maps",
  [["processes/maps/old", 1]],
  [m("processes/maps/coffee.owm", "wardley", "Coffee"), m("processes/maps/tea.owm", "wardley", "Tea shop")],
);

test("what choosing a model does here: the open one nothing, a model of any notation a designIQ modeler opens a switch in place, Markdown and boards nothing", () => {
  assert.equal(modelAction(m("processes/maps/tea.owm", "wardley"), HERE), "current");
  assert.equal(modelAction(m("processes/maps/coffee.owm", "wardley"), HERE), "switch");
  for (const notation of ["bpmn", "dmn", "team-topology", "event-storming", "context-map", "value-chain"]) {
    assert.equal(modelAction(m(`processes/x.${notation}`, notation), HERE), "switch", notation);
    assert.equal(hasModeler(notation), true, notation);
  }
  // the open model of another notation than the one first opened is the current one all the same
  assert.equal(modelAction(m("processes/order.bpmn", "bpmn"), { current: "processes/order.bpmn" }), "current");
  for (const notation of ["markdown", "board"]) {
    assert.equal(modelAction(m(`processes/x.${notation}`, notation), HERE), "none", notation);
    assert.equal(hasModeler(notation), false, notation);
  }
});

test("the browsed rows: the models folder's folders first, then its models; an open folder's own rows below it, indented", () => {
  const folders = new Map<string, FolderState>([["processes/maps", { answer: MAPS, loading: false, expanded: true }]]);
  const rows = browseRows(ROOT, folders, HERE);
  assert.deepEqual(lines(rows), [
    "v maps (3)",
    "  > old (1)",
    "  Coffee {wardley switch}",
    "  Tea shop {wardley current}",
    "> sales (1)",
    "Release notes {markdown none}",
    "Order {bpmn switch}",
    "wall {board none}",
  ]);
  // what the tree's ARIA attributes say: level, the size of the row's set and its place, the parent row
  const coffee = rows[2]!;
  assert.deepEqual([coffee.level, coffee.setsize, coffee.posinset, coffee.parent], [2, 3, 2, 0]);
  const sales = rows[4]!;
  assert.deepEqual([sales.level, sales.setsize, sales.posinset, sales.parent], [1, 5, 2, -1]);
  assert.equal(coffee.kind === "model" && `${coffee.repo} ${coffee.root}`, `${REPO} /work`, "where a switch opens it");
  // every row has a key of its own, which the active row is kept by across renders
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
});

test("the browsed rows: a folder that loads says so, one with more than its answer holds says how many, an empty one says it is", () => {
  const loading = browseRows(ROOT, new Map([["processes/sales", { loading: true, expanded: true }]]), HERE);
  assert.deepEqual(lines(loading).slice(1, 3), ["v sales (1)", "  - Loading…"]);
  const crowded = answer("processes/sales", [], [m("processes/sales/a.owm", "wardley", "A")], {
    moreFolders: 2,
    more: 40,
  });
  const more = browseRows(
    ROOT,
    new Map([["processes/sales", { answer: crowded, loading: false, expanded: true }]]),
    HERE,
  );
  assert.deepEqual(lines(more).slice(1, 4), [
    "v sales (1)",
    "  A {wardley switch}",
    "  - Showing 1 of 43. Type to filter.",
  ]);
  const gone = answer("processes/sales", [], []);
  const empty = browseRows(
    ROOT,
    new Map([["processes/sales", { answer: gone, loading: false, expanded: true }]]),
    HERE,
  );
  assert.deepEqual(lines(empty).slice(1, 3), ["v sales (1)", "  - No models here."]);
  // a collapsed folder keeps its answer for the next time it opens, and shows none of it
  const closed = browseRows(
    ROOT,
    new Map([["processes/maps", { answer: MAPS, loading: false, expanded: false }]]),
    HERE,
  );
  assert.deepEqual(lines(closed).slice(0, 2), ["> maps (3)", "> sales (1)"]);
});

test("two models of one folder with the same name show their file names; one without a name is its file stem", () => {
  const twins = answer(
    "processes",
    [],
    [
      m("processes/a.bpmn", "bpmn", "Order"),
      m("processes/b.dmn", "dmn", "order"),
      m("processes/c.owm", "wardley", "Tea"),
      m("processes/team.ttm.json", "team-topology"),
    ],
  );
  assert.deepEqual(lines(browseRows(twins, new Map(), HERE)), [
    "Order [a.bpmn] {bpmn switch}",
    "order [b.dmn] {dmn switch}",
    "Tea {wardley switch}",
    "team {team-topology switch}",
  ]);
});

test("browseRows puts Recent first with keys recent:<path>, without the current model, at most five, none while filtering", () => {
  const recent = [
    // the model the modeler shows: left out
    m("processes/maps/tea.owm", "wardley", "Tea shop"),
    m("processes/order.bpmn", "bpmn", "Order"),
    m("processes/maps/coffee.owm", "wardley", "Coffee"),
    m("processes/maps/old/tea-2019.owm", "wardley", "Tea shop 2019"),
    m("processes/sales/discount.dmn", "dmn", "Discount"),
    m("processes/sales/flow.storm", "event-storming"),
    // the sixth beside the current one: past five
    m("processes/sales/extra.owm", "wardley", "Extra"),
  ];
  const withRecent: WidgetFolderWire = { ...ROOT, recent };
  const rows = browseRows(withRecent, new Map(), HERE);
  assert.deepEqual(lines(rows), [
    "v Recent (5)",
    "  Order {bpmn switch}",
    "  Coffee <maps> {wardley switch}",
    "  Tea shop 2019 <maps/old> {wardley switch}",
    "  Discount <sales> {dmn switch}",
    "  flow <sales> {event-storming switch}",
    "> maps (3)",
    "> sales (1)",
    "Release notes {markdown none}",
    "Order {bpmn switch}",
    "wall {board none}",
  ]);
  // keys of their own, apart from the same model's row in the tree, where a switch opens them
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.key),
    ["group:recent", "recent:processes/order.bpmn", "recent:processes/maps/coffee.owm"],
  );
  assert.equal(rows[9]!.key, "model:processes/order.bpmn");
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "every key once");
  const coffee = rows[2]!;
  assert.equal(coffee.kind === "model" && `${coffee.repo} ${coffee.root}`, `${REPO} /work`, "the answer's folder");
  // the ARIA: the group is the first of the top level, its rows a set of their own below it
  const group = rows[0]!;
  assert.deepEqual([group.level, group.setsize, group.posinset, group.parent], [1, 6, 1, -1]);
  assert.deepEqual([coffee.level, coffee.setsize, coffee.posinset, coffee.parent], [2, 5, 2, 0]);
  const maps = rows[6]!;
  assert.deepEqual([maps.level, maps.setsize, maps.posinset, maps.parent], [1, 6, 2, -1]);
  // folded: the group stays, its rows go
  assert.deepEqual(lines(browseRows(withRecent, new Map(), HERE, false)).slice(0, 2), ["> Recent (5)", "> maps (3)"]);
  // the keys fold and unfold it as a folder; type-ahead finds it by its label
  assert.deepEqual(treeKey(rows, 0, "ArrowLeft"), { active: 0, collapse: "group:recent" });
  assert.deepEqual(treeKey(rows, 0, "ArrowRight"), { active: 1 }, "→ on the open group: its first row");
  assert.deepEqual(treeKey(rows, 2, "ArrowLeft"), { active: 0 }, "← on a Recent row: the group");
  const folded = browseRows(withRecent, new Map(), HERE, false);
  assert.deepEqual(treeKey(folded, 0, "ArrowRight"), { active: 0, expand: "group:recent" });
  assert.equal(typeAhead(rows, -1, "rec"), 0);
  // no Recent, or only the model shown: no group
  assert.equal(lines(browseRows(ROOT, new Map(), HERE))[0], "> maps (3)");
  assert.equal(lines(browseRows({ ...ROOT, recent: [] }, new Map(), HERE))[0], "> maps (3)");
  assert.equal(lines(browseRows({ ...ROOT, recent: recent.slice(0, 1) }, new Map(), HERE))[0], "> maps (3)");
  // a models folder `.`: a Recent row's folder is its own path's
  const flat = answer(".", [["maps", 1]], [], { moreFolders: 0, more: 0 });
  const flatRows = browseRows(
    { ...flat, recent: [m("maps/a.owm", "wardley", "A"), m("b.owm", "wardley", "B")] },
    new Map(),
    HERE,
  );
  assert.deepEqual(lines(flatRows).slice(0, 3), [
    "v Recent (2)",
    "  A <maps> {wardley switch}",
    "  B {wardley switch}",
  ]);
  // the filter's rows: never a group, whatever the answer brought
  const matches = [m("processes/order.bpmn", "bpmn", "Order")];
  const searched = searchRows(matches, "processes", new Set(), { repo: REPO, root: "/work" }, HERE);
  assert.deepEqual(lines(searched), ["Order {bpmn switch}"]);
});

test("a filter's rows: its matches under their folders, every folder open with the count of matches below it", () => {
  const matches = [
    m("processes/maps/coffee.owm", "wardley", "Coffee"),
    m("processes/maps/old/tea-2019.owm", "wardley", "Tea shop 2019"),
    m("processes/order.bpmn", "bpmn", "Order"),
    m("processes/maps/tea.owm", "wardley", "Tea shop"),
  ];
  const rows = searchRows(matches, "processes", new Set(), { repo: REPO, root: "/work" }, HERE);
  assert.deepEqual(lines(rows), [
    "v maps (3)",
    "  v old (1)",
    "    Tea shop 2019 {wardley switch}",
    "  Coffee {wardley switch}",
    "  Tea shop {wardley current}",
    "Order {bpmn switch}",
  ]);
  const closed = searchRows(matches, "processes", new Set(["processes/maps/old"]), { repo: REPO, root: "/w" }, HERE);
  assert.deepEqual(lines(closed).slice(0, 3), ["v maps (3)", "  > old (1)", "  Coffee {wardley switch}"]);
  // a models folder `.`: the repository's folders are the top level
  const flat = searchRows([m("maps/tea.owm", "wardley", "Tea")], ".", new Set(), { repo: REPO, root: "/w" }, HERE);
  assert.deepEqual(lines(flat), ["v maps (1)", "  Tea {wardley switch}"]);
});

test("the tree's keys: ↓/↑ by one and stop at the ends, Home/End jump, → opens a folder or enters it, ← closes it or goes to its parent", () => {
  const folders = new Map<string, FolderState>([["processes/maps", { answer: MAPS, loading: false, expanded: true }]]);
  const rows = browseRows(ROOT, folders, HERE);
  // 0 maps (open), 1 old (closed), 2 Coffee, 3 Tea shop, 4 sales (closed), 5 notes, 6 order, 7 wall
  assert.deepEqual(treeKey(rows, -1, "ArrowDown"), { active: 0 });
  assert.deepEqual(treeKey(rows, 0, "ArrowDown"), { active: 1 });
  assert.deepEqual(treeKey(rows, 7, "ArrowDown"), { active: 7 }, "stops at the end");
  assert.deepEqual(treeKey(rows, 0, "ArrowUp"), { active: 0 }, "stops at the start");
  assert.deepEqual(treeKey(rows, 3, "ArrowUp"), { active: 2 }, "the open model is a row like any other");
  assert.deepEqual(treeKey(rows, 7, "ArrowUp"), { active: 6 }, "a row without an action does not trap the keys");
  assert.deepEqual(treeKey(rows, 4, "Home"), { active: 0 });
  assert.deepEqual(treeKey(rows, 2, "End"), { active: 7 });
  assert.deepEqual(treeKey(rows, 1, "ArrowRight"), { active: 1, expand: "processes/maps/old" }, "→ opens");
  assert.deepEqual(treeKey(rows, 0, "ArrowRight"), { active: 1 }, "→ on an open folder: its first row");
  assert.deepEqual(treeKey(rows, 2, "ArrowRight"), { active: 2 }, "→ on a model: nothing");
  assert.deepEqual(treeKey(rows, 0, "ArrowLeft"), { active: 0, collapse: "processes/maps" }, "← closes");
  assert.deepEqual(treeKey(rows, 3, "ArrowLeft"), { active: 0 }, "← on a model: its folder");
  assert.deepEqual(treeKey(rows, 1, "ArrowLeft"), { active: 0 }, "← on a closed folder: its parent");
  assert.deepEqual(treeKey(rows, 6, "ArrowLeft"), { active: 6 }, "← at the top level: nothing");
  assert.equal(treeKey(rows, 2, "a"), undefined, "not a tree key");
  assert.deepEqual(treeKey([], -1, "ArrowDown"), { active: -1 }, "no rows");
});

test("type-ahead: the next row whose name starts with what was typed, from the row after the active one, round the end", () => {
  const folders = new Map<string, FolderState>([["processes/maps", { answer: MAPS, loading: false, expanded: true }]]);
  const rows = browseRows(ROOT, folders, HERE);
  assert.equal(typeAhead(rows, 0, "t"), 3, "Tea shop");
  assert.equal(typeAhead(rows, 3, "o"), 6, "Order: the next after the active row");
  assert.equal(typeAhead(rows, 6, "o"), 1, "round the end: old");
  assert.equal(typeAhead(rows, 6, "c"), 2, "round the end: Coffee");
  assert.equal(typeAhead(rows, 2, "co"), 2, "a longer text keeps the row that still matches");
  assert.equal(typeAhead(rows, 2, "zz"), 2, "nothing matches: the row stays");
  assert.equal(typeAhead(rows, -1, "R"), 5, "any case: Release notes");
});

test("the folders down to the open model, below the models folder: opened when the tree shows", () => {
  assert.deepEqual(ancestorsOf("processes/maps/old/tea.owm", "processes"), ["processes/maps", "processes/maps/old"]);
  assert.deepEqual(ancestorsOf("processes/tea.owm", "processes"), []);
  assert.deepEqual(ancestorsOf("maps/tea.owm", "."), ["maps"]);
  assert.deepEqual(ancestorsOf("elsewhere/tea.owm", "processes"), [], "outside the models folder: none");
  assert.deepEqual(ancestorsOf(undefined, "processes"), []);
});

test("listsFolder: each folder down to it named in the answer of the one above; not one gone, left out or below one not in", () => {
  const OLD = answer("processes/maps/old", [], [m("processes/maps/old/first.owm", "wardley")]);
  const folders = new Map<string, FolderState>([
    ["processes/maps", { answer: MAPS, loading: false, expanded: true }],
    ["processes/maps/old", { answer: OLD, loading: false, expanded: true }],
  ]);
  assert.equal(listsFolder(ROOT, folders, "processes/maps"), true);
  assert.equal(listsFolder(ROOT, folders, "processes/maps/old"), true);
  assert.equal(listsFolder(ROOT, new Map(), "processes/maps"), true, "the models folder's answer names it");
  // gone since, or holding no model the tree lists: the answer above names it not
  assert.equal(listsFolder(ROOT, folders, "processes/gone"), false);
  assert.equal(listsFolder(ROOT, folders, "processes/maps/gone"), false);
  assert.equal(listsFolder(ROOT, folders, "processes/maps/old/gone"), false);
  // left out of an answer that holds more than it lists
  const cut = answer("processes", [["processes/maps", 3]], [], { moreFolders: 1, more: 3 });
  assert.equal(listsFolder(cut, folders, "processes/sales"), false);
  assert.equal(listsFolder(cut, folders, "processes/maps/old"), true);
  // below a folder whose answer is not in (it failed)
  assert.equal(listsFolder(ROOT, new Map(), "processes/maps/old"), false);
});

test("the filter's rule, the server's: every word in the path or the name, any case; a model listed twice counts once", () => {
  const models = [
    m("processes/order.bpmn", "bpmn", "Order to cash"),
    m("processes/maps/tea.owm", "wardley", "Tea shop"),
    m("processes/order.bpmn", "bpmn", "Order to cash"),
    m("processes/notes.md", "markdown", null),
  ];
  assert.deepEqual(
    filterModels(models, "ORDER cash").map((x) => x.path),
    ["processes/order.bpmn"],
  );
  assert.deepEqual(
    filterModels(models, "  maps   shop ").map((x) => x.path),
    ["processes/maps/tea.owm"],
  );
  assert.deepEqual(
    filterModels(models, "processes").map((x) => x.path),
    ["processes/order.bpmn", "processes/maps/tea.owm", "processes/notes.md"],
  );
  assert.deepEqual(filterModels(models, "tea cash"), [], "every word");
  // a name or a path written decomposed (as macOS often stores it) matches a word typed composed, and back
  const accents = [m("processes/cafe\u0301.owm", "wardley", null), m("processes/x.bpmn", "bpmn", "Re\u0301sume\u0301")];
  assert.deepEqual(
    filterModels(accents, "caf\u00e9").map((x) => x.path),
    ["processes/cafe\u0301.owm"],
  );
  assert.deepEqual(
    filterModels(accents, "R\u00c9SUM\u00c9").map((x) => x.path),
    ["processes/x.bpmn"],
  );
  assert.deepEqual(
    filterModels([m("processes/caf\u00e9.owm", "wardley", null)], "cafe\u0301").map((x) => x.path),
    ["processes/caf\u00e9.owm"],
  );
});
