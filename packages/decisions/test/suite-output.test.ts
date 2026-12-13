/**
 * What runDecisionTests (tests.ts) answers stays in proportion to the files it reads where it repeats what they hold
 * once: the coverage and the uncovered rules name a decision id longer than 200 characters cut and by its place for
 * each of its rules, a failure line cuts a long id (with its place), value or list of rules, a case names its first
 * six unknown inputs in a line each and counts the rest in one, and its missingInputs keep every variable a decision
 * reads but only the first six no decision reads, counted in missingInputsOmitted. Ids, values and lists under the
 * caps are answered as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { checkDecision } from "../gate.ts";
import { runDecisionTests, type SuiteOutcome, type TestSuite } from "../tests.ts";
import { RABATT, view } from "./fixtures.ts";

/** a COLLECT table `id` reading `reads` (one column each), a rule for each id of `ruleIds`, all `-`, giving "r" */
function collect(id: string, ruleIds: string[], reads = ["x"]): DecisionView {
  return {
    id,
    name: null,
    variable: "out",
    typeRef: "",
    kind: "decisionTable",
    hitPolicy: "COLLECT",
    inputs: reads.map((name, n) => ({
      id: `In_${n}`,
      label: name,
      expression: name,
      typeRef: "number",
      inputValues: [],
    })),
    outputs: [{ id: "Out", name: "out", typeRef: "string", outputValues: [] }],
    rules: ruleIds.map((rule) => ({ id: rule, when: reads.map(() => "-"), then: ['"r"'] })),
    requires: { inputData: [], decisions: [] },
  } as unknown as DecisionView;
}

const file = (decisions: DecisionView[], inputData: DerivedDecision["inputData"] = []): DerivedDecision => ({
  name: null,
  decisions,
  inputData,
  stats: { decisions: decisions.length, inputData: inputData.length, rules: 0 },
});

const json = (outcome: SuiteOutcome): number => JSON.stringify(outcome).length;

/** an id as a run writes one longer than 200 characters: its first 200 and "..." */
const cut = (id: string): string => `${Array.from(id).slice(0, 200).join("")}...`;

/** a FIRST table `id` reading `amount`, one rule for each of `rules` (its id and its test), giving its own number */
function first(id: string, rules: Array<[string, string]>): DecisionView {
  return {
    id,
    name: null,
    variable: id,
    typeRef: "",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: [{ id: `In_${id}`, label: "amount", expression: "amount", typeRef: "number", inputValues: [] }],
    outputs: [{ id: `Out_${id}`, name: "out", typeRef: "number", outputValues: [] }],
    rules: rules.map(([rule, when], n) => ({ id: rule, when: [when], then: [String(n + 1)] })),
    requires: { inputData: [], decisions: [] },
  } as unknown as DecisionView;
}

test("the coverage and the uncovered rules name a long decision id cut, once for each of its rules", () => {
  const id = `d${"x".repeat(19_999)}`;
  const rules = Array.from({ length: 300 }, (_, k) => `R${k}`);
  const outcome = runDecisionTests(file([collect(id, rules)]), { cases: [] });
  assert.deepEqual(new Set(outcome.coverage.map((c) => c.decision)), new Set([`${cut(id)} (decision 1)`]));
  assert.deepEqual(
    outcome.uncoveredRules,
    rules.map((rule) => `${cut(id)} (decision 1)/${rule}`),
  );
  // the Checks card reads a rule off its key after the last `/`
  assert.deepEqual(
    outcome.uncoveredRules.map((key) => key.slice(key.lastIndexOf("/") + 1)),
    rules,
  );
  assert.equal(outcome.decision, id, "the suite's decision stays whole: a reader names expectations by it");
  // the cut id of about 215 characters twice for each rule; whole, 12 million characters
  assert.ok(json(outcome) < 200_000, `${json(outcome)} characters`);
});

test("a failure line cuts a long decision id, a long value and a long list of rules", () => {
  const id = `d${"x".repeat(19_999)}`;
  const rules = Array.from({ length: 100 }, (_, k) => `R${k}`);
  const suite: TestSuite = {
    cases: Array.from({ length: 50 }, (_, i) => ({
      name: `c${i}`,
      given: { x: i },
      expect: { value: "b".repeat(1_000), rules: [] },
    })),
  };
  const outcome = runDecisionTests(file([collect(id, rules)]), suite);
  assert.deepEqual(outcome.cases[0]?.failures, [
    `decision '${cut(id)}' (decision 1): expected "${"b".repeat(199)}..., got ${`[${rules.map(() => '"r"').join(",")}]`.slice(0, 200)}...`,
    `decision '${cut(id)}' (decision 1): expected rule(s) (none), got ${[...rules].sort().slice(0, 20).join(", ")} and 80 more`,
  ]);
  assert.equal(outcome.cases[0]?.actual.rules.length, 100, "the result itself stays whole");
});

test("ids up to 200 characters are written whole, as the files hold them: two rules and two decisions of 47 to 51", () => {
  const over500 = "Rule_discount_for_returning_customers_over_500_eur";
  const over1000 = "Rule_discount_for_returning_customers_over_1000_eur";
  const retail = "Decision_check_customer_creditworthiness_retail";
  const business = "Decision_check_customer_creditworthiness_business";
  const model = file([
    first(retail, [
      [`${retail}_low`, "< 50"],
      [`${retail}_high`, ">= 50"],
    ]),
    first(business, [
      [over1000, ">= 500"],
      [over500, ">= 500"],
    ]),
  ]);
  const outcome = runDecisionTests(model, {
    decision: business,
    cases: [{ name: "600", given: { amount: 600 }, expect: { rules: [over500] } }],
  });
  assert.deepEqual(outcome.cases[0]?.failures, [
    `decision '${business}': expected rule(s) ${over500}, got ${over1000}`,
  ]);
  assert.deepEqual(outcome.uncoveredRules, [`${retail}/${retail}_low`, `${business}/${over500}`]);
  assert.deepEqual(
    outcome.coverage.map((c) => c.decision),
    [retail, retail, business, business],
  );
});

test("an id over 200 characters is cut and named by its place, so two that share their first 200 stay apart", () => {
  const long = (end: string): string => `R${"x".repeat(250)}${end}`;
  const decision = (end: string): string => `D${"y".repeat(250)}${end}`;
  const model = file([
    first(decision("a"), [
      [long("1"), ">= 500"],
      [long("2"), ">= 500"],
    ]),
    first(decision("b"), [[long("3"), "< 0"]]),
  ]);
  const outcome = runDecisionTests(model, {
    decision: decision("a"),
    cases: [
      {
        name: "600",
        given: { amount: 600 },
        expect: { rules: [long("2")], decisions: { [decision("b")]: { value: 1 } } },
      },
      { name: "nowhere", given: { amount: 1 }, expect: { decisions: { [decision("c")]: { value: 1 } } } },
    ],
  });
  assert.deepEqual(outcome.cases[0]?.failures, [
    `decision '${cut(decision("a"))}' (decision 1): expected rule(s) ${cut(long("2"))} (rule 2), got ` +
      `${cut(long("1"))} (rule 1)`,
    `decision '${cut(decision("b"))}' (decision 2): expected 1, got null`,
  ]);
  assert.deepEqual(outcome.cases[1]?.failures, [
    `decision '${cut(decision("c"))}' did not evaluate (is '${cut(decision("c"))}' a decision in this file?)`,
  ]);
  assert.deepEqual(outcome.uncoveredRules, [
    `${cut(decision("a"))} (decision 1)/${long("2")}`,
    `${cut(decision("b"))} (decision 2)/${long("3")}`,
  ]);
  assert.equal(outcome.decision, decision("a"));
});

test("a case names its first six unknown inputs in a line each, and counts the rest in one", () => {
  const keys = Array.from({ length: 30 }, (_, i) => `k${i}`);
  const given = { kundentyp: "neu", ...Object.fromEntries(keys.map((k) => [k, 1])) };
  const outcome = runDecisionTests(view(RABATT), { cases: [{ name: "many", given }] });
  const line = (key: string): string => `'${key}' is not an input of this decision (check the spelling and the case)`;
  assert.deepEqual(outcome.cases[0]?.failures, [
    ...keys.slice(0, 6).map(line),
    "24 more keys are not inputs of this decision (check the spelling and the case)",
  ]);
  assert.deepEqual(outcome.cases[0]?.unknownInputs, keys);
  // seven: one more key
  const seven = runDecisionTests(view(RABATT), {
    cases: [{ name: "seven", given: { kundentyp: "neu", ...Object.fromEntries(keys.slice(0, 7).map((k) => [k, 1])) } }],
  });
  assert.deepEqual(seven.cases[0]?.failures, [
    ...keys.slice(0, 6).map(line),
    "1 more key is not an input of this decision (check the spelling and the case)",
  ]);
  // six are named as before
  const six = runDecisionTests(view(RABATT), {
    cases: [{ name: "six", given: { kundentyp: "neu", ...Object.fromEntries(keys.slice(0, 6).map((k) => [k, 1])) } }],
  });
  assert.deepEqual(six.cases[0]?.failures, keys.slice(0, 6).map(line));
});

test("missingInputs keep every variable a decision reads, and the first six no decision reads", () => {
  // 2,000 input data nothing connects, and a table reading 50 free variables
  const reads = Array.from({ length: 50 }, (_, i) => `r${i}`);
  const loose: DerivedDecision["inputData"] = Array.from({ length: 2_000 }, (_, i) => ({
    id: `I${i}`,
    name: `loose${i}`,
    variable: `loose${i}`,
    typeRef: "number",
  }));
  const model = file([collect("t", ["R0"], reads)], loose);
  const suite: TestSuite = { cases: Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, given: { r0: i } })) };
  const outcome = runDecisionTests(model, suite);
  for (const c of outcome.cases) {
    assert.deepEqual(
      new Set(c.missingInputs),
      new Set([...loose.slice(0, 6).map((v) => v.variable), ...reads.slice(1)]),
      "every name a decision reads stays: designIQ local tells a variable no case gives by them",
    );
    assert.equal(c.missingInputsOmitted, 1_994);
  }
  assert.ok(json(outcome) < 100_000, `${json(outcome)} characters`);
  // six of them are listed as before, and no count
  const few = runDecisionTests(file([collect("t", ["R0"], reads)], loose.slice(0, 6)), {
    cases: [{ name: "c", given: {} }],
  });
  assert.equal(few.cases[0]?.missingInputs.length, 56);
  assert.equal("missingInputsOmitted" in few.cases[0]!, false);
});

test("missingInputs keep an input data a decision reads without a requirement, however many there are", () => {
  // eight input data a table reads by name, no requirement drawn: the engine hands each to every decision
  const reads = Array.from({ length: 8 }, (_, i) => `v${i}`);
  const inputData: DerivedDecision["inputData"] = reads.map((name) => ({
    id: `I_${name}`,
    name,
    variable: name,
    typeRef: "number",
  }));
  const model = file([collect("t", ["R0"], reads)], inputData);
  const outcome = runDecisionTests(model, {
    cases: [
      { name: "nothing given", given: {} },
      { name: "v7 given", given: { v7: 1 } },
    ],
  });
  assert.deepEqual(outcome.cases[0]?.missingInputs, reads);
  assert.deepEqual(outcome.cases[1]?.missingInputs, reads.slice(0, 7));
  assert.equal("missingInputsOmitted" in outcome.cases[0]!, false);
});

test("the gate names a case's lines as the suite answers them: six unknown inputs, the count of the rest", () => {
  const unknown = Array.from({ length: 30 }, (_, i) => `k${i}: 1`).join(", ");
  const tests = `cases:\n  - name: many\n    given: { kundentyp: neu, ${unknown} }\n`;
  const failed = checkDecision("processes/rabatt.dmn", RABATT, tests).findings.find(
    (f) => f.ruleId === "decision/test-failed",
  );
  const line = (key: string): string => `'${key}' is not an input of this decision (check the spelling and the case)`;
  assert.equal(failed?.message, `many: ${["k0", "k1", "k2", "k3", "k4", "k5"].map(line).join("; ")}; and 1 more`);
});
