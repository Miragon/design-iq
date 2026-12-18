/**
 * The engine kit (engine-kit.ts) on the Board engine (src/board/,
 * docs/local-designiq-phase-2.md 4.2 and 7): K1 to K15 over the template,
 * packages/notations' overview.board, boards built inline (nested groups,
 * overlaps, a file the canvas wrote in another order, an empty text) and the
 * outline-leak test's board with its canaries; the kit adds a CRLF copy of the
 * first canonical one. Every run is handed the listed models of a repository
 * (EngineContext.refs), as designIQ local's store hands them.
 *
 * Beside the kit: the golden report of 4.2's group with two models, what the
 * strict reader does with a CRLF board, every refusal code in words, the strict
 * reader after every op and every layout mode, the backslash rule for a file,
 * groups that keep their members' place, a group that grows and makes room,
 * tidy, repair and the redraw E22 refuses, the ids, K13's timings, and the
 * browser round trip's inputs: the engine's output for every catalog example
 * (example-N.board) and of each layout mode on boards it changes (tidy-*,
 * repair-*) in test/fixtures/engine-out/board/, which this file holds current
 * (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts imports into the board.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { RefContext } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { docCodecForPath } from "@designiq/notations/codecs";
import { templateFor } from "@designiq/notations/templates";
import {
  absoluteBoxes,
  type BoardSnapshot,
  encodeBoard,
  parseBoardText,
  projectBoard,
} from "@miragon/board-schema-model";

import { ENGINES } from "../src/engines.ts";
import { type Applied, catalogNamesOf, catalogText, type GateTask } from "../src/index.ts";
import { cut } from "../src/kit/report.ts";
import {
  type Box,
  gate,
  KIT,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  kitBoundOn,
  type KitFixture,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";

/** the Board engine as designIQ registers it: made with designIQ's rule for a model's file (src/engines.ts) */
const boardEngine = ENGINES["board"]!;

const PATH = "processes/kit.board";
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

type Attrs = Record<string, unknown>;

/** a board's canonical text */
const board = (elements: Record<string, Attrs>, title = "Kit"): string =>
  encodeBoard({ elements, meta: { title, version: 1 } });

const note = (x: number, y: number, text: string, extra: Attrs = {}): Attrs => ({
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
const group = (text: string, x: number, y: number, width: number, height: number, extra: Attrs = {}): Attrs => ({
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
const arrow = (source: string, target: string, extra: Attrs = {}): Attrs => ({
  kind: "edge",
  source,
  target,
  ...extra,
});

const snapshot = (text: string): BoardSnapshot => {
  const parsed = parseBoardText(text.replaceAll("\r\n", "\n"));
  assert.ok(parsed.ok, "the kit's own text reads as a board");
  return parsed.snapshot;
};
const elementsOf = (text: string): Record<string, Attrs> => snapshot(text).elements;

/** the repository the kit's boards sit in: what designIQ local's store lists */
const REFS: RefContext = {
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
const OVERVIEW = read("../../notations/test/fixtures/overview.board");

/** two notes and an arrow */
const SMALL = board({
  n_a: note(0, 0, "Ask finance"),
  n_b: note(360, 0, "Check the limit"),
  e_a_b: arrow("n_a", "n_b", { sourceHandle: "right", targetHandle: "left" }),
});

/** a group in a group in a group's place, and a note beside them */
const NESTED = board({
  n_outer: group("Outer", 0, 0, 1000, 700, { z: "1" }),
  n_inner: group("Inner", 32, 64, 500, 400, { parent: "n_outer", z: "2" }),
  n_deep: note(32, 64, "Deep", { parent: "n_inner", z: "3" }),
  n_free: note(1100, 0, "Free", { z: "4" }),
});

/** overlapping notes on the board and in a group, a member reaching past its group, an arrow on the wrong sides */
const OVERLAPPING = board({
  n_a: note(0, 0, "A"),
  n_b: note(100, 50, "B"),
  n_g: group("G", 600, 0, 640, 420),
  n_c: note(32, 64, "C", { parent: "n_g" }),
  n_d: note(100, 100, "D", { parent: "n_g" }),
  n_e: note(500, 300, "E", { parent: "n_g" }),
  e_ab: arrow("n_a", "n_b", { sourceHandle: "top", targetHandle: "bottom" }),
});

/** the canvas's lines in another order, keys unsorted, no final newline: not canonical */
const UNSORTED = [
  JSON.stringify({ version: 1, format: "structured-model", meta: { version: 1, title: "Unsorted" } }),
  JSON.stringify({ id: "n_b", type: "text", kind: "node", text: "B", x: 400, y: 0, width: 280, height: 160, z: "b" }),
  JSON.stringify({ id: "n_a", type: "text", kind: "node", text: "A", x: 0, y: 0, width: 280, height: 160, z: "a" }),
].join("\n");

/** the outline-leak test's board (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
const LEAK = Array.from({ length: 5 }, canary);
const OUTLINE_LEAK = `${[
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
const TAIL = Array.from({ length: 3 }, canary);
const LONG_A = `n_${"a".repeat(150)}${TAIL[0]}`;
const LONG_B = `n_${"b".repeat(150)}${TAIL[1]}`;
const LONG_E = `e_${"c".repeat(150)}${TAIL[2]}`;
const LONG_IDS = board({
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
const GROUPED_TAIL = Array.from({ length: 5 }, canary);
const LONG_G = `n_${"g".repeat(150)}${GROUPED_TAIL[0]}`;
const LONG_M = `n_${"m".repeat(150)}${GROUPED_TAIL[1]}`;
const LONG_W = `n_${"w".repeat(150)}${GROUPED_TAIL[2]}`;
const LONG_GE = `e_${"d".repeat(150)}${GROUPED_TAIL[3]}`;
const LONG_H = `n_${"h".repeat(150)}${GROUPED_TAIL[4]}`;
const LONG_GROUPED = board({
  [LONG_G]: group("Orders", 0, 0, 640, 420),
  [LONG_M]: note(32, 64, "Take the order", { parent: LONG_G }),
  [LONG_W]: note(-1_000_000, 600, "Edge"),
  [LONG_GE]: arrow(LONG_M, LONG_W, { sourceHandle: "left", targetHandle: "right" }),
  [LONG_H]: group("Billing", 0, 999_560, 1000, 420),
  n_h_1: note(32, 64, "Bill", { parent: LONG_H }),
  n_h_2: note(344, 64, "Remind", { parent: LONG_H }),
  n_h_3: note(656, 64, "Collect", { parent: LONG_H }),
});
const LONG_GROUPED_BATCHES: Ops[] = [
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
const FOREIGN_NAME = Array.from({ length: 3 }, canary);
const FOREIGN_NAMES = board({
  n_note: note(0, 0, "Visible", { file: FOREIGN_NAME[0] }),
  n_model: { ...note(400, 0, FOREIGN_NAME[1]!), type: "model" },
  n_image: { ...note(800, 0, FOREIGN_NAME[2]!), type: "image" },
  e_note_model: arrow("n_note", "n_model"),
});
/** the batches that name those nodes in a line: removed, moved, grouped, connected, set */
const FOREIGN_NAME_BATCHES: Ops[] = [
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
const TWINS = board({ n_a: note(0, 0, "Ask finance"), n_b: note(400, 0, "Ask finance") });
/** a note right of n_a too tall for the sweep to pass: no room right of n_a */
const WALLED = board({ n_a: note(0, 0, "A"), n_wall: note(350, -1000, "Wall", { height: 6000 }) });

const FIXTURES: KitFixture[] = [
  { name: "overview", text: OVERVIEW, canonical: true },
  { name: "small", text: SMALL, canonical: true },
  { name: "nested", text: NESTED, canonical: true },
  { name: "overlapping", text: OVERLAPPING, canonical: true },
  { name: "unsorted", text: UNSORTED, canonical: false },
  { name: "empty", text: "", canonical: false },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
];

const UNREADABLE = canary();
const BROKEN = `${board({})}{"id":"n_a","kind":"node","x":${UNREADABLE}}\n`;
/** the strict reader's reason would quote these: a repeated id, header keys, a header's version */
const REPEATED_ID = canary();
const REPEATED = `${board({})}{"id":"${REPEATED_ID}"}\n{"id":"${REPEATED_ID}"}\n`;
const HEADER_KEY = canary();
const HEADER = `${JSON.stringify({ format: "structured-model", meta: {}, version: 1, [HEADER_KEY]: 1 })}\n`;
const VERSION = canary();
const VERSIONED = `${JSON.stringify({ format: "structured-model", meta: {}, version: VERSION })}\n`;

/** the boxes of a text as the canvas draws them: a node's place relative to its group, by group */
function boxes(text: string): Box[] {
  return projectBoard(snapshot(text)).nodes.map((n) => ({
    id: n.id,
    layer: n.parentId ?? "the board",
    x: n.attrs.x,
    y: n.attrs.y,
    width: n.attrs.width,
    height: n.attrs.height,
  }));
}

/** the first group of a text by id, else its first note: an element with a name to set */
function named(text: string): { id: string; key: "name" | "text"; value: string } | undefined {
  const elements = elementsOf(text);
  const ids = Object.keys(elements).sort();
  for (const type of ["group", "text"]) {
    const id = ids.find((i) => elements[i]!.kind === "node" && elements[i]!.type === type);
    if (id !== undefined && typeof elements[id]!.text === "string") {
      return { id, key: type === "group" ? "name" : "text", value: elements[id]!.text as string };
    }
  }
  return undefined;
}

/** the notes of a large board in a row */
const ROW = 200;

/**
 * A board of notes in a grid, about 95 % of the size cap with `extra` elements
 * besides; every note's line of one length, so the count is exact. A note lies
 * `column(c)` right of 100,000 in its row (360 apart by default; a note is 280
 * wide), the rows 240 apart from 100,000 down, in `parent` if one is named.
 */
function large(
  options: { column?: (c: number) => number; parent?: string; extra?: Record<string, Attrs> } = {},
): string {
  const { column = (c: number) => c * 360, parent, extra = {} } = options;
  const at = (i: number): [string, Attrs] => {
    const n = String(i).padStart(8, "0");
    const [x, y] = [100_000 + column(i % ROW), 100_000 + Math.floor(i / ROW) * 240];
    return [`n_${n}`, note(x, y, `Note ${n} of the large board.`, { z: "a", ...(parent ? { parent } : {}) })];
  };
  const notes = (n: number): Record<string, Attrs> => Object.fromEntries(Array.from({ length: n }, (_, i) => at(i)));
  const bytes = (n: number): number => Buffer.byteLength(board({ ...extra, ...notes(n) }));
  const unit = bytes(2) - bytes(1);
  const n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(0)) / unit);
  return board({ ...extra, ...notes(n) });
}

/** `count` ids of a large board's grid notes, from note `from` on, `step` apart */
const gridIds = (from: number, count: number, step: number): string[] =>
  Array.from({ length: count }, (_, i) => `n_${String(from + i * step).padStart(8, "0")}`);

/** the number of notes on a large board's grid */
const gridNotes = (text: string): number => Object.keys(elementsOf(text)).filter((id) => /^n_\d{8}$/.test(id)).length;

let LARGE: string | undefined;
/** the large board, built once */
const largeBoard = (): string => (LARGE ??= large());

/** K13 timings: a group of one note, a row of notes packed right of it (10 apart), the grid far off */
function largePackedRow(): string {
  const row = Object.fromEntries(
    Array.from({ length: 2_500 }, (_, i): [string, Attrs] => [
      `n_row_${String(i).padStart(5, "0")}`,
      note(650 + i * 290, 0, "Packed"),
    ]),
  );
  return large({ extra: { n_g: group("G", 0, 0, 640, 420), n_m: note(32, 64, "Member", { parent: "n_g" }), ...row } });
}

/** K13 timings: every note of the grid in one group */
const largeGroup = (): string => large({ parent: "n_all", extra: { n_all: group("All", 0, 0, 999_999, 999_999) } });

/** K13 timings: a pile of notes on one spot, the grid far off */
function largePile(): string {
  const pile = Object.fromEntries(
    Array.from({ length: 8_000 }, (_, i): [string, Attrs] => [
      `n_pile_${String(i).padStart(5, "0")}`,
      note(0, 0, "Pile"),
    ]),
  );
  return large({ extra: pile });
}

/** K13's batch: a note placed right of the content, an arrow from the first note to it */
const LARGE_OPS: Ops = [
  { op: "add", kind: "note", text: "Large", as: "$large" },
  { op: "connect", source: "n_00000000", target: "$large", label: "feeds" },
];

const SUBJECT: KitSubject = {
  engine: boardEngine,
  path: PATH,
  fixtures: FIXTURES,
  refs: REFS,
  noop: (text) => {
    const n = named(text);
    return n ? [{ op: "set", id: n.id, set: { [n.key]: n.value } }] : undefined;
  },
  rename: (text) => {
    const n = named(text);
    return n ? [{ op: "set", id: n.id, set: { [n.key]: `${n.value} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    { name: "outline-leak", text: OUTLINE_LEAK, canaries: LEAK },
    { name: "long ids", text: LONG_IDS, canaries: TAIL },
    { name: "long ids in a group", text: LONG_GROUPED, canaries: GROUPED_TAIL, batches: LONG_GROUPED_BATCHES },
    { name: "foreign names", text: FOREIGN_NAMES, canaries: FOREIGN_NAME, batches: FOREIGN_NAME_BATCHES },
  ],
  batch: (text, n): Ops => {
    const first = named(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && first
        ? { op: "set", id: first.id, set: { [first.key]: `Kit ${i}` } }
        : { op: "add", kind: "note", text: `Kit ${i}` },
    );
  },
  unreadable: [
    { name: "broken", text: BROKEN, canary: UNREADABLE },
    { name: "a repeated id", text: REPEATED, canary: REPEATED_ID },
    { name: "a header key", text: HEADER, canary: HEADER_KEY },
    { name: "a header's version", text: VERSIONED, canary: VERSION },
  ],
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "n_b", set: { text: "Check the new limit" } }],
    coEdit: (text) => {
      const { n_b: _gone, e_a_b: _with, ...rest } = elementsOf(text);
      return encodeBoard({ elements: rest, meta: snapshot(text).meta });
    },
  },
  // K13: one gated attempt near the cap, a note placed and an arrow facing; "K13 timings" below prints the
  // figures per runner, the costly placements and layouts included (a cascade of pushes, a group of every note
  // ungrouped, 2,000 notes grouped or removed, tidy on overlapping notes and on a pile). Not PR 3's 2 s: most of
  // an attempt is the validator's, whose checkModel reads a board strictly and extracts its graph twice (its
  // board check and its refs check), and the gate calls it before and after the change. On the 7.6 MB board
  // every attempt took 0.4 to 2.3 s on a 12-core VM that runs the Context Map's K13 at windows-latest's figure;
  // a loaded run of the note and the arrow took 4.7 s there. 8 s, and kitBoundOn's 20 s on windows-latest,
  // leave the slowest runner about twice its time.
  large: { text: largeBoard, ops: LARGE_OPS, boundMs: 8_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "note", text: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "n_nowhere", set: { text: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Ask finance", set: { color: "green" } }] },
    exists: { on: SMALL, ops: [{ op: "add", kind: "note", text: "Again", id: "n_a" }] },
    "not-a-model": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/order-to-csh.bpmn" }] },
    "nested-board": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/overview.board" }] },
    "cannot-show": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/guide.md" }] },
    "group-cycle": { on: NESTED, ops: [{ op: "move", ids: ["n_outer"], in: "n_inner" }] },
    unsupported: { on: SMALL, ops: [{ op: "add", kind: "image", file: "images/landscape.png" }] },
    "no-room": { on: WALLED, ops: [{ op: "add", kind: "note", text: "Squeezed", rightOf: "n_a" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Board engine`, () => check(SUBJECT));
}

// ── what the engine answers ─────────────────────────────────────────────────

/** the AppError a gated call throws */
async function refusal(text: string, task: GateTask | Ops, subject: KitSubject = SUBJECT): Promise<AppError> {
  try {
    await gate(subject, text, Array.isArray(task) ? { kind: "apply", ops: task } : (task as GateTask));
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("the batch is refused");
}

const apply = (text: string, ops: Ops, subject: KitSubject = SUBJECT): Promise<Applied> =>
  gate(subject, text, { kind: "apply", ops });
const layout = (text: string, mode: "tidy" | "repair"): Promise<Applied> =>
  gate(SUBJECT, text, { kind: "layout", mode });

/** a node's box in board coordinates, as the canvas draws it */
const absolute = (text: string, id: string): { x: number; y: number; width: number; height: number } => {
  const box = absoluteBoxes(projectBoard(snapshot(text))).get(id);
  assert.ok(box, `${id} is drawn`);
  return box;
};

test("4.2: a group with two models, an arrow between them and an amber note below, on a new board", async () => {
  const template = encodeBoard({ elements: {}, meta: { title: "Kit", version: 1 } });
  const out = await apply(template, [
    { op: "add", kind: "group", name: "Order", as: "$order" },
    { op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "$order", as: "$process" },
    { op: "add", kind: "model", file: "processes/credit-limit-check.dmn", in: "$order", as: "$decision" },
    { op: "connect", source: "$process", target: "$decision", label: "decides" },
    { op: "add", kind: "note", text: "Ask finance about the limit", below: "$order", set: { color: "amber" } },
  ]);
  assert.deepEqual(out.report, {
    created: [
      'group n_group_order "Order"',
      'model node n_order_to_cash_bpmn "processes/order-to-cash.bpmn"',
      'model node n_credit_limit_check_dmn "processes/credit-limit-check.dmn"',
      'arrow e_order_to_cash_bpmn_credit_limit_check_dmn: n_order_to_cash_bpmn -> n_credit_limit_check_dmn "decides"',
      'note n_note_ask_finance_about_the "Ask finance about the limit"',
    ],
    aliases: {
      $order: "n_group_order",
      $process: "n_order_to_cash_bpmn",
      $decision: "n_credit_limit_check_dmn",
    },
    changed: [],
    removed: [],
    warnings: [],
    notes: [],
    format: [
      "placed n_group_order on the empty board",
      "placed n_order_to_cash_bpmn in n_group_order, in its next cell",
      "grew n_group_order to hold n_order_to_cash_bpmn",
      "placed n_credit_limit_check_dmn in n_group_order, in its next cell",
      "grew n_group_order to hold n_credit_limit_check_dmn",
      "placed n_note_ask_finance_about_the below n_group_order",
    ],
  });
  assert.deepEqual(out.ids, {
    created: [
      "n_group_order",
      "n_order_to_cash_bpmn",
      "n_credit_limit_check_dmn",
      "e_order_to_cash_bpmn_credit_limit_check_dmn",
      "n_note_ask_finance_about_the",
    ],
    changed: [],
    removed: [],
  });
  const e = elementsOf(out.text);
  assert.deepEqual(e.n_group_order, {
    kind: "node",
    type: "group",
    text: "Order",
    x: 0,
    y: 0,
    width: 1696,
    height: 636,
    z: "i",
  });
  assert.deepEqual(
    [e.n_order_to_cash_bpmn, e.n_credit_limit_check_dmn].map((m) => [m!.parent, m!.x, m!.y, m!.width, m!.height]),
    [
      ["n_group_order", 32, 64, 800, 540],
      ["n_group_order", 864, 64, 800, 540],
    ],
    "the two models in the group's first two cells, the group grown around them (padding 32, 64 on top)",
  );
  assert.deepEqual(
    [
      e.e_order_to_cash_bpmn_credit_limit_check_dmn!.sourceHandle,
      e.e_order_to_cash_bpmn_credit_limit_check_dmn!.targetHandle,
    ],
    ["right", "left"],
    "the arrow on the facing sides",
  );
  assert.deepEqual(
    [e.n_note_ask_finance_about_the!.x, e.n_note_ask_finance_about_the!.y, e.n_note_ask_finance_about_the!.color],
    [0, 716, "amber"],
    "the note 80 below the group, left-aligned",
  );
  const z = (id: string): string => e[id]!.z as string;
  assert.ok(z("n_group_order") < z("n_order_to_cash_bpmn"), "the group behind");
  assert.ok(z("n_order_to_cash_bpmn") < z("n_credit_limit_check_dmn"), "each new node on top");
  assert.ok(z("n_credit_limit_check_dmn") < z("n_note_ask_finance_about_the"), "each new node on top");
});

test("a CRLF board: the strict reader reads it as its LF text; an empty batch leaves it, a change writes LF", async () => {
  const crlf = OVERVIEW.replaceAll("\n", "\r\n");
  const parsed = parseBoardText(crlf);
  assert.ok(parsed.ok, "the strict reader takes CRLF lines");
  assert.deepEqual(parsed.snapshot, snapshot(OVERVIEW), "the same board as the LF text");
  assert.equal(encodeBoard(parsed.snapshot), OVERVIEW, "and writes it back in LF");
  const empty = await apply(crlf, []);
  assert.equal(empty.unchanged, true, "an empty batch: unchanged");
  const titled = await apply(crlf, [{ op: "title", name: "Overview" }]);
  assert.ok(!titled.text.includes("\r"), "a change is written with LF");
  assert.equal(titled.report.notes.length, 0, "a CRLF board in canonical form needs no note");
});

test("every refusal code: the op, the caller's words and the ids the outline shows, never the file", async () => {
  const cases: [string, string, Ops, string, number][] = [
    [
      "nested-board",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/overview.board" }],
      'op 0 (add): "processes/overview.board" is a board, and a board cannot be shown on a board',
      422,
    ],
    [
      "cannot-show",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/guide.md" }],
      'op 0 (add): "processes/guide.md" is a Markdown document, which a board cannot show',
      422,
    ],
    [
      "not-a-model",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/order-to-csh.bpmn" }],
      'op 0 (add): "processes/order-to-csh.bpmn" is not a model of this repository; candidates: ' +
        "processes/order-to-cash.bpmn, processes/order-to-cash.storm, processes/conference.cm.json",
      400,
    ],
    [
      "not-a-model",
      SMALL,
      [{ op: "add", kind: "model", file: "notes.txt" }],
      'op 0 (add): "notes.txt" is not a model file of a registered notation',
      400,
    ],
    [
      "group-cycle",
      NESTED,
      [{ op: "move", ids: ["n_outer"], in: "n_inner" }],
      "op 0 (move): n_inner lies in n_outer; a group cannot go into itself or into a group it holds",
      422,
    ],
    [
      "group-cycle",
      NESTED,
      [{ op: "move", ids: ["n_outer"], rightOf: "n_deep" }],
      "op 0 (move): n_deep lies in n_outer; a group cannot go into itself or into a group it holds",
      422,
    ],
    [
      "unsupported",
      SMALL,
      [{ op: "add", kind: "image", file: "images/landscape.png" }],
      "op 0 (add): an image is not added with edit_model; an image on the board can be moved, grouped and removed",
      400,
    ],
    [
      "no-room",
      WALLED,
      [{ op: "add", kind: "note", text: "Squeezed", rightOf: "n_a" }],
      'op 0 (add): no room right of n_a; send instead {"op":"add","kind":"note","text":"Squeezed","below":"n_a"}',
      422,
    ],
  ];
  for (const [code, text, ops, message, status] of cases) {
    const e = await refusal(text, ops);
    assert.equal(e.code, `board-edit/${code}`, `${code}: the code`);
    assert.equal(e.message, message, `${code}: the message`);
    assert.equal(e.status, status, `${code}: the status`);
    assert.equal((e.details as { op?: number }).op, 0, `${code}: the op`);
  }
  const redraw = await refusal(SMALL, { kind: "layout", mode: "redraw" });
  assert.equal(redraw.code, "board-edit/unsupported", "redraw: E22 refuses it");
  assert.equal(
    redraw.message,
    "a board's arrangement is its author's: there is no redraw for a board; tidy removes overlaps and repair " +
      "turns arrows to the sides their ends face",
  );
  for (const unreadable of SUBJECT.unreadable) {
    const e = await refusal(unreadable.text, [{ op: "title", name: "x" }]);
    assert.equal(e.code, "board-edit/parse", `${unreadable.name}: parse`);
    assert.match(
      e.message,
      /^the file does not read as a board( \(line \d+\))?; validate names the problem, nothing was changed$/,
      `${unreadable.name}: the line, never the reader's reason`,
    );
  }
  assert.equal(
    (await refusal(BROKEN, [{ op: "title", name: "x" }])).message,
    "the file does not read as a board (line 2); validate names the problem, nothing was changed",
  );
});

test("usage: a key the op does not take, a coordinate, a reference of the wrong kind, keys of another kind", async () => {
  const cases: [string, Ops, string][] = [
    [SMALL, [{ op: "add", kind: "note", text: "x", z: "a" }], "op 0 (add): positions are computed"],
    [SMALL, [{ op: "add", kind: "note", text: "x", colour: "red" }], "op 0 (add): no key colour; add takes"],
    [SMALL, [{ op: "add", kind: "model" }], "op 0 (add): a model node names its file"],
    [SMALL, [{ op: "add", kind: "note" }], "op 0 (add): a note names its text"],
    [SMALL, [{ op: "add", kind: "group" }], "op 0 (add): a group names its name"],
    [SMALL, [{ op: "add", kind: "note", text: "x", file: "processes/order-to-cash.bpmn" }], "op 0 (add): a note takes"],
    [SMALL, [{ op: "add", kind: "note", text: "x", rightOf: "n_a", below: "n_b" }], "op 0 (add): one placement hint"],
    [SMALL, [{ op: "add", kind: "note", text: "x", in: "n_a" }], "op 0 (add): n_a is a note; in names a group"],
    [SMALL, [{ op: "connect", source: "n_a", target: "e_a_b" }], "op 0 (connect): e_a_b is an arrow"],
    [SMALL, [{ op: "connect", source: "n_a", target: "n_a" }], "op 0 (connect): an arrow connects two different nodes"],
    [SMALL, [{ op: "set", id: "n_a", set: { name: "x" } }], "op 0 (set): n_a is a note; set takes text and color"],
    [SMALL, [{ op: "set", id: "e_a_b", set: { text: "x" } }], "op 0 (set): e_a_b is an arrow; set takes label"],
    [SMALL, [{ op: "move", ids: ["n_a"] }], "op 0 (move): move names where"],
    [SMALL, [{ op: "move", ids: ["n_a"], out: true }], "op 0 (move): n_a lies in no group"],
    [SMALL, [{ op: "move", ids: ["n_a"], rightOf: "n_a" }], "op 0 (move): n_a is not placed next to itself"],
    [SMALL, [{ op: "move", ids: ["e_a_b"], below: "n_a" }], "op 0 (move): e_a_b is an arrow"],
    [SMALL, [{ op: "ungroup", id: "n_a" }], "op 0 (ungroup): n_a is a note; ungroup takes a group"],
    [NESTED, [{ op: "group", ids: ["n_free", "n_deep"], name: "Mixed" }], "op 0 (group): n_deep lies in n_inner"],
    [SMALL, [{ op: "add", kind: "note", text: "x", id: "__proto__" }], "op 0 (add): the id __proto__ is reserved"],
    [SMALL, [{ op: "add", kind: "note", text: "x", id: "$n" }], 'op 0 (add): the id $n starts with "$"'],
    [SMALL, [{ op: "add", kind: "note", text: "x", id: "  " }], "op 0 (add): the id is blank"],
  ];
  for (const [text, ops, start] of cases) {
    const e = await refusal(text, ops);
    assert.equal(e.code, "board-edit/usage", `${start}: usage`);
    assert.ok(e.message.startsWith(start), `${start}: the message (${e.message})`);
  }
});

test("groups do not nest, as on the canvas: no op puts a group into a group or a new group around one", async () => {
  const twoGroups = board({
    n_g1: group("One", 0, 0, 640, 420),
    n_g2: group("Two", 1000, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g1" }),
    n_top: note(0, 600, "Top"),
  });
  const nests = ", and groups do not nest on a board's canvas";
  const cases: [string, Ops, string][] = [
    [
      twoGroups,
      [{ op: "add", kind: "group", name: "Inner", in: "n_g1" }],
      `op 0 (add): a group goes on the board, not into n_g1${nests}`,
    ],
    [
      twoGroups,
      [{ op: "add", kind: "group", name: "Inner", rightOf: "n_m" }],
      `op 0 (add): n_m lies in n_g1${nests}; name a neighbour on the board`,
    ],
    [twoGroups, [{ op: "group", ids: ["n_top", "n_g2"], name: "Outer" }], `op 0 (group): n_g2 is a group${nests}`],
    [
      twoGroups,
      [{ op: "group", ids: ["n_m"], name: "Inner" }],
      `op 0 (group): n_m lies in n_g1${nests}; take the nodes out of it first (move with out)`,
    ],
    [
      twoGroups,
      [{ op: "move", ids: ["n_g2"], in: "n_g1" }],
      `op 0 (move): n_g2 is a group${nests}; move it beside a node on the board`,
    ],
    [
      twoGroups,
      [{ op: "move", ids: ["n_g2"], below: "n_m" }],
      `op 0 (move): n_m lies in n_g1${nests}; name a neighbour on the board`,
    ],
  ];
  for (const [text, ops, message] of cases) {
    const e = await refusal(text, ops);
    assert.equal(e.code, "board-edit/usage", `${message}: usage`);
    assert.equal(e.message, message);
  }
  // a group beside a node on the board, and a node into a group, are no nesting
  const beside = await apply(twoGroups, [{ op: "move", ids: ["n_g2"], below: "n_top" }]);
  assert.equal(elementsOf(beside.text).n_g2?.parent, undefined, "the group stays on the board");
  const into = await apply(twoGroups, [{ op: "move", ids: ["n_top"], in: "n_g2" }]);
  assert.equal(elementsOf(into.text).n_top?.parent, "n_g2", "a note goes into a group");
});

test("the board's strict reader takes every text the engine writes: after every op and every layout mode", async () => {
  const check = docCodecForPath(PATH)?.check;
  assert.ok(check, "the board has a strict reader");
  const batches: [string, Ops][] = [
    ["add", [{ op: "add", kind: "note", text: "New", near: "n_a" }]],
    ["add in", [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "n_g" }]],
    ["connect", [{ op: "connect", source: "n_a", target: "n_g", label: "into" }]],
    ["set", [{ op: "set", id: "n_c", set: { text: "C2", color: "red" } }]],
    ["group", [{ op: "group", ids: ["n_a", "n_b"], name: "Pair" }]],
    ["ungroup", [{ op: "ungroup", id: "n_g" }]],
    ["move in", [{ op: "move", ids: ["n_a"], in: "n_g" }]],
    ["move out", [{ op: "move", ids: ["n_e"], out: true }]],
    ["move beside", [{ op: "move", ids: ["n_b"], below: "n_g" }]],
    ["remove", [{ op: "remove", ids: ["n_g", "e_ab"] }]],
    ["title", [{ op: "title", name: "Checked" }]],
  ];
  for (const [what, ops] of batches) {
    const out = await apply(OVERLAPPING, ops);
    assert.equal(out.unchanged, false, `${what}: it changes the board`);
    assert.equal(check(out.text), undefined, `${what}: the strict reader takes it`);
  }
  for (const f of FIXTURES) {
    for (const mode of ["tidy", "repair"] as const) {
      const out = await layout(f.text, mode);
      assert.equal(check(out.text), undefined, `${mode} on ${f.name}: the strict reader takes it`);
    }
  }
});

test("a backslash file resolves to the one listed model with a note; two matches, or none, are not-a-model", async () => {
  const out = await apply(SMALL, [{ op: "add", kind: "model", file: "processes\\order-to-cash.bpmn", below: "n_a" }]);
  assert.equal(elementsOf(out.text).n_order_to_cash_bpmn?.file, "processes/order-to-cash.bpmn", "the posix path");
  assert.deepEqual(out.report.notes, ['"processes\\order-to-cash.bpmn" resolved to processes/order-to-cash.bpmn']);
  const retarget = await apply(OVERVIEW, [
    { op: "set", id: "n_invoice_handling_bpmn", set: { file: "processes\\order-to-cash.storm" } },
  ]);
  assert.equal(elementsOf(retarget.text).n_invoice_handling_bpmn?.file, "processes/order-to-cash.storm");
  assert.deepEqual(retarget.report.changed, [
    'model node n_invoice_handling_bpmn: file "processes/order-to-cash.storm"',
  ]);
  assert.deepEqual(retarget.ids.changed, ["n_invoice_handling_bpmn"], "the node keeps its id");

  const twice: KitSubject = {
    ...SUBJECT,
    refs: {
      models: [
        { path: "processes/Order.bpmn", notation: "bpmn", id: "Order" },
        { path: "processes/order.bpmn", notation: "bpmn", id: "order" },
      ],
      modelsFolder: "processes",
    },
  };
  const two = await refusal(SMALL, [{ op: "add", kind: "model", file: "processes\\order.bpmn" }], twice);
  assert.equal(two.code, "board-edit/not-a-model");
  assert.equal(
    two.message,
    'op 0 (add): "processes\\order.bpmn" matches 2 models of this repository; name one by its path: ' +
      "processes/Order.bpmn, processes/order.bpmn",
  );
  const none = await refusal(SMALL, [{ op: "add", kind: "model", file: "processes\\nowhere.bpmn" }]);
  assert.equal(none.code, "board-edit/not-a-model");

  // without the repository's models (a host that has none to hand): the path alone, its slashes turned
  const bare: KitSubject = { ...SUBJECT, refs: undefined };
  const lexical = await apply(SMALL, [{ op: "add", kind: "model", file: "processes\\x.bpmn" }], bare);
  assert.equal(elementsOf(lexical.text).n_x_bpmn?.file, "processes/x.bpmn");
  assert.deepEqual(lexical.report.notes, ['"processes\\x.bpmn" resolved to processes/x.bpmn']);
  // a path alone names no place outside the repository: absolute, a drive, or climbing out
  for (const file of ["/srv/processes/x.bpmn", "C:/processes/x.bpmn", "processes/../../x.bpmn", "../x.bpmn"]) {
    const outside = await refusal(SMALL, [{ op: "add", kind: "model", file }], bare);
    assert.equal(outside.code, "board-edit/not-a-model", file);
    assert.equal(outside.message, `op 0 (add): "${file}" is not a model file of a registered notation`);
  }
});

test("group, ungroup and remove keep every member where it is on the board", async () => {
  const before = (id: string) => absolute(NESTED, id);
  const removed = await apply(NESTED, [{ op: "remove", ids: ["n_inner"] }]);
  assert.deepEqual(removed.report.removed, ['group n_inner "Inner"']);
  assert.deepEqual(removed.report.format, ["took n_deep out of n_inner, where it was"]);
  assert.equal(elementsOf(removed.text).n_deep?.parent, "n_outer", "n_deep now lies in n_outer");
  assert.deepEqual(absolute(removed.text, "n_deep"), before("n_deep"), "n_deep where it was");

  const ungrouped = await apply(NESTED, [{ op: "ungroup", id: "n_outer" }]);
  assert.deepEqual(ungrouped.report.removed, ['group n_outer "Outer"']);
  assert.deepEqual(ungrouped.report.format, ["took n_inner out of n_outer, where it was"]);
  assert.equal(elementsOf(ungrouped.text).n_inner?.parent, undefined, "n_inner on the board");
  for (const id of ["n_inner", "n_deep"]) assert.deepEqual(absolute(ungrouped.text, id), before(id), `${id} kept`);

  const grouped = await apply(NESTED, [{ op: "group", ids: ["n_free"], name: "Free", as: "$free" }]);
  assert.deepEqual(grouped.report.created, ['group n_group_free "Free" around 1 node']);
  assert.deepEqual(grouped.report.format, ["put n_free into n_group_free, where it was"]);
  const e = elementsOf(grouped.text);
  assert.deepEqual(
    [e.n_group_free?.x, e.n_group_free?.y, e.n_group_free?.width, e.n_group_free?.height],
    [1068, -64, 344, 256],
    "padding 32 at the sides and below, 64 on top",
  );
  assert.ok((e.n_group_free?.z as string) < "1", "the new group behind everything");
  assert.deepEqual(absolute(grouped.text, "n_free"), before("n_free"), "n_free where it was");

  const blocked = await refusal(OVERVIEW, [
    { op: "group", ids: ["n_order_to_cash_event_storming", "n_note_ask_finance_about_the"], name: "All" },
  ]);
  assert.equal(blocked.code, "board-edit/no-room", "non-members where the group would go");
  assert.equal(
    blocked.message,
    "op 0 (group): where the group goes lie n_3f9c1a7b2d4e5, n_group_order, n_invoice_handling_bpmn; name them " +
      "in ids too, or move them first",
  );
});

test("a new member grows its group, and the group pushes its neighbours out of its way", async () => {
  const text = board({
    n_g: group("G", 0, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g" }),
    n_right: note(720, 0, "Right"),
    n_below: note(0, 500, "Below"),
  });
  const out = await apply(text, [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "n_g" }]);
  assert.deepEqual(out.report.format, [
    "placed n_order_to_cash_bpmn in n_g, in its next cell",
    "grew n_g to hold n_order_to_cash_bpmn",
    "moved n_below down to make room for n_g",
    "moved n_right right to make room for n_g",
  ]);
  const e = elementsOf(out.text);
  assert.deepEqual([e.n_order_to_cash_bpmn?.x, e.n_order_to_cash_bpmn?.y], [344, 64], "right of the member");
  assert.deepEqual([e.n_g?.width, e.n_g?.height], [1176, 636], "the group holds it");
  assert.deepEqual([e.n_below?.x, e.n_below?.y], [0, 668], "below the grown group");
  assert.deepEqual([e.n_right?.x, e.n_right?.y], [1208, 0], "right of the grown group");

  // a row of more notes than one change pushes: refused for the node that began the cascade, not a pushed note
  const row = Object.fromEntries(
    Array.from({ length: 2_100 }, (_, i) => [
      `n_row_${String(i).padStart(4, "0")}`,
      note(650 + i * 290, 0, `Row ${i}`),
    ]),
  );
  const packed = board({ n_g: group("G", 0, 0, 640, 420), n_m: note(32, 64, "Member", { parent: "n_g" }), ...row });
  const pushed = await refusal(packed, [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "n_g" }]);
  assert.equal(pushed.code, "board-edit/no-room");
  assert.equal(
    pushed.message,
    "op 0 (add): no room for n_g: making room for it would push more than 2,000 nodes aside; move nodes apart first",
  );
  assert.deepEqual(
    (pushed.details as { ids?: string[] }).ids,
    ["n_g"],
    "the group that grew, which the caller can move",
  );
});

test("a group that grows and pushes a neighbour answers at once beside a note of a negative height and a huge width", () => {
  // in a child process the test stops: the push's grid of siblings once walked the columns of such a note's cells one
  // by one, each of them with no row (a board file may hold the note, the strict reader takes any finite size)
  const text = board({
    n_g: group("G", 0, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g" }),
    n_right: note(720, 0, "Right"),
    n_flat: note(0, 2_000, "Flat", { width: 1e15, height: -600 }),
  });
  const ops = [
    { op: "add", kind: "note", text: "Third", in: "n_g" },
    { op: "add", kind: "note", text: "Fourth", in: "n_g" },
  ];
  const engines = JSON.stringify(new URL("../src/engines.ts", import.meta.url).href);
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
      const { ENGINES } = await import(${engines});
      const ctx = { path: ${JSON.stringify(PATH)}, words: ${JSON.stringify(KIT_WORDS)} };
      const out = await ENGINES.board.apply(${JSON.stringify(text)}, ${JSON.stringify(ops)}, ctx);
      process.stderr.write(JSON.stringify(out.report.format));
      `,
    ],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(child.signal, null, "the child answered within 20 s");
  assert.equal(child.status, 0, `the child ran to its end: ${child.stderr}`);
  assert.deepEqual(JSON.parse(child.stderr.trimEnd().split("\n").at(-1)!), [
    "placed n_note_third in n_g, in its next cell",
    "grew n_g to hold n_note_third",
    "placed n_note_fourth in n_g, in its next cell",
    "grew n_g to hold n_note_fourth",
    "moved n_right right to make room for n_g",
  ]);
});

test("a neighbour hint in a group keeps out of its padding; near takes the first side free: right, below, left, above", async () => {
  // a group grows right and down only: left of or above its first member lies its padding, no room
  const grouped = board({ n_g: group("G", 0, 0, 640, 420), n_m: note(32, 64, "Member", { parent: "n_g" }) });
  for (const side of ["leftOf", "above"] as const) {
    const e = await refusal(grouped, [{ op: "add", kind: "note", text: "Pad", [side]: "n_m" }]);
    assert.equal(e.code, "board-edit/no-room", `${side}: the padding is no room`);
    assert.equal(
      e.message,
      `op 0 (add): no room ${side === "leftOf" ? "left of" : "above"} n_m; send instead ` +
        '{"op":"add","kind":"note","text":"Pad","rightOf":"n_m"}',
    );
  }

  // each side taken as it is in turn, by a note 80 beyond the anchor
  const blockers: Record<string, Attrs> = {
    n_r: note(1360, 1000, "Right"),
    n_b: note(1000, 1240, "Below"),
    n_l: note(640, 1000, "Left"),
    n_t: note(1000, 760, "Top"),
  };
  const expected = [
    "right of it",
    "below it",
    "left of it",
    "above it",
    "right of it, further along where it was free",
  ];
  for (const [i, words] of expected.entries()) {
    const taken = Object.fromEntries(Object.entries(blockers).slice(0, i));
    const out = await apply(board({ n_a: note(1000, 1000, "A"), ...taken }), [
      { op: "add", kind: "note", text: "Close", near: "n_a" },
    ]);
    assert.equal(out.report.format?.[0], `placed n_note_close near n_a, ${words}`, `${i} sides taken`);
  }
});

test("a moved group turns its members' arrows; color plain stores none and removes a stored one", async () => {
  // n_m's arrow leaves left for n_t; with its group below n_t it faces up
  const text = board({
    n_t: note(0, 0, "Target"),
    n_g: group("G", 600, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g" }),
    e_m_t: arrow("n_m", "n_t", { sourceHandle: "left", targetHandle: "right" }),
  });
  const moved = await apply(text, [{ op: "move", ids: ["n_g"], below: "n_t" }]);
  assert.deepEqual(moved.report.format, ["moved n_g below n_t", "turned e_m_t to face its ends: top to bottom"]);
  const e = elementsOf(moved.text).e_m_t!;
  assert.deepEqual([e.sourceHandle, e.targetHandle], ["top", "bottom"]);

  const colored = board({ n_a: note(0, 0, "A", { color: "amber" }) });
  const plain = await apply(colored, [
    { op: "set", id: "n_a", set: { color: "plain" } },
    { op: "add", kind: "note", text: "Plain", set: { color: "plain" } },
  ]);
  assert.deepEqual(plain.report.changed, ["note n_a: color plain"]);
  const after = elementsOf(plain.text);
  assert.ok(!("color" in after.n_a!), "set color plain removes the key");
  assert.ok(!("color" in after.n_note_plain!), "add with color plain stores none");
});

test("a move that leaves a node where it is changes nothing and says only that", async () => {
  // on overview.board the group stands above the Event Storming model, left of the note: where these hints put it
  for (const ops of [
    [{ op: "move", ids: ["n_group_order"], above: "n_order_to_cash_event_storming" }],
    [{ op: "move", ids: ["n_group_order"], leftOf: "n_note_ask_finance_about_the" }],
    [{ op: "move", ids: ["n_group_order"], near: "n_note_ask_finance_about_the" }],
  ]) {
    const out = await apply(OVERVIEW, ops);
    assert.equal(out.unchanged, true, `${JSON.stringify(ops[0])}: nothing changed`);
    assert.equal(out.report.format, undefined, `${JSON.stringify(ops[0])}: and no drawing line`);
  }
  // a member moved to the next cell of the group it is in, where it stands
  const grouped = board({ n_g: group("G", 0, 0, 640, 420), n_m: note(32, 64, "Member", { parent: "n_g" }) });
  const stays = await apply(grouped, [{ op: "move", ids: ["n_m"], in: "n_g" }]);
  assert.equal(stays.unchanged, true, "in its own group's next cell: nothing changed");
  assert.equal(stays.report.format, undefined, "in its own group's next cell: no drawing line");
});

test("a move goes next to its neighbour or is refused naming what lies there, never a few points along", async () => {
  const refused = async (text: string, ops: Ops, message: string): Promise<void> => {
    const e = await refusal(text, ops);
    assert.equal(e.code, "board-edit/no-room", `${JSON.stringify(ops[0])}: the code`);
    assert.equal(e.message, message, `${JSON.stringify(ops[0])}: what it says`);
  };
  // n_c lies below n_a, n_b below it already: the move cannot put n_b next to n_a
  await refused(
    board({ n_a: note(0, 0, "A"), n_c: note(0, 240, "C"), n_b: note(0, 500, "B") }),
    [{ op: "move", ids: ["n_b"], below: "n_a" }],
    'op 0 (move): n_c lies below n_a, where n_b would go; send instead {"op":"move","ids":["n_b"],"rightOf":"n_a"}',
  );
  await refused(
    board({ n_a: note(0, 0, "A"), n_c: note(360, 0, "C"), n_b: note(360, 210, "B") }),
    [{ op: "move", ids: ["n_b"], rightOf: "n_a" }],
    'op 0 (move): n_c lies right of n_a, where n_b would go; send instead {"op":"move","ids":["n_b"],"below":"n_a"}',
  );
  // near: no side free as it is, and a sweep would put n_b past what lies there
  const ringed = board({
    n_a: note(0, 0, "A"),
    n_r: note(360, 0, "R"),
    n_d: note(0, 240, "D"),
    n_l: note(-360, 0, "L"),
    n_u: note(0, -240, "U"),
    n_b: note(2000, 2000, "B"),
  });
  await refused(
    ringed,
    [{ op: "move", ids: ["n_b"], near: "n_a" }],
    "op 0 (move): no room near n_a; move a neighbour first, or name another one",
  );
  // an add still finds room further along, and says so
  const added = await apply(ringed, [{ op: "add", kind: "note", text: "New", below: "n_a" }]);
  assert.deepEqual(added.report.format, ["placed n_note_new below n_a, further along where it was free"]);

  // several nodes line up: the first next to the neighbour, each next one next to the one before
  const far = { n_a: note(0, 0, "A"), n_b: note(2000, 2000, "B"), n_c: note(3000, 3000, "C") };
  const row = await apply(board(far), [{ op: "move", ids: ["n_b", "n_c"], below: "n_a" }]);
  assert.deepEqual(row.report.format, ["moved n_b below n_a", "moved n_c below n_b"]);
  const after = elementsOf(row.text);
  assert.deepEqual(
    ["n_b", "n_c"].map((id) => [after[id]!.x, after[id]!.y]),
    [
      [0, 240],
      [0, 480],
    ],
  );
  // one the line-up cannot put next to the one before is refused, naming what lies there
  await refused(
    board({ ...far, n_z: note(0, 480, "Z") }),
    [{ op: "move", ids: ["n_b", "n_c"], below: "n_a" }],
    "op 0 (move): n_z lies below n_b, where n_c would go; name another neighbour, or move it first",
  );
});

test("no placement, push, growth or tidy reaches past the board's bounds, nor writes a number the canvas would not draw", async () => {
  // a member of a hand-made board whose box sums past any number: a group grown for it would not be drawn
  const overflow = board({
    n_g: group("G", 0, 0, 640, 420),
    n_far: note(1e308, 64, "Far", { parent: "n_g", width: 1e308 }),
    n_near: note(32, 64, "Near", { parent: "n_g" }),
  });
  const grown = await refusal(overflow, { kind: "layout", mode: "tidy" });
  assert.equal(grown.code, "board-edit/no-room", "tidy: no group grown past the bounds");
  assert.equal(grown.message, "no room for n_g to grow inside the board's bounds; move nodes apart first");
  const cell = await refusal(overflow, [{ op: "add", kind: "note", text: "Next", in: "n_g" }]);
  assert.equal(cell.code, "board-edit/no-room", "add in: no cell past the bounds");
  assert.equal(cell.message, "op 0 (add): no room for n_note_next inside the board's bounds; move nodes apart first");

  // a note at the right edge of the bounds: right of it is out, below it is free
  const edge = board({ n_edge: note(999_500, 0, "Edge") });
  const right = await refusal(edge, [{ op: "add", kind: "note", text: "Beyond", rightOf: "n_edge" }]);
  assert.equal(right.code, "board-edit/no-room");
  assert.equal(
    right.message,
    'op 0 (add): no room right of n_edge; send instead {"op":"add","kind":"note","text":"Beyond","below":"n_edge"}',
  );
  const near = await apply(edge, [{ op: "add", kind: "note", text: "Close", near: "n_edge" }]);
  assert.deepEqual(near.report.format, ["placed n_note_close near n_edge, below it"], "near takes a side inside");
  const content = await refusal(edge, [{ op: "add", kind: "note", text: "Appended" }]);
  assert.equal(content.code, "board-edit/no-room", "right of the content lies past the bounds");
  assert.equal(
    content.message,
    "op 0 (add): no room for n_note_appended inside the board's bounds; move nodes apart first",
  );

  // a group that grows pushes a note at the edge past it
  const pushed = board({
    n_g: group("G", 998_800, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g" }),
    n_wall: note(999_500, 0, "Wall"),
  });
  const push = await refusal(pushed, [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "n_g" }]);
  assert.equal(push.code, "board-edit/no-room", "no push past the bounds");
  assert.equal(
    push.message,
    "op 0 (add): no room to push n_wall aside inside the board's bounds; move nodes apart first",
  );

  // tidy would hop a note off its overlap past the bounds
  const hop = board({ n_a: note(999_500, 0, "A"), n_b: note(999_600, 0, "B") });
  const tidied = await refusal(hop, { kind: "layout", mode: "tidy" });
  assert.equal(tidied.code, "board-edit/no-room", "no hop past the bounds");
  assert.equal(tidied.message, "no room to tidy n_b inside the board's bounds; move nodes apart first");

  // a member a hand-made group does not hold, carried along with it past the bounds
  const carried = board({
    n_g: group("G", 0, 0, 640, 420),
    n_m: note(999_000, 64, "Member", { parent: "n_g" }),
    n_a: note(2_000, 0, "Anchor"),
  });
  const carry = await refusal(carried, [{ op: "move", ids: ["n_g"], rightOf: "n_a" }]);
  assert.equal(carry.code, "board-edit/no-room", "no member carried past the bounds");
  assert.equal(carry.message, "no room for n_m inside the board's bounds; move nodes apart first");
});

test("layout: tidy separates siblings bottom-up and groups grow; repair turns arrows; redraw is no mode", async () => {
  const tidy = await layout(OVERLAPPING, "tidy");
  assert.deepEqual(tidy.report.format, [
    "moved n_d right, off its overlap with n_c",
    "grew n_g to hold its members",
    "moved n_b right, off its overlap with n_a",
    "turned e_ab to face its ends: right to left",
  ]);
  const e = elementsOf(tidy.text);
  assert.deepEqual([e.n_d?.x, e.n_d?.y], [344, 100]);
  assert.deepEqual([e.n_g?.width, e.n_g?.height], [812, 492]);
  assert.deepEqual([e.n_b?.x, e.n_b?.y], [312, 50]);
  const again = await layout(tidy.text, "tidy");
  assert.equal(again.unchanged, true, "tidy on a tidy board changes nothing");

  const repair = await layout(OVERLAPPING, "repair");
  assert.deepEqual(repair.report.format, ["turned e_ab to face its ends: right to left"]);
  assert.deepEqual(boxes(repair.text), boxes(OVERLAPPING), "repair moves no node");
  assert.equal((await layout(OVERVIEW, "repair")).report.format?.length, 1, "the overview's hand-drawn arrow");
  assert.deepEqual(boardEngine.layoutModes, ["tidy", "repair"], "no redraw (E22)");
  // repair turned e_ab, whose sides the file set: what describe_operations promises of repair says it may
  assert.match(
    catalogText(boardEngine, KIT_WORDS, catalogNamesOf("board")),
    /Layout modes \(layout_model\): tidy \([^)]*\); repair \(moves no node that has a place; [^)]*\bturns\b[^)]*\)\.$/,
    "describe_operations: repair's promise names the arrows it turns",
  );
});

test("arrows: handles on the facing sides, ifAbsent keeps an arrow, a moved end turns its arrow", async () => {
  const kept = await apply(SMALL, [{ op: "connect", source: "Ask finance", target: "n_b", ifAbsent: true, as: "$e" }]);
  assert.equal(kept.unchanged, true, "an arrow from n_a to n_b exists");
  assert.deepEqual(kept.report.notes, [
    '"Ask finance" resolved to n_a',
    "e_a_b already connects n_a to n_b; connect added none (ifAbsent)",
  ]);
  assert.deepEqual(kept.report.aliases, { $e: "e_a_b" });
  const second = await apply(SMALL, [{ op: "connect", source: "n_a", target: "n_b" }]);
  assert.deepEqual(second.ids.created, ["e_a_b_2"], "a second arrow, numbered");
  const moved = await apply(SMALL, [{ op: "move", ids: ["n_b"], below: "n_a" }]);
  assert.deepEqual(moved.report.format, ["moved n_b below n_a", "turned e_a_b to face its ends: bottom to top"]);
});

test("ids: from the file, the name and the first words; numbered on a collision or a name without a Latin letter", async () => {
  const out = await apply(SMALL, [
    { op: "add", kind: "note", text: "Ask finance about the limit today" },
    { op: "add", kind: "note", text: "Ask finance about the limit tomorrow" },
    { op: "add", kind: "note", text: "支払い" },
    { op: "add", kind: "group", name: "Order team" },
    { op: "add", kind: "model", file: "processes/order-to-cash.storm" },
    { op: "connect", source: "n_order_to_cash_event_storming", target: "n_b" },
  ]);
  assert.deepEqual(out.ids.created, [
    "n_note_ask_finance_about_the",
    "n_note_ask_finance_about_the_2",
    "n_note_1",
    "n_group_order_team",
    "n_order_to_cash_event_storming",
    "e_order_to_cash_event_storming_b",
  ]);
  const long = await apply(LONG_IDS, [{ op: "connect", source: LONG_A, target: LONG_B, as: "$e" }]);
  assert.deepEqual(long.ids.created, [`e_${"a".repeat(40)}_${"b".repeat(40)}`], "each end at most 40 characters");
  assert.ok(!JSON.stringify(long.report).includes(TAIL[0]!), "a long id shows only cut");
});

test("an id the outline cuts shows only as the outline shows it: removals, an existing arrow, a hint's refusal, growth", async () => {
  const shown: string[] = [];
  const answered = async (ops: Ops, text = LONG_GROUPED): Promise<Applied> => {
    const out = await apply(text, ops);
    shown.push(JSON.stringify(out.report));
    return out;
  };
  const refused = async (ops: Ops, text = LONG_GROUPED): Promise<AppError> => {
    const e = await refusal(text, ops);
    shown.push(`${e.message}\n${JSON.stringify(e.details ?? {})}`);
    return e;
  };
  const [g, m, w, ge, h] = [cut(LONG_G), cut(LONG_M), cut(LONG_W), cut(LONG_GE), cut(LONG_H)];

  for (const ops of [[{ op: "remove", ids: [LONG_G] }], [{ op: "ungroup", id: LONG_G }]] satisfies Ops[]) {
    const out = await answered(ops);
    assert.deepEqual(out.report.removed, [`group ${g} "Orders"`], `${ops[0]!.op}: the group, cut`);
    assert.deepEqual(out.report.format, [`took ${m} out of ${g}, where it was`], `${ops[0]!.op}: its member, cut`);
  }
  const member = await answered([{ op: "remove", ids: [LONG_M] }]);
  assert.deepEqual(member.report.removed, [`note ${m} "Take the order"`, `arrow ${ge}, with ${m}`]);
  const again = await answered([{ op: "connect", source: LONG_M, target: LONG_W, ifAbsent: true }]);
  assert.deepEqual(again.report.notes, [`${ge} already connects ${m} to ${w}; connect added none (ifAbsent)`]);
  // right of the edge note is free, but an op naming an id the line cuts is not one to send
  for (const [ops, verb] of [
    [[{ op: "add", kind: "note", text: "Beyond", leftOf: LONG_W }], "add"],
    [[{ op: "move", ids: [LONG_M], leftOf: LONG_W }], "move"],
  ] satisfies [Ops, string][]) {
    const e = await refused(ops);
    assert.equal(e.code, "board-edit/no-room");
    assert.equal(e.message, `op 0 (${verb}): no room left of ${w}; move a neighbour first, or name another one`);
    assert.equal((e.details as { send?: unknown }).send, undefined, `${verb}: no op to send`);
  }
  const grow = await refused([{ op: "add", kind: "note", text: "Next", in: LONG_H }]);
  assert.equal(grow.message, `op 0 (add): no room for ${h} to grow inside the board's bounds; move nodes apart first`);
  const row = Object.fromEntries(
    Array.from({ length: 2_100 }, (_, i) => [
      `n_row_${String(i).padStart(4, "0")}`,
      note(650 + i * 290, 0, `Row ${i}`),
    ]),
  );
  const packed = board({
    [LONG_G]: group("Orders", 0, 0, 640, 420),
    [LONG_M]: note(32, 64, "Take the order", { parent: LONG_G }),
    ...row,
  });
  const pushed = await refused(
    [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: LONG_G }],
    packed,
  );
  assert.equal(
    pushed.message,
    `op 0 (add): no room for ${g}: making room for it would push more than 2,000 nodes aside; move nodes apart first`,
  );
  for (const [i, text] of shown.entries()) {
    for (const c of GROUPED_TAIL)
      assert.ok(!text.includes(c.slice(0, 8)), `answer ${i}: no part of an id the outline hides`);
  }
});

test("K13 timings: one gated attempt near the cap, by what it runs, the costly placements and layouts included", async (t) => {
  const grid = largeBoard();
  // an anchor in the grid's last full row with a note below it: its slot below is free only past that note
  const lastFull = Math.floor(gridNotes(grid) / ROW) - 1;
  const anchor = `n_${String((lastFull - 1) * ROW).padStart(8, "0")}`;
  const tasks: [string, () => string, GateTask][] = [
    ["a title", largeBoard, { kind: "apply", ops: [{ op: "title", name: "Large" }] }],
    ["a note and an arrow", largeBoard, { kind: "apply", ops: LARGE_OPS }],
    [
      "a note beside one, swept past its neighbour to a free slot",
      largeBoard,
      { kind: "apply", ops: [{ op: "add", kind: "note", text: "Beside", below: anchor }] },
    ],
    [
      "a model in a group that grows into a packed row (pushes up to the budget)",
      largePackedRow,
      { kind: "apply", ops: [{ op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "n_g" }] },
    ],
    ["ungroup a group of every note", largeGroup, { kind: "apply", ops: [{ op: "ungroup", id: "n_all" }] }],
    [
      "group the grid's first ten rows (2,000 notes)",
      largeBoard,
      { kind: "apply", ops: [{ op: "group", ids: gridIds(0, 10 * ROW, 1), name: "Rows" }] },
    ],
    [
      "remove 2,000 notes in one op",
      largeBoard,
      { kind: "apply", ops: [{ op: "remove", ids: gridIds(0, 2_000, 10) }] },
    ],
    ["tidy, nothing overlaps", largeBoard, { kind: "layout", mode: "tidy" }],
    [
      "tidy, every second note overlaps the one before (half the notes move)",
      () => large({ column: (c) => Math.floor(c / 2) * 720 + (c % 2) * 200 }),
      { kind: "layout", mode: "tidy" },
    ],
    ["tidy, a pile of 8,000 notes on one spot (hops up to the budget)", largePile, { kind: "layout", mode: "tidy" }],
    ["repair", largeBoard, { kind: "layout", mode: "repair" }],
  ];
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const slow: string[] = [];
  for (const [what, text, task] of tasks) {
    const input = text();
    assert.ok(Buffer.byteLength(input) <= KIT_MAX_DOC_BYTES, `${what}: the board fits the size cap`);
    // the gate runs the engine inline, on this thread, and each run reads the text anew
    const timing = await kitTimed(bound, async () => {
      try {
        await gate(SUBJECT, input, task, "warn");
        return "answered";
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
        return `refused ${e.code}`;
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)} (${timing.out})`);
    if (timing.ms >= bound) slow.push(`${what}: ${kitTook(timing)}`);
  }
  assert.deepEqual(slow, [], `every attempt under ${bound} ms`);
});

/**
 * K13 on notes far larger than the cells of the kit's RectIndex
 * (docs/local-designiq-phase-2.md, section 5, "Tidy near the cap"): a board
 * near the cap of notes of 9,000 by 9,000 (wider and taller than the 16 by 16
 * cells of 512 the index files a box under in its finest grid), 10,000 apart in
 * rows of 198 across the board's bounds, none overlapping. Tidy asks the index
 * once a note and moves none, so the gated attempt answers the board unchanged
 * and never reaches the validator: it is timed as the attempts above, under
 * G9's 2 s, not the board's K13 bound (which leaves room for the validator).
 * Before the index had a grid for large boxes, each such note was checked on
 * every query and each query checked every note kept: 18.4 to 21.0 s gated on a
 * loaded 12-core VM.
 */
test("K13: tidy near the cap on notes far larger than the index's cells, none overlapping", async (t) => {
  const bound = kitBoundOn(KIT_BOUND_MS);
  const ROW_OF_LARGE = 198;
  const notes = Object.fromEntries(
    Array.from({ length: ROW_OF_LARGE * ROW_OF_LARGE }, (_, i): [string, Attrs] => {
      const n = String(i).padStart(8, "0");
      const [x, y] = [-990_000 + (i % ROW_OF_LARGE) * 10_000, -990_000 + Math.floor(i / ROW_OF_LARGE) * 10_000];
      return [
        `n_${n}`,
        note(x, y, `Note ${n} of the large board, far larger than a cell of the kit's index.`, {
          width: 9_000,
          height: 9_000,
        }),
      ];
    }),
  );
  const text = board(notes);
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  t.diagnostic(
    `K13 ${process.platform}: tidy on ${bytes} bytes of ${Object.keys(notes).length} notes of 9,000 by 9,000: ` +
      `${kitTook(timing)} (G9 here: under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no note overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

/**
 * Tidy on notes that lie under the same cells of the kit's RectIndex without
 * overlapping: 5,000 notes of 2,000,000 by 1 across the board's bounds, stacked
 * 2 apart, each under 245 cells of 8,192 that the others lie under too. A query
 * for the next one costs a scan of the notes kept at most: when it walked those
 * cells it met each of them 245 times, and the gated attempt took 19 to 35 s on
 * a loaded 12-core VM (0.7 s with the index before it had coarser grids, which
 * scanned every such note).
 */
test("tidy on thin notes stacked closer than the index's cells: a query costs a scan at most", async (t) => {
  const bound = kitBoundOn(KIT_BOUND_MS);
  const COUNT = 5_000;
  const notes = Object.fromEntries(
    Array.from({ length: COUNT }, (_, i): [string, Attrs] => {
      const n = String(i).padStart(8, "0");
      return [`n_${n}`, note(-1_000_000, -1_000_000 + i * 2, `Note ${n}`, { width: 2_000_000, height: 1 })];
    }),
  );
  const text = board(notes);
  const bytes = Buffer.byteLength(text, "utf8");
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  t.diagnostic(
    `${process.platform}: tidy on ${bytes} bytes of ${COUNT} notes of 2,000,000 by 1, 2 apart: ${kitTook(timing)} ` +
      `(under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no note overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/board/", import.meta.url);
/** the files of engine-out the two tests below write: the examples' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.board$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.board$/;

/** `expected` is in engine-out, current, and no other file `files` matches (DESIGNIQ_ENGINE_OUT=write writes them) */
function heldCurrent(files: RegExp, expected: ReadonlyMap<string, string>, what: string): void {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (files.test(name)) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => files.test(name))
      .sort(),
    [...expected.keys()].sort(),
    `one file per ${what}, no other`,
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
}

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  const expected = new Map<string, string>();
  for (const [i, ex] of boardEngine.catalog.examples.entries()) {
    const target =
      ex.on === "template" ? templateFor("board", "kit", "Kit")! : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await apply(target, ex.ops);
    expected.set(`example-${i}.board`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/** five notes on one spot: tidy moves four of them off it, one after another */
const PILE = board(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`n_${i}`, note(0, 0, `Note ${i}`)])));

/** the layouts whose output apps/web's browser test imports into the board: each mode on boards it changes */
const LAYOUTS: readonly { name: string; mode: "tidy" | "repair"; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "pile", mode: "tidy", text: PILE },
  { name: "overlapping", mode: "repair", text: OVERLAPPING },
  { name: "overview", mode: "repair", text: OVERVIEW },
];

test("the engine's output of every layout mode is in engine-out, current", async () => {
  assert.deepEqual(
    [...new Set(LAYOUTS.map((l) => l.mode))].sort(),
    [...boardEngine.layoutModes].sort(),
    "every layout mode of the engine",
  );
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the board`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, grows or turns something`);
    expected.set(`${l.mode}-${l.name}.board`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the two tests above do not write and hold current");
});
