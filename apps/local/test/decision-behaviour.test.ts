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
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";

import type { EditEngines } from "../src/application/edit-model.ts";
import { editModel } from "../src/application/edit-model.ts";
import { validateModels } from "../src/application/validate.ts";
import { ANSWER_LIMIT } from "../src/domain/answer.ts";
import { behaviourLines, type CaseRun } from "../src/domain/decision-behaviour.ts";
import { Refusal } from "../src/domain/refusal.ts";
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
  const { lines, newlyFailing } = behaviourLines({ cases, before, after, shapes: { before: shapes, after: shapes } });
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
