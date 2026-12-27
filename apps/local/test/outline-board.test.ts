/**
 * The Board's outline, byte for byte (ADR 0011, S1): the whole OutlineResult of outline() in every
 * view that applies to a board (overview, also cut to a small budget; element on a model node, a
 * note, a group, an image and an arrow; around, scope and find), on the shipped overview board, on a
 * workshop board (groups in groups, a board shown on it, a Markdown document, a node of an unknown
 * type, texts past the cut) and on boards the strict reader refuses, whose overview ends in
 * designIQ's sentence about the save; and the NotationOutline each board becomes, which every view
 * draws from (BoardOutline, and boardModel, which adds that sentence). outline-views matches lines
 * and parts of lines; these goldens hold the whole answer, so a move of the reading cannot change a
 * byte unnoticed.
 *
 * One golden per case in test/fixtures/outline-out/board/, written as JSON.stringify(x, null, 2) and
 * a line break: DESIGNIQ_OUTLINE_OUT=write rewrites them. Their names carry no notation extension,
 * and prettier leaves them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";

import { boardModel } from "../src/domain/outline/graph-notations.ts";
import { outline } from "../src/domain/outline/index.ts";
import type { OutlineView } from "../src/domain/outline/types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const GOLDEN = join(import.meta.dirname, "fixtures", "outline-out", "board");
const WRITE = process.env.DESIGNIQ_OUTLINE_OUT === "write";

const HEADER = `{"format":"structured-model","meta":{"title":"Workshop","version":1},"version":1}`;

const board = (...lines: readonly (string | object)[]): string =>
  `${lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n")}\n`;

/** the boards, by name */
const BOARDS: Readonly<Record<string, string>> = {
  overview: readFileSync(join(REPO, "packages/notations/test/fixtures/overview.board"), "utf8"),
  workshop: board(
    HEADER,
    { id: "g_zone", kind: "node", type: "group", text: "Sales" },
    { id: "g_inner", kind: "node", type: "group", text: "Orders", parent: "g_zone" },
    { id: "g_bare", kind: "node", type: "group", parent: "g_inner" },
    { id: "n_order", kind: "node", type: "model", file: "processes/order-to-cash.bpmn", parent: "g_inner" },
    {
      id: "n_limit",
      kind: "node",
      type: "model",
      file: `processes/${"credit-".repeat(30)}limit.dmn`,
      parent: "g_inner",
    },
    { id: "n_retro", kind: "node", type: "model", file: "processes/retro.board", parent: "g_zone" },
    { id: "n_guide", kind: "node", type: "model", file: "docs/guide.md" },
    { id: "n_readme", kind: "node", type: "model", file: "readme.txt" },
    { id: "n_sketch", kind: "node", type: "image", file: "assets/sketch.svg", parent: "g_gone" },
    { id: "n_note", kind: "node", type: "text", text: "\n## Open questions\n\n- one\n- two", parent: "g_zone" },
    { id: "n_long", kind: "node", type: "text", text: "Ask finance about the limit. ".repeat(50) },
    { id: "n_sticker", kind: "node", type: "sticker", text: "A type no build knows" },
    { id: "e_1", kind: "edge", source: "n_order", target: "n_limit", label: "decides" },
    { id: "e_2", kind: "edge", source: "n_limit", target: "n_note" },
    { id: "e_3", kind: "edge", source: "n_note", target: "n_gone", label: "became ".repeat(30) },
    { id: "e_4", kind: "edge", source: "n_order" },
  ),
  empty: "",
  // the strict reader stops at line 3; what the outline shows is the total decode's
  broken: board(HEADER, { id: "n_note", kind: "node", type: "text", text: "Kept" }, '{"id":"n_cut","kind":"node"', {
    id: "n_order",
    kind: "node",
    type: "model",
    file: "processes/order-to-cash.bpmn",
  }),
  // refused as a whole: the reader's reason names no line
  headless: board({ id: "n_note", kind: "node", type: "text", text: "No header above" }),
};

interface Case {
  readonly name: string;
  readonly board: string;
  readonly view: OutlineView;
  readonly budget?: number;
}

const CASES: readonly Case[] = [
  { name: "overview.overview", board: "overview", view: { kind: "overview" } },
  { name: "overview.overview-600", board: "overview", view: { kind: "overview" }, budget: 600 },
  { name: "overview.element-model", board: "overview", view: { kind: "element", id: "n_order_to_cash_bpmn" } },
  { name: "overview.element-note", board: "overview", view: { kind: "element", id: "n_note_ask_finance_about_the" } },
  { name: "overview.element-group", board: "overview", view: { kind: "element", id: "n_group_order" } },
  { name: "overview.element-group-by-name", board: "overview", view: { kind: "element", id: "order" } },
  { name: "overview.element-image", board: "overview", view: { kind: "element", id: "n_3f9c1a7b2d4e5" } },
  { name: "overview.element-arrow", board: "overview", view: { kind: "element", id: "e_8a1b2c3d4e5f6" } },
  { name: "overview.around", board: "overview", view: { kind: "around", id: "n_order_to_cash_bpmn" } },
  { name: "overview.around-2", board: "overview", view: { kind: "around", id: "n_invoice_handling_bpmn", depth: 2 } },
  { name: "overview.scope", board: "overview", view: { kind: "scope", id: "n_group_order" } },
  { name: "overview.find", board: "overview", view: { kind: "find", text: "order-to-cash" } },
  { name: "overview.unknown", board: "overview", view: { kind: "element", id: "n_order_to_cash" } },
  { name: "overview.rules", board: "overview", view: { kind: "rules" } },
  { name: "workshop.overview", board: "workshop", view: { kind: "overview" } },
  { name: "workshop.overview-600", board: "workshop", view: { kind: "overview" }, budget: 600 },
  { name: "workshop.element-model", board: "workshop", view: { kind: "element", id: "n_limit" } },
  { name: "workshop.element-board", board: "workshop", view: { kind: "element", id: "n_retro" } },
  { name: "workshop.element-note", board: "workshop", view: { kind: "element", id: "n_long" } },
  { name: "workshop.element-group", board: "workshop", view: { kind: "element", id: "g_inner" } },
  { name: "workshop.element-other", board: "workshop", view: { kind: "element", id: "n_sticker" } },
  { name: "workshop.element-arrow", board: "workshop", view: { kind: "element", id: "e_3" } },
  { name: "workshop.around", board: "workshop", view: { kind: "around", id: "n_limit" } },
  { name: "workshop.around-3", board: "workshop", view: { kind: "around", id: "n_order", depth: 3 } },
  { name: "workshop.scope", board: "workshop", view: { kind: "scope", id: "g_zone" } },
  { name: "workshop.scope-empty", board: "workshop", view: { kind: "scope", id: "g_bare" } },
  { name: "workshop.find", board: "workshop", view: { kind: "find", text: "bpmn" } },
  { name: "workshop.find-type", board: "workshop", view: { kind: "find", text: "note" } },
  { name: "empty.overview", board: "empty", view: { kind: "overview" } },
  { name: "broken.overview", board: "broken", view: { kind: "overview" } },
  { name: "broken.element", board: "broken", view: { kind: "element", id: "n_order" } },
  { name: "broken.find", board: "broken", view: { kind: "find", text: "n_" } },
  { name: "headless.overview", board: "headless", view: { kind: "overview" } },
];

/** each board's NotationOutline is a golden of its own, with what outline() says of its strict read */
const MODELS: ReadonlyMap<string, string | undefined> = new Map([
  ["overview", undefined],
  ["workshop", undefined],
  ["empty", undefined],
  ["broken", "line 3"],
  ["headless", "line 1"],
]);

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("the Board's outline in every view and its NotationOutline are their goldens (DESIGNIQ_OUTLINE_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const c of CASES) {
    const result = outline({
      notation: "board",
      path: `boards/${c.board}.board`,
      text: BOARDS[c.board]!,
      view: c.view,
      ...(c.budget === undefined ? {} : { budget: c.budget }),
    });
    expected.set(`${c.name}.json`, json(result));
  }
  for (const [name, strictProblem] of MODELS) {
    const graph = extractModelGraph("board", BOARDS[name]!) as ModelGraph;
    expected.set(`${name}.model.json`, json(boardModel(graph, strictProblem)));
  }
  if (WRITE) {
    mkdirSync(GOLDEN, { recursive: true });
    for (const name of readdirSync(GOLDEN)) rmSync(join(GOLDEN, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN).sort(), [...expected.keys()].sort(), "one golden per case");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN, name), "utf8"), text, `${name} is current (DESIGNIQ_OUTLINE_OUT=write)`);
  }
});
