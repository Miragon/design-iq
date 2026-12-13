/**
 * The output-value-not-allowed check of analyzeDecision (analyze.ts): a rule
 * whose output entry is not among its column's allowed values. The allowed
 * values are trimmed once per column and looked up, not trimmed and compared
 * again for each rule, and the message names at most six of them, each cut
 * after 40 characters, then how many more, so no message holds the whole list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { analyzeDecision } from "../analyze.ts";
import { fastestCpuMs } from "./cpu-time.ts";

/** a FIRST table of one number column, its rules testing 0, 1, 2, …, whose one output column allows `allowed` */
function table(allowed: string[], results: string[]): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: [{ id: "Input_0", label: "x", expression: "x", typeRef: "number", inputValues: [] }],
    outputs: [{ id: "Output_0", name: "r", label: "r", typeRef: "string", outputValues: allowed }],
    rules: results.map((result, i) => ({ id: `Rule_${i}`, when: [String(i)], then: [result] })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: results.length },
  };
}

const values = (n: number): string[] => Array.from({ length: n }, (_, i) => `"value ${i}"`);

const notAllowed = (view: DerivedDecision) =>
  analyzeDecision(view).findings.filter((f) => f.code === "output-value-not-allowed");

test("a short list of allowed values is named whole, as before", () => {
  const found = notAllowed(table([' "a"', '"b" ', '"c"'], ['"a"', ' "b" ', '"d"', "1"]));
  assert.deepEqual(
    found.map((f) => [f.severity, f.rule, f.column, f.message]),
    [
      [
        "WARN",
        "Rule_2",
        "r",
        `rule 'Rule_2' returns "d" for 'r', which is not among its allowed values ( "a", "b" , "c")`,
      ],
      [
        "WARN",
        "Rule_3",
        "r",
        `rule 'Rule_3' returns 1 for 'r', which is not among its allowed values ( "a", "b" , "c")`,
      ],
    ],
  );
  // six values are still named whole
  assert.equal(
    notAllowed(table(values(6), ['"other"']))[0]!.message,
    `rule 'Rule_0' returns "other" for 'r', which is not among its allowed values ("value 0", "value 1", "value 2", "value 3", "value 4", "value 5")`,
  );
});

test("a long list of allowed values is named by six of them and how many more, each cut after 40 characters", () => {
  // main wrote the whole list into each message: 2,000 rules against 8,000 allowed values made the analysis's JSON
  // 254 MB, 8,000 rules made JSON.stringify throw, and 64,000 rules (7.76 MB) ran the process out of heap
  const view = table(
    values(8_000),
    Array.from({ length: 2_000 }, () => '"other"'),
  );
  const found = notAllowed(view);
  assert.equal(found.length, 2_000);
  assert.equal(
    found[0]!.message,
    `rule 'Rule_0' returns "other" for 'r', which is not among its allowed values ("value 0", "value 1", "value 2", "value 3", "value 4", "value 5" and 7,994 more)`,
  );
  const json = JSON.stringify(analyzeDecision(view)).length;
  // the findings, the rule ids and the boundaries of `x` take some 600,000 characters (main 254,000,000)
  assert.ok(json < 1_000_000, `${json} characters of JSON`);

  // a cut string is closed again, as an example's value is (exampleValue); a value of another kind is not
  const long = (letter: string): string => `"${letter.repeat(100)}"`;
  const cut = notAllowed(table([long("a"), long("b"), "x".repeat(60), ...values(10)], ['"other"']))[0]!.message;
  assert.equal(
    cut,
    `rule 'Rule_0' returns "other" for 'r', which is not among its allowed values ("${"a".repeat(39)}...", "${"b".repeat(39)}...", ${"x".repeat(40)}..., "value 0", "value 1", "value 2" and 7 more)`,
  );
});

test("each rule's output is looked up among the trimmed allowed values, not compared with each of them again", () => {
  // every rule returns the column's last allowed value, so none is reported: main trimmed and compared each allowed
  // value again for each rule, 4,000 rules × 20,000 values in 5.4 seconds of CPU time (the fastest of 3 runs), now
  // 0.1 to 0.3
  const allowed = values(20_000);
  const view = table(
    allowed,
    Array.from({ length: 4_000 }, () => ` ${allowed.at(-1)!} `),
  );
  const bound = 1_000;
  const { ms, runs } = fastestCpuMs(() => assert.deepEqual(notAllowed(view), []), bound);
  assert.ok(ms < bound, `${ms} ms of CPU time, the fastest of ${runs} runs; the bound is ${bound} ms`);
});

test("an allowed value longer than 16,383 code units is still compared, trimmed, with a rule's output", () => {
  // V8 hashes a longer string by its length alone, so such values are looked up by the numbers of their pieces
  // (text-numbers.ts), trimmed as a short one is
  const long = `"${"a".repeat(17_000)}"`;
  const other = `"${"a".repeat(16_999)}b"`;
  const found = notAllowed(table([`  ${long}`, '"x"'], [`${long} `, other, '"x"']));
  assert.deepEqual(
    found.map((f) => f.rule),
    ["Rule_1"],
  );
  assert.equal(
    found[0]!.message,
    `rule 'Rule_1' returns ${other} for 'r', which is not among its allowed values (  "${"a".repeat(37)}...", "x")`,
  );
});
