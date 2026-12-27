/**
 * The Board engine's fixtures and the engine itself, run directly: what its
 * engine-level tests (engine-board.test.ts) and designIQ's engine kit on it
 * (engine-kit-board.test.ts) share. Not a test file itself, and like the
 * engine-level tests it imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq) but the type of the rule for a
 * model's file, which goes to the suite with them (ModelFiles, the Board's
 * reading): the template is a literal, the bytes of designIQ's
 * templateFor("board", "kit", "Kit"), and the rule the engine is made with is a
 * table of the registered notations' extensions, which engine-kit-board.test.ts
 * holds to designIQ's own (MODEL_FILES), the one designIQ makes the engine with.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import type { ModelFiles } from "@designiq/notations/reading/board";
import { type BoardSnapshot, encodeBoard, parseBoardText, projectBoard } from "@miragon/board-schema-model";
import type { ModelEngine, ModelRefs } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS, type Ops } from "@miragon/modeler-operations/conformance";

import { boardEngine } from "../src/board/engine.ts";
import { input } from "./engine-board-inputs.ts";

export const PATH = "processes/kit.board";
export const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

/**
 * The extensions of the notations designIQ registers (packages/notations,
 * NOTATIONS), each with its notation's id: a file is of the notation whose
 * extension it ends with, the longest one where two match
 */
export const EXTENSIONS: readonly (readonly [string, string])[] = [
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
];

/** the extension of EXTENSIONS `path` ends with, the longest one */
const extensionOf = (path: string): readonly [string, string] | undefined =>
  EXTENSIONS.filter(([ext]) => path.endsWith(ext)).sort((a, b) => b[0].length - a[0].length)[0];

/**
 * the rule for a model's file the engine is made with: by EXTENSIONS, a model's
 * id its file name without one, a Markdown document one a board cannot show
 */
export const FILES: ModelFiles = {
  modelAt: (path) => {
    const found = extensionOf(path);
    if (found === undefined) return undefined;
    const [ext, notation] = found;
    const model = { notation, id: (path.split("/").pop() ?? path).slice(0, -ext.length) };
    return notation === "markdown" ? { ...model, unshown: "a Markdown document" } : model;
  },
};

/** the Board engine, made with FILES */
export const engine: ModelEngine = boardEngine(FILES);

/** a new board titled "Kit": designIQ's template, byte for byte */
export const TEMPLATE = `{"format":"structured-model","meta":{"title":"Kit","version":1},"version":1}
`;

export type Attrs = Record<string, unknown>;

/** a board's canonical text */
export const board = (elements: Record<string, Attrs>, title = "Kit"): string =>
  encodeBoard({ elements, meta: { title, version: 1 } });

export const note = (x: number, y: number, text: string, extra: Attrs = {}): Attrs => ({
  kind: "node",
  type: "text",
  text,
  x,
  y,
  width: 280,
  height: 160,
  z: "m",
  ...extra,
});
export const group = (text: string, x: number, y: number, width: number, height: number, extra: Attrs = {}): Attrs => ({
  kind: "node",
  type: "group",
  text,
  x,
  y,
  width,
  height,
  z: "a",
  ...extra,
});
export const arrow = (source: string, target: string, extra: Attrs = {}): Attrs => ({
  kind: "edge",
  source,
  target,
  ...extra,
});

export const snapshot = (text: string): BoardSnapshot => {
  const parsed = parseBoardText(text.replaceAll("\r\n", "\n"));
  assert.ok(parsed.ok, "the kit's own text reads as a board");
  return parsed.snapshot;
};
export const elementsOf = (text: string): Record<string, Attrs> => snapshot(text).elements;

/** the repository the kit's boards sit in: what designIQ local's store lists */
export const REFS: ModelRefs = {
  models: [
    { path: "processes/order-to-cash.bpmn", notation: "bpmn", id: "order-to-cash" },
    { path: "processes/credit-limit-check.dmn", notation: "dmn", id: "credit-limit-check" },
    { path: "processes/order-to-cash.storm", notation: "event-storming", id: "order-to-cash" },
    { path: "processes/subprocesses/invoice-handling.bpmn", notation: "bpmn", id: "invoice-handling" },
    { path: "processes/conference.cm.json", notation: "context-map", id: "conference" },
    { path: "processes/guide.md", notation: "markdown", id: "guide" },
    { path: "processes/overview.board", notation: "board", id: "overview" },
    { path: "processes/kit.board", notation: "board", id: "kit" },
  ],
  modelsFolder: "processes",
};

// ── the fixtures ────────────────────────────────────────────────────────────

/** packages/notations' board: a group of two models with an arrow, two models below, a note, an image */
export const OVERVIEW = input("overview.board");

/** two notes and an arrow */
export const SMALL = board({
  n_a: note(0, 0, "Ask finance"),
  n_b: note(360, 0, "Check the limit"),
  e_a_b: arrow("n_a", "n_b", { sourceHandle: "right", targetHandle: "left" }),
});

/** a group in a group in a group's place, and a note beside them */
export const NESTED = board({
  n_outer: group("Outer", 0, 0, 1000, 700, { z: "1" }),
  n_inner: group("Inner", 32, 64, 500, 400, { parent: "n_outer", z: "2" }),
  n_deep: note(32, 64, "Deep", { parent: "n_inner", z: "3" }),
  n_free: note(1100, 0, "Free", { z: "4" }),
});

/** overlapping notes on the board and in a group, a member reaching past its group, an arrow on the wrong sides */
export const OVERLAPPING = board({
  n_a: note(0, 0, "A"),
  n_b: note(100, 50, "B"),
  n_g: group("G", 600, 0, 640, 420),
  n_c: note(32, 64, "C", { parent: "n_g" }),
  n_d: note(100, 100, "D", { parent: "n_g" }),
  n_e: note(500, 300, "E", { parent: "n_g" }),
  e_ab: arrow("n_a", "n_b", { sourceHandle: "top", targetHandle: "bottom" }),
});

/** the canvas's lines in another order, keys unsorted, no final newline: not canonical */
export const UNSORTED = [
  JSON.stringify({ version: 1, format: "structured-model", meta: { version: 1, title: "Unsorted" } }),
  JSON.stringify({ id: "n_b", type: "text", kind: "node", text: "B", x: 400, y: 0, width: 280, height: 160, z: "b" }),
  JSON.stringify({ id: "n_a", type: "text", kind: "node", text: "A", x: 0, y: 0, width: 280, height: 160, z: "a" }),
].join("\n");

/** the outline-leak test's board (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
export const LEAK = Array.from({ length: 5 }, canary);
export const OUTLINE_LEAK = `${[
  { format: "structured-model", meta: { title: "Canary board", version: 1, owner: LEAK[0] }, version: 1 },
  {
    id: "e_1",
    kind: "edge",
    label: "shows",
    source: "n_model",
    sourceHandle: "right",
    target: "n_note",
    color: LEAK[1],
  },
  { id: "g_1", kind: "node", text: "Discovery", type: "group", x: 0, y: 0, width: 800, height: 600, z: LEAK[2] },
  {
    id: "n_model",
    kind: "node",
    type: "model",
    file: "processes/order.bpmn",
    parent: "g_1",
    x: 10,
    y: 20,
    width: 300,
    height: 200,
    z: "a",
  },
  {
    id: "n_note",
    kind: "node",
    type: "text",
    text: "A visible note",
    x: 400,
    y: 20,
    width: 200,
    height: 100,
    z: "b",
    [LEAK[3]!]: "x",
  },
  { id: "n_odd", kind: "comment", text: LEAK[4] },
]
  .map((line) => JSON.stringify(line))
  .join("\n")}\n`;

/**
 * Ids longer than the outline shows (it cuts an id at 120 characters), each
 * with a canary in the tail it hides; the notes overlap and the arrow faces the
 * wrong sides, so tidy and repair touch them.
 */
export const TAIL = Array.from({ length: 3 }, canary);
export const LONG_A = `n_${"a".repeat(150)}${TAIL[0]}`;
export const LONG_B = `n_${"b".repeat(150)}${TAIL[1]}`;
export const LONG_E = `e_${"c".repeat(150)}${TAIL[2]}`;
export const LONG_IDS = board({
  [LONG_A]: note(0, 0, "Orders"),
  [LONG_B]: note(100, 40, "Billing"),
  [LONG_E]: arrow(LONG_A, LONG_B, { sourceHandle: "top", targetHandle: "top" }),
});

/**
 * A group, its member, an arrow and two neighbours with ids longer than the
 * outline shows, a canary in each tail: the member's arrow reaches a note at the
 * left edge of the board's bounds (no room left of it, right of it free), and a
 * second group, its row of cells full, sits at the bottom edge, where its next
 * row cannot grow it. Its batches run every op whose line or
 * refusal names such an id besides the op's own: a removal with arrows and
 * members, an existing arrow, a neighbour hint's refusal, a growth refusal.
 */
export const GROUPED_TAIL = Array.from({ length: 5 }, canary);
export const LONG_G = `n_${"g".repeat(150)}${GROUPED_TAIL[0]}`;
export const LONG_M = `n_${"m".repeat(150)}${GROUPED_TAIL[1]}`;
export const LONG_W = `n_${"w".repeat(150)}${GROUPED_TAIL[2]}`;
export const LONG_GE = `e_${"d".repeat(150)}${GROUPED_TAIL[3]}`;
export const LONG_H = `n_${"h".repeat(150)}${GROUPED_TAIL[4]}`;
export const LONG_GROUPED = board({
  [LONG_G]: group("Orders", 0, 0, 640, 420),
  [LONG_M]: note(32, 64, "Take the order", { parent: LONG_G }),
  [LONG_W]: note(-1_000_000, 600, "Edge"),
  [LONG_GE]: arrow(LONG_M, LONG_W, { sourceHandle: "left", targetHandle: "right" }),
  [LONG_H]: group("Billing", 0, 999_560, 1000, 420),
  n_h_1: note(32, 64, "Bill", { parent: LONG_H }),
  n_h_2: note(344, 64, "Remind", { parent: LONG_H }),
  n_h_3: note(656, 64, "Collect", { parent: LONG_H }),
});
export const LONG_GROUPED_BATCHES: Ops[] = [
  [{ op: "remove", ids: [LONG_G] }],
  [{ op: "ungroup", id: LONG_G }],
  [{ op: "remove", ids: [LONG_M] }],
  [{ op: "connect", source: LONG_M, target: LONG_W, ifAbsent: true }],
  [{ op: "add", kind: "note", text: "Beyond", leftOf: LONG_W }],
  [{ op: "move", ids: [LONG_M], leftOf: LONG_W }],
  [{ op: "add", kind: "note", text: "Next", in: LONG_H }],
];

/**
 * Keys a node of another type carries that the outline does not show for its
 * type (it names a model node and an image by their file, a note by its text):
 * a note with a file, a model node and an image with a text but no file
 */
export const FOREIGN_NAME = Array.from({ length: 3 }, canary);
export const FOREIGN_NAMES = board({
  n_note: note(0, 0, "Visible", { file: FOREIGN_NAME[0] }),
  n_model: { ...note(400, 0, FOREIGN_NAME[1]!), type: "model" },
  n_image: { ...note(800, 0, FOREIGN_NAME[2]!), type: "image" },
  e_note_model: arrow("n_note", "n_model"),
});
/** the batches that name those nodes in a line: removed, moved, grouped, connected, set */
export const FOREIGN_NAME_BATCHES: Ops[] = [
  [{ op: "remove", ids: ["n_note", "n_model", "n_image"] }],
  [{ op: "remove", ids: ["n_note"] }],
  [{ op: "remove", ids: ["n_model"] }],
  [{ op: "remove", ids: ["n_image"] }],
  [{ op: "move", ids: ["n_note", "n_model", "n_image"], below: "n_note" }],
  [{ op: "group", ids: ["n_note", "n_model", "n_image"], name: "All" }],
  [{ op: "connect", source: "n_image", target: "n_note", label: "shows" }],
  [{ op: "set", id: "n_note", set: { text: "Seen", color: "blue" } }],
  [{ op: "set", id: "n_model", set: { file: "processes/order-to-cash.bpmn" } }],
];

/** two notes of one name: a reference by that name is ambiguous */
export const TWINS = board({ n_a: note(0, 0, "Ask finance"), n_b: note(400, 0, "Ask finance") });
/** a note right of n_a too tall for the sweep to pass: no room right of n_a */
export const WALLED = board({ n_a: note(0, 0, "A"), n_wall: note(350, -1000, "Wall", { height: 6000 }) });

/** every fixture: whether it is in the engine's canonical form, whether it carries foreign fields */
export const FIXTURES: readonly { name: string; text: string; canonical: boolean; foreign?: boolean }[] = [
  { name: "overview", text: OVERVIEW, canonical: true },
  { name: "small", text: SMALL, canonical: true },
  { name: "nested", text: NESTED, canonical: true },
  { name: "overlapping", text: OVERLAPPING, canonical: true },
  { name: "unsorted", text: UNSORTED, canonical: false },
  { name: "empty", text: "", canonical: false },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
];

export const UNREADABLE = canary();
export const BROKEN = `${board({})}{"id":"n_a","kind":"node","x":${UNREADABLE}}\n`;
/** the strict reader's reason would quote these: a repeated id, header keys, a header's version */
export const REPEATED_ID = canary();
export const REPEATED = `${board({})}{"id":"${REPEATED_ID}"}\n{"id":"${REPEATED_ID}"}\n`;
export const HEADER_KEY = canary();
export const HEADER = `${JSON.stringify({ format: "structured-model", meta: {}, version: 1, [HEADER_KEY]: 1 })}\n`;
export const VERSION = canary();
export const VERSIONED = `${JSON.stringify({ format: "structured-model", meta: {}, version: VERSION })}\n`;

/** the boxes of a text as the canvas draws them: a node's place relative to its group, by group */
export function boxes(
  text: string,
): { id: string; layer: string; x: number; y: number; width: number; height: number }[] {
  return projectBoard(snapshot(text)).nodes.map((n) => ({
    id: n.id,
    layer: n.parentId ?? "the board",
    x: n.attrs.x,
    y: n.attrs.y,
    width: n.attrs.width,
    height: n.attrs.height,
  }));
}

/** the engine, run directly on texts under PATH with designIQ local's tool words and the repository REFS lists */
export const BOARD = new DirectEngineRun(engine, { path: PATH, refs: REFS, words: KIT_WORDS });

/** every unreadable board, each with the canary the strict reader's reason would quote */
export const UNREADABLES: readonly { name: string; text: string; canary: string }[] = [
  { name: "broken", text: BROKEN, canary: UNREADABLE },
  { name: "a repeated id", text: REPEATED, canary: REPEATED_ID },
  { name: "a header key", text: HEADER, canary: HEADER_KEY },
  { name: "a header's version", text: VERSIONED, canary: VERSION },
];
