/**
 * The analysis under the bound of FEEL (feel-size.ts): a text over the cap is not handed to feelin and says so
 * (`feel-too-long`), and the texts of a file share FEEL_BUDGET steps, past which none is parsed (one `feel-unchecked`).
 * An instance of analyze.ts of its own reads feelin with each parse counted (feelin-counted.ts), so the tests count
 * the parses instead of timing them.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";

import type * as Analyze from "../analyze.ts";
import * as feelSize from "../feel-size.ts";
import type * as FeelinCounted from "./feelin-counted.ts";

const COUNTED = "?feel-counted";
const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
// an instance of the package of its own: analyze.ts and what it imports, each read with feelin counted
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith(COUNTED)) return next(specifier, context);
    if (specifier === "feelin") return { url: FEELIN, shortCircuit: true };
    if (specifier.startsWith("./")) {
      return { url: `${new URL(specifier, context.parentURL).href}${COUNTED}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { analyzeDecision } = (await import(new URL(`../analyze.ts${COUNTED}`, import.meta.url).href)) as typeof Analyze;
const feelin = (await import(FEELIN)) as typeof FeelinCounted;

/** the parses of `work`: unary tests and expressions */
function parses<T>(work: () => T): { result: T; unary: number; expressions: number; evaluated: number } {
  const [unary, expressions, evaluated] = [feelin.parsedUnary.length, feelin.parsed.length, feelin.evaluated.length];
  const result = work();
  return {
    result,
    unary: feelin.parsedUnary.length - unary,
    expressions: feelin.parsed.length - expressions,
    evaluated: feelin.evaluated.length - evaluated,
  };
}

/** a file of one decision table `d`, its inputs `c0`... reading `x`..., one output `o` */
function table(
  hitPolicy: HitPolicy,
  rules: readonly { when: string[]; then?: string[] }[],
  inputs: readonly { expression: string; label?: string }[] = [{ expression: "x" }],
): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: inputs.map((input, n) => ({
      id: `Input_${n}`,
      label: input.label ?? `c${n}`,
      expression: input.expression,
      typeRef: "number",
      inputValues: [],
    })),
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: rules.map((r, n) => ({ id: `Rule_${n}`, when: r.when, then: r.then ?? [`"r${n}"`] })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
  };
}

const words = (n: number): string => Array.from({ length: n }, () => "w").join(" ");
const codes = (analysis: Analyze.DecisionAnalysis): [string, string, string | undefined][] =>
  analysis.findings.map((f) => [f.severity, f.code, f.rule]);

test("a cell over the cap is never parsed and says so, without quoting it; one at the cap is parsed", () => {
  const over = parses(() => analyzeDecision(table("FIRST", [{ when: [words(2_001)] }])));
  assert.equal(over.unary, 0, "the cell of 2,001 tokens is not parsed");
  assert.deepEqual(codes(over.result), [["WARN", "feel-too-long", "Rule_0"]]);
  const [finding] = over.result.findings;
  assert.equal(
    finding?.message,
    "rule 'Rule_0', column 'c0': the cell holds 2,001 FEEL tokens, over the bound of 2,000, so its " +
      "syntax is not checked and it makes no claim in the overlap check",
  );
  assert.deepEqual([finding?.decision, finding?.ruleAt, finding?.column, finding?.inputAt], ["d", 0, "c0", 0]);
  assert.equal(over.result.ok, true, "a WARN");
  const at = parses(() => analyzeDecision(table("FIRST", [{ when: [words(2_000)] }])));
  assert.equal(at.unary, 1, "the cell of 2,000 tokens is parsed once");
  assert.deepEqual(codes(at.result), [], "and its syntax checked: one name of 2,000 words");
});

test("an output cell, an input expression and a literal expression over the cap: no parse, a WARN each", () => {
  const output = parses(() => analyzeDecision(table("FIRST", [{ when: ["1"], then: [words(2_500)] }])));
  assert.equal(output.expressions, 1, "the input expression `x` alone");
  assert.equal(
    output.result.findings[0]?.message,
    "rule 'Rule_0', output 'o': the cell holds 2,500 FEEL tokens, over the bound of 2,000, so its " +
      "syntax is not checked and its result counts as computed",
  );
  const expression = parses(() => analyzeDecision(table("FIRST", [{ when: ["1"] }], [{ expression: words(3_000) }])));
  assert.equal(expression.expressions, 1, 'the output `"r0"` alone, neither for the variables nor for the syntax');
  assert.deepEqual(codes(expression.result), [["WARN", "feel-too-long", undefined]]);
  assert.equal(
    expression.result.findings[0]?.message,
    "input column 'c0': the expression holds 3,000 FEEL tokens, over the bound of 2,000, so its syntax " +
      "is not checked and the column makes no claim in the overlap check",
  );
  const literal: DerivedDecision = {
    name: null,
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: 0 },
    decisions: [
      {
        id: "lit",
        name: null,
        variable: "lit",
        typeRef: "number",
        kind: "literalExpression",
        inputs: [],
        outputs: [],
        rules: [],
        expression: `${"(".repeat(501)}1${")".repeat(501)}`,
        requires: { inputData: [], decisions: [] },
      },
    ],
  };
  const deep = parses(() => analyzeDecision(literal));
  assert.equal(deep.expressions, 0);
  assert.deepEqual(
    deep.result.findings.map((f) => [f.severity, f.code, f.message]),
    [
      [
        "WARN",
        "feel-too-long",
        "decision 'lit': the literal expression holds brackets nested 501 deep, over the bound of 500, so its " +
          "syntax is not checked",
      ],
    ],
  );
});

test("the texts of a file share 1,500,000 steps: 18 cells of 2,000 tokens are parsed, then one WARN for the rest", () => {
  // the input expression `x` takes 7 steps, each cell of 2,000 tokens 82,005 and each output `"r.."` 7: the cell of
  // the 19th rule passes the bound, and it and every text after it are not parsed
  const rules = Array.from({ length: 25 }, () => ({ when: [words(2_000)] }));
  const { result, unary, expressions } = parses(() => analyzeDecision(table("FIRST", rules)));
  assert.equal(unary, 18);
  assert.equal(expressions, 1 + 18, "the input expression and the outputs of the rules before the stop");
  const unchecked = result.findings.filter((f) => f.code === "feel-unchecked");
  assert.equal(unchecked.length, 1);
  assert.equal(
    unchecked[0]?.message,
    "the FEEL syntax check stopped at rule 'Rule_18', column 'c0' of decision 'd' at its bound of 1,500,000 steps, " +
      "which the texts of the file share: 14 texts are not checked",
  );
  assert.deepEqual(
    [unchecked[0]?.severity, unchecked[0]?.rule, unchecked[0]?.ruleAt, unchecked[0]?.inputAt],
    ["WARN", "Rule_18", 18, 0],
  );
});

test("a broken text charges its recovery: cells of 1,000 broken tokens stop the check after 25 of them", () => {
  // 21,005 steps per cell and 40,000 more for feelin's recovery from its error, where 71 sound ones would be parsed
  const broken = Array.from({ length: 1_000 }, (_, i) => String(i)).join(" ");
  const rules = Array.from({ length: 40 }, () => ({ when: [broken] }));
  const { result, unary } = parses(() => analyzeDecision(table("FIRST", rules)));
  assert.equal(unary, 25);
  assert.equal(result.findings.filter((f) => f.code === "feel-syntax").length, 25);
  const [unchecked] = result.findings.filter((f) => f.code === "feel-unchecked");
  assert.match(
    unchecked?.message ?? "",
    /^the FEEL syntax check stopped at rule 'Rule_24', output 'o' of decision 'd' /,
  );
  assert.match(unchecked?.message ?? "", /: 31 texts are not checked$/);
});

test("100,000 rules of a cell and an output of one token each stay within the bound", () => {
  // no file under the save cap of 8 MB reaches it with texts of one token: 200,000 such texts take 1.4 million steps
  const rules = Array.from({ length: 100_000 }, (_, i) => ({ when: [String(i)], then: [String(i)] }));
  const { result, unary } = parses(() => analyzeDecision(table("FIRST", rules)));
  assert.equal(unary, 100_000);
  assert.deepEqual(codes(result), []);
});

test("a cell over the cap makes no claim in the overlap check, an output over it counts as computed", () => {
  const list = Array.from({ length: 1_500 }, (_, i) => String(i)).join(",");
  const unique = analyzeDecision(table("UNIQUE", [{ when: [list] }, { when: ["1"] }]));
  assert.deepEqual(codes(unique), [["WARN", "feel-too-long", "Rule_0"]], "no overlap of 1 is claimed");
  // under ANY, rules overlap only where their results differ: one computed may agree
  const long = `"${"a".repeat(10)}" + ${words(2_100).replaceAll(" ", " + ")}`;
  const any = (first: string): Analyze.DecisionAnalysis =>
    analyzeDecision(
      table("ANY", [
        { when: ["1"], then: [first] },
        { when: ["[0..2]"], then: ['"b"'] },
      ]),
    );
  assert.deepEqual(codes(any('"a"')), [["WARN", "rules-overlap", "Rule_1"]], "two literals that differ");
  assert.deepEqual(codes(any(long)), [["WARN", "feel-too-long", "Rule_0"]]);
  // a column whose expression is not read makes no claim, as one that does not parse: read, `1` overlaps `-`
  const rules = [{ when: ["1", "1"] }, { when: ["1", "-"] }];
  assert.deepEqual(codes(analyzeDecision(table("UNIQUE", rules, [{ expression: "x" }, { expression: "y" }]))), [
    ["WARN", "rules-overlap", "Rule_1"],
  ]);
  const column = analyzeDecision(table("UNIQUE", rules, [{ expression: "x" }, { expression: words(2_001) }]));
  assert.deepEqual(codes(column), [["WARN", "feel-too-long", undefined]]);
});

test("a literal expression over the cap reads the InputData it names: no requirement is unused, nothing evaluated", () => {
  const view: DerivedDecision = {
    name: null,
    inputData: [{ id: "kunde", name: "Kunde", variable: "Kunde", typeRef: "string" }],
    stats: { decisions: 1, inputData: 1, rules: 0 },
    decisions: [
      {
        id: "d",
        name: null,
        variable: "d",
        typeRef: "number",
        kind: "literalExpression",
        inputs: [],
        outputs: [],
        rules: [],
        expression: `if Kunde = "a" then ${words(2_100).replaceAll(" ", " + ")} else 0`,
        requires: { inputData: ["kunde"], decisions: [] },
      },
    ],
  };
  const { result, expressions, evaluated } = parses(() => analyzeDecision(view));
  assert.deepEqual([expressions, evaluated], [0, 0]);
  assert.deepEqual(codes(result), [["WARN", "feel-too-long", undefined]], "and no requirement-unused");
  assert.deepEqual(
    result.variables.map((v) => v.name),
    ["Kunde"],
  );
});

test("an input's label or expression longer than the engine binds as a name is a WARN", () => {
  const label = analyzeDecision(table("FIRST", [{ when: ["1"] }], [{ expression: "x", label: "L".repeat(2_001) }]));
  assert.deepEqual(codes(label), [["WARN", "feel-too-long", undefined]]);
  assert.equal(
    label.findings[0]?.message,
    `input column '${"L".repeat(40)}...': its label has 2,001 characters, over the bound of 2,000 for a name the ` +
      "engine binds, so the engine does not evaluate the decision",
  );
  assert.equal(label.findings[0]?.column, undefined, "a long label is in no field");
  const at = analyzeDecision(table("FIRST", [{ when: ["1"] }], [{ expression: "x", label: "L".repeat(2_000) }]));
  assert.deepEqual(codes(at), []);
  const expression = analyzeDecision(table("FIRST", [{ when: ["1"] }], [{ expression: `"${"e".repeat(2_000)}"` }]));
  assert.match(expression.findings[0]?.message ?? "", /^input column 'c0': its expression has 2,002 characters/);
});

test("the names a text defines count against the file's steps: a key of 20,000 characters is parsed once, not twice", () => {
  // feelin indexes every prefix of a key: `{"a...": 1}` of 128,000 characters ran the analysis out of memory
  const key = `{"${"a".repeat(20_000)}": 1}`;
  const { result, expressions } = parses(() =>
    analyzeDecision(
      table("FIRST", [
        { when: ["1"], then: [key] },
        { when: ["2"], then: [key] },
      ]),
    ),
  );
  assert.equal(expressions, 1 + 1, "the input expression and the first output");
  assert.deepEqual(
    result.findings.map((f) => f.code),
    ["feel-unchecked"],
  );
});

test("a literal expression the variables and the syntax check both read is parsed and charged once (#576 review 2)", () => {
  // a context of 300 entries whose keys hold 70 characters: some 820,000 steps, over half the file's bound. Read for
  // the variables and again for the syntax, it was charged twice and its syntax went unchecked: a broken one passed
  const key = (i: number): string => `${"monthly net income of the applicant after tax ".repeat(2).slice(0, 66)}${i}`;
  const entries = Array.from({ length: 300 }, (_, i) => `"${key(i)}": ${i}`);
  const literal = (text: string): DerivedDecision => ({
    name: null,
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: 0 },
    decisions: [
      {
        id: "summary",
        name: null,
        variable: "summary",
        typeRef: "Any",
        kind: "literalExpression",
        inputs: [],
        outputs: [],
        rules: [],
        expression: text,
        requires: { inputData: [], decisions: [] },
      },
    ],
  });
  const sound = `{${entries.join(",\n")}}`;
  const broken = `{${[...entries.slice(0, -1), `"${key(299)}": 1 * ,`].join(",\n")}}`;
  for (const text of [sound, broken]) {
    const size = feelSize.feelTokens(text);
    assert.equal(feelSize.isTooLarge(size), false);
    assert.ok(feelSize.textSteps(size) > feelSize.FEEL_BUDGET / 2, `${feelSize.textSteps(size)} steps`);
  }
  const clean = parses(() => analyzeDecision(literal(sound)));
  assert.deepEqual([clean.expressions, codes(clean.result)], [1, []]);
  const { result, expressions } = parses(() => analyzeDecision(literal(broken)));
  assert.equal(expressions, 1, "one parse for the variables and the syntax check");
  assert.deepEqual(codes(result), [["ERROR", "feel-syntax", undefined]]);
});
