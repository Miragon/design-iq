/**
 * The analysis keys no Map or Set by a text longer than 16,383 code units
 * (analyze.ts, text-numbers.ts): V8 hashes such a string by its length alone,
 * so each one it looks up is compared with every string as long looked up
 * before, and a table of long cells of one length cost the square of its
 * rules (960 rules whose cells were distinct string literals of 16,408 units
 * took 2.7 seconds, 0.37 below that length). The calls are counted, not timed:
 * the shadow check's trie and identities, the literals of a variable's
 * profile and the allowed output values each made one or two per rule, and
 * the mention search two per run of name characters in a decision's text.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";

import { analyzeDecision } from "../analyze.ts";
import { longKeys } from "./long-keys.ts";

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** a string literal of 16,408 code units as a cell writes it, the k-th of its kind: 16,400 a's, then 6 digits */
const long = (k: number, letter = "a"): string => `"${letter.repeat(16_400)}${100_000 + k}"`;

/** a table of one string column `x` and one string output, of the rules given */
function fileOf(
  hitPolicy: HitPolicy,
  rules: { when: string[]; then: string[] }[],
  columns: { inputValues?: string[]; outputValues?: string[] } = {},
): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: [{ id: "Input_0", label: "x", expression: "x", typeRef: "string", inputValues: columns.inputValues ?? [] }],
    outputs: [{ id: "Output_0", name: "d", label: "", typeRef: "string", outputValues: columns.outputValues ?? [] }],
    rules: rules.map((rule, n) => ({ id: `Rule_${n}`, ...rule })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
  };
}

test("a table whose cells are distinct strings of 16,408 code units asks no Map or Set about one of them", () => {
  // the issue's table at 60 rules: one string column, each cell a distinct literal of one length
  for (const hitPolicy of ["FIRST", "UNIQUE", "ANY"] as const) {
    const file = fileOf(
      hitPolicy,
      range(60).map((k) => ({ when: [long(k)], then: [`"r${k}"`] })),
    );
    let analysis: ReturnType<typeof analyzeDecision> | undefined;
    assert.deepEqual(
      longKeys(() => (analysis = analyzeDecision(file))),
      {},
      hitPolicy,
    );
    // each literal is a value a test case can draw from, once, in the order the rules test it
    assert.deepEqual(
      analysis!.variables[0]!.literals,
      range(60).map((k) => long(k).slice(1, -1)),
    );
  }
});

test("duplicates and shadowed rules among long cells are named as before, by the number of each distinct entry", () => {
  // a long cell twice, once padded with spaces, a long cell that differs in its last unit, and a rule of any value
  const when = [long(0), ` ${long(0)}  `, long(1), "-", long(0)];
  const file = fileOf(
    "FIRST",
    when.map((entry) => ({ when: [entry], then: ['"r"'] })),
  );
  let findings: string[] = [];
  assert.deepEqual(
    longKeys(() => {
      findings = analyzeDecision(file).findings.map((f) => `${f.code} ${f.ruleAt} ${f.earlierAt}`);
    }),
    {},
  );
  assert.deepEqual(findings, ["duplicate-rule 1 0", "duplicate-rule 4 0"]);
});

test("long literals among a column's input values, and long allowed output values, ask no Map or Set about one either", () => {
  // the outputs are long literals too: two of them allowed (one padded with spaces), one not
  const allowed = [long(0, "b"), `  ${long(1, "b")} `];
  const file = fileOf(
    "COLLECT",
    [long(0, "b"), long(1, "b"), long(2, "b")].map((output, k) => ({ when: [long(k)], then: [output] })),
    { inputValues: range(30).map((k) => long(k, "c")), outputValues: allowed },
  );
  let analysis: ReturnType<typeof analyzeDecision> | undefined;
  assert.deepEqual(
    longKeys(() => (analysis = analyzeDecision(file))),
    {},
  );
  assert.deepEqual(
    analysis!.findings.filter((f) => f.code === "output-value-not-allowed").map((f) => f.ruleAt),
    [2],
  );
  assert.equal(analysis!.variables[0]!.literals.length, 33);
});

test("a decision's text of long runs of name characters, searched for the variables it requires, asks no Map or Set", () => {
  // top's literal is a string of 20 distinct runs of 16,406 name characters and the name `Rabatt`: the mention search
  // read the text into its runs keyed by themselves, a Map.get and a Map.set for each
  const runs = range(20).map((k) => `${"x".repeat(16_400)}${100_000 + k}`);
  const literal = (id: string, variable: string, expression: string, requires: string[] = []): DecisionView => ({
    id,
    name: id,
    variable,
    typeRef: "string",
    kind: "literalExpression",
    inputs: [],
    outputs: [],
    rules: [],
    expression,
    requires: { inputData: [], decisions: requires },
  });
  const decisions = [
    literal("top", "top", `"${runs.join(" ")} Rabatt"`, ["d", "e"]),
    literal("d", "Rabatt", "1"),
    literal("e", "Skonto", "2"),
  ];
  const file: DerivedDecision = {
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: 3, inputData: 0, rules: 0 },
  };
  let unused: string[] = [];
  assert.deepEqual(
    longKeys(() => {
      unused = analyzeDecision(file)
        .findings.filter((f) => f.code === "requirement-unused")
        .map((f) => f.message.slice(0, 40));
    }),
    {},
  );
  assert.deepEqual(unused, ["decision 'top' requires 'e' but never re"]);
});
