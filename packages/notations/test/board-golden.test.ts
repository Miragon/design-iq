/**
 * The Board's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped overview
 * board, a new one, one of every kind, type and field a file can get wrong, one with a model of every
 * registered extension, and texts the strict reader refuses. board-refs and derive-view pin parts of
 * these; the goldens hold the whole output, so a release of the reading's package
 * (@miragon/board-operations) cannot change a byte unnoticed. The package's own tests hold the
 * reading's answers to the same inputs, its outline and its findings with them, and its goldens are
 * these: it speaks designIQ's notation id, "board", so nothing in them differs.
 *
 * Those tests read with a rule for a model's file of their own, a table; the second test says it
 * again (FILES), as it was at the swap, and holds it to designIQ's (MODEL_FILES), so that what they
 * prove holds for what designIQ answers. The third holds what the package brings along.
 *
 * One golden per case and output in test/fixtures/dispatch-out/board/, `<case>.graph.json` and
 * `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line break:
 * DESIGNIQ_READING_OUT=write rewrites them. They carry no notation extension, and prettier leaves
 * them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ModelFiles } from "@miragon/board-operations/reading";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { NOTATIONS } from "../index.ts";
import { MODEL_FILES } from "../model-files.ts";
import { loadedBy } from "./loaded-by.ts";

/** the notation a model file's extension says, by the ids and extensions the goldens name */
const EXTENSIONS: ReadonlyMap<string, string> = new Map([
  [".bpmn", "bpmn"],
  [".dmn", "dmn"],
  [".owm", "wardley"],
  [".wmap", "wardley"],
  [".tt", "team-topology"],
  [".ttm.json", "team-topology"],
  [".storm", "event-storming"],
  [".cm.json", "context-map"],
  [".vc.json", "value-chain"],
  [".md", "markdown"],
  [".board", "board"],
]);

/**
 * the rule for a model's file the package's own tests read the boards with: its extension says its notation, its
 * name without it is its id
 */
const FILES: ModelFiles = {
  modelAt: (path) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    for (const [extension, notation] of EXTENSIONS) {
      if (!name.endsWith(extension)) continue;
      const model = { notation, id: name.slice(0, -extension.length) };
      return notation === "markdown" ? { ...model, unshown: "a Markdown document" } : model;
    }
    return undefined;
  },
};

const HEADER = { format: "structured-model", meta: { title: "Workshop", version: 1 }, version: 1 };

/** a board's text: a line per row, a string as it is, anything else as JSON */
const board = (...rows: readonly unknown[]): string =>
  `${rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n")}\n`;

const node = (id: string, type: unknown, attrs: object = {}): object => ({ id, kind: "node", type, ...attrs });
const edge = (id: string, attrs: object): object => ({ id, kind: "edge", ...attrs });

/** the boards, by case name */
const CASES: Readonly<Record<string, string>> = {
  overview: readFileSync(new URL("fixtures/overview.board", import.meta.url), "utf8"),
  empty: "",
  // the strict reader takes it: it asks for a header, JSON and unique ids, not for a known kind, type or field
  lenient: board(
    { ...HEADER, meta: { title: 7 } },
    node("n_retro", "model", { file: "processes/retro.board", parent: "g_deep" }),
    node("g_zone", "group", { text: "Sales", x: 0, y: 0, width: 900, height: 600, z: "a" }),
    node("g_inner", "group", { parent: "g_zone" }),
    node("g_deep", "group", { parent: "g_inner", text: "\nDeep\nsecond line" }),
    node("n_order", "model", { file: "processes/order-to-cash.bpmn", parent: "g_deep", x: 1.5, z: 3 }),
    node("n_order_again", "model", { file: "processes/order-to-cash.bpmn", parent: "g_deep" }),
    node("n_a_board", "model", { file: "x.board" }),
    node("n_stem_empty", "model", { file: "processes/.bpmn" }),
    node("n_stem_long", "model", { file: `processes/${"long-".repeat(40)}name.dmn` }),
    node("n_no_notation", "model", { file: "processes/readme.txt" }),
    node("n_upper", "model", { file: "processes/ORDER.BPMN" }),
    node("n_document", "model", { file: "docs/guide.md" }),
    node("n_no_file", "model"),
    node("n_file_number", "model", { file: 7 }),
    node("n_file_empty", "model", { file: "", text: "Named by its text" }),
    node("n_file_and_text", "model", { file: "maps/tea.owm", text: "No name of it" }),
    node("n_image", "image", { file: "assets/sketch.svg", parent: "g_zone" }),
    node("n_image_of_model", "image", { file: "processes/order-to-cash.bpmn" }),
    node("n_image_no_file", "image", { file: null }),
    node("n_note", "text", { text: "\n  \n  ## Open questions\r\n\n- one\n- two", color: "amber", parent: "g_zone" }),
    node("n_note_blank", "text", { text: "  \n\t" }),
    node("n_note_empty", "text", { text: "" }),
    node("n_note_number", "text", { text: 12 }),
    node("n_note_with_file", "text", { text: "A note", file: "docs/guide.md" }),
    node("n_note_long", "text", { text: `Ask finance ${"about the limit ".repeat(80)}` }),
    node("n_sticker", "sticker", { text: "A type no build knows", file: "processes/order-to-cash.bpmn" }),
    node("n_type_empty", "", { text: "Its type is empty" }),
    node("n_type_number", 5, { text: "No node" }),
    { id: "n_type_missing", kind: "node", text: "No node" },
    node("n_parent_gone", "text", { text: "In a group that is gone", parent: "g_gone" }),
    node("n_parent_self", "group", { text: "In itself", parent: "n_parent_self" }),
    node("n_parent_note", "text", { text: "In a note", parent: "n_note" }),
    node("n_parent_number", "text", { text: "In no group", parent: 3 }),
    node("n_parent_empty", "text", { text: "In no group", parent: "" }),
    node("10", "text", { text: "Ids sort as text" }),
    node("9", "text", { text: "Ids sort as text" }),
    node("Z", "text", { text: "Ids sort as text" }),
    node("\u00e4", "text", { text: "Ids sort as text" }),
    edge("e_label", { source: "n_order", target: "n_retro", label: "calls", sourceHandle: "right" }),
    edge("e_no_label", { source: "n_retro", target: "n_order", label: "" }),
    edge("e_label_number", { source: "n_retro", target: "n_order", label: 4 }),
    edge("e_label_long", { source: "n_order", target: "n_note", label: "a long label ".repeat(20) }),
    edge("e_gone", { source: "n_order", target: "n_gone" }),
    edge("e_self", { source: "n_order", target: "n_order" }),
    edge("e_empty_end", { source: "", target: "n_order" }),
    edge("e_no_target", { source: "n_order" }),
    edge("e_no_source", { target: "n_order" }),
    edge("e_number_end", { source: "n_order", target: 4 }),
    { id: "x_lane", kind: "swimlane", type: "model", file: "x.board" },
    { id: "x_no_kind", type: "text", text: "No node" },
  ),
  // a model of every extension of the table
  notations: board(
    HEADER,
    ...[...EXTENSIONS.keys()].map((extension, i) => node(`n_${i}`, "model", { file: `models/a.b${extension}` })),
  ),
  // the strict reader refuses its third line; the total decode skips that one and reads the rest, the last of a
  // repeated id and of a second header
  refused: board(
    HEADER,
    node("n_twice", "text", { text: "first", parent: "g_zone" }),
    '{"id":"n_cut","kind":"node"',
    node("n_twice", "text", { text: "second" }),
    { ...HEADER, meta: { title: "Another title" } },
    { ...HEADER, id: 5, meta: { title: "The last title" } },
    node("", "text", { text: "No id" }),
    [1],
    "42",
    "null",
    '{"id":"__proto__","kind":"node","type":"text","text":"An id of its own"}',
    node("n_retro", "model", { file: "processes/retro.board" }),
    edge("e_1", { source: "n_twice", target: "n_retro" }),
  ),
  // no line is wrong, the text as a whole is: the one refusal that names no line
  headless: board(node("n_note", "text", { text: "A board without its header" })),
  junk: "not a board\n",
};

/** what designIQ's dispatch answers; a path, not the URL's pathname: on Windows that is "/D:/..." */
const GOLDEN_DIR = fileURLToPath(new URL("fixtures/dispatch-out/board/", import.meta.url));

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("the Board's graph and view are their goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("boards/x.board", raw);
    assert.ok(graph, `${name}: a graph`);
    expected.set(`${name}.graph.json`, json(graph));
    expected.set(`${name}.view.json`, json(deriveView(graph)));
  }
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const name of readdirSync(GOLDEN_DIR)) rmSync(join(GOLDEN_DIR, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...expected.keys()].sort(), "one golden per case and output");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

test("the rule for a model's file the reading's own tests read with is designIQ's, on every registered extension", () => {
  const registered = NOTATIONS.flatMap((n) => n.extensions.map((extension) => [extension, n.id] as const));
  // the case has a model node of every extension of the rule's table
  const inTable = [...CASES.notations!.matchAll(/"file":"models\/a\.b(\.[^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(inTable.sort(), registered.map(([extension]) => extension).sort());
  const paths = registered.flatMap(([extension]) => [
    `order${extension}`,
    `processes/sub/order.to-cash${extension}`,
    `processes/${extension}`,
    `processes/order${extension.toUpperCase()}`,
    `processes/order${extension}/readme.txt`,
    `processes/order${extension}.txt`,
    `processes/order${extension.slice(1)}`,
  ]);
  for (const path of [...paths, "", "/", "readme", "docs/", "x.json", "x.mmd", "x.png"]) {
    assert.deepEqual(MODEL_FILES.modelAt(path), FILES.modelAt(path), path);
  }
  // the one model a board cannot show that is no board
  assert.deepEqual(MODEL_FILES.modelAt("docs/guide.md"), {
    notation: "markdown",
    id: "guide",
    unshown: "a Markdown document",
  });
});

test("extract.ts and derive.ts read a board without loading its engine, and the package's ./reading loads no zod", () => {
  const reading = /\/@miragon\/board-operations\/dist\/reading\.js$/;
  const engine = /\/@miragon\/board-operations\/dist\/index\.js$/;
  for (const module of ["../derive.ts", "../extract.ts"]) {
    const loaded = loadedBy(new URL(module, import.meta.url));
    assert.ok(
      loaded.some((url) => reading.test(url)),
      `${module} reads with the package's ./reading`,
    );
    assert.deepEqual(
      loaded.filter((url) => engine.test(url)),
      [],
      module,
    );
  }
  // extract.ts loads zod with other notations' schema models, derive.ts none (context-map-golden.test.ts)
  assert.deepEqual(
    loadedBy(import.meta.resolve("@miragon/board-operations/reading")).filter((url) =>
      /\/node_modules\/zod\//.test(url),
    ),
    [],
    "./reading",
  );
});
