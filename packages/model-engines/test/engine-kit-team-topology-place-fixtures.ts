/**
 * The fixtures designIQ's tests run the Team Topology engine's placement and layout
 * modes on: its host on them (engine-kit-team-topology-place.test.ts,
 * engine-kit-team-topology.test.ts) and the layouts among the browser round trip's inputs
 * (engine-out-team-topology.test.ts). The engine is the suite's package
 * (@miragon/team-topologies-operations, ADR 0011, S1), whose own tests have fixtures of
 * their own; these are designIQ's, not a test file themselves.
 */
import assert from "node:assert/strict";

import type { ModelLayoutMode, Point } from "@miragon/modeler-operations";
import { KIT_FILE_SYNTAX } from "@miragon/modeler-operations/conformance";
import { Topology, type TtDocument } from "@miragon/team-topologies-schema-model";

import {
  CORRIDOR,
  endsOf,
  ONLINE_SHOP,
  ONLINE_SHOP_FOREIGN,
  ONLINE_SHOP_LOOSE,
  ONLINE_SHOP_V2,
  parsed,
  RIDE_HAILING,
  SAMPLE,
  topology,
  VALIDATOR,
} from "./engine-kit-team-topology-fixtures.ts";

/** every Team Topology fixture of the repository, by name, with the path it runs under */
export const FIXTURES: readonly { name: string; path: string; text: string }[] = [
  { name: "sample.tt", path: "kit/sample.tt", text: SAMPLE },
  { name: "ride-hailing.tt", path: "kit/ride-hailing.tt", text: RIDE_HAILING },
  { name: "online-shop.tt", path: "kit/online-shop.tt", text: ONLINE_SHOP },
  { name: "online-shop.v2.tt", path: "kit/online-shop.v2.tt", text: ONLINE_SHOP_V2 },
  { name: "online-shop.loose.tt", path: "kit/online-shop.loose.tt", text: ONLINE_SHOP_LOOSE },
  { name: "online-shop.foreign.tt", path: "kit/online-shop.foreign.tt", text: ONLINE_SHOP_FOREIGN },
  { name: "the validator's team-topology.tt", path: "landscape/team-topology.tt", text: VALIDATOR },
  // check-schema-model.test.ts runs it under this path as well
  {
    name: "the validator's team-topology.tt as .ttm.json",
    path: "landscape/team-topology.ttm.json",
    text: VALIDATOR,
  },
  { name: "team-topology.corridor.tt", path: "kit/team-topology.corridor.tt", text: CORRIDOR },
];

export const MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

/** each interaction's ends, `a|b` in reading order, or `-` for none */
export const pairs = (doc: TtDocument): Map<string, string> =>
  new Map([...endsOf(doc)].map(([id, e]) => [id, e.between ? e.between.join("|") : "-"]));

/** the hard rule for what a host shows: no coordinate, no file syntax, no canary or a part of one */
export function assertClean(where: string, shown: string, canaries: readonly string[] = []): void {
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

/**
 * A topology whose long ids carry the canaries `k[0]` to `k[3]` in the tail the
 * outline cuts, a canary key `k[4]` in the document and `k[5]` inside a
 * position, which the serializer drops: what no line or refusal may show.
 */
export function canaryTopology(k: readonly string[]): string {
  const longA = `team_${"a".repeat(150)}${k[0]}`;
  const longB = `team_${"b".repeat(150)}${k[1]}`;
  const longP = `team_${"p".repeat(150)}${k[2]}`;
  const longI = `int_${"i".repeat(150)}${k[3]}`;
  return `${JSON.stringify(
    {
      version: 3,
      title: "Canary topology",
      [k[4]!]: true,
      nodes: [
        {
          id: longA,
          type: "stream-aligned",
          label: "A",
          position: { x: 240, y: 200, [k[5]!]: 1 },
          size: { width: 240, height: 96 },
        },
        {
          id: longB,
          type: "stream-aligned",
          label: "B",
          position: { x: 400, y: 200 },
          size: { width: 240, height: 96 },
        },
        { id: longP, type: "platform", label: "P", position: { x: 240, y: 350 }, size: { width: 800, height: 130 } },
      ],
      interactions: [
        { id: longI, mode: "x-as-a-service", position: { x: 564, y: 284 }, size: { width: 88, height: 78 } },
      ],
      flows: [],
    },
    null,
    2,
  )}\n`;
}

// ── topologies each layout mode changes ─────────────────────────────────────

/** two stream-aligned teams on top of each other, the platform under both, serving team_b */
export const OVERLAPPING = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 400, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350, width: 800 },
  ],
  [{ id: "int_pb", mode: "x-as-a-service", x: 564, y: 284 }],
);

/** `text` with the elements of a list that `to` gives a place for moved there */
function moved(text: string, list: "nodes" | "interactions", to: (id: string, at: Point) => Point | undefined): string {
  const doc = parsed(text);
  const at = <E extends { id: string; position: Point }>(e: E): E => ({
    ...e,
    position: to(e.id, e.position) ?? e.position,
  });
  return Topology.of(
    list === "nodes" ? { ...doc, nodes: doc.nodes.map(at) } : { ...doc, interactions: doc.interactions.map(at) },
  ).text();
}

/** ride-hailing.tt with Pricing dragged 80 left and 51 down, onto Booking and Payments */
export const PRICING_DRAGGED = moved(RIDE_HAILING, "nodes", (id) =>
  id === "team_pricing" ? { x: 800, y: 300 } : undefined,
);
/** ride-hailing.tt with Booking dragged 35 down onto Payments, every interaction still seated */
export const BOOKING_DRAGGED = moved(RIDE_HAILING, "nodes", (id, { x, y }) =>
  id === "team_booking" ? { x, y: y + 35 } : undefined,
);

/**
 * Lanes at x 220: team_a over the narrower team_b; the platform serves team_a past team_b's end, across a corridor;
 * a note on team_b, where redraw puts team_a
 */
export const LANES = Topology.of({
  ...parsed(
    topology(
      [
        { id: "team_a", type: "stream-aligned", x: 220, y: 150, width: 600 },
        { id: "team_b", type: "stream-aligned", x: 220, y: 276, width: 300 },
        { id: "team_platform", type: "platform", x: 600, y: 426, width: 220 },
      ],
      [{ id: "int_pa", mode: "x-as-a-service", x: 666, y: 297 }],
    ),
  ),
  annotations: [{ id: "ann_note", text: "A note", position: { x: 300, y: 300 }, size: { width: 200, height: 64 } }],
}).text();

/** a platform under a team, the x-as-a-service between them off its seat, 104 right of it and 6 down */
export const OFF_SEAT = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
  ],
  [{ id: "int_pa", mode: "x-as-a-service", x: 420, y: 290 }],
);

/** how far each interaction of sample.tt goes off its seat, each still between its pair of teams */
const OFF_BY: Readonly<Record<string, Point>> = {
  int_platform_discovery: { x: 40, y: 0 },
  int_platform_checkout: { x: -50, y: 0 },
  int_checkout_fraud: { x: 0, y: 12 },
  int_testing_discovery: { x: 0, y: 30 },
};
/** sample.tt with every interaction moved off its seat */
export const SAMPLE_OFF_SEAT = moved(SAMPLE, "interactions", (id, { x, y }) => ({
  x: x + OFF_BY[id]!.x,
  y: y + OFF_BY[id]!.y,
}));
