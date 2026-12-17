/**
 * The Team Topology engine (src/team-topology/, docs/local-designiq-phase-2.md
 * 4.4 and 7) run directly, as Miragon/modeler-suite will run it (ADR 0011, S1):
 * the N4 golden of 4.4 through the operations and redraw after it (the platform
 * widened under every column), the widenings redraw does not make, redraw over
 * seeded random topologies the operations build (where every pair has a seat,
 * and over every operation, with what 3.5 says redraw does not draw whole yet
 * counted), the side order, N4's refusal, the connect rules (not-facing,
 * pair-exists, direction), pair-broken, would-drop, the usage refusals, each an
 * EngineRefusal by its code, category and details, the ids, references, what
 * set, retype, move, remove and title report, and the browser round trip's
 * inputs: the engine's output for every catalog example in
 * test/fixtures/engine-out/team-topology/ (example-N.tt;
 * engine-team-topology-place.test.ts writes the layout modes' files beside them),
 * which this file holds current (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts imports into the renderer.
 *
 * It imports nothing of designIQ (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What designIQ's host adds around the engine, the gate (the validator's
 * findings, lint, the dropped-fields note), the AppError
 * `team-topology-edit/<code>` a refusal becomes, the change loop, the worker
 * and K13's gated attempts near the cap, is engine-kit-team-topology.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { type TeamNode, type TeamType, type TtDocument } from "@miragon/team-topologies-schema-model";

import { type EngineOutput, type EngineRefusal, isEngineRefusal } from "../src/core/contract.ts";
import { cut } from "../src/kit/report.ts";
import { arrangementOf, BOUND, endsOf, rectOf } from "../src/team-topology/arrange.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import { INTERACTION_MODES, TEAM_KINDS } from "../src/team-topology/ops.ts";
import { KIT_FILE_SYNTAX, kitBoundOn, kitTimed, kitTook, type Ops, refused } from "./engine-level.ts";
import {
  AT_THE_BOUND,
  boxes,
  BROKEN,
  FIXTURES,
  LONG_A,
  LONG_B,
  LONG_I,
  LONG_IDS,
  LONG_P,
  MODE_SIZE,
  ONLINE_SHOP,
  parsed,
  read,
  RIDE_HAILING,
  SAMPLE,
  SMALL,
  TAIL,
  TEMPLATE,
  THREE_TEAMS,
  TOPOLOGY,
  topology,
  TWINS,
  UNREADABLE,
  UPSIDE_DOWN,
  VERSION_1,
} from "./engine-team-topology-fixtures.ts";

/** the EngineRefusal a batch is refused with */
const refusal = (text: string, ops: Ops): Promise<EngineRefusal> => TOPOLOGY.refusal(text, ops);

const apply = (text: string, ops: Ops): Promise<EngineOutput> => TOPOLOGY.apply(text, ops);

/** the EngineRefusal a call refuses with */
const refusalOf = (fn: () => Promise<unknown>): Promise<EngineRefusal> => refused(fn);

/** each interaction's ends, `a|b` in reading order, or `-` for none */
const pairs = (text: string): Map<string, string> =>
  new Map([...endsOf(parsed(text))].map(([id, e]) => [id, e.between ? e.between.join("|") : "-"]));

/** the hard rule on what a host shows: no file syntax, no coordinate, no canary or a part of one */
function assertClean(where: string, shown: string, canaries: readonly string[] = []): void {
  for (const c of canaries) {
    for (let i = 0; i + 8 <= c.length; i++) {
      assert.ok(!shown.includes(c.slice(i, i + 8)), `${where}: a part of a canary in what the host shows`);
    }
  }
  for (const syntax of KIT_FILE_SYNTAX) {
    const hit = typeof syntax === "string" ? shown.includes(syntax) : syntax.test(shown);
    assert.ok(!hit, `${where}: file syntax (${String(syntax)}) in what the host shows`);
  }
  assert.ok(!/\b(x|y|width|height)\b ?[:=] ?-?\d/.test(shown), `${where}: a coordinate in what the host shows`);
}

const shownOf = (e: EngineRefusal): string => `${e.code}\n${e.message}\n${JSON.stringify(e.details)}`;

test("4.4: the N4 golden through the operations: Payments right of Fraud Detection, the platform widened under it", async () => {
  const out = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "Cloud Platform", consumer: "$payments" },
  ]);
  assert.deepEqual(out.report, {
    created: [
      'stream-aligned team team_payments "Payments"',
      "x-as-a-service interaction int_platform_payments: team_platform provides to team_payments",
    ],
    aliases: { $payments: "team_payments" },
    changed: [],
    removed: [],
    notes: ['"Cloud Platform" resolved to team_platform'],
    format: [
      "placed team_payments as the next column, right of team_fraud, the first slot that parts no seated pair",
      "widened team_platform to reach team_payments",
      "pushed ann_fraud_handover below team_platform",
      "seated int_platform_payments on team_payments and team_platform",
    ],
  });
  assert.deepEqual(out.ids, { created: ["team_payments", "int_platform_payments"], changed: [], removed: [] });
  const at = new Map(boxes(out.text).map((b) => [b.id, { x: b.x, y: b.y, width: b.width, height: b.height }]));
  assert.deepEqual(at.get("team_payments"), { x: 1120, y: 202, width: 240, height: 96 }, "Payments right of Fraud");
  assert.deepEqual(at.get("team_platform"), { x: 240, y: 352, width: 1120, height: 110 }, "widened to x 1360 only");
  assert.deepEqual(at.get("ann_fraud_handover"), { x: 830, y: 502, width: 200, height: 64 }, "below the platform");
  assert.deepEqual(at.get("int_platform_payments"), { x: 1196, y: 286, width: 88, height: 78 }, "seated between");
  assert.deepEqual(
    pairs(out.text),
    new Map([...pairs(SAMPLE), ["int_platform_payments", "team_payments|team_platform"]]),
    "every interaction keeps its pair, the new one sits on Payments and the platform",
  );
  assert.equal(endsOf(parsed(out.text)).get("int_platform_payments")?.provider, "team_platform");
  // what the validator finds on it (nothing) is engine-kit-team-topology.test.ts's
});

const laid = (text: string, mode: "tidy" | "redraw" | "repair"): Promise<EngineOutput> => TOPOLOGY.layout(text, mode);

type Area = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** the pairs of boxes of `text` that overlap: shapes among themselves, interactions among themselves, an interaction on anything but its two teams */
function overlapsIn(text: string): string[] {
  const doc = parsed(text);
  const ends = endsOf(doc);
  const shapes = [...doc.nodes, ...doc.flows, ...doc.annotations].map((e) => ({ id: e.id, box: rectOf(e) }));
  const interactions = doc.interactions.map((e) => ({ id: e.id, box: rectOf(e) }));
  const apart = (a: Area, b: Area): boolean =>
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  const out: string[] = [];
  for (const list of [shapes, interactions]) {
    for (const [k, a] of list.entries()) {
      for (const b of list.slice(k + 1)) if (!apart(a.box, b.box)) out.push(`${a.id} on ${b.id}`);
    }
  }
  for (const i of interactions) {
    const own = new Set(ends.get(i.id)?.between ?? []);
    for (const s of shapes) if (!own.has(s.id) && !apart(i.box, s.box)) out.push(`${i.id} on ${s.id}`);
  }
  return out;
}

test("4.4: redraw after the N4 golden: the platform widened under every column it serves, every interaction seated, a fixed point", async () => {
  const n4 = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "Cloud Platform", consumer: "$payments" },
  ]);
  const out = await laid(n4.text, "redraw");
  // the columns stand as far apart as the last two did after N4 (Payments right of Fraud Detection), in the
  // order of their partners: Discovery (the enabling team's) first, Checkout (Fraud Detection's) last
  assert.deepEqual(out.report.format, [
    "redrew team_payments as column 2",
    "redrew team_checkout as column 3",
    "widened team_platform to reach team_checkout",
    "redrew team_fraud right of the stream-aligned teams",
    "redrew flow_main above the teams",
    "re-seated int_checkout_fraud on team_checkout and team_fraud",
    "re-seated int_platform_checkout on team_checkout and team_platform",
    "re-seated int_platform_payments on team_payments and team_platform",
    "moved ann_fraud_handover with int_checkout_fraud",
  ]);
  const at = new Map(boxes(out.text).map((b) => [b.id, { x: b.x, y: b.y, width: b.width, height: b.height }]));
  assert.deepEqual(at.get("team_discovery"), { x: 240, y: 202, width: 240, height: 96 }, "column 1 where it was");
  assert.deepEqual(at.get("team_payments"), { x: 800, y: 202, width: 240, height: 96 }, "column 2");
  assert.deepEqual(at.get("team_checkout"), { x: 1360, y: 202, width: 240, height: 96 }, "column 3");
  assert.deepEqual(
    at.get("team_platform"),
    { x: 240, y: 352, width: 1360, height: 110 },
    "the platform under all three columns, wider than N4 made it, never narrower",
  );
  assert.deepEqual(at.get("team_fraud"), { x: 1660, y: 175, width: 170, height: 150 }, "60 right of the columns");
  assert.deepEqual(at.get("int_platform_checkout"), { x: 1436, y: 286, width: 88, height: 78 }, "on its seat");
  assert.deepEqual(at.get("int_platform_payments"), { x: 876, y: 286, width: 88, height: 78 }, "on its seat");
  assert.deepEqual(at.get("int_checkout_fraud"), { x: 1574, y: 214, width: 112, height: 72 }, "on its seat");
  assert.deepEqual(pairs(out.text), pairs(n4.text), "every interaction keeps its pair");
  for (const [id, e] of endsOf(parsed(out.text))) assert.equal(e.seating, "seated", `${id} is seated`);
  assert.deepEqual(overlapsIn(out.text), [], "nothing on anything but an interaction on its two teams");
  // what the validator finds on it (nothing) is engine-kit-team-topology.test.ts's
  assert.equal((await laid(out.text, "redraw")).unchanged, true, "a redraw of the redraw changes nothing");
  // tidy and repair leave N4's drawing as it is
  for (const mode of ["tidy", "repair"] as const) assert.equal((await laid(n4.text, mode)).unchanged, true, mode);
});

test("redraw widens no platform that reaches its column already: a seat the gap below a taller column keeps from it stays refused", async () => {
  // Test Automation as a column (120 by 200) makes the row of columns taller than Discovery and Checkout, so the
  // platform comes to lie further below them than an x-as-a-service reaches; at its width it still lies under both
  const tall = await apply(SAMPLE, [{ op: "retype", id: "team_test_automation", kind: "stream-aligned" }]);
  const e = await refusalOf(() => laid(tall.text, "redraw"));
  assert.equal(e.code, "pair-broken");
  assert.equal(
    e.message,
    "redraw cannot seat int_platform_checkout on team_checkout and team_platform in the columns it draws; " +
      "tidy keeps the drawing instead",
    "refused as before, no platform widened: width does not close a gap below a column",
  );
  assertClean("the gap refusal", shownOf(e));
});

test("redraw widens no platform whose width would not seat the column it serves: the gap below a taller column stays refused", async () => {
  // the corridor fixture with Process Excellence as a column (120 by 200): the platform does not reach Customer
  // Experience at its width, and widened under it, it would still lie further below it than an x-as-a-service reaches
  const corridor = read("../../notations/test/fixtures/team-topology.corridor.tt");
  const tall = await apply(corridor, [{ op: "retype", id: "team-process-excellence", kind: "stream-aligned" }]);
  const e = await refusalOf(() => laid(tall.text, "redraw"));
  assert.equal(e.code, "pair-broken");
  assert.equal(
    e.message,
    "redraw cannot seat int-payments-cx on team-customer-experience and team-payments-platform in the columns it " +
      "draws; tidy keeps the drawing instead",
    "refused as before: a width that seats no pair is no widening",
  );
  assertClean("the widening that seats nothing", shownOf(e));
});

// ── redraw over seeded topologies the operations build ──────────────────────

/** mulberry32 from `seed`: the same numbers on every run, in 32-bit steps that never lose a digit */
function seeded(seed: number): { int: (lo: number, hi: number) => number; pick: (ids: readonly string[]) => string } {
  let state = seed;
  const random = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let r = Math.imul(state ^ (state >>> 15), 1 | state);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (lo: number, hi: number): number => lo + Math.floor(random() * (hi - lo + 1));
  return { int, pick: (ids) => ids[int(0, ids.length - 1)] ?? "nothing" };
}

/** `id` as a word of `line` */
const named = (line: string, id: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_$-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`).test(line);

/**
 * What redraw's answer `out` on `text` breaks. `kept`: what every answer keeps,
 * each pair, each team's size but a platform's width it widens (never
 * narrower), every x-as-a-service to a column a platform was widened toward
 * seated (no width that seats nothing), nothing on anything but an interaction
 * on its two teams, a format line for what moved. `drawn`: what a topology
 * redraw draws whole shows, every interaction seated and a redraw of it that
 * changes nothing. `widened`: the platforms it widened.
 */
async function redrawBreaks(
  text: string,
  out: EngineOutput,
): Promise<{ kept: string[]; drawn: string[]; widened: number }> {
  const was = parsed(text);
  const now = parsed(out.text);
  const kept: string[] = [];
  const drawn: string[] = [];
  let widened = 0;
  if (JSON.stringify([...pairs(out.text)]) !== JSON.stringify([...pairs(text)])) kept.push("a pair changed");
  const ends = endsOf(now);
  for (const team of now.nodes) {
    const old = was.nodes.find((x) => x.id === team.id)!;
    const wider = team.type === "platform" && team.size.width > old.size.width;
    if (!wider && team.size.width !== old.size.width) kept.push(`${team.id} changed its width`);
    if (team.size.height !== old.size.height) kept.push(`${team.id} changed its height`);
    if (!wider) continue;
    widened++;
    // the columns beyond its own width, where redraw put it, are those it was widened toward: each one seated
    const own = team.position.x + old.size.width;
    for (const i of now.interactions) {
      const e = ends.get(i.id);
      const column = e?.between?.includes(team.id) ? e.between.find((id) => id !== team.id) : undefined;
      if (i.mode !== "x-as-a-service" || column === undefined || e!.seating === "seated") continue;
      const beyond = now.nodes.find((x) => x.id === column)!.position.x >= own;
      if (beyond) kept.push(`${i.id} not seated, though ${team.id} widened toward ${column}`);
    }
  }
  kept.push(...overlapsIn(out.text));
  const format = out.report.format ?? [];
  const before = new Map(boxes(text).map((b) => [b.id, `${b.x} ${b.y} ${b.width} ${b.height}`]));
  for (const b of boxes(out.text)) {
    if (before.get(b.id) === `${b.x} ${b.y} ${b.width} ${b.height}`) continue;
    if (!format.some((line) => named(line, b.id))) kept.push(`${b.id} changed, unnamed`);
  }
  for (const [id, e] of ends) if (e.seating !== "seated") drawn.push(`${id} is ${e.seating}`);
  try {
    if (!(await laid(out.text, "redraw")).unchanged) drawn.push("a redraw of the redraw moved");
  } catch (e) {
    assert.ok(
      isEngineRefusal(e) && e.category !== "internal",
      "a redraw of the redraw answered or refused, never a bug",
    );
    drawn.push(`a redraw of the redraw refused ${e.code}`);
  }
  return { kept, drawn, widened };
}

/**
 * `rounds` walks of ten seeded batches each (`batchOf`), from `starts` in turn,
 * every answered batch redrawn: `each` gets the redraw's answer, or its refusal
 * (never a bug), with where it happened
 */
async function redrawWalk(
  seed: number,
  rounds: number,
  starts: readonly (readonly [string, string])[],
  batchOf: (doc: TtDocument, name: (k: number) => string, random: ReturnType<typeof seeded>) => Ops,
  each: (where: string, text: string, redrawn: EngineOutput | EngineRefusal) => Promise<void>,
): Promise<{ batches: number; answered: number }> {
  const random = seeded(seed);
  const counts = { batches: 0, answered: 0 };
  for (let round = 0; round < rounds; round++) {
    const [startName, start] = starts[round % starts.length]!;
    let text = start;
    for (let step = 0; step < 10; step++) {
      const where = `round ${round} (${startName}) step ${step}`;
      counts.batches++;
      const ops = batchOf(parsed(text), (k) => `T${round * 100 + step}x${k}`, random);
      try {
        text = (await apply(text, ops)).text;
        counts.answered++;
      } catch (e) {
        assert.ok(
          isEngineRefusal(e) && e.category !== "internal",
          `${where}: the batch answered or refused, never a bug`,
        );
        continue;
      }
      let redrawn: EngineOutput | EngineRefusal;
      try {
        redrawn = await laid(text, "redraw");
      } catch (e) {
        assert.ok(isEngineRefusal(e) && e.category !== "internal", `${where}: redraw answered or refused, never a bug`);
        redrawn = e;
      }
      await each(where, text, redrawn);
    }
  }
  return counts;
}

/** the template, two columns and sample.tt: where the walks start */
async function walkStarts(): Promise<[string, string][]> {
  return [
    ["the template", TEMPLATE],
    ["two columns", SMALL],
    ["sample.tt", SAMPLE],
  ];
}

/**
 * Seeded random topologies the operations build, from the template, two columns
 * and sample.tt: columns, platforms, x-as-a-service from a platform to a column
 * (E19 (a) widens the platform toward it), a new column served at once (N4's
 * batch), notes, flows, names and removals of any element. Every layout of this
 * family has a seat for every pair in redraw's drawing: one enabling and one
 * complicated-subsystem team at most (sample.tt's), each beside the column it
 * works with, columns of one height, and no interaction between two columns,
 * whose seat would depend on the gap redraw reads from the last two columns. So
 * after every answered batch redraw answers with every pair seated, nothing on
 * anything else and a fixed point, or refuses no-room near the bounds;
 * pair-broken is a failure here. The next test takes every operation.
 */
test("redraw after any answered batch of columns, platforms and x-as-a-service: every pair seated, no overlap, a fixed point, never pair-broken (seeded topologies, each pair with a seat)", async (t) => {
  const batchOf = (doc: TtDocument, name: (k: number) => string, { int, pick }: ReturnType<typeof seeded>): Ops => {
    const streams = doc.nodes.filter((x) => x.type === "stream-aligned").map((x) => x.id);
    const platforms = doc.nodes.filter((x) => x.type === "platform").map((x) => x.id);
    const teams = doc.nodes.map((x) => x.id);
    const all = [...doc.nodes, ...doc.interactions, ...doc.flows, ...doc.annotations].map((e) => e.id);
    const ops: Ops[number][] = [];
    for (let k = int(1, 2); k > 0; k--) {
      switch (int(0, 9)) {
        case 0:
        case 1:
          ops.push({ op: "add", kind: "stream-aligned", name: name(k) });
          break;
        case 2:
          ops.push({ op: "add", kind: "platform", name: name(k) });
          break;
        case 3:
        case 4:
          ops.push({ op: "connect", mode: "x-as-a-service", provider: pick(platforms), consumer: pick(streams) });
          break;
        case 5:
          ops.push(
            { op: "add", kind: "stream-aligned", name: name(k), as: `$s${k}` },
            { op: "connect", mode: "x-as-a-service", provider: pick(platforms), consumer: `$s${k}` },
          );
          break;
        case 6:
          ops.push({ op: "add", kind: "annotation", text: `Note ${name(k)}`, on: pick(all) });
          break;
        case 7:
          ops.push({ op: "add", kind: "flow", name: name(k) });
          break;
        case 8:
          ops.push({ op: "set", id: pick(teams), set: { name: `${name(k)} renamed` } });
          break;
        default:
          ops.push({ op: "remove", ids: [pick(all)] });
      }
    }
    return ops;
  };

  const problems: string[] = [];
  const counts = { redrawn: 0, widened: 0, noRoom: 0 };
  const walked = await redrawWalk(23, 120, await walkStarts(), batchOf, async (where, text, redrawn) => {
    if (isEngineRefusal(redrawn)) {
      if (redrawn.code === "no-room") counts.noRoom++;
      else problems.push(`${where}: redraw refused ${redrawn.code}: ${redrawn.message}`);
      return;
    }
    counts.redrawn++;
    const { kept, drawn, widened } = await redrawBreaks(text, redrawn);
    counts.widened += widened;
    problems.push(...[...kept, ...drawn].map((line) => `${where}: ${line}`));
  });
  t.diagnostic(`redraw over random topologies: ${JSON.stringify({ ...walked, ...counts })}`);
  assert.deepEqual(problems, []);
  assert.ok(counts.redrawn > 500, "most batches end in a redraw to check");
  assert.ok(counts.widened > 50, "redraw widens a platform under its columns in many of them");
});

/**
 * The kind of topology redraw does not draw whole yet (docs/local-designiq-phase-2.md
 * 3.5), each older than the widened platform, or undefined for none:
 *
 * - **the side order:** two enabling or two complicated-subsystem teams. Redraw
 *   lays them out from the columns in the order they stand, the topmost and
 *   then the leftmost first, so two at one height swap places on every redraw
 *   and one can come between another and the column it works with;
 * - **a taller column:** in columns, a column a platform serves is lower than
 *   the tallest column. The platforms lie 54 below the tallest, so the
 *   x-as-a-service to the lower one floats between the two;
 * - **two columns:** an interaction between two stream-aligned teams, whose
 *   seat depends on the gap redraw takes from the last two columns.
 */
function notDrawnWhole(doc: TtDocument): string | undefined {
  const of = (type: TeamType): TeamNode[] => doc.nodes.filter((x) => x.type === type);
  if (of("enabling").length >= 2 || of("complicated-subsystem").length >= 2) return "the side order";
  const typeOf = new Map(doc.nodes.map((x) => [x.id, x.type]));
  const ends = endsOf(doc);
  const served = new Set(
    doc.interactions
      .filter((i) => i.mode === "x-as-a-service")
      .flatMap((i) => ends.get(i.id)?.between ?? [])
      .filter((id) => typeOf.get(id) === "stream-aligned"),
  );
  const streams = of("stream-aligned");
  const tallest = Math.max(...streams.map((x) => x.size.height));
  const columns = arrangementOf(doc.nodes).orientation === "columns";
  if (columns && streams.some((x) => served.has(x.id) && x.size.height < tallest)) return "a taller column";
  const between = [...ends.values()].some((e) => e.between?.every((id) => typeOf.get(id) === "stream-aligned"));
  return between ? "two columns" : undefined;
}

/**
 * The same over every operation of the engine, from the fixtures as well (the
 * lanes of ride-hailing.tt, online-shop.tt, the corridor fixture): every team
 * kind, every interaction mode between any two teams, set, retype, move, remove
 * and title.
 * Every answer keeps what an answer keeps (`redrawBreaks`'s `kept`). One that is
 * not seated whole or not a fixed point is allowed only on a topology redraw
 * does not draw whole yet (`notDrawnWhole`), counted by kind; on any other it
 * is a failure. Many layouts of this family have no seat for a pair (an enabling
 * team that works with two columns, an x-as-a-service side by side, a pair of
 * two platforms), so pair-broken is counted, not failed: the test above holds it
 * where every pair has a seat.
 */
test("redraw after any answered batch of every operation: every pair kept, no overlap, no team resized but a platform widened; drawn whole but where 3.5 says it does not yet (seeded topologies)", async (t) => {
  const batchOf = (doc: TtDocument, name: (k: number) => string, { int, pick }: ReturnType<typeof seeded>): Ops => {
    const of = (type: TeamType): string[] => doc.nodes.filter((x) => x.type === type).map((x) => x.id);
    const [streams, platforms, enabling, subsystems] = [
      of("stream-aligned"),
      of("platform"),
      of("enabling"),
      of("complicated-subsystem"),
    ];
    const teams = doc.nodes.map((x) => x.id);
    const all = [...doc.nodes, ...doc.interactions, ...doc.flows, ...doc.annotations].map((e) => e.id);
    const ops: Ops[number][] = [];
    for (let k = int(1, 2); k > 0; k--) {
      switch (int(0, 16)) {
        case 0:
        case 1:
          ops.push({ op: "add", kind: "stream-aligned", name: name(k) });
          break;
        case 2:
          ops.push({ op: "add", kind: "platform", name: name(k) });
          break;
        case 3:
          ops.push({ op: "add", kind: pick(["enabling", "complicated-subsystem"]), name: name(k) });
          break;
        case 4:
        case 5:
          ops.push({ op: "connect", mode: "x-as-a-service", provider: pick(platforms), consumer: pick(streams) });
          break;
        case 6:
          ops.push(
            { op: "add", kind: "stream-aligned", name: name(k), as: `$s${k}` },
            { op: "connect", mode: "x-as-a-service", provider: pick(platforms), consumer: `$s${k}` },
          );
          break;
        case 7:
          ops.push({
            op: "connect",
            mode: pick(["collaboration", "facilitating"]),
            between: [pick(teams), pick(teams)],
          });
          break;
        case 8:
          ops.push({ op: "connect", mode: "facilitating", between: [pick(enabling), pick(streams)] });
          break;
        case 9:
          ops.push({ op: "connect", mode: "collaboration", between: [pick(streams), pick(subsystems)] });
          break;
        case 10:
          ops.push({ op: "move", ids: [pick(teams)], [pick(["below", "above", "leftOf", "rightOf"])]: pick(teams) });
          break;
        case 11:
          ops.push({ op: "retype", id: pick(teams), kind: pick(TEAM_KINDS) });
          break;
        case 12:
          ops.push({ op: "add", kind: "annotation", text: `Note ${name(k)}`, on: pick(all) });
          break;
        case 13:
          ops.push({ op: "add", kind: "flow", name: name(k) });
          break;
        case 14:
          ops.push({ op: "set", id: pick(teams), set: { name: `${name(k)} renamed` } });
          break;
        case 15:
          ops.push({ op: "title", name: `Topology ${name(k)}` });
          break;
        default:
          ops.push({ op: "remove", ids: [pick(all)] });
      }
    }
    return ops;
  };
  const starts: [string, string][] = [
    ...(await walkStarts()),
    ["ride-hailing.tt", RIDE_HAILING],
    ["online-shop.tt", ONLINE_SHOP],
    ["the corridor fixture", read("../../notations/test/fixtures/team-topology.corridor.tt")],
  ];

  const problems: string[] = [];
  const counts = { redrawn: 0, widened: 0, drawnWhole: 0, pairBroken: 0, noRoom: 0 };
  const notWhole: Record<string, number> = {};
  const walked = await redrawWalk(37, 150, starts, batchOf, async (where, text, redrawn) => {
    if (isEngineRefusal(redrawn)) {
      if (redrawn.code === "pair-broken") counts.pairBroken++;
      else if (redrawn.code === "no-room") counts.noRoom++;
      else problems.push(`${where}: redraw refused ${redrawn.code}: ${redrawn.message}`);
      return;
    }
    counts.redrawn++;
    const { kept, drawn, widened } = await redrawBreaks(text, redrawn);
    counts.widened += widened;
    problems.push(...kept.map((line) => `${where}: ${line}`));
    if (drawn.length === 0) {
      counts.drawnWhole++;
      return;
    }
    const kind = notDrawnWhole(parsed(text));
    if (kind === undefined) problems.push(...drawn.map((line) => `${where}: ${line}`));
    else notWhole[kind] = (notWhole[kind] ?? 0) + 1;
  });
  t.diagnostic(`redraw over every operation: ${JSON.stringify({ ...walked, ...counts })}`);
  t.diagnostic(`not drawn whole, by what 3.5 says redraw does not draw yet: ${JSON.stringify(notWhole)}`);
  assert.deepEqual(problems, []);
  assert.ok(counts.redrawn > 300, "many batches end in a redraw to check");
  assert.ok(counts.drawnWhole > 10 * Object.values(notWhole).reduce((a, b) => a + b, 0), "most are drawn whole");
  assert.ok(counts.widened > 20, "redraw widens a platform under its columns in some of them");
});

test("the side order (3.5): redraw lays two enabling teams in the order they stand, so they swap places, and one can come between the other and its column", async () => {
  // two enabling teams that work with no team, at one height after a redraw: each redraw swaps them
  const two = await apply(SMALL, [
    { op: "add", kind: "enabling", name: "Coaching" },
    { op: "add", kind: "enabling", name: "Security" },
  ]);
  const once = await laid(two.text, "redraw");
  const twice = await laid(once.text, "redraw");
  assert.deepEqual(twice.report.format, [
    "redrew team_coaching left of the stream-aligned teams",
    "redrew team_security left of the stream-aligned teams",
  ]);
  const at = (text: string, id: string) => boxes(text).find((b) => b.id === id)!.x;
  assert.deepEqual([at(once.text, "team_coaching"), at(once.text, "team_security")], [-120, 60], "the first redraw");
  assert.deepEqual([at(twice.text, "team_coaching"), at(twice.text, "team_security")], [60, -120], "swapped again");
  // sample.tt with Security, placed left of Test Automation: redraw lays Security beside Discovery first, where
  // Test Automation facilitates Discovery, so it refuses a topology whose every pair is seated
  const security = await apply(SAMPLE, [{ op: "add", kind: "enabling", name: "Security" }]);
  for (const [id, e] of endsOf(parsed(security.text))) assert.equal(e.seating, "seated", `${id} is seated`);
  const e = await refusalOf(() => laid(security.text, "redraw"));
  assert.equal(e.code, "pair-broken");
  assert.equal(
    e.message,
    "redraw cannot seat int_testing_discovery on team_test_automation and team_discovery in the columns it draws; " +
      "tidy keeps the drawing instead",
  );
});

test("4.4: an x-as-a-service from the platform to Fraud Detection is not-facing, even under E19 (a)", async () => {
  const e = await refusal(SAMPLE, [
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "team_fraud" },
  ]);
  assert.equal(e.code, "not-facing");
  assert.equal(e.category, "model");
  assert.match(e.message, /^op 0 \(connect\): team_platform and team_fraud do not face each other/);
  assert.match(e.message, /a person resizes or moves one of them in the Team Topology modeler/);
  assert.equal((e.details as { op?: number }).op, 0);
});

test("connect: a second interaction on a pair is pair-exists, with the set of the mode where it would pass", async () => {
  const same = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "team_fraud"] },
  ]);
  assert.equal(same.code, "pair-exists");
  assert.equal(
    same.message,
    "op 0 (connect): int_checkout_fraud already connects team_checkout and team_fraud; it is collaboration already",
  );
  const other = await refusal(SAMPLE, [
    { op: "connect", mode: "facilitating", between: ["team_fraud", "team_checkout"] },
  ]);
  assert.equal(other.code, "pair-exists");
  assert.deepEqual((other.details as { send?: unknown }).send, {
    op: "set",
    id: "int_checkout_fraud",
    set: { mode: "facilitating" },
  });
  const sent = await apply(SAMPLE, [{ op: "set", id: "int_checkout_fraud", set: { mode: "facilitating" } }]);
  assert.deepEqual(sent.report.changed, [
    "facilitating interaction int_checkout_fraud: mode collaboration -> facilitating",
  ]);
  // ifAbsent: the pair's interaction stays, the alias names it
  const kept = await apply(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_fraud", "team_checkout"], ifAbsent: true, as: "$i" },
    { op: "set", id: "$i", set: { label: "fraud rules v2" } },
  ]);
  assert.deepEqual(kept.report.created, []);
  assert.deepEqual(kept.report.aliases, { $i: "int_checkout_fraud" });
  assert.ok(
    kept.report.notes.includes(
      "int_checkout_fraud already connects team_checkout and team_fraud; connect added none (ifAbsent)",
    ),
  );
  assert.deepEqual(kept.report.changed, ['collaboration interaction int_checkout_fraud: label "fraud rules v2"']);
});

test("connect: direction, an x-as-a-service side by side, a connect that is no pair of two teams", async () => {
  // the provider sits below the team it serves
  const above = await refusal(
    topology([
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 240, y: 350 },
    ]),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" }],
  );
  assert.equal(above.code, "direction");
  assert.match(above.message, /^op 0 \(connect\): team_a sits above team_b/);
  // a platform above the team it would serve
  const platform = await refusal(UPSIDE_DOWN, [
    { op: "remove", ids: ["int_orders_platform"] },
    { op: "connect", mode: "x-as-a-service", provider: "team_orders", consumer: "team_platform" },
  ]);
  assert.equal(platform.code, "direction");
  assert.match(platform.message, /^op 1 \(connect\): the platform team_platform sits above team_orders/);
  // side by side
  const side = await refusal(SMALL, [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
  ]);
  assert.equal(side.code, "not-facing");
  // an interaction connects two teams, never a flow or the same team twice
  const flow = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "flow_main"] },
  ]);
  assert.equal(flow.code, "usage");
  assert.match(flow.message, /^op 0 \(connect\): flow_main is a flow; an interaction connects two teams/);
  const twice = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "team_checkout"] },
  ]);
  assert.equal(twice.code, "usage");
});

test("an interaction the batch connects and then sets to another mode gets that mode's size, as a connect in it would", async () => {
  const direct = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
  ]);
  const changed = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "collaboration", between: ["team_platform", "$payments"], as: "$i" },
    { op: "set", id: "$i", set: { mode: "x-as-a-service" } },
  ]);
  const size = (text: string) => parsed(text).interactions.find((i) => i.id === "int_platform_payments")?.size;
  assert.deepEqual(size(changed.text), MODE_SIZE["x-as-a-service"], "the x-as-a-service's size");
  assert.equal(changed.text, direct.text, "the same topology as the connect in that mode writes");
  // one the topology had keeps its size, as the modeler's mode change does
  const kept = await apply(SAMPLE, [{ op: "set", id: "int_checkout_fraud", set: { mode: "facilitating" } }]);
  assert.deepEqual(
    parsed(kept.text).interactions.find((i) => i.id === "int_checkout_fraud")?.size,
    parsed(SAMPLE).interactions.find((i) => i.id === "int_checkout_fraud")?.size,
  );
});

test("set and retype keep the connect rules: no x-as-a-service side by side, none with a platform above", async () => {
  const side = await refusal(SAMPLE, [{ op: "set", id: "int_checkout_fraud", set: { mode: "x-as-a-service" } }]);
  assert.equal(side.code, "not-facing");
  assert.match(
    side.message,
    /^op 0 \(set\): int_checkout_fraud sits between team_checkout and team_fraud side by side/,
  );
  const up = await refusal(UPSIDE_DOWN, [{ op: "set", id: "int_orders_platform", set: { mode: "x-as-a-service" } }]);
  assert.equal(up.code, "direction");
  assert.match(up.message, /^op 0 \(set\): the platform team_platform sits above team_orders/);
  const retyped = await refusal(SAMPLE, [{ op: "retype", id: "team_checkout", kind: "platform" }]);
  assert.equal(retyped.code, "direction");
  assert.match(retyped.message, /^op 0 \(retype\): team_checkout sits above team_platform/);
  assert.match(retyped.message, /int_platform_checkout/);
  // a mode that keeps the rules is a changed line; an x-as-a-service on a stacked pair reads from below
  const fine = await apply(SAMPLE, [{ op: "set", id: "int_platform_checkout", set: { mode: "collaboration" } }]);
  assert.deepEqual(fine.report.changed, [
    "collaboration interaction int_platform_checkout: mode x-as-a-service -> collaboration",
  ]);
  const back = await apply(fine.text, [{ op: "set", id: "int_platform_checkout", set: { mode: "x-as-a-service" } }]);
  assert.deepEqual(back.report.changed, [
    "x-as-a-service interaction int_platform_checkout: mode collaboration -> x-as-a-service",
  ]);
  assert.equal(back.text, SAMPLE, "and back to the bytes it had");
});

test("pair-broken: a move that parts a pair, and a remove that would leave an interaction on a new pair", async () => {
  const moved = await refusal(SAMPLE, [{ op: "move", ids: ["team_fraud"], below: "team_platform" }]);
  assert.equal(moved.code, "pair-broken");
  assert.match(
    moved.message,
    /^op 0 \(move\): the move would part int_checkout_fraud from team_checkout and team_fraud/,
  );
  const alone = await refusal(SAMPLE, [{ op: "move", ids: ["int_checkout_fraud"], below: "team_platform" }]);
  assert.equal(alone.code, "pair-broken");
  // int_x overlaps three teams, so it connects none; without team_c it would connect team_a and team_p
  assert.equal(pairs(THREE_TEAMS).get("int_x"), "-");
  const removed = await refusal(THREE_TEAMS, [
    { op: "title", name: "Three" },
    { op: "remove", ids: ["team_c"] },
  ]);
  assert.equal(removed.code, "pair-broken");
  assert.match(removed.message, /^op 1 \(remove\): without team_c, int_x would connect team_a and team_p/);
  // removed with it, the interaction goes too and nothing is left to part
  const both = await apply(THREE_TEAMS, [{ op: "remove", ids: ["team_c", "int_x"] }]);
  assert.deepEqual(both.ids.removed, ["team_c", "int_x"]);
});

test("would-drop and parse: a version 1 file with an interaction as a line, an unreadable file", async () => {
  const drop = await refusal(VERSION_1, [{ op: "title", name: "New" }]);
  assert.equal(drop.code, "would-drop");
  assert.match(drop.message, /version 1 Team Topology with 1 interaction drawn as a line/);
  const parse = await refusal(BROKEN, [{ op: "title", name: "New" }]);
  assert.equal(parse.code, "parse");
  assertClean("parse", shownOf(parse), [UNREADABLE]);
});

test("usage: a closed schema, coordinates, keys of another kind, a missing name, text or on; never zod's words", async () => {
  const cases: [Ops, RegExp][] = [
    [[{ op: "add", kind: "enabling", name: "A", x: 10 }], /positions are computed; name a neighbour/],
    [[{ op: "add", kind: "enabling", name: "A", colour: "red" }], /no key colour; add takes /],
    [[{ op: "add", kind: "squad", name: "A" }], /kind is one of stream-aligned, enabling/],
    [[{ op: "add", kind: "enabling" }], /a team takes a name/],
    [[{ op: "add", kind: "flow" }], /a flow takes a name/],
    [[{ op: "add", kind: "annotation", text: "A note" }], /an annotation takes text and on/],
    [
      [{ op: "add", kind: "annotation", name: "A", text: "A note", on: "team_fraud" }],
      /an annotation takes text and on/,
    ],
    [[{ op: "add", kind: "enabling", name: "A", on: "team_fraud" }], /text and on are an annotation's/],
    [[{ op: "add", kind: "flow", name: "A", set: { description: "x" } }], /set is a team's/],
    [
      [{ op: "add", kind: "annotation", text: "A note", on: "team_fraud", set: { description: "x" } }],
      /set is a team's; an annotation takes text and on/,
    ],
    [
      [{ op: "add", kind: "annotation", text: "A note", on: "ann_fraud_handover" }],
      /notes a team, an interaction or a flow/,
    ],
    [
      [{ op: "add", kind: "enabling", name: "A", below: "team_fraud", above: "team_fraud" }],
      /one placement hint at most/,
    ],
    [[{ op: "add", kind: "enabling", name: "A", set: { fill: "red" } }], /set\.fill is a hex colour/],
    [
      [{ op: "connect", mode: "x-as-a-service", between: ["team_platform", "team_checkout"] }],
      /names provider and consumer, not between/,
    ],
    [
      [{ op: "connect", mode: "collaboration", provider: "team_platform", consumer: "team_checkout" }],
      /names its two teams in between/,
    ],
    [
      [{ op: "set", id: "team_checkout", set: { mode: "collaboration" } }],
      /team_checkout is a team; set takes name, description, fill and stroke for it/,
    ],
    [[{ op: "set", id: "flow_main", set: { description: "x" } }], /flow_main is a flow; set takes name for it/],
    [
      [{ op: "set", id: "ann_fraud_handover", unset: ["fill"] }],
      /ann_fraud_handover is an annotation; set takes text and on for it/,
    ],
    [
      [{ op: "retype", id: "int_checkout_fraud", kind: "platform" }],
      /int_checkout_fraud is an interaction; retype takes a team/,
    ],
    [[{ op: "move", ids: ["team_fraud"] }], /move names where, with one of below, above, leftOf or rightOf/],
    [[{ op: "move", ids: ["team_fraud"], below: "team_fraud" }], /team_fraud cannot move below itself/],
    [[{ op: "title" }], /name is required/],
  ];
  for (const [i, [ops, words]] of cases.entries()) {
    const e = await refusal(SAMPLE, ops);
    assert.equal(e.code, "usage", `case ${i}: usage`);
    assert.equal(e.category, "usage", `case ${i}: a usage refusal`);
    assert.match(e.message, words, `case ${i}: the words`);
    assert.ok(!/Invalid|expected|received/.test(e.message), `case ${i}: no zod words`);
  }
});

test("references: a $alias, an exact unique name with a note, the closest ids for none, the ids for several", async () => {
  const named = await apply(SAMPLE, [{ op: "set", id: "Fraud Detection", set: { description: "Scores orders" } }]);
  assert.deepEqual(named.report.notes, ['"Fraud Detection" resolved to team_fraud']);
  assert.deepEqual(named.report.changed, ["team team_fraud: set description"]);
  const none = await refusal(SAMPLE, [{ op: "set", id: "team_frau", set: { description: "x" } }]);
  assert.equal(none.code, "not-found");
  assert.match(
    none.message,
    /^op 0 \(set\): no team, interaction, flow or annotation team_frau; candidates: team_fraud/,
  );
  const alias = await refusal(SAMPLE, [{ op: "set", id: "$nowhere", set: { description: "x" } }]);
  assert.equal(alias.code, "not-found");
  const twins = await refusal(TWINS, [{ op: "set", id: "Checkout", set: { description: "x" } }]);
  assert.equal(twins.code, "ambiguous");
  assert.match(twins.message, /candidates: team_checkout, team_checkout_eu/);
});

test("not-found among long ids: the closest ids in bounded time, from what the outline shows of each", async (t) => {
  // 200 teams whose ids run past 4,000 characters (the outline shows 120 of each), and references that name none
  const letters = (seed: number, n: number): string => {
    let x = seed;
    let out = "";
    for (let i = 0; i < n; i++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      out += "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36];
    }
    return out;
  };
  const ids = Array.from({ length: 200 }, (_, i) => `team_${letters(i + 1, 4_000)}`);
  const text = topology(
    ids.map((id, i) => ({
      id,
      type: "enabling" as const,
      x: (i % 50) * 200,
      y: Math.floor(i / 50) * 300,
      label: `T${i}`,
    })),
  );
  const cases: [string, string, string[]][] = [
    ["a reference like none of them", `team_${letters(999, 4_000)}`, []],
    ["one of them with its last character changed", `${ids[7]!.slice(0, -1)}!`, [cut(ids[7]!)]],
  ];
  for (const [what, ref, candidates] of cases) {
    const bound = kitBoundOn(1_000);
    const timing = await kitTimed(bound, () => refusal(text, [{ op: "set", id: ref, set: { name: "x" } }]));
    const e = timing.out;
    t.diagnostic(`${process.platform}: not-found among 200 ids of 4,005 characters, ${what}: ${kitTook(timing)}`);
    assert.equal(e.code, "not-found", `${what}: not-found`);
    assert.deepEqual((e.details as { ids?: string[] }).ids ?? [], candidates, `${what}: the candidates`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

test("ids: team_, int_, flow_ and ann_ from names and ends, a collision numbered, a name without a Latin letter numbered", async () => {
  const out = await apply(SAMPLE, [
    { op: "add", kind: "enabling", name: "Security Enablement", as: "$sec" },
    { op: "add", kind: "complicated-subsystem", name: "Fraud Detection" },
    { op: "add", kind: "complicated-subsystem", name: "支払い" },
    { op: "add", kind: "flow", name: "Returns" },
    { op: "add", kind: "annotation", text: "Owns the fraud rules", on: "team_fraud" },
    { op: "add", kind: "annotation", text: "Second note", on: "team_fraud" },
    { op: "add", kind: "annotation", text: "On the interaction", on: "int_testing_discovery" },
  ]);
  assert.deepEqual(out.ids.created, [
    "team_security_enablement",
    "team_fraud_detection",
    "team_1",
    "flow_returns",
    "ann_fraud",
    "ann_fraud_2",
    "ann_testing_discovery",
  ]);
  assert.deepEqual(out.report.created, [
    'enabling team team_security_enablement "Security Enablement"',
    'complicated-subsystem team team_fraud_detection "Fraud Detection"',
    'complicated-subsystem team team_1 "支払い"',
    'flow flow_returns "Returns"',
    'annotation ann_fraud "Owns the fraud rules" on team_fraud',
    'annotation ann_fraud_2 "Second note" on team_fraud',
    'annotation ann_testing_discovery "On the interaction" on int_testing_discovery',
  ]);
  // an interaction's id: the provider or the facilitator first, each end without team_
  const connected = await apply(
    topology([
      { id: "team_test_automation", type: "enabling", x: 60, y: 150 },
      { id: "team_checkout", type: "stream-aligned", x: 240, y: 202 },
    ]),
    [{ op: "connect", mode: "facilitating", between: ["team_test_automation", "team_checkout"] }],
  );
  assert.deepEqual(connected.ids.created, ["int_test_automation_checkout"]);
  // an explicit id: taken is exists, reserved by the canvas is usage
  const taken = await refusal(SAMPLE, [{ op: "add", kind: "enabling", name: "A", id: "team_fraud" }]);
  assert.equal(taken.code, "exists");
  for (const id of ["tt-root", "constructor", "__implicitroot_1", "assoc_ann_fraud_handover"]) {
    const reserved = await refusal(SAMPLE, [{ op: "add", kind: "enabling", name: "A", id }]);
    assert.equal(reserved.code, "usage", `${id}: reserved`);
  }
  const connector = await refusal(topology([{ id: "assoc_ann_x", type: "stream-aligned", x: 240, y: 200 }]), [
    { op: "add", kind: "annotation", text: "A note", on: "assoc_ann_x", id: "ann_x" },
  ]);
  assert.equal(connector.code, "usage", "an annotation whose connector's id is taken");
  // a derived annotation id keeps its connector's id free: assoc_ann_fraud is a team's, so ann_fraud is no id
  const derived = await apply(
    topology([
      { id: "team_fraud", type: "complicated-subsystem", x: 240, y: 200 },
      { id: "assoc_ann_fraud", type: "stream-aligned", x: 600, y: 200 },
    ]),
    [{ op: "add", kind: "annotation", text: "A note", on: "team_fraud" }],
  );
  assert.deepEqual(derived.ids.created, ["ann_fraud_2"], "the next id whose connector's id is free");
  const explicit = await apply(SAMPLE, [{ op: "add", kind: "enabling", name: "A", id: "team_mine" }]);
  assert.deepEqual(explicit.ids.created, ["team_mine"]);
  // an id no later op could name: one a reference reads as an alias, one that is blank in a line
  const unnamable: [Ops, RegExp][] = [
    [[{ op: "add", kind: "enabling", name: "A", id: "$x" }], /^op 0 \(add\): the id \$x starts with "\$"/],
    [[{ op: "add", kind: "annotation", text: "A", on: "team_fraud", id: "$x" }], /^op 0 \(add\): the id \$x starts/],
    [[{ op: "add", kind: "flow", name: "A", id: " " }], /^op 0 \(add\): the id is blank/],
    [[{ op: "add", kind: "enabling", name: "A", id: "\u0000\t" }], /^op 0 \(add\): the id is blank/],
    [
      [
        { op: "remove", ids: ["int_checkout_fraud"] },
        { op: "connect", mode: "collaboration", between: ["team_checkout", "team_fraud"], id: "$i" },
      ],
      /^op 1 \(connect\): the id \$i starts with "\$"/,
    ],
  ];
  for (const [ops, words] of unnamable) {
    const e = await refusal(SAMPLE, ops);
    assert.equal(e.code, "usage", `${String(words)}: usage`);
    assert.match(e.message, words);
  }
});

test("set, retype, move, remove and title: what each changes, in lines of ids, kinds, names and keys", async () => {
  const out = await apply(SAMPLE, [
    { op: "set", id: "team_checkout", set: { name: "Checkout", description: "", fill: "#ffcc00" } },
    { op: "set", id: "int_checkout_fraud", set: { label: "" } },
    { op: "retype", id: "team_test_automation", kind: "complicated-subsystem" },
    { op: "set", id: "ann_fraud_handover", unset: ["on"] },
    { op: "set", id: "flow_main", set: { name: "Value stream" } },
    { op: "title", name: "Online shop" },
  ]);
  assert.deepEqual(out.report.changed, [
    'team team_checkout: name "Checkout"; set fill; removed description',
    "collaboration interaction int_checkout_fraud: removed label",
    "team team_test_automation: enabling -> complicated-subsystem",
    "annotation ann_fraud_handover: detached",
    'flow flow_main: name "Value stream"',
    'title "Online shop"',
  ]);
  assert.deepEqual(out.ids.changed, [
    "team_checkout",
    "int_checkout_fraud",
    "team_test_automation",
    "ann_fraud_handover",
    "flow_main",
  ]);
  const t = parsed(out.text);
  assert.equal(t.nodes.find((n) => n.id === "team_test_automation")?.size.height, 200, "retype resizes no team");
  assert.equal(t.annotations.find((a) => a.id === "ann_fraud_handover")?.attachedTo, undefined, "detached");

  const attached = await apply(SAMPLE, [
    { op: "set", id: "ann_fraud_handover", set: { on: "team_fraud", text: "New" } },
  ]);
  assert.deepEqual(attached.report.changed, ['annotation ann_fraud_handover: text "New"; on team_fraud']);

  const removed = await apply(SAMPLE, [{ op: "remove", ids: ["team_fraud", "flow_main"] }]);
  assert.deepEqual(removed.report.removed, [
    'complicated-subsystem team team_fraud "Fraud Detection"',
    "collaboration interaction int_checkout_fraud, with team_fraud",
    'flow flow_main "Flow of change"',
  ]);
  assert.deepEqual(removed.report.changed, ["annotation ann_fraud_handover: detached, int_checkout_fraud removed"]);
  assert.deepEqual(removed.ids, {
    created: [],
    changed: ["ann_fraud_handover"],
    removed: ["team_fraud", "int_checkout_fraud", "flow_main"],
  });
  const gone = await apply(SAMPLE, [{ op: "remove", ids: ["team_nowhere"], ifExists: true }]);
  assert.equal(gone.unchanged, true, "ifExists: nothing to remove is no change");
  const titled = await apply(SAMPLE, [{ op: "title", name: parsed(SAMPLE).title }]);
  assert.equal(titled.unchanged, true, "a title to the one it has is no change");
  assert.deepEqual(titled.report.changed, [], "and no changed line");

  const moved = await apply(SAMPLE, [{ op: "move", ids: ["ann_fraud_handover"], below: "team_platform" }]);
  assert.deepEqual(moved.report.format, ["moved ann_fraud_handover below team_platform"]);
  assert.deepEqual(pairs(moved.text), pairs(SAMPLE));
  // a seated pair moved together: their interaction follows; one on a team that moves alone is re-seated
  const pairsOf = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_x", type: "stream-aligned", x: 600, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 350, width: 1000 },
      { id: "team_e", type: "enabling", x: 1400, y: 150 },
      { id: "team_s", type: "stream-aligned", x: 1580, y: 202 },
    ],
    [
      { id: "int_p_a", mode: "x-as-a-service", x: 316, y: 284 },
      { id: "int_e_s", mode: "facilitating", x: 1508, y: 208 },
    ],
  );
  const reseated = await apply(pairsOf, [{ op: "move", ids: ["team_a"], rightOf: "team_x" }]);
  assert.deepEqual(reseated.report.format, ["moved team_a right of team_x", "re-seated int_p_a on team_a and team_p"]);
  assert.deepEqual(pairs(reseated.text), pairs(pairsOf), "every pair kept");
  for (const ids of [
    ["team_e", "team_s"],
    ["team_e", "team_s", "int_e_s"],
  ]) {
    const together = await apply(pairsOf, [{ op: "move", ids, below: "team_p" }]);
    assert.deepEqual(together.report.format, [
      "moved team_e below team_p",
      "moved team_s below team_p",
      "moved int_e_s with team_e and team_s",
    ]);
    assert.deepEqual(pairs(together.text), pairs(pairsOf), "every pair kept");
  }
  const alone = await refusal(pairsOf, [{ op: "move", ids: ["int_e_s", "team_e"], below: "team_p" }]);
  assert.equal(alone.code, "pair-broken", "an interaction moves only with both its teams");
});

test("a move says only what it did (N4.3 after N4.1): next to its neighbour, refused where another element lies, nothing at all where it stays", async () => {
  const n4 = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
  ]);
  const tail = "; name another neighbour, or a person makes room in the Team Topology modeler";

  // Checkout lies right of Test Automation already, Discovery between them: the move cannot put it next to it
  const right = await refusal(n4.text, [{ op: "move", ids: ["team_checkout"], rightOf: "team_test_automation" }]);
  assert.equal(right.code, "no-room");
  assert.equal(
    right.message,
    `op 0 (move): team_discovery lies right of team_test_automation, where team_checkout would go${tail}`,
  );
  // Test Automation lies left of Checkout already, Discovery between them: no "nothing changed" beside a line
  const left = await refusal(n4.text, [{ op: "move", ids: ["team_test_automation"], leftOf: "team_checkout" }]);
  assert.equal(left.code, "no-room");
  assert.equal(
    left.message,
    `op 0 (move): team_discovery lies left of team_checkout, where team_test_automation would go${tail}`,
  );
  // a note too: the platform lies below Checkout
  const note = await refusal(n4.text, [{ op: "move", ids: ["ann_fraud_handover"], below: "team_checkout" }]);
  assert.equal(
    note.message,
    `op 0 (move): team_platform lies below team_checkout, where ann_fraud_handover would go${tail}`,
  );

  // past the area the engine works in there is no slot either
  const edge = await apply(AT_THE_BOUND, [{ op: "add", kind: "stream-aligned", name: "Near", leftOf: "team_edge" }]);
  const outside = await refusal(edge.text, [{ op: "move", ids: ["team_near"], rightOf: "team_edge" }]);
  assert.equal(outside.code, "no-room");
  assert.equal(
    outside.message,
    "op 0 (move): no room for team_near right of team_edge inside the area the engine works in; send instead " +
      '{"op":"move","ids":["team_near"],"below":"team_edge"}',
  );

  // Discovery stands next to Test Automation already: the move changes nothing and says only that
  const stays = await apply(n4.text, [{ op: "move", ids: ["team_discovery"], rightOf: "team_test_automation" }]);
  assert.equal(stays.unchanged, true, "nothing changed");
  assert.equal(stays.report.format, undefined, "and no drawing line");
  // the change loop on the same move writes nothing: engine-kit-team-topology.test.ts's

  // Checkout stands right of Discovery as the columns stand apart: the move changes nothing, and the teams still do
  // not face, as the connect says
  const moved = await apply(n4.text, [{ op: "move", ids: ["team_checkout"], rightOf: "team_discovery" }]);
  assert.equal(moved.unchanged, true, "Checkout stands right of Discovery already");
  assert.equal(moved.report.format, undefined, "and no drawing line");
  const facing = await refusal(n4.text, [
    { op: "move", ids: ["team_checkout"], rightOf: "team_discovery" },
    { op: "connect", mode: "facilitating", between: ["team_test_automation", "team_checkout"] },
  ]);
  assert.equal(facing.code, "not-facing");
  assert.match(
    facing.message,
    /^op 1 \(connect\): team_test_automation and team_checkout do not face each other: team_discovery lies between them;/,
  );
});

test("an add and a move keep one gap: a move to where N4.1 put Payments, right of Fraud Detection, changes nothing", async () => {
  const n4 = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
  ]);
  const boxOf = (text: string, id: string) => {
    const b = boxes(text).find((e) => e.id === id);
    return b && { x: b.x, y: b.y, width: b.width, height: b.height };
  };
  const placed = boxOf(n4.text, "team_payments");
  assert.deepEqual(placed, { x: 1120, y: 202, width: 240, height: 96 }, "N4.1: 80 right of Fraud Detection");
  // the column N4.1 placed right of Fraud Detection stays there, and the one it stands right of in the row too
  for (const [id, anchor] of [
    ["team_payments", "team_fraud"],
    ["team_checkout", "team_discovery"],
  ] as const) {
    const ops = [{ op: "move", ids: [id], rightOf: anchor }];
    const stays = await apply(n4.text, ops);
    assert.equal(stays.unchanged, true, `${id} right of ${anchor}: nothing changed`);
    assert.equal(stays.report.format, undefined, `${id} right of ${anchor}: no drawing line`);
    // the change loop on the same move writes nothing: engine-kit-team-topology.test.ts's
  }
  // an add with the hint goes where N4.1's column went, and a move with the same hint leaves it there
  const hinted = await apply(SAMPLE, [{ op: "add", kind: "stream-aligned", name: "Payments", rightOf: "team_fraud" }]);
  assert.deepEqual(hinted.report.format, ["placed team_payments right of team_fraud"]);
  assert.deepEqual(boxOf(hinted.text, "team_payments"), placed, "the add's gap is the column's");
  const again = await apply(hinted.text, [{ op: "move", ids: ["team_payments"], rightOf: "team_fraud" }]);
  assert.equal(again.unchanged, true, "a move with the add's hint changes nothing");
});

test("a move or an add refused next to a neighbour offers the first free side to send instead, where one passes", async () => {
  const sendOf = (e: EngineRefusal): unknown => e.details.send;
  // team_b lies right of team_a, where team_c would go; below team_a is free
  const free = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
    { id: "team_c", type: "enabling", x: 1000, y: 600 },
  ]);
  const right = await refusal(free, [{ op: "move", ids: ["team_c"], rightOf: "team_a" }]);
  const move = { op: "move", ids: ["team_c"], below: "team_a" };
  assert.equal(right.code, "no-room");
  assert.equal(
    right.message,
    `op 0 (move): team_b lies right of team_a, where team_c would go; send instead ${JSON.stringify(move)}`,
  );
  assert.deepEqual(sendOf(right), move, "the op as data too");
  assert.deepEqual(
    (await apply(free, [move])).report.format,
    ["moved team_c below team_a"],
    "the op sent instead moves",
  );
  // team_c stands below team_a already: below would change nothing, so the next side, left of it
  const placedBelow = (await apply(free, [move])).text;
  const again = await refusal(placedBelow, [{ op: "move", ids: ["team_c"], rightOf: "team_a" }]);
  assert.deepEqual(sendOf(again), { op: "move", ids: ["team_c"], leftOf: "team_a" }, "never the side it stands on");

  // an add whose sweep finds no room right of the team at the bound: the add as it was, below the team
  const squeezed = await refusal(AT_THE_BOUND, [
    { op: "add", kind: "enabling", name: "Squeezed", rightOf: "team_edge" },
  ]);
  const add = { op: "add", kind: "enabling", name: "Squeezed", below: "team_edge" };
  assert.equal(squeezed.code, "no-room");
  assert.equal(
    squeezed.message,
    `op 0 (add): no room for team_squeezed right of team_edge within 50 slots; send instead ${JSON.stringify(add)}`,
  );
  assert.deepEqual(sendOf(squeezed), add);
  assert.deepEqual((await apply(AT_THE_BOUND, [add])).report.format, ["placed team_squeezed below team_edge"]);

  // the platform lies below team_a; right of it team_b stands already, left of it or above it parts int_ab: no side
  const paired = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 350 },
    ],
    [{ id: "int_ab", mode: "collaboration", x: 464, y: 212 }],
  );
  const below = await refusal(paired, [{ op: "move", ids: ["team_b"], below: "team_a" }]);
  assert.equal(
    below.message,
    "op 0 (move): team_p lies below team_a, where team_b would go; name another neighbour, or a person makes room " +
      "in the Team Topology modeler",
  );
  assert.equal(sendOf(below), undefined, "no op to send where no side passes and moves the team");

  // a side is free right of the second team, but an op to send names ids whole, and these the outline cuts
  const cutIds = await refusal(LONG_IDS, [{ op: "move", ids: [LONG_A], below: LONG_B }]);
  assert.equal(cutIds.code, "no-room");
  assert.doesNotMatch(cutIds.message, /send instead/);
  assert.equal(sendOf(cutIds), undefined);

  // a connect that finds two teams that do not face each other has no side to send: only its move, where one passes
  const facing = await refusal(free, [{ op: "connect", mode: "facilitating", between: ["team_c", "team_a"] }]);
  assert.equal(facing.code, "not-facing");
  assert.equal((sendOf(facing) as { op?: string } | undefined)?.op, "move", "a move, then the connect again");
});

test("a move or an add whose element would come between a pair offers the first side where the whole batch passes", async () => {
  const sendOf = (e: EngineRefusal): unknown => e.details.send;
  // int_pa lies in the corridor between team_a and the platform far below it; above the platform is in that corridor
  const nodes = [
    { id: "team_a", type: "stream-aligned" as const, x: 240, y: 200 },
    { id: "team_p", type: "platform" as const, x: 240, y: 600, width: 560 },
    { id: "team_c", type: "stream-aligned" as const, x: 1400, y: 1000 },
  ];
  const interactions = [{ id: "int_pa", mode: "x-as-a-service" as const, x: 316, y: 350 }];
  const corridor = topology(nodes, interactions);

  const moved = await refusal(corridor, [{ op: "move", ids: ["team_c"], above: "team_p" }]);
  const move = { op: "move", ids: ["team_c"], rightOf: "team_p" };
  assert.equal(moved.code, "pair-broken");
  assert.equal(
    moved.message,
    `op 0 (move): team_c would come between team_a and team_p and part int_pa from them; send instead ${JSON.stringify(move)}`,
  );
  assert.deepEqual(sendOf(moved), move, "the op as data too");
  assert.deepEqual((await apply(corridor, [move])).report.format, ["moved team_c right of team_p"]);

  const added = await refusal(corridor, [{ op: "add", kind: "stream-aligned", name: "Bookings", above: "team_p" }]);
  const add = { op: "add", kind: "stream-aligned", name: "Bookings", rightOf: "team_p" };
  assert.equal(added.code, "pair-broken");
  assert.equal(
    added.message,
    `op 0 (add): team_bookings would come between team_a and team_p and part int_pa from them; send instead ${JSON.stringify(add)}`,
  );
  assert.deepEqual(sendOf(added), add);
  assert.deepEqual((await apply(corridor, [add])).report.format, ["placed team_bookings right of team_p"]);

  // the side is tried with the whole batch: an earlier op puts a team right of the platform, so below it
  const first = { op: "add", kind: "enabling", name: "Coaching", rightOf: "team_p" };
  const batch = await refusal(corridor, [first, { op: "move", ids: ["team_c"], above: "team_p" }]);
  const below = { op: "move", ids: ["team_c"], below: "team_p" };
  assert.equal(batch.code, "pair-broken");
  assert.equal(
    batch.message,
    `op 1 (move): team_c would come between team_a and team_p and part int_pa from them; send instead ${JSON.stringify(below)}`,
  );
  assert.deepEqual(sendOf(batch), below);
  assert.deepEqual((await apply(corridor, [first, below])).report.format, [
    "placed team_coaching right of team_p",
    "moved team_c below team_p",
  ]);

  // every other side of the platform taken: no op to send, the words as they were
  const walled = topology(
    [
      ...nodes,
      { id: "team_r", type: "enabling", x: 900, y: 580 },
      { id: "team_d", type: "enabling", x: 450, y: 800 },
      { id: "team_l", type: "enabling", x: -100, y: 580 },
    ],
    interactions,
  );
  const none = await refusal(walled, [{ op: "move", ids: ["team_c"], above: "team_p" }]);
  assert.equal(
    none.message,
    "op 0 (move): team_c would come between team_a and team_p and part int_pa from them; name another neighbour for the move",
  );
  assert.equal(sendOf(none), undefined);
});

test("one batch: a remove of a neighbour an earlier op names, a fresh team removed with its interaction, ifAbsent on the batch's own pair", async () => {
  // an earlier add or move places next to what a later remove takes away, itself or along with a team
  const added = await refusal(SAMPLE, [
    { op: "add", kind: "enabling", name: "Security", rightOf: "team_fraud" },
    { op: "remove", ids: ["team_fraud"] },
  ]);
  assert.equal(added.code, "usage");
  assert.match(
    added.message,
    /^op 1 \(remove\): op 0 \(add\) places next to team_fraud; name another neighbour there, or remove team_fraud in an op before it$/,
  );
  const along = await refusal(SAMPLE, [
    { op: "move", ids: ["ann_fraud_handover"], below: "int_checkout_fraud" },
    { op: "remove", ids: ["team_fraud"] },
  ]);
  assert.equal(along.code, "usage");
  assert.match(along.message, /^op 1 \(remove\): op 0 \(move\) places next to int_checkout_fraud;/);
  // a team the batch added and connected goes with the interaction the batch made on it
  const fresh = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
    { op: "remove", ids: ["$payments"] },
  ]);
  assert.deepEqual(fresh.report.removed, [
    'stream-aligned team team_payments "Payments"',
    "x-as-a-service interaction int_platform_payments, with team_payments",
  ]);
  assert.equal(fresh.text, SAMPLE, "nothing of the two is left");
  // ifAbsent finds the interaction an earlier connect of the batch made on the pair
  const again = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
    {
      op: "connect",
      mode: "x-as-a-service",
      provider: "team_platform",
      consumer: "$payments",
      ifAbsent: true,
      as: "$again",
    },
  ]);
  assert.deepEqual(again.ids.created, ["team_payments", "int_platform_payments"]);
  assert.deepEqual(again.report.aliases, { $payments: "team_payments", $again: "int_platform_payments" });
  assert.ok(
    again.report.notes.includes(
      "int_platform_payments already connects team_platform and team_payments; connect added none (ifAbsent)",
    ),
    "the ifAbsent note names the batch's own interaction",
  );
});

test("the net before a write: repair would seat an interaction past the engine's bounds, so it is no-room", async () => {
  // the two teams overlap in a strip 20 wide at the bound: the seat's centre puts the interaction past it
  const edge = topology(
    [
      { id: "team_a", type: "stream-aligned", x: BOUND - 240, y: 0 },
      { id: "team_b", type: "platform", x: BOUND - 20, y: 150, width: 20 },
    ],
    [{ id: "int_ba", mode: "x-as-a-service", x: BOUND - 100, y: 84 }],
  );
  assert.equal(pairs(edge).get("int_ba"), "team_a|team_b", "seated on the two teams, off its centre");
  const refused = await TOPOLOGY.refusal(edge, { kind: "layout", mode: "repair" });
  assert.equal(refused.code, "no-room", "repair: no-room");
  assert.equal(refused.message, "repair would put int_ba outside the area the engine works in; nothing was changed");
});

test("a new team's place by type in a topology of lanes; a team is never resized", async () => {
  const out = await apply(RIDE_HAILING, [
    { op: "add", kind: "stream-aligned", name: "Rider Support", set: { description: "Answers riders" } },
    { op: "add", kind: "flow", name: "Second flow" },
  ]);
  assert.deepEqual(out.report.format, [
    "placed team_rider_support as the next lane, below team_platform, the first slot that parts no seated pair",
    "placed flow_second_flow above the teams",
  ]);
  const t = parsed(out.text).nodes.find((n) => n.id === "team_rider_support")!;
  assert.deepEqual(t.size, { width: 240, height: 96 }, "the schema model's default size");
  assert.equal(t.description, "Answers riders");
  assert.deepEqual(pairs(out.text), pairs(RIDE_HAILING), "every pair kept");
});

test("an id the outline cuts shows only as the outline shows it: in every line, refusal, alias and derived id", async () => {
  const out = await apply(LONG_IDS, [
    { op: "add", kind: "annotation", text: "A note", on: LONG_I, as: "$note" },
    { op: "set", id: LONG_A, set: { name: "A2" } },
    { op: "remove", ids: [LONG_P] },
  ]);
  const shown = JSON.stringify(out.report);
  assertClean("long ids", shown, TAIL);
  assert.ok(shown.includes(cut(LONG_A)), "the id as the outline shows it");
  assert.ok(
    out.ids.created.every((id) => id.length <= 60),
    "a derived id carries at most 40 characters of an end",
  );
  const e = await refusal(LONG_IDS, [{ op: "connect", mode: "collaboration", between: [LONG_A, LONG_P] }]);
  assertClean("a refusal on long ids", shownOf(e), TAIL);
});

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/team-topology/", import.meta.url);
/** the files of engine-out this test writes; engine-team-topology-place.test.ts writes the layouts' */
const EXAMPLE_FILE = /^example-\d+\.tt$/;
/** the layouts' files, as engine-team-topology-place.test.ts names them */
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.tt$/;

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const [i, ex] of teamTopologyEngine.catalog.examples.entries()) {
    const target = ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await apply(target, ex.ops);
    expected.set(`example-${i}.tt`, out.text);
  }
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (EXAMPLE_FILE.test(name)) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => EXAMPLE_FILE.test(name))
      .sort(),
    [...expected.keys()].sort(),
    "one file per example, no other",
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(
    other,
    [],
    "no file the R: test above and engine-team-topology-place.test.ts do not write and hold current",
  );
});

test("the catalog's kinds are the schema model's team types and interaction modes", () => {
  assert.deepEqual([...TEAM_KINDS], ["stream-aligned", "enabling", "complicated-subsystem", "platform"]);
  assert.deepEqual([...INTERACTION_MODES], ["collaboration", "x-as-a-service", "facilitating"]);
  assert.deepEqual(teamTopologyEngine.catalog.kinds, { team: [...TEAM_KINDS], interaction: [...INTERACTION_MODES] });
});
