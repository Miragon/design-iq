/**
 * The Context Map engine's fixtures and the engine itself, run directly: what
 * its engine-level tests (engine-context-map.test.ts) and designIQ's engine kit
 * on it (engine-kit-context-map.test.ts) share. Not a test file itself, and like
 * the engine-level tests it imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq): the template is a literal,
 * the bytes of designIQ's templateFor("context-map", "kit", "Kit"), which
 * engine-kit-context-map.test.ts holds equal.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import {
  type BoundedContext,
  type CmDocument,
  parseDocumentText,
  type Relationship,
  serializeDocumentText,
} from "@miragon/context-maps-schema-model";
import { DirectEngineRun, KIT_MAX_DOC_BYTES, KIT_WORDS, type Ops } from "@miragon/modeler-operations/conformance";

import { contextMapEngine } from "../src/context-map/engine.ts";
import { input } from "./engine-context-map-inputs.ts";

export const PATH = "kit/map.cm.json";

/** the engine, run directly on texts under PATH with designIQ local's tool words */
export const CONTEXT_MAP = new DirectEngineRun(contextMapEngine, { path: PATH, words: KIT_WORDS });

/** a new Context Map titled "Kit": designIQ's template, byte for byte */
export const TEMPLATE = `{
  "version": 1,
  "title": "Kit",
  "contexts": [],
  "relationships": []
}
`;

export const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

/** a map's text, canonical */
export const map = (
  contexts: Partial<BoundedContext>[],
  relationships: Partial<Relationship>[] = [],
  title = "Kit",
): string =>
  serializeDocumentText({
    version: 1,
    title,
    contexts: contexts.map((c) => ({
      label: c.id ?? "",
      position: { x: 0, y: 0 },
      size: { width: 200, height: 110 },
      ...c,
    })) as BoundedContext[],
    relationships: relationships as Relationship[],
  });

export const ctx = (id: string, label: string, x: number, y: number, extra: Partial<BoundedContext> = {}) => ({
  id,
  label,
  position: { x, y },
  size: { width: 200, height: 110 },
  subdomainType: "core" as const,
  ...extra,
});

export const parsed = (text: string): CmDocument => {
  const out = parseDocumentText(text.replaceAll("\r\n", "\n"));
  assert.ok(out.ok, "the kit's own text reads as a Context Map");
  return out.document;
};

// ── the fixtures ────────────────────────────────────────────────────────────

/** notations' fixture: it lacks its final newline, so it is not in canonical form (F22) */
export const CONFERENCE = input("conference.cm.json");

/** the outline-leak test's map (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
export const LEAK = Array.from({ length: 6 }, canary);
export const OUTLINE_LEAK = `${JSON.stringify(
  {
    version: 1,
    title: "Canary map",
    author: LEAK[0],
    contexts: [
      {
        id: "ctx_a",
        label: "Orders",
        position: { x: 1, y: 2, note: LEAK[1] },
        size: { width: 3, height: 4 },
        subdomainType: "core",
        color: LEAK[2],
      },
      {
        id: "ctx_b",
        label: "Billing",
        position: { x: 5, y: 6 },
        size: { width: 3, height: 4 },
        subdomainType: "generic",
        [LEAK[3]!]: true,
      },
    ],
    relationships: [
      {
        id: "rel_ab",
        from: "ctx_a",
        to: "ctx_b",
        pattern: "customer-supplier",
        upstreamRoles: ["OHS"],
        waypoints: [{ x: 1, y: 2, tag: LEAK[4] }],
        routing: LEAK[5],
      },
    ],
  },
  null,
  2,
)}\n`;

export const SMALL = map([ctx("ctx_orders", "Orders", 40, 40), ctx("ctx_billing", "Billing", 300, 40)]);
/**
 * Ids longer than the outline shows (it cuts an id at 120 characters, apps/local's
 * outline/graph.ts), each with a canary in the tail it hides; the contexts overlap,
 * so tidy and redraw move them. A report or refusal may name these ids only as the
 * outline shows them.
 */
export const TAIL = Array.from({ length: 3 }, canary);
export const LONG_A = `ctx_${"a".repeat(150)}${TAIL[0]}`;
export const LONG_B = `ctx_${"b".repeat(150)}${TAIL[1]}`;
export const LONG_REL = `rel_${"c".repeat(150)}${TAIL[2]}`;
export const LONG_IDS = map(
  [ctx(LONG_A, "Orders", 40, 40), ctx(LONG_B, "Billing", 100, 60)],
  [{ id: LONG_REL, from: LONG_A, to: LONG_B, pattern: "upstream-downstream" }],
);
/** two contexts with one name: a reference by that name is ambiguous */
export const TWINS = map([ctx("ctx_orders", "Orders", 40, 40), ctx("ctx_orders_eu", "Orders", 300, 40)]);
/** a context right of ctx_a too tall for the sweep to pass: no room right of ctx_a */
export const WALLED = map([
  ctx("ctx_a", "A", 0, 0),
  { ...ctx("ctx_wall", "Wall", 260, -200), size: { width: 200, height: 4000 } },
]);
/** overlapping contexts, which tidy and redraw separate */
export const OVERLAPPING = map(
  [ctx("ctx_a", "A", 40, 40), ctx("ctx_b", "B", 120, 80), ctx("ctx_c", "C", 160, 60, { subdomainType: "generic" })],
  [{ id: "rel_a_b", from: "ctx_a", to: "ctx_b", pattern: "upstream-downstream" }],
);

/** contexts at the schema model's bound, two of them overlapping: tidy has no room to push, redraw draws anew */
export const AT_THE_BOUND = map([
  ctx("ctx_edge", "Edge", 999_700, 999_800),
  ctx("ctx_over", "Over", 999_750, 999_850),
  ctx("ctx_low", "Low", -1_000_000, -1_000_000),
]);

/** every fixture: whether it is in the engine's canonical form, whether it carries foreign fields */
export const FIXTURES: readonly { name: string; text: string; canonical: boolean; foreign?: boolean }[] = [
  { name: "conference", text: CONFERENCE, canonical: false },
  { name: "conference-planner", text: input("conference-planner.cm"), canonical: true },
  { name: "conference-planner.loose", text: input("conference-planner.loose.cm"), canonical: false },
  { name: "order-fulfilment", text: input("order-fulfilment.cm"), canonical: true },
  {
    name: "order-fulfilment.foreign",
    text: input("order-fulfilment.foreign.cm"),
    canonical: false,
    foreign: true,
  },
  { name: "order-fulfilment.loose", text: input("order-fulfilment.loose.cm"), canonical: false },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
  { name: "overlapping", text: OVERLAPPING, canonical: true },
  { name: "at the bound", text: AT_THE_BOUND, canonical: true },
];

export const UNREADABLE = canary();
export const BROKEN = `{"version": 1, "title": ${UNREADABLE}`;
/** conference.cm.json broken where a coordinate is, as the canary sweep breaks it */
export const BROKEN_AT_X = canary();
export const BROKEN_CONFERENCE = CONFERENCE.replace(/"x": 40/, `"x": ${BROKEN_AT_X}`);

/** the first context of a text, by id */
export const firstContext = (text: string): BoundedContext | undefined =>
  [...parsed(text).contexts].sort((a, b) => a.id.localeCompare(b.id))[0];

/** a map of contexts in a grid, about 95 % of the size cap */
function large(): string {
  const at = (i: number) => {
    const id = String(i).padStart(8, "0");
    return ctx(`ctx_${id}`, `Context ${id}`, (i % 100) * 250, Math.floor(i / 100) * 150, {
      team: "Team",
      description: "A context of the large map.",
    });
  };
  const bytes = (n: number): number => Buffer.byteLength(map(Array.from({ length: n }, (_, i) => at(i))), "utf8");
  const unit = bytes(2) - bytes(1);
  const n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(0)) / unit);
  return map(Array.from({ length: n }, (_, i) => at(i)));
}

let LARGE: string | undefined;
/** the large map, built once */
export const largeMap = (): string => (LARGE ??= large());

/** K13's batch: an add the placement pass places, and a connect the rules check */
export const LARGE_OPS: Ops = [
  { op: "add", kind: "generic", name: "Large", as: "$large" },
  {
    op: "connect",
    pattern: "upstream-downstream",
    upstream: "ctx_00000000",
    downstream: "$large",
    set: { downstreamRoles: ["ACL"] },
  },
];

export const CANONICAL_NOTE = "the file was not in the Context Map format's canonical form; this write normalizes it";

// ── piles, for tidy ─────────────────────────────────────────────────────────

/** the size of a new context */
export const DEFAULT_SIZE = { width: 200, height: 110 } as const;

/** the id of the i-th context of pileOf: ids sort as the contexts were made */
export const pileId = (i: number): string => `ctx_${String(i).padStart(8, "0")}`;

/** `n` contexts of `size`, the i-th at `at(i)` */
export const pileOf = (
  n: number,
  at: (i: number) => { x: number; y: number },
  size: { width: number; height: number } = DEFAULT_SIZE,
): string =>
  map(
    Array.from({ length: n }, (_, i) => {
      const { x, y } = at(i);
      return { ...ctx(pileId(i), `Context ${i}`, x, y), size };
    }),
  );

/**
 * tidy's no-room for the context `stuck` of pileOf that still overlaps the context `hit` after 50 moves: move it,
 * or redraw the map, which takes a pile apart in one call
 */
export const stuckAfter50 = (stuck: number, hit: number): string =>
  `tidy: ${pileId(stuck)} still overlaps ${pileId(hit)} after 50 moves right; move ${pileId(stuck)} with edit_model ` +
  "(below or above a neighbour), then tidy again, or lay the whole map out anew with layout_model in mode redraw";

/** a pile near the size cap: as many contexts as fit in 95 % of it */
export function pileNearCap(
  at: (i: number) => { x: number; y: number },
  size: { width: number; height: number } = DEFAULT_SIZE,
): string {
  const SAMPLE = 1_000;
  const empty = Buffer.byteLength(pileOf(0, at, size), "utf8");
  const perContext = (Buffer.byteLength(pileOf(SAMPLE, at, size), "utf8") - empty) / SAMPLE;
  return pileOf(Math.floor((KIT_MAX_DOC_BYTES * 0.95 - empty) / perContext), at, size);
}

/** tidy's no-room for the context `last` of pileOf, which would go past the map's bound right of the one before */
export const pastTheBound = (last: number): string =>
  `tidy: no room right of ${pileId(last - 1)} for ${pileId(last)} inside the map's bounds; ` +
  `move ${pileId(last)} with edit_model (below or above a neighbour), then tidy again`;

// ── batches the placement pass has the most to do with ──────────────────────

/** a hub and seven downstreams of it, with every width of role chips the rules allow at its end */
export const HUB_OPS: Ops = [
  { op: "add", kind: "core", name: "Hub", as: "$hub" },
  ...[["OHS", "PL"], ["OHS"], ["PL"], [], ["OHS", "PL"], ["OHS"], ["PL"]].flatMap((upstreamRoles, i) => [
    { op: "add", kind: "generic", name: `Client ${i + 1}`, as: `$client${i + 1}` },
    {
      op: "connect",
      pattern: "upstream-downstream",
      upstream: "$hub",
      downstream: `$client${i + 1}`,
      set: { upstreamRoles, downstreamRoles: [i % 2 === 0 ? "ACL" : "CF"] },
    },
  ]),
];

/** on conference.cm.json an upstream of a context on the map's far side: it has no neighbour to go right of */
export const IDENTITY_OPS: Ops = [
  { op: "add", kind: "generic", name: "Identity", as: "$identity" },
  {
    op: "connect",
    pattern: "upstream-downstream",
    upstream: "$identity",
    downstream: "ctx_schedule",
    set: { upstreamRoles: ["OHS"], downstreamRoles: ["ACL"] },
  },
];
