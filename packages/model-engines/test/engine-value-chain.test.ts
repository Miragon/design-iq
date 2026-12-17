/**
 * The Value Chain engine (src/value-chain/, docs/local-designiq-phase-2.md 4.3,
 * 7 and PR 7b) run directly, as Miragon/modeler-suite will run it (ADR 0011,
 * S1): the golden reports of 4.3's splices (the remove that bridges and closes
 * its gap, N3's step after Service with its org unit, a splice that pushes the
 * chain right, a re-splice, a new parent), the refusals the rules give
 * (not-allowed, cycle, has-sub-steps, kind), each an EngineRefusal by its code,
 * category and details, the usage refusals of the hints, ids, redraw, the
 * bounds, the read-back with its attribution, the cap on a batch's bridges, and
 * the browser layouter check's inputs: the engine's output for every catalog
 * example in test/fixtures/engine-out/value-chain/ (example-N.vc.json), which
 * this file holds current (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts routes with the renderer's
 * own layouter and exports with the same bytes. The layout modes' own tests are
 * engine-value-chain-layout.test.ts's.
 *
 * It imports nothing of designIQ (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What designIQ's host adds around the engine, the gate (the validator's
 * findings, lint, the dropped-fields note), the AppError `value-chain-edit/<code>`
 * a refusal becomes, the change loop, the worker and K13's gated attempts near
 * the cap, is engine-kit-value-chain.test.ts's.
 *
 * A failing assertion names the fixture, the op or the id, never a canary.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  type ChainConnection,
  COORDINATE_LIMIT,
  type DiagramElement,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { type EngineOutput, type EngineRefusal, isEngineRefusal, type ModelLayoutMode } from "../src/core/contract.ts";
import { cut } from "../src/kit/report.ts";
import { valueChainEngine } from "../src/value-chain/engine.ts";
import { writeChecked } from "../src/value-chain/read.ts";
import type { Ops } from "./engine-level.ts";
import {
  AT_THE_BOUND,
  bowtie,
  CHAIN,
  chain,
  conn,
  doc,
  FIXTURES,
  largeId,
  LONG_A,
  LONG_B,
  LONG_IDS,
  LONG_KID,
  LONG_KIN,
  LONG_PARENT,
  org,
  PORTER,
  step,
  TAIL,
  TEMPLATE,
} from "./engine-value-chain-fixtures.ts";

/** the EngineRefusal a batch is refused with */
const refusal = (text: string, ops: Ops): Promise<EngineRefusal> => CHAIN.refusal(text, ops);

const apply = (text: string, ops: Ops): Promise<EngineOutput> => CHAIN.apply(text, ops);
const layout = (text: string, mode: ModelLayoutMode): Promise<EngineOutput> => CHAIN.layout(text, mode);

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
    const e = await refusal(PORTER, ops);
    assert.equal(e.code, code, `${what}: the code`);
    assert.equal(e.category, "model", `${what}: a model refusal`);
    assert.equal(e.message, message, `${what}: the message`);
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
  assert.equal(withLater.code, "has-sub-steps");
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
  assert.equal(kid.code, "has-sub-steps");
  assert.equal(kid.message, `op 0 (remove): step-parent has sub-steps (${cut(LONG_KID)}); remove them with it`);
  assert.equal((kid.details as { send?: unknown }).send, undefined, "no op carrying the sub-step's whole id");
  const parent = await refusal(LONG_KIN, [{ op: "remove", ids: [LONG_PARENT] }]);
  assert.equal(parent.code, "has-sub-steps");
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
    assert.equal(e.code, "has-sub-steps", `${n} sub-steps`);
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
    assert.equal(e.code, "usage", `${JSON.stringify(ops)}: usage`);
    assert.equal(e.category, "usage");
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
  assert.equal(taken.code, "exists");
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
  assert.equal(e.code, "no-room");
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
  assert.equal(e.code, "no-room");
  assert.equal(
    e.message,
    "op 0 (add): step-past would leave the value chain's bounds after step-edge; move step-edge with edit_model first",
  );
  const pushed = await refusal(AT_THE_BOUND, [{ op: "add", kind: "step", name: "Pushing", before: "step-edge" }]);
  assert.equal(pushed.code, "no-room");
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
      isEngineRefusal(e) &&
      e.code === "not-allowed" &&
      e.category === "model" &&
      e.message ===
        "op 2 (connect): the value chain it writes breaks the format's rules at seq-loop; nothing was changed",
  );
  assert.throws(
    () => writeChecked(selfLoop, () => undefined),
    (e: unknown) => isEngineRefusal(e) && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(
    writeChecked(d, () => undefined),
    PORTER,
    "a value chain the canvas reads is written as the serializer writes it",
  );
});

test("layout modes: tidy, redraw and repair, and nothing else", async () => {
  assert.deepEqual(valueChainEngine.layoutModes, ["tidy", "redraw", "repair"]);
  const e = await CHAIN.refusal(PORTER, { kind: "layout", mode: "expand" as ModelLayoutMode });
  assert.ok(e.code === "usage" && /tidy, redraw, repair/.test(e.message), "a mode it has not is usage");
});

// ── the bridges ─────────────────────────────────────────────────────────────

test("bridges: a remove or a move that would bridge more than 2,000 sequences in a batch is no-room, before any is made", async () => {
  const over = bowtie(50, 50);
  const removed = await refusal(over, [{ op: "remove", ids: ["step-hub"], bridge: true }]);
  assert.equal(removed.code, "no-room");
  assert.equal(
    removed.message,
    "op 0 (remove): bridging step-hub would add more than 2,000 sequences in this batch; remove step-hub without " +
      "bridge and connect the steps that need it yourself",
  );
  const moved = await refusal(over, [{ op: "move", ids: ["step-hub"], after: "step-anchor" }]);
  assert.equal(moved.code, "no-room");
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

// ── the browser layouter check's inputs ─────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/value-chain/", import.meta.url);
/** the files of engine-out this test writes; engine-value-chain-layout.test.ts writes the layouts' */
const EXAMPLE_FILE = /^example-\d+\.vc\.json$/;

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const [i, ex] of valueChainEngine.catalog.examples.entries()) {
    const target = ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text;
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
