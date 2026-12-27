/**
 * What the Board's reading-level tests read (ADR 0011, S1), declared so that Miragon/modeler-suite
 * copies it with them: the input files, the boards by case, a rule for a model's file of their own
 * and the goldens, every file inside this package and named relative to this module's folder.
 * designIQ's own board-golden.test.ts reads the same inputs and holds designIQ's dispatch
 * (extractModelGraph, deriveView) to the same goldens, and FILES to designIQ's rule (MODEL_FILES).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { ModelFiles } from "../reading/board/files.ts";

/** the files the inputs are read from */
export const INPUTS = ["./fixtures/overview.board"] as const;

/** an input file's text */
const read = (path: (typeof INPUTS)[number]): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** the notation a model file's extension says, by the ids and extensions the goldens name */
export const EXTENSIONS: ReadonlyMap<string, string> = new Map([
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

/** a host's rule for a model's file: its extension says its notation, its name without it is its id */
export const FILES: ModelFiles = {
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
export const CASES: Readonly<Record<string, string>> = {
  overview: read("./fixtures/overview.board"),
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

// a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
export const GOLDEN_DIR = fileURLToPath(new URL("./fixtures/reading-out/board/", import.meta.url));

/** what the reading answers per case: its graph, its view, its outline and its findings */
export const OUTPUTS = ["graph", "view", "outline", "findings"] as const;

/** the goldens in GOLDEN_DIR: each case's outputs */
export const GOLDENS: readonly string[] = Object.keys(CASES).flatMap((name) =>
  OUTPUTS.map((output) => `${name}.${output}.json`),
);
