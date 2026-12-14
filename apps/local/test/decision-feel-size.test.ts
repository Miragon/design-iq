/**
 * A decision under the engine's bound of FEEL (@designiq/decisions/feel-size) in designIQ local: simulate_decision
 * and run_decision_tests refuse a decision the engine does not evaluate, in its words, and edit_model's behaviour
 * diff weighs a stored case's run by the FEEL steps of the texts it evaluates (caseWeight), so the budget of one
 * change holds 10 cases on a cell of 1,000 tokens and not on one of 2,000. A change after which the engine does not
 * evaluate the decision is not saved unchecked; one on a decision it did not evaluate before either says so.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { feelPlan } from "@designiq/decisions/feel-size";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { decisionBehaviour, runDecisionTests, simulateStoredDecision } from "../src/application/decisions.ts";
import { validateModels } from "../src/application/validate.ts";
import { BEHAVIOUR_BUDGET, caseWeight } from "../src/domain/decision-behaviour.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { sanitizeFinding } from "../src/domain/sanitize.ts";
import { contextFor, makeRepo } from "./fixtures.ts";

const DMN = "processes/d.dmn";
const TESTS = "processes/d.tests.yaml";
const words = (n: number): string => Array.from({ length: n }, () => "w").join(" ");

/** a decision table `d` of one input `c0` reading `x` and one output `o`, a rule for each cell, its result `"r<n>"` */
const table = (cells: readonly string[], result = "r"): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_d" name="D" namespace="http://example.org/d">
  <decision id="d" name="D">
    <decisionTable id="DT_d" hitPolicy="FIRST">
      <input id="Input_0" label="c0">
        <inputExpression id="IE_0" typeRef="string"><text>x</text></inputExpression>
      </input>
      <output id="Output_1" name="o" typeRef="string" />
      ${cells
        .map(
          (cell, n) =>
            `<rule id="Rule_${n}"><inputEntry id="i${n}"><text>${cell}</text></inputEntry>` +
            `<outputEntry id="o${n}"><text>"${result}${n}"</text></outputEntry></rule>`,
        )
        .join("\n      ")}
    </decisionTable>
  </decision>
</definitions>`;

/** a test file of `count` cases without an expectation */
const cases = (count: number): string =>
  `decision: d\ncases:\n${Array.from({ length: count }, (_, i) => `  - name: Case ${i + 1}\n    given: { x: a }\n`).join("")}`;

const repo = (dmn: string, tests: string) => contextFor(makeRepo({ [DMN]: dmn, [TESTS]: tests }));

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

const OVER =
  "decision 'd' is not evaluated: rule 'Rule_0', column 'c0' holds 2,001 FEEL tokens, over the bound of 2,000";

test("caseWeight: a case's run, and the FEEL steps of each text it evaluates", () => {
  const view = deriveDecision(extractModelGraph(DMN, table([words(2_000)]))!);
  assert.equal(caseWeight(view), 1_000 + feelPlan(view).steps);
  // the input expression `x` and the output `"r0"`: 7 steps each; the cell of 2,000 tokens 82,005 and 79 for its
  // 3,999 characters
  assert.equal(caseWeight(view), 1_000 + 7 + 82_005 + 79 + 7);
  assert.equal(caseWeight(deriveDecision(extractModelGraph(DMN, table(["-"]))!)), 1_000 + 7 + 7, "an any is no text");
});

test("the budget of one change: 10 cases on a cell of 1,000 tokens run, on one of 2,000 they do not", async () => {
  const fits = table([words(1_000)]);
  const ran = await decisionBehaviour(repo(fits, cases(10)), DMN, fits, table([words(1_000)], "s"));
  assert.equal(ran?.unrun, undefined, "10 x 2 x 22,058 steps: within 800,000");
  assert.equal(ran?.cases.length, 10);

  const costly = table([words(2_000)]);
  const over = await decisionBehaviour(repo(costly, cases(10)), DMN, costly, table([words(2_000)], "s"));
  assert.equal(over?.unrun, "budget");
  assert.ok(10 * 83_098 > BEHAVIOUR_BUDGET);
  assert.deepEqual(over?.lines, [
    "the 10 stored test cases, run on the decision before and after the change, weigh at least 830,980, more than " +
      "Miragon Design runs for one change (800,000; a case's run weighs 1,000 and the FEEL it reads, in steps)",
  ]);
});

test("a change after which the engine does not evaluate the decision is not saved unchecked; one on such a decision says so", async () => {
  const fine = table(['"a"']);
  const over = table([words(2_001)]);
  const after = await decisionBehaviour(repo(fine, cases(2)), DMN, fine, over);
  assert.deepEqual(after, {
    lines: [`the 2 stored test cases do not run on the decision after the change: ${OVER}`],
    cases: ["Case 1", "Case 2"],
    newlyFailing: [],
    unrun: "budget",
  });
  const both = await decisionBehaviour(repo(over, cases(2)), DMN, over, table([words(2_001)], "s"));
  assert.deepEqual(both, {
    lines: [`the 2 stored test cases do not run on the decision, before or after the change: ${OVER}`],
    cases: ["Case 1", "Case 2"],
    newlyFailing: [],
  });
  const fixed = await decisionBehaviour(repo(over, cases(2)), DMN, over, fine);
  assert.equal(fixed?.unrun, undefined, "the change that fixes it runs the cases on the text after it");
  assert.deepEqual(fixed?.newlyFailing, []);
});

test("simulate_decision and run_decision_tests refuse a decision the engine does not evaluate, in its words", async () => {
  const ctx = repo(table([words(2_001)]), cases(2));
  const simulated = await refused(simulateStoredDecision(ctx, DMN, { x: "a" }));
  assert.equal(simulated.code, "decision/not-evaluated");
  assert.equal(simulated.message, `Refused: ${DMN}: ${OVER}.`);
  assert.deepEqual(simulated.facts, { reason: "feel-too-long" });
  const run = await refused(runDecisionTests(ctx, DMN));
  assert.equal(run.code, "decision-tests/not-run");
  assert.equal(run.message, `Refused: ${DMN}: 2 test cases not run: ${OVER}.`, "as simulate_decision words it");
});

test("caseWeight: a decision the engine does not evaluate weighs a case's run alone, so the change that fixes it runs", async () => {
  // 80 rules of a cell of 1,000 tokens each: one scenario would take 1.7 million steps, so the engine evaluates none
  const costly = table(Array.from({ length: 80 }, () => words(1_000)));
  const view = deriveDecision(extractModelGraph(DMN, costly)!);
  assert.equal(caseWeight(view), 1_000, "the engine refuses it before it reads a text");
  const fixed = await decisionBehaviour(repo(costly, cases(2)), DMN, costly, table([words(1_000)]));
  assert.equal(fixed?.unrun, undefined, "the change that removes 79 rules is checked against the cases, not refused");
  assert.deepEqual(fixed?.newlyFailing, []);
});

test("caseWeight counts a long string by its characters: 7 strings of 1,000,000 characters and 40 cases are over", () => {
  // each string is one token; the cases ran 9.8 seconds before and after an annotation (#576 review)
  const long = `"${"a".repeat(1_000_000)}"`;
  const xml = table(["-"]).replace('"r0"', Array.from({ length: 7 }, () => long).join(" + "));
  const view = deriveDecision(extractModelGraph(DMN, xml)!);
  assert.ok(40 * 2 * caseWeight(view) > BEHAVIOUR_BUDGET, `${caseWeight(view)} a case`);
  assert.ok(2 * caseWeight(view) <= BEHAVIOUR_BUDGET, "one case runs");
});

test("validate's words for the bound's findings, which quote no text", () => {
  const words = (ruleId: string): string =>
    sanitizeFinding({ severity: "WARN", ruleId, file: DMN, message: "(d/rule 1) 'secret' ..." }).message;
  assert.equal(
    words("decision/tests-not-run"),
    "the engine does not evaluate the decision, as a FEEL text or a name in it is too long or its FEEL costs too " +
      "much, so its test cases do not run",
  );
  assert.equal(
    words("decision/feel-too-long"),
    "a FEEL text is too large for the analysis (its tokens, its nesting or its names), or an input's name longer " +
      "than the engine binds",
  );
  assert.equal(
    words("decision/feel-unchecked"),
    "the FEEL syntax check stopped at its bound: some texts are not checked",
  );
  // the validator's own WARN, which every validate gives without the decision gate
  assert.equal(
    words("dmn/feel-size"),
    "a FEEL text is too large for the decision analysis and the engine (its tokens, its nesting or its names), so " +
      "it is not checked and the engine does not evaluate the decision",
  );
});

test("validate counts the cases the engine does not run beside those it ran (#576 review 2)", async () => {
  // a cell of 2,001 tokens: the decision is not evaluated, its 3 cases are one ERROR, and the counts say so
  const checked = await validateModels(repo(table([words(2_001)]), cases(3)), { path: DMN });
  assert.ok(checked.diagnostics.some((d) => d.ruleId === "decision/tests-not-run"));
  assert.deepEqual(checked.decisionCases, { run: 0, failed: 0, notRun: 3 });
});
