/**
 * The engine under the bound of FEEL (feel-size.ts): a decision whose texts the engine would hand feelin over the cap,
 * a name it would bind that is longer than a key may be, or a scenario over the budget is not evaluated. simulateDecision
 * throws DecisionTooLarge before it builds an evaluator, runDecisionTests answers one refusal for the suite, the gate
 * says so as an ERROR, and the test-file use-case refuses to run or record. An instance of the package of its own reads
 * feelin and the engine with their work counted (feelin-counted.ts, engine-counted.ts), so the tests count the work
 * instead of timing it.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import type * as FeelSize from "../feel-size.ts";
import type * as Gate from "../gate.ts";
import type * as Sidecar from "../sidecar.ts";
import type * as Simulate from "../simulate.ts";
import type * as Tests from "../tests.ts";
import type * as EngineCounted from "./engine-counted.ts";
import type * as FeelinCounted from "./feelin-counted.ts";

const COUNTED = "?engine-counted";
const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
const ENGINE = new URL("./engine-counted.ts", import.meta.url).href;
// an instance of the package of its own: each module read with feelin and the engine counted
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith(COUNTED)) return next(specifier, context);
    if (specifier === "feelin") return { url: FEELIN, shortCircuit: true };
    if (specifier === "@emaarco/dmn-js-simulation") return { url: ENGINE, shortCircuit: true };
    if (specifier.startsWith("./")) {
      return { url: `${new URL(specifier, context.parentURL).href}${COUNTED}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const load = async <T>(module: string): Promise<T> =>
  (await import(new URL(`../${module}${COUNTED}`, import.meta.url).href)) as T;
const { simulateDecision } = await load<typeof Simulate>("simulate.ts");
const { runDecisionTests } = await load<typeof Tests>("tests.ts");
const { checkDecision } = await load<typeof Gate>("gate.ts");
const sidecar = await load<typeof Sidecar>("sidecar.ts");
const { DecisionTooLarge, feelPlan, planRefusal } = await load<typeof FeelSize>("feel-size.ts");
const feelin = (await import(FEELIN)) as typeof FeelinCounted;
const engine = (await import(ENGINE)) as typeof EngineCounted;

/** the work of `run`: the evaluators the engine built and the texts feelin parsed */
function work<T>(run: () => T): { result: T; evaluators: number; parses: number } {
  const [evaluators, parses] = [engine.constructed.count, feelin.parsed.length + feelin.parsedUnary.length];
  const result = run();
  return {
    result,
    evaluators: engine.constructed.count - evaluators,
    parses: feelin.parsed.length + feelin.parsedUnary.length - parses,
  };
}

/** the texts the engine evaluated as expressions in `run`, each with the names of the context it was handed */
function evaluations<T>(run: () => T): { result: T; contexts: { text: string; names: string[] }[] } {
  const from = engine.expressions.length;
  const result = run();
  return { result, contexts: engine.expressions.slice(from) };
}

/** `run`'s DecisionTooLarge, with the work done before it */
function refusal(run: () => unknown): { error: FeelSize.DecisionTooLarge; evaluators: number; parses: number } {
  let error: unknown;
  const done = work(() => {
    try {
      run();
    } catch (e) {
      error = e;
    }
  });
  assert.ok(error instanceof DecisionTooLarge, `a DecisionTooLarge, not ${String(error)}`);
  return { error, evaluators: done.evaluators, parses: done.parses };
}

const words = (n: number): string => Array.from({ length: n }, () => "w").join(" ");

/** a file of one decision table `d`, its input `c0` reading `x`, one output `o`, a rule for each cell */
function table(cells: readonly string[], input: { expression?: string; label?: string } = {}): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: [
      {
        id: "Input_0",
        label: input.label ?? "c0",
        expression: input.expression ?? "x",
        typeRef: "string",
        inputValues: [],
      },
    ],
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: cells.map((cell, n) => ({ id: `Rule_${n}`, when: [cell], then: [`"r${n}"`] })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: cells.length },
  };
}

/** a file of one literal decision `d` of `expression`, beside InputData of the variable names `inputs` */
function literal(expression: string, inputs: readonly string[] = []): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "number",
    kind: "literalExpression",
    inputs: [],
    outputs: [],
    rules: [],
    expression,
    requires: { inputData: inputs.map((_, n) => `In_${n}`), decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: inputs.map((variable, n) => ({ id: `In_${n}`, name: null, variable, typeRef: "number" })),
    stats: { decisions: 1, inputData: inputs.length, rules: 0 },
  };
}

const OVER =
  "decision 'd' is not evaluated: rule 'Rule_0', column 'c0' holds 2,001 FEEL tokens, over the bound of 2,000";

test("simulateDecision refuses a cell over the cap before it builds an evaluator or parses a text; one at the cap runs", () => {
  const over = refusal(() => simulateDecision(table([words(2_001)]), { x: "w" }));
  assert.equal(over.error.reason, "feel-too-long");
  assert.equal(over.error.message, OVER);
  assert.deepEqual([over.error.place?.rule, over.error.place?.column], ["Rule_0", "c0"]);
  assert.deepEqual([over.evaluators, over.parses], [0, 0], "no evaluator, and not even the variables' parse");

  const at = work(() => simulateDecision(table([words(2_000)]), { x: "w" }));
  assert.equal(at.evaluators, 1, "the cell of 2,000 tokens is evaluated");
  assert.deepEqual(at.result.decisions[0]?.matchedRules, [], "a name of 2,000 words, which x is not");
});

test("a name the engine binds that is longer than a key may be: refused, with the name cut and counted", () => {
  const label = refusal(() => simulateDecision(table(["1"], { label: "q".repeat(2_001) }), { x: 1 }));
  assert.equal(label.error.reason, "key-too-long");
  assert.equal(
    label.error.message,
    `decision 'd' is not evaluated: the label of input column '${"q".repeat(40)}...' has 2,001 characters, over ` +
      "the bound of 2,000 for a name the engine binds",
  );
  assert.equal(label.evaluators, 0);

  const read = refusal(() => simulateDecision(literal(`${"q".repeat(2_001)} + 1`, ["q".repeat(2_001)]), {}));
  assert.match(read.error.message, /^decision 'd' is not evaluated: the name of the InputData 'q{40}\.\.\.' it reads/);
  assert.equal(read.evaluators, 0);

  // a free variable: no InputData binds it, the engine binds it as one
  const free = refusal(() => simulateDecision(literal(`${"q".repeat(2_001)} + 1`), {}));
  assert.equal(free.error.reason, "key-too-long");
  assert.match(
    free.error.message,
    /^decision 'd' is not evaluated: the name of the input 'q{40}\.\.\.' it reads has 2,001/,
  );
  assert.deepEqual([free.evaluators, free.parses], [0, 1], "the variables' parse finds it, no evaluator");

  // an InputData of a long name no text reads costs nothing and is no refusal (#580)
  const unread = work(() => simulateDecision(literal("1 + 1", ["q".repeat(100_000)]), {}));
  assert.equal(unread.evaluators, 1);
  assert.equal(unread.result.decisions[0]?.value, 2);
});

test("a scenario over the budget of FEEL is refused as a whole: 19 cells of 2,000 tokens", () => {
  const cells = Array.from({ length: 19 }, () => words(2_000));
  const costly = refusal(() => simulateDecision(table(cells), { x: "w" }));
  assert.equal(costly.error.reason, "feel-too-costly");
  assert.equal(
    costly.error.message,
    "the decisions are not evaluated: one scenario takes 1,559,736 steps of FEEL, over the bound of 1,500,000",
  );
  assert.deepEqual([costly.evaluators, costly.parses], [0, 0]);
  assert.equal(work(() => simulateDecision(table(cells.slice(1)), { x: "w" })).evaluators, 1, "18 run");
});

test("runDecisionTests answers one refusal for the suite, never a failed case for each", () => {
  const cases = [
    { name: "one", given: { x: "a" }, expect: { value: "r0" } },
    { name: "two", given: { x: "b" } },
    { name: "three", given: { x: "c" } },
  ];
  const run = work(() => runDecisionTests(table([words(2_001)]), { cases }));
  assert.deepEqual(run.result, {
    decision: "d",
    cases: [],
    passed: 0,
    failed: 0,
    pending: 0,
    coverage: [],
    uncoveredRules: [],
    ok: false,
    refused: { reason: "feel-too-long", message: OVER },
  });
  assert.deepEqual([run.evaluators, run.parses], [0, 0]);
  const none = runDecisionTests(table([words(2_001)]), { cases: [] });
  assert.equal(none.refused, undefined, "a suite of no case evaluates nothing, so nothing is refused");
  assert.equal(none.ok, true);
});

/** the DMN text of `table`'s file with one rule of `cell` */
const dmn = (cell: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_d" name="D" namespace="http://example.org/d">
  <decision id="d" name="D">
    <decisionTable id="DT_d" hitPolicy="FIRST">
      <input id="Input_0" label="c0">
        <inputExpression id="IE_0" typeRef="string"><text>x</text></inputExpression>
      </input>
      <output id="Output_1" name="o" typeRef="string" />
      <rule id="Rule_0">
        <inputEntry id="e1"><text>${cell}</text></inputEntry>
        <outputEntry id="e2"><text>"r0"</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;
const TESTS =
  "cases:\n  - name: one\n    given: { x: a }\n    expect: { value: r0 }\n  - name: two\n    given: { x: b }\n";

test("the gate: decision/tests-not-run, an ERROR on the test file, and no case counted as run or failed", () => {
  const gate = work(() => checkDecision("p/d.dmn", dmn(words(2_001)), TESTS));
  assert.equal(gate.evaluators, 0);
  assert.deepEqual(
    gate.result.findings.map((f) => [f.severity, f.ruleId, f.file]),
    [
      ["WARN", "decision/feel-too-long", "p/d.dmn"],
      ["ERROR", "decision/tests-not-run", "p/d.tests.yaml"],
    ],
  );
  assert.equal(gate.result.findings[1]?.message, `2 test cases not run: ${OVER}`);
  assert.deepEqual([gate.result.cases, gate.result.failedCases, gate.result.notRun], [0, 0, 2]);

  const fine = checkDecision("p/d.dmn", dmn('"a"'), TESTS);
  assert.deepEqual(
    fine.findings.map((f) => f.ruleId),
    ["decision/test-pending"],
  );
  assert.deepEqual([fine.cases, fine.notRun], [2, undefined]);
});

/** a store of the test file `raw` at p/d.tests.yaml, which records what it is asked to write */
function store(raw: string) {
  const written: string[] = [];
  const files = new Map([["p/d.tests.yaml", raw]]);
  const tests: Sidecar.DecisionTestsStore<never> = {
    async read(path) {
      const text = files.get(path);
      return text === undefined ? undefined : { raw: text, baseVersion: "v1" };
    },
    async create(path, text) {
      written.push(path);
      files.set(path, text);
      return { baseVersion: "v1" };
    },
    async replace(path, text) {
      written.push(path);
      files.set(path, text);
      return { ok: true, baseVersion: "v2" };
    },
  };
  return { tests, written };
}

test("the test-file use-case: a run and a record are refused with the sentence, a plain save is written", async () => {
  const view = table([words(2_001)]);
  const { tests, written } = store(TESTS);
  await assert.rejects(sidecar.runTestsFor(tests, "p/d.dmn", view), (e: unknown) => {
    assert.ok(e instanceof sidecar.DecisionTestsError);
    assert.equal(e.code, "decision-tests/not-run");
    assert.equal(e.message, `2 test cases not run: ${OVER}`);
    return true;
  });
  const suite = { cases: [{ name: "two", given: { x: "b" } }] };
  await assert.rejects(
    sidecar.saveTestsFor(tests, "p/d.dmn", view, suite, { baseVersion: "v1", record: true }),
    (e: unknown) => {
      assert.ok(e instanceof sidecar.DecisionTestsError);
      assert.equal(e.code, "decision-tests/not-run");
      assert.equal(e.message, `the test cases are not run, so none is recorded: ${OVER}`);
      return true;
    },
  );
  assert.deepEqual(written, [], "nothing written");
  const saved = await sidecar.saveTestsFor(tests, "p/d.dmn", view, suite, { baseVersion: "v1" });
  assert.ok("outcome" in saved);
  assert.equal(saved.outcome.refused?.message, OVER, "saved, and the answer says its cases do not run");
  assert.deepEqual(written, ["p/d.tests.yaml"]);
});

test("an output cell is bound the names it reads: 400 labels it does not read cost nothing, 200 it reads are refused", () => {
  // 400 labels of 1,999 characters, bound for every output cell, took 69 seconds and 2 GB a scenario (#576 review)
  const view = table(["-"]);
  const [decision] = view.decisions;
  const inputs = Array.from({ length: 400 }, (_, i) => ({
    id: `Input_${i}`,
    label: `L${i}`.padEnd(1_999, "a"),
    expression: `x${i}`,
    typeRef: "number",
    inputValues: [],
  }));
  const many = (then: (i: number) => string, rules: number): DerivedDecision => ({
    ...view,
    decisions: [
      {
        ...decision!,
        inputs,
        rules: Array.from({ length: rules }, (_, r) => ({
          id: `Rule_${r}`,
          when: inputs.map(() => "-"),
          then: [then(r)],
        })),
      },
    ],
  });
  const scenario = Object.fromEntries(inputs.map((_, i) => [`x${i}`, i]));
  const { result, contexts } = evaluations(() =>
    simulateDecision(
      many(() => "x0 + 1", 100),
      scenario,
    ),
  );
  assert.equal(result.decisions[0]?.matchedRules.length, 100);
  assert.deepEqual(new Set(contexts.filter((c) => c.text === "x0 + 1").map((c) => c.names.join())), new Set(["x0"]));
  const costly = refusal(() =>
    simulateDecision(
      many((r) => inputs[r]!.label, 200),
      scenario,
    ),
  );
  assert.equal(costly.error.reason, "feel-too-costly");
  assert.equal(costly.evaluators, 0);
});

/**
 * a wide table `d` of `columns` number inputs, labels of some 32 characters of words and camelCase expressions, and
 * `rules` UNIQUE rules: the first column tells the rules apart (rule r tests `r`), the others test `-`, `< 512` or
 * `[12..85]`; `outputs` outputs of constants, but rule 7's last, which reads the first input by its expression
 */
function wide(columns: number, rules: number, outputs: number): DerivedDecision {
  const words = ["applicant", "monthly", "net", "income", "credit", "score", "region", "segment", "contract"];
  const inputs = Array.from({ length: columns }, (_, c) => {
    let label = "";
    for (let k = c; label.length < 30; k = Math.floor(k / 2) + 3)
      label += `${label ? " " : ""}${words[k % words.length]}`;
    label = `${label.slice(0, 30).trim()} ${c}`;
    const expression = label.split(" ").map((w, k) => (k === 0 ? w : `${w[0]!.toUpperCase()}${w.slice(1)}`));
    return { id: `Input_${c}`, label, expression: expression.join(""), typeRef: "number", inputValues: [] };
  });
  const cells = ["-", "-", "< 512", "[12..85]"];
  const view = table([]);
  return {
    ...view,
    decisions: [
      {
        ...view.decisions[0]!,
        hitPolicy: "UNIQUE",
        inputs,
        outputs: Array.from({ length: outputs }, (_, o) => ({
          id: `Output_${o}`,
          name: `result${o}`,
          label: `result${o}`,
          typeRef: o === 0 ? "string" : "number",
          outputValues: [],
        })),
        rules: Array.from({ length: rules }, (_, r) => ({
          id: `Rule_${r}`,
          when: inputs.map((_, c) => (c === 0 ? `${r}` : cells[(r * 7 + c * 3) % cells.length]!)),
          then: Array.from({ length: outputs }, (_, o) =>
            r === 7 && o === outputs - 1 ? `${inputs[0]!.expression} + 1` : o === 0 ? `"approve"` : `${r % 100}`,
          ),
        })),
      },
    ],
  };
}

test("a wide table whose rules match one at a time is evaluated: each output cell in the names it reads (#576 review 2)", () => {
  // 40 inputs, 1,000 rules and 3 outputs: main ran a scenario in some 100 ms, and the plan weighed every output cell
  // in the 80 names of every input's expression and label (1,648,649 steps), which the engine handed feelin for each
  const view = wide(40, 1_000, 3);
  const plan = feelPlan(view);
  assert.equal(planRefusal(plan), undefined, `${plan.steps} steps`);
  const scenario = Object.fromEntries(
    view.decisions[0]!.inputs.map((input, c) => [input.expression, c === 0 ? 7 : 25]),
  );
  const { result, contexts } = evaluations(() => simulateDecision(view, scenario));
  assert.deepEqual(result.decisions[0]?.matchedRules, ["Rule_7"]);
  assert.deepEqual(result.decisions[0]?.outputs, [{ result0: "approve", result1: 7, result2: 8 }]);
  // the output cells of the rule that matched, each in the names its text reads: none, or the input it reads
  assert.deepEqual(
    contexts.filter((c) => c.text.startsWith('"') || /^\d|\+ 1$/.test(c.text)).map((c) => c.names),
    [[], [], [view.decisions[0]!.inputs[0]!.expression]],
  );
});
