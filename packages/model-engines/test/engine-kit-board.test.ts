/**
 * designIQ's engine kit (engine-kit.ts) on the Board engine (src/board/,
 * docs/local-designiq-phase-2.md 4.2 and 7): K1 to K18 over the template,
 * packages/notations' overview.board, boards built inline (nested groups,
 * overlaps, a file the canvas wrote in another order, an empty text) and the
 * outline-leak test's board with its canaries (engine-board-fixtures.ts); the kit
 * adds a CRLF copy of the first canonical one. Every run is handed the listed
 * models of a repository (EngineContext.refs), as designIQ local's store hands
 * them, and the engine runs as designIQ registers it (src/engines.ts: made with
 * designIQ's rule for a model's file) and as a host runs it: through the gate,
 * the change loop and the worker. The subject is engine-kit-board-subject.ts's.
 *
 * Beside the kit, what designIQ's host adds to the engine: the AppError
 * `board-edit/<code>` each refusal becomes (ADR 0010, E13), whatever lint says;
 * the gate's answer to the batches whose whole report the engine-level tests
 * read, with no line added; what describe_operations promises of repair; the
 * template and the rule for a model's file the engine-level tests write as
 * literals, equal to templateFor's and to designIQ's MODEL_FILES; and K13's gated
 * attempts near the cap. What the engine answers itself, run directly, and the
 * browser round trip's inputs are engine-board.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { byExtension, modelStem, NOTATIONS } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { MODEL_FILES } from "@designiq/notations/model-files";
import { templateFor } from "@designiq/notations/templates";
import { encodeBoard, parseBoardText } from "@miragon/board-schema-model";

import { catalogNamesOf, catalogText, type GateTask } from "../src/index.ts";
import {
  type Attrs,
  board,
  elementsOf,
  EXTENSIONS,
  FILES,
  FIXTURES,
  group,
  LONG_GROUPED,
  LONG_M,
  LONG_W,
  note,
  OVERLAPPING,
  OVERVIEW,
  PATH,
  REFS,
  SMALL,
  TEMPLATE,
  UNREADABLES,
} from "./engine-board-fixtures.ts";
import {
  gate,
  KIT,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  kitBoundOn,
  kitGateAddsNothing,
  kitRefusalMapped,
  type KitSubject,
  kitTimed,
  kitTook,
} from "./engine-kit.ts";
import { boardEngine, large, LARGE_OPS, largeBoard, ROW, SUBJECT } from "./engine-kit-board-subject.ts";

/** `count` ids of a large board's grid notes, from note `from` on, `step` apart */
const gridIds = (from: number, count: number, step: number): string[] =>
  Array.from({ length: count }, (_, i) => `n_${String(from + i * step).padStart(8, "0")}`);

/** the number of notes on a large board's grid */
const gridNotes = (text: string): number => Object.keys(elementsOf(text)).filter((id) => /^n_\d{8}$/.test(id)).length;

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

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Board engine`, () => check(SUBJECT));
}

// ── what the host adds ──────────────────────────────────────────────────────

test("the template the engine-level tests write is designIQ's templateFor, byte for byte", () => {
  assert.equal(templateFor("board", "kit", "Kit"), TEMPLATE);
  assert.equal(encodeBoard({ elements: {}, meta: { title: "Kit", version: 1 } }), TEMPLATE, "a new board's text");
});

test("the rule for a model's file the engine-level tests make the engine with is designIQ's, its registry's", () => {
  assert.deepEqual(
    [...EXTENSIONS].map(([ext, id]) => `${ext} ${id}`).sort(),
    NOTATIONS.flatMap((n) => n.extensions.map((ext) => `${ext} ${n.id}`)).sort(),
    "every registered extension, of its notation",
  );
  const paths = [
    ...REFS.models!.map((m) => m.path),
    "processes/order-to-csh.bpmn",
    "processes\\order-to-cash.bpmn",
    "processes/x.bpmn",
    "processes/Order.bpmn",
    "notes.txt",
    "images/landscape.png",
    "landscape/team-topology.ttm.json",
    "landscape/team-topology.tt",
    "kit/map.cm.json",
    "kit/chain.vc.json",
    "map.owm",
    "map.wmap",
    "README",
    "a.b.c",
  ];
  for (const path of paths) {
    const model = FILES.modelAt(path);
    assert.deepEqual(model, MODEL_FILES.modelAt(path), `${path}: the model it is`);
    assert.equal(model?.notation, byExtension(path)?.id, `${path}: its notation`);
    if (model !== undefined) assert.equal(model.id, modelStem(path), `${path}: its stem`);
  }
});

test("the strict reader engine-board.test.ts reads with is the gate's, docCodecForPath's for a board", () => {
  const check = docCodecForPath(PATH)?.check;
  assert.ok(check, "the board has a strict reader");
  for (const f of FIXTURES) {
    const parsed = parseBoardText(f.text);
    assert.equal(check(f.text), parsed.ok ? undefined : parsed.reason, f.name);
  }
  for (const u of UNREADABLES) {
    const parsed = parseBoardText(u.text);
    assert.ok(!parsed.ok, `${u.name}: unreadable`);
    assert.equal(check(u.text), parsed.reason, u.name);
  }
});

/** a group whose member's box sums past any number: tidy has no room to grow the group */
const OVERFLOW = board({
  n_g: group("G", 0, 0, 640, 420),
  n_far: note(1e308, 64, "Far", { parent: "n_g", width: 1e308 }),
  n_near: note(32, 64, "Near", { parent: "n_g" }),
});

test("E13: the gate answers each refusal of the engine as board-edit/<code> with its status, whatever lint says", async () => {
  const answers: { code: string; status: number }[] = [];
  for (const p of Object.values(SUBJECT.provoke))
    answers.push(await kitRefusalMapped(SUBJECT, p.on, { kind: "apply", ops: p.ops }));
  answers.push(await kitRefusalMapped(SUBJECT, SMALL, { kind: "layout", mode: "redraw" }));
  answers.push(await kitRefusalMapped(SUBJECT, OVERFLOW, { kind: "layout", mode: "tidy" }));
  assert.deepEqual(answers, [
    { code: "board-edit/usage", status: 400 },
    { code: "board-edit/not-found", status: 400 },
    { code: "board-edit/ambiguous", status: 400 },
    { code: "board-edit/exists", status: 400 },
    { code: "board-edit/not-a-model", status: 400 },
    { code: "board-edit/nested-board", status: 422 },
    { code: "board-edit/cannot-show", status: 422 },
    { code: "board-edit/group-cycle", status: 422 },
    { code: "board-edit/unsupported", status: 400 },
    { code: "board-edit/no-room", status: 422 },
    { code: "board-edit/parse", status: 422 },
    { code: "board-edit/unsupported", status: 400 },
    { code: "board-edit/no-room", status: 422 },
  ]);
});

test("the gate adds no line where engine-board.test.ts reads a whole report: no finding", async () => {
  const cases: [KitSubject, string, GateTask][] = [
    [
      SUBJECT,
      TEMPLATE,
      {
        kind: "apply",
        ops: [
          { op: "add", kind: "group", name: "Order", as: "$order" },
          { op: "add", kind: "model", file: "processes/order-to-cash.bpmn", in: "$order", as: "$process" },
          { op: "add", kind: "model", file: "processes/credit-limit-check.dmn", in: "$order", as: "$decision" },
          { op: "connect", source: "$process", target: "$decision", label: "decides" },
          { op: "add", kind: "note", text: "Ask finance about the limit", below: "$order", set: { color: "amber" } },
        ],
      },
    ],
    [SUBJECT, OVERVIEW.replaceAll("\n", "\r\n"), { kind: "apply", ops: [{ op: "title", name: "Overview" }] }],
    [
      SUBJECT,
      SMALL,
      { kind: "apply", ops: [{ op: "add", kind: "model", file: "processes\\order-to-cash.bpmn", below: "n_a" }] },
    ],
    [
      { ...SUBJECT, refs: undefined },
      SMALL,
      { kind: "apply", ops: [{ op: "add", kind: "model", file: "processes\\x.bpmn" }] },
    ],
    [
      SUBJECT,
      SMALL,
      { kind: "apply", ops: [{ op: "connect", source: "Ask finance", target: "n_b", ifAbsent: true, as: "$e" }] },
    ],
    [
      SUBJECT,
      LONG_GROUPED,
      { kind: "apply", ops: [{ op: "connect", source: LONG_M, target: LONG_W, ifAbsent: true }] },
    ],
  ];
  for (const [subject, text, task] of cases) await kitGateAddsNothing(subject, text, task);
});

test("describe_operations: repair's promise names the arrows it turns, which repair turns where the file set their sides", async () => {
  // OVERLAPPING's e_ab, whose sides the file set, faces the wrong ones: repair turns it
  const repair = await gate(SUBJECT, OVERLAPPING, { kind: "layout", mode: "repair" });
  assert.deepEqual(repair.report.format, ["turned e_ab to face its ends: right to left"]);
  assert.match(
    catalogText(boardEngine, KIT_WORDS, catalogNamesOf("board")),
    /Layout modes \(layout_model\): tidy \([^)]*\); repair \(moves no node that has a place; [^)]*\bturns\b[^)]*\)\.$/,
    "describe_operations: repair's promise names the arrows it turns",
  );
});

// ── K13 through the gate ────────────────────────────────────────────────────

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
