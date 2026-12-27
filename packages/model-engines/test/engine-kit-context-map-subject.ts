/**
 * The subject of designIQ's engine kit (engine-kit.ts) on the Context Map engine:
 * the engine as designIQ registers it, its fixtures and the hooks only its
 * notation can answer. engine-kit-context-map.test.ts runs K1 to K18 on it
 * through designIQ's host, engine-kit-direct.test.ts the engine checks
 * (the kit's ./conformance) directly. Not a test file itself, so that both take
 * the same subject; designIQ's, since it takes the engine from designIQ's
 * registry.
 */
import { serializeDocumentText } from "@miragon/context-maps-schema-model";

import { ENGINES } from "../src/engines.ts";
import type { Box, KitSubject, Ops } from "./engine-kit.ts";
import {
  BROKEN,
  BROKEN_AT_X,
  BROKEN_CONFERENCE,
  CONFERENCE,
  firstContext,
  FIXTURES,
  LARGE_OPS,
  largeMap,
  LEAK,
  LONG_IDS,
  OUTLINE_LEAK,
  parsed,
  SMALL,
  TAIL,
  TWINS,
  UNREADABLE,
  WALLED,
} from "./engine-kit-context-map-fixtures.ts";

/** the Context Map engine as designIQ registers it: with the validator's rules it words itself (src/engines.ts) */
const contextMapEngine = ENGINES["context-map"]!;

const PATH = "kit/map.cm.json";

function boxes(text: string): Box[] {
  return parsed(text).contexts.map((c) => ({
    id: c.id,
    layer: "context",
    x: c.position.x,
    y: c.position.y,
    width: c.size.width,
    height: c.size.height,
  }));
}

export const SUBJECT: KitSubject = {
  engine: contextMapEngine,
  path: PATH,
  fixtures: FIXTURES,
  noop: (text) => {
    const c = firstContext(text);
    return c ? [{ op: "set", id: c.id, set: { name: c.label } }] : undefined;
  },
  rename: (text) => {
    const c = firstContext(text);
    return c ? [{ op: "set", id: c.id, set: { name: `${c.label} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    { name: "outline-leak", text: OUTLINE_LEAK, canaries: LEAK },
    { name: "long ids", text: LONG_IDS, canaries: TAIL },
  ],
  batch: (text, n): Ops => {
    const c = firstContext(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && c
        ? { op: "set", id: c.id, set: { name: `Kit ${i}` } }
        : { op: "add", kind: "generic", name: `Kit ${i}` },
    );
  },
  unreadable: [
    { name: "broken", text: BROKEN, canary: UNREADABLE },
    { name: "conference broken at a coordinate", text: BROKEN_CONFERENCE, canary: BROKEN_AT_X },
  ],
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "ctx_billing", set: { name: "Invoicing" } }],
    coEdit: (text) => {
      const doc = parsed(text);
      return serializeDocumentText({ ...doc, contexts: doc.contexts.filter((c) => c.id !== "ctx_billing") });
    },
  },
  // K13 (docs/local-designiq-phase-2.md G9): one gated attempt that runs the rules and the placement, an add
  // placed by default beside a context it connects to. The bound is set from the first CI run of PR 3 (the
  // test "K13 timings" below prints the figures): every attempt on the 7.7 MB map took at most 518 ms on
  // ubuntu-latest and 1,040 ms on windows-latest (the add and connect 470 and 842 ms). A later run on
  // windows-latest took 2,147 ms for the title, so the kit gives that runner KIT_SLOW_RUNNER_FACTOR (5 s).
  large: { text: largeMap, ops: LARGE_OPS, boundMs: 2_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "ctx_nowhere", set: { name: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Orders", set: { team: "Checkout" } }] },
    exists: { on: SMALL, ops: [{ op: "add", kind: "core", name: "Orders", id: "ctx_orders" }] },
    rule: {
      on: CONFERENCE,
      ops: [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }],
    },
    "no-room": { on: WALLED, ops: [{ op: "add", kind: "generic", name: "Squeezed", rightOf: "ctx_a" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};
