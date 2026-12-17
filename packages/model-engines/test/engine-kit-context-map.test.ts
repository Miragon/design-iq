/**
 * The engine kit (engine-kit.ts) on the Context Map engine (src/context-map/,
 * docs/local-designiq-phase-2.md 4.1 and 7): K1 to K15 over the template,
 * conference.cm.json, the five Context Map fixtures of apps/web's browser tests
 * (read under a .cm.json path), the outline-leak test's map with its canaries and
 * a map with overlapping contexts; the kit adds a CRLF copy of the first canonical
 * one. Beside the kit: the golden report and refusal of 4.1, a refusal for every
 * rule the schema model files as an error, the usage refusals of a closed schema
 * and of coordinates, the dropped-fields note, references by name, and the
 * browser round trip's inputs: the engine's output for every catalog example
 * (example-N.cm.json) and of each layout mode on maps it changes (tidy-*,
 * redraw-*) in test/fixtures/engine-out/context-map/, which this file holds
 * current (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts imports into the renderer.
 *
 * A failing assertion names the fixture, the op or the rule, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { AppError } from "@designiq/http-kit";
import {
  type BoundedContext,
  type CmDocument,
  MAX_COORDINATE,
  parseDocumentText,
  type Relationship,
  serializeDocumentText,
  validateDocument,
} from "@miragon/context-maps-schema-model";

import { writeChanged } from "../src/context-map/read.ts";
import { ruleOutcome } from "../src/context-map/rules.ts";
import { ENGINES } from "../src/engines.ts";
import { type Applied, type GateTask, isEngineRefusal, type ModelLayoutMode } from "../src/index.ts";
import {
  type Box,
  gate,
  KIT,
  KIT_MAX_DOC_BYTES,
  kitBoundOn,
  type KitFixture,
  type KitSubject,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-kit.ts";

/** the Context Map engine as designIQ registers it: with the validator's rules it words itself (src/engines.ts) */
const contextMapEngine = ENGINES["context-map"]!;

const PATH = "kit/map.cm.json";
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const WEB = "../../../apps/web/test/browser/fixtures/context-map/";

const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

/** a map's text, canonical */
const map = (contexts: Partial<BoundedContext>[], relationships: Partial<Relationship>[] = [], title = "Kit"): string =>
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

const ctx = (id: string, label: string, x: number, y: number, extra: Partial<BoundedContext> = {}) => ({
  id,
  label,
  position: { x, y },
  size: { width: 200, height: 110 },
  subdomainType: "core" as const,
  ...extra,
});

const parsed = (text: string): CmDocument => {
  const out = parseDocumentText(text.replaceAll("\r\n", "\n"));
  assert.ok(out.ok, "the kit's own text reads as a Context Map");
  return out.document;
};

// ── the fixtures ────────────────────────────────────────────────────────────

/** notations' fixture: it lacks its final newline, so it is not in canonical form (F22) */
const CONFERENCE = read("../../notations/test/fixtures/conference.cm.json");

/** the outline-leak test's map (apps/local/test/outline-leak.test.ts), canaries where no result shows them */
const LEAK = Array.from({ length: 6 }, canary);
const OUTLINE_LEAK = `${JSON.stringify(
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

const SMALL = map([ctx("ctx_orders", "Orders", 40, 40), ctx("ctx_billing", "Billing", 300, 40)]);
/**
 * Ids longer than the outline shows (it cuts an id at 120 characters, apps/local's
 * outline/graph.ts), each with a canary in the tail it hides; the contexts overlap,
 * so tidy and redraw move them. A report or refusal may name these ids only as the
 * outline shows them.
 */
const TAIL = Array.from({ length: 3 }, canary);
const LONG_A = `ctx_${"a".repeat(150)}${TAIL[0]}`;
const LONG_B = `ctx_${"b".repeat(150)}${TAIL[1]}`;
const LONG_REL = `rel_${"c".repeat(150)}${TAIL[2]}`;
const LONG_IDS = map(
  [ctx(LONG_A, "Orders", 40, 40), ctx(LONG_B, "Billing", 100, 60)],
  [{ id: LONG_REL, from: LONG_A, to: LONG_B, pattern: "upstream-downstream" }],
);
/** two contexts with one name: a reference by that name is ambiguous */
const TWINS = map([ctx("ctx_orders", "Orders", 40, 40), ctx("ctx_orders_eu", "Orders", 300, 40)]);
/** a context right of ctx_a too tall for the sweep to pass: no room right of ctx_a */
const WALLED = map([
  ctx("ctx_a", "A", 0, 0),
  { ...ctx("ctx_wall", "Wall", 260, -200), size: { width: 200, height: 4000 } },
]);
/** overlapping contexts, which tidy and redraw separate */
const OVERLAPPING = map(
  [ctx("ctx_a", "A", 40, 40), ctx("ctx_b", "B", 120, 80), ctx("ctx_c", "C", 160, 60, { subdomainType: "generic" })],
  [{ id: "rel_a_b", from: "ctx_a", to: "ctx_b", pattern: "upstream-downstream" }],
);

/** contexts at the schema model's bound, two of them overlapping: tidy has no room to push, redraw draws anew */
const AT_THE_BOUND = map([
  ctx("ctx_edge", "Edge", 999_700, 999_800),
  ctx("ctx_over", "Over", 999_750, 999_850),
  ctx("ctx_low", "Low", -1_000_000, -1_000_000),
]);

const FIXTURES: KitFixture[] = [
  { name: "conference", text: CONFERENCE, canonical: false },
  { name: "conference-planner", text: read(`${WEB}conference-planner.cm`), canonical: true },
  { name: "conference-planner.loose", text: read(`${WEB}conference-planner.loose.cm`), canonical: false },
  { name: "order-fulfilment", text: read(`${WEB}order-fulfilment.cm`), canonical: true },
  {
    name: "order-fulfilment.foreign",
    text: read(`${WEB}order-fulfilment.foreign.cm`),
    canonical: false,
    foreign: true,
  },
  { name: "order-fulfilment.loose", text: read(`${WEB}order-fulfilment.loose.cm`), canonical: false },
  { name: "outline-leak", text: OUTLINE_LEAK, canonical: false, foreign: true },
  { name: "overlapping", text: OVERLAPPING, canonical: true },
  { name: "at the bound", text: AT_THE_BOUND, canonical: true },
];

const UNREADABLE = canary();
const BROKEN = `{"version": 1, "title": ${UNREADABLE}`;
/** conference.cm.json broken where a coordinate is, as the canary sweep breaks it */
const BROKEN_AT_X = canary();
const BROKEN_CONFERENCE = CONFERENCE.replace(/"x": 40/, `"x": ${BROKEN_AT_X}`);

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

/** the first context of a text, by id */
const firstContext = (text: string): BoundedContext | undefined =>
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
const largeMap = (): string => (LARGE ??= large());

/** K13's batch: an add the placement pass places, and a connect the rules check */
const LARGE_OPS: Ops = [
  { op: "add", kind: "generic", name: "Large", as: "$large" },
  {
    op: "connect",
    pattern: "upstream-downstream",
    upstream: "ctx_00000000",
    downstream: "$large",
    set: { downstreamRoles: ["ACL"] },
  },
];

const SUBJECT: KitSubject = {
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

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the Context Map engine`, () => check(SUBJECT));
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

const CANONICAL_NOTE = "the file was not in the Context Map format's canonical form; this write normalizes it";

test("4.1: a generic context, upstream of it a customer-supplier with an ACL, placed right of its upstream", async () => {
  const out = await apply(CONFERENCE, [
    { op: "add", kind: "generic", name: "Payments", as: "$pay" },
    {
      op: "connect",
      pattern: "customer-supplier",
      upstream: "ctx_submission",
      downstream: "$pay",
      set: { downstreamRoles: ["ACL"] },
    },
  ]);
  assert.deepEqual(out.report, {
    created: [
      'generic context ctx_payments "Payments"',
      "customer-supplier relationship rel_submission_payments: ctx_submission upstream, ctx_payments downstream (ACL)",
    ],
    aliases: { $pay: "ctx_payments" },
    changed: [],
    removed: [],
    warnings: [
      "protect-or-cooperate: rel_submission_payments: an ACL in a customer-supplier relationship may be unnecessary",
    ],
    notes: [CANONICAL_NOTE],
    format: ["placed ctx_payments right of ctx_submission"],
  });
  assert.deepEqual(out.ids, { created: ["ctx_payments", "rel_submission_payments"], changed: [], removed: [] });
  const payments = parsed(out.text).contexts.find((c) => c.id === "ctx_payments")!;
  const submission = parsed(out.text).contexts.find((c) => c.id === "ctx_submission")!;
  assert.equal(payments.position.x, submission.position.x + submission.size.width + 50, "50 right of its upstream");
  assert.equal(payments.position.y, submission.position.y, "on its upstream's centre line");
});

test("4.1: a second relationship on a pair is the rule one-relationship-per-pair, with the set that would pass", async () => {
  for (const lint of ["block", "warn"] as const) {
    const e = await refusal(
      CONFERENCE,
      [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }],
      lint,
    );
    assert.equal(e.code, "context-map-edit/rule", `lint ${lint}: the code`);
    assert.equal(e.status, 422, `lint ${lint}: a model refusal`);
    assert.equal(
      e.message,
      "op 0 (connect): one-relationship-per-pair: ctx_cfp and ctx_submission already have rel_cfp_submission; " +
        'send instead {"op":"set","id":"rel_cfp_submission","set":{"pattern":"upstream-downstream"}}',
      `lint ${lint}: the message`,
    );
    assert.deepEqual(
      e.details,
      {
        op: 0,
        rule: "one-relationship-per-pair",
        ids: ["rel_cfp_submission"],
        send: { op: "set", id: "rel_cfp_submission", set: { pattern: "upstream-downstream" } },
      },
      `lint ${lint}: the details`,
    );
  }
  const hint = await apply(CONFERENCE, [
    { op: "set", id: "rel_cfp_submission", set: { pattern: "upstream-downstream" } },
  ]);
  assert.deepEqual(hint.report.changed, [
    "upstream-downstream relationship rel_cfp_submission: pattern shared-kernel -> upstream-downstream",
  ]);
});

test("every rule the schema model files as an error refuses, whatever lint says; its warnings are reported", async () => {
  const cases: [string, Ops][] = [
    [
      "no-self-relationship",
      [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_cfp" }],
    ],
    [
      "symmetric-integrity",
      [
        {
          op: "connect",
          pattern: "partnership",
          between: ["ctx_auth", "ctx_schedule"],
          set: { upstreamRoles: ["OHS"] },
        },
      ],
    ],
    [
      "protect-or-conform",
      [
        {
          op: "connect",
          pattern: "upstream-downstream",
          upstream: "ctx_auth",
          downstream: "ctx_schedule",
          set: { downstreamRoles: ["ACL", "CF"] },
        },
      ],
    ],
    ["customer-vs-conformist", [{ op: "set", id: "rel_evaluation_schedule", set: { downstreamRoles: ["CF"] } }]],
    [
      "generic-vs-custom-service",
      [
        {
          op: "connect",
          pattern: "customer-supplier",
          upstream: "ctx_auth",
          downstream: "ctx_schedule",
          set: { upstreamRoles: ["OHS"] },
        },
      ],
    ],
    ["symmetric-integrity", [{ op: "set", id: "rel_cfp_submission", set: { downstreamRoles: ["ACL"] } }]],
  ];
  for (const [rule, ops] of cases) {
    for (const lint of ["block", "warn"] as const) {
      const e = await refusal(CONFERENCE, ops, lint);
      assert.equal(e.code, "context-map-edit/rule", `${rule}, lint ${lint}: the code`);
      assert.equal((e.details as { rule?: string }).rule, rule, `${rule}, lint ${lint}: the rule`);
      assert.match(e.message, new RegExp(`^op 0 \\((connect|set)\\): ${rule}: `), `${rule}: the message's start`);
    }
  }
  const core = await apply(read(`${WEB}conference-planner.cm`), [
    { op: "retype", id: "ctx_notification", kind: "core" },
  ]);
  assert.deepEqual(core.report.warnings, [
    "protect-the-core: rel_schedule_notification: core domain ctx_notification conforms (CF) to ctx_schedule; " +
      "protect the core with an ACL instead",
  ]);
  const teams = await apply(read(`${WEB}conference-planner.cm`), [
    { op: "set", id: "ctx_cfp", set: { team: "Call for Papers Team" } },
  ]);
  assert.deepEqual(teams.report.warnings, [
    "shared-kernel-team-coupling: rel_cfp_submission: a shared kernel across two teams couples them tightly; " +
      "consider a partnership or an upstream-downstream relationship",
  ]);
});

test("a rule refusal names the op that caused it: the connect for a pair, the last role change for a role", async () => {
  const cases: [string, Ops, RegExp][] = [
    [
      "a later label set after a connect with CF",
      [
        {
          op: "connect",
          pattern: "customer-supplier",
          upstream: "ctx_auth",
          downstream: "ctx_schedule",
          set: { downstreamRoles: ["CF"] },
          as: "$r",
        },
        { op: "set", id: "$r", set: { label: "sessions" } },
      ],
      /^op 0 \(connect\): customer-vs-conformist: /,
    ],
    [
      "a later description set after a second relationship on a pair",
      [
        { op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission", as: "$r" },
        { op: "title", name: "Conference" },
        { op: "set", id: "$r", set: { description: "proposals" } },
      ],
      /^op 0 \(connect\): one-relationship-per-pair: /,
    ],
    [
      "a later role set on a second relationship of a pair",
      [
        { op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission", as: "$r" },
        { op: "set", id: "$r", set: { downstreamRoles: ["ACL"] } },
      ],
      /^op 0 \(connect\): one-relationship-per-pair: /,
    ],
    [
      "a role set between two label sets",
      [
        { op: "connect", pattern: "customer-supplier", upstream: "ctx_auth", downstream: "ctx_schedule", as: "$r" },
        { op: "set", id: "$r", set: { label: "sessions" } },
        { op: "set", id: "$r", set: { downstreamRoles: ["CF"] } },
        { op: "set", id: "$r", set: { technology: "REST" } },
      ],
      /^op 2 \(set\): customer-vs-conformist: /,
    ],
    [
      "a role set, then a reverse and a label set",
      [
        { op: "connect", pattern: "customer-supplier", upstream: "ctx_auth", downstream: "ctx_schedule", as: "$r" },
        { op: "set", id: "$r", set: { upstreamRoles: ["OHS"] } },
        { op: "reverse", id: "$r" },
        { op: "set", id: "$r", set: { label: "sessions" } },
      ],
      /^op 1 \(set\): generic-vs-custom-service: /,
    ],
    [
      "a role added beside a stored one, then a description set",
      [
        {
          op: "connect",
          pattern: "upstream-downstream",
          upstream: "ctx_auth",
          downstream: "ctx_schedule",
          set: { downstreamRoles: ["ACL"] },
          as: "$r",
        },
        { op: "set", id: "$r", set: { downstreamRoles: ["ACL", "CF"] } },
        { op: "set", id: "$r", set: { description: "sessions" } },
      ],
      /^op 1 \(set\): protect-or-conform: /,
    ],
  ];
  for (const [what, ops, start] of cases) {
    const e = await refusal(CONFERENCE, ops);
    assert.equal(e.code, "context-map-edit/rule", `${what}: a rule refusal`);
    assert.match(e.message, start, `${what}: the op that caused it`);
    assert.doesNotMatch(e.message, /send instead/, `${what}: no op to send instead, as none would pass in its place`);
  }
});

test("the rule split follows the schema model: each of its errors refuses, each of its warnings is a line", () => {
  const base: CmDocument = parsed(
    map(
      [ctx("ctx_a", "A", 0, 0), ctx("ctx_b", "B", 300, 0), ctx("ctx_c", "C", 600, 0)],
      [{ id: "rel_a_b", from: "ctx_a", to: "ctx_b", pattern: "upstream-downstream" }],
    ),
  );
  const withRelationship = (r: Partial<Relationship>): CmDocument => ({
    ...base,
    relationships: [
      ...base.relationships,
      { id: "rel_new", from: "ctx_b", to: "ctx_c", pattern: "upstream-downstream", ...r } as Relationship,
    ],
  });
  const errors: [string, CmDocument][] = [
    ["unique-ids", { ...base, contexts: [...base.contexts, { ...base.contexts[0]! }] }],
    ["one-relationship-per-pair", withRelationship({ from: "ctx_a", to: "ctx_b" })],
    ["endpoints-on-map", withRelationship({ to: "ctx_gone" })],
    ["no-self-relationship", withRelationship({ to: "ctx_b" })],
    ["upstream-roles", withRelationship({ upstreamRoles: ["XX" as never] })],
    ["downstream-roles", withRelationship({ downstreamRoles: ["YY" as never] })],
    ["symmetric-integrity", withRelationship({ pattern: "partnership", upstreamRoles: ["PL"] })],
    ["protect-or-conform", withRelationship({ downstreamRoles: ["ACL", "CF"] })],
    ["customer-vs-conformist", withRelationship({ pattern: "customer-supplier", downstreamRoles: ["CF"] })],
    ["generic-vs-custom-service", withRelationship({ pattern: "customer-supplier", upstreamRoles: ["OHS"] })],
  ];
  for (const [rule, after] of errors) {
    try {
      ruleOutcome(validateDocument(base), after, { verb: () => "set", op: () => 0 });
      assert.fail(`${rule}: refused`);
    } catch (e) {
      assert.ok(isEngineRefusal(e), `${rule}: an engine refusal`);
      assert.equal(e.code, "rule", `${rule}: the code`);
      assert.equal(e.details.rule, rule, `${rule}: the rule`);
    }
  }
  const warnings: [string, CmDocument][] = [
    ["protect-or-cooperate", withRelationship({ pattern: "customer-supplier", downstreamRoles: ["ACL"] })],
    ["protect-the-core", { ...withRelationship({ downstreamRoles: ["CF"] }), contexts: base.contexts }],
  ];
  for (const [rule, after] of warnings) {
    const lines = ruleOutcome(validateDocument(base), after, { verb: () => "set", op: () => 0 });
    assert.ok(
      lines.some((l) => l.startsWith(`${rule}: rel_new: `)),
      `${rule}: a warning line`,
    );
  }
});

test("usage: a key the operation does not take, a coordinate, a reference of the wrong kind; never zod's words", async () => {
  const source = await refusal(CONFERENCE, [
    { op: "connect", pattern: "upstream-downstream", source: "ctx_cfp", target: "ctx_auth" },
  ]);
  assert.equal(source.code, "context-map-edit/usage");
  assert.equal(source.status, 400);
  assert.match(source.message, /^op 0 \(connect\): no key source, target; connect takes /);
  for (const key of ["position", "x", "waypoints", "size"]) {
    const placed = await refusal(CONFERENCE, [{ op: "add", kind: "core", name: "Placed", [key]: 1 }]);
    assert.equal(placed.code, "context-map-edit/usage", `${key}: usage`);
    assert.match(placed.message, /^op 0 \(add\): positions are computed; name a neighbour/, `${key}: the words`);
  }
  const inSet = await refusal(CONFERENCE, [{ op: "set", id: "ctx_cfp", set: { position: { x: 1, y: 2 } } }]);
  assert.match(inSet.message, /positions are computed/);
  const kind = await refusal(CONFERENCE, [{ op: "add", kind: "domain", name: "X" }]);
  assert.equal(kind.message, "op 0 (add): kind is one of core, supporting, generic, context");
  const missing = await refusal(CONFERENCE, [{ op: "add", kind: "core" }]);
  assert.equal(missing.message, "op 0 (add): name is required");
  const wrong = await refusal(CONFERENCE, [{ op: "retype", id: "rel_auth_cfp", kind: "core" }]);
  assert.match(wrong.message, /^op 0 \(retype\): rel_auth_cfp is a relationship; retype takes a context$/);
  const ends = await refusal(CONFERENCE, [
    { op: "connect", pattern: "partnership", upstream: "ctx_cfp", downstream: "ctx_auth" },
  ]);
  assert.match(ends.message, /^op 0 \(connect\): a partnership relationship names its two contexts in between/);
  for (const e of [source, kind, missing, wrong, ends]) {
    assert.doesNotMatch(e.message, /Invalid input|expected|received|Unrecognized/, "zod's own words never show");
  }
});

test("parse: an unreadable map is refused without its text, and a file the canvas refuses too", async () => {
  for (const [text, c] of [
    [BROKEN, UNREADABLE],
    [BROKEN_CONFERENCE, BROKEN_AT_X],
  ] as const) {
    const e = await refusal(text, [{ op: "title", name: "x" }]);
    assert.equal(e.code, "context-map-edit/parse");
    assert.equal(
      e.message,
      "the file does not read as a Context Map (validate names the problem); nothing was changed",
    );
    assert.ok(!e.message.includes(c.slice(0, 8)), "no part of the file");
  }
  const repeated = CONFERENCE.replace('"id": "ctx_cfp"', '"id": "ctx_auth"');
  assert.equal((await refusal(repeated, [{ op: "title", name: "x" }])).code, "context-map-edit/parse");
});

test("the outline-leak map: a write drops the field inside a position, said as a count, never its key or value", async () => {
  const out = await apply(OUTLINE_LEAK, [{ op: "title", name: "Renamed map" }]);
  assert.deepEqual(out.report.notes, [
    CANONICAL_NOTE,
    "the write drops 1 field inside a position that the Context Map format does not keep",
  ]);
  const shown = JSON.stringify(out.report);
  for (const c of LEAK) assert.ok(!shown.includes(c.slice(0, 8)), "no canary in the report");
  const written = parsed(out.text) as CmDocument & Record<string, unknown>;
  assert.equal(written.author, LEAK[0], "a foreign key of the document survives");
  assert.equal((written.contexts[0] as unknown as Record<string, unknown>).color, LEAK[2], "and one of a context");
});

test("references: a $alias, an exact unique name with a note, the closest ids for none, the ids for several", async () => {
  const named = await apply(CONFERENCE, [{ op: "set", id: "Notification Handling", set: { name: "Notifications" } }]);
  assert.deepEqual(named.report.changed, ['context ctx_notification: name "Notifications"']);
  assert.deepEqual(named.report.notes, [CANONICAL_NOTE, '"Notification Handling" resolved to ctx_notification']);
  const none = await refusal(CONFERENCE, [{ op: "set", id: "ctx_shedule", set: { name: "x" } }]);
  assert.equal(none.code, "context-map-edit/not-found");
  assert.match(none.message, /^op 0 \(set\): no context or relationship ctx_shedule; candidates: ctx_schedule/);
  const twins = await refusal(TWINS, [{ op: "set", id: "Orders", set: { team: "Checkout" } }]);
  assert.equal(twins.code, "context-map-edit/ambiguous");
  assert.equal(twins.message, 'op 0 (set): "Orders" names 2 elements; candidates: ctx_orders, ctx_orders_eu');
  const alias = await refusal(CONFERENCE, [{ op: "move", ids: ["$later"], below: "ctx_cfp" }]);
  assert.equal(alias.code, "context-map-edit/not-found");
});

test("an id the outline cuts shows only as the outline shows it: in every line, refusal, alias and derived id", async () => {
  const shown: string[] = [];
  const answer = async (text: string, task: GateTask): Promise<Applied | undefined> => {
    try {
      const out = await gate(SUBJECT, text, task);
      shown.push(JSON.stringify(out.report));
      return out;
    } catch (e) {
      assert.ok(e instanceof AppError, "refused with the house AppError");
      shown.push(`${e.message}\n${JSON.stringify(e.details ?? {})}`);
      return undefined;
    }
  };
  const ops = (...list: Ops): GateTask => ({ kind: "apply", ops: list });
  const created = await answer(
    LONG_IDS,
    ops(
      { op: "add", kind: "core", name: "Payments", as: "$p" },
      { op: "connect", pattern: "upstream-downstream", upstream: "Orders", downstream: "$p" },
    ),
  );
  assert.ok(created, "an add next to a long id and a connect from it are saved");
  const derived = created.ids.created.find((id) => id.startsWith("rel_"))!;
  assert.ok(derived.length <= 120, "a relationship id derived from long ends stays within what the outline shows");
  await answer(LONG_IDS, ops({ op: "remove", ids: [LONG_B] }));
  await answer(LONG_IDS, ops({ op: "set", id: LONG_A, set: { name: "Ordering" } }));
  await answer(LONG_IDS, ops({ op: "reverse", id: LONG_REL }));
  await answer(LONG_IDS, ops({ op: "move", ids: ["Billing"], below: "Orders" }));
  await answer(
    LONG_IDS,
    ops(
      {
        op: "connect",
        pattern: "upstream-downstream",
        upstream: "Orders",
        downstream: "Billing",
        ifAbsent: true,
        as: "$r",
      },
      { op: "remove", ids: ["$r"] },
      { op: "set", id: "$r", set: { label: "gone" } },
    ),
  );
  await answer(
    LONG_IDS,
    ops({ op: "connect", pattern: "customer-supplier", upstream: "Orders", downstream: "Billing" }),
  );
  await answer(LONG_IDS, ops({ op: "set", id: `${LONG_A.slice(0, -1)}x`, set: { name: "x" } }));
  const walled = map([
    ctx(LONG_A, "A", 0, 0),
    { ...ctx("ctx_wall", "Wall", 260, -200), size: { width: 200, height: 4000 } },
  ]);
  await answer(walled, ops({ op: "add", kind: "generic", name: "Squeezed", rightOf: LONG_A }));
  for (const mode of ["tidy", "redraw"] as const) await answer(LONG_IDS, { kind: "layout", mode });
  for (const [i, text] of shown.entries()) {
    for (const c of TAIL) assert.ok(!text.includes(c.slice(0, 8)), `answer ${i}: no part of an id the outline hides`);
  }
  const broken = map([ctx("ctx_line\nbreak", "Orders", 40, 40)]);
  const out = await apply(broken, [{ op: "set", id: "Orders", set: { team: "Checkout" } }]);
  for (const line of [...out.report.changed, ...out.report.notes]) {
    assert.ok(!/[\n\r]/.test(line), "an id with a line break stays on one line");
  }
});

test("ids: ctx_ and rel_ from names and ends, a collision numbered, a name without a Latin letter numbered", async () => {
  const out = await apply(SMALL, [
    { op: "add", kind: "core", name: "Orders" },
    { op: "add", kind: "supporting", name: "支払い" },
    { op: "add", kind: "context", name: "Legacy", id: "legacy_system" },
    { op: "connect", pattern: "partnership", between: ["ctx_orders", "ctx_billing"] },
    { op: "connect", pattern: "upstream-downstream", upstream: "legacy_system", downstream: "ctx_orders_2" },
  ]);
  assert.deepEqual(out.ids.created, [
    "ctx_orders_2",
    "ctx_1",
    "legacy_system",
    "rel_orders_billing",
    "rel_legacy_system_orders_2",
  ]);
  assert.deepEqual(out.report.created.slice(0, 3), [
    'core context ctx_orders_2 "Orders"',
    'supporting context ctx_1 "支払い"',
    'context legacy_system "Legacy"',
  ]);
  assert.equal(
    out.report.created[3],
    "partnership relationship rel_orders_billing: between ctx_orders and ctx_billing",
  );
  const reserved = await refusal(SMALL, [{ op: "add", kind: "core", name: "X", id: "constructor" }]);
  assert.equal(reserved.code, "context-map-edit/usage");
  const taken = await refusal(SMALL, [{ op: "add", kind: "core", name: "X", id: "ctx_billing" }]);
  assert.equal(taken.code, "context-map-edit/exists");
  // an id no later op could name: one a reference reads as an alias, one that is blank in a line
  for (const [id, words] of [
    ["$ctx", /^op 0 \(add\): the id \$ctx starts with "\$"/],
    [" \u0000", /^op 0 \(add\): the id is blank/],
  ] as const) {
    const e = await refusal(SMALL, [{ op: "add", kind: "core", name: "X", id }]);
    assert.equal(e.code, "context-map-edit/usage", `${String(words)}: usage`);
    assert.match(e.message, words);
  }
});

test("set, retype, reverse, remove and title: what each changes, a pattern sanitizing its roles like the modeler", async () => {
  const planner = read(`${WEB}conference-planner.cm`);
  const out = await apply(planner, [
    { op: "set", id: "rel_schedule_notification", set: { pattern: "customer-supplier" } },
    { op: "retype", id: "ctx_auth", kind: "context" },
    { op: "reverse", id: "rel_auth_cfp" },
    { op: "set", id: "ctx_cfp", set: { team: "Program", description: "" }, unset: ["fill"] },
    { op: "remove", ids: ["ctx_evaluation"] },
    { op: "title", name: "Planner" },
  ]);
  assert.deepEqual(out.report.changed, [
    "customer-supplier relationship rel_schedule_notification: pattern upstream-downstream -> customer-supplier " +
      "(dropped OHS, CF)",
    "context ctx_auth: generic -> context",
    "upstream-downstream relationship rel_auth_cfp: ctx_cfp upstream (OHS), ctx_auth downstream (ACL) " +
      "(ends swapped, roles as stored)",
    "context ctx_cfp: set team; removed description",
    'title "Planner"',
  ]);
  assert.deepEqual(out.report.removed, [
    'core context ctx_evaluation "Session Evaluation"',
    "relationship rel_evaluation_schedule, with ctx_evaluation",
    "relationship rel_submission_evaluation, with ctx_evaluation",
  ]);
  const doc = parsed(out.text);
  const schedule = doc.relationships.find((r) => r.id === "rel_schedule_notification")!;
  assert.deepEqual([schedule.upstreamRoles, schedule.downstreamRoles], [["PL"], undefined], "OHS and CF dropped");
  const auth = doc.relationships.find((r) => r.id === "rel_auth_cfp")!;
  assert.deepEqual([auth.from, auth.to, auth.upstreamRoles], ["ctx_cfp", "ctx_auth", ["OHS"]], "swapped, roles kept");
  assert.equal(doc.contexts.find((c) => c.id === "ctx_auth")!.subdomainType, undefined, "a plain context");
  assert.deepEqual(out.ids.removed, ["ctx_evaluation", "rel_evaluation_schedule", "rel_submission_evaluation"]);
});

test("placement: a hint places next to its neighbour, a sweep finds room below, a move is named, no room is refused", async () => {
  const out = await apply(SMALL, [
    { op: "add", kind: "core", name: "Shipping", below: "ctx_orders", as: "$ship" },
    { op: "add", kind: "core", name: "Returns", below: "ctx_orders" },
    { op: "move", ids: ["ctx_billing"], leftOf: "$ship" },
  ]);
  assert.deepEqual(out.report.format, [
    "placed ctx_shipping below ctx_orders",
    "placed ctx_returns below ctx_orders, further along where it was free",
    "moved ctx_billing left of ctx_shipping",
  ]);
  const room = await refusal(WALLED, [{ op: "add", kind: "generic", name: "Squeezed", rightOf: "ctx_a" }]);
  assert.equal(room.code, "context-map-edit/no-room");
  assert.match(room.message, /^op 0 \(add\): no room right of ctx_a; /);
  const twice = await refusal(SMALL, [
    { op: "add", kind: "core", name: "X", rightOf: "ctx_orders", below: "ctx_billing" },
  ]);
  assert.equal(twice.message, "op 0 (add): one placement hint at most (rightOf, leftOf, below, above or near)");
});

test("a move that leaves a context where it is changes nothing and says only that", async () => {
  // ctx_b stands 50 right of ctx_a on its centre line: where rightOf, and near (right first), put it
  const beside = map([ctx("ctx_a", "A", 40, 40), ctx("ctx_b", "B", 290, 40)]);
  for (const hint of ["rightOf", "near"]) {
    const out = await apply(beside, [{ op: "move", ids: ["ctx_b"], [hint]: "ctx_a" }]);
    assert.equal(out.unchanged, true, `${hint}: nothing changed`);
    assert.equal(out.report.format, undefined, `${hint}: and no drawing line`);
  }
  // one that moves says where it went
  const moved = await apply(beside, [{ op: "move", ids: ["ctx_b"], below: "ctx_a" }]);
  assert.deepEqual(moved.report.format, ["moved ctx_b below ctx_a"]);
});

test("a move goes next to its neighbour or is refused naming what lies there, never a few points along", async () => {
  /** the contexts' places, by id */
  const places = (text: string): Record<string, string> =>
    Object.fromEntries(parsed(text).contexts.map((c) => [c.id, `${c.position.x},${c.position.y}`]));
  const refused = async (text: string, ops: Ops, message: string): Promise<void> => {
    const e = await refusal(text, ops);
    assert.equal(e.code, "context-map-edit/no-room", `${JSON.stringify(ops[0])}: the code`);
    assert.equal(e.message, message, `${JSON.stringify(ops[0])}: what it says`);
  };
  // ctx_c lies below ctx_a, ctx_b below it already: the move cannot put ctx_b next to ctx_a
  for (const y of [360, 340]) {
    await refused(
      map([ctx("ctx_a", "A", 40, 40), ctx("ctx_c", "C", 40, 200), ctx("ctx_b", "B", 40, y)]),
      [{ op: "move", ids: ["ctx_b"], below: "ctx_a" }],
      'op 0 (move): ctx_c lies below ctx_a, where ctx_b would go; send instead {"op":"move","ids":["ctx_b"],' +
        '"rightOf":"ctx_a"}',
    );
  }
  await refused(
    map([ctx("ctx_a", "A", 40, 600), ctx("ctx_c", "C", 40, 440), ctx("ctx_b", "B", 40, 270)]),
    [{ op: "move", ids: ["ctx_b"], above: "ctx_a" }],
    'op 0 (move): ctx_c lies above ctx_a, where ctx_b would go; send instead {"op":"move","ids":["ctx_b"],' +
      '"rightOf":"ctx_a"}',
  );
  await refused(
    map([ctx("ctx_a", "A", 40, 40), ctx("ctx_c", "C", 290, 40), ctx("ctx_b", "B", 290, 180)]),
    [{ op: "move", ids: ["ctx_b"], rightOf: "ctx_a" }],
    'op 0 (move): ctx_c lies right of ctx_a, where ctx_b would go; send instead {"op":"move","ids":["ctx_b"],' +
      '"below":"ctx_a"}',
  );
  // near: no side free as it is, and a sweep would put ctx_b past what lies there
  const ringed = map([
    ctx("ctx_a", "A", 0, 0),
    ctx("ctx_r", "R", 250, 0),
    ctx("ctx_d", "D", 0, 160),
    ctx("ctx_l", "L", -250, 0),
    ctx("ctx_u", "U", 0, -160),
    ctx("ctx_b", "B", 900, 900),
  ]);
  await refused(
    ringed,
    [{ op: "move", ids: ["ctx_b"], near: "ctx_a" }],
    "op 0 (move): no room near ctx_a; move a neighbour first, or name another one",
  );
  // an add still finds room further along, and says so
  const added = await apply(ringed, [{ op: "add", kind: "core", name: "New", below: "ctx_a" }]);
  assert.deepEqual(added.report.format, ["placed ctx_new below ctx_a, further along where it was free"]);

  // several contexts line up: the first next to the neighbour, each next one next to the one before
  const far = [ctx("ctx_a", "A", 40, 40), ctx("ctx_b", "B", 900, 900), ctx("ctx_c", "C", 1200, 1200)];
  const row = await apply(map(far), [{ op: "move", ids: ["ctx_b", "ctx_c"], below: "ctx_a" }]);
  assert.deepEqual(row.report.format, ["moved ctx_b below ctx_a", "moved ctx_c below ctx_b"]);
  assert.deepEqual(places(row.text), { ctx_a: "40,40", ctx_b: "40,200", ctx_c: "40,360" });
  // one the line-up cannot put next to the one before is refused, naming what lies there
  await refused(
    map([...far, ctx("ctx_z", "Z", 40, 360)]),
    [{ op: "move", ids: ["ctx_b", "ctx_c"], below: "ctx_a" }],
    "op 0 (move): ctx_z lies below ctx_b, where ctx_c would go; name another neighbour, or move it first",
  );
});

test("near: the first side free as it is, else the first a sweep frees, else no room near the neighbour", async () => {
  const wall = { ...ctx("ctx_wall", "Wall", 260, -200), size: { width: 200, height: 4000 } };
  const free = await apply(SMALL, [{ op: "add", kind: "core", name: "Near", near: "ctx_orders" }]);
  assert.deepEqual(free.report.format, ["placed ctx_near near ctx_orders, below it"], "right is taken: below");
  const swept = map([
    ctx("ctx_a", "A", 0, 0),
    wall,
    ctx("ctx_below", "Below", 0, 160),
    ctx("ctx_left", "Left", -250, 0),
    ctx("ctx_above", "Above", 0, -160),
  ]);
  const out = await apply(swept, [{ op: "add", kind: "core", name: "Near", near: "ctx_a" }]);
  assert.deepEqual(
    out.report.format,
    ["placed ctx_near near ctx_a, below it, further along where it was free"],
    "no side is free as it is: the first side a sweep frees, in near's order",
  );
  const boxed = map([
    ctx("ctx_a", "A", 0, 0),
    wall,
    { ...ctx("ctx_floor", "Floor", -2000, 160), size: { width: 4000, height: 2000 } },
    { ...ctx("ctx_left", "Left", -700, -200), size: { width: 460, height: 4000 } },
    { ...ctx("ctx_ceiling", "Ceiling", -2000, -2200), size: { width: 4000, height: 2150 } },
  ]);
  const e = await refusal(boxed, [{ op: "add", kind: "core", name: "Near", near: "ctx_a" }]);
  assert.equal(e.code, "context-map-edit/no-room");
  assert.equal(e.message, "op 0 (add): no room near ctx_a; move a neighbour first, or name another one");
});

test("an op to send instead is offered only where it would pass, and a no-room side only where it has room", async () => {
  // the set in place of this connect would itself break a rule (OHS in a customer-supplier)
  const failing = await refusal(CONFERENCE, [
    {
      op: "connect",
      pattern: "customer-supplier",
      upstream: "ctx_cfp",
      downstream: "ctx_submission",
      set: { upstreamRoles: ["OHS"] },
    },
  ]);
  assert.match(failing.message, /^op 0 \(connect\): one-relationship-per-pair: /);
  assert.doesNotMatch(failing.message, /send instead/, "no send that the rules would refuse");
  assert.equal((failing.details as { send?: unknown }).send, undefined, "and none in the details");
  // right is walled off, below and above are taken all along their sweep, left has room
  const walled = map([
    ctx("ctx_a", "A", 0, 0),
    { ...ctx("ctx_wall", "Wall", 260, -200), size: { width: 200, height: 4000 } },
    { ...ctx("ctx_floor", "Floor", -100, 160), size: { width: 400, height: 2000 } },
    { ...ctx("ctx_ceiling", "Ceiling", -100, -2200), size: { width: 400, height: 2150 } },
  ]);
  const ops = [{ op: "add", kind: "generic", name: "Squeezed", rightOf: "ctx_a" }];
  const room = await refusal(walled, ops);
  const send = (room.details as { send?: Record<string, unknown> }).send;
  assert.deepEqual(send, { op: "add", kind: "generic", name: "Squeezed", leftOf: "ctx_a" }, "the side with room");
  const sent = await apply(walled, [send!]);
  assert.deepEqual(sent.report.format, ["placed ctx_squeezed left of ctx_a"], "the op sent instead places");
});

test("a new neighbour whose own hint names a new context goes by its hint, not the other's default", async () => {
  const out = await apply(SMALL, [
    { op: "add", kind: "core", name: "Shop", as: "$shop" },
    { op: "add", kind: "core", name: "Catalog", leftOf: "$shop", as: "$catalog" },
    { op: "connect", pattern: "upstream-downstream", upstream: "$catalog", downstream: "$shop" },
  ]);
  assert.deepEqual(out.report.format, [
    "placed ctx_shop in the next free cell of the map's grid",
    "placed ctx_catalog left of ctx_shop, further along where it was free",
  ]);
});

test("a finding the map had before stays the same finding when a change renames a context or a team it names", async () => {
  const planner = read(`${WEB}conference-planner.cm`);
  const core = (await apply(planner, [{ op: "retype", id: "ctx_notification", kind: "core" }])).text;
  const teams = (await apply(core, [{ op: "set", id: "ctx_cfp", set: { team: "Call for Papers Team" } }])).text;
  assert.equal(validateDocument(parsed(teams)).warnings.length >= 2, true, "protect-the-core and team coupling before");
  const out = await apply(teams, [
    { op: "set", id: "ctx_notification", set: { name: "Notifications" } },
    { op: "set", id: "ctx_cfp", set: { team: "Papers Team" } },
  ]);
  assert.deepEqual(out.report.warnings, [], "no warning line: the findings were there before");
});

test("connect ifAbsent: a pair that has a relationship keeps it, and the alias names it", async () => {
  const out = await apply(read(`${WEB}conference-planner.cm`), [
    {
      op: "connect",
      pattern: "upstream-downstream",
      upstream: "ctx_cfp",
      downstream: "ctx_submission",
      ifAbsent: true,
      as: "$r",
    },
    { op: "set", id: "$r", set: { label: "proposals" } },
  ]);
  assert.deepEqual(out.report.aliases, { $r: "rel_cfp_submission" });
  assert.deepEqual(out.report.notes, [
    "rel_cfp_submission already relates ctx_cfp and ctx_submission; connect added none (ifAbsent)",
  ]);
  assert.deepEqual(out.report.changed, ['shared-kernel relationship rel_cfp_submission: label "proposals"']);
});

test("layout: tidy separates overlaps and names what moved, redraw layers by upstream depth, repair is no mode", async () => {
  const tidy = await gate(SUBJECT, OVERLAPPING, { kind: "layout", mode: "tidy" });
  assert.ok((tidy.report.format ?? []).length > 0, "tidy: what moved");
  for (const line of tidy.report.format ?? [])
    assert.match(line, /^moved ctx_[bc] right, off its overlap with ctx_[ab]$/);
  const redraw = await gate(SUBJECT, read(`${WEB}order-fulfilment.cm`), { kind: "layout", mode: "redraw" });
  const layers = new Map(parsed(redraw.text).contexts.map((c) => [c.id, c.position.x]));
  assert.ok(layers.get("ctx_catalog")! < layers.get("ctx_ordering")!, "an upstream left of its downstream");
  assert.ok(layers.get("ctx_ordering")! < layers.get("ctx_payment")!, "customer-supplier: the supplier left");
  assert.deepEqual(contextMapEngine.layoutModes, ["tidy", "redraw"], "no repair: relationships store no geometry");
});

test("the map's bounds: no placement, tidy or redraw puts a context past them, whatever lint says", async () => {
  const within = (c: BoundedContext): boolean =>
    c.position.x >= -MAX_COORDINATE &&
    c.position.y >= -MAX_COORDINATE &&
    c.position.x + c.size.width <= MAX_COORDINATE &&
    c.position.y + c.size.height <= MAX_COORDINATE;
  const edge = map([ctx("ctx_edge", "Edge", 999_700, 0), ctx("ctx_a", "A", 0, 0)]);
  for (const lint of ["block", "warn"] as const) {
    for (const ops of [
      [{ op: "add", kind: "core", name: "Next", rightOf: "ctx_edge" }],
      [{ op: "move", ids: ["ctx_a"], rightOf: "ctx_edge" }],
    ]) {
      const e = await refusal(edge, ops, lint);
      assert.equal(e.code, "context-map-edit/no-room", `${ops[0]!.op}, lint ${lint}: no room right of the edge`);
      assert.match(
        e.message,
        /: no room right of ctx_edge; send instead /,
        `${ops[0]!.op}, lint ${lint}: another side`,
      );
    }
  }
  const left = await apply(edge, [{ op: "add", kind: "core", name: "Next", leftOf: "ctx_edge" }]);
  assert.ok(parsed(left.text).contexts.every(within), "the side the refusal offers has room inside the bounds");

  const stacked = map(
    Array.from({ length: 30 }, (_, i) => ctx(`ctx_${String(i).padStart(2, "0")}`, `C${i}`, 995_000, 0)),
  );
  for (const lint of ["block", "warn"] as const) {
    try {
      await gate(SUBJECT, stacked, { kind: "layout", mode: "tidy" }, lint);
      assert.fail(`tidy, lint ${lint}: refused`);
    } catch (e) {
      assert.ok(e instanceof AppError, `tidy, lint ${lint}: the house AppError`);
      assert.equal(e.code, "context-map-edit/no-room", `tidy, lint ${lint}: no room to push past the bound`);
    }
  }

  const column = map(
    Array.from({ length: 6000 }, (_, i) =>
      ctx(`ctx_${String(i).padStart(5, "0")}`, `C${i}`, (i % 100) * 250, Math.floor(i / 100) * 150),
    ),
  );
  const redrawn = await gate(SUBJECT, column, { kind: "layout", mode: "redraw" }, "warn");
  assert.deepEqual(redrawn.report.warnings, [], "redraw adds no finding");
  const doc = parsed(redrawn.text);
  assert.ok(doc.contexts.every(within), "redraw wraps a layer taller than the bounds into a further column");
});

// ── tidy on a pile ──────────────────────────────────────────────────────────

/** the size of a new context */
const DEFAULT_SIZE = { width: 200, height: 110 } as const;

/** the id of the i-th context of pileOf: ids sort as the contexts were made */
const pileId = (i: number): string => `ctx_${String(i).padStart(8, "0")}`;

/** `n` contexts of `size`, the i-th at `at(i)` */
const pileOf = (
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

/** a tidy's refusal */
async function tidyRefusal(text: string, lint: "block" | "warn" = "block"): Promise<AppError> {
  try {
    await gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, lint);
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("the tidy is refused");
}

test("tidy takes a pile apart in one pass: every context at one spot, or 1 right of the one before", async () => {
  for (const [name, at] of [
    ["one spot", () => ({ x: 40, y: 40 })],
    ["a tight slant", (i: number) => ({ x: 40 + i, y: 40 })],
  ] as const) {
    // 120 contexts: the last passes 119, more moves than tidy gives one context, in one step past the pile before it
    const out = await gate(SUBJECT, pileOf(120, at), { kind: "layout", mode: "tidy" });
    const doc = parsed(out.text);
    for (const [i, c] of doc.contexts.entries()) {
      assert.deepEqual([c.id, c.position.x, c.position.y], [pileId(i), 40 + 250 * i, 40], `${name}: one row, in order`);
    }
    assert.deepEqual(
      out.report.format,
      Array.from({ length: 119 }, (_, i) => `moved ${pileId(i + 1)} right, off its overlap with ${pileId(0)}`),
      `${name}: the context each one overlapped where it was`,
    );
    const again = await gate(SUBJECT, out.text, { kind: "layout", mode: "tidy" });
    assert.equal(again.unchanged, true, `${name}: done in one pass`);
  }
});

test("tidy: a context takes on only the walk of one of its size, so a smaller one at its corner keeps its own", async () => {
  // ctx_a goes right past the wide context, ctx_b takes its walk on from their corner and goes past ctx_a;
  // ctx_c starts at that corner too, but is too small to reach the wide one there: it overlaps nothing and stays
  const out = await gate(
    SUBJECT,
    map([
      ctx("ctx_a", "A", 40, 40),
      ctx("ctx_b", "B", 40, 40),
      ctx("ctx_c", "C", 40, 40, { size: { width: 100, height: 50 } }),
      ctx("ctx_wide", "Wide", 0, 120, { size: { width: 600, height: 50 } }),
    ]),
    { kind: "layout", mode: "tidy" },
  );
  assert.deepEqual(
    parsed(out.text).contexts.map((c) => [c.id, c.position.x, c.position.y]),
    [
      ["ctx_a", 650, 40],
      ["ctx_b", 900, 40],
      ["ctx_c", 40, 40],
      ["ctx_wide", 0, 120],
    ],
  );
  assert.deepEqual(out.report.format, [
    "moved ctx_a right, off its overlap with ctx_wide",
    "moved ctx_b right, off its overlap with ctx_wide",
  ]);
});

/**
 * tidy's no-room for the context `stuck` of pileOf that still overlaps the context `hit` after 50 moves: move it,
 * or redraw the map, which takes a pile apart in one call
 */
const stuckAfter50 = (stuck: number, hit: number): string =>
  `tidy: ${pileId(stuck)} still overlaps ${pileId(hit)} after 50 moves right; move ${pileId(stuck)} with edit_model ` +
  "(below or above a neighbour), then tidy again, or lay the whole map out anew with layout_model in mode redraw";

test("tidy moves a context at most 50 times: one that still overlaps is no-room", async () => {
  // every context 1 below the one before: each overlaps every one before it, one after another
  const column = (n: number): string => pileOf(n, (i) => ({ x: 40, y: 40 + i }));
  for (const lint of ["block", "warn"] as const) {
    const e = await tidyRefusal(column(60), lint);
    assert.equal(e.code, "context-map-edit/no-room", `lint ${lint}`);
    assert.equal(e.status, 422, `lint ${lint}`);
    assert.equal(e.message, stuckAfter50(51, 50), `lint ${lint}`);
  }
  // one context fewer: the last moves 50 times, right of the 50 before it
  const fifty = parsed((await gate(SUBJECT, column(51), { kind: "layout", mode: "tidy" })).text);
  assert.deepEqual(fifty.contexts.at(-1)!.position, { x: 40 + 250 * 50, y: 90 });
  // the refusal's other way: redraw takes the column apart in one call, so tidy then finds nothing to move
  const redrawn = await gate(SUBJECT, column(60), { kind: "layout", mode: "redraw" });
  assert.equal((await gate(SUBJECT, redrawn.text, { kind: "layout", mode: "tidy" })).unchanged, true);
});

/** a pile near the size cap: as many contexts as fit in 95 % of it */
function pileNearCap(
  at: (i: number) => { x: number; y: number },
  size: { width: number; height: number } = DEFAULT_SIZE,
): string {
  const SAMPLE = 1_000;
  const empty = Buffer.byteLength(pileOf(0, at, size), "utf8");
  const perContext = (Buffer.byteLength(pileOf(SAMPLE, at, size), "utf8") - empty) / SAMPLE;
  return pileOf(Math.floor((KIT_MAX_DOC_BYTES * 0.95 - empty) / perContext), at, size);
}

/** tidy's no-room for the context `last` of pileOf, which would go past the map's bound right of the one before */
const pastTheBound = (last: number): string =>
  `tidy: no room right of ${pileId(last - 1)} for ${pileId(last)} inside the map's bounds; ` +
  `move ${pileId(last)} with edit_model (below or above a neighbour), then tidy again`;

/**
 * K13 (docs/local-designiq-phase-2.md, section 7 and G9) on the worst files tidy
 * meets: a hand-written or imported map near the cap with every context at one
 * spot, or every context 1 right of the one before. Tidy pushes a pile apart into
 * one row, which reaches the map's bound after 4,000 contexts of the default size
 * (19,608 of a size of 1 by 1, which pass each other in steps of 51), so it is
 * no-room there. The slant's context 200 is the first that starts clear of the
 * first one: it comes to boxes whose walks led one context on, so it moves once
 * every second context and is no-room after 50 moves (3.5's bound). One gated
 * attempt each, timed on what it costs (parse, the canonical check, the pass),
 * under the bound of the other K13 attempts.
 */
test("K13: tidy on a pile near the cap, one gated attempt each", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  for (const [what, at, size, message] of [
    ["every context at one spot", () => ({ x: 40, y: 40 }), DEFAULT_SIZE, pastTheBound(4_000)],
    [
      "a tight slant, every context 1 right of the one before",
      (i: number) => ({ x: 40 + i, y: 40 }),
      DEFAULT_SIZE,
      stuckAfter50(200, 101),
    ],
    ["every context at one spot, each 1 by 1", () => ({ x: 40, y: 40 }), { width: 1, height: 1 }, pastTheBound(19_608)],
  ] as const) {
    await t.test(what, async (t) => {
      const text = pileNearCap(at, size);
      const bytes = Buffer.byteLength(text, "utf8");
      assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
      const timing = await kitTimed(bound, () => tidyRefusal(text, "warn"));
      t.diagnostic(`K13 ${process.platform}: tidy on a pile of ${bytes} bytes, ${what}: ${kitTook(timing)}`);
      assert.equal(timing.out.code, "context-map-edit/no-room");
      assert.equal(timing.out.message, message);
      assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
    });
  }
});

/** the contexts of a tight column: each 1 below the one before */
const COLUMN = 51;
/** how far apart columns stand: a column's row, once tidied, is 50 * 250 + 200 wide */
const COLUMN_SPREAD = 13_000;

/**
 * K13 on the costly path where tidy answers: a map near the cap in columns of
 * 51 contexts, each 1 below the one before. Every context but the first of a
 * column moves once past each one above it, the last 50 times (the most tidy
 * gives), and ends in a row right of its column's first. The columns stand side
 * by side, 150 in a row and rows of them below, or one below another at the same
 * x, so no context comes to a box another one passed: every move is a step of
 * its own, and the walk keeps none of them. One gated attempt each, timed as the
 * piles above.
 *
 * Here the gate's work on 30,800 moved contexts costs more than the walk. On the
 * machine this was built on, where the large map's attempts below take 0.5 to
 * 1.2 s, each attempt took 1.1 to 1.2 s alone, as long as before tidy had its
 * bound, and 1.4 to 2.1 s with the package's other test files running beside it
 * (1.3 to 1.6 s before). So the bound leaves a loaded run room, 4 s as the Value
 * Chain's K13 (windows-latest gets the kit's factor on it), and the figures print
 * against G9's 2 s on the runner.
 */
test("K13: tidy near the cap where every context of a tight column moves, one gated attempt each", async (t) => {
  const bound = kitBoundOn(4_000);
  const g9 = kitBoundOn(SUBJECT.large.boundMs!);
  for (const [what, corner] of [
    [
      "columns side by side",
      (c: number) => ({ x: -990_000 + (c % 150) * COLUMN_SPREAD, y: -990_000 + Math.floor(c / 150) * 300 }),
    ],
    ["columns one below another", (c: number) => ({ x: 40, y: -990_000 + c * 200 })],
  ] as const) {
    await t.test(what, async (t) => {
      const at = (i: number): { x: number; y: number } => {
        const { x, y } = corner(Math.floor(i / COLUMN));
        return { x, y: y + (i % COLUMN) };
      };
      const text = pileNearCap(at);
      const bytes = Buffer.byteLength(text, "utf8");
      assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
      const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
      const out = timing.out;
      t.diagnostic(
        `K13 ${process.platform}: tidy on ${bytes} bytes of tight ${what}: ${kitTook(timing)} (G9 here: under ${g9} ms)`,
      );
      const doc = parsed(out.text);
      const expected = (i: number): { x: number; y: number } => {
        const start = at(i);
        return { x: start.x + 250 * (i % COLUMN), y: start.y };
      };
      assert.ok(
        doc.contexts.every(
          (c, i) => c.id === pileId(i) && c.position.x === expected(i).x && c.position.y === expected(i).y,
        ),
        "every context in a row right of its column's first",
      );
      const moved = doc.contexts.flatMap((_, i) =>
        i % COLUMN === 0 ? [] : [`moved ${pileId(i)} right, off its overlap with ${pileId(i - (i % COLUMN))}`],
      );
      assert.deepEqual([...(out.report.format ?? [])].sort(), moved.sort(), "each named once, off its column's first");
      assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
    });
  }
});

/** a large box: wider and taller than the 16 by 16 cells of 512 the kit's RectIndex files a rect under in its finest grid */
const LARGE_BOX = { width: 9_000, height: 9_000 } as const;
/** how far apart large boxes stand, and how many stand in a row across the map's bounds */
const LARGE_BOX_SPREAD = 10_000;
const LARGE_BOX_ROW = 198;

/**
 * K13 on boxes far larger than the cells of the kit's RectIndex
 * (docs/local-designiq-phase-2.md, section 5, "Tidy near the cap"): a map near
 * the cap of contexts of 9,000 by 9,000, 10,000 apart in rows of 198 across the
 * map's bounds, none overlapping. Tidy asks the index once a context and moves
 * none, so the gated attempt answers the map unchanged; it is timed as the piles
 * above, under G9's 2 s. Before the index had a grid for large boxes, each such
 * context was checked on every query and each query checked every context kept:
 * 12.7 to 18.2 s gated on a loaded 12-core VM (5.5 s for the pass and 8.7 s gated
 * on the machine section 5 was measured on).
 */
test("K13: tidy near the cap on contexts far larger than the index's cells, none overlapping", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const text = pileNearCap(
    (i) => ({
      x: -990_000 + (i % LARGE_BOX_ROW) * LARGE_BOX_SPREAD,
      y: -990_000 + Math.floor(i / LARGE_BOX_ROW) * LARGE_BOX_SPREAD,
    }),
    LARGE_BOX,
  );
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  const contexts = parsed(text).contexts.length;
  t.diagnostic(
    `K13 ${process.platform}: tidy on ${bytes} bytes of ${contexts} contexts of 9,000 by 9,000: ${kitTook(timing)} ` +
      `(G9 here: under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no context overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

/**
 * Tidy on contexts that lie under the same cells of the kit's RectIndex without
 * overlapping: 5,000 contexts of 990,000 by 1, stacked 2 apart, each under 121
 * cells of 8,192 that the others lie under too. A query for the next one costs a
 * scan of the contexts kept at most: when it walked those cells it met each of
 * them 121 times, and the gated attempt took 6.5 to 7.9 s on a loaded 12-core VM
 * (0.34 s with the index before it had coarser grids, which scanned every such
 * context). Near the cap the shape still checks each context against every one
 * kept, as that index did: 4.0 to 4.6 s gated, past G9 (docs/local-designiq-phase-2.md,
 * section 5, "Tidy near the cap").
 */
test("tidy on thin contexts stacked closer than the index's cells: a query costs a scan at most", async (t) => {
  const bound = kitBoundOn(SUBJECT.large.boundMs!);
  const COUNT = 5_000;
  const text = pileOf(COUNT, (i) => ({ x: -990_000, y: -990_000 + i * 2 }), { width: 990_000, height: 1 });
  const bytes = Buffer.byteLength(text, "utf8");
  const timing = await kitTimed(bound, () => gate(SUBJECT, text, { kind: "layout", mode: "tidy" }, "warn"));
  t.diagnostic(
    `${process.platform}: tidy on ${bytes} bytes of ${COUNT} contexts of 990,000 by 1, 2 apart: ${kitTook(timing)} ` +
      `(under ${bound} ms)`,
  );
  assert.equal(timing.out.unchanged, true, "no context overlaps another: tidy moves none");
  assert.ok(timing.ms < bound, `${kitTook(timing)}, the bound is ${bound} ms`);
});

test("the engine reads back the text it writes: one the canvas would refuse is an engine bug, never a save", () => {
  const doc = parsed(SMALL);
  doc.contexts[0]!.position = { x: 2 * MAX_COORDINATE, y: 0 };
  assert.throws(
    () => writeChanged(doc),
    (e: unknown) => isEngineRefusal(e) && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(writeChanged(parsed(SMALL)), SMALL, "a map the canvas reads is written as the serializer writes it");
});

test("K13 timings: one gated attempt on the large map, by what it runs", async (t) => {
  const text = largeMap();
  const tasks: [string, GateTask][] = [
    ["a title (no rules, no placement)", { kind: "apply", ops: [{ op: "title", name: "Large" }] }],
    ["an add and a connect (rules and placement)", { kind: "apply", ops: LARGE_OPS }],
    [
      "a rule refusal (the batch again with the op to send instead)",
      {
        kind: "apply",
        ops: [
          { op: "connect", pattern: "partnership", between: ["ctx_00000000", "ctx_00000001"] },
          { op: "connect", pattern: "upstream-downstream", upstream: "ctx_00000000", downstream: "ctx_00000001" },
        ],
      },
    ],
    ["tidy", { kind: "layout", mode: "tidy" }],
    ["redraw", { kind: "layout", mode: "redraw" }],
  ];
  for (const [what, task] of tasks) {
    const bound = kitBoundOn(SUBJECT.large.boundMs!);
    const timing = await kitTimed(bound, async () => {
      try {
        await gate(SUBJECT, text, task, "warn");
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/context-map/", import.meta.url);
/** the files of engine-out the two tests below write: the examples' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.cm\.json$/;
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.cm\.json$/;

/** `expected` is in engine-out, current, and no other file `files` matches (DESIGNIQ_ENGINE_OUT=write writes them) */
function heldCurrent(files: RegExp, expected: ReadonlyMap<string, string>, what: string): void {
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (files.test(name)) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => files.test(name))
      .sort(),
    [...expected.keys()].sort(),
    `one file per ${what}, no other`,
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
}

test("R: the engine's output for every catalog example is in engine-out, current", async () => {
  const expected = new Map<string, string>();
  for (const [i, ex] of contextMapEngine.catalog.examples.entries()) {
    const target =
      ex.on === "template"
        ? (await import("@designiq/notations/templates")).templateFor("context-map", "kit", "Kit")!
        : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await apply(target, ex.ops);
    expected.set(`example-${i}.cm.json`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/**
 * The layouts whose output apps/web's browser test imports into the renderer:
 * each mode on maps it changes. Tidy on overlapping contexts, on a pile and on
 * a map made by hand with a coordinate past the format's two decimals; redraw
 * on maps the modeler drew and on overlapping contexts. No map here has a
 * context smaller than the renderer draws one (120 by 72 at least), which its
 * import would enlarge. A Context Map has no repair: its relationships store
 * no geometry.
 */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "pile", mode: "tidy", text: pileOf(5, () => ({ x: 40, y: 40 })) },
  { name: "order-fulfilment-loose", mode: "tidy", text: read(`${WEB}order-fulfilment.loose.cm`) },
  { name: "order-fulfilment", mode: "redraw", text: read(`${WEB}order-fulfilment.cm`) },
  { name: "conference-planner", mode: "redraw", text: read(`${WEB}conference-planner.cm`) },
  { name: "overlapping", mode: "redraw", text: OVERLAPPING },
];

test("the engine's output of every layout mode is in engine-out, current", async () => {
  assert.deepEqual(
    [...new Set(LAYOUTS.map((l) => l.mode))].sort(),
    [...contextMapEngine.layoutModes].sort(),
    "every layout mode of the engine",
  );
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await gate(SUBJECT, l.text, { kind: "layout", mode: l.mode });
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the map`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, redraws or rounds something`);
    expected.set(`${l.mode}-${l.name}.cm.json`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the two tests above do not write and hold current");
});
