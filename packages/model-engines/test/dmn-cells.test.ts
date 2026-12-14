/**
 * The DMN engine's cell checks (src/dmn/cells.ts; docs/local-designiq-phase-2.md,
 * 4.5 and PR 9a): what a decision table's FEEL texts must be before the engine
 * writes them. FEEL syntax (unary tests in an input cell, expressions elsewhere),
 * no number with an exponent, arity, the literal's kind against the column's
 * declared typeRef as dmn-moddle reads it (an absent one is untyped), a string
 * in the column's allowed values, and what a hit policy needs.
 *
 * Each check runs on tables dmn-moddle read from the example decision, the web's
 * and the validator's fixtures and the decisions package's inline fixtures, with
 * one cell changed as an operation of the engine would change it. The shipped
 * decisions pass every check as they are. K13 (the engine kit's timing check) is
 * a plain timed test here: dmn-moddle reads a synthetic decision near 8 MB.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DmnModdle } from "dmn-moddle";
import { unaryTest } from "feelin";

import * as decisionFixtures from "../../decisions/test/fixtures.ts";
import { EngineRefusal } from "../src/core/contract.ts";
import { refusalError } from "../src/core/gate.ts";
import {
  type CellProblem,
  cellRefusal,
  type DecisionRuleElement,
  type DecisionTableElement,
  literalProblems,
  tableProblems,
} from "../src/dmn/cells.ts";
import { kitBoundOn, kitTimed, kitTook } from "./engine-kit.ts";

/** the parts of dmn-moddle's definitions these tests read */
interface DecisionElement {
  $type: string;
  id: string;
  decisionLogic?: { $type: string; text?: string } & DecisionTableElement;
}
interface Reader {
  fromXML(xml: string, type: string): Promise<{ rootElement: { drgElement?: DecisionElement[] } }>;
}

/** dmn-moddle as dmn-js builds it: the reader the engine's tables come from */
const reader = (): Reader => DmnModdle() as unknown as Reader;

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

const CREDIT = read("../../../process-documentation/processes/credit-limit-check.dmn");
const SHIPPED: ReadonlyArray<readonly [string, string]> = [
  ["credit-limit-check.dmn", CREDIT],
  ["postage.dmn", read("../../../apps/web/test/browser/fixtures/dmn/postage.dmn")],
  [
    "credit-check.dmn",
    read("../../validator/test/fixtures/content-repo/processes/order-to-cash/decisions/credit-check.dmn"),
  ],
  // every inline fixture of the decisions package (its `view` helper aside)
  ...Object.entries(decisionFixtures).flatMap(([name, xml]) => (typeof xml === "string" ? [[name, xml] as const] : [])),
];

/** every decision of `xml` as dmn-moddle reads it */
async function decisionsOf(xml: string): Promise<DecisionElement[]> {
  const { rootElement } = await reader().fromXML(xml, "dmn:Definitions");
  return (rootElement.drgElement ?? []).filter((element) => element.$type === "dmn:Decision");
}

/** the decision table of `decision` in `xml`, as dmn-moddle reads it */
async function tableOf(xml: string, decision: string): Promise<DecisionTableElement> {
  const found = (await decisionsOf(xml)).find((element) => element.id === decision)?.decisionLogic;
  assert.equal(found?.$type, "dmn:DecisionTable", `${decision} has a decision table`);
  return found!;
}

function ruleOf(table: DecisionTableElement, rule: string): DecisionRuleElement {
  const found = table.rule?.find((element) => element.id === rule);
  assert.ok(found, rule);
  return found;
}

/** the cell of `rule` in the column `column` (an input or an output column) */
function cellOf(table: DecisionTableElement, rule: string, column: string): { text?: string } {
  const row = ruleOf(table, rule);
  const input = table.input?.findIndex((element) => element.id === column) ?? -1;
  if (input >= 0) return row.inputEntry![input]!;
  const output = table.output?.findIndex((element) => element.id === column) ?? -1;
  assert.ok(output >= 0, column);
  return row.outputEntry![output]!;
}

const problem = (code: CellProblem["code"], what: string, ids: string[]): CellProblem => ({ code, what, ids });

test("the shipped decisions pass every check: the example, the web's and the validator's fixtures, the decisions package's", async () => {
  let tables = 0;
  let literals = 0;
  for (const [name, xml] of SHIPPED) {
    for (const decision of await decisionsOf(xml)) {
      const logic = decision.decisionLogic;
      if (logic?.$type === "dmn:DecisionTable") {
        tables++;
        assert.deepEqual(tableProblems(decision.id, logic), [], `${name}: ${decision.id}`);
      } else if (logic?.$type === "dmn:LiteralExpression") {
        literals++;
        assert.deepEqual(literalProblems(decision.id, logic.text ?? ""), [], `${name}: ${decision.id}`);
      }
    }
  }
  assert.ok(tables >= 12 && literals >= 5, `${tables} tables, ${literals} literal expressions`);
});

test("feel-syntax: an input cell that is no unary test, an output cell that is no expression, a number with an exponent", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  const scope = { rules: ["Rule_key_account"] };
  const ids = ["credit-limit-check", "Rule_key_account", "Input_order_value"];

  cellOf(table, "Rule_key_account", "Input_order_value").text = "<= 50000 and";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "feel-syntax",
      "the cell of Rule_key_account in Input_order_value is no FEEL unary test: <= 50000 and",
      ids,
    ),
  ]);

  // a number with an exponent parses, and the engine reads 5e4 as 5 (packages/decisions/analyze.ts)
  cellOf(table, "Rule_key_account", "Input_order_value").text = "<= 5e4";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "feel-syntax",
      "the cell of Rule_key_account in Input_order_value writes 5e4 with an exponent, which FEEL does not have (write 50000): <= 5e4",
      ids,
    ),
  ]);

  cellOf(table, "Rule_key_account", "Input_order_value").text = "<= 50000";
  cellOf(table, "Rule_key_account", "Output_credit_decision").text = '"approve" +';
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "feel-syntax",
      'the cell of Rule_key_account in Output_credit_decision is no FEEL expression: "approve" +',
      ["credit-limit-check", "Rule_key_account", "Output_credit_decision"],
    ),
  ]);

  // an empty output cell yields null: the analysis warns, it is no FEEL to parse
  cellOf(table, "Rule_key_account", "Output_credit_decision").text = "";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), []);
  cellOf(table, "Rule_key_account", "Output_credit_decision").text = "  ";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), []);
});

test("feel-syntax: a column's expression, its allowed values and a literal expression", async () => {
  const gesamt = await tableOf(decisionFixtures.GESAMT, "groesse");
  gesamt.input![0]!.inputExpression!.text = "amount *";
  assert.deepEqual(tableProblems("groesse", gesamt, { columns: ["Input_total"] }), [
    problem("feel-syntax", "the expression of Input_total is no FEEL expression: amount *", ["groesse", "Input_total"]),
  ]);
  // an empty expression reads nothing: the analysis warns, the blank template ships so
  gesamt.input![0]!.inputExpression!.text = "";
  assert.deepEqual(tableProblems("groesse", gesamt, { columns: ["Input_total"] }), []);

  const credit = await tableOf(CREDIT, "credit-limit-check");
  credit.input![0]!.inputValues!.text = '"blocked","key-account';
  assert.deepEqual(tableProblems("credit-limit-check", credit, { columns: ["Input_segment"] }), [
    problem("feel-syntax", 'the allowed values of Input_segment are no FEEL unary tests: "blocked","key-account', [
      "credit-limit-check",
      "Input_segment",
    ]),
  ]);
  credit.output![0]!.outputValues!.text = '"reject","approve';
  assert.deepEqual(tableProblems("credit-limit-check", credit, { columns: ["Output_credit_decision"] }), [
    problem("feel-syntax", 'the allowed values of Output_credit_decision are no FEEL unary tests: "reject","approve', [
      "credit-limit-check",
      "Output_credit_decision",
    ]),
  ]);

  assert.deepEqual(literalProblems("provision", "orderValue * "), [
    problem("feel-syntax", "the literal expression of decision provision is no FEEL expression: orderValue *", [
      "provision",
    ]),
  ]);
  assert.deepEqual(literalProblems("provision", "  "), [
    problem("feel-syntax", "the literal expression of decision provision is empty", ["provision"]),
  ]);
  assert.deepEqual(literalProblems("provision", "orderValue * 1e-1"), [
    problem(
      "feel-syntax",
      "the literal expression of decision provision writes 1e-1 with an exponent, which FEEL does not have (write 0.1): orderValue * 1e-1",
      ["provision"],
    ),
  ]);
});

test('cell-type (F36): feelin\'s >= 3 matches "abc", so a number test on a string column is refused, and a string on a number column', async () => {
  // what the evaluation does with it: a string column's value passes a number test
  assert.equal(unaryTest(">= 3", { "?": "abc" }).value, true);

  const table = await tableOf(CREDIT, "credit-limit-check");
  const scope = { rules: ["Rule_key_account"] };
  cellOf(table, "Rule_key_account", "Input_segment").text = ">= 3";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "cell-type",
      "the cell of Rule_key_account in Input_segment tests a number, but Input_segment is of type string: >= 3",
      ["credit-limit-check", "Rule_key_account", "Input_segment"],
    ),
  ]);
  // inside not(...) and as an interval's end alike
  cellOf(table, "Rule_key_account", "Input_segment").text = 'not("blocked", [1..5])';
  assert.equal(tableProblems("credit-limit-check", table, scope)[0]?.code, "cell-type");

  cellOf(table, "Rule_key_account", "Input_segment").text = '"key-account"';
  cellOf(table, "Rule_key_account", "Input_order_value").text = '"abc"';
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "cell-type",
      'the cell of Rule_key_account in Input_order_value tests a string, but Input_order_value is of type number: "abc"',
      ["credit-limit-check", "Rule_key_account", "Input_order_value"],
    ),
  ]);
  // a test that names a variable or calls a function has no literal kind to compare
  cellOf(table, "Rule_key_account", "Input_order_value").text = "<= creditLimit * 1.1, null";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), []);

  cellOf(table, "Rule_key_account", "Output_credit_decision").text = "10";
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "cell-type",
      "the cell of Rule_key_account in Output_credit_decision is a number, but Output_credit_decision is of type string: 10",
      ["credit-limit-check", "Rule_key_account", "Output_credit_decision"],
    ),
  ]);

  const freigabe = await tableOf(decisionFixtures.FREIGABE, "freigabe");
  cellOf(freigabe, "Rule_express", "Input_express").text = '"true"';
  assert.equal(
    tableProblems("freigabe", freigabe)[0]?.what.startsWith(
      "the cell of Rule_express in Input_express tests a string, but Input_express is of type boolean",
    ),
    true,
  );

  const rabatt = await tableOf(decisionFixtures.RABATT, "rabatt");
  cellOf(rabatt, "Rule_neu", "Output_1").text = '"zehn"';
  assert.equal(tableProblems("rabatt", rabatt)[0]?.code, "cell-type");
});

test("cell-type reads the typeRef dmn-moddle reads: an absent one is untyped, never extractDmn's string (F37)", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  delete table.input![1]!.inputExpression!.typeRef;
  cellOf(table, "Rule_key_account", "Input_order_value").text = '"abc"';
  assert.deepEqual(tableProblems("credit-limit-check", table, { rules: ["Rule_key_account"] }), []);

  // the output column of FRISTEN declares no type: extractDmn says "string", the checks let a date, a time and a context be
  assert.equal(decisionFixtures.view(decisionFixtures.FRISTEN).decisions[0]?.outputs[0]?.typeRef, "string");
  const fristen = await tableOf(decisionFixtures.FRISTEN, "frist");
  assert.deepEqual(tableProblems("frist", fristen), []);

  // a temporal column takes its own kind only
  fristen.output![0]!.typeRef = "date";
  assert.deepEqual(
    tableProblems("frist", fristen, { rules: ["Rule_datum", "Rule_zeit"] }).map((p) => p.what),
    ['the cell of Rule_zeit in Output_frist is a time, but Output_frist is of type date: time("10:15:00")'],
  );
  // a type the checks do not know (an item definition of the file) is untyped as well
  fristen.output![0]!.typeRef = "tFrist";
  assert.deepEqual(tableProblems("frist", fristen), []);
});

test("cell-type: the number and legacy type names dmn-js reads, the temporal constructors and the @ literal", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  const order = table.input![1]!.inputExpression!;
  const tests = (typeRef: string, cell: string): string[] => {
    order.typeRef = typeRef;
    cellOf(table, "Rule_key_account", "Input_order_value").text = cell;
    return tableProblems("credit-limit-check", table, { rules: ["Rule_key_account"] }).map((p) => p.what);
  };
  for (const typeRef of ["integer", "long", "double"]) {
    assert.deepEqual(tests(typeRef, '"abc"'), [
      `the cell of Rule_key_account in Input_order_value tests a string, but Input_order_value is of type ${typeRef}: "abc"`,
    ]);
    assert.deepEqual(tests(typeRef, "<= 50000"), []);
  }
  // dateTime is the name dmn-js still reads for date and time
  assert.deepEqual(tests("dateTime", '"abc"'), [
    'the cell of Rule_key_account in Input_order_value tests a string, but Input_order_value is of type dateTime: "abc"',
  ]);
  assert.deepEqual(tests("dateTime", '>= date and time("2024-01-01T10:00:00")'), []);
  assert.deepEqual(tests("dateTime", '>= date("2024-01-01")'), [
    'the cell of Rule_key_account in Input_order_value tests a date, but Input_order_value is of type dateTime: >= date("2024-01-01")',
  ]);
  // an @ literal is a date, a time, a date and time or a duration by its text: any temporal column takes it, no other
  assert.deepEqual(tests("date", '@"2024-01-01"'), []);
  assert.deepEqual(tests("string", '@"2024-01-01"'), [
    'the cell of Rule_key_account in Input_order_value tests a date, time or duration, but Input_order_value is of type string: @"2024-01-01"',
  ]);

  // an output cell: a duration is a duration, under either duration type
  const fristen = await tableOf(decisionFixtures.FRISTEN, "frist");
  const output = (typeRef: string, cell: string): string[] => {
    fristen.output![0]!.typeRef = typeRef;
    cellOf(fristen, "Rule_dauer", "Output_frist").text = cell;
    return tableProblems("frist", fristen, { rules: ["Rule_dauer"] }).map((p) => p.what);
  };
  assert.deepEqual(output("days and time duration", 'duration("P1DT2H")'), []);
  assert.deepEqual(output("dayTimeDuration", 'duration("P1DT2H")'), []);
  assert.deepEqual(output("years and months duration", 'duration("P1M")'), []);
  // the legacy duration names are durations, not untyped: a date is refused
  for (const typeRef of ["dayTimeDuration", "yearMonthDuration"]) {
    assert.deepEqual(output(typeRef, 'date("2024-03-01")'), [
      `the cell of Rule_dauer in Output_frist is a date, but Output_frist is of type ${typeRef}: date("2024-03-01")`,
    ]);
  }
  assert.deepEqual(output("date", 'duration("P1DT2H")'), [
    'the cell of Rule_dauer in Output_frist is a duration, but Output_frist is of type date: duration("P1DT2H")',
  ]);
  assert.deepEqual(output("string", 'duration("P1D")'), [
    'the cell of Rule_dauer in Output_frist is a duration, but Output_frist is of type string: duration("P1D")',
  ]);
  assert.deepEqual(output("date", '@"P1D"'), []);
  assert.deepEqual(output("string", '@"P1D"'), [
    'the cell of Rule_dauer in Output_frist is a date, time or duration, but Output_frist is of type string: @"P1D"',
  ]);
});

test("value-not-allowed: a string the column's allowed values do not hold, in an input cell and an output cell", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  const scope = { rules: ["Rule_key_account"] };
  const ids = ["credit-limit-check", "Rule_key_account", "Input_segment"];
  const tests = (cell: string): CellProblem[] => {
    cellOf(table, "Rule_key_account", "Input_segment").text = cell;
    return tableProblems("credit-limit-check", table, scope);
  };

  assert.deepEqual(tests('"gold"'), [
    problem(
      "value-not-allowed",
      'the cell of Rule_key_account in Input_segment tests "gold", which is not one of the allowed values of Input_segment: "blocked","key-account","standard"',
      ids,
    ),
  ]);
  assert.deepEqual(tests('"key-account", "gold"'), tests('"gold"'));
  assert.equal(tests('not("gold")')[0]?.code, "value-not-allowed");
  // = and != test for equality as a bare value and not(...) do: feelin matches = "gold" as it matches "gold"
  assert.equal(unaryTest('= "gold"', { "?": "gold" }).value, true);
  assert.deepEqual(
    tests('= "gold"').map((p) => p.what),
    [
      'the cell of Rule_key_account in Input_segment tests "gold", which is not one of the allowed values of Input_segment: "blocked","key-account","standard"',
    ],
  );
  assert.equal(tests('!= "gold"')[0]?.code, "value-not-allowed");
  assert.equal(tests('not(= "gold")')[0]?.code, "value-not-allowed");
  assert.deepEqual(tests('= "standard"'), []);
  assert.deepEqual(tests('!= "blocked"'), []);
  assert.deepEqual(tests('"key-account", "standard"'), []);
  assert.deepEqual(tests('not("blocked")'), []);
  // a string is its FEEL value: an escape is read by FEEL, so one string written two ways is one value
  assert.deepEqual(tests('"st\\u0061ndard"'), []);
  assert.equal(tests('"st\\u0061ndard\\u0021"')[0]?.code, "value-not-allowed");
  // FEEL reads \u with five or six hex digits as one code point: \u002Dac is U+2DAC, not "-ac"
  assert.equal(tests('"key\\u002Daccount"')[0]?.code, "value-not-allowed");
  const values = table.input![0]!.inputValues!;
  const shipped = values.text;
  values.text = '"x\\"y","standard"';
  assert.deepEqual(tests('"x\\"y"'), []);
  assert.deepEqual(tests('"x\\u0022y"'), []);
  assert.equal(tests('"x\\\\y"')[0]?.code, "value-not-allowed");
  // null among the allowed values is no string to hold, and the strings still count
  values.text = '"blocked","key-account","standard",null';
  assert.deepEqual(
    tests('"gold"').map((p) => p.what),
    [
      'the cell of Rule_key_account in Input_segment tests "gold", which is not one of the allowed values of Input_segment: "blocked","key-account","standard",null',
    ],
  );
  assert.deepEqual(tests("null"), []);
  values.text = shipped;
  // a comparison orders strings, it names no value: no allowed value to hold it
  assert.deepEqual(tests('< "m"'), []);
  assert.deepEqual(tests('>= "gold"'), []);

  cellOf(table, "Rule_key_account", "Input_segment").text = '"key-account"';
  cellOf(table, "Rule_key_account", "Output_credit_decision").text = '"maybe"';
  assert.deepEqual(tableProblems("credit-limit-check", table, scope), [
    problem(
      "value-not-allowed",
      'the cell of Rule_key_account in Output_credit_decision is "maybe", which is not one of the allowed values of Output_credit_decision: "reject","manual-review","approve"',
      ["credit-limit-check", "Rule_key_account", "Output_credit_decision"],
    ),
  ]);

  // allowed values read as FEEL: a comma inside a string is no separator (review L23)
  const pruefung = await tableOf(decisionFixtures.PRUEFUNG, "pruefung");
  assert.deepEqual(tableProblems("pruefung", pruefung), []);
  cellOf(pruefung, "Rule_reject", "Output_pruefung").text = '"reject"';
  assert.equal(tableProblems("pruefung", pruefung)[0]?.code, "value-not-allowed");
  // allowed values that are not strings alone (a range) hold no list of strings to check against
  pruefung.output![0]!.outputValues!.text = '"review", >= "a"';
  assert.deepEqual(tableProblems("pruefung", pruefung, { rules: ["Rule_reject"] }), []);
});

test("arity: a rule with fewer input cells or more output cells than the table has columns", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  ruleOf(table, "Rule_small_order").inputEntry!.pop();
  assert.deepEqual(tableProblems("credit-limit-check", table, { rules: ["Rule_small_order"] }), [
    problem(
      "arity",
      "rule Rule_small_order has 2 input cells, but the table of decision credit-limit-check has 3 input columns",
      ["credit-limit-check", "Rule_small_order"],
    ),
  ]);

  const rabatt = await tableOf(decisionFixtures.RABATT, "rabatt");
  ruleOf(rabatt, "Rule_neu").outputEntry!.push({ text: "0" });
  assert.deepEqual(tableProblems("rabatt", rabatt), [
    problem("arity", "rule Rule_neu has 2 output cells, but the table of decision rabatt has 1 output column", [
      "rabatt",
      "Rule_neu",
    ]),
  ]);
});

test("a rule without an id is named by its place in its decision's table, once", async () => {
  // the outline numbers rule rows through the whole file, so a bare "rule 2" could name another decision's row
  const table = await tableOf(CREDIT, "credit-limit-check");
  const second = table.rule![1]!;
  delete second.id;
  second.inputEntry!.pop();
  second.outputEntry![0]!.text = '"approve" +';
  assert.deepEqual(
    tableProblems("credit-limit-check", table).map((p) => [p.what, p.ids]),
    [
      [
        "rule 2 of decision credit-limit-check has 2 input cells, but the table of decision credit-limit-check has 3 input columns",
        ["credit-limit-check"],
      ],
      [
        'the cell of rule 2 of decision credit-limit-check in Output_credit_decision is no FEEL expression: "approve" +',
        ["credit-limit-check", "Output_credit_decision"],
      ],
    ],
  );
});

test("hit-policy: PRIORITY and OUTPUT ORDER need allowed output values, an aggregation needs COLLECT and one output", async () => {
  const scope = { hitPolicy: true };

  const credit = await tableOf(CREDIT, "credit-limit-check");
  credit.hitPolicy = "PRIORITY";
  assert.deepEqual(tableProblems("credit-limit-check", credit, scope), []);
  delete credit.output![0]!.outputValues;
  assert.deepEqual(tableProblems("credit-limit-check", credit, scope), [
    problem(
      "hit-policy",
      "decision credit-limit-check: hit policy PRIORITY ranks the rules by the allowed values of the output columns, and no output column has any",
      ["credit-limit-check"],
    ),
  ]);

  const rabatt = await tableOf(decisionFixtures.RABATT, "rabatt");
  rabatt.hitPolicy = "OUTPUT ORDER";
  assert.equal(tableProblems("rabatt", rabatt, scope)[0]?.code, "hit-policy");
  rabatt.hitPolicy = "COLLECT";
  rabatt.aggregation = "SUM";
  assert.deepEqual(tableProblems("rabatt", rabatt, scope), []);
  rabatt.hitPolicy = "FIRST";
  assert.deepEqual(tableProblems("rabatt", rabatt, scope), [
    problem("hit-policy", "decision rabatt: aggregation SUM needs hit policy COLLECT, not FIRST", ["rabatt"]),
  ]);
  rabatt.aggregation = "AVG";
  assert.deepEqual(
    tableProblems("rabatt", rabatt, scope).map((p) => p.what),
    ["decision rabatt: its aggregation is none of SUM, MIN, MAX, COUNT"],
  );
  rabatt.aggregation = undefined;
  rabatt.hitPolicy = "BOGUS";
  assert.deepEqual(
    tableProblems("rabatt", rabatt, scope).map((p) => p.what),
    ["decision rabatt: its hit policy is none of UNIQUE, FIRST, PRIORITY, ANY, COLLECT, RULE ORDER, OUTPUT ORDER"],
  );

  const credit2 = await tableOf(CREDIT, "credit-limit-check");
  credit2.hitPolicy = "COLLECT";
  credit2.aggregation = "COUNT";
  credit2.output!.push({ id: "Output_reason", name: "reason", typeRef: "string" });
  assert.deepEqual(tableProblems("credit-limit-check", credit2, scope), [
    problem(
      "hit-policy",
      "decision credit-limit-check: aggregation COUNT needs exactly one output column, and the table has 2",
      ["credit-limit-check"],
    ),
  ]);
});

test("hit-policy: an unknown hit policy or aggregation is refused without its text, which the outline never shows", async () => {
  // derive drops a hit policy or an aggregation it does not know, and the outline prints UNIQUE: the file's text stays out
  const xml = (attributes: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_d" name="D" namespace="http://designiq.dev/dmn/d">
  <decision id="d" name="D">
    <decisionTable id="DecisionTable_d" ${attributes}>
      <input id="Input_a"><inputExpression id="InputExpression_a" typeRef="string"><text>a</text></inputExpression></input>
      <output id="Output_o" name="o" typeRef="string" />
      <rule id="Rule_x"><inputEntry id="UnaryTests_x"><text>"x"</text></inputEntry><outputEntry id="LiteralExpression_x"><text>"y"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>
`;
  const cases: ReadonlyArray<readonly [string, string]> = [
    [
      'hitPolicy="CANARY_hit_policy_7f3a"',
      "decision d: its hit policy is none of UNIQUE, FIRST, PRIORITY, ANY, COLLECT, RULE ORDER, OUTPUT ORDER",
    ],
    [
      'hitPolicy="COLLECT" aggregation="CANARY_aggregation_7f3a"',
      "decision d: its aggregation is none of SUM, MIN, MAX, COUNT",
    ],
    // an aggregation the checks do not know, under a hit policy that takes none
    [
      'hitPolicy="FIRST" aggregation="CANARY_aggregation_7f3a"',
      "decision d: its aggregation is none of SUM, MIN, MAX, COUNT",
    ],
  ];
  for (const [attributes, words] of cases) {
    const table = await tableOf(xml(attributes), "d");
    for (const scope of [undefined, { hitPolicy: true }]) {
      const problems = tableProblems("d", table, scope);
      assert.deepEqual(
        problems.map((p) => p.what),
        [words],
        attributes,
      );
      for (const p of problems) assert.ok(!cellRefusal(p, { op: 0, verb: "set" }).message.includes("CANARY"), p.what);
    }
  }
});

test("a check scoped to what an operation touched leaves a broken cell elsewhere alone; a column takes every rule's cell in it", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  cellOf(table, "Rule_blocked_customer", "Input_overdue").text = ">=";
  assert.deepEqual(tableProblems("credit-limit-check", table, { rules: ["Rule_key_account"] }), []);
  assert.deepEqual(tableProblems("credit-limit-check", table, { hitPolicy: true }), []);
  assert.deepEqual(
    tableProblems("credit-limit-check", table, { columns: ["Input_overdue"] }).map((p) => p.ids),
    [["credit-limit-check", "Rule_blocked_customer", "Input_overdue"]],
  );
  // a column's type changed: every cell in it is checked against the new one, in table order
  cellOf(table, "Rule_blocked_customer", "Input_overdue").text = "-";
  table.input![0]!.inputExpression!.typeRef = "number";
  assert.deepEqual(
    tableProblems("credit-limit-check", table, { columns: ["Input_segment"] }).map((p) => `${p.code} ${p.ids[1]}`),
    ["cell-type Rule_blocked_customer", "cell-type Rule_key_account"],
  );
  // the whole table when no scope is given
  assert.equal(tableProblems("credit-limit-check", table).length, 2);
});

test("a scope that names an output column checks what the hit policy needs of the output columns, and nothing else of it", async () => {
  const ranking =
    "decision credit-limit-check: hit policy PRIORITY ranks the rules by the allowed values of the output columns, and no output column has any";
  const credit = await tableOf(CREDIT, "credit-limit-check");
  credit.hitPolicy = "PRIORITY";
  delete credit.output![0]!.outputValues;
  // an op that removed the allowed values of the only output column under PRIORITY
  assert.deepEqual(
    tableProblems("credit-limit-check", credit, { columns: ["Output_credit_decision"] }).map((p) => p.what),
    [ranking],
  );
  // an input column, a rule or a cell is no output column: the hit policy is not theirs
  assert.deepEqual(tableProblems("credit-limit-check", credit, { columns: ["Input_segment"] }), []);
  assert.deepEqual(tableProblems("credit-limit-check", credit, { rules: ["Rule_key_account"] }), []);

  // an op that added a second output column under COLLECT SUM
  const rabatt = await tableOf(decisionFixtures.RABATT, "rabatt");
  rabatt.hitPolicy = "COLLECT";
  rabatt.aggregation = "SUM";
  rabatt.output!.push({ id: "Output_2", name: "second", typeRef: "number" });
  assert.deepEqual(
    tableProblems("rabatt", rabatt, { columns: ["Output_2"] }).map((p) => p.what),
    ["decision rabatt: aggregation SUM needs exactly one output column, and the table has 2"],
  );

  // what no output column op causes stays with { hitPolicy: true }: an unknown hit policy, an aggregation under FIRST
  rabatt.output!.pop();
  rabatt.hitPolicy = "FIRST";
  assert.deepEqual(tableProblems("rabatt", rabatt, { columns: ["Output_1"] }), []);
  assert.equal(tableProblems("rabatt", rabatt, { hitPolicy: true }).length, 1);
  rabatt.hitPolicy = "BOGUS";
  assert.deepEqual(tableProblems("rabatt", rabatt, { columns: ["Output_1"] }), []);
  assert.equal(tableProblems("rabatt", rabatt, { hitPolicy: true }).length, 1);
});

test("a problem is refused as the engine's EngineRefusal, dmn-edit/<code> with 422, its op named; no file text but the cell cut at 120", async () => {
  const table = await tableOf(CREDIT, "credit-limit-check");
  const long = `"${"x".repeat(150)}${"q".repeat(150)}`;
  cellOf(table, "Rule_key_account", "Input_segment").text = long;
  const [first] = tableProblems("credit-limit-check", table, { rules: ["Rule_key_account"] });
  assert.ok(first);

  const refusal = cellRefusal(first, { op: 2, verb: "set" });
  assert.ok(refusal instanceof EngineRefusal);
  assert.equal(refusal.code, "feel-syntax");
  assert.equal(refusal.category, "model");
  assert.deepEqual(refusal.details, { op: 2, ids: ["credit-limit-check", "Rule_key_account", "Input_segment"] });
  const cell = `"${"x".repeat(118)}…`;
  assert.equal(
    refusal.message,
    `op 2 (set): the cell of Rule_key_account in Input_segment is no FEEL unary test: ${cell}`,
  );
  assert.ok(!refusal.message.includes("q"), "the cell's tail stays out");
  // nothing of the file but the cell's slot: no entry id, no annotation, no DMNDI
  for (const hidden of ["UnaryTests_key_segment", "Key accounts are approved", "DMNShape", "Bounds"]) {
    assert.ok(!refusal.message.includes(hidden), hidden);
  }

  const error = refusalError("dmn", refusal);
  assert.equal(error.code, "dmn-edit/feel-syntax");
  assert.equal(error.status, 422);
  assert.equal(error.message, refusal.message);

  // without an op (a layout, a check of the whole table) the words stand alone
  assert.equal(cellRefusal(problem("arity", "rule R has 1 input cell", ["d", "R"])).message, "rule R has 1 input cell");
  assert.deepEqual(cellRefusal(problem("arity", "x", ["d"])).details, { ids: ["d"] });
});

test("K13: dmn-moddle reads a synthetic decision near 8 MB with allowed values, and the checks take its whole table, each under 5 s (more on a slow runner)", async (t) => {
  // allowed values of strings on an input and on the output column: every string a cell tests or returns is looked up
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_big" name="Big" namespace="http://designiq.dev/dmn/big">
  <decision id="big" name="Big">
    <variable id="Variable_big" name="big" typeRef="string" />
    <decisionTable id="DecisionTable_big" hitPolicy="FIRST">
      <input id="Input_segment" label="Segment"><inputExpression id="InputExpression_segment" typeRef="string"><text>segment</text></inputExpression><inputValues id="UnaryTests_segment_values"><text>"gold","silver","bronze"</text></inputValues></input>
      <input id="Input_amount" label="Amount"><inputExpression id="InputExpression_amount" typeRef="number"><text>amount</text></inputExpression></input>
      <output id="Output_result" name="result" typeRef="string"><outputValues id="UnaryTests_result_values"><text>"approve","reject"</text></outputValues></output>
`;
  const tail = "    </decisionTable>\n  </decision>\n</definitions>\n";
  const segments = ['"gold", "silver"', '"bronze"', 'not("gold")', '= "silver"'];
  const rule = (n: number): string => `      <rule id="Rule_${n}">
        <description>Rule ${n} of the synthetic table.</description>
        <inputEntry id="UnaryTests_${n}_segment"><text>${segments[n % segments.length]}</text></inputEntry>
        <inputEntry id="UnaryTests_${n}_amount"><text>[${n}..${n + 10}]</text></inputEntry>
        <outputEntry id="LiteralExpression_${n}"><text>${n % 2 === 0 ? '"approve"' : '"reject"'}</text></outputEntry>
      </rule>
`;
  const parts = [head];
  let size = head.length + tail.length;
  for (let n = 0; size < 7_900_000; n++) {
    parts.push(rule(n));
    size += parts.at(-1)!.length;
  }
  parts.push(tail);
  const xml = parts.join("");
  assert.ok(xml.length >= 7_900_000 && xml.length <= 8_000_000, String(xml.length));

  // both steps run on this thread, each the fastest of up to three runs (kitTimed); a read starts from the text and
  // the checks keep what they work out in the call, never on the table, so a run again does the same work
  const bound = kitBoundOn(5_000);
  const parsed = await kitTimed(bound, () => decisionsOf(xml));
  const table = parsed.out[0]?.decisionLogic;
  assert.ok(table?.rule && table.rule.length > 20_000);

  const checked = await kitTimed(bound, () => tableProblems("big", table));
  assert.deepEqual(checked.out, []);

  // Read and check are two steps of one attempt. On CI they took 744 and 865 ms (ubuntu-latest) and 1211 and
  // 1519 ms, on a later run 2294 and 3096 ms (windows-latest); on a loaded machine each passed 2 s. The bound is
  // 5 s a step, which a step that grows faster than the table still breaks, and the kit's slow runner factor
  // on windows-latest. A DMN attempt also writes, analyses and validates, so the bound of a whole DMN attempt
  // is PR 9b's, set from these numbers.
  t.diagnostic(
    `${xml.length} bytes, ${table.rule.length} rules: read in ${kitTook(parsed)}, checked in ${kitTook(checked)}, ${parsed.ms + checked.ms} ms together`,
  );
  assert.ok(parsed.ms < bound, `dmn-moddle read it in ${kitTook(parsed)}, the bound is ${bound} ms`);
  assert.ok(checked.ms < bound, `the checks took ${kitTook(checked)}, the bound is ${bound} ms`);
});
