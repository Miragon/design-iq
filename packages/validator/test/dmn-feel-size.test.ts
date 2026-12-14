/**
 * dmn/feel-size (#576, section 1): a FEEL text of a decision too large for the decision analysis and the engine (more
 * than 2,000 tokens, brackets nested deeper than 500, names that alone take more steps than a file may:
 * @designiq/decisions/feel-size) is a WARN per text, from one pass over the text and never a parse of it, so it never
 * refuses a save. The analysis does not check such a text (decision/feel-too-long with --decisions), and the engine
 * does not evaluate a decision that holds one. Allowed values are no such text: both read them without feelin.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkDmnXml, checkModel } from "../src/validate.ts";

/** `n` numbers as a list: 2n - 1 FEEL tokens */
const numbers = (n: number): string => Array.from({ length: n }, (_, i) => String(i)).join(", ");
/** 2,001 tokens, one over the cap */
const OVER = numbers(1_001);
/** 1,999 tokens */
const AT = numbers(1_000);

/** a decision table `d` of one input, one output and one rule, and a literal decision `fee`, each text given */
const file = (t: {
  expression: string;
  inputs: string;
  outputs: string;
  when: string;
  then: string;
  literal: string;
}) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="d" namespace="http://x">
  <decision id="d" name="D">
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="Input_1" label="Age">
        <inputExpression id="e1" typeRef="number"><text>${t.expression}</text></inputExpression>
        <inputValues id="v1"><text>${t.inputs}</text></inputValues>
      </input>
      <output id="Output_1" name="band" typeRef="number"><outputValues id="v2"><text>${t.outputs}</text></outputValues></output>
      <rule id="Rule_1"><inputEntry id="i1"><text>${t.when}</text></inputEntry><outputEntry id="o1"><text>${t.then}</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="fee" name="Fee"><literalExpression id="l1"><text>${t.literal}</text></literalExpression></decision>
</definitions>`;

const sized = (xml: string) => checkDmnXml(xml, { file: "d.dmn" }).findings.filter((f) => f.ruleId === "dmn/feel-size");

test("dmn/feel-size: each text over the cap is a WARN that names it by its ids and says how much it holds", () => {
  const list = `[${numbers(1_000)}]`;
  const over = file({
    expression: `age + ${OVER}`.replace(/, /g, " + "),
    inputs: OVER,
    outputs: OVER,
    when: OVER,
    then: list,
    literal: list,
  });
  const reads = "over the bound of 2,000";
  const evaluated = "it is not checked, and the engine does not evaluate the decision";
  assert.deepEqual(
    sized(over).map((f) => [f.severity, f.message]),
    [
      ["WARN", `decision d: the expression of input Input_1 holds 2,003 FEEL tokens, ${reads}: ${evaluated}`],
      ["WARN", `rule Rule_1 of decision d: the cell in input Input_1 holds 2,001 FEEL tokens, ${reads}: ${evaluated}`],
      [
        "WARN",
        `rule Rule_1 of decision d: the cell in output Output_1 holds 2,001 FEEL tokens, ${reads}: ${evaluated}`,
      ],
      ["WARN", `decision fee: the literal expression holds 2,001 FEEL tokens, ${reads}: ${evaluated}`],
    ],
  );
  // a WARN: the save gate refuses on an ERROR alone
  assert.deepEqual(
    (checkModel(over, { path: "processes/d.dmn" }) ?? []).filter((f) => f.severity === "ERROR"),
    [],
  );
});

test("dmn/feel-size: texts at the cap, and the escapes of the XML read as the text they stand for, are no finding", () => {
  assert.deepEqual(sized(file({ expression: "age", inputs: AT, outputs: AT, when: AT, then: "1", literal: AT })), []);
  // `&lt;` is one character of the text: 667 tests `&lt; n` are 2,000 tokens, at the cap
  const tests = Array.from({ length: 667 }, (_, i) => `&lt; ${i}`).join(", ");
  assert.deepEqual(
    sized(file({ expression: "age", inputs: "", outputs: "", when: tests, then: "1", literal: "1" })),
    [],
  );
});

test("dmn/feel-size: allowed values are read without the engine, so a long list is no finding; a depth is named", () => {
  // the analysis splits allowed values without feelin and checks a rule's output against them in the same run, and
  // the engine reads them as the order PRIORITY ranks by: neither hands them to feelin
  const values = Array.from({ length: 1_500 }, (_, i) => `"v${i}"`).join(",");
  assert.deepEqual(
    sized(file({ expression: "age", inputs: values, outputs: values, when: "1", then: "1", literal: "1" })),
    [],
  );
  const deep = `${"[".repeat(501)}1${"]".repeat(501)}`;
  assert.deepEqual(
    sized(file({ expression: "age", inputs: "", outputs: "", when: "1", then: "1", literal: deep })).map(
      (f) => f.message,
    ),
    [
      "decision fee: the literal expression holds brackets nested 501 deep, over the bound of 500: it is not checked, " +
        "and the engine does not evaluate the decision",
    ],
  );
});
