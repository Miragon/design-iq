/**
 * The fixtures designIQ's tests run the Value Chain engine on: its engine kit
 * (engine-kit-value-chain.test.ts, by its subject engine-kit-value-chain-subject.ts,
 * and engine-kit-direct.test.ts), the layouts' own (engine-kit-value-chain-layout.test.ts,
 * with engine-kit-value-chain-layout-fixtures.ts) and the browser layouter check's
 * inputs (engine-out-value-chain.test.ts). The engine is the suite's package
 * (@miragon/value-chain-operations, ADR 0011, S1), whose own tests have fixtures of
 * their own; these are designIQ's, not a test file themselves. The chains they take
 * from the notations package, the validator's content repository and the web client's
 * browser round trip are read there, by their paths. The template says again what the
 * package's tests start from, for engine-kit-value-chain.test.ts to hold to designIQ's.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  type ChainConnection,
  COORDINATE_LIMIT,
  type DiagramElement,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

export const PATH = "kit/chain.vc.json";

/** a new value chain titled "Kit": designIQ's template, byte for byte, which the package's own tests start from too */
export const TEMPLATE = `{
  "connections": [],
  "elements": [],
  "meta": {
    "name": "Kit"
  },
  "schemaVersion": 1
}
`;

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

export const doc = (text: string): ValueChainDocument => parseDocumentJSON(text.replaceAll("\r\n", "\n"));

type Point = ChainConnection["waypoints"][number];

export const step = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): DiagramElement =>
  ({ id, elementType: "step", name: id, bounds: { x, y, width: 160, height: 60 }, ...extra }) as DiagramElement;
export const org = (id: string, x: number, y: number): DiagramElement => ({
  id,
  elementType: "orgUnit",
  name: id,
  bounds: { x, y, width: 130, height: 60 },
});
export const conn = (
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
export const chain = (elements: DiagramElement[], connections: ChainConnection[] = [], name = "Kit"): string =>
  serializeDocument({ schemaVersion: 1, meta: { name }, elements, connections });

// ── the fixtures ────────────────────────────────────────────────────────────

/** a file of the repository's, by its path from the root */
const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/** a chain apps/web's browser round trip opens in the renderer */
const web = (name: string): string => read(`apps/web/test/browser/fixtures/value-chain/${name}`);

/** made in the modeler: every route as its layouter draws it */
export const PORTER = read("packages/notations/test/fixtures/porter.vc.json");
const PORTER_WEB = web("porter.vc.json");
/** made in an older modeler: its sequences end short of the notch the layouter crops at today */
export const ORDER_TO_CASH = web("order-to-cash.vc.json");
/** keys unsorted and foreign keys: not in canonical form */
export const FOREIGN = web("order-to-cash.foreign.vc.json");
/** coordinates past the format's three decimals */
export const LOOSE = web("order-to-cash.loose.vc.json");
const VALIDATOR = read("packages/validator/test/fixtures/content-repo/landscape/value-chain.vc.json");

/** the outline-leak test's chain (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
export const LEAK = Array.from({ length: 6 }, canary);
export const OUTLINE_LEAK = `${JSON.stringify(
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
export const TAIL = Array.from({ length: 4 }, canary);
export const LONG_A = `step-${"a".repeat(150)}${TAIL[0]}`;
export const LONG_B = `step-${"b".repeat(150)}${TAIL[1]}`;
export const LONG_ORG = `org-${"o".repeat(150)}${TAIL[2]}`;
const LONG_SEQ = `seq-${"c".repeat(150)}${TAIL[3]}`;
export const LONG_IDS = chain(
  [step(LONG_A, 40, 40), step(LONG_B, 100, 60), org(LONG_ORG, 300, 300)],
  [conn(LONG_SEQ, "sequence", LONG_A, LONG_B)],
);

/**
 * A parent and a sub-step whose ids the outline cuts, each under or over a short
 * one, with a canary in each hidden tail: the has-sub-steps refusal names them
 * cut and offers no op to send instead, which would carry the whole id.
 */
export const KIN_TAIL = Array.from({ length: 2 }, canary);
export const LONG_PARENT = `step-${"p".repeat(150)}${KIN_TAIL[0]}`;
export const LONG_KID = `step-${"k".repeat(150)}${KIN_TAIL[1]}`;
export const LONG_KIN = chain(
  [step("step-parent", 40, 40), step(LONG_KID, 130, 145), step(LONG_PARENT, 600, 40), step("step-kid", 690, 145)],
  [conn("hier-1", "hierarchy", "step-parent", LONG_KID), conn("hier-2", "hierarchy", LONG_PARENT, "step-kid")],
);

export const SMALL = chain([step("step-orders", 40, 40), step("step-billing", 245, 40)], [], "Small");
/** two steps of one name: a reference by that name is ambiguous */
export const TWINS = chain([
  step("step-orders-de", 40, 40, { name: "Orders" }),
  step("step-orders-eu", 245, 40, { name: "Orders" }),
]);
/** a step at the format's bound: nothing fits after it */
export const AT_THE_BOUND = chain([step("step-edge", COORDINATE_LIMIT - 200, 40), step("step-low", 40, 40)]);

/** every fixture: whether it is in the engine's canonical form, whether it carries foreign fields */
export const FIXTURES: readonly { name: string; text: string; canonical: boolean; foreign?: boolean }[] = [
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
export const BROKEN = `{"schemaVersion": 1, "meta": {"name": ${UNREADABLE}`;
/** porter.vc.json broken where a coordinate is, as the canary sweep breaks it */
const BROKEN_AT_X = canary();
const BROKEN_PORTER = PORTER.replace(/"x": 460/, `"x": ${BROKEN_AT_X}`);
/** a bound with a key the schema model does not take: the canvas refuses it, so the engine does */
const STRICT_BOUNDS = canary();
const BOUNDS_NOTE = PORTER.replace(/"height": 60,/, `"height": 60, "note": "${STRICT_BOUNDS}",`);

/** the boxes of a text, as the kit compares them */
export function boxes(
  text: string,
): { id: string; layer: string; x: number; y: number; width: number; height: number }[] {
  return doc(text).elements.map((e) => ({ id: e.id, layer: "element", ...e.bounds }));
}

/** every unreadable value chain, each with the canary the parse refusal would quote */
export const UNREADABLES: readonly { name: string; text: string; canary: string }[] = [
  { name: "broken", text: BROKEN, canary: UNREADABLE },
  { name: "porter broken at a coordinate", text: BROKEN_PORTER, canary: BROKEN_AT_X },
  { name: "porter with a note in a bound", text: BOUNDS_NOTE, canary: STRICT_BOUNDS },
];

/** an id of a large value chain's: a prefix and a number of six digits */
export const largeId = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(6, "0")}`;

/**
 * Each hub a step between `preds` steps that precede it and `succs` steps that
 * follow it, and step-anchor on no chain: a bridge around a hub joins every step
 * before it to every step after it, preds times succs sequences.
 */
export function bowtie(preds: number, succs: number, hubs: readonly string[] = ["step-hub"]): string {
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

/**
 * `rounds` seeded random value chains, the same on every run (a linear
 * congruential generator from 7): 1 to 12 steps and up to 6 org units, each in a
 * random box, and sequences, hierarchies and assignments between random ends, no
 * pair twice. designIQ's engine kit redraws them through the gate
 * (engine-kit-value-chain.test.ts); the package's own tests redraw such chains directly.
 */
export function seededChains(rounds = 200): string[] {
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
  const chains: string[] = [];
  for (let round = 0; round < rounds; round++) {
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
    chains.push(chain(elements, connections));
  }
  return chains;
}
