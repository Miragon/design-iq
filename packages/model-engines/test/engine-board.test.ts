/**
 * The Board engine (src/board/, docs/local-designiq-phase-2.md 4.2) run directly,
 * as Miragon/modeler-suite will run it (ADR 0011, S1), made with a rule for a
 * model's file of its own (engine-board-fixtures.ts FILES) and handed the listed
 * models of a repository (EngineContext.refs), as designIQ local's store hands
 * them: the golden report of 4.2's group with two models, what the strict reader
 * does with a CRLF board, every refusal code in words, each an EngineRefusal by
 * its code, category and details, the strict reader after every op and every
 * layout mode, the backslash rule for a file, groups that keep their members'
 * place, a group that grows and makes room, tidy with its budget, repair and the
 * redraw E22 refuses, the bounds, the ids; and the browser round trip's inputs: the
 * engine's output for every catalog example (example-N.board) and of each layout
 * mode on boards it changes (tidy-*, repair-*) in
 * test/fixtures/engine-out/board/, which this file holds current
 * (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts imports into the board.
 *
 * It imports nothing of designIQ (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What designIQ's host adds around the engine, the gate (its strict reader and
 * the validator's findings, lint), the AppError `board-edit/<code>` a refusal
 * becomes, the catalog text, the change loop and the worker, is
 * engine-kit-board.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { absoluteBoxes, encodeBoard, parseBoardText, projectBoard } from "@miragon/board-schema-model";
import type { EngineOutput, EngineRefusal, RefusalCategory } from "@miragon/modeler-operations";
import { cut } from "@miragon/modeler-operations";
import { DirectEngineRun, KIT_WORDS, type Ops } from "@miragon/modeler-operations/conformance";

import {
  arrow,
  type Attrs,
  BOARD,
  board,
  boxes,
  BROKEN,
  elementsOf,
  engine,
  FIXTURES,
  group,
  GROUPED_TAIL,
  LONG_A,
  LONG_B,
  LONG_G,
  LONG_GE,
  LONG_GROUPED,
  LONG_H,
  LONG_IDS,
  LONG_M,
  LONG_W,
  NESTED,
  note,
  OVERLAPPING,
  OVERVIEW,
  PATH,
  SMALL,
  snapshot,
  TAIL,
  TEMPLATE,
  UNREADABLES,
  WALLED,
} from "./engine-board-fixtures.ts";

/** the EngineRefusal a batch, or a layout mode, is refused with */
const refusal = (
  text: string,
  task: Ops | { kind: "layout"; mode: "tidy" | "repair" | "redraw" },
): Promise<EngineRefusal> => BOARD.refusal(text, task);

const apply = (text: string, ops: Ops): Promise<EngineOutput> => BOARD.apply(text, ops);
const layout = (text: string, mode: "tidy" | "repair"): Promise<EngineOutput> => BOARD.layout(text, mode);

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
  const cases: [string, string, Ops, string, RefusalCategory][] = [
    [
      "nested-board",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/overview.board" }],
      'op 0 (add): "processes/overview.board" is a board, and a board cannot be shown on a board',
      "model",
    ],
    [
      "cannot-show",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/guide.md" }],
      'op 0 (add): "processes/guide.md" is a Markdown document, which a board cannot show',
      "model",
    ],
    [
      "not-a-model",
      SMALL,
      [{ op: "add", kind: "model", file: "processes/order-to-csh.bpmn" }],
      'op 0 (add): "processes/order-to-csh.bpmn" is not a model of this repository; candidates: ' +
        "processes/order-to-cash.bpmn, processes/order-to-cash.storm, processes/conference.cm.json",
      "usage",
    ],
    [
      "not-a-model",
      SMALL,
      [{ op: "add", kind: "model", file: "notes.txt" }],
      'op 0 (add): "notes.txt" is not a model file of a registered notation',
      "usage",
    ],
    [
      "group-cycle",
      NESTED,
      [{ op: "move", ids: ["n_outer"], in: "n_inner" }],
      "op 0 (move): n_inner lies in n_outer; a group cannot go into itself or into a group it holds",
      "model",
    ],
    [
      "group-cycle",
      NESTED,
      [{ op: "move", ids: ["n_outer"], rightOf: "n_deep" }],
      "op 0 (move): n_deep lies in n_outer; a group cannot go into itself or into a group it holds",
      "model",
    ],
    [
      "unsupported",
      SMALL,
      [{ op: "add", kind: "image", file: "images/landscape.png" }],
      "op 0 (add): an image is not added with edit_model; an image on the board can be moved, grouped and removed",
      "usage",
    ],
    [
      "no-room",
      WALLED,
      [{ op: "add", kind: "note", text: "Squeezed", rightOf: "n_a" }],
      'op 0 (add): no room right of n_a; send instead {"op":"add","kind":"note","text":"Squeezed","below":"n_a"}',
      "model",
    ],
  ];
  for (const [code, text, ops, message, category] of cases) {
    const e = await refusal(text, ops);
    assert.equal(e.code, code, `${code}: the code`);
    assert.equal(e.message, message, `${code}: the message`);
    assert.equal(e.category, category, `${code}: the category`);
    assert.equal(e.details.op, 0, `${code}: the op`);
  }
  const redraw = await refusal(SMALL, { kind: "layout", mode: "redraw" });
  assert.equal(redraw.code, "unsupported", "redraw: E22 refuses it");
  assert.equal(
    redraw.message,
    "a board's arrangement is its author's: there is no redraw for a board; tidy removes overlaps and repair " +
      "turns arrows to the sides their ends face",
  );
  for (const unreadable of UNREADABLES) {
    const e = await refusal(unreadable.text, [{ op: "title", name: "x" }]);
    assert.equal(e.code, "parse", `${unreadable.name}: parse`);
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
    assert.equal(e.code, "usage", `${start}: usage`);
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
    assert.equal(e.code, "usage", `${message}: usage`);
    assert.equal(e.message, message);
  }
  // a group beside a node on the board, and a node into a group, are no nesting
  const beside = await apply(twoGroups, [{ op: "move", ids: ["n_g2"], below: "n_top" }]);
  assert.equal(elementsOf(beside.text).n_g2?.parent, undefined, "the group stays on the board");
  const into = await apply(twoGroups, [{ op: "move", ids: ["n_top"], in: "n_g2" }]);
  assert.equal(elementsOf(into.text).n_top?.parent, "n_g2", "a note goes into a group");
});

test("the board's strict reader takes every text the engine writes: after every op and every layout mode", async () => {
  /** the strict reader's reason a text does not read, or undefined (the canvas's, @miragon/board-schema-model) */
  const check = (text: string): string | undefined => {
    const parsed = parseBoardText(text);
    return parsed.ok ? undefined : parsed.reason;
  };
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

  const twice = new DirectEngineRun(engine, {
    ...BOARD.ctx,
    refs: {
      models: [
        { path: "processes/Order.bpmn", notation: "bpmn", id: "Order" },
        { path: "processes/order.bpmn", notation: "bpmn", id: "order" },
      ],
      modelsFolder: "processes",
    },
  });
  const two = await twice.refusal(SMALL, [{ op: "add", kind: "model", file: "processes\\order.bpmn" }]);
  assert.equal(two.code, "not-a-model");
  assert.equal(
    two.message,
    'op 0 (add): "processes\\order.bpmn" matches 2 models of this repository; name one by its path: ' +
      "processes/Order.bpmn, processes/order.bpmn",
  );
  const none = await refusal(SMALL, [{ op: "add", kind: "model", file: "processes\\nowhere.bpmn" }]);
  assert.equal(none.code, "not-a-model");

  // without the repository's models (a host that has none to hand): the path alone, its slashes turned
  const bare = new DirectEngineRun(engine, { path: PATH, words: KIT_WORDS });
  const lexical = await bare.apply(SMALL, [{ op: "add", kind: "model", file: "processes\\x.bpmn" }]);
  assert.equal(elementsOf(lexical.text).n_x_bpmn?.file, "processes/x.bpmn");
  assert.deepEqual(lexical.report.notes, ['"processes\\x.bpmn" resolved to processes/x.bpmn']);
  // a path alone names no place outside the repository: absolute, a drive, or climbing out
  for (const file of ["/srv/processes/x.bpmn", "C:/processes/x.bpmn", "processes/../../x.bpmn", "../x.bpmn"]) {
    const outside = await bare.refusal(SMALL, [{ op: "add", kind: "model", file }]);
    assert.equal(outside.code, "not-a-model", file);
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
  assert.equal(blocked.code, "no-room", "non-members where the group would go");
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
  assert.equal(pushed.code, "no-room");
  assert.equal(
    pushed.message,
    "op 0 (add): no room for n_g: making room for it would push more than 2,000 nodes aside; move nodes apart first",
  );
  assert.deepEqual(pushed.details.ids, ["n_g"], "the group that grew, which the caller can move");
});

test("a group that grows and pushes a neighbour answers at once beside a note of a negative height and a huge width", async () => {
  // the push's grid of siblings once walked the columns of such a note's cells one by one, each of them with no row (a
  // board file may hold the note, the strict reader takes any finite size): at this width that takes many seconds, and ends
  const text = board({
    n_g: group("G", 0, 0, 640, 420),
    n_m: note(32, 64, "Member", { parent: "n_g" }),
    n_right: note(720, 0, "Right"),
    n_flat: note(0, 2_000, "Flat", { width: 3e12, height: -600 }),
  });
  const ops = [
    { op: "add", kind: "note", text: "Third", in: "n_g" },
    { op: "add", kind: "note", text: "Fourth", in: "n_g" },
  ];
  const start = performance.now();
  const { report } = await engine.apply(text, ops, { path: PATH, words: KIT_WORDS });
  const took = performance.now() - start;
  assert.ok(took < 2_000, `the engine answered at once, not after ${Math.round(took)} ms`);
  assert.deepEqual(report.format, [
    "placed n_note_third in n_g, in its next cell",
    "grew n_g to hold n_note_third",
    "placed n_note_fourth in n_g, in its next cell",
    "grew n_g to hold n_note_fourth",
    "moved n_right right to make room for n_g",
  ]);
});

test("a push answers beside a note so far off that its place no longer counts on by one", async () => {
  // a relapse never ends: the run stops when its memory is full
  for (const far of [4.7e18, 1e19, -1e19, 1e308]) {
    for (const place of [{ x: far }, { y: far }]) {
      const text = board({
        n_g: group("G", 0, 0, 640, 420),
        n_m: note(32, 64, "Member", { parent: "n_g" }),
        n_right: note(720, 0, "Right"),
        n_far: note(0, 2_000, "Far", place),
      });
      const ops = [
        { op: "add", kind: "note", text: "Third", in: "n_g" },
        { op: "add", kind: "note", text: "Fourth", in: "n_g" },
      ];
      const { text: after, report } = await engine.apply(text, ops, { path: PATH, words: KIT_WORDS });
      assert.equal(report.format?.at(-1), "moved n_right right to make room for n_g", JSON.stringify(place));
      assert.deepEqual(elementsOf(after).n_far, elementsOf(text).n_far, "the note far off stays as it is");
    }
  }
});

test("a neighbour hint in a group keeps out of its padding; near takes the first side free: right, below, left, above", async () => {
  // a group grows right and down only: left of or above its first member lies its padding, no room
  const grouped = board({ n_g: group("G", 0, 0, 640, 420), n_m: note(32, 64, "Member", { parent: "n_g" }) });
  for (const side of ["leftOf", "above"] as const) {
    const e = await refusal(grouped, [{ op: "add", kind: "note", text: "Pad", [side]: "n_m" }]);
    assert.equal(e.code, "no-room", `${side}: the padding is no room`);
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
    assert.equal(e.code, "no-room", `${JSON.stringify(ops[0])}: the code`);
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
  assert.equal(grown.code, "no-room", "tidy: no group grown past the bounds");
  assert.equal(grown.message, "no room for n_g to grow inside the board's bounds; move nodes apart first");
  const cell = await refusal(overflow, [{ op: "add", kind: "note", text: "Next", in: "n_g" }]);
  assert.equal(cell.code, "no-room", "add in: no cell past the bounds");
  assert.equal(cell.message, "op 0 (add): no room for n_note_next inside the board's bounds; move nodes apart first");

  // a note at the right edge of the bounds: right of it is out, below it is free
  const edge = board({ n_edge: note(999_500, 0, "Edge") });
  const right = await refusal(edge, [{ op: "add", kind: "note", text: "Beyond", rightOf: "n_edge" }]);
  assert.equal(right.code, "no-room");
  assert.equal(
    right.message,
    'op 0 (add): no room right of n_edge; send instead {"op":"add","kind":"note","text":"Beyond","below":"n_edge"}',
  );
  const near = await apply(edge, [{ op: "add", kind: "note", text: "Close", near: "n_edge" }]);
  assert.deepEqual(near.report.format, ["placed n_note_close near n_edge, below it"], "near takes a side inside");
  const content = await refusal(edge, [{ op: "add", kind: "note", text: "Appended" }]);
  assert.equal(content.code, "no-room", "right of the content lies past the bounds");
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
  assert.equal(push.code, "no-room", "no push past the bounds");
  assert.equal(
    push.message,
    "op 0 (add): no room to push n_wall aside inside the board's bounds; move nodes apart first",
  );

  // tidy would hop a note off its overlap past the bounds
  const hop = board({ n_a: note(999_500, 0, "A"), n_b: note(999_600, 0, "B") });
  const tidied = await refusal(hop, { kind: "layout", mode: "tidy" });
  assert.equal(tidied.code, "no-room", "no hop past the bounds");
  assert.equal(tidied.message, "no room to tidy n_b inside the board's bounds; move nodes apart first");

  // a member a hand-made group does not hold, carried along with it past the bounds
  const carried = board({
    n_g: group("G", 0, 0, 640, 420),
    n_m: note(999_000, 64, "Member", { parent: "n_g" }),
    n_a: note(2_000, 0, "Anchor"),
  });
  const carry = await refusal(carried, [{ op: "move", ids: ["n_g"], rightOf: "n_a" }]);
  assert.equal(carry.code, "no-room", "no member carried past the bounds");
  assert.equal(carry.message, "no room for n_m inside the board's bounds; move nodes apart first");
});

test("tidy gives up on a pile that takes more than a million hops, and names the note it stopped at", async () => {
  /** `count` notes on one spot, each of which hops over every one before it */
  const pile = (count: number): string =>
    board(
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`n_${String(i).padStart(5, "0")}`, note(0, 0, "P")])),
    );
  assert.equal((await layout(pile(1_414), "tidy")).report.format?.length, 1_413, "998,991 hops");
  const e = await refusal(pile(1_415), { kind: "layout", mode: "tidy" });
  assert.equal(e.code, "no-room");
  assert.equal(
    e.message,
    "too many overlaps to tidy in one pass (n_01414 among them); move nodes apart first",
    "1,000,405 hops",
  );
  assert.deepEqual(e.details.ids, ["n_01414"]);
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
  assert.deepEqual(engine.layoutModes, ["tidy", "repair"], "no redraw (E22)");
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
  const answered = async (ops: Ops, text = LONG_GROUPED): Promise<EngineOutput> => {
    const out = await apply(text, ops);
    shown.push(JSON.stringify(out.report));
    return out;
  };
  const refused = async (ops: Ops, text = LONG_GROUPED): Promise<EngineRefusal> => {
    const e = await refusal(text, ops);
    shown.push(`${e.message}\n${JSON.stringify(e.details)}`);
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
    assert.equal(e.code, "no-room");
    assert.equal(e.message, `op 0 (${verb}): no room left of ${w}; move a neighbour first, or name another one`);
    assert.equal(e.details.send, undefined, `${verb}: no op to send`);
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
  for (const [i, ex] of engine.catalog.examples.entries()) {
    const target = ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text;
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
    [...engine.layoutModes].sort(),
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
