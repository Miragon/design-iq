/**
 * The subject of designIQ's engine kit (engine-kit.ts) on the Value Chain engine:
 * the engine, its fixtures and the hooks only its notation can answer, with the
 * large chain K13 runs on and the move K17 reaches on a text made for it only.
 * engine-kit-value-chain.test.ts runs K1 to K18 on it through designIQ's host,
 * engine-kit-direct.test.ts the engine checks (the kit's ./conformance)
 * directly. Not a test file itself, so that both take the same subject;
 * designIQ's, as its subject type (engine-kit.ts KitSubject) is.
 */
import { type ChainConnection, type DiagramElement, serializeDocument } from "@miragon/value-chain-schema-model";

import { ENGINES } from "../src/engines.ts";
import { KIT_MAX_DOC_BYTES, KIT_WORDS, type KitSubject, type Ops } from "./engine-kit.ts";
import {
  AT_THE_BOUND,
  boxes,
  BROKEN,
  chain,
  conn,
  doc,
  FIXTURES,
  KIN_TAIL,
  largeId,
  LEAK,
  LONG_A,
  LONG_B,
  LONG_IDS,
  LONG_KID,
  LONG_KIN,
  LONG_ORG,
  LONG_PARENT,
  org,
  OUTLINE_LEAK,
  PATH,
  PORTER,
  SMALL,
  step,
  TAIL,
  TWINS,
  UNREADABLES,
} from "./engine-kit-value-chain-fixtures.ts";

/** the Value Chain engine as designIQ registers it (src/engines.ts) */
const valueChainEngine = ENGINES["value-chain"]!;

/** the first step of a text, by id */
const firstStep = (text: string): DiagramElement | undefined =>
  [...doc(text).elements].filter((e) => e.elementType === "step").sort((a, b) => (a.id < b.id ? -1 : 1))[0];

const PER_ROW = 40;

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
export const largeChain = (): string => (LARGE ??= large());

/** K13's batch: a step spliced in after the first, which pushes nearly every element right and routes their connections */
export const LARGE_OPS: Ops = [{ op: "add", kind: "step", name: "Large", after: largeId("step", 0) }];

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

export const SUBJECT: KitSubject = {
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
  unreadable: UNREADABLES,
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
