/**
 * The engine kit (engine-kit.ts) on the Team Topology engine (src/team-topology/,
 * docs/local-designiq-phase-2.md 4.4 and 7): K1 to K15 over the template,
 * sample.tt, the Team Topology fixtures of apps/web's browser tests, the
 * validator's team-topology.tt, the corridor fixture, the outline-leak document
 * with its canaries (a canary as a key inside a position, which the serializer
 * drops), a topology with long ids and a CRLF copy the kit adds; the whole kit
 * again under a .ttm.json path but K13. Beside the kit: the N4 golden of 4.4
 * through the operations and redraw after it (the platform widened under every
 * column), the widenings redraw does not make, redraw over seeded random
 * topologies the operations build (where every pair has a seat, and over every
 * operation, with what 3.5 says redraw does not draw whole yet counted), the side
 * order, N4's refusal, the connect rules (not-facing,
 * pair-exists, direction), pair-broken, would-drop, the usage refusals, the ids,
 * references, what set, retype, move, remove and title report, K13's timings by
 * what an attempt runs, and the browser round trip's inputs: the engine's output
 * for every catalog example in test/fixtures/engine-out/team-topology/
 * (example-N.tt; team-topology-place.test.ts writes the layout modes' files
 * beside them), which this file holds current (DESIGNIQ_ENGINE_OUT=write
 * rewrites them) and apps/web/test/browser/engine-output.browser.test.ts
 * imports into the renderer.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { AppError } from "@designiq/http-kit";
import { checkModel } from "@miragon/design-iq-validator";
import {
  type InteractionMode,
  parseDocument,
  serializeDocument,
  type TeamNode,
  type TeamType,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";

import { type Applied, droppedFields, type GateTask } from "../src/index.ts";
import { cut } from "../src/kit/report.ts";
import { arrangementOf, BOUND, endsOf, rectOf } from "../src/team-topology/arrange.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import { INTERACTION_MODES, TEAM_KINDS } from "../src/team-topology/ops.ts";
import {
  type Box,
  gate,
  KIT,
  KIT_BOUND_MS,
  KIT_FILE_SYNTAX,
  KIT_MAX_DOC_BYTES,
  kitBoundOn,
  kitEdit,
  type KitFixture,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";

const PATH = "kit/topology.tt";
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const WEB = "../../../apps/web/test/browser/fixtures/team-topology/";

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

const DEFAULT_SIZE: Readonly<Record<TeamType, { width: number; height: number }>> = {
  "stream-aligned": { width: 240, height: 96 },
  enabling: { width: 120, height: 200 },
  "complicated-subsystem": { width: 170, height: 150 },
  platform: { width: 380, height: 130 },
};
const MODE_SIZE: Readonly<Record<InteractionMode, { width: number; height: number }>> = {
  collaboration: { width: 112, height: 72 },
  "x-as-a-service": { width: 88, height: 78 },
  facilitating: { width: 84, height: 84 },
};

/** a topology's text: teams and interactions as given, canonical */
function topology(
  nodes: { id: string; type: TeamType; x: number; y: number; width?: number; height?: number; label?: string }[],
  interactions: { id: string; mode: InteractionMode; x: number; y: number }[] = [],
  title = "Kit",
): string {
  return serializeDocument({
    version: 3,
    title,
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label ?? n.id,
      position: { x: n.x, y: n.y },
      size: { width: n.width ?? DEFAULT_SIZE[n.type].width, height: n.height ?? DEFAULT_SIZE[n.type].height },
    })),
    interactions: interactions.map((i) => ({
      id: i.id,
      mode: i.mode,
      position: { x: i.x, y: i.y },
      size: { ...MODE_SIZE[i.mode] },
    })),
    flows: [],
    annotations: [],
  });
}

const parsed = (text: string): TtDocument => {
  const out = parseDocument(JSON.parse(text.replaceAll("\r\n", "\n")));
  assert.ok(out.ok, "the kit's own text reads as a Team Topology");
  return out.document;
};

// ── the fixtures ────────────────────────────────────────────────────────────

const SAMPLE = read("../../notations/test/fixtures/sample.tt");
const ONLINE_SHOP = read(`${WEB}online-shop.tt`);
const RIDE_HAILING = read(`${WEB}ride-hailing.tt`);
const VALIDATOR = read("../../validator/test/fixtures/content-repo/landscape/team-topology.tt");

/**
 * The outline-leak test's document (apps/local/test/outline-leak.test.ts), as the
 * engine reads it: canaries in a key inside a position (the serializer drops it),
 * in foreign fields of the document and its elements, and in an annotation's
 * attachedTo that names nothing. The fill and stroke canaries of the outline's
 * copy stay out: no canary is a colour, and the schema model refuses any other.
 */
const LEAK = Array.from({ length: 9 }, canary);
const OUTLINE_LEAK = `${JSON.stringify(
  {
    version: 3,
    title: "Canary topology",
    $comment: LEAK[0],
    nodes: [
      {
        id: "team_a",
        type: "stream-aligned",
        label: "Checkout",
        position: { x: 240, y: 200, [LEAK[1]!]: 3 },
        size: { width: 240, height: 96 },
        "x-fill": LEAK[2],
        description: "Owns checkout.",
      },
      {
        id: "team_b",
        type: "platform",
        label: "Platform",
        position: { x: 240, y: 350 },
        size: { width: 380, height: 130 },
        "x-foreign": LEAK[3],
      },
    ],
    interactions: [
      {
        id: "int_ab",
        mode: "x-as-a-service",
        position: { x: 316, y: 284 },
        size: { width: 88, height: 78 },
        "x-fill": LEAK[4],
      },
    ],
    flows: [
      {
        id: "flow_1",
        label: "Flow of change",
        position: { x: 240, y: 82 },
        size: { width: 520, height: 64 },
        extra: { note: LEAK[5] },
      },
    ],
    annotations: [
      {
        id: "ann_1",
        text: "Visible note",
        position: { x: 660, y: 200 },
        size: { width: 200, height: 64 },
        attachedTo: LEAK[6],
      },
      {
        id: "ann_2",
        text: "On a team",
        position: { x: 660, y: 290 },
        size: { width: 200, height: 64 },
        attachedTo: "team_a",
      },
    ],
    [LEAK[7]!]: { nested: LEAK[8] },
  },
  null,
  2,
)}\n`;

/**
 * Ids longer than the outline shows (it cuts an id at 120 characters), each with
 * a canary in the tail it hides: two stream-aligned teams that overlap (tidy and
 * redraw move them), a platform below and an x-as-a-service seated on the second
 * team and the platform. A line may name these ids only as the outline shows them.
 */
const TAIL = Array.from({ length: 4 }, canary);
const LONG_A = `team_${"a".repeat(150)}${TAIL[0]}`;
const LONG_B = `team_${"b".repeat(150)}${TAIL[1]}`;
const LONG_P = `team_${"p".repeat(150)}${TAIL[2]}`;
const LONG_I = `int_${"i".repeat(150)}${TAIL[3]}`;
const LONG_IDS = topology(
  [
    { id: LONG_A, type: "stream-aligned", x: 240, y: 200, label: "A" },
    { id: LONG_B, type: "stream-aligned", x: 400, y: 200, label: "B" },
    { id: LONG_P, type: "platform", x: 240, y: 350, width: 800, label: "P" },
  ],
  [{ id: LONG_I, mode: "x-as-a-service", x: 564, y: 284 }],
);

/** two stream-aligned teams side by side */
const SMALL = topology([
  { id: "team_a", type: "stream-aligned", x: 240, y: 200, label: "Orders" },
  { id: "team_b", type: "stream-aligned", x: 560, y: 200, label: "Billing" },
]);
/** two teams of one name: a reference by that name is ambiguous */
const TWINS = topology([
  { id: "team_checkout", type: "stream-aligned", x: 240, y: 200, label: "Checkout" },
  { id: "team_checkout_eu", type: "stream-aligned", x: 560, y: 200, label: "Checkout" },
]);
/** a team at the engine's bound: nothing goes right of it */
const AT_THE_BOUND = topology([{ id: "team_edge", type: "stream-aligned", x: BOUND - 300, y: 200 }]);
/** a stream-aligned team below a platform: an x-as-a-service from it to the platform is upside down */
const UPSIDE_DOWN = topology(
  [
    { id: "team_platform", type: "platform", x: 240, y: 50 },
    { id: "team_orders", type: "stream-aligned", x: 240, y: 234 },
  ],
  [{ id: "int_orders_platform", mode: "facilitating", x: 318, y: 158 }],
);
/** an interaction that overlaps three teams, a narrow one in the gap: it connects no pair */
const THREE_TEAMS = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350 },
    { id: "team_c", type: "complicated-subsystem", x: 395, y: 297, width: 60, height: 52 },
  ],
  [{ id: "int_x", mode: "x-as-a-service", x: 316, y: 284 }],
);
/** a version 1 file with an interaction drawn as a line: its migration would drop it */
const VERSION_1 = JSON.stringify({
  version: 1,
  title: "Old",
  nodes: [
    { id: "team_a", type: "stream-aligned", label: "A", position: { x: 0, y: 0 }, size: { width: 240, height: 96 } },
    { id: "team_b", type: "platform", label: "B", position: { x: 0, y: 150 }, size: { width: 380, height: 130 } },
  ],
  interactions: [{ id: "int_old", mode: "x-as-a-service", source: "team_b", target: "team_a" }],
  flows: [],
});

const FIXTURES: KitFixture[] = [
  { name: "sample.tt", text: SAMPLE, canonical: true },
  { name: "online-shop.tt", text: ONLINE_SHOP, canonical: true },
  { name: "online-shop.v2.tt", text: read(`${WEB}online-shop.v2.tt`), canonical: false },
  { name: "online-shop.loose.tt", text: read(`${WEB}online-shop.loose.tt`), canonical: false },
  { name: "online-shop.foreign.tt", text: read(`${WEB}online-shop.foreign.tt`), canonical: false, foreign: true },
  { name: "ride-hailing.tt", text: RIDE_HAILING, canonical: true },
  { name: "the validator's team-topology.tt", text: VALIDATOR, canonical: false },
  {
    name: "team-topology.corridor.tt",
    text: read("../../notations/test/fixtures/team-topology.corridor.tt"),
    canonical: false,
  },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
];

const UNREADABLE = canary();
const BROKEN = `{"version": 3, "title": ${UNREADABLE}`;
/** sample.tt broken where a coordinate is, as the canary sweep breaks it */
const BROKEN_AT_X = canary();
const BROKEN_SAMPLE = SAMPLE.replace(/"x": 560/, `"x": ${BROKEN_AT_X}`);

function boxes(text: string): Box[] {
  const doc = parsed(text);
  return [
    ...[...doc.nodes, ...doc.flows, ...doc.annotations].map((e) => ({ id: e.id, layer: "shape", ...rectOf(e) })),
    ...doc.interactions.map((e) => ({ id: e.id, layer: "interaction", ...rectOf(e) })),
  ];
}

/** the first team of a text, by id */
const firstTeam = (text: string) => [...parsed(text).nodes].sort((a, b) => (a.id < b.id ? -1 : 1))[0];

// ── K13's topology ──────────────────────────────────────────────────────────

/** the blocks in a row of the large topology: more columns than rows, so it reads as columns */
const PER_ROW = 400;
const LAST = `${PER_ROW - 1}`;

/**
 * A topology near KIT_MAX_DOC_BYTES in columns (team-topology-place.test.ts builds
 * the same): rows of PER_ROW blocks, each two stream-aligned columns over a
 * platform, an enabling team left, a complicated-subsystem team right, four
 * seated interactions and a note; the last block of the first row has room on its
 * right, where a new column goes.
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
  unreadable: [
    { name: "broken", text: BROKEN, canary: UNREADABLE },
    { name: "sample.tt broken at a coordinate", text: BROKEN_SAMPLE, canary: BROKEN_AT_X },
  ],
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

// ── what the engine answers ─────────────────────────────────────────────────

/** the AppError a gated call throws */
async function refusal(text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<AppError> {
  try {
    await gate(SUBJECT, text, { kind: "apply", ops }, lint);
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("the batch is refused");
}

const apply = (text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<Applied> =>
  gate(SUBJECT, text, { kind: "apply", ops }, lint);

/** the AppError a gated call throws */
async function refusalOf(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("refused");
}

/** each interaction's ends, `a|b` in reading order, or `-` for none */
const pairs = (text: string): Map<string, string> =>
  new Map([...endsOf(parsed(text))].map(([id, e]) => [id, e.between ? e.between.join("|") : "-"]));

/** the validator's findings on a text, by rule */
const findings = (text: string): string[] =>
  (checkModel(text, { path: PATH, notation: "team-topology" }) ?? []).map((f) => f.ruleId);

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

const shownOf = (e: AppError): string => `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}`;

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
    warnings: [],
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
  assert.deepEqual(findings(out.text), [], "the validator finds nothing on it");
});

const laid = (text: string, mode: "tidy" | "redraw" | "repair", lint: "block" | "warn" = "block"): Promise<Applied> =>
  gate(SUBJECT, text, { kind: "layout", mode }, lint);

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
  assert.deepEqual(findings(out.text), [], "the validator finds nothing on it");
  assert.equal((await laid(out.text, "redraw")).unchanged, true, "a redraw of the redraw changes nothing");
  // tidy and repair leave N4's drawing as it is
  for (const mode of ["tidy", "repair"] as const) assert.equal((await laid(n4.text, mode)).unchanged, true, mode);
});

test("redraw widens no platform that reaches its column already: a seat the gap below a taller column keeps from it stays refused", async () => {
  // Test Automation as a column (120 by 200) makes the row of columns taller than Discovery and Checkout, so the
  // platform comes to lie further below them than an x-as-a-service reaches; at its width it still lies under both
  const tall = await apply(SAMPLE, [{ op: "retype", id: "team_test_automation", kind: "stream-aligned" }]);
  const e = await refusalOf(() => laid(tall.text, "redraw"));
  assert.equal(e.code, "team-topology-edit/pair-broken");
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
  assert.equal(e.code, "team-topology-edit/pair-broken");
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
async function redrawBreaks(text: string, out: Applied): Promise<{ kept: string[]; drawn: string[]; widened: number }> {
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
    if (!(await laid(out.text, "redraw", "warn")).unchanged) drawn.push("a redraw of the redraw moved");
  } catch (e) {
    assert.ok(e instanceof AppError && e.status < 500, "a redraw of the redraw answered or refused, never a bug");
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
  each: (where: string, text: string, redrawn: Applied | AppError) => Promise<void>,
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
        text = (await apply(text, ops, "warn")).text;
        counts.answered++;
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${where}: the batch answered or refused, never a bug`);
        continue;
      }
      let redrawn: Applied | AppError;
      try {
        redrawn = await laid(text, "redraw", "warn");
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${where}: redraw answered or refused, never a bug`);
        redrawn = e;
      }
      await each(where, text, redrawn);
    }
  }
  return counts;
}

/** the template, two columns and sample.tt: where the walks start */
async function walkStarts(): Promise<[string, string][]> {
  const template = (await import("@designiq/notations/templates")).templateFor("team-topology", "kit", "Kit")!;
  return [
    ["the template", template],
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
    if (redrawn instanceof AppError) {
      if (redrawn.code === "team-topology-edit/no-room") counts.noRoom++;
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
    if (redrawn instanceof AppError) {
      if (redrawn.code === "team-topology-edit/pair-broken") counts.pairBroken++;
      else if (redrawn.code === "team-topology-edit/no-room") counts.noRoom++;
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
  assert.equal(e.code, "team-topology-edit/pair-broken");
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
  assert.equal(e.code, "team-topology-edit/not-facing");
  assert.equal(e.status, 422);
  assert.match(e.message, /^op 0 \(connect\): team_platform and team_fraud do not face each other/);
  assert.match(e.message, /a person resizes or moves one of them in the Team Topology modeler/);
  assert.equal((e.details as { op?: number }).op, 0);
});

test("connect: a second interaction on a pair is pair-exists, with the set of the mode where it would pass", async () => {
  const same = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "team_fraud"] },
  ]);
  assert.equal(same.code, "team-topology-edit/pair-exists");
  assert.equal(
    same.message,
    "op 0 (connect): int_checkout_fraud already connects team_checkout and team_fraud; it is collaboration already",
  );
  const other = await refusal(SAMPLE, [
    { op: "connect", mode: "facilitating", between: ["team_fraud", "team_checkout"] },
  ]);
  assert.equal(other.code, "team-topology-edit/pair-exists");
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
  assert.equal(above.code, "team-topology-edit/direction");
  assert.match(above.message, /^op 0 \(connect\): team_a sits above team_b/);
  // a platform above the team it would serve
  const platform = await refusal(UPSIDE_DOWN, [
    { op: "remove", ids: ["int_orders_platform"] },
    { op: "connect", mode: "x-as-a-service", provider: "team_orders", consumer: "team_platform" },
  ]);
  assert.equal(platform.code, "team-topology-edit/direction");
  assert.match(platform.message, /^op 1 \(connect\): the platform team_platform sits above team_orders/);
  // side by side
  const side = await refusal(SMALL, [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
  ]);
  assert.equal(side.code, "team-topology-edit/not-facing");
  // an interaction connects two teams, never a flow or the same team twice
  const flow = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "flow_main"] },
  ]);
  assert.equal(flow.code, "team-topology-edit/usage");
  assert.match(flow.message, /^op 0 \(connect\): flow_main is a flow; an interaction connects two teams/);
  const twice = await refusal(SAMPLE, [
    { op: "connect", mode: "collaboration", between: ["team_checkout", "team_checkout"] },
  ]);
  assert.equal(twice.code, "team-topology-edit/usage");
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
  assert.equal(side.code, "team-topology-edit/not-facing");
  assert.match(
    side.message,
    /^op 0 \(set\): int_checkout_fraud sits between team_checkout and team_fraud side by side/,
  );
  const up = await refusal(UPSIDE_DOWN, [{ op: "set", id: "int_orders_platform", set: { mode: "x-as-a-service" } }]);
  assert.equal(up.code, "team-topology-edit/direction");
  assert.match(up.message, /^op 0 \(set\): the platform team_platform sits above team_orders/);
  const retyped = await refusal(SAMPLE, [{ op: "retype", id: "team_checkout", kind: "platform" }]);
  assert.equal(retyped.code, "team-topology-edit/direction");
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
  assert.equal(moved.code, "team-topology-edit/pair-broken");
  assert.match(
    moved.message,
    /^op 0 \(move\): the move would part int_checkout_fraud from team_checkout and team_fraud/,
  );
  const alone = await refusal(SAMPLE, [{ op: "move", ids: ["int_checkout_fraud"], below: "team_platform" }]);
  assert.equal(alone.code, "team-topology-edit/pair-broken");
  // int_x overlaps three teams, so it connects none; without team_c it would connect team_a and team_p
  assert.equal(pairs(THREE_TEAMS).get("int_x"), "-");
  const removed = await refusal(THREE_TEAMS, [
    { op: "title", name: "Three" },
    { op: "remove", ids: ["team_c"] },
  ]);
  assert.equal(removed.code, "team-topology-edit/pair-broken");
  assert.match(removed.message, /^op 1 \(remove\): without team_c, int_x would connect team_a and team_p/);
  // removed with it, the interaction goes too and nothing is left to part
  const both = await apply(THREE_TEAMS, [{ op: "remove", ids: ["team_c", "int_x"] }], "warn");
  assert.deepEqual(both.ids.removed, ["team_c", "int_x"]);
});

test("would-drop and parse: a version 1 file with an interaction as a line, an unreadable file", async () => {
  const drop = await refusal(VERSION_1, [{ op: "title", name: "New" }]);
  assert.equal(drop.code, "team-topology-edit/would-drop");
  assert.match(drop.message, /version 1 Team Topology with 1 interaction drawn as a line/);
  const parse = await refusal(BROKEN, [{ op: "title", name: "New" }]);
  assert.equal(parse.code, "team-topology-edit/parse");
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
    assert.equal(e.code, "team-topology-edit/usage", `case ${i}: usage`);
    assert.equal(e.status, 400, `case ${i}: a usage refusal`);
    assert.match(e.message, words, `case ${i}: the words`);
    assert.ok(!/Invalid|expected|received/.test(e.message), `case ${i}: no zod words`);
  }
});

test("references: a $alias, an exact unique name with a note, the closest ids for none, the ids for several", async () => {
  const named = await apply(SAMPLE, [{ op: "set", id: "Fraud Detection", set: { description: "Scores orders" } }]);
  assert.deepEqual(named.report.notes, ['"Fraud Detection" resolved to team_fraud']);
  assert.deepEqual(named.report.changed, ["team team_fraud: set description"]);
  const none = await refusal(SAMPLE, [{ op: "set", id: "team_frau", set: { description: "x" } }]);
  assert.equal(none.code, "team-topology-edit/not-found");
  assert.match(
    none.message,
    /^op 0 \(set\): no team, interaction, flow or annotation team_frau; candidates: team_fraud/,
  );
  const alias = await refusal(SAMPLE, [{ op: "set", id: "$nowhere", set: { description: "x" } }]);
  assert.equal(alias.code, "team-topology-edit/not-found");
  const twins = await refusal(TWINS, [{ op: "set", id: "Checkout", set: { description: "x" } }]);
  assert.equal(twins.code, "team-topology-edit/ambiguous");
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
    assert.equal(e.code, "team-topology-edit/not-found", `${what}: not-found`);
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
  assert.equal(taken.code, "team-topology-edit/exists");
  for (const id of ["tt-root", "constructor", "__implicitroot_1", "assoc_ann_fraud_handover"]) {
    const reserved = await refusal(SAMPLE, [{ op: "add", kind: "enabling", name: "A", id }]);
    assert.equal(reserved.code, "team-topology-edit/usage", `${id}: reserved`);
  }
  const connector = await refusal(topology([{ id: "assoc_ann_x", type: "stream-aligned", x: 240, y: 200 }]), [
    { op: "add", kind: "annotation", text: "A note", on: "assoc_ann_x", id: "ann_x" },
  ]);
  assert.equal(connector.code, "team-topology-edit/usage", "an annotation whose connector's id is taken");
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
    assert.equal(e.code, "team-topology-edit/usage", `${String(words)}: usage`);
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
  assert.equal(alone.code, "team-topology-edit/pair-broken", "an interaction moves only with both its teams");
});

test("a move says only what it did (N4.3 after N4.1): next to its neighbour, refused where another element lies, nothing at all where it stays", async () => {
  const n4 = await apply(SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
  ]);
  const tail = "; name another neighbour, or a person makes room in the Team Topology modeler";

  // Checkout lies right of Test Automation already, Discovery between them: the move cannot put it next to it
  const right = await refusal(n4.text, [{ op: "move", ids: ["team_checkout"], rightOf: "team_test_automation" }]);
  assert.equal(right.code, "team-topology-edit/no-room");
  assert.equal(
    right.message,
    `op 0 (move): team_discovery lies right of team_test_automation, where team_checkout would go${tail}`,
  );
  // Test Automation lies left of Checkout already, Discovery between them: no "nothing changed" beside a line
  const left = await refusal(n4.text, [{ op: "move", ids: ["team_test_automation"], leftOf: "team_checkout" }]);
  assert.equal(left.code, "team-topology-edit/no-room");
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
  assert.equal(outside.code, "team-topology-edit/no-room");
  assert.equal(
    outside.message,
    "op 0 (move): no room for team_near right of team_edge inside the area the engine works in; send instead " +
      '{"op":"move","ids":["team_near"],"below":"team_edge"}',
  );

  // Discovery stands next to Test Automation already: the move changes nothing and says only that
  const stays = await apply(n4.text, [{ op: "move", ids: ["team_discovery"], rightOf: "team_test_automation" }]);
  assert.equal(stays.unchanged, true, "nothing changed");
  assert.equal(stays.report.format, undefined, "and no drawing line");
  for (const dryRun of [false, true]) {
    const { out, io } = await kitEdit(
      SUBJECT,
      n4.text,
      [{ op: "move", ids: ["team_discovery"], rightOf: "team_test_automation" }],
      { dryRun },
    );
    assert.ok(out.ok && out.unchanged, `${dryRun ? "a dry run" : "an edit"}: nothing would change`);
    assert.equal(out.change.format, undefined, `${dryRun ? "a dry run" : "an edit"}: no drawing line`);
    assert.equal(io.writes, 0, "nothing written");
  }

  // Checkout stands right of Discovery as the columns stand apart: the move changes nothing, and the teams still do
  // not face, as the connect says
  const moved = await apply(n4.text, [{ op: "move", ids: ["team_checkout"], rightOf: "team_discovery" }]);
  assert.equal(moved.unchanged, true, "Checkout stands right of Discovery already");
  assert.equal(moved.report.format, undefined, "and no drawing line");
  const facing = await refusal(n4.text, [
    { op: "move", ids: ["team_checkout"], rightOf: "team_discovery" },
    { op: "connect", mode: "facilitating", between: ["team_test_automation", "team_checkout"] },
  ]);
  assert.equal(facing.code, "team-topology-edit/not-facing");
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
    for (const dryRun of [false, true]) {
      const { out, io } = await kitEdit(SUBJECT, n4.text, ops, { dryRun });
      assert.ok(out.ok && out.unchanged, `${id} right of ${anchor}, ${dryRun ? "a dry run" : "an edit"}: nothing`);
      assert.equal(io.writes, 0, `${id} right of ${anchor}: nothing written`);
    }
  }
  // an add with the hint goes where N4.1's column went, and a move with the same hint leaves it there
  const hinted = await apply(SAMPLE, [{ op: "add", kind: "stream-aligned", name: "Payments", rightOf: "team_fraud" }]);
  assert.deepEqual(hinted.report.format, ["placed team_payments right of team_fraud"]);
  assert.deepEqual(boxOf(hinted.text, "team_payments"), placed, "the add's gap is the column's");
  const again = await apply(hinted.text, [{ op: "move", ids: ["team_payments"], rightOf: "team_fraud" }]);
  assert.equal(again.unchanged, true, "a move with the add's hint changes nothing");
});

test("a move or an add refused next to a neighbour offers the first free side to send instead, where one passes", async () => {
  const sendOf = (e: AppError): unknown => (e.details as { send?: unknown } | undefined)?.send;
  // team_b lies right of team_a, where team_c would go; below team_a is free
  const free = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
    { id: "team_c", type: "enabling", x: 1000, y: 600 },
  ]);
  const right = await refusal(free, [{ op: "move", ids: ["team_c"], rightOf: "team_a" }]);
  const move = { op: "move", ids: ["team_c"], below: "team_a" };
  assert.equal(right.code, "team-topology-edit/no-room");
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
  assert.equal(squeezed.code, "team-topology-edit/no-room");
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
  assert.equal(cutIds.code, "team-topology-edit/no-room");
  assert.doesNotMatch(cutIds.message, /send instead/);
  assert.equal(sendOf(cutIds), undefined);

  // a connect that finds two teams that do not face each other has no side to send: only its move, where one passes
  const facing = await refusal(free, [{ op: "connect", mode: "facilitating", between: ["team_c", "team_a"] }]);
  assert.equal(facing.code, "team-topology-edit/not-facing");
  assert.equal((sendOf(facing) as { op?: string } | undefined)?.op, "move", "a move, then the connect again");
});

test("a move or an add whose element would come between a pair offers the first side where the whole batch passes", async () => {
  const sendOf = (e: AppError): unknown => (e.details as { send?: unknown } | undefined)?.send;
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
  assert.equal(moved.code, "team-topology-edit/pair-broken");
  assert.equal(
    moved.message,
    `op 0 (move): team_c would come between team_a and team_p and part int_pa from them; send instead ${JSON.stringify(move)}`,
  );
  assert.deepEqual(sendOf(moved), move, "the op as data too");
  assert.deepEqual((await apply(corridor, [move])).report.format, ["moved team_c right of team_p"]);

  const added = await refusal(corridor, [{ op: "add", kind: "stream-aligned", name: "Bookings", above: "team_p" }]);
  const add = { op: "add", kind: "stream-aligned", name: "Bookings", rightOf: "team_p" };
  assert.equal(added.code, "team-topology-edit/pair-broken");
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
  assert.equal(batch.code, "team-topology-edit/pair-broken");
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
  assert.equal(added.code, "team-topology-edit/usage");
  assert.match(
    added.message,
    /^op 1 \(remove\): op 0 \(add\) places next to team_fraud; name another neighbour there, or remove team_fraud in an op before it$/,
  );
  const along = await refusal(SAMPLE, [
    { op: "move", ids: ["ann_fraud_handover"], below: "int_checkout_fraud" },
    { op: "remove", ids: ["team_fraud"] },
  ]);
  assert.equal(along.code, "team-topology-edit/usage");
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
  for (const lint of ["block", "warn"] as const) {
    let refused: unknown;
    try {
      await gate(SUBJECT, edge, { kind: "layout", mode: "repair" }, lint);
    } catch (e) {
      refused = e;
    }
    assert.ok(refused instanceof AppError, `repair, lint ${lint}: refused with the house AppError`);
    assert.equal(refused.code, "team-topology-edit/no-room", `repair, lint ${lint}: no-room`);
    assert.equal(refused.message, "repair would put int_ba outside the area the engine works in; nothing was changed");
  }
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

test("an id the outline cuts shows only as the outline shows it: in every line, refusal, alias and derived id", async () => {
  const out = await apply(
    LONG_IDS,
    [
      { op: "add", kind: "annotation", text: "A note", on: LONG_I, as: "$note" },
      { op: "set", id: LONG_A, set: { name: "A2" } },
      { op: "remove", ids: [LONG_P] },
    ],
    "warn",
  );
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

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/team-topology/", import.meta.url);
/** the files of engine-out this test writes; team-topology-place.test.ts writes the layouts' */
const EXAMPLE_FILE = /^example-\d+\.tt$/;
/** the layouts' files, as team-topology-place.test.ts names them */
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.tt$/;

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const [i, ex] of teamTopologyEngine.catalog.examples.entries()) {
    const target =
      ex.on === "template"
        ? (await import("@designiq/notations/templates")).templateFor("team-topology", "kit", "Kit")!
        : FIXTURES.find((f) => f.name === ex.on)!.text;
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
    "no file the R: test above and team-topology-place.test.ts do not write and hold current",
  );
});

test("the catalog's kinds are the schema model's team types and interaction modes", () => {
  assert.deepEqual([...TEAM_KINDS], ["stream-aligned", "enabling", "complicated-subsystem", "platform"]);
  assert.deepEqual([...INTERACTION_MODES], ["collaboration", "x-as-a-service", "facilitating"]);
  assert.deepEqual(teamTopologyEngine.catalog.kinds, { team: [...TEAM_KINDS], interaction: [...INTERACTION_MODES] });
});
