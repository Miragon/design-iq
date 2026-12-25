/**
 * The Context Map engine (src/context-map/, docs/local-designiq-phase-2.md 4.1)
 * run directly, as Miragon/modeler-suite will run it (ADR 0011, S1): the golden
 * report and refusal of 4.1, a refusal for every rule the schema model files as
 * an error, the usage refusals of a closed schema and of coordinates, references
 * by name, ids, placement (where a context goes among the lines of a map is
 * engine-context-map-place.test.ts's), the layout modes and the map's bounds, each
 * refusal an EngineRefusal by its code, category and details; and the browser
 * round trip's inputs: the engine's output for every catalog example
 * (example-N.cm.json), for batches the placement has the most to do with
 * (place-*) and of each layout mode on maps it changes (tidy-*, redraw-*) in
 * test/fixtures/engine-out/context-map/, which this file holds current
 * (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 * apps/web/test/browser/engine-output.browser.test.ts imports into the renderer.
 *
 * It imports nothing of designIQ (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What designIQ's host adds around the engine, the gate (the validator's findings,
 * the dropped-fields note, lint), the AppError `context-map-edit/<code>` a refusal
 * becomes, the change loop and the worker, is engine-kit-context-map.test.ts's.
 *
 * A failing assertion names the fixture, the op or the rule, never a canary.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  type BoundedContext,
  type CmDocument,
  ContextMap,
  MAX_COORDINATE,
  type Relationship,
} from "@miragon/context-maps-schema-model";
import {
  type EngineOutput,
  type EngineRefusal,
  isEngineRefusal,
  type ModelLayoutMode,
} from "@miragon/modeler-operations";
import { type EngineTask, type Ops } from "@miragon/modeler-operations/conformance";

import { contextMapEngine } from "../src/context-map/engine.ts";
import { writeChanged } from "../src/context-map/read.ts";
import { ruleOutcome } from "../src/context-map/rules.ts";
import {
  BROKEN,
  BROKEN_AT_X,
  BROKEN_CONFERENCE,
  CANONICAL_NOTE,
  CONFERENCE,
  CONTEXT_MAP,
  ctx,
  FIXTURES,
  HUB_OPS,
  IDENTITY_OPS,
  LONG_A,
  LONG_B,
  LONG_IDS,
  LONG_REL,
  map,
  OVERLAPPING,
  parsed,
  pileId,
  pileOf,
  SMALL,
  stuckAfter50,
  TAIL,
  TEMPLATE,
  TWINS,
  UNREADABLE,
  WALLED,
} from "./engine-context-map-fixtures.ts";
import { input } from "./engine-context-map-inputs.ts";

/** the EngineRefusal a batch is refused with */
const refusal = (text: string, ops: Ops): Promise<EngineRefusal> => CONTEXT_MAP.refusal(text, ops);

const apply = (text: string, ops: Ops): Promise<EngineOutput> => CONTEXT_MAP.apply(text, ops);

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
    // right of it as it is lies on the line from Session Evaluation to Schedule Management
    format: ["placed ctx_payments right of ctx_submission, further along where it was free"],
  });
  assert.deepEqual(out.ids, { created: ["ctx_payments", "rel_submission_payments"], changed: [], removed: [] });
});

test("4.1: a second relationship on a pair is the rule one-relationship-per-pair, with the set that would pass", async () => {
  const e = await refusal(CONFERENCE, [
    { op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" },
  ]);
  assert.equal(e.code, "rule", "the code");
  assert.equal(e.category, "model", "a model refusal");
  assert.equal(
    e.message,
    "op 0 (connect): one-relationship-per-pair: ctx_cfp and ctx_submission already have rel_cfp_submission; " +
      'send instead {"op":"set","id":"rel_cfp_submission","set":{"pattern":"upstream-downstream"}}',
    "the message",
  );
  assert.deepEqual(
    e.details,
    {
      op: 0,
      rule: "one-relationship-per-pair",
      ids: ["rel_cfp_submission"],
      send: { op: "set", id: "rel_cfp_submission", set: { pattern: "upstream-downstream" } },
    },
    "the details",
  );
  const hint = await apply(CONFERENCE, [
    { op: "set", id: "rel_cfp_submission", set: { pattern: "upstream-downstream" } },
  ]);
  assert.deepEqual(hint.report.changed, [
    "upstream-downstream relationship rel_cfp_submission: pattern shared-kernel -> upstream-downstream",
  ]);
});

test("every rule the schema model files as an error refuses; its warnings are reported", async () => {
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
    const e = await refusal(CONFERENCE, ops);
    assert.equal(e.code, "rule", `${rule}: the code`);
    assert.equal(e.category, "model", `${rule}: a model refusal`);
    assert.equal(e.details.rule, rule, `${rule}: the rule`);
    assert.match(e.message, new RegExp(`^op 0 \\((connect|set)\\): ${rule}: `), `${rule}: the message's start`);
  }
  const core = await apply(input("conference-planner.cm"), [{ op: "retype", id: "ctx_notification", kind: "core" }]);
  assert.deepEqual(core.report.warnings, [
    "protect-the-core: rel_schedule_notification: core domain ctx_notification conforms (CF) to ctx_schedule; " +
      "protect the core with an ACL instead",
  ]);
  const teams = await apply(input("conference-planner.cm"), [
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
    assert.equal(e.code, "rule", `${what}: a rule refusal`);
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
      ruleOutcome(ContextMap.of(base).validate(), after, { verb: () => "set", op: () => 0 });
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
    const lines = ruleOutcome(ContextMap.of(base).validate(), after, { verb: () => "set", op: () => 0 });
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
  assert.equal(source.code, "usage");
  assert.equal(source.category, "usage");
  assert.match(source.message, /^op 0 \(connect\): no key source, target; connect takes /);
  for (const key of ["position", "x", "waypoints", "size"]) {
    const placed = await refusal(CONFERENCE, [{ op: "add", kind: "core", name: "Placed", [key]: 1 }]);
    assert.equal(placed.code, "usage", `${key}: usage`);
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
    assert.equal(e.code, "parse");
    assert.equal(
      e.message,
      "the file does not read as a Context Map (validate names the problem); nothing was changed",
    );
    assert.ok(!e.message.includes(c.slice(0, 8)), "no part of the file");
  }
  const repeated = CONFERENCE.replace('"id": "ctx_cfp"', '"id": "ctx_auth"');
  assert.equal((await refusal(repeated, [{ op: "title", name: "x" }])).code, "parse");
});

test("references: a $alias, an exact unique name with a note, the closest ids for none, the ids for several", async () => {
  const named = await apply(CONFERENCE, [{ op: "set", id: "Notification Handling", set: { name: "Notifications" } }]);
  assert.deepEqual(named.report.changed, ['context ctx_notification: name "Notifications"']);
  assert.deepEqual(named.report.notes, [CANONICAL_NOTE, '"Notification Handling" resolved to ctx_notification']);
  const none = await refusal(CONFERENCE, [{ op: "set", id: "ctx_shedule", set: { name: "x" } }]);
  assert.equal(none.code, "not-found");
  assert.match(none.message, /^op 0 \(set\): no context or relationship ctx_shedule; candidates: ctx_schedule/);
  const twins = await refusal(TWINS, [{ op: "set", id: "Orders", set: { team: "Checkout" } }]);
  assert.equal(twins.code, "ambiguous");
  assert.equal(twins.message, 'op 0 (set): "Orders" names 2 elements; candidates: ctx_orders, ctx_orders_eu');
  const alias = await refusal(CONFERENCE, [{ op: "move", ids: ["$later"], below: "ctx_cfp" }]);
  assert.equal(alias.code, "not-found");
});

test("an id the outline cuts shows only as the outline shows it: in every line, refusal, alias and derived id", async () => {
  const shown: string[] = [];
  const answer = async (text: string, task: EngineTask): Promise<EngineOutput | undefined> => {
    try {
      const out = await CONTEXT_MAP.run(text, task);
      shown.push(JSON.stringify(out.report));
      return out;
    } catch (e) {
      assert.ok(isEngineRefusal(e), "refused with an EngineRefusal");
      shown.push(`${e.message}\n${JSON.stringify(e.details)}`);
      return undefined;
    }
  };
  const ops = (...list: Ops): EngineTask => ({ kind: "apply", ops: list });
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
  assert.equal(reserved.code, "usage");
  const taken = await refusal(SMALL, [{ op: "add", kind: "core", name: "X", id: "ctx_billing" }]);
  assert.equal(taken.code, "exists");
  // an id no later op could name: one a reference reads as an alias, one that is blank in a line
  for (const [id, words] of [
    ["$ctx", /^op 0 \(add\): the id \$ctx starts with "\$"/],
    [" \u0000", /^op 0 \(add\): the id is blank/],
  ] as const) {
    const e = await refusal(SMALL, [{ op: "add", kind: "core", name: "X", id }]);
    assert.equal(e.code, "usage", `${String(words)}: usage`);
    assert.match(e.message, words);
  }
});

test("set, retype, reverse, remove and title: what each changes, a pattern sanitizing its roles like the modeler", async () => {
  const planner = input("conference-planner.cm");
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
  assert.equal(room.code, "no-room");
  assert.match(room.message, /^op 0 \(add\): no room right of ctx_a; /);
  const twice = await refusal(SMALL, [
    { op: "add", kind: "core", name: "X", rightOf: "ctx_orders", below: "ctx_billing" },
  ]);
  assert.equal(twice.message, "op 0 (add): one placement hint at most (rightOf, leftOf, below, above or near)");
});

test("a move that leaves a context where it is changes nothing and says only that", async () => {
  // ctx_b stands the gap right of ctx_a on its centre line: where rightOf, and near (right first), put it
  const beside = map([ctx("ctx_a", "A", 40, 40), ctx("ctx_b", "B", 400, 40)]);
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
    assert.equal(e.code, "no-room", `${JSON.stringify(ops[0])}: the code`);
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
  assert.deepEqual(places(row.text), { ctx_a: "40,40", ctx_b: "40,310", ctx_c: "40,580" });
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
    ["placed ctx_near near ctx_a, left of it, further along where it was free"],
    "no side is free as it is, and further below it would stand behind ctx_below: left, past ctx_left",
  );
  const boxed = map([
    ctx("ctx_a", "A", 0, 0),
    wall,
    { ...ctx("ctx_floor", "Floor", -2000, 160), size: { width: 4000, height: 2000 } },
    { ...ctx("ctx_left", "Left", -700, -200), size: { width: 460, height: 4000 } },
    { ...ctx("ctx_ceiling", "Ceiling", -2000, -2200), size: { width: 4000, height: 2150 } },
  ]);
  const e = await refusal(boxed, [{ op: "add", kind: "core", name: "Near", near: "ctx_a" }]);
  assert.equal(e.code, "no-room");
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
  const planner = input("conference-planner.cm");
  const core = (await apply(planner, [{ op: "retype", id: "ctx_notification", kind: "core" }])).text;
  const teams = (await apply(core, [{ op: "set", id: "ctx_cfp", set: { team: "Call for Papers Team" } }])).text;
  assert.equal(
    ContextMap.of(parsed(teams)).validate().warnings.length >= 2,
    true,
    "protect-the-core and team coupling before",
  );
  const out = await apply(teams, [
    { op: "set", id: "ctx_notification", set: { name: "Notifications" } },
    { op: "set", id: "ctx_cfp", set: { team: "Papers Team" } },
  ]);
  assert.deepEqual(out.report.warnings, [], "no warning line: the findings were there before");
});

test("connect ifAbsent: a pair that has a relationship keeps it, and the alias names it", async () => {
  const out = await apply(input("conference-planner.cm"), [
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
  const tidy = await CONTEXT_MAP.layout(OVERLAPPING, "tidy");
  assert.ok((tidy.report.format ?? []).length > 0, "tidy: what moved");
  for (const line of tidy.report.format ?? [])
    assert.match(line, /^moved ctx_[bc] right, off its overlap with ctx_[ab]$/);
  const redraw = await CONTEXT_MAP.layout(input("order-fulfilment.cm"), "redraw");
  const layers = new Map(parsed(redraw.text).contexts.map((c) => [c.id, c.position.x]));
  assert.ok(layers.get("ctx_catalog")! < layers.get("ctx_ordering")!, "an upstream left of its downstream");
  assert.ok(layers.get("ctx_ordering")! < layers.get("ctx_payment")!, "customer-supplier: the supplier left");
  assert.deepEqual(contextMapEngine.layoutModes, ["tidy", "redraw"], "no repair: relationships store no geometry");
});

test("the map's bounds: no placement, tidy or redraw puts a context past them", async () => {
  const within = (c: BoundedContext): boolean =>
    c.position.x >= -MAX_COORDINATE &&
    c.position.y >= -MAX_COORDINATE &&
    c.position.x + c.size.width <= MAX_COORDINATE &&
    c.position.y + c.size.height <= MAX_COORDINATE;
  const edge = map([ctx("ctx_edge", "Edge", 999_700, 0), ctx("ctx_a", "A", 0, 0)]);
  for (const ops of [
    [{ op: "add", kind: "core", name: "Next", rightOf: "ctx_edge" }],
    [{ op: "move", ids: ["ctx_a"], rightOf: "ctx_edge" }],
  ]) {
    const e = await refusal(edge, ops);
    assert.equal(e.code, "no-room", `${ops[0]!.op}: no room right of the edge`);
    assert.match(e.message, /: no room right of ctx_edge; send instead /, `${ops[0]!.op}: another side`);
  }
  const left = await apply(edge, [{ op: "add", kind: "core", name: "Next", leftOf: "ctx_edge" }]);
  assert.ok(parsed(left.text).contexts.every(within), "the side the refusal offers has room inside the bounds");

  const stacked = map(
    Array.from({ length: 30 }, (_, i) => ctx(`ctx_${String(i).padStart(2, "0")}`, `C${i}`, 995_000, 0)),
  );
  const pushed = await CONTEXT_MAP.refusal(stacked, { kind: "layout", mode: "tidy" });
  assert.equal(pushed.code, "no-room", "tidy: no room to push past the bound");

  const column = map(
    Array.from({ length: 6000 }, (_, i) =>
      ctx(`ctx_${String(i).padStart(5, "0")}`, `C${i}`, (i % 100) * 250, Math.floor(i / 100) * 150),
    ),
  );
  const redrawn = await CONTEXT_MAP.layout(column, "redraw");
  assert.equal(redrawn.report.warnings, undefined, "redraw words no finding of its own");
  const doc = parsed(redrawn.text);
  assert.ok(doc.contexts.every(within), "redraw wraps a layer taller than the bounds into a further column");
});

test("tidy takes a pile apart in one pass: every context at one spot, or 1 right of the one before", async () => {
  for (const [name, at] of [
    ["one spot", () => ({ x: 40, y: 40 })],
    ["a tight slant", (i: number) => ({ x: 40 + i, y: 40 })],
  ] as const) {
    // 120 contexts: the last passes 119, more moves than tidy gives one context, in one step past the pile before it
    const out = await CONTEXT_MAP.layout(pileOf(120, at), "tidy");
    const doc = parsed(out.text);
    for (const [i, c] of doc.contexts.entries()) {
      assert.deepEqual([c.id, c.position.x, c.position.y], [pileId(i), 40 + 250 * i, 40], `${name}: one row, in order`);
    }
    assert.deepEqual(
      out.report.format,
      Array.from({ length: 119 }, (_, i) => `moved ${pileId(i + 1)} right, off its overlap with ${pileId(0)}`),
      `${name}: the context each one overlapped where it was`,
    );
    const again = await CONTEXT_MAP.layout(out.text, "tidy");
    assert.equal(again.unchanged, true, `${name}: done in one pass`);
  }
});

test("tidy: a context takes on only the walk of one of its size, so a smaller one at its corner keeps its own", async () => {
  // ctx_a goes right past the wide context, ctx_b takes its walk on from their corner and goes past ctx_a;
  // ctx_c starts at that corner too, but is too small to reach the wide one there: it overlaps nothing and stays
  const out = await CONTEXT_MAP.layout(
    map([
      ctx("ctx_a", "A", 40, 40),
      ctx("ctx_b", "B", 40, 40),
      ctx("ctx_c", "C", 40, 40, { size: { width: 100, height: 50 } }),
      ctx("ctx_wide", "Wide", 0, 120, { size: { width: 600, height: 50 } }),
    ]),
    "tidy",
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

test("tidy moves a context at most 50 times: one that still overlaps is no-room", async () => {
  // every context 1 below the one before: each overlaps every one before it, one after another
  const column = (n: number): string => pileOf(n, (i) => ({ x: 40, y: 40 + i }));
  const e = await CONTEXT_MAP.refusal(column(60), { kind: "layout", mode: "tidy" });
  assert.equal(e.code, "no-room");
  assert.equal(e.category, "model");
  assert.equal(e.message, stuckAfter50(51, 50));
  // one context fewer: the last moves 50 times, right of the 50 before it
  const fifty = parsed((await CONTEXT_MAP.layout(column(51), "tidy")).text);
  assert.deepEqual(fifty.contexts.at(-1)!.position, { x: 40 + 250 * 50, y: 90 });
  // the refusal's other way: redraw takes the column apart in one call, so tidy then finds nothing to move
  const redrawn = await CONTEXT_MAP.layout(column(60), "redraw");
  assert.equal((await CONTEXT_MAP.layout(redrawn.text, "tidy")).unchanged, true);
});

/** a pile near the size cap: as many contexts as fit in 95 % of it */
test("the engine reads back the text it writes: one the canvas would refuse is an engine bug, never a save", () => {
  const small = parsed(SMALL);
  const [first, ...rest] = small.contexts;
  const doc = { ...small, contexts: [{ ...first!, position: { x: 2 * MAX_COORDINATE, y: 0 } }, ...rest] };
  assert.throws(
    () => writeChanged(doc),
    (e: unknown) => isEngineRefusal(e) && e.code === "unexpected-change" && e.category === "internal",
  );
  assert.equal(writeChanged(parsed(SMALL)), SMALL, "a map the canvas reads is written as the serializer writes it");
});

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/context-map/", import.meta.url);
/** the files of engine-out the tests below write: the examples', the placements' and the layouts' */
const EXAMPLE_FILE = /^example-\d+\.cm\.json$/;
const PLACE_FILE = /^place-.+\.cm\.json$/;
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
    const target = ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text;
    const out = await apply(target, ex.ops);
    expected.set(`example-${i}.cm.json`, out.text);
  }
  heldCurrent(EXAMPLE_FILE, expected, "example");
});

/**
 * The batches whose placements apps/web's browser test looks at in the renderer,
 * the new contexts' letters, chips and lines: a hub on an empty map, whose
 * downstreams go around it, an upstream of a context on the far side of a map,
 * which goes into the grid, and one hinted `near` a context with its right, left
 * and lower side taken.
 */
const PLACEMENTS: readonly { name: string; text: string; ops: Ops }[] = [
  { name: "hub", text: TEMPLATE, ops: HUB_OPS },
  { name: "grid", text: CONFERENCE, ops: IDENTITY_OPS },
  {
    name: "near",
    text: input("order-fulfilment.cm"),
    ops: [
      { op: "add", kind: "supporting", name: "Loyalty", near: "ctx_ordering", as: "$loyalty" },
      {
        op: "connect",
        pattern: "upstream-downstream",
        upstream: "ctx_ordering",
        downstream: "$loyalty",
        set: { upstreamRoles: ["OHS", "PL"], downstreamRoles: ["ACL"] },
      },
    ],
  },
];

test("the engine's output of every placement batch is in engine-out, current", async () => {
  const expected = new Map<string, string>();
  for (const p of PLACEMENTS) expected.set(`place-${p.name}.cm.json`, (await apply(p.text, p.ops)).text);
  heldCurrent(PLACE_FILE, expected, "placement");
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
  { name: "order-fulfilment-loose", mode: "tidy", text: input("order-fulfilment.loose.cm") },
  { name: "order-fulfilment", mode: "redraw", text: input("order-fulfilment.cm") },
  { name: "conference-planner", mode: "redraw", text: input("conference-planner.cm") },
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
    const out = await CONTEXT_MAP.layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the map`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, redraws or rounds something`);
    expected.set(`${l.mode}-${l.name}.cm.json`, out.text);
  }
  heldCurrent(LAYOUT_FILE, expected, "layout");
});

test("engine-out holds the examples', the placements' and the layouts' files, no other", () => {
  const other = readdirSync(fileURLToPath(ENGINE_OUT)).filter(
    (name) => !EXAMPLE_FILE.test(name) && !PLACE_FILE.test(name) && !LAYOUT_FILE.test(name),
  );
  assert.deepEqual(other, [], "no file the tests above do not write and hold current");
});
