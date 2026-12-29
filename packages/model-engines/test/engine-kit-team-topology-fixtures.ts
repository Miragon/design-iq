/**
 * The fixtures designIQ's tests run the Team Topology engine on: its engine kit
 * (engine-kit-team-topology.test.ts, by its subject engine-kit-team-topology-subject.ts,
 * and engine-kit-direct.test.ts), the placement's and the layouts' own
 * (engine-kit-team-topology-place.test.ts, with engine-kit-team-topology-place-fixtures.ts)
 * and the browser round trip's inputs (engine-out-team-topology.test.ts). The engine is
 * the suite's package (@miragon/team-topologies-operations, ADR 0011, S1), whose own tests
 * have fixtures of their own; these are designIQ's, not a test file themselves. The
 * topologies they take from the notations package, the validator's content repository and
 * the web client's browser round trip are read there, by their paths. The template says
 * again what the package's tests start from, for engine-kit-team-topology.test.ts to hold
 * to designIQ's.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import type { Rect } from "@miragon/modeler-operations";
import type { Ops } from "@miragon/modeler-operations/conformance";
import {
  type InteractionMode,
  TEAM_TYPES,
  type TeamNode,
  type TeamType,
  Topology,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";
import { type InteractionEnds, interactionEnds } from "@miragon/team-topologies-schema-model/interactions";

export const PATH = "kit/topology.tt";

/**
 * The engine's bound: it places nothing past this, in either axis (src/engine/bounds.ts of
 * the package, which exports it nowhere). A larger bound shows in the fixtures at it, which
 * would no longer be refused as no-room; a smaller one is for the package's own tests to show.
 */
export const BOUND = 1_000_000;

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
export function topology(
  nodes: { id: string; type: TeamType; x: number; y: number; width?: number; height?: number; label?: string }[],
  interactions: { id: string; mode: InteractionMode; x: number; y: number }[] = [],
): string {
  return Topology.of({
    version: 3,
    title: "Kit",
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
  }).text();
}

export const parsed = (text: string): TtDocument => Topology.parse(text.replaceAll("\r\n", "\n")).document;

/** an element's box */
const rectOf = ({ position, size }: Pick<TeamNode, "position" | "size">): Rect => ({
  x: position.x,
  y: position.y,
  width: size.width,
  height: size.height,
});
/** the teams each interaction connects, by its id, as the engine reads them */
export const endsOf = (doc: TtDocument): Map<string, InteractionEnds> =>
  new Map(interactionEnds(doc).flatMap((ends) => (ends.id === undefined ? [] : [[ends.id, ends] as const])));

// ── the fixtures ────────────────────────────────────────────────────────────

/** a file of the repository's, by its path from the root */
const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/** a topology apps/web's browser round trip opens in the renderer */
const web = (name: string): string => read(`apps/web/test/browser/fixtures/team-topology/${name}`);

export const SAMPLE = read("packages/notations/test/fixtures/sample.tt");
export const ONLINE_SHOP = web("online-shop.tt");
export const ONLINE_SHOP_V2 = web("online-shop.v2.tt");
export const ONLINE_SHOP_LOOSE = web("online-shop.loose.tt");
export const ONLINE_SHOP_FOREIGN = web("online-shop.foreign.tt");
export const RIDE_HAILING = web("ride-hailing.tt");
export const VALIDATOR = read("packages/validator/test/fixtures/content-repo/landscape/team-topology.tt");
export const CORRIDOR = read("packages/notations/test/fixtures/team-topology.corridor.tt");

/**
 * Two lanes over a platform drawn around two of its teams (a platform
 * grouping), at the numbers of the suite's tt-format skill: the platform serves
 * the lower lane, the two teams inside it work together.
 */
export const GROUPING = topology(
  [
    { id: "team_onboarding", type: "stream-aligned", x: 220, y: 150, width: 600 },
    { id: "team_payments", type: "stream-aligned", x: 220, y: 276, width: 600 },
    { id: "team_pricing", type: "complicated-subsystem", x: 880, y: 249 },
    { id: "grp_platform", type: "platform", x: 220, y: 426, width: 600, height: 260 },
    { id: "team_runtime", type: "platform", x: 260, y: 576, width: 240, height: 90 },
    { id: "team_maps", type: "platform", x: 540, y: 576, width: 240, height: 90 },
  ],
  [
    { id: "int_platform_payments", mode: "x-as-a-service", x: 476, y: 360 },
    { id: "int_runtime_maps", mode: "collaboration", x: 464, y: 585 },
  ],
);

/**
 * The outline-leak test's document (apps/local/test/outline-leak.test.ts), as the
 * engine reads it: canaries in a key inside a position (the serializer drops it),
 * in foreign fields of the document and its elements, and in an annotation's
 * attachedTo that names nothing. The fill and stroke canaries of the outline's
 * copy stay out: no canary is a colour, and the schema model refuses any other.
 */
export const LEAK = Array.from({ length: 9 }, canary);
export const OUTLINE_LEAK = `${JSON.stringify(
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
export const TAIL = Array.from({ length: 4 }, canary);
export const LONG_A = `team_${"a".repeat(150)}${TAIL[0]}`;
export const LONG_B = `team_${"b".repeat(150)}${TAIL[1]}`;
export const LONG_P = `team_${"p".repeat(150)}${TAIL[2]}`;
export const LONG_I = `int_${"i".repeat(150)}${TAIL[3]}`;
export const LONG_IDS = topology(
  [
    { id: LONG_A, type: "stream-aligned", x: 240, y: 200, label: "A" },
    { id: LONG_B, type: "stream-aligned", x: 400, y: 200, label: "B" },
    { id: LONG_P, type: "platform", x: 240, y: 350, width: 800, label: "P" },
  ],
  [{ id: LONG_I, mode: "x-as-a-service", x: 564, y: 284 }],
);

/** two stream-aligned teams side by side */
export const SMALL = topology([
  { id: "team_a", type: "stream-aligned", x: 240, y: 200, label: "Orders" },
  { id: "team_b", type: "stream-aligned", x: 560, y: 200, label: "Billing" },
]);
/** two teams of one name: a reference by that name is ambiguous */
export const TWINS = topology([
  { id: "team_checkout", type: "stream-aligned", x: 240, y: 200, label: "Checkout" },
  { id: "team_checkout_eu", type: "stream-aligned", x: 560, y: 200, label: "Checkout" },
]);
/** a team at the engine's bound: nothing goes right of it */
export const AT_THE_BOUND = topology([{ id: "team_edge", type: "stream-aligned", x: BOUND - 300, y: 200 }]);
/** a stream-aligned team below a platform: an x-as-a-service from it to the platform is upside down */
export const UPSIDE_DOWN = topology(
  [
    { id: "team_platform", type: "platform", x: 240, y: 50 },
    { id: "team_orders", type: "stream-aligned", x: 240, y: 234 },
  ],
  [{ id: "int_orders_platform", mode: "facilitating", x: 318, y: 158 }],
);
/** a version 1 file with an interaction drawn as a line: its migration would drop it */
export const VERSION_1 = JSON.stringify({
  version: 1,
  title: "Old",
  nodes: [
    { id: "team_a", type: "stream-aligned", label: "A", position: { x: 0, y: 0 }, size: { width: 240, height: 96 } },
    { id: "team_b", type: "platform", label: "B", position: { x: 0, y: 150 }, size: { width: 380, height: 130 } },
  ],
  interactions: [{ id: "int_old", mode: "x-as-a-service", source: "team_b", target: "team_a" }],
  flows: [],
});

/** every fixture: whether it is in the engine's canonical form, whether it carries foreign fields */
export const FIXTURES: readonly { name: string; text: string; canonical: boolean; foreign?: boolean }[] = [
  { name: "sample.tt", text: SAMPLE, canonical: true },
  { name: "online-shop.tt", text: ONLINE_SHOP, canonical: true },
  { name: "online-shop.v2.tt", text: ONLINE_SHOP_V2, canonical: false },
  { name: "online-shop.loose.tt", text: ONLINE_SHOP_LOOSE, canonical: false },
  { name: "online-shop.foreign.tt", text: ONLINE_SHOP_FOREIGN, canonical: false, foreign: true },
  { name: "ride-hailing.tt", text: RIDE_HAILING, canonical: true },
  { name: "the validator's team-topology.tt", text: VALIDATOR, canonical: false },
  { name: "team-topology.corridor.tt", text: CORRIDOR, canonical: false },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
];

const UNREADABLE = canary();
export const BROKEN = `{"version": 3, "title": ${UNREADABLE}`;
/** sample.tt broken where a coordinate is, as the canary sweep breaks it */
const BROKEN_AT_X = canary();
const BROKEN_SAMPLE = SAMPLE.replace(/"x": 560/, `"x": ${BROKEN_AT_X}`);

/** the boxes of a text, as the kit compares them: shapes and interactions, each a layer */
export function boxes(
  text: string,
): { id: string; layer: string; x: number; y: number; width: number; height: number }[] {
  const doc = parsed(text);
  return [
    ...[...doc.nodes, ...doc.flows, ...doc.annotations].map((e) => ({ id: e.id, layer: "shape", ...rectOf(e) })),
    ...doc.interactions.map((e) => ({ id: e.id, layer: "interaction", ...rectOf(e) })),
  ];
}

/** the first team of a text, by id */
export const firstTeam = (text: string): TeamNode | undefined =>
  [...parsed(text).nodes].sort((a, b) => (a.id < b.id ? -1 : 1))[0];

/** every unreadable topology, each with the canary the parse refusal would quote */
export const UNREADABLES: readonly { name: string; text: string; canary: string }[] = [
  { name: "broken", text: BROKEN, canary: UNREADABLE },
  { name: "sample.tt broken at a coordinate", text: BROKEN_SAMPLE, canary: BROKEN_AT_X },
];

/** a new topology titled "Kit": designIQ's template, byte for byte, which the package's own tests start from too */
export const TEMPLATE = `{
  "version": 3,
  "title": "Kit",
  "nodes": [],
  "interactions": [],
  "flows": []
}
`;

// ── the seeded walks ────────────────────────────────────────────────────────

/** what a walk draws its batches with: an int from `lo` to `hi`, one of `ids` ("nothing" of none) */
interface Seeded {
  readonly int: (lo: number, hi: number) => number;
  readonly pick: (ids: readonly string[]) => string;
}

/** mulberry32 from `seed`: the same numbers on every run, in 32-bit steps that never lose a digit */
function seeded(seed: number): Seeded {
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

/**
 * Seeded random topologies the operations build: `rounds` walks of ten batches
 * each (`batchOf`, which names what it adds with `name`), from `starts` in turn,
 * each batch on the text the last answered one left. The package's own tests redraw
 * after every answered batch; designIQ's engine kit takes the same batches through the
 * gate (engine-kit-team-topology.test.ts).
 */
interface Walk {
  readonly seed: number;
  readonly rounds: number;
  readonly starts: readonly (readonly [string, string])[];
  readonly batchOf: (doc: TtDocument, name: (k: number) => string, random: Seeded) => Ops;
}

/**
 * every batch of `walk` in turn, with where it is: `answer` gives the text the
 * batch leaves, or undefined where it is refused, and the walk goes on from there
 */
export async function walkBatches(
  walk: Walk,
  answer: (where: string, text: string, ops: Ops) => Promise<string | undefined>,
): Promise<{ batches: number; answered: number }> {
  const random = seeded(walk.seed);
  const counts = { batches: 0, answered: 0 };
  for (let round = 0; round < walk.rounds; round++) {
    const [startName, start] = walk.starts[round % walk.starts.length]!;
    let text = start;
    for (let step = 0; step < 10; step++) {
      const where = `round ${round} (${startName}) step ${step}`;
      counts.batches++;
      const ops = walk.batchOf(parsed(text), (k) => `T${round * 100 + step}x${k}`, random);
      const next = await answer(where, text, ops);
      if (next === undefined) continue;
      counts.answered++;
      text = next;
    }
  }
  return counts;
}

/** the template, two columns and sample.tt: where the walks start */
const WALK_STARTS: readonly (readonly [string, string])[] = [
  ["the template", TEMPLATE],
  ["two columns", SMALL],
  ["sample.tt", SAMPLE],
];

/**
 * columns, platforms, x-as-a-service from a platform to a column, a new column
 * served at once (N4's batch), notes, flows, names and removals of any element,
 * from the template, two columns and sample.tt: a family where every pair has a
 * seat in redraw's drawing (the package's tests say why)
 */
export const SEATED_WALK: Walk = {
  seed: 23,
  rounds: 120,
  starts: WALK_STARTS,
  batchOf: (doc, name, { int, pick }) => {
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
  },
};

/**
 * every operation of the engine: every team kind, every interaction mode between
 * any two teams, set, retype, move, remove and title, from the fixtures as well
 * (the lanes of ride-hailing.tt, online-shop.tt, the corridor fixture)
 */
export const EVERY_OP_WALK: Walk = {
  seed: 37,
  rounds: 150,
  starts: [
    ...WALK_STARTS,
    ["ride-hailing.tt", RIDE_HAILING],
    ["online-shop.tt", ONLINE_SHOP],
    ["the corridor fixture", CORRIDOR],
  ],
  batchOf: (doc, name, { int, pick }) => {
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
          ops.push({ op: "retype", id: pick(teams), kind: pick(TEAM_TYPES) });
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
  },
};
