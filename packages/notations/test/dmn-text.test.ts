/**
 * A DMN file's FEEL is read as the text it is (review L23): no entry becomes
 * a number on the way (`0x10` is no FEEL, and read as 16 it matched 16 and
 * passed the syntax check), and an allowed-values list is split at the commas
 * between its items only, never inside a string literal or a range. An
 * InputData without a typeRef declares no type ("Any"), not a string
 * (review M10).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { deriveDecision } from "../derive.ts";
import { extractModelGraph, splitFeelList } from "../extract.ts";

const DMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="D" name="D" namespace="x">
  <inputData id="In_typed" name="Score"><variable id="v1" name="score" typeRef="number" /></inputData>
  <inputData id="In_untyped" name="Channel"><variable id="v2" name="channel" /></inputData>
  <decision id="verdict" name="Verdict">
    <variable id="v3" name="verdict" typeRef="string" />
    <decisionTable id="T" hitPolicy="PRIORITY">
      <input id="I1" label="Score"><inputExpression id="E1" typeRef="number"><text>score</text></inputExpression>
        <inputValues id="IV1"><text>[0..50[, [50..100]</text></inputValues></input>
      <output id="O1" name="verdict" typeRef="string"><outputValues id="OV1"><text>"reject, block","review","approve"</text></outputValues></output>
      <rule id="r_hex"><inputEntry id="a"><text>0x10</text></inputEntry><outputEntry id="b"><text>"review"</text></outputEntry></rule>
      <rule id="r_exp"><inputEntry id="c"><text>1e2</text></inputEntry><outputEntry id="d"><text>"approve"</text></outputEntry></rule>
      <rule id="r_zero"><inputEntry id="e"><text>007</text></inputEntry><outputEntry id="f"><text>"reject, block"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`;

test("DMN entries stay the FEEL source written: no number is made of them", () => {
  const view = deriveDecision(extractModelGraph(".dmn", DMN)!);
  const table = view.decisions[0]!;
  assert.deepEqual(
    table.rules.map((r) => [r.id, r.when[0]]),
    [
      ["r_hex", "0x10"],
      ["r_exp", "1e2"],
      ["r_zero", "007"],
    ],
  );
});

test("an allowed-values list splits between its items: a comma in a string or a range is the item's", () => {
  const table = deriveDecision(extractModelGraph(".dmn", DMN)!).decisions[0]!;
  assert.deepEqual(table.outputs[0]?.outputValues, ['"reject, block"', '"review"', '"approve"']);
  assert.deepEqual(table.inputs[0]?.inputValues, ["[0..50[", "[50..100]"]);
});

test("splitFeelList: strings with escapes, calls, lists and every bracket of a range", () => {
  assert.deepEqual(splitFeelList('"a","b"'), ['"a"', '"b"']);
  assert.deepEqual(splitFeelList('"say \\"hi, there\\"", "x"'), ['"say \\"hi, there\\""', '"x"']);
  assert.deepEqual(splitFeelList('not("a", "b"), "c"'), ['not("a", "b")', '"c"']);
  assert.deepEqual(splitFeelList("[1..5], ]5..10[, (10..20], [20..30[, > 30"), [
    "[1..5]",
    "]5..10[",
    "(10..20]",
    "[20..30[",
    "> 30",
  ]);
  assert.deepEqual(splitFeelList('[1,2], [date("2020-01-01")..date("2021-01-01")]'), [
    "[1,2]",
    '[date("2020-01-01")..date("2021-01-01")]',
  ]);
  assert.deepEqual(splitFeelList(""), []);
  assert.deepEqual(splitFeelList(" , "), []);
});

test("an InputData without a typeRef declares no type: Any, not string", () => {
  const view = deriveDecision(extractModelGraph(".dmn", DMN)!);
  assert.deepEqual(
    view.inputData.map((i) => [i.variable, i.typeRef]),
    [
      ["score", "number"],
      ["channel", "Any"],
    ],
  );
});
