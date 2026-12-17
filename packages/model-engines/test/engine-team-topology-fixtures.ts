/**
 * The Team Topology engine's fixtures and the engine itself, run directly: what
 * its engine-level tests (engine-team-topology.test.ts) and designIQ's engine kit
 * on it (engine-kit-team-topology.test.ts) share. Not a test file itself, and
 * like the engine-level tests it imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq): the template is a literal, the
 * bytes of designIQ's templateFor("team-topology", "kit", "Kit"), which
 * engine-kit-team-topology.test.ts holds equal.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  type InteractionMode,
  parseDocument,
  serializeDocument,
  type TeamNode,
  type TeamType,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";

import { BOUND, rectOf } from "../src/team-topology/arrange.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import { engineRun, KIT_WORDS } from "./engine-level.ts";

export const PATH = "kit/topology.tt";
export const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
export const WEB = "../../../apps/web/test/browser/fixtures/team-topology/";

export const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

export const DEFAULT_SIZE: Readonly<Record<TeamType, { width: number; height: number }>> = {
  "stream-aligned": { width: 240, height: 96 },
  enabling: { width: 120, height: 200 },
  "complicated-subsystem": { width: 170, height: 150 },
  platform: { width: 380, height: 130 },
};
export const MODE_SIZE: Readonly<Record<InteractionMode, { width: number; height: number }>> = {
  collaboration: { width: 112, height: 72 },
  "x-as-a-service": { width: 88, height: 78 },
  facilitating: { width: 84, height: 84 },
};

/** a topology's text: teams and interactions as given, canonical */
export function topology(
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

export const parsed = (text: string): TtDocument => {
  const out = parseDocument(JSON.parse(text.replaceAll("\r\n", "\n")));
  assert.ok(out.ok, "the kit's own text reads as a Team Topology");
  return out.document;
};

// ── the fixtures ────────────────────────────────────────────────────────────

export const SAMPLE = read("../../notations/test/fixtures/sample.tt");
export const ONLINE_SHOP = read(`${WEB}online-shop.tt`);
export const RIDE_HAILING = read(`${WEB}ride-hailing.tt`);
export const VALIDATOR = read("../../validator/test/fixtures/content-repo/landscape/team-topology.tt");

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
/** an interaction that overlaps three teams, a narrow one in the gap: it connects no pair */
export const THREE_TEAMS = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350 },
    { id: "team_c", type: "complicated-subsystem", x: 395, y: 297, width: 60, height: 52 },
  ],
  [{ id: "int_x", mode: "x-as-a-service", x: 316, y: 284 }],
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

export const UNREADABLE = canary();
export const BROKEN = `{"version": 3, "title": ${UNREADABLE}`;
/** sample.tt broken where a coordinate is, as the canary sweep breaks it */
export const BROKEN_AT_X = canary();
export const BROKEN_SAMPLE = SAMPLE.replace(/"x": 560/, `"x": ${BROKEN_AT_X}`);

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

/** a new topology titled "Kit": designIQ's template, byte for byte */
export const TEMPLATE = `{
  "version": 3,
  "title": "Kit",
  "nodes": [],
  "interactions": [],
  "flows": []
}
`;

/** the Team Topology engine, run directly on texts under PATH with designIQ local's tool words */
export const TOPOLOGY = engineRun(teamTopologyEngine, { path: PATH, words: KIT_WORDS });
