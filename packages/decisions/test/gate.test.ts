/**
 * The decision gate (gate.ts): what the validator's --decisions reports for a
 * .dmn and its tests (review M35). One finding per problem, in the
 * validator's shape, a stable rule id each.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkDecision } from "../gate.ts";
import { RABATT } from "./fixtures.ts";

const GREEN = `cases:
  - name: Stammkunde ab 500 EUR
    given: { kundentyp: stamm, bestellwert: 500 }
    expect: { value: 10, rules: [Rule_stamm_gross] }
  - name: Stammkunde darunter
    given: { kundentyp: stamm, bestellwert: 100 }
    expect: { value: 5 }
  - name: Neukunde
    given: { kundentyp: neu }
    expect: { value: 0 }
`;

const rows = (result: ReturnType<typeof checkDecision>) =>
  result.findings.map((f) => [f.severity, f.ruleId, f.file, f.message]);

test("a sound decision with passing cases has nothing to report", () => {
  const result = checkDecision("processes/rabatt.dmn", RABATT, GREEN);
  assert.deepEqual(rows(result), []);
  assert.deepEqual([result.cases, result.failedCases], [3, 0]);
});

test("a failing case is an ERROR on the tests, a pending one a WARN", () => {
  const tests = GREEN.replace("expect: { value: 5 }", "expect: { value: 7 }").replace(
    / {2}- name: Neukunde\n.*\n.*\n/,
    "  - name: Neukunde\n    given: { kundentyp: neu }\n",
  );
  const result = checkDecision("processes/rabatt.dmn", RABATT, tests);
  assert.deepEqual(rows(result), [
    [
      "ERROR",
      "decision/test-failed",
      "processes/rabatt.tests.yaml",
      "Stammkunde darunter: decision 'rabatt': expected 7, got 5",
    ],
    ["WARN", "decision/test-pending", "processes/rabatt.tests.yaml", "Neukunde has no expectation: it produced 0"],
  ]);
  assert.deepEqual([result.cases, result.failedCases], [3, 1]);
});

test("a rule no case decides is a WARN on the model", () => {
  const tests = GREEN.replace(/ {2}- name: Neukunde\n.*\n.*\n/, "");
  assert.deepEqual(rows(checkDecision("processes/rabatt.dmn", RABATT, tests)), [
    ["WARN", "decision/uncovered-rule", "processes/rabatt.dmn", "no case decides rabatt/Rule_neu"],
  ]);
});

test("invalid FEEL is an ERROR on the model, named by decision, rule and column", () => {
  const broken = RABATT.replace("<text>&gt;= 500</text>", "<text>&gt;= </text>");
  const [first] = checkDecision("processes/rabatt.dmn", broken, GREEN).findings;
  assert.equal(first?.severity, "ERROR");
  assert.equal(first?.ruleId, "decision/feel-syntax");
  assert.equal(first?.file, "processes/rabatt.dmn");
  assert.match(first?.message ?? "", /^\(rabatt\/Rule_stamm_gross\/Bestellwert\) rule 'Rule_stamm_gross'/);
});

test("a rule or a column whose id or label is long is named by its place: the finding writes it once, cut", () => {
  // the analysis leaves an id of more than 40 characters out of a finding's fields (issue #576, 6); the line named
  // the decision and the column without the rule, which it had written whole before
  const rule = "R".repeat(5_000);
  const label = "B".repeat(5_000);
  const broken = RABATT.replace("<text>&gt;= 500</text>", "<text>&gt;= </text>")
    .replace('id="Rule_stamm_gross"', `id="${rule}"`)
    .replace('label="Bestellwert"', `label="${label}"`);
  const { findings } = checkDecision("processes/rabatt.dmn", broken, undefined);
  const first = findings.find((f) => f.ruleId === "decision/feel-syntax");
  assert.match(first?.message ?? "", /^\(rabatt\/rule 1\/input 2\) rule 'R{40}\.\.\.', column 'B{40}\.\.\.': /);
  assert.ok((first?.message.length ?? 0) < 300, `a message of ${first?.message.length} characters`);
  // a label of 5,000 characters is longer than the engine binds as a name (feel-size.ts): it says so, cut as well
  const bound = findings.find((f) => f.ruleId === "decision/feel-too-long");
  assert.equal(
    bound?.message,
    `(rabatt/input 2) input column '${"B".repeat(40)}...': its label has 5,000 characters, over the bound of 2,000 ` +
      "for a name the engine binds, so the engine does not evaluate the decision",
  );
});

test("no tests, unreadable tests and an unreadable model are each said once", () => {
  assert.deepEqual(rows(checkDecision("processes/rabatt.dmn", RABATT, undefined)), [
    ["WARN", "decision/no-tests", "processes/rabatt.dmn", "no test cases (processes/rabatt.tests.yaml does not exist)"],
  ]);
  const [invalid] = checkDecision("processes/rabatt.dmn", RABATT, "cases: 3").findings;
  assert.deepEqual(
    [invalid?.severity, invalid?.ruleId, invalid?.file],
    ["ERROR", "decision/tests-invalid", "processes/rabatt.tests.yaml"],
  );
  const unreadable = checkDecision(
    "processes/rabatt.dmn",
    `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${RABATT}`,
    GREEN,
  );
  assert.deepEqual(
    unreadable.findings.map((f) => [f.severity, f.ruleId]),
    [["ERROR", "decision/unreadable"]],
  );
});
