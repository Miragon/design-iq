/**
 * designIQ's engine kit (engine-kit.ts) on the Context Map engine (src/context-map/,
 * docs/local-designiq-phase-2.md 4.1 and 7): K1 to K18 over the template,
 * conference.cm.json, the five Context Map fixtures of apps/web's browser tests
 * (read under a .cm.json path), the outline-leak test's map with its canaries and
 * a map with overlapping contexts (engine-context-map-fixtures.ts); the kit adds a
 * CRLF copy of the first canonical one. The engine runs as designIQ registers it
 * (src/engines.ts) and as a host runs it: through the gate, the change loop and
 * the worker.
 *
 * Beside the kit, what designIQ's host adds to the engine: the AppError
 * `context-map-edit/<code>` each refusal becomes (ADR 0010, E13), whatever lint
 * says; the gate's answer to the batches whose whole report the engine-level tests
 * read, with no line added; the dropped-fields note; no finding a redraw adds; the
 * template the engine-level tests write as a literal, equal to templateFor's; and
 * K13's gated attempts near the cap. What the engine answers itself, run directly,
 * and the browser round trip's inputs are engine-context-map.test.ts's.
 *
 * A failing assertion names the fixture, the op or the rule, never a canary.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { templateFor } from "@designiq/notations/templates";
import { type CmDocument, serializeDocumentText } from "@miragon/context-maps-schema-model";

import { ENGINES } from "../src/engines.ts";
import type { Applied, GateTask } from "../src/index.ts";
import {
  BROKEN,
  BROKEN_AT_X,
  BROKEN_CONFERENCE,
  CANONICAL_NOTE,
  CONFERENCE,
  ctx,
  DEFAULT_SIZE,
  firstContext,
  FIXTURES,
  LARGE_OPS,
  largeMap,
  LEAK,
  LONG_IDS,
  map,
  OUTLINE_LEAK,
  parsed,
  pastTheBound,
  pileId,
  pileNearCap,
  pileOf,
  SMALL,
  stuckAfter50,
  TAIL,
  TEMPLATE,
  TWINS,
  UNREADABLE,
  WALLED,
} from "./engine-context-map-fixtures.ts";
import { input } from "./engine-context-map-inputs.ts";
import {
  type Box,
  gate,
  KIT,
  KIT_MAX_DOC_BYTES,
  kitBoundOn,
  kitGateAddsNothing,
  kitRefusalMapped,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";

/** the Context Map engine as designIQ registers it: with the validator's rules it words itself (src/engines.ts) */
const contextMapEngine = ENGINES["context-map"]!;

const PATH = "kit/map.cm.json";

function boxes(text: string): Box[] {
  return parsed(text).contexts.map((c) => ({
    id: c.id,
    layer: "context",
    x: c.position.x,
    y: c.position.y,
    width: c.size.width,
    height: c.size.height,
  }));
}

const SUBJECT: KitSubject = {
  engine: contextMapEngine,
  path: PATH,
  fixtures: FIXTURES,
  noop: (text) => {
    const c = firstContext(text);
    return c ? [{ op: "set", id: c.id, set: { name: c.label } }] : undefined;
  },
  rename: (text) => {
    const c = firstContext(text);
    return c ? [{ op: "set", id: c.id, set: { name: `${c.label} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    { name: "outline-leak", text: OUTLINE_LEAK, canaries: LEAK },
    { name: "long ids", text: LONG_IDS, canaries: TAIL },
  ],
  batch: (text, n): Ops => {
    const c = firstContext(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && c
        ? { op: "set", id: c.id, set: { name: `Kit ${i}` } }
        : { op: "add", kind: "generic", name: `Kit ${i}` },
    );
  },
  unreadable: [
    { name: "broken", text: BROKEN, canary: UNREADABLE },
    { name: "conference broken at a coordinate", text: BROKEN_CONFERENCE, canary: BROKEN_AT_X },
  ],
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "ctx_billing", set: { name: "Invoicing" } }],
    coEdit: (text) => {
      const doc = parsed(text);
      return serializeDocumentText({ ...doc, contexts: doc.contexts.filter((c) => c.id !== "ctx_billing") });
    },
  },
  // K13 (docs/local-designiq-phase-2.md G9): one gated attempt that runs the rules and the placement, an add
  // placed by default beside a context it connects to. The bound is set from the first CI run of PR 3 (the
  // test "K13 timings" below prints the figures): every attempt on the 7.7 MB map took at most 518 ms on
  // ubuntu-latest and 1,040 ms on windows-latest (the add and connect 470 and 842 ms). A later run on
  // windows-latest took 2,147 ms for the title, so the kit gives that runner KIT_SLOW_RUNNER_FACTOR (5 s).
  large: { text: largeMap, ops: LARGE_OPS, boundMs: 2_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "ctx_nowhere", set: { name: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Orders", set: { team: "Checkout" } }] },
    exists: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Orders", id: "ctx_orders" }] },
    rule: {
      on: CONFERENCE,
      ops: [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }],
    },
    "no-room": { on: WALLED, ops: [{ op: "add", kind: "generic", name: "Squeezed", rightOf: "ctx_a" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Context Map engine`, () => check(SUBJECT));
}

// ── what the host adds ──────────────────────────────────────────────────────

const apply = (text: string, ops: Ops): Promise<Applied> => gate(SUBJECT, text, { kind: "apply", ops });

/** thirty contexts at one spot near the map's right bound: tidy has no room to push them apart */
const STACKED = map(
  Array.from({ length: 30 }, (_, i) => ctx(`ctx_${String(i).padStart(2, "0")}`, `C${i}`, 995_000, 0)),
);

test("the template the engine-level tests write is designIQ's templateFor, byte for byte", () => {
  assert.equal(templateFor("context-map", "kit", "Kit"), TEMPLATE);
});

test("E13: the gate answers each refusal of the engine as context-map-edit/<code> with its status, whatever lint says", async () => {
  const answers: { code: string; status: number }[] = [];
  for (const p of Object.values(SUBJECT.provoke))
    answers.push(await kitRefusalMapped(SUBJECT, p.on, { kind: "apply", ops: p.ops }));
  answers.push(await kitRefusalMapped(SUBJECT, STACKED, { kind: "layout", mode: "tidy" }));
  assert.deepEqual(answers, [
    { code: "context-map-edit/usage", status: 400 },
    { code: "context-map-edit/not-found", status: 400 },
    { code: "context-map-edit/ambiguous", status: 400 },
    { code: "context-map-edit/exists", status: 400 },
    { code: "context-map-edit/rule", status: 422 },
    { code: "context-map-edit/no-room", status: 422 },
    { code: "context-map-edit/parse", status: 422 },
    { code: "context-map-edit/no-room", status: 422 },
  ]);
});

test("the gate adds no line where engine-context-map.test.ts reads a whole report: no finding, no dropped field", async () => {
  const planner = input("conference-planner.cm");
  const core = (await apply(planner, [{ op: "retype", id: "ctx_notification", kind: "core" }])).text;
  const teams = (await apply(core, [{ op: "set", id: "ctx_cfp", set: { team: "Call for Papers Team" } }])).text;
  const cases: [string, GateTask][] = [
    [
      CONFERENCE,
      {
        kind: "apply",
        ops: [
          { op: "add", kind: "generic", name: "Payments", as: "$pay" },
          {
            op: "connect",
            pattern: "customer-supplier",
            upstream: "ctx_submission",
            downstream: "$pay",
            set: { downstreamRoles: ["ACL"] },
          },
        ],
      },
    ],
    [
      CONFERENCE,
      { kind: "apply", ops: [{ op: "set", id: "rel_cfp_submission", set: { pattern: "upstream-downstream" } }] },
    ],
    [planner, { kind: "apply", ops: [{ op: "retype", id: "ctx_notification", kind: "core" }] }],
    [planner, { kind: "apply", ops: [{ op: "set", id: "ctx_cfp", set: { team: "Call for Papers Team" } }] }],
    [CONFERENCE, { kind: "apply", ops: [{ op: "set", id: "Notification Handling", set: { name: "Notifications" } }] }],
    [
      teams,
      {
        kind: "apply",
        ops: [
          { op: "set", id: "ctx_notification", set: { name: "Notifications" } },
          { op: "set", id: "ctx_cfp", set: { team: "Papers Team" } },
        ],
      },
    ],
    [
      planner,
      {
        kind: "apply",
        ops: [
          {
            op: "connect",
            pattern: "upstream-downstream",
            upstream: "ctx_cfp",
            downstream: "ctx_submission",
            ifAbsent: true,
            as: "$r",
          },
          { op: "set", id: "$r", set: { label: "proposals" } },
        ],
      },
    ],
  ];
  for (const [text, task] of cases) await kitGateAddsNothing(SUBJECT, text, task);
});

test("the outline-leak map: a write drops the field inside a position, said as a count, never its key or value", async () => {
  const out = await apply(OUTLINE_LEAK, [{ op: "title", name: "Renamed map" }]);
  assert.deepEqual(out.report.notes, [
    CANONICAL_NOTE,
    "the write drops 1 field inside a position that the Context Map format does not keep",
  ]);
  const shown = JSON.stringify(out.report);
  for (const c of LEAK) assert.ok(!shown.includes(c.slice(0, 8)), "no canary in the report");
  const written = parsed(out.text) as CmDocument & Record<string, unknown>;
  assert.equal(written.author, LEAK[0], "a foreign key of the document survives");
  assert.equal((written.contexts[0] as unknown as Record<string, unknown>).color, LEAK[2], "and one of a context");
});

test("a redraw that wraps a layer taller than the map's bounds into a further column adds no finding", async () => {
  const column = map(
    Array.from({ length: 6000 }, (_, i) =>
      ctx(`ctx_${String(i).padStart(5, "0")}`, `C${i}`, (i % 100) * 250, Math.floor(i / 100) * 150),
    ),
  );
  const redrawn = await gate(SUBJECT, column, { kind: "layout", mode: "redraw" }, "warn");
  assert.deepEqual(redrawn.report.warnings, [], "redraw adds no finding");
});

// ── K13 through the gate ────────────────────────────────────────────────────

/** a tidy's refusal */
async function tidyRefusal(text: string, lint: "block" | "warn" = "block"): Promise<AppError> {
  try {
    await gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, lint);
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("the tidy is refused");
}

/**
 * K13 (docs/local-designiq-phase-2.md, section 7 and G9) on the worst files tidy
 * meets: a hand-written or imported map near the cap with every context at one
 * spot, or every context 1 right of the one before. Tidy pushes a pile apart into
 * one row, which reaches the map's bound after 4,000 contexts of the default size
 * (19,608 of a size of 1 by 1, which pass each other in steps of 51), so it is
 * no-room there. The slant's context 200 is the first that starts clear of the
 * first one: it comes to boxes whose walks led one context on, so it moves once
 * every second context and is no-room after 50 moves (3.5's bound). One gated
 * attempt each, timed on what it costs (parse, the canonical check, the pass),
 * under the bound of the other K13 attempts.
 */
test("K13: tidy on a pile near the cap, one gated attempt each", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  for (const [what, at, size, message] of [
    ["every context at one spot", () => ({ x: 40, y: 40 }), DEFAULT_SIZE, pastTheBound(4_000)],
    [
      "a tight slant, every context 1 right of the one before",
      (i: number) => ({ x: 40 + i, y: 40 }),
      DEFAULT_SIZE,
      stuckAfter50(200, 101),
    ],
    ["every context at one spot, each 1 by 1", () => ({ x: 40, y: 40 }), { width: 1, height: 1 }, pastTheBound(19_608)],
  ] as const) {
    await t.test(what, async (t) => {
      const text = pileNearCap(at, size);
      const bytes = Buffer.byteLength(text, "utf8");
      assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
      const timing = await kitTimed(bound, () => tidyRefusal(text, "warn"));
      t.diagnostic(`K13 ${process.platform}: tidy on a pile of ${bytes} bytes, ${what}: ${kitTook(timing)}`);
      assert.equal(timing.out.code, "context-map-edit/no-room");
      assert.equal(timing.out.message, message);
      assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
    });
  }
});

/** the contexts of a tight column: each 1 below the one before */
const COLUMN = 51;
/** how far apart columns stand: a column's row, once tidied, is 50 * 250 + 200 wide */
const COLUMN_SPREAD = 13_000;

/**
 * K13 on the costly path where tidy answers: a map near the cap in columns of
 * 51 contexts, each 1 below the one before. Every context but the first of a
 * column moves once past each one above it, the last 50 times (the most tidy
 * gives), and ends in a row right of its column's first. The columns stand side
 * by side, 150 in a row and rows of them below, or one below another at the same
 * x, so no context comes to a box another one passed: every move is a step of
 * its own, and the walk keeps none of them. One gated attempt each, timed as the
 * piles above.
 *
 * Here the gate's work on 30,800 moved contexts costs more than the walk. On the
 * machine this was built on, where the large map's attempts below take 0.5 to
 * 1.2 s, each attempt took 1.1 to 1.2 s alone, as long as before tidy had its
 * bound, and 1.4 to 2.1 s with the package's other test files running beside it
 * (1.3 to 1.6 s before). So the bound leaves a loaded run room, 4 s as the Value
 * Chain's K13 (windows-latest gets the kit's factor on it), and the figures print
 * against G9's 2 s on the runner.
 */
test("K13: tidy near the cap where every context of a tight column moves, one gated attempt each", async (t) => {
  const bound = kitBoundOn(4_000);
  const g9 = kitBoundOn(SUBJECT.large.boundMs!);
  for (const [what, corner] of [
    [
      "columns side by side",
      (c: number) => ({ x: -990_000 + (c % 150) * COLUMN_SPREAD, y: -990_000 + Math.floor(c / 150) * 300 }),
    ],
    ["columns one below another", (c: number) => ({ x: 40, y: -990_000 + c * 200 })],
  ] as const) {
    await t.test(what, async (t) => {
      const at = (i: number): { x: number; y: number } => {
        const { x, y } = corner(Math.floor(i / COLUMN));
        return { x, y: y + (i % COLUMN) };
      };
      const text = pileNearCap(at);
      const bytes = Buffer.byteLength(text, "utf8");
      assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
      const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
      const out = timing.out;
      t.diagnostic(
        `K13 ${process.platform}: tidy on ${bytes} bytes of tight ${what}: ${kitTook(timing)} (G9 here: under ${g9} ms)`,
      );
      const doc = parsed(out.text);
      const expected = (i: number): { x: number; y: number } => {
        const start = at(i);
        return { x: start.x + 250 * (i % COLUMN), y: start.y };
      };
      assert.ok(
        doc.contexts.every(
          (c, i) => c.id === pileId(i) && c.position.x === expected(i).x && c.position.y === expected(i).y,
        ),
        "every context in a row right of its column's first",
      );
      const moved = doc.contexts.flatMap((_, i) =>
        i % COLUMN === 0 ? [] : [`moved ${pileId(i)} right, off its overlap with ${pileId(i - (i % COLUMN))}`],
      );
      assert.deepEqual([...(out.report.format ?? [])].sort(), moved.sort(), "each named once, off its column's first");
      assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
    });
  }
});

/** a large box: wider and taller than the 16 by 16 cells of 512 the kit's RectIndex files a rect under in its finest grid */
const LARGE_BOX = { width: 9_000, height: 9_000 } as const;
/** how far apart large boxes stand, and how many stand in a row across the map's bounds */
const LARGE_BOX_SPREAD = 10_000;
const LARGE_BOX_ROW = 198;

/**
 * K13 on boxes far larger than the cells of the kit's RectIndex
 * (docs/local-designiq-phase-2.md, section 5, "Tidy near the cap"): a map near
 * the cap of contexts of 9,000 by 9,000, 10,000 apart in rows of 198 across the
 * map's bounds, none overlapping. Tidy asks the index once a context and moves
 * none, so the gated attempt answers the map unchanged; it is timed as the piles
 * above, under G9's 2 s. Before the index had a grid for large boxes, each such
 * context was checked on every query and each query checked every context kept:
 * 12.7 to 18.2 s gated on a loaded 12-core VM (5.5 s for the pass and 8.7 s gated
 * on the machine section 5 was measured on).
 */
test("K13: tidy near the cap on contexts far larger than the index's cells, none overlapping", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const text = pileNearCap(
    (i) => ({
      x: -990_000 + (i % LARGE_BOX_ROW) * LARGE_BOX_SPREAD,
      y: -990_000 + Math.floor(i / LARGE_BOX_ROW) * LARGE_BOX_SPREAD,
    }),
    LARGE_BOX,
  );
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  const contexts = parsed(text).contexts.length;
  t.diagnostic(
    `K13 ${process.platform}: tidy on ${bytes} bytes of ${contexts} contexts of 9,000 by 9,000: ${kitTook(timing)} ` +
      `(G9 here: under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no context overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

/**
 * Tidy on contexts that lie under the same cells of the kit's RectIndex without
 * overlapping: 5,000 contexts of 990,000 by 1, stacked 2 apart, each under 121
 * cells of 8,192 that the others lie under too. A query for the next one costs a
 * scan of the contexts kept at most: when it walked those cells it met each of
 * them 121 times, and the gated attempt took 6.5 to 7.9 s on a loaded 12-core VM
 * (0.34 s with the index before it had coarser grids, which scanned every such
 * context). Near the cap the shape still checks each context against every one
 * kept, as that index did: 4.0 to 4.6 s gated, past G9 (docs/local-designiq-phase-2.md,
 * section 5, "Tidy near the cap").
 */
test("tidy on thin contexts stacked closer than the index's cells: a query costs a scan at most", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const COUNT = 5_000;
  const text = pileOf(COUNT, (i) => ({ x: -990_000, y: -990_000 + i * 2 }), { width: 990_000, height: 1 });
  const bytes = Buffer.byteLength(text, "utf8");
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  t.diagnostic(
    `${process.platform}: tidy on ${bytes} bytes of ${COUNT} contexts of 990,000 by 1, 2 apart: ${kitTook(timing)} ` +
      `(under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no context overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

test("K13 timings: one gated attempt on the large map, by what it runs", async (t) => {
  const text = largeMap();
  const tasks: [string, GateTask][] = [
    ["a title (no rules, no placement)", { kind: "apply", ops: [{ op: "title", name: "Large" }] }],
    ["an add and a connect (rules and placement)", { kind: "apply", ops: LARGE_OPS }],
    [
      "a rule refusal (the batch again with the op to send instead)",
      {
        kind: "apply",
        ops: [
          { op: "connect", pattern: "partnership", between: ["ctx_00000000", "ctx_00000001"] },
          { op: "connect", pattern: "upstream-downstream", upstream: "ctx_00000000", downstream: "ctx_00000001" },
        ],
      },
    ],
    ["tidy", { kind: "layout", mode: "tidy" }],
    ["redraw", { kind: "layout", mode: "redraw" }],
  ];
  for (const [what, task] of tasks) {
    const bound = kitBoundOn(SUBJECT.large.boundMs!);
    const timing = await kitTimed(bound, async () => {
      try {
        await gate(SUBJECT, text, task, "warn");
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});
