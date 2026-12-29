/**
 * The subjects of designIQ's engine kit (engine-kit.ts) on the Team Topology
 * engine (@miragon/team-topologies-operations, ADR 0011, S1): the engine as
 * designIQ registers it, its fixtures and the hooks only
 * its notation can answer, with the large topology K13 runs on, and the same
 * subject under a .ttm.json path. engine-kit-team-topology.test.ts runs K1 to K18 on them through
 * designIQ's host, engine-kit-direct.test.ts the engine checks
 * (the kit's ./conformance) directly. Not a test file itself, so that both take
 * the same subjects; designIQ's, as its subject type (engine-kit.ts KitSubject)
 * is.
 */
import { Topology, type TtDocument } from "@miragon/team-topologies-schema-model";

import { ENGINES } from "../src/engines.ts";
import { KIT_MAX_DOC_BYTES, type KitSubject, type Ops } from "./engine-kit.ts";
import {
  AT_THE_BOUND,
  boxes,
  BROKEN,
  firstTeam,
  FIXTURES,
  GROUPING,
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
  SMALL,
  TAIL,
  TWINS,
  UNREADABLES,
  UPSIDE_DOWN,
  VERSION_1,
} from "./engine-kit-team-topology-fixtures.ts";

// ── K13's topology ──────────────────────────────────────────────────────────

/** the blocks in a row of the large topology: more columns than rows, so it reads as columns */
const PER_ROW = 400;
export const LAST = `${PER_ROW - 1}`;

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
    return Topology.of(doc as unknown as TtDocument).text();
  };
  const bytes = (n: number): number => Buffer.byteLength(build(n), "utf8");
  const unit = bytes(2) - bytes(1);
  return build(1 + Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(1)) / unit));
}

let LARGE: string | undefined;
/** the large topology, built once */
export const largeTopology = (): string => (LARGE ??= large());

/** K13's batch: a new column, and an x-as-a-service to it from the platform below, which widens (E19 (a)) */
export const LARGE_OPS: Ops = [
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
export const K13_BOUND_MS = 6_000;
export const SUBJECT: KitSubject = {
  engine: ENGINES["team-topology"]!,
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
      return Topology.of({ ...doc, nodes: doc.nodes.filter((t) => t.id !== "team_b") }).text();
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
    grouping: { on: GROUPING, ops: [{ op: "move", ids: ["grp_platform"], rightOf: "team_pricing" }] },
    "no-room": { on: AT_THE_BOUND, ops: [{ op: "add", kind: "enabling", name: "Squeezed", rightOf: "team_edge" }] },
    "would-drop": { on: VERSION_1, ops: [{ op: "title", name: "x" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};

/** the validator's fixture runs under a .ttm.json path as well (check-schema-model.test.ts:408 does) */
export const TTM_JSON: KitSubject = { ...SUBJECT, path: "kit/topology.ttm.json" };
