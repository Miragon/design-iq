/**
 * designIQ's host on the Team Topology arrangement and placement
 * (engine-team-topology-place.test.ts runs them directly): the layout modes
 * through the gate on a registry of this engine alone, as designIQ local runs
 * them. The gate adds no finding to any layout mode on any fixture and answers
 * repair unchanged where the engine does; the validator finds nothing on the N4
 * golden the placement pass writes, nor on the set pair-exists offers; the
 * dropped field inside a position is the gate's note, with a count, never its key
 * or value; and K13: on topologies near 8 MB, each gated and timed, a placement
 * with E19's widening and a push, a refusal that searches its hint, tidy and
 * repair with work in every block, redraw drawing a whole topology, widening
 * every block's platform (drawn twice) and refusing one.
 *
 * A failing assertion names the fixture, the request or the id, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { checkModel } from "@miragon/design-iq-validator";
import { Topology } from "@miragon/team-topologies-schema-model";

import {
  type Applied,
  type EngineContext,
  type EngineOutput,
  gatedApply,
  type GateTask,
  InlineRunner,
  type Lint,
  type ModelEngine,
  type ModelLayoutMode,
} from "../src/index.ts";
import type { TtDocument } from "../src/team-topology/draft.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import { freshInteraction, freshTeam, placeAll, type PlaceRequest } from "../src/team-topology/place.ts";
import { readTopology, writeChanged } from "../src/team-topology/read.ts";
import { KIT_MAX_DOC_BYTES, KIT_WORDS, kitBoundOn, kitTimed, kitTook } from "./engine-kit.ts";
import { endsOf } from "./engine-team-topology-fixtures.ts";
import {
  assertClean,
  canaryTopology,
  FIXTURES,
  type Fresh,
  MODES,
  ONLINE_SHOP,
  parsed,
  pass,
  RIDE_HAILING,
  SAMPLE,
  topology,
} from "./engine-team-topology-place-fixtures.ts";

// ── running the engine as a host does ───────────────────────────────────────

const REGISTRY = { "team-topology": teamTopologyEngine };

/** one attempt through the gate, the engine registered in this test alone */
function gate(text: string, task: GateTask, path = "kit/topology.tt", lint: Lint = "block"): Promise<Applied> {
  return gatedApply(text, {
    notation: "team-topology",
    engine: teamTopologyEngine,
    runner: new InlineRunner(REGISTRY),
    task,
    path,
    lint,
    words: KIT_WORDS,
  });
}

const layout = (text: string, mode: ModelLayoutMode, path?: string, lint?: Lint): Promise<Applied> =>
  gate(text, { kind: "layout", mode }, path, lint);

/** the AppError a call throws */
async function refusalOf(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("refused");
}

/** the validator's findings on a text, by rule */
const findings = (text: string, path: string): string[] =>
  (checkModel(text, { path, notation: "team-topology" }) ?? []).map((f) => f.ruleId);

// ── what the gate adds ──────────────────────────────────────────────────────

test("K-TT through the gate: repair answers sample.tt, ride-hailing.tt and online-shop.tt unchanged", async () => {
  for (const [name, text] of [
    ["sample.tt", SAMPLE],
    ["ride-hailing.tt", RIDE_HAILING],
    ["online-shop.tt", ONLINE_SHOP],
  ] as const) {
    const gated = await layout(text, "repair");
    assert.equal(gated.unchanged, true, `${name}: unchanged through the gate`);
  }
});

test("K-TT through the gate: no layout mode on any fixture adds a finding, whatever it answers, under warn", async () => {
  for (const f of FIXTURES) {
    for (const mode of MODES) {
      let out: Applied;
      try {
        out = await layout(f.text, mode, f.path, "warn");
      } catch (e) {
        // a mode may refuse a topology it cannot lay out without parting a pair; never as an engine bug
        assert.ok(e instanceof AppError && e.status < 500, `${mode} on ${f.name}: refused, never an engine bug`);
        assert.match(e.code, /^team-topology-edit\/(pair-broken|no-room)$/, `${mode} on ${f.name}: the refusal`);
        continue;
      }
      assert.deepEqual(out.report.warnings, [], `${mode} on ${f.name}: no finding added`);
    }
  }
});

test("the validator finds nothing on the N4 golden the placement pass writes, nor on the set pair-exists offers", () => {
  const { doc } = pass(
    SAMPLE,
    [
      { team: "team_payments", type: "stream-aligned", label: "Payments" },
      { interaction: "int_platform_payments", mode: "x-as-a-service" },
    ],
    [
      { kind: "add", id: "team_payments", op: 0 },
      { kind: "connect", id: "int_platform_payments", op: 1, ends: ["team_platform", "team_payments"] },
    ],
  );
  assert.deepEqual(
    findings(writeChanged(doc), "kit/sample.tt"),
    [],
    "the validator finds nothing: every interaction seated, none duplicated or upside down",
  );
  // the collaboration over a stacked pair that engine-team-topology-place.test.ts sets to x-as-a-service
  const set = parsed(
    topology(
      [
        { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
        { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
      ],
      [{ id: "int_ap", mode: "collaboration", x: 304, y: 287 }],
    ),
  );
  set.interactions[0]!.mode = "x-as-a-service";
  assert.deepEqual(checkModel(Topology.of(set).text(), { path: "kit/set.tt", notation: "team-topology" }) ?? [], []);
});

test("the hard rule through the gate: the field dropped inside a position is a note with a count, never a canary", async () => {
  const k = Array.from({ length: 6 }, () => `Q${randomBytes(12).toString("hex")}`);
  const { text } = canaryTopology(k);
  for (const mode of MODES) {
    let shown: string;
    try {
      const out = await layout(text, mode, "kit/canary.tt", "warn");
      shown = JSON.stringify(out.report);
      if (mode === "tidy") {
        assert.ok(
          out.report.notes.some((n) => /^the write drops 1 field inside a position/.test(n)),
          "the dropped field is a note with a count",
        );
      }
    } catch (e) {
      shown = e instanceof AppError ? `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}` : String(e);
    }
    assertClean(mode, shown, k);
  }
});

// ── K13 ─────────────────────────────────────────────────────────────────────

/** the blocks in a row of the large topology: more columns than rows, so it reads as columns, as a new file does */
const LARGE_PER_ROW = 400;

/** that a large text lies near the cap: within 10 % of it, never past it */
function nearTheCap(what: string, text: string): void {
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${what}: the text lies near the cap`);
}

/** `build(n)` for the largest n (blocks, or words of a description) that keeps the text under 95 % of the cap */
function filled(build: (n: number) => string): string {
  const unit = Buffer.byteLength(build(2), "utf8") - Buffer.byteLength(build(1), "utf8");
  return build(1 + Math.floor((KIT_MAX_DOC_BYTES * 0.95 - Buffer.byteLength(build(1), "utf8")) / unit));
}

const largeDoc = (): TtDocument & { nodes: unknown[]; interactions: unknown[]; annotations: unknown[] } => ({
  version: 3,
  title: "Large",
  nodes: [],
  interactions: [],
  flows: [],
  annotations: [],
});

/**
 * A topology near KIT_MAX_DOC_BYTES in columns: rows of LARGE_PER_ROW blocks,
 * each two stream-aligned columns over a platform, an enabling team left and a
 * complicated-subsystem team right, four seated interactions and a note right
 * of the platform. The last block of the first row has room on its right, where
 * a new column goes. `drift`: `overlap` drags every complicated-subsystem team
 * 10 onto the column beside it (a tidy separates all of them), `offSeat` moves
 * every x-as-a-service under a second column 4 off its seat (a repair re-seats
 * all of them).
 */
function large(drift: { overlap?: boolean; offSeat?: boolean } = {}): string {
  const block = (doc: ReturnType<typeof largeDoc>, r: number, c: number): void => {
    const ox = c * 1600;
    const oy = r * 700;
    const id = (s: string) => `${s}_${r}_${c}`;
    const at = (x: number, y: number, width: number, height: number) => ({
      position: { x: ox + x, y: oy + y },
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
      {
        id: id("team_f"),
        type: "complicated-subsystem",
        label: `Fraud ${r} ${c}`,
        ...at(drift.overlap ? 790 : 860, 175, 170, 150),
      },
      { id: id("team_p"), type: "platform", label: `Platform ${r} ${c}`, ...at(240, 352, 560, 110) },
      { id: id("team_t"), type: "enabling", label: `Testing ${r} ${c}`, ...at(60, 150, 120, 200) },
    );
    doc.interactions.push(
      { id: id("int_cf"), mode: "collaboration", ...at(774, 214, 112, 72) },
      { id: id("int_pc"), mode: "x-as-a-service", ...at(drift.offSeat ? 640 : 636, 286, 88, 78) },
      { id: id("int_pd"), mode: "x-as-a-service", ...at(316, 286, 88, 78) },
      { id: id("int_td"), mode: "facilitating", ...at(168, 208, 84, 84) },
    );
    doc.annotations.push({
      id: id("ann"),
      text: "Collaboration until the rules are stable",
      ...at(830, 350, 200, 64),
      attachedTo: id("int_cf"),
    });
  };
  return filled((n) => {
    const doc = largeDoc();
    for (let i = 0; i < n; i++) block(doc, Math.floor(i / LARGE_PER_ROW), i % LARGE_PER_ROW);
    return Topology.of(doc).text();
  });
}

/**
 * A topology near KIT_MAX_DOC_BYTES that redraw draws whole inside the bounds:
 * one row of blocks, each two stream-aligned columns over their platform with
 * an x-as-a-service to each and a note; the descriptions bring it near the cap.
 */
function drawable(): string {
  const BLOCKS = 1_000;
  return filled((words) => {
    const doc = largeDoc();
    const description = "Owns its stream of change end to end. ".repeat(words);
    for (let c = 0; c < BLOCKS; c++) {
      const at = (x: number, y: number, width: number, height: number) => ({
        position: { x: c * 960 + x, y },
        size: { width, height },
      });
      doc.nodes.push(
        { id: `team_d_${c}`, type: "stream-aligned", label: `Discovery ${c}`, ...at(240, 202, 240, 96), description },
        { id: `team_c_${c}`, type: "stream-aligned", label: `Checkout ${c}`, ...at(560, 202, 240, 96), description },
        { id: `team_p_${c}`, type: "platform", label: `Platform ${c}`, ...at(240, 352, 560, 110), description },
      );
      doc.interactions.push(
        { id: `int_pc_${c}`, mode: "x-as-a-service", ...at(636, 286, 88, 78) },
        { id: `int_pd_${c}`, mode: "x-as-a-service", ...at(316, 286, 88, 78) },
      );
      doc.annotations.push({
        id: `ann_${c}`,
        text: "Self-service until the API is stable",
        ...at(830, 350, 200, 64),
        attachedTo: `int_pc_${c}`,
      });
    }
    return Topology.of(doc).text();
  });
}

/** the blocks of the topology spread() builds: its columns, at the gap redraw reads, stay inside the bounds */
const SPREAD_BLOCKS = 900;

/**
 * A topology near KIT_MAX_DOC_BYTES whose platforms redraw widens: one row of
 * blocks, each three columns 20 apart over a platform that reaches all three at
 * its own width, an x-as-a-service to each and a note below the platform; one
 * more column 80 right of the last block. Redraw draws every column at the gap
 * of the last two (80), so each platform reaches two of its columns at its own
 * width: the first drawing parts a pair in every block, the second widens every
 * platform under its third column. The descriptions bring it near the cap.
 */
function spread(): string {
  return filled((words) => {
    const doc = largeDoc();
    const description = "Owns its stream of change end to end. ".repeat(words);
    for (let c = 0; c < SPREAD_BLOCKS; c++) {
      const at = (x: number, y: number, width: number, height: number) => ({
        position: { x: c * 780 + x, y },
        size: { width, height },
      });
      const column = (k: number) => ({
        id: `team_c${k}_${c}`,
        type: "stream-aligned",
        label: `Column ${k} ${c}`,
        ...at(240 + (k - 1) * 260, 202, 240, 96),
        description,
      });
      doc.nodes.push(column(1), column(2), column(3), {
        id: `team_p_${c}`,
        type: "platform",
        label: `Platform ${c}`,
        ...at(240, 352, 600, 110),
        description,
      });
      doc.interactions.push(
        { id: `int_p1_${c}`, mode: "x-as-a-service", ...at(316, 286, 88, 78) },
        { id: `int_p2_${c}`, mode: "x-as-a-service", ...at(576, 286, 88, 78) },
        { id: `int_p3_${c}`, mode: "x-as-a-service", ...at(756, 286, 88, 78) },
      );
      doc.annotations.push({
        id: `ann_${c}`,
        text: "Self-service until the API is stable",
        ...at(240, 502, 200, 64),
        attachedTo: `team_p_${c}`,
      });
    }
    doc.nodes.push({
      id: "team_last",
      type: "stream-aligned",
      label: "Last",
      position: { x: (SPREAD_BLOCKS - 1) * 780 + 1080, y: 202 },
      size: { width: 240, height: 96 },
      description,
    });
    return Topology.of(doc).text();
  });
}

/** an engine that applies a placement batch as the operations will: `fresh` added at their default size, then the pass */
function placing(fresh: readonly Fresh[], requests: readonly PlaceRequest[]): ModelEngine {
  return {
    ...teamTopologyEngine,
    apply: async (text: string, _ops: readonly unknown[], ctx: EngineContext): Promise<EngineOutput> => {
      const { doc } = readTopology(text, ctx.words);
      const ids: string[] = [];
      for (const f of fresh) {
        if ("team" in f) doc.nodes.push(freshTeam(f.team, f.type, f.label ?? f.team));
        else if ("interaction" in f) doc.interactions.push(freshInteraction(f.interaction, f.mode));
        else assert.fail("K13 places teams and interactions");
        ids.push("team" in f ? f.team : f.interaction);
      }
      const format = placeAll(doc, requests, { fresh: new Set(ids) });
      return {
        text: writeChanged(doc),
        unchanged: false,
        report: { created: ids, changed: [], removed: [], notes: [], format },
        ids: { created: ids, changed: [], removed: [] },
      };
    },
  };
}

/** one line of the format for each of the `blocks` blocks of a large topology, with that block's ids */
function everyBlock(format: readonly string[] | undefined, blocks: number, line: (block: string) => string): void {
  assert.equal(format?.length, blocks, "a line for every block");
  const seen = new Set<string>();
  for (const l of format ?? []) {
    const block = /_(\d+_\d+)\b/.exec(l)?.[1];
    assert.ok(block !== undefined && !seen.has(block), "each line names a block of its own");
    seen.add(block);
    assert.equal(l, line(block), "the block's line");
  }
}

/**
 * K13's bound (docs/local-designiq-phase-2.md G9), with the kit's factor for
 * windows-latest (kitBoundOn). A Team Topology attempt does more on a text of
 * that size than a Context Map's: the schema model's parse, and the ends of
 * the interactions read by the engine, the validator and the safety net. This
 * PR's first CI run measured its slowest attempt (the new column with E19) at
 * 1,196 ms on ubuntu-latest and 1,079 ms on windows-latest, the Context Map's
 * at 1,048 and 985 ms; with the whole suite running on a loaded machine it
 * took up to 1,610 ms, where 2 s would leave no room. The bound is about twice
 * that time.
 */
const K13_BOUND_MS = 3_000;

test("K13 timings: a placement, a refusal that tries every hint, and the layouts on topologies near 8 MB, each gated", async (t) => {
  const text = large();
  const overlapping = large({ overlap: true });
  const offSeat = large({ offSeat: true });
  const whole = drawable();
  for (const [what, x] of [
    ["large", text],
    ["overlapping", overlapping],
    ["off seat", offSeat],
    ["drawable", whole],
  ] as const)
    nearTheCap(what, x);
  const blocks = parsed(text).nodes.length / 5;
  const last = `${LARGE_PER_ROW - 1}`;
  // each attempt runs inline, on this thread, on a text it reads anew (kitTimed)
  const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    const bound = kitBoundOn(K13_BOUND_MS);
    const timing = await kitTimed(bound, run);
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
    return timing.out;
  };
  const gated = (on: string, task: GateTask, engine: ModelEngine = teamTopologyEngine) =>
    gatedApply(on, {
      notation: "team-topology",
      engine,
      runner: new InlineRunner({ "team-topology": engine }),
      task,
      path: "kit/large.tt",
      lint: "warn",
      words: KIT_WORDS,
    });

  // the next column of the first row, and an x-as-a-service to it from the platform below, which widens (E19 (a))
  const column = placing(
    [
      { team: "team_new", type: "stream-aligned" },
      { interaction: "int_new", mode: "x-as-a-service" },
    ],
    [
      { kind: "add", id: "team_new", op: 0 },
      { kind: "connect", id: "int_new", op: 1, ends: [`team_p_0_${last}`, "team_new"] },
    ],
  );
  const placed = await timed("a new column and an x-as-a-service to it (placement, E19, a push)", () =>
    gated(text, { kind: "apply", ops: [] }, column),
  );
  assert.equal(placed.unchanged, false, "the placement changed the text");
  assert.deepEqual(placed.report.format, [
    `placed team_new as the next column, right of team_f_0_${last}, the first slot that parts no seated pair`,
    `widened team_p_0_${last} to reach team_new`,
    `pushed ann_0_${last} below team_p_0_${last}`,
    `seated int_new on team_new and team_p_0_${last}`,
  ]);

  // a connect the rules refuse: each hint tried in a fork of the pass; the eighth, the last, passes and is offered
  const far = placing(
    [
      { team: "team_new", type: "stream-aligned" },
      { interaction: "int_new", mode: "collaboration" },
    ],
    [
      { kind: "add", id: "team_new", op: 0 },
      { kind: "connect", id: "int_new", op: 1, ends: ["team_new", "team_d_0_0"] },
    ],
  );
  const refusal = await timed("a not-facing refusal whose hint is the last of eight tried", () =>
    refusalOf(() => gated(text, { kind: "apply", ops: [] }, far)),
  );
  assert.equal(refusal.code, "team-topology-edit/not-facing");
  assert.deepEqual(refusal.details?.send, { op: "move", ids: ["team_new"], above: "team_d_0_0" });

  const tidied = await timed("tidy, separating every block's overlap", () =>
    gated(overlapping, { kind: "layout", mode: "tidy" }),
  );
  assert.equal(tidied.unchanged, false, "tidy changed the text");
  everyBlock(tidied.report.format, blocks, (b) => `moved team_f_${b} right, off its overlap with team_c_${b}`);

  const repaired = await timed("repair, re-seating every block's x-as-a-service", () =>
    gated(offSeat, { kind: "layout", mode: "repair" }),
  );
  assert.equal(repaired.unchanged, false, "repair changed the text");
  everyBlock(repaired.report.format, blocks, (b) => `re-seated int_pc_${b} on team_c_${b} and team_p_${b}`);

  const redrawn = await timed("redraw, a topology it draws whole", () =>
    gated(whole, { kind: "layout", mode: "redraw" }),
  );
  assert.equal(redrawn.unchanged, false, "redraw changed the text");

  // the first drawing parts a pair in every block; the second widens every block's platform under its third column
  const spreadText = spread();
  nearTheCap("spread", spreadText);
  assert.ok(
    [...endsOf(parsed(spreadText)).values()].every((e) => e.seating === "seated"),
    "spread: every interaction is seated before the redraw",
  );
  const widened = await timed("redraw, widening every block's platform (drawn twice)", () =>
    gated(spreadText, { kind: "layout", mode: "redraw" }),
  );
  assert.deepEqual(
    (widened.report.format ?? []).filter((line) => line.startsWith("widened ")),
    Array.from({ length: SPREAD_BLOCKS }, (_, c) => `widened team_p_${c} to reach team_c3_${c}`),
    "a line for every block's platform",
  );
  assert.ok(
    [...endsOf(parsed(widened.text)).values()].every((e) => e.seating === "seated"),
    "spread: every interaction is seated after the redraw",
  );

  // the large topology's columns would reach past the bounds: redraw says so before it draws
  const noRoom = await timed("redraw, a topology whose columns pass the bounds (no-room)", () =>
    refusalOf(() => gated(text, { kind: "layout", mode: "redraw" })),
  );
  assert.equal(noRoom.code, "team-topology-edit/no-room");
});
