/**
 * The engine kit (engine-kit.ts) on the Value Chain engine (src/value-chain/,
 * docs/local-designiq-phase-2.md 4.3, 7 and PR 7b): K1 to K15 over the template,
 * porter.vc.json, the four Value Chain fixtures of apps/web's browser tests, the
 * validator's value chain, the outline-leak test's chain with its canaries and a
 * chain whose ids are longer than the outline shows; the kit adds a CRLF copy of
 * the first canonical one. Beside the kit: the golden reports of 4.3's splices
 * (the remove that bridges and closes its gap, N3's step after Service with its
 * org unit, a splice that pushes the chain right, a re-splice, a new parent),
 * the refusals the rules give (not-allowed, cycle, has-sub-steps, kind), the
 * usage refusals of the hints, ids, redraw, the bounds, the read-back with its
 * attribution, the cap on a batch's bridges, K13's timings by what an attempt
 * runs, and the browser layouter check's inputs: the engine's output for every
 * catalog example in test/fixtures/engine-out/value-chain/ (example-N.vc.json),
 * which this file holds current (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts routes with the renderer's
 * own layouter and exports with the same bytes.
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
import { templateFor } from "@designiq/notations/templates";
import {
  type ChainConnection,
  COORDINATE_LIMIT,
  type DiagramElement,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { type Applied, EngineRefusal, type GateTask, type ModelLayoutMode } from "../src/index.ts";
import { cut } from "../src/kit/report.ts";
import { valueChainEngine } from "../src/value-chain/engine.ts";
import { writeChecked } from "../src/value-chain/read.ts";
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

const PATH = "kit/chain.vc.json";
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const WEB = "../../../apps/web/test/browser/fixtures/value-chain/";

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

const doc = (text: string): ValueChainDocument => parseDocumentJSON(text.replaceAll("\r\n", "\n"));

type Point = ChainConnection["waypoints"][number];

const step = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): DiagramElement =>
  ({ id, elementType: "step", name: id, bounds: { x, y, width: 160, height: 60 }, ...extra }) as DiagramElement;
const org = (id: string, x: number, y: number): DiagramElement => ({
  id,
  elementType: "orgUnit",
  name: id,
  bounds: { x, y, width: 130, height: 60 },
});
const conn = (
  id: string,
  connectionType: ChainConnection["connectionType"],
  source: string,
  target: string,
  waypoints: Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
): ChainConnection => ({ id, connectionType, source, target, waypoints });

/** a value chain's text, canonical */
const chain = (elements: DiagramElement[], connections: ChainConnection[] = [], name = "Kit"): string =>
  serializeDocument({ schemaVersion: 1, meta: { name }, elements, connections });

// ── the fixtures ────────────────────────────────────────────────────────────

/** made in the modeler: every route as its layouter draws it */
const PORTER = read("../../notations/test/fixtures/porter.vc.json");
const PORTER_WEB = read(`${WEB}porter.vc.json`);
/** made in an older modeler: its sequences end short of the notch the layouter crops at today */
const ORDER_TO_CASH = read(`${WEB}order-to-cash.vc.json`);
/** keys unsorted and foreign keys: not in canonical form */
const FOREIGN = read(`${WEB}order-to-cash.foreign.vc.json`);
/** coordinates past the format's three decimals */
const LOOSE = read(`${WEB}order-to-cash.loose.vc.json`);
const VALIDATOR = read("../../validator/test/fixtures/content-repo/landscape/value-chain.vc.json");

/** the outline-leak test's chain (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
const LEAK = Array.from({ length: 6 }, canary);
const OUTLINE_LEAK = `${JSON.stringify(
  {
    connections: [
      {
        connectionType: "sequence",
        id: "seq-1",
        source: "step-a",
        target: "step-b",
        waypoints: [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
        style: LEAK[0],
      },
    ],
    elements: [
      {
        bounds: { height: 60, width: 130, x: 615, y: 200 },
        elementType: "step",
        id: "step-a",
        name: "Order",
        link: LEAK[1],
      },
      {
        bounds: { height: 60, width: 130, x: 15, y: 20 },
        elementType: "step",
        id: "step-b",
        name: "Deliver",
        fill: LEAK[2],
      },
    ],
    meta: { name: "Canary chain", author: LEAK[3] },
    schemaVersion: 1,
    [LEAK[4]!]: LEAK[5],
  },
  null,
  2,
)}\n`;

/**
 * Ids longer than the outline shows (it cuts an id at 120 characters, apps/local's
 * outline/graph.ts), each with a canary in the tail it hides; the steps overlap,
 * so tidy and redraw move them, and their route reaches neither, so repair routes
 * it. A report or refusal may name these ids only as the outline shows them.
 */
const TAIL = Array.from({ length: 4 }, canary);
const LONG_A = `step-${"a".repeat(150)}${TAIL[0]}`;
const LONG_B = `step-${"b".repeat(150)}${TAIL[1]}`;
const LONG_ORG = `org-${"o".repeat(150)}${TAIL[2]}`;
const LONG_SEQ = `seq-${"c".repeat(150)}${TAIL[3]}`;
const LONG_IDS = chain(
  [step(LONG_A, 40, 40), step(LONG_B, 100, 60), org(LONG_ORG, 300, 300)],
  [conn(LONG_SEQ, "sequence", LONG_A, LONG_B)],
);

/**
 * A parent and a sub-step whose ids the outline cuts, each under or over a short
 * one, with a canary in each hidden tail: the has-sub-steps refusal names them
 * cut and offers no op to send instead, which would carry the whole id.
 */
const KIN_TAIL = Array.from({ length: 2 }, canary);
const LONG_PARENT = `step-${"p".repeat(150)}${KIN_TAIL[0]}`;
const LONG_KID = `step-${"k".repeat(150)}${KIN_TAIL[1]}`;
const LONG_KIN = chain(
  [step("step-parent", 40, 40), step(LONG_KID, 130, 145), step(LONG_PARENT, 600, 40), step("step-kid", 690, 145)],
  [conn("hier-1", "hierarchy", "step-parent", LONG_KID), conn("hier-2", "hierarchy", LONG_PARENT, "step-kid")],
);

const SMALL = chain([step("step-orders", 40, 40), step("step-billing", 245, 40)], [], "Small");
/** two steps of one name: a reference by that name is ambiguous */
const TWINS = chain([
  step("step-orders-de", 40, 40, { name: "Orders" }),
  step("step-orders-eu", 245, 40, { name: "Orders" }),
]);
/** a step at the format's bound: nothing fits after it */
const AT_THE_BOUND = chain([step("step-edge", COORDINATE_LIMIT - 200, 40), step("step-low", 40, 40)]);

const FIXTURES: KitFixture[] = [
  { name: "porter", text: PORTER, canonical: true },
  { name: "porter-web", text: PORTER_WEB, canonical: true },
  { name: "order-to-cash", text: ORDER_TO_CASH, canonical: true },
  { name: "order-to-cash.loose", text: LOOSE, canonical: false },
  { name: "order-to-cash.foreign", text: FOREIGN, canonical: false, foreign: true },
  { name: "validator", text: VALIDATOR, canonical: true },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
  { name: "at the bound", text: AT_THE_BOUND, canonical: true },
];

const UNREADABLE = canary();
const BROKEN = `{"schemaVersion": 1, "meta": {"name": ${UNREADABLE}`;
/** porter.vc.json broken where a coordinate is, as the canary sweep breaks it */
const BROKEN_AT_X = canary();
const BROKEN_PORTER = PORTER.replace(/"x": 460/, `"x": ${BROKEN_AT_X}`);
/** a bound with a key the schema model does not take: the canvas refuses it, so the engine does */
const STRICT_BOUNDS = canary();
const BOUNDS_NOTE = PORTER.replace(/"height": 60,/, `"height": 60, "note": "${STRICT_BOUNDS}",`);

function boxes(text: string): Box[] {
  return doc(text).elements.map((e) => ({ id: e.id, layer: "element", ...e.bounds }));
}

/** the first step of a text, by id */
const firstStep = (text: string): DiagramElement | undefined =>
  [...doc(text).elements].filter((e) => e.elementType === "step").sort((a, b) => (a.id < b.id ? -1 : 1))[0];

// ── a value chain near the size cap ─────────────────────────────────────────

const PER_ROW = 40;
const largeId = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(6, "0")}`;

/**
 * Rows of 40 steps in sequence, every third with a sub-step and the sub-step's
 * org unit, about 93 % of the size cap: what an op on a large value chain pushes,
 * re-splices and routes.
 */
function large(): string {
  const build = (n: number): string => {
    const elements: DiagramElement[] = [];
    const connections: ChainConnection[] = [];
    for (let i = 0; i < n; i++) {
      const x = 40 + (i % PER_ROW) * 220;
      const y = 40 + Math.floor(i / PER_ROW) * 400;
      elements.push({ ...step(largeId("step", i), x, y), name: `Step ${i} of the large chain` });
      if (i % PER_ROW > 0) {
        connections.push(
          conn(`seq-${i}`, "sequence", largeId("step", i - 1), largeId("step", i), [
            { x: x - 60, y: y + 30 },
            { x: x + 30, y: y + 30 },
          ]),
        );
      }
      if (i % 3 !== 0) continue;
      elements.push(step(largeId("sub", i), x, y + 120));
      connections.push(
        conn(`hier-${i}`, "hierarchy", largeId("step", i), largeId("sub", i), [
          { x: x + 80, y: y + 60 },
          { x: x + 80, y: y + 120 },
        ]),
      );
      elements.push(org(largeId("org", i), x + 15, y + 240));
      connections.push(
        conn(`assign-${i}`, "assignment", largeId("sub", i), largeId("org", i), [
          { x: x + 80, y: y + 180 },
          { x: x + 80, y: y + 240 },
        ]),
      );
    }
    return chain(elements, connections, "Large");
  };
  const SAMPLE = 600;
  const perStep = Buffer.byteLength(build(SAMPLE), "utf8") / SAMPLE;
  return build(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perStep));
}

let LARGE: string | undefined;
const largeChain = (): string => (LARGE ??= large());

/** K13's batch: a step spliced in after the first, which pushes nearly every element right and routes their connections */
const LARGE_OPS: Ops = [{ op: "add", kind: "step", name: "Large", after: largeId("step", 0) }];
/** a step after the first, 100 times: every one pushes nearly the whole chain, past the move budget */
const MANY_OPS: Ops = Array.from({ length: 100 }, (_, i) => ({
  op: "add",
  kind: "step",
  name: `Many ${i}`,
  after: largeId("step", 0),
}));

/**
 * step-hub with as many others on one side as fit near the cap (about 16,000):
 * `out` its successors, `in` its predecessors, `orgs` org units assigned to it,
 * `kids` its sub-steps, all in a grid right of it and below. What a splice next
 * to a large fan replaces, what a redraw lays out under one step, what a rake
 * under one parent draws.
 */
function fan(kind: "out" | "in" | "orgs" | "kids"): string {
  const build = (n: number): string => {
    const elements: DiagramElement[] = [step("step-hub", 40, 40)];
    const connections: ChainConnection[] = [];
    for (let i = 0; i < n; i++) {
      const x = 300 + (i % 100) * 220;
      const y = 140 + Math.floor(i / 100) * 100;
      const id = largeId(kind === "orgs" ? "org" : "step", i);
      elements.push(kind === "orgs" ? org(id, x, y) : step(id, x, y));
      connections.push(
        kind === "out"
          ? conn(largeId("seq", i), "sequence", "step-hub", id)
          : kind === "in"
            ? conn(largeId("seq", i), "sequence", id, "step-hub")
            : kind === "orgs"
              ? conn(largeId("assign", i), "assignment", "step-hub", id)
              : conn(largeId("hier", i), "hierarchy", "step-hub", id),
      );
    }
    return chain(elements, connections, "Fan");
  };
  const SAMPLE = 1_000;
  const perElement = Buffer.byteLength(build(SAMPLE), "utf8") / SAMPLE;
  return build(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perElement));
}

const FANS = new Map<string, string>();
const fanOf = (kind: "out" | "in" | "orgs" | "kids"): string => {
  let text = FANS.get(kind);
  if (text === undefined) FANS.set(kind, (text = fan(kind)));
  return text;
};

/** K17: a step right after Service, out of the chain: a move after Service splices it in where it stands */
const UNCHAINED = await (async () => {
  const ctx = { path: PATH, words: KIT_WORDS };
  const added = await valueChainEngine.apply(
    PORTER,
    [{ op: "add", kind: "step", name: "X", after: "step-service" }],
    ctx,
  );
  return (await valueChainEngine.apply(added.text, [{ op: "remove", ids: ["seq-service-x"] }], ctx)).text;
})();

const SUBJECT: KitSubject = {
  engine: valueChainEngine,
  path: PATH,
  fixtures: FIXTURES,
  noop: (text) => {
    const s = firstStep(text);
    return s ? [{ op: "set", id: s.id, set: { name: s.name } }] : undefined;
  },
  rename: (text) => {
    const s = firstStep(text);
    return s ? [{ op: "set", id: s.id, set: { name: `${s.name} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    {
      name: "outline-leak",
      text: OUTLINE_LEAK,
      canaries: LEAK,
      batches: [
        [{ op: "set", id: "step-a", set: { color: "#335DE5" }, unset: ["link"] }],
        [{ op: "add", kind: "step", name: "Ship", after: "step-a" }],
        [{ op: "remove", ids: ["step-a"], bridge: true }],
      ],
    },
    {
      name: "long ids",
      text: LONG_IDS,
      canaries: TAIL,
      batches: [
        [{ op: "add", kind: "step", name: "Next", after: LONG_A }],
        [{ op: "add", kind: "step", name: "Before", before: LONG_B }],
        [{ op: "connect", source: LONG_A, target: LONG_B }],
        [{ op: "connect", source: LONG_A, target: LONG_ORG, type: "hierarchy" }],
        [{ op: "connect", source: LONG_B, target: LONG_A, type: "hierarchy" }],
        [{ op: "remove", ids: [LONG_A], bridge: true }],
        [{ op: "move", ids: [LONG_B], under: LONG_A }],
        [{ op: "retype", id: LONG_ORG, kind: "step" }],
      ],
    },
    {
      name: "long ids under a parent",
      text: LONG_KIN,
      canaries: KIN_TAIL,
      batches: [
        [{ op: "remove", ids: ["step-parent"] }],
        [{ op: "remove", ids: ["step-parent"], bridge: true }],
        [{ op: "remove", ids: [LONG_PARENT] }],
        [{ op: "move", ids: ["step-parent"], under: LONG_KID }],
      ],
    },
  ],
  batch: (text, n): Ops => {
    const s = firstStep(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && s ? { op: "set", id: s.id, set: { name: `Kit ${i}` } } : { op: "add", kind: "step", name: `Kit ${i}` },
    );
  },
  unreadable: [
    { name: "broken", text: BROKEN, canary: UNREADABLE },
    { name: "porter broken at a coordinate", text: BROKEN_PORTER, canary: BROKEN_AT_X },
    { name: "porter with a note in a bound", text: BOUNDS_NOTE, canary: STRICT_BOUNDS },
  ],
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "step-billing", set: { name: "Invoicing" } }],
    coEdit: (text) => {
      const d = doc(text);
      return serializeDocument({ ...d, elements: d.elements.filter((e) => e.id !== "step-billing") });
    },
  },
  // K13 (docs/local-designiq-phase-2.md G9): one gated attempt that pushes nearly every element of the large
  // chain right and routes their connections anew. PR 7a set the Value Chain's bound at 4 s (kitBoundOn: 10 s
  // on windows-latest), so that a loaded run does not fail on it; PR 7b keeps it: on the VM it was built on,
  // the costliest attempts near the cap ("K13 timings" below: this one, a move before the first step, redraw,
  // a splice next to a fan of 16,000 sequences, three in one batch, a rake of 16,000 sub-steps drawn anew, a
  // redraw of 16,000 org units under one step) took 1.5 to 2.1 s alone and up to 2.6 s with the package's
  // other test files beside them. "K13 timings" prints the figures against G9's 2 s.
  large: { text: largeChain, ops: LARGE_OPS, boundMs: 4_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "step", name: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "step-nowhere", set: { name: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Orders", set: { name: "y" } }] },
    exists: { on: PORTER, ops: [{ op: "add", kind: "step", name: "Inbound", id: "step-inbound" }] },
    "not-allowed": { on: PORTER, ops: [{ op: "connect", source: "step-inbound", target: "step-operations" }] },
    cycle: {
      on: PORTER,
      ops: [{ op: "connect", source: "step-assembly", target: "step-operations", type: "hierarchy" }],
    },
    "has-sub-steps": { on: PORTER, ops: [{ op: "remove", ids: ["step-operations"] }] },
    kind: { on: PORTER, ops: [{ op: "retype", id: "step-inbound", kind: "orgUnit" }] },
    "no-room": { on: AT_THE_BOUND, ops: [{ op: "add", kind: "step", name: "Past", after: "step-edge" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
  moves: [
    {
      name: "a step out of its chain",
      text: UNCHAINED,
      batches: [[{ op: "move", ids: ["step-x"], after: "step-service" }]],
    },
  ],
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Value Chain engine`, () => check(SUBJECT));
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

const apply = (text: string, ops: Ops): Promise<Applied> => gate(SUBJECT, text, { kind: "apply", ops });
const layout = (text: string, mode: ModelLayoutMode): Promise<Applied> => gate(SUBJECT, text, { kind: "layout", mode });

const boundsOf = (text: string): Map<string, { x: number; y: number }> =>
  new Map(doc(text).elements.map((e) => [e.id, { x: e.bounds.x, y: e.bounds.y }]));
/** the pairs of elements whose boxes overlap (K7), by id */
function overlapsOf(text: string): string[] {
  const els = doc(text).elements;
  const out: string[] = [];
  for (const [i, a] of els.entries()) {
    for (const b of els.slice(i + 1)) {
      const p = a.bounds;
      const q = b.bounds;
      if (p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height) {
        out.push(`${a.id} on ${b.id}`);
      }
    }
  }
  return out;
}
const connectionsOf = (text: string): string[] =>
  doc(text)
    .connections.map((c) => `${c.id} ${c.connectionType} ${c.source} -> ${c.target}`)
    .sort();

test("4.3: removing step-outbound with bridge joins its neighbours and closes the gap, the steps after it moved left", async () => {
  const out = await apply(PORTER, [{ op: "remove", ids: ["step-outbound"], bridge: true }]);
  assert.deepEqual(out.report, {
    created: ["sequence seq-operations-marketing: step-operations -> step-marketing, bridging step-outbound"],
    changed: [],
    removed: [
      'step step-outbound "Outbound Logistics"',
      "sequence seq-2, with step-outbound",
      "sequence seq-3, with step-outbound",
    ],
    warnings: [],
    notes: [],
    format: [
      "moved step-marketing left to close the gap step-outbound left",
      "moved step-service left to close the gap step-outbound left",
      "re-routed seq-4: step-marketing and step-service moved",
    ],
  });
  assert.deepEqual(out.ids, {
    created: ["seq-operations-marketing"],
    changed: [],
    removed: ["step-outbound", "seq-2", "seq-3"],
  });
  const at = boundsOf(out.text);
  assert.deepEqual(at.get("step-marketing"), { x: 480, y: 120 }, "Marketing where Outbound was");
  assert.deepEqual(at.get("step-service"), { x: 690, y: 120 }, "Service where Marketing was");
  assert.deepEqual(at.get("step-assembly"), { x: 380, y: 229 }, "what lies left of the gap stays");
  const repaired = await layout(out.text, "repair");
  assert.equal(repaired.unchanged, true, "every route as the layouter draws it");
});

test("removing two neighbouring steps with bridge closes both gaps, right to left, with one line a moved step", async () => {
  for (const ids of [
    ["step-outbound", "step-marketing"],
    ["step-marketing", "step-outbound"],
  ]) {
    const out = await apply(PORTER, [{ op: "remove", ids, bridge: true }]);
    assert.deepEqual(out.report.created, [
      `sequence seq-operations-service: step-operations -> step-service, bridging ${ids[0]}`,
    ]);
    assert.deepEqual(out.report.notes, [], "no gap stays open");
    assert.deepEqual(out.report.format, [
      "moved step-service left to close the gaps step-marketing and step-outbound left",
    ]);
    assert.deepEqual(boundsOf(out.text).get("step-service"), { x: 480, y: 120 }, "Service where Outbound was");
  }
});

test("N3: Returns after Service with its org unit Kundendienst; a repair after it changes nothing", async () => {
  const out = await apply(PORTER, [
    { op: "add", kind: "step", name: "Returns", after: "Service", as: "$returns" },
    { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
  ]);
  assert.deepEqual(out.report, {
    created: [
      'step step-returns "Returns"',
      "sequence seq-service-returns: step-service -> step-returns",
      'org unit org-kundendienst "Kundendienst"',
      "assignment assign-returns-kundendienst: step-returns -> org-kundendienst",
    ],
    aliases: { $returns: "step-returns" },
    changed: [],
    removed: [],
    warnings: [],
    notes: ['"Service" resolved to step-service'],
    format: ["placed step-returns after step-service", "placed org-kundendienst below step-returns"],
  });
  const at = boundsOf(out.text);
  assert.deepEqual(at.get("step-returns"), { x: 1095, y: 122 }, "45 right of Service, on its centre line");
  assert.deepEqual(at.get("org-kundendienst"), { x: 1110, y: 227 }, "45 below Returns, centred");
  const repaired = await layout(out.text, "repair");
  assert.equal(repaired.unchanged, true, "a repair after it gives the same bytes");
});

test("a splice in the middle of the chain pushes the chain right of it, and the report says which connection it replaced", async () => {
  const out = await apply(PORTER, [{ op: "add", kind: "step", name: "Quality", after: "step-operations" }]);
  assert.deepEqual(out.report, {
    created: [
      'step step-quality "Quality"',
      "sequence seq-operations-quality: step-operations -> step-quality",
      "sequence seq-quality-outbound: step-quality -> step-outbound",
    ],
    changed: [],
    removed: [
      "sequence seq-2: step-operations -> step-outbound, replaced by seq-operations-quality and seq-quality-outbound",
    ],
    warnings: [],
    notes: [],
    format: [
      "placed step-quality after step-operations",
      "moved step-marketing right to make room for step-quality",
      "moved step-outbound right to make room for step-quality",
      "moved step-service right to make room for step-quality",
      "re-routed seq-3: step-outbound and step-marketing moved",
      "re-routed seq-4: step-marketing and step-service moved",
    ],
  });
  assert.deepEqual(out.ids.removed, ["seq-2"]);
  const at = boundsOf(out.text);
  assert.deepEqual(at.get("step-quality"), { x: 485, y: 122 });
  assert.deepEqual(at.get("step-outbound"), { x: 690, y: 120 }, "45 right of Quality");
  assert.deepEqual(at.get("step-service"), { x: 1110, y: 120 });
  assert.deepEqual(at.get("step-testing"), { x: 380, y: 319 }, "what starts left of the splice stays");
  const before = await apply(PORTER, [{ op: "add", kind: "step", name: "Quality", before: "step-outbound" }]);
  assert.deepEqual(
    connectionsOf(before.text).filter((c) => /quality/.test(c)),
    [
      "seq-operations-quality sequence step-operations -> step-quality",
      "seq-quality-outbound sequence step-quality -> step-outbound",
    ],
    "before splices between the step's predecessor and the step",
  );
  assert.deepEqual(boundsOf(before.text).get("step-quality"), { x: 480, y: 122 }, "in the step's place");
  assert.deepEqual(boundsOf(before.text).get("step-outbound"), { x: 685, y: 120 }, "the step pushed 45 right of it");
});

test("move re-splices a step before another, with its sub-steps and org units; under gives it a new parent", async () => {
  const out = await apply(PORTER, [{ op: "move", ids: ["step-service"], before: "step-marketing" }]);
  assert.deepEqual(out.report, {
    created: [
      "sequence seq-outbound-service: step-outbound -> step-service",
      "sequence seq-service-marketing: step-service -> step-marketing",
    ],
    changed: [],
    removed: [
      "sequence seq-4: step-marketing -> step-service, as step-service moves",
      "sequence seq-3: step-outbound -> step-marketing, replaced by seq-outbound-service and seq-service-marketing",
    ],
    warnings: [],
    notes: [],
    format: ["moved step-service before step-marketing", "moved step-marketing right to make room for step-service"],
  });
  assert.deepEqual(boundsOf(out.text).get("step-service"), { x: 690, y: 120 });
  assert.deepEqual(boundsOf(out.text).get("step-marketing"), { x: 885, y: 120 });

  const testing = await apply(PORTER, [{ op: "move", ids: ["step-testing"], after: "step-service" }]);
  assert.deepEqual(
    testing.report.format?.slice(0, 2),
    ["moved step-testing after step-service", "moved org-development along with step-testing"],
    "its org unit goes along",
  );
  const t = boundsOf(testing.text);
  assert.equal(t.get("step-testing")!.x, 1095, "45 right of Service");
  assert.deepEqual(
    {
      x: t.get("org-development")!.x - t.get("step-testing")!.x,
      y: t.get("org-development")!.y - t.get("step-testing")!.y,
    },
    { x: 15, y: 105 },
    "where it lay under Testing",
  );
  assert.deepEqual(
    testing.report.removed,
    ["hierarchy hier-2: step-operations -> step-testing, as step-testing moves"],
    "a sub-step spliced into the top chain takes its new neighbour's parents: none",
  );
  assert.deepEqual(testing.report.created, ["sequence seq-service-testing: step-service -> step-testing"]);

  const under = await apply(PORTER, [{ op: "move", ids: ["step-outbound"], under: "step-operations" }]);
  assert.deepEqual(under.report.created, [
    "sequence seq-operations-marketing: step-operations -> step-marketing, bridging step-outbound",
    "hierarchy hier-operations-outbound: step-operations -> step-outbound",
  ]);
  assert.deepEqual(under.report.removed, [
    "sequence seq-2: step-operations -> step-outbound, as step-outbound moves",
    "sequence seq-3: step-outbound -> step-marketing, as step-outbound moves",
  ]);
  assert.match(under.report.format?.[0] ?? "", /^moved step-outbound under step-operations/);
  assert.equal(
    (await layout(under.text, "repair")).unchanged,
    true,
    "the rake under Operations drawn as the canvas draws it",
  );

  const already = await apply(PORTER, [{ op: "move", ids: ["step-outbound"], after: "step-operations" }]);
  assert.equal(already.unchanged, true, "a step already after its neighbour stays");
  assert.deepEqual(already.report.notes, ["op 0 (move): step-outbound follows step-operations already; nothing moved"]);
});

test("a move that splices a step in where it stands says it stayed: no line says it moved", async () => {
  // a step right after Service, out of the chain: a move after Service puts it in the chain where it is
  const added = await apply(PORTER, [{ op: "add", kind: "step", name: "X", after: "step-service" }]);
  const loose = await apply(added.text, [{ op: "remove", ids: ["seq-service-x"] }]);
  const out = await apply(loose.text, [{ op: "move", ids: ["step-x"], after: "step-service" }]);
  assert.deepEqual(out.report.created, ["sequence seq-service-x: step-service -> step-x"]);
  assert.deepEqual(out.report.format, ["put step-x after step-service, where it was"]);
  assert.deepEqual(boundsOf(out.text).get("step-x"), boundsOf(loose.text).get("step-x"), "where it was");
});

test("the rules: not-allowed, cycle, has-sub-steps and kind, each naming its op, with an op to send instead where one passes", async () => {
  const cases: [string, Ops, string, string][] = [
    [
      "a second sequence on a pair",
      [{ op: "connect", source: "step-inbound", target: "step-operations" }],
      "not-allowed",
      "op 0 (connect): step-inbound and step-operations have a sequence already (seq-1); a pair takes one connection of a type",
    ],
    [
      "an assignment the other way round",
      [{ op: "connect", source: "org-development", target: "step-testing" }],
      "not-allowed",
      "op 0 (connect): step-testing and org-development have an assignment already (assign-1); a pair takes one connection of a type",
    ],
    [
      "a self connection",
      [{ op: "connect", source: "step-inbound", target: "step-inbound" }],
      "not-allowed",
      "op 0 (connect): step-inbound is not connected to itself",
    ],
    [
      "a hierarchy to an org unit",
      [{ op: "connect", source: "step-inbound", target: "org-development", type: "hierarchy" }],
      "not-allowed",
      "op 0 (connect): a hierarchy connects two steps; org-development is an org unit",
    ],
    [
      "two org units",
      [
        { op: "add", kind: "orgUnit", name: "Sales", for: "step-marketing" },
        { op: "connect", source: "org-sales", target: "org-development" },
      ],
      "not-allowed",
      "op 1 (connect): two org units are not connected; an org unit is assigned to a step",
    ],
    [
      "a hierarchy cycle",
      [{ op: "connect", source: "step-assembly", target: "step-operations", type: "hierarchy" }],
      "cycle",
      "op 0 (connect): step-operations is above step-assembly in the hierarchy already; a hierarchy does not run in a circle",
    ],
    [
      "a step under its own sub-step",
      [{ op: "move", ids: ["step-operations"], under: "step-testing" }],
      "cycle",
      "op 0 (move): step-testing is under step-operations; a step does not go under itself or its own sub-steps",
    ],
    [
      "a step with sub-steps",
      [{ op: "remove", ids: ["step-operations"], bridge: true }],
      "has-sub-steps",
      "op 0 (remove): step-operations has sub-steps (step-assembly, step-testing); remove them with it; send instead " +
        '{"op":"remove","ids":["step-operations","step-assembly","step-testing"],"bridge":true}',
    ],
    [
      "a step retyped",
      [{ op: "retype", id: "step-inbound", kind: "orgUnit" }],
      "kind",
      "op 0 (retype): step-inbound is a step; a step never becomes an org unit, nor an org unit a step: remove it " +
        "and add one of the other kind",
    ],
  ];
  for (const [what, ops, code, message] of cases) {
    for (const lint of ["block", "warn"] as const) {
      const e = await refusal(PORTER, ops, lint);
      assert.equal(e.code, `value-chain-edit/${code}`, `${what}, lint ${lint}: the code`);
      assert.equal(e.status, 422, `${what}, lint ${lint}: a model refusal`);
      assert.equal(e.message, message, `${what}, lint ${lint}: the message`);
    }
  }
  const e = await refusal(PORTER, [{ op: "remove", ids: ["step-operations"], bridge: true }]);
  const send = (e.details as { send?: Record<string, unknown> }).send;
  assert.deepEqual(send, { op: "remove", ids: ["step-operations", "step-assembly", "step-testing"], bridge: true });
  const sent = await apply(PORTER, [send!]);
  for (const id of ["step-operations", "step-assembly", "step-testing"]) {
    assert.ok(sent.ids.removed.includes(id), `the op to send instead passes: it removes ${id}`);
  }
  // a send that would not pass is not offered: the sub-step's own org unit stays, but a later op fails on it
  const withLater = await refusal(PORTER, [
    { op: "remove", ids: ["step-operations"] },
    { op: "set", id: "step-assembly", set: { name: "x" } },
  ]);
  assert.equal(withLater.code, "value-chain-edit/has-sub-steps");
  assert.ok(!/send instead/.test(withLater.message), "no op offered that would fail on the next op");
  // the same kind is no change
  const same = await apply(PORTER, [{ op: "retype", id: "step-inbound", kind: "step" }]);
  assert.equal(same.unchanged, true, "retype to its own kind changes nothing");
  // ifAbsent keeps the connection the pair has, and the alias names it
  const kept = await apply(PORTER, [
    { op: "connect", source: "step-inbound", target: "step-operations", ifAbsent: true, as: "$seq" },
  ]);
  assert.equal(kept.unchanged, true);
  assert.deepEqual(kept.report.aliases, { $seq: "seq-1" });
  assert.deepEqual(kept.report.notes, [
    "seq-1 already connects step-inbound and step-operations as a sequence; connect added none (ifAbsent)",
  ]);
});

test("has-sub-steps offers the remove to send instead only with whole ids, and at most 20 of them", async () => {
  const kid = await refusal(LONG_KIN, [{ op: "remove", ids: ["step-parent"] }]);
  assert.equal(kid.code, "value-chain-edit/has-sub-steps");
  assert.equal(kid.message, `op 0 (remove): step-parent has sub-steps (${cut(LONG_KID)}); remove them with it`);
  assert.equal((kid.details as { send?: unknown }).send, undefined, "no op carrying the sub-step's whole id");
  const parent = await refusal(LONG_KIN, [{ op: "remove", ids: [LONG_PARENT] }]);
  assert.equal(parent.code, "value-chain-edit/has-sub-steps");
  assert.equal(parent.message, `op 0 (remove): ${cut(LONG_PARENT)} has sub-steps (step-kid); remove them with it`);
  assert.equal((parent.details as { send?: unknown }).send, undefined, "no op repeating the parent's whole id");
  const brood = (n: number): string =>
    chain(
      [
        step("step-parent", 40, 40),
        ...Array.from({ length: n }, (_, i) => step(largeId("step-kid", i), 130, 145 + i * 90)),
      ],
      Array.from({ length: n }, (_, i) => conn(largeId("hier", i), "hierarchy", "step-parent", largeId("step-kid", i))),
    );
  for (const [n, offered] of [
    [20, true],
    [21, false],
  ] as const) {
    const e = await refusal(brood(n), [{ op: "remove", ids: ["step-parent"] }]);
    assert.equal(e.code, "value-chain-edit/has-sub-steps", `${n} sub-steps`);
    assert.equal(/; send instead /.test(e.message), offered, `${n} sub-steps: an op to send instead in the message`);
    const send = (e.details as { send?: { ids: string[] } }).send;
    assert.equal(send?.ids.length, offered ? n + 1 : undefined, `${n} sub-steps: the op to send instead`);
  }
});

test("usage: hints a kind does not take, a link on an org unit, coordinates, a connection's fields; never zod's words", async () => {
  const cases: [Ops, RegExp][] = [
    [[{ op: "add", kind: "orgUnit", name: "Sales" }], /^op 0 \(add\): an org unit goes below a step: for names it$/],
    [
      [{ op: "add", kind: "orgUnit", name: "Sales", after: "step-inbound" }],
      /^op 0 \(add\): an org unit goes below a step: for names it, not after$/,
    ],
    [
      [{ op: "add", kind: "step", name: "S", for: "step-inbound" }],
      /^op 0 \(add\): for places an org unit; a step goes after, before or under a step$/,
    ],
    [
      [{ op: "add", kind: "step", name: "S", after: "step-inbound", under: "step-operations" }],
      /^op 0 \(add\): one placement hint at most \(after, before or under\)$/,
    ],
    [
      [{ op: "add", kind: "step", name: "S", after: "org-development" }],
      /^op 0 \(add\): after names a step; org-development is an org unit$/,
    ],
    [
      [{ op: "add", kind: "orgUnit", name: "Sales", for: "step-testing", set: { link: "x" } }],
      /^op 0 \(add\): link is a step's; an org unit has none$/,
    ],
    [
      [{ op: "set", id: "org-development", set: { link: "x" } }],
      /^op 0 \(set\): link is a step's; an org unit has none$/,
    ],
    [
      [{ op: "set", id: "seq-1", set: { name: "x" } }],
      /^op 0 \(set\): seq-1 is a connection; set takes an element's name, color and link$/,
    ],
    [[{ op: "move", ids: ["step-inbound"] }], /^op 0 \(move\): move names where, with one of after, before or under$/],
    [
      [{ op: "move", ids: ["org-development"], after: "step-inbound" }],
      /^op 0 \(move\): org-development is an org unit/,
    ],
    [
      [{ op: "move", ids: ["step-operations"], after: "step-testing" }],
      /^op 0 \(move\): step-testing moves with step-operations \(it lies under it\); name a step outside it$/,
    ],
    [[{ op: "set", id: "step-inbound", set: { color: "blue" } }], /^op 0 \(set\): set\.color is a hex colour/],
    [[{ op: "add", kind: "step", name: "S", bounds: {} }], /positions are computed; name a neighbour/],
    [
      [{ op: "add", kind: "step", name: "S", id: "vc-root" }],
      /^op 0 \(add\): the id vc-root is reserved by the modeler$/,
    ],
    // an id no later op could name: one a reference reads as an alias, one that is blank in a line
    [[{ op: "add", kind: "step", name: "S", id: "$step" }], /^op 0 \(add\): the id \$step starts with "\$"/],
    [[{ op: "add", kind: "orgUnit", name: "O", for: "step-inbound", id: " \u0000" }], /^op 0 \(add\): the id is blank/],
    [
      [{ op: "connect", source: "step-inbound", target: "org-development", type: "assignment", id: "$assign" }],
      /^op 0 \(connect\): the id \$assign starts with "\$"/,
    ],
    [[{ op: "teleport", ids: ["step-inbound"] }], /^op 0 \(teleport\): no such operation/],
  ];
  for (const [ops, message] of cases) {
    const e = await refusal(PORTER, ops);
    assert.equal(e.code, "value-chain-edit/usage", `${JSON.stringify(ops)}: usage`);
    assert.equal(e.status, 400);
    assert.match(e.message, message);
  }
  // the connect above is refused for its id alone: with an id a later op can name it is answered
  const own = await apply(PORTER, [
    { op: "connect", source: "step-inbound", target: "org-development", type: "assignment", id: "assign-own" },
  ]);
  assert.deepEqual(own.report.created, ["assignment assign-own: step-inbound -> org-development"]);
});

test("set, title and remove: what each changes, the colour and the link by their keys, never their values", async () => {
  const out = await apply(PORTER, [
    { op: "set", id: "step-inbound", set: { name: "Inbound", color: "#335DE5", link: "inbound-details" } },
    { op: "set", id: "step-service", set: { color: "" } },
    { op: "set", id: "org-development", set: { name: "Development" } },
    { op: "title", name: "Porter" },
    { op: "remove", ids: ["seq-4", "assign-1"] },
    { op: "remove", ids: ["step-nowhere"], ifExists: true },
  ]);
  assert.deepEqual(out.report.changed, [
    'step step-inbound: name "Inbound"; set color, link',
    "step step-service: removed color",
    'org unit org-development: name "Development"',
    'title "Porter"',
  ]);
  assert.deepEqual(out.report.removed, [
    "sequence seq-4: step-marketing -> step-service",
    "assignment assign-1: step-testing -> org-development",
  ]);
  assert.deepEqual(out.ids.changed, ["step-inbound", "step-service", "org-development"]);
  const d = doc(out.text);
  const inbound = d.elements.find((e) => e.id === "step-inbound")!;
  assert.equal(inbound.color, "#335DE5");
  assert.equal((inbound as { link?: string }).link, "inbound-details");
  assert.equal(d.elements.find((e) => e.id === "step-service")!.color, undefined);
  assert.equal(d.meta.name, "Porter");
  const unset = await apply(out.text, [{ op: "set", id: "step-inbound", unset: ["color", "link"] }]);
  assert.deepEqual(unset.report.changed, ["step step-inbound: removed color, link"]);
  // removing a step takes its connections, and leaves its org units
  const gone = await apply(PORTER, [{ op: "remove", ids: ["step-testing"] }]);
  assert.deepEqual(gone.report.removed, [
    'step step-testing "Testing"',
    "assignment assign-1, with step-testing",
    "hierarchy hier-2, with step-testing",
  ]);
  assert.ok(boundsOf(gone.text).has("org-development"), "the org unit stays");
  assert.equal((await layout(gone.text, "repair")).unchanged, true, "the rake under Operations as the canvas draws it");
});

test("ids: step- and org- from names, connections from their ends without their prefixes, a collision numbered", async () => {
  const out = await apply(chain([]), [
    { op: "add", kind: "step", name: "Marketing & Sales", as: "$a" },
    { op: "add", kind: "step", name: "Marketing & Sales", after: "$a", as: "$b" },
    { op: "add", kind: "step", name: "支払い", after: "$b", as: "$c" },
    { op: "add", kind: "orgUnit", name: "Vertrieb Süd", for: "$a" },
    { op: "add", kind: "step", name: `${"Very long ".repeat(20)}name`, under: "$a" },
    { op: "connect", source: "$c", target: "$a" },
    { op: "connect", source: "$c", target: "$a", type: "hierarchy", id: "hier-own" },
  ]);
  assert.deepEqual(out.ids.created, [
    "step-marketing-sales",
    "step-marketing-sales_2",
    "seq-marketing-sales-marketing-sales-2",
    "step-1",
    "seq-marketing-sales-2-1",
    "org-vertrieb-sud",
    "assign-marketing-sales-vertrieb-sud",
    "step-very-long-very-long-very-long-very-long",
    "hier-marketing-sales-very-long-very-long-very-long-very-long",
    "seq-1-marketing-sales",
    "hier-own",
  ]);
  const taken = await refusal(PORTER, [{ op: "add", kind: "step", name: "x", id: "seq-1" }]);
  assert.equal(taken.code, "value-chain-edit/exists");
  assert.equal(taken.message, "op 0 (add): seq-1 is taken; name another id or none");
});

test("a step without a hint goes right of the value chain, top-aligned; the first one at the origin", async () => {
  const first = await apply(chain([]), [{ op: "add", kind: "step", name: "First" }]);
  assert.deepEqual(boundsOf(first.text).get("step-first"), { x: 40, y: 40 });
  assert.deepEqual(first.report.format, ["placed step-first at the value chain's origin"]);
  const next = await apply(PORTER, [{ op: "add", kind: "step", name: "Next" }]);
  assert.deepEqual(boundsOf(next.text).get("step-next"), { x: 1095, y: 120 });
  assert.deepEqual(next.report.format, ["placed step-next right of the value chain"]);
  const sub = await apply(PORTER, [{ op: "add", kind: "step", name: "Inspection", under: "step-operations" }]);
  assert.deepEqual(sub.report.created, [
    'step step-inspection "Inspection"',
    "hierarchy hier-operations-inspection: step-operations -> step-inspection",
  ]);
  assert.equal(sub.report.format?.[0], "placed step-inspection under step-operations, further down where it was free");
  assert.equal((await layout(sub.text, "repair")).unchanged, true, "its rake as the canvas draws it");
});

test("redraw: the sequence chain in a row, sub-steps under their parent, org units under their step", async () => {
  const out = await layout(PORTER, "redraw");
  const at = boundsOf(out.text);
  assert.deepEqual(
    ["step-inbound", "step-operations", "step-outbound", "step-marketing", "step-service"].map((id) => at.get(id)),
    [
      { x: 60, y: 120 },
      { x: 275, y: 120 },
      { x: 490, y: 120 },
      { x: 705, y: 120 },
      { x: 920, y: 120 },
    ],
    "the chain in one row, 45 apart",
  );
  assert.deepEqual(at.get("step-assembly"), { x: 370, y: 229 }, "a sub-step right of its parent's middle, 45 below");
  assert.deepEqual(at.get("step-testing"), { x: 370, y: 319 }, "the next one 30 below it");
  assert.deepEqual(at.get("org-development"), { x: 385, y: 424 }, "an org unit centred under its step");
  assert.ok(out.report.format?.includes("redrew step-operations in row 1"));
  assert.ok(out.report.format?.includes("redrew step-assembly under step-operations"));
  assert.equal((await layout(out.text, "repair")).unchanged, true, "every route as the canvas draws it");
  assert.equal((await layout(out.text, "redraw")).unchanged, true, "a redraw of a redraw is the same");
  // a branch starts a row of its own below, right of the step it branches from; a step on no chain a row of its own
  const branched = await layout(
    chain(
      [step("step-a", 0, 0), step("step-b", 500, 500), step("step-c", 900, 0), step("step-d", 300, 900)],
      [conn("seq-ab", "sequence", "step-a", "step-b"), conn("seq-ac", "sequence", "step-a", "step-c")],
    ),
    "redraw",
  );
  const b = boundsOf(branched.text);
  assert.deepEqual(
    ["step-a", "step-b", "step-c", "step-d"].map((id) => b.get(id)),
    [
      { x: 0, y: 0 },
      { x: 205, y: 120 },
      { x: 205, y: 0 },
      { x: 0, y: 240 },
    ],
    "the successor highest up goes on in the row, the other starts a row below, right of their predecessor",
  );
});

test("a gap a removed step leaves stays open where closing it would put an element on one that stays, and the note says so", async () => {
  const withOrgs = await apply(PORTER, [
    { op: "add", kind: "orgUnit", name: "Logistics", for: "step-outbound" },
    { op: "add", kind: "orgUnit", name: "Sales", for: "step-marketing" },
  ]);
  const out = await apply(withOrgs.text, [{ op: "remove", ids: ["step-outbound"], bridge: true }]);
  assert.deepEqual(out.report.notes, [
    "op 0 (remove): the gap step-outbound leaves stays open: closing it would put org-sales on step-assembly",
  ]);
  assert.deepEqual(out.report.format ?? [], [], "nothing moved");
  assert.deepEqual(
    boundsOf(out.text).get("step-marketing"),
    boundsOf(withOrgs.text).get("step-marketing"),
    "Marketing stays where it was",
  );
  assert.deepEqual(overlapsOf(out.text), [], "no element on another");
  assert.equal((await layout(out.text, "repair")).unchanged, true, "every route as the canvas draws it");
});

test("a slot taken all the way down is no-room after 50 slots, naming what is in the way; a shorter obstacle is swept past", async () => {
  const wall = (height: number): string =>
    chain([step("step-a", 40, 40), { ...step("step-wall", 130, 100), bounds: { x: 130, y: 100, width: 160, height } }]);
  const e = await refusal(wall(1_700), [{ op: "add", kind: "step", name: "X", under: "step-a" }]);
  assert.equal(e.code, "value-chain-edit/no-room");
  assert.equal(
    e.message,
    "op 0 (add): no free place for step-x under step-a within 50 slots down: step-x would lie on step-wall; " +
      "move step-wall with edit_model first",
  );
  const past = await apply(wall(600), [{ op: "add", kind: "step", name: "X", under: "step-a" }]);
  assert.deepEqual(past.report.format?.[0], "placed step-x under step-a, further down where it was free");
  assert.deepEqual(boundsOf(past.text).get("step-x"), { x: 130, y: 715 }, "the first free slot below the obstacle");
  assert.deepEqual(overlapsOf(past.text), []);
});

test("redraw: a head taller than the bodies before it in its row starts right of them", async () => {
  const tall = chain(
    [
      step("step-a", 40, 40),
      step("step-b", 400, 40, { bounds: { x: 400, y: 40, width: 160, height: 200 } }),
      org("org-1", 40, 400),
      org("org-2", 300, 400),
    ],
    [
      conn("seq-1", "sequence", "step-a", "step-b"),
      conn("assign-1", "assignment", "step-a", "org-1"),
      conn("assign-2", "assignment", "step-a", "org-2"),
    ],
  );
  const out = await layout(tall, "redraw");
  const at = boundsOf(out.text);
  assert.deepEqual(at.get("org-2"), { x: 205, y: 145 }, "the second org unit under step-a reaches past it");
  assert.deepEqual(at.get("step-b"), { x: 380, y: 40 }, "step-b 45 right of org-2, not 45 right of step-a");
  assert.deepEqual(overlapsOf(out.text), []);
});

test("redraw: no element on another and a fixed point, over seeded random value chains", async () => {
  // a seeded linear congruential generator: the same chains on every run
  let seed = 7;
  const random = (): number => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const int = (lo: number, hi: number): number => lo + Math.floor(random() * (hi - lo + 1));
  const box = (): DiagramElement["bounds"] => ({
    x: int(-500, 2000),
    y: int(-500, 2000),
    width: int(20, 400),
    height: int(10, 300),
  });
  const problems: string[] = [];
  for (let round = 0; round < 200; round++) {
    const steps = int(1, 12);
    const orgs = int(0, 6);
    const elements: DiagramElement[] = [
      ...Array.from({ length: steps }, (_, i) => step(`step-${i}`, 0, 0, { bounds: box() })),
      ...Array.from({ length: orgs }, (_, i) => ({ ...org(`org-${i}`, 0, 0), bounds: box() })),
    ];
    const connections: ChainConnection[] = [];
    const pairs = new Set<string>();
    for (let i = int(0, steps * 2); i > 0; i--) {
      const type = (["sequence", "hierarchy", "assignment"] as const)[int(0, 2)]!;
      let a = `step-${int(0, steps - 1)}`;
      let b = type === "assignment" ? `org-${int(0, orgs - 1)}` : `step-${int(0, steps - 1)}`;
      if ((type === "assignment" && orgs === 0) || a === b) continue;
      if (type === "assignment" && random() < 0.3) [a, b] = [b, a];
      const pair = `${type} ${[a, b].sort().join(" ")}`;
      if (pairs.has(pair)) continue;
      pairs.add(pair);
      connections.push(conn(`c-${connections.length}`, type, a, b));
    }
    const text = chain(elements, connections);
    const out = await layout(text, "redraw");
    const on = overlapsOf(out.text);
    if (on.length > 0) problems.push(`round ${round}: ${on.slice(0, 3).join(", ")}`);
    if (!(await layout(out.text, "redraw")).unchanged) problems.push(`round ${round}: a redraw of the redraw moved`);
  }
  assert.deepEqual(problems, []);
});

test("the bounds: no op puts an element past the format's limit, and redraw keeps the drawing inside", async () => {
  const e = await refusal(AT_THE_BOUND, [{ op: "add", kind: "step", name: "Past", after: "step-edge" }]);
  assert.equal(e.code, "value-chain-edit/no-room");
  assert.equal(
    e.message,
    "op 0 (add): step-past would leave the value chain's bounds after step-edge; move step-edge with edit_model first",
  );
  const pushed = await refusal(AT_THE_BOUND, [{ op: "add", kind: "step", name: "Pushing", before: "step-edge" }]);
  assert.equal(pushed.code, "value-chain-edit/no-room");
  const redrawn = await layout(AT_THE_BOUND, "redraw");
  assert.ok(
    doc(redrawn.text).elements.every((el) => el.bounds.x + el.bounds.width <= COORDINATE_LIMIT),
    "redraw draws inside the bounds",
  );
});

test("an id the outline cuts shows only as the outline shows it: in every line, refusal, alias and derived id", async () => {
  const shown: string[] = [];
  const answers: Ops[] = [
    [{ op: "add", kind: "step", name: "Next", after: LONG_A, as: "$n" }],
    [{ op: "remove", ids: [LONG_A], bridge: true }],
    [{ op: "connect", source: LONG_B, target: LONG_A, type: "hierarchy" }],
    [{ op: "move", ids: [LONG_A], under: LONG_B }],
  ];
  for (const ops of answers) {
    const out = await apply(LONG_IDS, ops);
    shown.push(JSON.stringify(out.report), ...out.ids.created);
  }
  for (const ops of [
    [{ op: "connect", source: LONG_A, target: LONG_B }],
    [{ op: "retype", id: LONG_A, kind: "orgUnit" }],
    [{ op: "set", id: `${LONG_A}x`, set: { name: "x" } }],
  ] as Ops[]) {
    const e = await refusal(LONG_IDS, ops);
    shown.push(e.message, JSON.stringify(e.details ?? {}));
  }
  for (const mode of ["tidy", "redraw", "repair"] as const)
    shown.push(JSON.stringify((await layout(LONG_IDS, mode)).report));
  for (const text of shown) {
    for (const c of TAIL) assert.ok(!text.includes(c.slice(0, 8)), "no part of an id the outline hides");
  }
});

test("the engine reads back the text it writes: a finding there names the op that made it, else it is an engine bug", () => {
  const d = doc(PORTER);
  const selfLoop: ValueChainDocument = {
    ...d,
    connections: [...d.connections, conn("seq-loop", "sequence", "step-inbound", "step-inbound")],
  };
  assert.throws(
    () => writeChecked(selfLoop, (id) => (id === "seq-loop" ? { op: 2, verb: "connect" } : undefined)),
    (e: unknown) =>
      e instanceof EngineRefusal &&
      e.code === "not-allowed" &&
      e.category === "model" &&
      e.message ===
        "op 2 (connect): the value chain it writes breaks the format's rules at seq-loop; nothing was changed",
  );
  assert.throws(
    () => writeChecked(selfLoop, () => undefined),
    (e: unknown) => e instanceof EngineRefusal && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(
    writeChecked(d, () => undefined),
    PORTER,
    "a value chain the canvas reads is written as the serializer writes it",
  );
});

test("layout modes: tidy, redraw and repair, and nothing else", async () => {
  assert.deepEqual(valueChainEngine.layoutModes, ["tidy", "redraw", "repair"]);
  await assert.rejects(
    gate(SUBJECT, PORTER, { kind: "layout", mode: "expand" as ModelLayoutMode }),
    (e: unknown) =>
      e instanceof AppError && e.code === "value-chain-edit/usage" && /tidy, redraw, repair/.test(e.message),
  );
});

// ── K13 ─────────────────────────────────────────────────────────────────────

/** G9 on this runner, for the diagnostics */
const G9_MS = kitBoundOn(KIT_BOUND_MS);

test("K13 timings: one gated attempt near the cap for each costly op, and redraw", async (t) => {
  // tidy and repair print theirs in value-chain-layout.test.ts, the move budget and the bridge cap in their own
  // tests below; the cheap ops (a title, an org unit, a connect) cost the read, the write and the gate, which
  // these include
  const after = (anchor: string, name: string): Record<string, unknown> => ({
    op: "add",
    kind: "step",
    name,
    after: anchor,
  });
  const tasks: [string, () => string, GateTask][] = [
    [
      "a step after the first (nearly every element pushed, its routes drawn)",
      largeChain,
      { kind: "apply", ops: LARGE_OPS },
    ],
    [
      "a step removed with bridge (its gap checked against every element)",
      largeChain,
      { kind: "apply", ops: [{ op: "remove", ids: [largeId("step", 1)], bridge: true }] },
    ],
    [
      "a step moved before the first (a re-splice and a push)",
      largeChain,
      { kind: "apply", ops: [{ op: "move", ids: [largeId("step", 3)], before: largeId("step", 0) }] },
    ],
    ["redraw", largeChain, { kind: "layout", mode: "redraw" }],
    [
      "a step after a step with a successor fan (each of its sequences replaced)",
      () => fanOf("out"),
      { kind: "apply", ops: [after("step-hub", "Fan")] },
    ],
    [
      "three steps after it, one after another, in one batch (the fan replaced three times)",
      () => fanOf("out"),
      { kind: "apply", ops: [after("step-hub", "Fan 1"), after("step-fan-1", "Fan 2"), after("step-fan-2", "Fan 3")] },
    ],
    [
      "a step before a step with a predecessor fan",
      () => fanOf("in"),
      { kind: "apply", ops: [{ op: "add", kind: "step", name: "Fan", before: "step-hub" }] },
    ],
    [
      "a sub-step under a step with a sub-step fan (its whole rake drawn anew)",
      () => fanOf("kids"),
      { kind: "apply", ops: [{ op: "add", kind: "step", name: "Fan", under: "step-hub" }] },
    ],
    ["redraw of a step with an org unit fan", () => fanOf("orgs"), { kind: "layout", mode: "redraw" }],
  ];
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const slow: string[] = [];
  for (const [what, text, task] of tasks) {
    const big = text();
    const bytes = Buffer.byteLength(big, "utf8");
    assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${what}: near the cap, ${bytes} bytes`);
    // the gate runs the engine inline, on this thread, and each run reads the text anew
    const timing = await kitTimed(bound, async () => {
      try {
        await gate(SUBJECT, big, task, "warn");
        return "answered";
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
        return `refused ${e.code}`;
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)} (${timing.out}; G9 here: under ${G9_MS} ms)`);
    if (timing.ms >= bound) slow.push(`${what}: ${kitTook(timing)}`);
  }
  assert.deepEqual(slow, [], `every attempt under ${bound} ms`);
});

test("the move budget: a batch that would move more elements than it allows is no-room, not a long wait", async (t) => {
  const big = largeChain();
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const timing = await kitTimed(bound, () => refusal(big, MANY_OPS, "warn"));
  const e = timing.out;
  t.diagnostic(
    `K13 ${process.platform}: 100 steps after the first, refused at the move budget: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`,
  );
  assert.ok(timing.ms < bound, `refused in ${kitTook(timing)}`);
  assert.equal(e.code, "value-chain-edit/no-room");
  assert.match(
    e.message,
    /^op \d+ \(add\): making room for step-many-\d+ would move more than 1,000,000 elements in this batch; split the batch or move elements apart first$/,
  );
});

// ── the bridges ─────────────────────────────────────────────────────────────

/**
 * Each hub a step between `preds` steps that precede it and `succs` steps that
 * follow it, and step-anchor on no chain: a bridge around a hub joins every step
 * before it to every step after it, preds times succs sequences.
 */
function bowtie(preds: number, succs: number, hubs: readonly string[] = ["step-hub"]): string {
  const elements: DiagramElement[] = [step("step-anchor", 4_000, 40)];
  const connections: ChainConnection[] = [];
  const rows = Math.max(preds, succs, 1);
  for (const [h, hub] of hubs.entries()) {
    const top = 40 + h * (rows + 2) * 100;
    elements.push(step(hub, 1_000, top));
    for (let i = 0; i < preds; i++) {
      elements.push(step(largeId(`${hub}-p`, i), 40, top + i * 100));
      connections.push(conn(largeId(`seq-${hub}-p`, i), "sequence", largeId(`${hub}-p`, i), hub));
    }
    for (let i = 0; i < succs; i++) {
      elements.push(step(largeId(`${hub}-s`, i), 2_000, top + i * 100));
      connections.push(conn(largeId(`seq-${hub}-s`, i), "sequence", hub, largeId(`${hub}-s`, i)));
    }
  }
  return chain(elements, connections, "Bowtie");
}

/** a bowtie near the size cap: about 9,000 steps before the hub and as many after it */
function largeBowtie(): string {
  const SAMPLE = 500;
  const perPair = Buffer.byteLength(bowtie(SAMPLE, SAMPLE), "utf8") / SAMPLE;
  return bowtie(Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perPair), Math.floor((KIT_MAX_DOC_BYTES * 0.93) / perPair));
}

test("bridges: a remove or a move that would bridge more than 2,000 sequences in a batch is no-room, before any is made", async () => {
  const over = bowtie(50, 50);
  const removed = await refusal(over, [{ op: "remove", ids: ["step-hub"], bridge: true }]);
  assert.equal(removed.code, "value-chain-edit/no-room");
  assert.equal(
    removed.message,
    "op 0 (remove): bridging step-hub would add more than 2,000 sequences in this batch; remove step-hub without " +
      "bridge and connect the steps that need it yourself",
  );
  const moved = await refusal(over, [{ op: "move", ids: ["step-hub"], after: "step-anchor" }]);
  assert.equal(moved.code, "value-chain-edit/no-room");
  assert.equal(
    moved.message,
    "op 0 (move): moving step-hub would add more than 2,000 sequences in this batch to bridge the chain it leaves; " +
      "remove its sequences first and connect the steps that need it yourself",
  );
  // at the cap: 40 times 50 sequences are made
  const at = await apply(bowtie(40, 50), [{ op: "remove", ids: ["step-hub"], bridge: true }]);
  assert.equal(at.ids.created.length, 2_000, "2,000 bridges pass");
  // the cap is the batch's: two hubs of 1,200 bridges each, in one remove or in two
  const two = bowtie(30, 40, ["step-hub-a", "step-hub-b"]);
  const one = await refusal(two, [{ op: "remove", ids: ["step-hub-a", "step-hub-b"], bridge: true }]);
  assert.match(one.message, /^op 0 \(remove\): bridging step-hub-b would add more than 2,000 sequences in this batch/);
  const apart = await refusal(two, [
    { op: "remove", ids: ["step-hub-a"], bridge: true },
    { op: "remove", ids: ["step-hub-b"], bridge: true },
  ]);
  assert.match(
    apart.message,
    /^op 1 \(remove\): bridging step-hub-b would add more than 2,000 sequences in this batch/,
  );
  assert.equal(
    (await apply(two, [{ op: "remove", ids: ["step-hub-a"], bridge: true }])).ids.created.length,
    1_200,
    "one hub's bridges pass",
  );
});

test("K13: a bridge near the cap that would add millions of sequences is refused under the bound", async (t) => {
  const big = largeBowtie();
  const bytes = Buffer.byteLength(big, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const tasks: [string, Ops][] = [
    ["a hub removed with bridge", [{ op: "remove", ids: ["step-hub"], bridge: true }]],
    ["a hub moved out of its chain", [{ op: "move", ids: ["step-hub"], after: "step-anchor" }]],
  ];
  for (const [what, ops] of tasks) {
    const timing = await kitTimed(bound, () => refusal(big, ops, "warn"));
    t.diagnostic(
      `K13 ${process.platform}: ${what}, refused at the bridge cap: ${kitTook(timing)} (G9 here: under ${G9_MS} ms)`,
    );
    assert.equal(timing.out.code, "value-chain-edit/no-room", what);
    assert.ok(timing.ms < bound, `${what}: refused in ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

// ── the browser layouter check's inputs ─────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/value-chain/", import.meta.url);
/** the files of engine-out this test writes; value-chain-layout.test.ts writes the layouts' */
const EXAMPLE_FILE = /^example-\d+\.vc\.json$/;

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const [i, ex] of valueChainEngine.catalog.examples.entries()) {
    const target =
      ex.on === "template" ? templateFor("value-chain", "kit", "Kit")! : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await apply(target, ex.ops);
    expected.set(`example-${i}.vc.json`, out.text);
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
