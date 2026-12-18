/**
 * A DMN element without an id: a decision, a rule, a column, an InputData, a knowledge source, a requirement without
 * an href. The view reads a missing id as an empty one, as it reads `id=""` (@designiq/notations makes none up), and
 * the analysis, a simulation, a test run and the gate answer for such a file as for any other, naming the element by
 * its place, `(decision 2)`, `(rule 3)`. A decision without an id crashed all of them but the simulation ("Cannot read
 * properties of undefined (reading 'slice')"), and a rule or a column without one was `Rule_2` or `Input_1`, an id
 * the file does not have, or another one's. `test/fixtures/` holds two such files, which the repository walk of
 * engine-drd.test.ts runs too.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { analyzeDecision } from "../analyze.ts";
import { DecisionTooLarge } from "../feel-size.ts";
import { checkDecision } from "../gate.ts";
import { OVERLAP_BUDGET } from "../overlap.ts";
import { type Scenario, simulateDecision } from "../simulate.ts";
import { parseTestSuite, runDecisionTests } from "../tests.ts";
import { view } from "./fixtures.ts";

const fixture = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

/** the reproducer: one literal decision without an id */
const ANONYMOUS = fixture("anonymous-decision.dmn");
/** a decision table without an id, its InputData, its columns and two of its rules too, beside a rule `Rule_1` */
const ANONYMOUS_TABLE = fixture("anonymous-table.dmn");

const dmn = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="t" namespace="http://designiq.example/dmn/t">
${body}
</definitions>`;

const gate = (xml: string, tests: string | undefined) =>
  checkDecision("models/t.dmn", xml, tests).findings.map((f) => [f.severity, f.ruleId, f.file, f.message]);

const run = (derived: DerivedDecision, tests: string) => runDecisionTests(derived, parseTestSuite(tests));

/** what the simulation of `scenario` answers, each decision as [id, name, variable, value, matched, reported] */
const simulated = (derived: DerivedDecision, scenario: Scenario) => {
  const result = simulateDecision(derived, scenario);
  return {
    order: result.order,
    decisions: result.decisions.map((d) => [d.id, d.name, d.variable, d.value, d.matchedRules, d.reportedRules]),
  };
};

test("the reproducer: a decision without an id is checked, simulated, tested and gated, named by its place", () => {
  const derived = view(ANONYMOUS);
  assert.deepEqual(
    derived.decisions.map((d) => [d.id, d.name, d.variable]),
    [["", "Anonymous", "Anonymous"]],
    "the view makes up no id",
  );

  const analysis = analyzeDecision(derived);
  assert.deepEqual([analysis.findings, analysis.rules, analysis.ok], [[], [{ decision: "", ruleIds: [] }], true]);

  assert.deepEqual(simulated(derived, {}), { order: [""], decisions: [["", "Anonymous", "Anonymous", 1, [], []]] });

  const outcome = run(
    derived,
    `cases:
  - name: one
    given: {}
    expect: { value: 1 }
  - name: two
    given: {}
    expect: { value: 2 }
`,
  );
  assert.equal(outcome.decision, "");
  assert.deepEqual(
    outcome.cases.map((c) => [c.name, c.status, c.actual, c.failures]),
    [
      ["one", "pass", { value: 1, rules: [], decisions: { "": { value: 1, rules: [] } } }, []],
      [
        "two",
        "fail",
        { value: 1, rules: [], decisions: { "": { value: 1, rules: [] } } },
        ["decision (decision 1): expected 2, got 1"],
      ],
    ],
  );

  assert.deepEqual(gate(ANONYMOUS, "cases:\n  - name: one\n    given: {}\n    expect: { value: 1 }\n"), []);
  assert.deepEqual(gate(ANONYMOUS, "cases:\n  - name: two\n    given: {}\n    expect: { value: 2 }\n"), [
    ["ERROR", "decision/test-failed", "models/t.tests.yaml", "two: decision (decision 1): expected 2, got 1"],
  ]);
  assert.deepEqual(gate(ANONYMOUS, undefined), [
    ["WARN", "decision/no-tests", "models/t.dmn", "no test cases (models/t.tests.yaml does not exist)"],
  ]);
});

test("a rule without an id is named by its place in its table, never by an id the file does not have", () => {
  const derived = view(ANONYMOUS_TABLE);
  // the columns were Input_1 and Output_1: no message names a column by its id, but its label, name or place
  assert.deepEqual(
    derived.decisions.map((d) => [
      d.id,
      d.requires,
      d.inputs.map((i) => i.id),
      d.outputs.map((o) => o.id),
      d.rules.map((r) => r.id),
    ]),
    [["", { inputData: [""], decisions: [] }, [""], [""], ["", "", "Rule_1"]]],
  );
  assert.deepEqual(
    derived.inputData.map((i) => [i.id, i.variable]),
    [["", "amount"]],
    'href="#" requires the InputData without an id',
  );

  const analysis = analyzeDecision(derived);
  assert.deepEqual(analysis.findings, [
    {
      severity: "WARN",
      code: "duplicate-rule",
      message: "rule (rule 2) tests exactly the same inputs as (rule 1)",
      decisionAt: 0,
      ruleAt: 1,
      earlierAt: 0,
    },
  ]);
  assert.deepEqual(analysis.rules, [{ decision: "", ruleIds: ["(rule 1)", "(rule 2)", "Rule_1"] }]);

  // `Rule_1` is the file's third rule: the first one, which the extractor called Rule_1, matches by its place
  assert.deepEqual(simulated(derived, { amount: 500 }), {
    order: [""],
    decisions: [["", "Size", "Size", "big", ["(rule 1)", "(rule 2)"], ["(rule 1)"]]],
  });
  assert.deepEqual(simulated(derived, { amount: 5 }).decisions[0]?.slice(3), ["small", ["Rule_1"], ["Rule_1"]]);

  const outcome = run(
    derived,
    `cases:
  - name: big
    given: { amount: 500 }
    expect: { value: big, rules: ["(rule 1)"] }
  - name: small
    given: { amount: 5 }
    expect: { value: small, rules: [Rule_1] }
  - name: as it was named
    given: { amount: 500 }
    expect: { rules: [Rule_2] }
`,
  );
  assert.deepEqual(
    outcome.cases.map((c) => [c.name, c.status, c.failures]),
    [
      ["big", "pass", []],
      ["small", "pass", []],
      ["as it was named", "fail", ["decision (decision 1): expected rule(s) Rule_2, got (rule 1)"]],
    ],
  );
  assert.deepEqual(
    outcome.coverage.map((c) => [c.decision, c.rule, c.matchedBy, c.decidedBy]),
    [
      ["(decision 1)", "(rule 1)", ["big", "as it was named"], ["big", "as it was named"]],
      ["(decision 1)", "(rule 2)", ["big", "as it was named"], []],
      ["(decision 1)", "Rule_1", ["small"], ["small"]],
    ],
  );
  assert.deepEqual(outcome.uncoveredRules, ["(decision 1)/(rule 2)"]);

  assert.deepEqual(
    gate(
      ANONYMOUS_TABLE,
      "cases:\n  - name: big\n    given: { amount: 500 }\n    expect: { value: big }\n" +
        "  - name: small\n    given: { amount: 5 }\n    expect: { value: small }\n",
    ),
    [
      [
        "WARN",
        "decision/duplicate-rule",
        "models/t.dmn",
        "(decision 1/rule 2) rule (rule 2) tests exactly the same inputs as (rule 1)",
      ],
      ["WARN", "decision/uncovered-rule", "models/t.dmn", "no case decides (decision 1)/(rule 2)"],
    ],
  );
});

test("an id written empty reads as a missing one", () => {
  const written = ANONYMOUS_TABLE.replace(
    /<(inputData|decision|decisionTable|input|output|rule)\b(?![^>]*\bid=)/g,
    '<$1 id=""',
  );
  assert.notEqual(written, ANONYMOUS_TABLE);
  const scenario = { amount: 500 };
  const tests = "cases:\n  - name: big\n    given: { amount: 500 }\n    expect: { value: big }\n";
  assert.deepEqual(view(written), view(ANONYMOUS_TABLE));
  assert.deepEqual(analyzeDecision(view(written)), analyzeDecision(view(ANONYMOUS_TABLE)));
  assert.deepEqual(simulateDecision(view(written), scenario), simulateDecision(view(ANONYMOUS_TABLE), scenario));
  assert.deepEqual(run(view(written), tests), run(view(ANONYMOUS_TABLE), tests));
  assert.deepEqual(gate(written, tests), gate(ANONYMOUS_TABLE, tests));
});

test("a decision without a name or an id binds its result to no name", () => {
  const xml = dmn(`  <decision>
    <literalExpression><text>"x"</text></literalExpression>
  </decision>`);
  const derived = view(xml);
  assert.deepEqual(
    derived.decisions.map((d) => [d.id, d.name, d.variable]),
    [["", null, ""]],
    'the variable was "undefined"',
  );
  assert.deepEqual(analyzeDecision(derived).findings, []);
  assert.deepEqual(simulated(derived, {}), { order: [""], decisions: [["", null, "", "x", [], []]] });
  assert.deepEqual(gate(xml, 'cases:\n  - name: one\n    given: {}\n    expect: { value: "y" }\n'), [
    ["ERROR", "decision/test-failed", "models/t.tests.yaml", 'one: decision (decision 1): expected "y", got "x"'],
  ]);
});

test("decisions without an id read as decisions that share the empty id, each finding naming its own place", () => {
  const chain = (second: string, third: string): string =>
    dmn(`  <inputData id="In_a" name="a"><variable name="a" typeRef="number" /></inputData>
  <inputData id="In_b" name="b"><variable name="b" typeRef="number" /></inputData>
  <decision id="first" name="first">
    <informationRequirement><requiredInput href="#In_a" /></informationRequirement>
    <literalExpression><text>a + 1</text></literalExpression>
  </decision>
  <decision${second} name="second">
    <informationRequirement><requiredDecision href="#first" /></informationRequirement>
    <literalExpression><text>first * 2</text></literalExpression>
  </decision>
  <decision${third} name="third">
    <informationRequirement><requiredInput href="#In_b" /></informationRequirement>
    <literalExpression><text>b - 1</text></literalExpression>
  </decision>`);
  const xml = chain("", "");
  const derived = view(xml);
  assert.deepEqual(
    derived.decisions.map((d) => [d.id, d.requires]),
    [
      ["first", { inputData: ["In_a"], decisions: [] }],
      ["", { inputData: ["In_b"], decisions: ["first"] }],
      ["", { inputData: ["In_b"], decisions: ["first"] }],
    ],
    "the requirements of both, as of two decisions of one id",
  );
  assert.deepEqual(analyzeDecision(derived).findings, [
    {
      severity: "WARN",
      code: "requirement-unused",
      message:
        "decision (decision 3) requires 'first' but never reads its result variable 'first' — the chain has no " +
        "effect (case-sensitive)",
      decisionAt: 2,
    },
  ]);

  // the walk evaluates the last decision of an id (b - 1), and the result is named by the first, as for `id="dup"`
  const scenario = { a: 1, b: 10 };
  assert.deepEqual(simulated(derived, scenario), {
    order: ["first", ""],
    decisions: [
      ["first", "first", "first", 2, [], []],
      ["", "second", "second", 9, [], []],
    ],
  });
  const shared = simulated(view(chain(' id="dup"', ' id="dup"')), scenario);
  assert.deepEqual(simulated(derived, scenario), {
    order: shared.order.map((id) => (id === "dup" ? "" : id)),
    decisions: shared.decisions.map(([id, ...rest]) => [id === "dup" ? "" : id, ...rest]),
  });

  assert.deepEqual(
    gate(
      xml,
      `cases:
  - name: chain
    given: { a: 1, b: 10 }
    expect: { value: 8, decisions: { first: { value: 2 } } }
`,
    ),
    [
      [
        "WARN",
        "decision/requirement-unused",
        "models/t.dmn",
        "(decision 3) decision (decision 3) requires 'first' but never reads its result variable 'first' — the " +
          "chain has no effect (case-sensitive)",
      ],
      ["ERROR", "decision/test-failed", "models/t.tests.yaml", "chain: decision (decision 2): expected 8, got 9"],
    ],
  );
});

test("a cycle through a decision without an id names it by its place, and a run says it did not evaluate", () => {
  const xml = dmn(`  <decision id="a" name="a">
    <informationRequirement><requiredDecision href="#" /></informationRequirement>
    <literalExpression><text>b</text></literalExpression>
  </decision>
  <decision name="b">
    <informationRequirement><requiredDecision href="#a" /></informationRequirement>
    <literalExpression><text>a</text></literalExpression>
  </decision>`);
  const derived = view(xml);
  assert.deepEqual(
    analyzeDecision(derived).findings.map((f) => [f.severity, f.code, f.message]),
    [["ERROR", "requirement-cycle", "decisions form a cycle: a → (decision 2) → a — none of them can evaluate"]],
  );
  assert.deepEqual(simulated(derived, {}), { order: [], decisions: [] });
  const outcome = run(derived, "cases:\n  - name: loop\n    given: {}\n    expect: { value: 1 }\n");
  assert.deepEqual(outcome.cases[0]?.failures, ["decision (decision 2) did not evaluate"]);
});

test("an InputData, a knowledge source or a business knowledge model without an id, and a requirement without an href", () => {
  const xml = dmn(`  <inputData name="Amount"><variable name="amount" typeRef="number" /></inputData>
  <knowledgeSource name="Policy" />
  <businessKnowledgeModel name="Pricing" />
  <decision id="d" name="d">
    <informationRequirement><requiredInput href="#" /></informationRequirement>
    <informationRequirement><requiredInput /></informationRequirement>
    <informationRequirement><requiredDecision /></informationRequirement>
    <informationRequirement />
    <authorityRequirement><requiredAuthority /></authorityRequirement>
    <knowledgeRequirement><requiredKnowledge /></knowledgeRequirement>
    <literalExpression><text>amount + 1</text></literalExpression>
  </decision>`);
  const derived = view(xml);
  assert.deepEqual(derived.decisions[0]?.requires, { inputData: [""], decisions: [] });
  assert.deepEqual(analyzeDecision(derived).findings, []);
  assert.deepEqual(simulated(derived, { amount: 2 }), { order: ["d"], decisions: [["d", "d", "d", 3, [], []]] });
  assert.deepEqual(gate(xml, "cases:\n  - name: two\n    given: { amount: 2 }\n    expect: { value: 3 }\n"), []);
});

test("a table without ids: each finding, its gate line and the coverage name the decision and the rule by their places", () => {
  const xml = dmn(`  <decision name="Broken">
    <decisionTable hitPolicy="BOGUS">
      <input label="x"><inputExpression typeRef="number"><text>x</text></inputExpression></input>
      <output name="o" typeRef="string"><outputValues><text>"a"</text></outputValues></output>
      <rule><inputEntry><text>&gt;&gt;</text></inputEntry><outputEntry><text>"z"</text></outputEntry></rule>
      <rule><inputEntry><text>-</text></inputEntry><outputEntry><text></text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision name="Empty" />`);
  assert.deepEqual(gate(xml, "cases:\n  - name: one\n    given: { x: 1 }\n"), [
    [
      "WARN",
      "decision/hit-policy-unknown",
      "models/t.dmn",
      "(decision 1) decision (decision 1) has no recognizable hit policy — evaluation falls back to UNIQUE",
    ],
    [
      "ERROR",
      "decision/feel-syntax",
      "models/t.dmn",
      "(decision 1/rule 1/x) rule (rule 1), column 'x': '>>' is not a valid FEEL unary test — it silently matches " +
        "nothing",
    ],
    [
      "WARN",
      "decision/output-value-not-allowed",
      "models/t.dmn",
      '(decision 1/rule 1/o) rule (rule 1) returns "z" for \'o\', which is not among its allowed values ("a")',
    ],
    [
      "WARN",
      "decision/output-empty",
      "models/t.dmn",
      "(decision 1/rule 2/o) rule (rule 2) leaves output 'o' empty — it yields null when this rule fires",
    ],
    [
      "WARN",
      "decision/decision-without-logic",
      "models/t.dmn",
      "(decision 2) decision (decision 2) has neither a decision table nor a literal expression",
    ],
    ["WARN", "decision/test-pending", "models/t.tests.yaml", "one has no expectation: it produced null"],
    ["WARN", "decision/uncovered-rule", "models/t.dmn", "no case decides (decision 1)/(rule 1), (decision 1)/(rule 2)"],
  ]);
  // the findings carry the places, and no empty id
  assert.deepEqual(
    analyzeDecision(view(xml)).findings.map((f) => [f.decision, f.decisionAt, f.rule, f.ruleAt]),
    [
      [undefined, 0, undefined, undefined],
      [undefined, 0, undefined, 0],
      [undefined, 0, undefined, 0],
      [undefined, 0, undefined, 1],
      [undefined, 1, undefined, undefined],
    ],
  );
});

/** a decision table without an id of one input column `x` (its label `label`) and `cells.length` rules without ids */
function anonymousTable(cells: readonly string[], label = "x"): DerivedDecision {
  const decision: DecisionView = {
    id: "",
    name: null,
    variable: "",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy: "UNIQUE",
    inputs: [{ id: "Input_1", label, expression: "x", typeRef: "number", inputValues: [] }],
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: cells.map((cell, n) => ({ id: "", when: [cell], then: [`"r${n}"`] })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: cells.length },
  };
}

test("a file the engine does not evaluate: the refusal names the decision and the rule by their places", () => {
  const words = Array.from({ length: 2_001 }, () => "w").join(" ");
  const derived = anonymousTable(["1", words]);
  const over =
    "decision (decision 1) is not evaluated: rule (rule 2), column 'x' holds 2,001 FEEL tokens, over the bound of 2,000";
  assert.throws(
    () => simulateDecision(derived, { x: 1 }),
    (e) => e instanceof DecisionTooLarge && e.reason === "feel-too-long" && e.message === over,
  );
  assert.deepEqual(run(derived, "cases:\n  - name: one\n    given: { x: 1 }\n").refused, {
    reason: "feel-too-long",
    message: over,
  });
  assert.deepEqual(
    analyzeDecision(derived).findings.map((f) => f.message),
    [
      "rule (rule 2), column 'x': the cell holds 2,001 FEEL tokens, over the bound of 2,000, so its syntax is not " +
        "checked and it makes no claim in the overlap check",
    ],
  );

  assert.throws(
    () => simulateDecision(anonymousTable(["1"], "q".repeat(2_001)), { x: 1 }),
    (e) =>
      e instanceof DecisionTooLarge &&
      e.message ===
        `decision (decision 1) is not evaluated: the label of input column '${"q".repeat(40)}...' has 2,001 ` +
          "characters, over the bound of 2,000 for a name the engine binds",
  );
});

test("a check that stops at its bound names the rule without an id by its place alone", () => {
  // the overlap check: every later rule against every earlier one, a step each pair and one for each pair of cells
  let stop = 1;
  while (stop * (stop + 1) * 2 <= 2 * OVERLAP_BUDGET) stop++;
  const n = stop + 10;
  const cells = Array.from({ length: n }, (_, i) => (i === n - 1 ? "[2000..2000.5]" : String(1000 * i)));
  const [stopped] = analyzeDecision(anonymousTable(cells)).findings;
  assert.deepEqual([stopped?.code, stopped?.rule, stopped?.ruleAt], ["rules-overlap-unchecked", undefined, stop]);
  assert.equal(
    stopped?.message,
    `decision (decision 1): the overlap check stopped at rule (${(stop + 1).toLocaleString("en-US")} of ` +
      `${n.toLocaleString("en-US")}), at its bound of ${OVERLAP_BUDGET.toLocaleString("en-US")} steps, which the ` +
      "decision tables of the file share, so that rule and the ones after it are not checked for one",
  );

  // the FEEL syntax check: 18 cells of 2,000 tokens are parsed, then one WARN for the rest
  const words = Array.from({ length: 2_000 }, () => "w").join(" ");
  const unchecked = analyzeDecision(anonymousTable(Array.from({ length: 25 }, () => words))).findings.filter(
    (f) => f.code === "feel-unchecked",
  );
  assert.deepEqual(
    unchecked.map((f) => [f.message, f.rule, f.ruleAt]),
    [
      [
        "the FEEL syntax check stopped at rule (rule 19), column 'x' of decision (decision 1) at its bound of " +
          "1,500,000 steps, which the texts of the file share: 14 texts are not checked",
        undefined,
        18,
      ],
    ],
  );
});
