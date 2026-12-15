/**
 * edit_model on a DMN decision and its stored test cases (docs/local-designiq-phase-2.md,
 * 3.3 step 3, 4.5 and PR 10): the change loop asks designIQ local's behaviour diff
 * (ModelEditIo.behaviour, application/decisions.ts) what the change does to the
 * decision's `<stem>.tests.yaml`, by running every stored case on the decision before
 * and after it. A case the change turns red refuses the edit and its dry run alike
 * (dmn-edit/tests-would-fail) unless the batch carries an `accept` op for exactly
 * those cases (decision E10 (a)): by name, or by number for a name two cases share.
 * An accepted case stays red, and validate reports it (decision/test-failed) until a
 * person updates it in the decision modeler; Claude never writes an expected value
 * (CLAUDE.md hard rule 5).
 *
 * The lines name cases by number and name, cut as the outline cuts a name, and their
 * failures cut at the outline's item slot; never the test file's YAML.
 *
 * The save gate runs the platform validator without the decision gate, so a decision's
 * answer says on the gate's line what validate adds (the decision analysis and the
 * test cases): a warning of the analysis the change added is then no contradiction of
 * "0 warnings" there, and it is counted once, under the change's warnings. A warning
 * the engine words itself (a disconnect whose requirement the cells still read) is
 * the engine's alone: validate does not report it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { KIT_MAX_DOC_BYTES, kitBoundOn, kitTimed, kitTook } from "../../../packages/model-engines/test/engine-kit.ts";
import { decisionBehaviour } from "../src/application/decisions.ts";
import type { EditEngines } from "../src/application/edit-model.ts";
import { editModel, layoutModel } from "../src/application/edit-model.ts";
import { validateModels } from "../src/application/validate.ts";
import { ANSWER_LIMIT } from "../src/domain/answer.ts";
import { BEHAVIOUR_BUDGET, behaviourLines, type CaseRun, caseWeight } from "../src/domain/decision-behaviour.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { changeText } from "../src/mcp/edit-tools.ts";
import { refusalResult } from "../src/mcp/results.ts";
import { canary, contextFor, makeRepo } from "./fixtures.ts";

const REPO = new URL("../../../", import.meta.url);
const fixture = (path: string): string => readFileSync(new URL(path, REPO), "utf8");
const DMN = "processes/credit-limit-check.dmn";
const TESTS = "processes/credit-limit-check.tests.yaml";
const CREDIT = fixture(`process-documentation/${DMN}`);
const CREDIT_TESTS = fixture(`process-documentation/${TESTS}`);
const RAISED = "Key account above the ceiling goes to a human";
/** the example of 4.5: a key account's ceiling moves to 60,000 (F42) */
const RAISE = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];

const ENGINES_HERE: EditEngines = {
  bpmn: { run: () => Promise.reject(new Error("no BPMN here")) } as unknown as EditEngines["bpmn"],
  runner: new InlineRunner(ENGINES),
  registry: ENGINES,
};

/** a repository with the example decision and, unless `tests` is null, a test file beside it */
function repo(tests: string | null = CREDIT_TESTS, dmn = CREDIT) {
  const root = makeRepo({ [DMN]: dmn, ...(tests === null ? {} : { [TESTS]: tests }) });
  return { root, ctx: contextFor(root), disk: () => readFileSync(join(root, DMN), "utf8") };
}

const edit = (ctx: ReturnType<typeof contextFor>, ops: unknown[], extra: { dryRun?: boolean } = {}) =>
  editModel(ctx, ENGINES_HERE, { path: DMN, ops, ...extra });

/** the Refusal a call throws */
async function refused(run: Promise<unknown>): Promise<Refusal> {
  try {
    await run;
  } catch (e) {
    assert.ok(e instanceof Refusal, `a refusal, not ${String(e)}`);
    return e;
  }
  assert.fail("refused");
}

test("the example of 4.5: refused without accept, the dry run alike; saved with it, and validate then reports the red case", async () => {
  const { ctx, disk } = repo();
  const e = await refused(edit(ctx, RAISE));
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  const line =
    `case 5 "${RAISED}" turns red: decision 'credit-limit-check': expected "manual-review", got "approve"; ` +
    "decision 'credit-limit-check': expected rule(s) Rule_manual_review, got Rule_key_account";
  assert.equal(
    e.message,
    [
      `the change would turn 1 stored test case red that the batch does not accept: case 5 "${RAISED}"; nothing ` +
        "was written. The decision's tests:",
      "- 7 stored test cases, run on the decision before and after the change: 1 turns red",
      `- ${line}`,
      "Show the user these lines. Only if they say yes, send the same operations again with " +
        `{"op":"accept","failing":["${RAISED}"]}: the case stays red until a person updates it in the decision ` +
        "modeler. Never change a case's expected value yourself.",
    ].join("\n"),
  );
  assert.equal(disk(), CREDIT, "nothing written");
  const dry = await refused(edit(ctx, RAISE, { dryRun: true }));
  assert.equal(dry.code, e.code, "the dry run: the same refusal");
  assert.equal(dry.message, e.message, "in the same words");

  const accepted = [...RAISE, { op: "accept", failing: [RAISED] }];
  const tried = await edit(ctx, accepted, { dryRun: true });
  assert.ok(tried.ok && tried.dryRun && tried.wouldSave, "with accept, the dry run would save");
  const saved = await edit(ctx, accepted);
  assert.ok(saved.ok && saved.written, "with accept: saved");
  assert.deepEqual(saved.tests, [
    "7 stored test cases, run on the decision before and after the change: 1 turns red",
    line,
    `case 5 "${RAISED}" stays red, as accepted: the decision gate reports it as decision/test-failed until a ` +
      "person updates the case in the decision modeler",
  ]);
  assert.deepEqual(tried.ok && tried.tests, saved.tests, "the dry run said the same");
  assert.match(disk(), /&lt;= 60000/, "on disk");

  const checked = await validateModels(ctx, { path: DMN });
  const red = checked.diagnostics.filter((d) => d.ruleId === "decision/test-failed");
  assert.equal(red.length, 1, "validate reports the accepted case red");
  assert.deepEqual(checked.decisionCases, { run: 7, failed: 1 });
});

test("a change that turns no case red saves without accept and says every verdict stays; a decision without tests gets no tests lines", async () => {
  const { ctx } = repo();
  const out = await edit(ctx, [{ op: "set", id: "Rule_key_account", set: { annotation: "Key accounts first" } }]);
  assert.ok(out.ok && out.written);
  assert.deepEqual(out.tests, [
    "7 stored test cases, run on the decision before and after the change: every verdict stays",
  ]);

  const bare = repo(null);
  const plain = await edit(bare.ctx, RAISE);
  assert.ok(plain.ok && plain.written, "no test file: nothing to turn red");
  assert.equal(plain.tests, undefined, "and no tests lines");
  const accept = await refused(edit(bare.ctx, [{ op: "accept", failing: [1] }]));
  assert.equal(accept.code, "dmn-edit/not-found");
  assert.match(accept.message, /the decision has no stored test cases/);
});

/** the user's check N6.1: an input "Land" added and connected in one call, which no column reads yet */
const LAND = [
  { op: "add", kind: "inputData", name: "Land", as: "$land" },
  { op: "connect", source: "$land", target: "credit-limit-check" },
];
const UNUSED =
  "decision credit-limit-check requires InputData_land, whose variable no column reads (requirement-unused)";
/** what validate checks of a decision that the save gate does not */
const LEFT_OUT = "the decision analysis and the test cases";
const GATE_LINE = (errors: string, warnings: string): RegExp =>
  new RegExp(`^save gate \\(without ${LEFT_OUT}, which validate adds\\): ${errors}, ${warnings}$`, "m");

test("a warning of the decision analysis the change adds: the save gate's line names what it leaves out, and the answer counts the warning once, as validate does", async () => {
  const { ctx } = repo();
  const dry = await edit(ctx, LAND, { dryRun: true });
  const saved = await edit(ctx, LAND);
  const checked = await validateModels(ctx, { path: DMN });
  assert.deepEqual(
    checked.diagnostics.map((d) => [d.severity, d.ruleId, d.elements]),
    [["WARN", "decision/requirement-unused", ["credit-limit-check", "InputData_land"]]],
    "validate: the one warning of the decision analysis",
  );
  for (const [what, out] of [
    ["the dry run", dry],
    ["the edit", saved],
  ] as const) {
    assert.ok(out.ok && out.save !== undefined, `${what}: answered with the save gate's findings`);
    assert.deepEqual(out.warnings, [UNUSED], `${what}: the analysis' warning the change added`);
    assert.match(changeText("edit_model", out), GATE_LINE("0 errors", "0 warnings"), `${what}: the line says so`);
    // the warnings the answer names, the change's and the save gate's, are the ones validate counts for the file
    assert.equal(out.warnings.length + out.save.warnings.length, checked.warnings, `${what}: validate's warnings`);
    assert.equal(out.save.errors?.length ?? 0, checked.errors, `${what}: validate's errors`);
    assert.deepEqual(out.save, { warnings: [], validateAdds: LEFT_OUT }, `${what}: the gate's, and what it leaves out`);
  }

  // a layout of the decision is saved through the same gate: its line names the same
  const laid = await layoutModel(ctx, ENGINES_HERE, { path: DMN, mode: "redraw" });
  assert.ok(laid.ok && laid.written && laid.save !== undefined, "layout_model: saved");
  assert.equal(laid.save.validateAdds, LEFT_OUT, "layout_model: what the gate leaves out");
  assert.match(changeText("layout_model", laid), GATE_LINE("0 errors", "0 warnings"), "layout_model: the line");
});

test("a new input column reports the variable no stored case gives", async () => {
  const { ctx } = repo();
  const out = await edit(ctx, [
    { op: "add", kind: "input", decision: "credit-limit-check", label: "Channel", expression: "orderChannel" },
  ]);
  assert.ok(out.ok && out.written, "every verdict stays: saved");
  assert.ok(
    out.tests?.includes("no stored case gives orderChannel, which the decision reads after the change"),
    "the variable no case gives",
  );
});

test("an input data no requirement connects to a decision is read by none: no line says the decision reads it, until it is connected", async () => {
  const { ctx } = repo();
  const added = { op: "add", kind: "inputData", name: "Region", variable: "region", as: "$region" };
  const reads = "no stored case gives region, which the decision reads after the change";
  for (const dryRun of [true, false]) {
    const { ctx: fresh } = repo();
    const out = await edit(fresh, [added], { dryRun });
    assert.ok(out.ok, `added, dry run ${dryRun}`);
    assert.ok(!out.tests?.some((l) => l.includes("region")), `dry run ${dryRun}: no line names region`);
    assert.ok(out.tests?.[0]?.endsWith("every verdict stays"), `dry run ${dryRun}: the summary`);
  }
  // connected to the decision in the same call: it reads it now
  const both = await edit(ctx, [added, { op: "connect", source: "$region", target: "credit-limit-check" }]);
  assert.ok(both.ok && both.tests?.includes(reads), "connected in the same call: the line");
  // added first, connected in a later call: the decision reads it from that call on
  const { ctx: later } = repo();
  assert.ok((await edit(later, [added])).ok, "added alone");
  const connected = await edit(later, [{ op: "connect", source: "InputData_region", target: "credit-limit-check" }]);
  assert.ok(connected.ok && connected.tests?.includes(reads), "connected later: the line");
});

test("after an add-only dry run, an op that names the id it answered is refused saying a dry run saved none", async () => {
  const { ctx, disk } = repo();
  const before = disk();
  const dry = await edit(ctx, [{ op: "add", kind: "inputData", name: "Region", variable: "region" }], { dryRun: true });
  assert.ok(dry.ok && dry.created.some((l) => l.includes("InputData_region")), "the dry run answers the id");
  const e = await refused(edit(ctx, [{ op: "connect", source: "InputData_region", target: "credit-limit-check" }]));
  assert.equal(e.code, "dmn-edit/not-found");
  assert.match(
    e.message,
    /^op 0 \(connect\): no decision, input data, knowledge source, column or rule InputData_region; ids a dry run answered were never saved; candidates: /,
  );
  // a typo of an id the file has: its candidates, no word of a dry run
  const typo = await refused(
    edit(ctx, [{ op: "connect", source: "InputData_order_valu", target: "credit-limit-check" }]),
  );
  assert.ok(!typo.message.includes("dry run"), "a typo");
  assert.equal(disk(), before, "nothing written");
});

test("going from one output to two reports the changed result shape, and turns every case with an expected value red", async () => {
  const { ctx } = repo();
  const ops = [
    { op: "add", kind: "output", decision: "credit-limit-check", name: "limit", typeRef: "number", fill: "0" },
  ];
  const e = await refused(edit(ctx, ops));
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  const shape =
    "decision credit-limit-check gives an object of 2 outputs after the change, one value before it: a stored " +
    "expected value of it compares against the new shape";
  assert.ok(e.message.includes(`- ${shape}`), "the refusal names the new shape");
  assert.match(e.message, /would turn 7 stored test cases red/);
  const out = await edit(ctx, [...ops, { op: "accept", failing: [1, 2, 3, 4, 5, 6, 7] }]);
  assert.ok(out.ok && out.written, "accepted, every case");
  assert.ok(out.tests?.includes(shape), "the tests lines name it too");
  assert.equal(out.tests?.filter((l) => l.includes("stays red, as accepted")).length, 7);
});

test("a variable rename reports the stored cases whose given no longer binds, and the variable none gives", async () => {
  const { ctx } = repo();
  const e = await refused(edit(ctx, [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }]));
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.ok(e.message.includes("- case 1, 2, 3, 4, 5, 6 and 7 give orderValue, which the decision no longer reads"));
  assert.ok(e.message.includes("- no stored case gives amount, which the decision reads after the change"));
});

test("a name two cases share: accept takes the case's number, never the name", async () => {
  const shared = CREDIT_TESTS.replace(
    "  - name: The same small order with one overdue invoice needs a human",
    `  - name: ${RAISED}`,
  );
  const { ctx } = repo(shared);
  const e = await refused(edit(ctx, RAISE));
  assert.match(e.message, /send the same operations again with \{"op":"accept","failing":\[5\]\}/);
  const byName = await refused(edit(ctx, [...RAISE, { op: "accept", failing: [RAISED] }]));
  assert.equal(byName.code, "dmn-edit/ambiguous");
  assert.match(byName.message, /2 stored test cases are named ".+" \(case 5 and 7\); name each by its number/);
  const byNumber = await edit(ctx, [...RAISE, { op: "accept", failing: [5] }]);
  assert.ok(byNumber.ok && byNumber.written, "by its number: saved");
});

test("accept names exactly the cases the change turns red", async () => {
  const { ctx, disk } = repo();
  const extra = await refused(edit(ctx, [...RAISE, { op: "accept", failing: [RAISED, 3] }]));
  assert.equal(extra.code, "dmn-edit/not-failing");
  assert.match(extra.message, /^op 1 \(accept\): case 3 ".+" does not turn red with this change/);
  const none = await refused(edit(ctx, [{ op: "accept", failing: [5] }]));
  assert.equal(none.code, "dmn-edit/not-failing", "accept alone turns nothing red");
  assert.equal(disk(), CREDIT, "nothing written");
});

test("a case without an expected value that gives another result is counted; a test file that does not read is named, never quoted", async () => {
  const pending = CREDIT_TESTS.replace(
    /( {2}- name: Key account above the ceiling goes to a human\n {4}given: [^\n]+\n) {4}expect:\n {6}value: manual-review\n {6}rules: \[Rule_manual_review\]\n/,
    "$1",
  );
  assert.notEqual(pending, CREDIT_TESTS, "fixture: case 5 has no expected value");
  const { ctx } = repo(pending);
  const out = await edit(ctx, RAISE);
  assert.ok(out.ok && out.written, "nothing turns red: saved");
  assert.ok(
    out.tests?.includes("1 stored case without an expected value gives another result after the change"),
    "the pending case's new result is counted",
  );

  const secret = canary();
  const broken = repo(`decision: credit-limit-check\ncases:\n  - name: [${secret}\n`);
  const read = await edit(broken.ctx, RAISE);
  assert.ok(read.ok && read.written, "an unreadable test file holds no case that could turn red");
  assert.deepEqual(read.tests, [
    "the decision's test file does not read (validate names its line), so no stored case ran",
  ]);
  assert.ok(!JSON.stringify(read).includes(secret), "its text stays out");
  // an accept then names a case of a file that does not read: it says so, not that the decision has no cases
  const accept = await refused(edit(broken.ctx, [{ op: "accept", failing: [1] }]));
  assert.equal(accept.code, "dmn-edit/not-found");
  assert.equal(
    accept.message,
    "op 0 (accept): the decision's test file does not read, so no stored test case can be accepted (validate " +
      "names its line)",
  );
  assert.ok(!accept.message.includes(secret), "its text stays out");
});

test("a CRLF test file and a CRLF decision: the cases run the same, the decision keeps CRLF", async () => {
  const { root, ctx } = repo(CREDIT_TESTS.replaceAll("\n", "\r\n"), CREDIT.replaceAll("\n", "\r\n"));
  const e = await refused(edit(ctx, RAISE));
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  const out = await edit(ctx, [...RAISE, { op: "accept", failing: [RAISED] }]);
  assert.ok(out.ok && out.written);
  const text = readFileSync(join(root, DMN), "utf8");
  assert.ok(text.includes("\r\n") && !/[^\r]\n/.test(text), "CRLF kept");
});

test("the host's lines for many cases: what does not fit is counted, without pointing at a tool that shows the stored decision", () => {
  const pass: CaseRun = { status: "pass", failures: [], unknownInputs: [], missingInputs: [], result: "a" };
  const fail: CaseRun = { ...pass, status: "fail", failures: ["decision 'd': expected 1, got 2"], result: "b" };
  const pending = (result: string): CaseRun => ({ ...pass, status: "pending", result });
  // 25 cases turn red, 25 turn green, 2 without an expected value give another result
  const cases = Array.from({ length: 52 }, (_, i) => ({ name: `Case ${i + 1}`, expects: ["d"] }));
  const before = [...Array<CaseRun>(25).fill(pass), ...Array<CaseRun>(25).fill(fail), pending("a"), pending("a")];
  const after = [...Array<CaseRun>(25).fill(fail), ...Array<CaseRun>(25).fill(pass), pending("b"), pending("b")];
  const shapes = new Map([["d", "one value"]]);
  const reads = new Set<string>();
  const { lines, newlyFailing } = behaviourLines({
    cases,
    before,
    after,
    shapes: { before: shapes, after: shapes },
    reads: { before: reads, after: reads },
  });
  assert.deepEqual(
    newlyFailing,
    Array.from({ length: 25 }, (_, i) => i + 1),
  );
  assert.ok(lines.includes("5 more cases turn red"), "the red cases past the lines, counted");
  assert.ok(lines.includes("5 more cases turn green"), "the green ones too");
  assert.ok(lines.includes("2 stored cases without an expected value give another result after the change"));
  // before a save (a refusal, a dry run) run_decision_tests runs the decision as stored, where none of this shows
  assert.ok(!lines.some((l) => l.includes("run_decision_tests")), "no line points at run_decision_tests");
});

/** a test file of `count` cases like case 5 (a key account above the ceiling), each named `Case <n> ` filled to `length` */
function manyCases(count: number, length: number): string {
  const cases = Array.from(
    { length: count },
    (_, i) =>
      `  - name: ${`Case ${i + 1} `.padEnd(length, "x")}\n` +
      "    given: { customerSegment: key-account, orderValue: 50001, overdueInvoices: 0 }\n" +
      "    expect:\n      value: manual-review\n      rules: [Rule_manual_review]\n",
  );
  return `decision: credit-limit-check\ncases:\n${cases.join("")}`;
}

test("a refusal for many red cases with long names stays within its bytes, names every case by number and keeps the lines that say why", async () => {
  const utf8 = (text: string): number => new TextEncoder().encode(text).length;
  const { ctx, disk } = repo(manyCases(50, 119));
  for (const dryRun of [false, true]) {
    const e = await refused(edit(ctx, RAISE, { dryRun }));
    assert.equal(e.code, "dmn-edit/tests-would-fail");
    assert.ok(utf8(e.message) <= 3_200, `the message has ${utf8(e.message)} bytes`);
    const answer = refusalResult(e.code, e.message, e.facts);
    const size = utf8(JSON.stringify(answer.structuredContent));
    assert.ok(size <= ANSWER_LIMIT, `the structured answer has ${size} bytes`);
    assert.match(
      e.message,
      /^the change would turn 50 stored test cases red that the batch does not accept: case 1 to 50; /,
    );
    assert.match(
      e.message,
      /\{"op":"accept","failing":\[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50\]\}/,
    );
    assert.match(e.message, /^- and \d+ more lines$/m, "the lines that do not fit, counted");
  }
  assert.equal(disk(), CREDIT, "nothing written");

  // a second output: every case turns red, and the line that says why comes before the cases' own
  const output = [
    { op: "add", kind: "output", decision: "credit-limit-check", name: "limit", typeRef: "number", fill: "0" },
  ];
  const shape = await refused(edit(ctx, output));
  assert.ok(utf8(shape.message) <= 3_200, `the message has ${utf8(shape.message)} bytes`);
  assert.match(
    shape.message.split("\n")[2] ?? "",
    /^- decision credit-limit-check gives an object of 2 outputs after the change, one value before it/,
    "the shape line right after the summary",
  );
});

// ── accept in both directions (E10: exactly the cases the change turns red) ─

/** Rule_key_account answers manual-review: case 3 and 4 (key accounts approved by it) turn red */
const DEMOTE = [{ op: "set", id: "Rule_key_account", set: { then: { Output_credit_decision: '"manual-review"' } } }];
const CASE_3 = "Two overdue invoices are still tolerated (boundary below the limit)";
const CASE_4 = "Key account exactly at the 50,000 EUR ceiling is approved";

test("two cases turn red and accept names one: refused naming exactly the other, the dry run alike, nothing written", async () => {
  const { ctx, disk } = repo();
  const ops = [...DEMOTE, { op: "accept", failing: [3] }];
  for (const dryRun of [false, true]) {
    const e = await refused(edit(ctx, ops, { dryRun }));
    assert.equal(e.code, "dmn-edit/tests-would-fail", `dry run ${dryRun}`);
    assert.equal(
      e.message.split("\n")[0],
      `the change would turn 1 stored test case red that the batch does not accept: case 4 "${CASE_4}"; nothing ` +
        "was written. The decision's tests:",
      `dry run ${dryRun}: the other case, only`,
    );
    assert.ok(
      e.message.includes(
        `send the same operations again with their accept ops replaced by ` +
          `{"op":"accept","failing":["${CASE_3}","${CASE_4}"]}: the cases stay red`,
      ),
      `dry run ${dryRun}: the op for both`,
    );
    assert.ok(e.message.includes(`- case 3 "${CASE_3}" turns red: `), "the host's line for the accepted one too");
  }
  assert.equal(disk(), CREDIT, "nothing written");
  const both = await edit(ctx, [...DEMOTE, { op: "accept", failing: [CASE_3, 4] }]);
  assert.ok(both.ok && both.written, "accepting both saves");
  assert.equal(both.tests?.filter((l) => l.includes("stays red, as accepted")).length, 2);
});

test("a case without an expected value that gives a variable the decision no longer reads turns red: refused, saved with accept, then red in validate", async () => {
  const pending =
    "decision: credit-limit-check\ncases:\n  - name: Pending\n" +
    "    given: { customerSegment: standard, orderValue: 1000, overdueInvoices: 0 }\n";
  const { ctx, disk } = repo(pending);
  const before = await validateModels(ctx, { path: DMN });
  assert.deepEqual(
    before.diagnostics.filter((d) => d.ruleId === "decision/test-failed"),
    [],
    "pending, not failed, before the change",
  );
  const rename = [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }];
  const e = await refused(edit(ctx, rename));
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.match(
    e.message,
    /^the change would turn 1 stored test case red that the batch does not accept: case 1 "Pending"; /,
  );
  assert.ok(e.message.includes("- case 1 gives orderValue, which the decision no longer reads"));
  assert.equal(disk(), CREDIT, "nothing written");
  const saved = await edit(ctx, [...rename, { op: "accept", failing: ["Pending"] }]);
  assert.ok(saved.ok && saved.written, "accepted: saved");
  const after = await validateModels(ctx, { path: DMN });
  assert.equal(
    after.diagnostics.filter((d) => d.ruleId === "decision/test-failed").length,
    1,
    "validate reports it red",
  );
});

test("a case the change turns green is named, and needs no accept", async () => {
  // case 5 expects the key account's rule above the ceiling: red today, green once the ceiling moves
  const red = CREDIT_TESTS.replace(
    "    given: { customerSegment: key-account, orderValue: 50001, overdueInvoices: 0 }\n" +
      "    expect:\n      value: manual-review\n      rules: [Rule_manual_review]\n",
    "    given: { customerSegment: key-account, orderValue: 50001, overdueInvoices: 0 }\n" +
      "    expect:\n      value: approve\n      rules: [Rule_key_account]\n",
  );
  assert.notEqual(red, CREDIT_TESTS, "fixture: case 5 expects the raised ceiling");
  const { ctx } = repo(red);
  const out = await edit(ctx, RAISE);
  assert.ok(out.ok && out.written, "nothing turns red: saved");
  assert.deepEqual(out.tests, [
    "7 stored test cases, run on the decision before and after the change: 1 turns green",
    `case 5 "${RAISED}" turns green`,
  ]);
});

test("a result shape that moves under an expected value of expect.decisions is named", async () => {
  const viaDecisions =
    "decision: credit-limit-check\ncases:\n  - name: Via decisions\n" +
    "    given: { customerSegment: standard, orderValue: 1000, overdueInvoices: 0 }\n" +
    "    expect:\n      decisions:\n        credit-limit-check: { value: approve }\n";
  const { ctx } = repo(viaDecisions);
  const e = await refused(
    edit(ctx, [
      { op: "add", kind: "output", decision: "credit-limit-check", name: "limit", typeRef: "number", fill: "0" },
    ]),
  );
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.ok(
    e.message.includes(
      "- decision credit-limit-check gives an object of 2 outputs after the change, one value before it: a stored " +
        "expected value of it compares against the new shape",
    ),
    "the shape line, from expect.decisions alone",
  );
});

test("a text after the change that does not read as DMN fails every case on it: each that passed turns red", async () => {
  const { ctx } = repo();
  const diff = await decisionBehaviour(ctx, DMN, CREDIT, "<definitions");
  assert.deepEqual(diff?.newlyFailing, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(diff?.lines[0], "7 stored test cases, run on the decision before and after the change: 7 turn red");
});

// ── the budget (K13 for the behaviour step) ────────────────────────────────

/** a test file of `count` cases like case 4 (a key account at the ceiling, approved) */
const approvedCases = (count: number): string =>
  `decision: credit-limit-check\ncases:\n${Array.from(
    { length: count },
    (_, i) =>
      `  - name: Case ${i + 1}\n    given: { customerSegment: key-account, orderValue: 50000, overdueInvoices: 0 }\n` +
      "    expect:\n      value: approve\n",
  ).join("")}`;

test("the behaviour step's budget: stored cases whose runs exceed it refuse the edit and its dry run, never a save unchecked", async () => {
  const view = deriveDecision(extractModelGraph(DMN, CREDIT)!);
  const weight = caseWeight(view);
  assert.ok(weight > 0, "the example decision has FEEL to run");
  // the cases run on the text before and after the change: just over the budget, and at it
  const over = Math.floor(BEHAVIOUR_BUDGET / (2 * weight)) + 1;
  const { ctx, disk } = repo(approvedCases(over));
  for (const dryRun of [false, true]) {
    const e = await refused(edit(ctx, RAISE, { dryRun }));
    assert.equal(e.code, "dmn-edit/tests-too-large", `dry run ${dryRun}: refused`);
    assert.match(
      e.message,
      new RegExp(
        `^the change was not checked against the decision's stored test cases, so nothing was written: the ${over} ` +
          "stored test cases, run on the decision before and after the change, weigh at least [\\d,]+, more than " +
          "Miragon Design runs for one change \\(800,000; a case's run weighs 1,000 and the FEEL it reads, in " +
          "steps\\)\\. A person makes this change in the decision modeler, whose checks run the cases\\.$",
      ),
    );
  }
  const accepting = await refused(edit(ctx, [...RAISE, { op: "accept", failing: [1] }]));
  assert.equal(accepting.code, "dmn-edit/tests-too-large", "an accept does not get past it");
  assert.equal(disk(), CREDIT, "nothing written");

  const at = repo(approvedCases(over - 1));
  const out = await edit(at.ctx, RAISE);
  assert.ok(out.ok && out.written, "at the budget: the cases run, and the edit saves");
  assert.match(
    out.tests?.[0] ?? "",
    new RegExp(`^${over - 1} stored test cases, run on the decision before and after`),
  );
});

/** a FIRST table like the engine kit's K13 table: `n` rules of three input cells and one output cell */
function largeTable(n: number, first = "[0..10]"): string {
  const segments = ['"gold"', '"silver"', '"bronze"', '"gold","silver"'];
  const rules = Array.from({ length: n }, (_, i) => {
    const id = String(i).padStart(8, "0");
    return (
      `<rule id="Rule_${id}"><description>Rule ${i} of the large table.</description>` +
      `<inputEntry id="UnaryTests_${id}_segment"><text>${segments[i % segments.length]}</text></inputEntry>` +
      `<inputEntry id="UnaryTests_${id}_amount"><text>${i === 0 ? first : `[${i}..${i + 10}]`}</text></inputEntry>` +
      `<inputEntry id="UnaryTests_${id}_count"><text>${i % 3 === 0 ? "-" : `&lt; ${i % 7}`}</text></inputEntry>` +
      `<outputEntry id="LiteralExpression_${id}"><text>${i % 2 === 0 ? '"approve"' : '"reject"'}</text></outputEntry></rule>`
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
  <decision id="large" name="Large">
    <variable id="Variable_large" name="result" typeRef="string" />
    <decisionTable id="DecisionTable_large" hitPolicy="FIRST">
      <input id="Input_segment" label="Segment"><inputExpression id="InputExpression_segment" typeRef="string"><text>segment</text></inputExpression></input>
      <input id="Input_amount" label="Amount"><inputExpression id="InputExpression_amount" typeRef="number"><text>amount</text></inputExpression></input>
      <input id="Input_count" label="Count"><inputExpression id="InputExpression_count" typeRef="number"><text>count</text></inputExpression></input>
      <output id="Output_result" name="result" typeRef="string" />
      ${rules.join("\n")}
    </decisionTable>
  </decision>
</definitions>`;
}

/** a table of `n` rules whose one input cell lists `width` strings: the costliest FEEL per character measured */
function listTable(n: number, width: number): string {
  const rules = Array.from({ length: n }, (_, i) => {
    const list = Array.from({ length: width }, (_v, k) => `"v${i}_${k}"`).join(",");
    return `<rule id="Rule_${i}"><inputEntry id="U_${i}"><text>${list}</text></inputEntry><outputEntry id="L_${i}"><text>"x${i}"</text></outputEntry></rule>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_list" name="List" namespace="http://designiq.dev/dmn/list">
  <decision id="large" name="List"><variable id="Variable_list" name="result" typeRef="string" />
    <decisionTable id="DecisionTable_list" hitPolicy="FIRST">
      <input id="Input_s" label="S"><inputExpression id="InputExpression_s" typeRef="string"><text>segment</text></inputExpression></input>
      <output id="Output_r" name="result" typeRef="string" />
      ${rules.join("\n")}
    </decisionTable>
  </decision>
</definitions>`;
}

/** `cases` stored cases of the large tables: a gold segment, an amount deep in the table */
const deepCases = (cases: number, amount: number): string =>
  `decision: large\ncases:\n${Array.from(
    { length: cases },
    (_, i) => `  - name: Case ${i + 1}\n    given: { segment: gold, amount: ${amount + (i % 10)}, count: 0 }\n`,
  ).join("")}`;

test("K13 timings: the behaviour step near the size cap is refused by its budget, and a decision at its budget runs, within their bounds", async (t) => {
  const path = "processes/large.dmn";
  // held to the CPU time of this thread, which runs the step, the fastest of up to three runs, each on a repository of
  // its own (kitTimed): on the clock the step at the budget took 1.5 to 4.2 seconds in the Linux job, whose other test
  // files share its cores, and 0.6 to 2.4 in the macOS and Windows jobs, which run this package alone
  const timed = async (what: string, before: string, after: string, tests: string, boundMs: number) => {
    const repo = () => contextFor(makeRepo({ [path]: before, "processes/large.tests.yaml": tests }));
    const bound = kitBoundOn(boundMs);
    const timing = await kitTimed(bound, (ctx) => decisionBehaviour(ctx, path, before, after), {
      input: repo(),
      fresh: repo,
    });
    t.diagnostic(
      `K13 ${process.platform}: the behaviour step, ${what} (${Buffer.byteLength(before)} bytes): ` +
        `${kitTook(timing)}, the bound ${bound} ms`,
    );
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
    return timing.out;
  };

  // near the cap: the text after the change alone exceeds the budget, so the text before it is never read
  const per = Buffer.byteLength(largeTable(2_000)) - Buffer.byteLength(largeTable(1_000));
  const n = Math.floor(((KIT_MAX_DOC_BYTES * 0.95 - Buffer.byteLength(largeTable(0))) / per) * 1_000);
  const near = await timed(
    "7 cases on a table near the cap",
    largeTable(n),
    largeTable(n, "[0..5]"),
    deepCases(7, n - 20),
    4_000,
  );
  assert.equal(near?.unrun, "budget", "near the cap: over the budget");

  // at the budget: 7 cases on the largest table they may run on, before and after the change
  const tableWeight = (rules: number): number =>
    caseWeight(deriveDecision(extractModelGraph(path, largeTable(rules))!));
  let fits = Math.floor((BEHAVIOUR_BUDGET / 14 / (tableWeight(2_000) - tableWeight(1_000))) * 1_000);
  while (14 * tableWeight(fits) > BEHAVIOUR_BUDGET) fits--;
  const atBudget = await timed(
    `7 cases on ${fits} rules, at the budget`,
    largeTable(fits),
    largeTable(fits, "[0..5]"),
    deepCases(7, fits - 20),
    4_000,
  );
  assert.equal(atBudget?.unrun, undefined, "at the budget: the cases ran");
  // and on long lists, the FEEL that costs most per character: 3 cases on as many rules as the budget takes
  const listWeight = (rules: number): number =>
    caseWeight(deriveDecision(extractModelGraph(path, listTable(rules, 500))!));
  let listRules = Math.floor(BEHAVIOUR_BUDGET / 6 / (listWeight(2) - listWeight(1)));
  while (6 * listWeight(listRules) > BEHAVIOUR_BUDGET) listRules--;
  const lists = await timed(
    `3 cases on ${listRules} rules of 500 strings each, at the budget`,
    listTable(listRules, 500),
    listTable(listRules, 499),
    deepCases(3, 0),
    4_000,
  );
  assert.equal(lists?.unrun, undefined, "the lists: the cases ran");
});
