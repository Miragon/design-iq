/**
 * The feel-exponent check of analyzeDecision (analyze.ts): each cell that
 * writes a number with an exponent is an ERROR whose message says what the
 * engine reads. The engine is asked once per distinct literal in an analysis,
 * not once per cell: a file holds few distinct literals, and asking again for
 * each of 180,000 cells took longer than the rest of the analysis. The test
 * counts the engine's evaluations (feelin-counted.ts) rather than timing them.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import type * as Analyze from "../analyze.ts";
import { analyzeDecision } from "../analyze.ts";
import type * as FeelinCounted from "./feelin-counted.ts";

/** a FIRST table of `columns` number columns and two number outputs; each rule's cells are `when` and `then` */
function table(columns: number, rules: Array<{ when: string[]; then: string[] }>): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "number",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: Array.from({ length: columns }, (_, c) => ({
      id: `Input_${c}`,
      label: `x${c}`,
      expression: `x${c}`,
      typeRef: "number",
      inputValues: [],
    })),
    outputs: [
      { id: "Output_a", name: "a", label: "a", typeRef: "number", outputValues: [] },
      { id: "Output_b", name: "b", label: "b", typeRef: "number", outputValues: [] },
    ],
    rules: rules.map((rule, i) => ({ id: `Rule_${i}`, ...rule })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
  };
}

const exponents = (view: DerivedDecision) =>
  analyzeDecision(view)
    .findings.filter((f) => f.code === "feel-exponent")
    .map((f) => f.message);

test("each literal keeps its own words, however often the file repeats it, in one analysis and the next", () => {
  const literals = ["1e2", "1.5e2", "1E2", "2e-3", "1.25e1", "1e400", "1.5e400"];
  const view = table(
    2,
    Array.from({ length: 21 }, (_, i) => ({
      when: [`>= ${literals[i % 7]!}`, `${literals[(i + 3) % 7]!}`],
      then: [literals[(i + 5) % 7]!, "0"],
    })),
  );
  const words = (literal: string): string => {
    const read: Record<string, string> = {
      "1e2": "1, write 100",
      "1.5e2": "150, write 150",
      "1E2": "1, write 100",
      "2e-3": "2, write 0.002",
      "1.25e1": "12.5, write 12.5",
      "1e400": "1",
      "1.5e400": "null",
    };
    return `'${literal}' writes a number with an exponent, which FEEL does not have: the engine reads it as ${read[literal]!}`;
  };
  const expected = Array.from({ length: 21 }, (_, i) => [
    `rule 'Rule_${i}', column 'x0': ${words(literals[i % 7]!)}`,
    `rule 'Rule_${i}', column 'x1': ${words(literals[(i + 3) % 7]!)}`,
    `rule 'Rule_${i}', output 'a': ${words(literals[(i + 5) % 7]!)}`,
  ]).flat();
  assert.deepEqual(exponents(view), expected);
  assert.deepEqual(exponents(view), expected, "a second analysis");
  // a literal of another analysis is worded as its own
  assert.deepEqual(exponents(table(1, [{ when: ["1e3"], then: ["0", "0"] }])), [
    `rule 'Rule_0', column 'x0': '1e3' writes a number with an exponent, which FEEL does not have: the engine reads it as 1, write 1000`,
  ]);
});

test("the engine is asked once for each distinct literal of an analysis, not once for each cell", async () => {
  // 3,000 rules of 10 input cells and 2 outputs, every cell an exponent: main asked the engine about each of the
  // 36,000 cells again, which took 1.5 to 2.1 times as long as the analysis of the same table of plain numbers on top
  // of it. An instance of analyze.ts of its own reads feelin with each evaluate counted, so no clock is needed
  const COUNTED = new URL("../analyze.ts?counted", import.meta.url).href;
  const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "feelin" && context.parentURL === COUNTED) return { url: FEELIN, shortCircuit: true };
      return next(specifier, context);
    },
  });
  const counted = (await import(COUNTED)) as typeof Analyze;
  const { evaluated } = (await import(FEELIN)) as typeof FeelinCounted;

  const rules = Array.from({ length: 3_000 }, () => ({
    when: Array.from({ length: 10 }, () => "1e5"),
    then: ["1e5", "2e5"],
  }));
  const written = table(10, rules);
  const exponentFindings = (view: DerivedDecision) =>
    counted.analyzeDecision(view).findings.filter((f) => f.code === "feel-exponent");
  assert.equal(exponentFindings(written).length, 36_000);
  assert.deepEqual(evaluated, ["1e5", "2e5"], "one evaluation for each distinct literal");
  // the next analysis asks again, once for each: what one analysis learnt is not kept for another file
  assert.equal(exponentFindings(written).length, 36_000);
  assert.deepEqual(evaluated, ["1e5", "2e5", "1e5", "2e5"]);
  // the words are the ones the analysis of the uncounted instance writes
  assert.deepEqual(
    exponentFindings(written).map((f) => f.message),
    exponents(written),
  );
});
