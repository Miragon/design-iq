/**
 * designIQ's engine kit (engine-kit.ts) on the Team Topology engine
 * (src/team-topology/, docs/local-designiq-phase-2.md 4.4 and 7): K1 to K18 over
 * the template, sample.tt, the Team Topology fixtures of apps/web's browser
 * tests, the validator's team-topology.tt, the corridor fixture, the
 * outline-leak document with its canaries (a canary as a key inside a position,
 * which the serializer drops), a topology with long ids
 * (engine-team-topology-fixtures.ts) and a CRLF copy the kit adds; the whole kit
 * again under a .ttm.json path but K13. The engine runs as a host runs it:
 * through the gate, the change loop and the worker.
 *
 * Beside the kit, what designIQ's host adds to the engine: the AppError
 * `team-topology-edit/<code>` each refusal becomes (ADR 0010, E13), whatever
 * lint says; the gate's answer to the batches whose report the engine-level
 * tests read, with no line added; the validator finding nothing on the N4
 * golden and its redraw; the change loop writing nothing where a move changes
 * nothing; the engine-level tests' seeded walks through the gate, its safety net
 * holding on every batch and redraw; the dropped-fields note (core/fields.ts) on the outline-leak document
 * and none where a remove empties a list; the template the engine-level tests
 * write as a literal, equal to templateFor's; and K13's gated attempts by what
 * an attempt runs. What the engine answers itself, run directly, and the browser
 * round trip's inputs are engine-team-topology.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";
import { serializeDocument, type TtDocument } from "@miragon/team-topologies-schema-model";

import { type Applied, droppedFields, type GateTask } from "../src/index.ts";
import { BOUND } from "../src/team-topology/arrange.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import {
  gate,
  KIT,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  kitBoundOn,
  kitEdit,
  kitGateAddsNothing,
  kitRefusalMapped,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";
import {
  AT_THE_BOUND,
  boxes,
  BROKEN,
  EVERY_OP_WALK,
  firstTeam,
  FIXTURES,
  LEAK,
  LONG_A,
  LONG_B,
  LONG_I,
  LONG_IDS,
  LONG_P,
  OUTLINE_LEAK,
  parsed,
  PATH,
  SAMPLE,
  SEATED_WALK,
  SMALL,
  TAIL,
  TEMPLATE,
  topology,
  TWINS,
  UNREADABLES,
  UPSIDE_DOWN,
  VERSION_1,
  walkBatches,
} from "./engine-team-topology-fixtures.ts";
import { assertClean } from "./engine-team-topology-place-fixtures.ts";

// ── K13's topology ──────────────────────────────────────────────────────────

/** the blocks in a row of the large topology: more columns than rows, so it reads as columns */
const PER_ROW = 400;
const LAST = `${PER_ROW - 1}`;

/**
 * A topology near KIT_MAX_DOC_BYTES in columns
 * (engine-kit-team-topology-place.test.ts builds the same): rows of PER_ROW
 * blocks, each two stream-aligned columns over a platform, an enabling team
 * left, a complicated-subsystem team right, four seated interactions and a
 * note; the last block of the first row has room on its right, where a new
 * column goes.
 */
function large(): string {
  const build = (n: number): string => {
    const doc = { version: 3, title: "Large", nodes: [], interactions: [], flows: [], annotations: [] } as unknown as {
      nodes: unknown[];
      interactions: unknown[];
      annotations: unknown[];
    };
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / PER_ROW);
      const c = i % PER_ROW;
      const id = (s: string) => `${s}_${r}_${c}`;
      const at = (x: number, y: number, width: number, height: number) => ({
        position: { x: c * 1600 + x, y: r * 700 + y },
        size: { width, height },
      });
      const stream = (s: string, label: string, x: number) => ({
        id: id(s),
        type: "stream-aligned",
        label: `${label} ${r} ${c}`,
        ...at(x, 202, 240, 96),
        description: `Owns ${label.toLowerCase()} end to end.`,
      });
      doc.nodes.push(
        stream("team_d", "Discovery", 240),
        stream("team_c", "Checkout", 560),
        { id: id("team_f"), type: "complicated-subsystem", label: `Fraud ${r} ${c}`, ...at(860, 175, 170, 150) },
        { id: id("team_p"), type: "platform", label: `Platform ${r} ${c}`, ...at(240, 352, 560, 110) },
        { id: id("team_t"), type: "enabling", label: `Testing ${r} ${c}`, ...at(60, 150, 120, 200) },
      );
      doc.interactions.push(
        { id: id("int_cf"), mode: "collaboration", ...at(774, 214, 112, 72) },
        { id: id("int_pc"), mode: "x-as-a-service", ...at(636, 286, 88, 78) },
        { id: id("int_pd"), mode: "x-as-a-service", ...at(316, 286, 88, 78) },
        { id: id("int_td"), mode: "facilitating", ...at(168, 208, 84, 84) },
      );
      doc.annotations.push({
        id: id("ann"),
        text: "Collaboration until the rules are stable",
        ...at(830, 350, 200, 64),
        attachedTo: id("int_cf"),
      });
    }
    return serializeDocument(doc as unknown as TtDocument);
  };
  const bytes = (n: number): number => Buffer.byteLength(build(n), "utf8");
  const unit = bytes(2) - bytes(1);
  return build(1 + Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(1)) / unit));
}

let LARGE: string | undefined;
/** the large topology, built once */
const largeTopology = (): string => (LARGE ??= large());

/** K13's batch: a new column, and an x-as-a-service to it from the platform below, which widens (E19 (a)) */
const LARGE_OPS: Ops = [
  { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
  { op: "connect", mode: "x-as-a-service", provider: `team_p_0_${LAST}`, consumer: "$payments" },
];

/**
 * K13's bound (docs/local-designiq-phase-2.md G9) for a Team Topology attempt:
 * the schema model's parse and the ends of every interaction, read by the
 * engine, the validator and the safety net, make an attempt on a text near the
 * cap cost more than a Context Map's. PR 8a's first CI run measured its slowest
 * placement at 1,196 ms on ubuntu-latest and 1,079 ms on windows-latest. On a
 * 12-core VM a gated add and connect took 1.5 s alone, and 3.1 s while the rest
 * of this package's suite ran beside it (the Board's K13 timings among them),
 * past PR 8a's 3 s. 6 s, and kitBoundOn's 15 s on windows-latest, leave that
 * loaded run about twice its time; "K13 timings" below prints the figures per
 * runner, for G9.
 */
const K13_BOUND_MS = 6_000;
const SUBJECT: KitSubject = {
  engine: teamTopologyEngine,
  path: PATH,
  fixtures: FIXTURES,
  noop: (text) => {
    const t = firstTeam(text);
    return t ? [{ op: "set", id: t.id, set: { name: t.label } }] : undefined;
  },
  rename: (text) => {
    const t = firstTeam(text);
    return t ? [{ op: "set", id: t.id, set: { name: `${t.label} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    {
      name: "outline-leak",
      text: OUTLINE_LEAK,
      canaries: LEAK,
      batches: [
        [{ op: "set", id: "ann_1", set: { text: "A renamed note" } }],
        [{ op: "remove", ids: ["team_a"] }],
        [{ op: "add", kind: "annotation", text: "On the flow", on: "flow_1" }],
        [{ op: "move", ids: ["ann_1"], below: "team_b" }],
      ],
    },
    {
      name: "long ids",
      text: LONG_IDS,
      canaries: TAIL,
      batches: [
        [{ op: "set", id: LONG_I, set: { label: "API" } }],
        [{ op: "connect", mode: "collaboration", between: [LONG_A, LONG_B] }],
        [{ op: "connect", mode: "x-as-a-service", provider: LONG_P, consumer: LONG_A }],
        [{ op: "connect", mode: "x-as-a-service", provider: LONG_P, consumer: LONG_B }],
        [{ op: "add", kind: "annotation", text: "A note", on: LONG_I, as: "$note" }],
        [{ op: "retype", id: LONG_B, kind: "platform" }],
        [{ op: "move", ids: [LONG_A], below: LONG_P }],
        [{ op: "remove", ids: [LONG_P] }],
        [{ op: "set", id: "B", set: { name: "B2" } }],
        [{ op: "set", id: `${LONG_A.slice(0, -1)}`, set: { name: "x" } }],
      ],
    },
  ],
  batch: (text, n): Ops => {
    const t = firstTeam(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && t
        ? { op: "set", id: t.id, set: { name: `Kit ${i}` } }
        : { op: "add", kind: "stream-aligned", name: `Kit ${i}` },
    );
  },
  unreadable: UNREADABLES,
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "team_b", set: { name: "Invoicing" } }],
    coEdit: (text) => {
      const doc = parsed(text);
      return serializeDocument({ ...doc, nodes: doc.nodes.filter((t) => t.id !== "team_b") });
    },
  },
  large: { text: largeTopology, ops: LARGE_OPS, boundMs: K13_BOUND_MS },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "enabling", name: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "team_nowhere", set: { name: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Checkout", set: { description: "Pays" } }] },
    exists: { on: SMALL, ops: [{ op: "add", kind: "enabling", name: "Orders", id: "team_a" }] },
    "not-facing": {
      on: SAMPLE,
      ops: [{ op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "team_fraud" }],
    },
    "pair-exists": {
      on: SAMPLE,
      ops: [{ op: "connect", mode: "collaboration", between: ["team_checkout", "team_fraud"] }],
    },
    direction: {
      on: UPSIDE_DOWN,
      ops: [{ op: "set", id: "int_orders_platform", set: { mode: "x-as-a-service" } }],
    },
    "pair-broken": { on: SAMPLE, ops: [{ op: "move", ids: ["int_checkout_fraud"], below: "team_platform" }] },
    "no-room": { on: AT_THE_BOUND, ops: [{ op: "add", kind: "enabling", name: "Squeezed", rightOf: "team_edge" }] },
    "would-drop": { on: VERSION_1, ops: [{ op: "title", name: "x" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Team Topology engine`, () => check(SUBJECT));
}

/** the validator's fixture runs under a .ttm.json path as well (check-schema-model.test.ts:408 does) */
const TTM_JSON: KitSubject = { ...SUBJECT, path: "kit/topology.ttm.json" };
for (const [name, check] of Object.entries(KIT)) {
  if (name === "K13") continue;
  test(`${name} holds for the Team Topology engine under a .ttm.json path`, () => check(TTM_JSON));
}

// ── what the host adds ──────────────────────────────────────────────────────

const apply = (text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<Applied> =>
  gate(SUBJECT, text, { kind: "apply", ops }, lint);

/** the validator's findings on a text, by rule */
const findings = (text: string): string[] =>
  (checkModel(text, { path: PATH, notation: "team-topology" }) ?? []).map((f) => f.ruleId);

/** N4 of 4.4: Payments as the next column, an x-as-a-service to it from the platform */
const N4: Ops = [
  { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
  { op: "connect", mode: "x-as-a-service", provider: "Cloud Platform", consumer: "$payments" },
];

test("the template the engine-level tests write is designIQ's templateFor, byte for byte", () => {
  assert.equal(templateFor("team-topology", "kit", "Kit"), TEMPLATE);
  assert.equal(
    serializeDocument({ version: 3, title: "Kit", nodes: [], interactions: [], flows: [], annotations: [] }),
    TEMPLATE,
    "a new topology's text",
  );
});

test("E13: the gate answers each refusal of the engine as team-topology-edit/<code> with its status, whatever lint says", async () => {
  const answers: { code: string; status: number }[] = [];
  for (const p of Object.values(SUBJECT.provoke))
    answers.push(await kitRefusalMapped(SUBJECT, p.on, { kind: "apply", ops: p.ops }));
  // repair would seat an interaction past the bounds: the net before a write
  const edge = topology(
    [
      { id: "team_a", type: "stream-aligned", x: BOUND - 240, y: 0 },
      { id: "team_b", type: "platform", x: BOUND - 20, y: 150, width: 20 },
    ],
    [{ id: "int_ba", mode: "x-as-a-service", x: BOUND - 100, y: 84 }],
  );
  answers.push(await kitRefusalMapped(SUBJECT, edge, { kind: "layout", mode: "repair" }));
  assert.deepEqual(answers, [
    { code: "team-topology-edit/usage", status: 400 },
    { code: "team-topology-edit/not-found", status: 400 },
    { code: "team-topology-edit/ambiguous", status: 400 },
    { code: "team-topology-edit/exists", status: 400 },
    { code: "team-topology-edit/not-facing", status: 422 },
    { code: "team-topology-edit/pair-exists", status: 422 },
    { code: "team-topology-edit/direction", status: 422 },
    { code: "team-topology-edit/pair-broken", status: 422 },
    { code: "team-topology-edit/no-room", status: 422 },
    { code: "team-topology-edit/would-drop", status: 422 },
    { code: "team-topology-edit/parse", status: 422 },
    { code: "team-topology-edit/no-room", status: 422 },
  ]);
});

test("the gate adds no line where engine-team-topology.test.ts reads a report: no finding, no dropped-fields note", async () => {
  const n4 = (await apply(SAMPLE, N4)).text;
  const cases: [string, GateTask][] = [
    [SAMPLE, { kind: "apply", ops: N4 }],
    [n4, { kind: "layout", mode: "redraw" }],
    [
      SAMPLE,
      {
        kind: "apply",
        ops: [
          { op: "connect", mode: "collaboration", between: ["team_fraud", "team_checkout"], ifAbsent: true, as: "$i" },
          { op: "set", id: "$i", set: { label: "fraud rules v2" } },
        ],
      },
    ],
    [SAMPLE, { kind: "apply", ops: [{ op: "set", id: "Fraud Detection", set: { description: "Scores orders" } }] }],
  ];
  for (const [text, task] of cases) await kitGateAddsNothing(SUBJECT, text, task);
});

test("the validator finds nothing on the N4 golden through the operations, nor on the redraw after it", async () => {
  const n4 = await apply(SAMPLE, N4);
  assert.deepEqual(findings(n4.text), [], "the validator finds nothing on N4");
  const redrawn = await gate(SUBJECT, n4.text, { kind: "layout", mode: "redraw" });
  assert.deepEqual(findings(redrawn.text), [], "the validator finds nothing on its redraw");
});

test("the change loop writes nothing where a move changes nothing: N4.3 after N4.1, an edit and a dry run", async () => {
  const n4 = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
  ]);
  for (const ops of [
    [{ op: "move", ids: ["team_discovery"], rightOf: "team_test_automation" }],
    [{ op: "move", ids: ["team_payments"], rightOf: "team_fraud" }],
    [{ op: "move", ids: ["team_checkout"], rightOf: "team_discovery" }],
  ] as Ops[]) {
    const where = JSON.stringify(ops[0]);
    for (const dryRun of [false, true]) {
      const { out, io } = await kitEdit(SUBJECT, n4.text, ops, { dryRun });
      assert.ok(out.ok && out.unchanged, `${where}, ${dryRun ? "a dry run" : "an edit"}: nothing would change`);
      assert.equal(out.change.format, undefined, `${where}, ${dryRun ? "a dry run" : "an edit"}: no drawing line`);
      assert.equal(io.writes, 0, `${where}: nothing written`);
    }
  }
});

/**
 * The seeded walks engine-team-topology.test.ts redraws after every answered
 * batch, here through the gate as they ran before ADR 0011's S0: every batch and
 * its redraw under lint "warn", the redraw of an answered redraw under "block".
 * Each is answered or refused, never a bug: the gate's safety net (what changed
 * is what the operations declare) and its read of both texts hold on every one.
 * The gate answers with the engine's text, so the walks are the engine-level
 * tests' own, batch for batch.
 */
test("the seeded walks through the gate: every batch, its redraw and the redraw of that answered or refused, never a bug", async (t) => {
  for (const [name, walk] of [
    ["columns, platforms and x-as-a-service", SEATED_WALK],
    ["every operation", EVERY_OP_WALK],
  ] as const) {
    let redrawn = 0;
    const walked = await walkBatches(walk, async (where, text, ops) => {
      let out: Applied;
      try {
        out = await apply(text, ops, "warn");
      } catch (e) {
        assert.ok(
          e instanceof AppError && e.status < 500,
          `${name}, ${where}: the batch answered or refused, never a bug`,
        );
        return undefined;
      }
      try {
        const once = await gate(SUBJECT, out.text, { kind: "layout", mode: "redraw" }, "warn");
        redrawn++;
        await gate(SUBJECT, once.text, { kind: "layout", mode: "redraw" });
      } catch (e) {
        assert.ok(
          e instanceof AppError && e.status < 500,
          `${name}, ${where}: a redraw answered or refused, never a bug`,
        );
      }
      return out.text;
    });
    t.diagnostic(`${name} through the gate: ${JSON.stringify({ ...walked, redrawn })}`);
    assert.ok(redrawn > 300, `${name}: many batches end in a redraw through the gate`);
  }
});

test("the outline-leak document: a write drops the field inside a position, said as a count, never its key or value", async () => {
  const out = await apply(OUTLINE_LEAK, [{ op: "title", name: "Renamed" }]);
  assert.ok(
    out.report.notes.some((n) => /^the write drops 1 field inside a position/.test(n)),
    "the dropped field is a note with a count",
  );
  assertClean("the outline-leak document", JSON.stringify(out.report), LEAK);
  assert.ok(out.text.includes(LEAK[0]!), "a foreign field of the document survives");
  assert.ok(out.text.includes(LEAK[3]!), "a foreign field of a team survives");
});

test("a remove that empties a list drops no field: the serializer leaves out an empty list of annotations", async () => {
  const out = await apply(SAMPLE, [{ op: "remove", ids: ["ann_fraud_handover"] }]);
  assert.deepEqual(out.report.removed, [
    'annotation ann_fraud_handover "Collaboration until the fraud rules are stable (Q3), then X-as-a-Service"',
  ]);
  assert.ok(!out.text.includes('"annotations"'), "the canonical text has no empty list of annotations");
  assert.deepEqual(out.report.notes, [], "no note says a field was lost");
  // a list the operations emptied, or one that was empty, is no dropped field; a list of other items still is
  const before = { title: "T", annotations: [{ id: "ann_a" }, { id: "ann_b" }], kept: [], other: [{ id: "x" }] };
  assert.deepEqual(
    [...droppedFields(before, { title: "T" }, new Set(), new Set(["ann_a", "ann_b"]))],
    [["in the document", 1]],
  );
  assert.deepEqual(
    [...droppedFields(before, { title: "T", other: [{ id: "x" }] }, new Set(), new Set(["ann_a"]))],
    [["in the document", 1]],
  );
  assert.deepEqual(
    [...droppedFields(before, { title: "T", other: [{ id: "x" }] }, new Set(), new Set(["ann_a", "ann_b"]))],
    [],
  );
});

// ── K13 ─────────────────────────────────────────────────────────────────────

test("K13 timings: one gated attempt on the large topology, by what it runs", async (t) => {
  const text = largeTopology();
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, "the text lies near the cap");
  const teams = parsed(text).nodes.map((n) => n.id);
  const tasks: [string, GateTask, string | undefined][] = [
    ["a title (no placement)", { kind: "apply", ops: [{ op: "title", name: "Large topology" }] }, undefined],
    ["a new column and an x-as-a-service to it (placement, E19, a push)", { kind: "apply", ops: LARGE_OPS }, undefined],
    [
      "a not-facing refusal whose hint is the last of eight tried",
      {
        kind: "apply",
        ops: [
          { op: "add", kind: "stream-aligned", name: "Far", as: "$far" },
          { op: "connect", mode: "collaboration", between: ["$far", "team_d_0_0"] },
        ],
      },
      "team-topology-edit/not-facing",
    ],
    [
      "set a mode and retype a team (the ends before the batch)",
      {
        kind: "apply",
        ops: [
          { op: "set", id: "int_pc_0_0", set: { mode: "collaboration" } },
          { op: "retype", id: "team_t_0_0", kind: "complicated-subsystem" },
        ],
      },
      undefined,
    ],
    [
      "remove a team (the ends after the removal)",
      { kind: "apply", ops: [{ op: "remove", ids: ["team_f_0_0"] }] },
      undefined,
    ],
    [
      "remove 2,000 teams in one op (their interactions go along)",
      { kind: "apply", ops: [{ op: "remove", ids: teams.slice(0, 2_000) }] },
      undefined,
    ],
    [
      "remove every team in one op (every interaction goes along, every note is detached)",
      { kind: "apply", ops: [{ op: "remove", ids: teams }] },
      undefined,
    ],
    [
      "move a note (placement)",
      { kind: "apply", ops: [{ op: "move", ids: [`ann_0_${LAST}`], rightOf: `team_f_0_${LAST}` }] },
      undefined,
    ],
    [
      "a reference by name (every element looked at)",
      { kind: "apply", ops: [{ op: "set", id: "Fraud 0 0", set: { description: "x" } }] },
      undefined,
    ],
  ];
  for (const [what, task, code] of tasks) {
    const bound = kitBoundOn(K13_BOUND_MS);
    const timing = await kitTimed(bound, async (): Promise<Applied | undefined> => {
      try {
        return await gate(SUBJECT, text, task, "warn");
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
        assert.equal(e.code, code, `${what}: the refusal it is`);
        return undefined;
      }
    });
    const answered = timing.out;
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)}`);
    if (code === undefined) assert.equal(answered?.unchanged, false, `${what}: it changed the text`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

/**
 * K13 on teams far larger than the cells of the kit's RectIndex
 * (docs/local-designiq-phase-2.md, section 5, "Tidy near the cap"): a topology
 * near the cap of stream-aligned teams of 9,000 by 9,000 (wider and taller than
 * the 16 by 16 cells of 512 the index files a box under in its finest grid),
 * 10,000 apart in rows of 198 across the engine's bounds, none overlapping and
 * without interactions. Tidy asks the index once a team and moves none, so the
 * gated attempt answers the topology unchanged; it is timed as the attempts
 * above, under G9's 2 s. Before the index had a grid for large boxes, each such
 * team was checked on every query and each query checked every team kept: 5.1
 * to 5.9 s gated on a loaded 12-core VM.
 */
test("K13: tidy near the cap on teams far larger than the index's cells, none overlapping", async (t) => {
  const bound = kitBoundOn(KIT_BOUND_MS);
  const ROW_OF_LARGE = 198;
  const build = (n: number): string =>
    serializeDocument({
      version: 3,
      title: "Large",
      nodes: Array.from({ length: n }, (_, i) => ({
        id: `team_${String(i).padStart(8, "0")}`,
        type: "stream-aligned" as const,
        label: `Team ${i}`,
        description: "A team of the large topology, far larger than a cell of the kit's index.",
        position: {
          x: -990_000 + (i % ROW_OF_LARGE) * 10_000,
          y: -990_000 + Math.floor(i / ROW_OF_LARGE) * 10_000,
        },
        size: { width: 9_000, height: 9_000 },
      })),
      interactions: [],
      flows: [],
      annotations: [],
    } as unknown as TtDocument);
  const SAMPLE = 1_000;
  const empty = Buffer.byteLength(build(0), "utf8");
  const perTeam = (Buffer.byteLength(build(SAMPLE), "utf8") - empty) / SAMPLE;
  const teams = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - empty) / perTeam);
  const text = build(teams);
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  t.diagnostic(
    `K13 ${process.platform}: tidy on ${bytes} bytes of ${teams} teams of 9,000 by 9,000: ${kitTook(timing)} ` +
      `(G9 here: under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no team overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});
