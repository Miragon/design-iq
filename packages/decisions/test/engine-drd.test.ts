/**
 * evaluateDrd's own loop over a DRD (engine.ts) against the engine's: each decision is
 * handed the names of the context its FEEL could read (context-names.ts), not every
 * InputData and every result so far, and gives the result the engine's own evaluate gives,
 * on the repository's models, on targeted cases and on random DRDs from a seed.
 *
 * DESIGNIQ_DRD_FUZZ=<DRDs per seed> runs the random DRDs longer (about 15 CPU minutes at
 * 10,000): worth it on every release of @emaarco/dmn-js-simulation or feelin.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";
import { DecisionRequirementsDiagramEvaluator } from "@emaarco/dmn-js-simulation";

import { analyzeDecision } from "../analyze.ts";
import { type EngineDrdDecision, type EngineDrdModel, evaluateDrd, type RawValue } from "../engine.ts";
import { decisionVariables, toDrdModel } from "../model.ts";
import { simulateDecision } from "../simulate.ts";
import { fastestCpuMs } from "./cpu-time.ts";
import * as fixtures from "./fixtures.ts";
import { randomDrds, resultText, upstreamDrd } from "./random-drd.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** the context entries the engine's evaluation of one decision is handed, counted for each call */
function countContexts<T>(work: () => T): { result: T; calls: number; entries: number[] } {
  const prototype = DecisionRequirementsDiagramEvaluator.prototype as unknown as {
    evaluateDecision: (decision: unknown, context: object) => unknown;
  };
  const original = prototype.evaluateDecision;
  const entries: number[] = [];
  prototype.evaluateDecision = function (this: unknown, decision: unknown, context: object) {
    entries.push(Object.keys(context).length);
    return original.call(this, decision, context);
  };
  try {
    const result = work();
    return { result, calls: entries.length, entries };
  } finally {
    prototype.evaluateDecision = original;
  }
}

/** evaluateDrd and the engine's own evaluate give the same result, every value told apart (resultText) */
function assertSame(model: EngineDrdModel, values: Record<string, RawValue>, what: string): void {
  let ours: string;
  let theirs: string;
  try {
    ours = resultText(evaluateDrd(model, values));
  } catch (e) {
    ours = `throws ${(e as Error).message}`;
  }
  try {
    theirs = resultText(upstreamDrd(model, values));
  } catch (e) {
    theirs = `throws ${(e as Error).message}`;
  }
  assert.equal(ours, theirs, what);
}

/** a scenario's values by the variable ids evaluateDrd takes them under, and the model with its types */
function engineInputs(view: DerivedDecision, scenario: Record<string, RawValue>) {
  const values: Record<string, RawValue> = {};
  for (const variable of decisionVariables(view)) {
    if (scenario[variable.name] !== undefined) values[variable.id] = scenario[variable.name];
  }
  return { model: toDrdModel(view, values), values };
}

const literal = (id: string, expression: string, variableName = id, requires: string[] = []): EngineDrdDecision => ({
  id,
  name: id,
  variableName,
  requiredDecisionIds: requires,
  requiredInputIds: [],
  logic: { kind: "literalExpression", expression },
});
const inputData = (id: string, name: string, typeRef = "") => ({ id, name, label: name, typeRef });

test("each decision is handed the names its FEEL reads: 2,000 literal decisions reading x, 2,000 entries", () => {
  // the engine hands each decision every InputData and every result before it: 2,001,000 entries, and feelin's cost
  // grows with them (2,500 such decisions took 8 to 14 seconds per scenario, 10,000 more than two minutes)
  const n = 2_000;
  const decisions: DecisionView[] = Array.from({ length: n }, (_, i) => ({
    id: `d${i}`,
    name: `d${i}`,
    variable: `d${i}`,
    typeRef: "number",
    kind: "literalExpression",
    inputs: [],
    outputs: [],
    rules: [],
    expression: "x",
    requires: { inputData: [], decisions: [] },
  }));
  const view: DerivedDecision = {
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: n, inputData: 0, rules: 0 },
  };
  const { result, calls, entries } = countContexts(() => simulateDecision(view, { x: 1 }));
  assert.equal(calls, n);
  assert.equal(result.decisions.length, n);
  assert.ok(result.decisions.every((d) => d.value === 1));
  const total = entries.reduce((sum, e) => sum + e, 0);
  assert.ok(total <= 2 * n, `${total} context entries for ${n} decisions`);
});

test("a chain of 500 tables reading x, the decision before and an InputData: at most 3 names each", () => {
  const n = 500;
  const step = (i: number): string => `step_${String(i).padStart(4, "0")}`;
  const decisions: EngineDrdDecision[] = Array.from({ length: n }, (_, i) => ({
    id: step(i),
    name: step(i),
    variableName: step(i),
    requiredDecisionIds: i === 0 ? [] : [step(i - 1)],
    requiredInputIds: ["risk"],
    logic: {
      kind: "decisionTable",
      model: {
        decisionId: step(i),
        decisionName: step(i),
        hitPolicy: "FIRST",
        inputs: ["x", i === 0 ? "x" : step(i - 1), "risk score"].map((expression, c) => ({
          id: `${step(i)}_${c}`,
          label: expression,
          expression,
          typeRef: "number",
          options: [],
        })),
        outputs: [{ id: `${step(i)}_out`, name: "out", label: "out", typeRef: "number", priorityValues: [] }],
        rules: [
          { id: "big", inputEntries: ["> 5", "-", "-"], outputEntries: ["x + 1"] },
          { id: "else", inputEntries: ["-", "-", "-"], outputEntries: ["x"] },
        ],
      },
    },
  }));
  const model: EngineDrdModel = {
    inputData: [inputData("x", "x", "number"), inputData("risk", "risk score", "number")],
    decisions,
  };
  const values = { x: 7, risk: 2 };
  const { result, entries } = countContexts(() => evaluateDrd(model, values));
  assert.equal(entries.length, n);
  assert.ok(Math.max(...entries) <= 3, `up to ${Math.max(...entries)} names for one decision`);
  assert.equal(result.results[step(n - 1)]!.value, 8);
  assertSame(model, values, "the chain");
});

/** the entries set on any Map while `work` runs: the index of names (context-names.ts) sets one for each unit of a piece */
function countMapSets<T>(work: () => T): { result: T; sets: number } {
  const original = Map.prototype.set;
  let sets = 0;
  Map.prototype.set = function <K, V>(this: Map<K, V>, key: K, value: V) {
    sets++;
    return original.call(this, key, value) as Map<K, V>;
  };
  try {
    return { result: work(), sets };
  } finally {
    Map.prototype.set = original;
  }
}

test("a name no text of the DRD is long enough to spell costs nothing: an InputData and a last decision of 100,000 characters", () => {
  // the index of the names was built for every scenario over every name: 100,000 characters took about 2 seconds of
  // CPU and 370 MB for each scenario, where the engine never reads them
  const long = "q".repeat(100_000);
  const model: EngineDrdModel = {
    inputData: [inputData("x", "x", "number"), inputData("unread", long, "number")],
    decisions: [literal("d", "x * 2"), literal("last", "d + 1", `${long}z`, ["d"])],
  };
  const { result, sets } = countMapSets(() => evaluateDrd(model, { x: 2 }));
  assert.equal(result.results.last?.value, 5);
  assert.ok(sets < 1_000, `${sets} map entries set for one scenario of 2 decisions`);
  assertSame(model, { x: 2 }, "an unread InputData and a last decision of a long name");
  // given, the name is a key of the context: the engine's walk hands it to every decision, and feelin indexes each of
  // its prefixes (lezer-feel's getPrefixes) until the heap runs out. No decision here can read it
  const given = countMapSets(() => evaluateDrd(model, { x: 2, unread: 7 }));
  assert.equal(given.result.results.last?.value, 5);
  assert.ok(given.sets < 1_000, `${given.sets} map entries set with the long InputData given`);
});

test("a name is handed to no text shorter than its pieces together: `a b a b ...` of 1,000 pieces and `abs(x)`", () => {
  // each piece of the name occurs in `abs(x)`, but feelin reads a name from tokens of the text, one for each of its
  // pieces: the engine's walk handed it to every decision, and feelin indexed each of its 1,000 prefixes
  const repeated = Array.from({ length: 1_000 }, (_, i) => (i % 2 ? "b" : "a")).join(" ");
  const model: EngineDrdModel = {
    inputData: [inputData("x", "x", "number")],
    decisions: [literal("r", "1", repeated), literal("d", "abs(x)", "d", ["r"])],
  };
  const { result, entries } = countContexts(() => evaluateDrd(model, { x: -3 }));
  assert.equal(result.results.d?.value, 3);
  assert.deepEqual(entries, [0, 1], "`r` reads nothing, `d` only x");
  assertSame(model, { x: -3 }, "a name of repeated pieces");
});

test("a name `__proto__` keeps the walk linear: 2,000 literal decisions reading x beside it, 2,000 entries", () => {
  // a name `__proto__` sent the whole DRD to the engine's walk, every result so far to every decision (5,000 such
  // decisions took 29 seconds); the per-decision context now takes the context's prototype instead
  const n = 2_000;
  const model: EngineDrdModel = {
    inputData: [inputData("x", "x", "number"), inputData("p", "__proto__", "number")],
    decisions: Array.from({ length: n }, (_, i) => literal(`d${i}`, "x")),
  };
  const { result, calls, entries } = countContexts(() => evaluateDrd(model, { x: 1 }));
  assert.equal(calls, n);
  assert.ok(Object.values(result.results).every((r) => r.value === 1));
  const total = entries.reduce((sum, e) => sum + e, 0);
  assert.ok(total <= 2 * n, `${total} context entries for ${n} decisions`);
});

test("names the engine reads in its own ways give its results", () => {
  // `value`: what the engine gives decision `at` (default `d`), where a context cut to the names a text spells would
  // give another
  const cases: Array<{
    what: string;
    model: EngineDrdModel;
    values: Record<string, RawValue>;
    at?: string;
    value?: unknown;
  }> = [
    {
      // feelin's PositiveUnaryTest compares with the context's `?`, which the text does not spell
      what: "an InputData `?` read by `x in (true)`",
      model: {
        inputData: [inputData("x", "x", "boolean"), inputData("q", "?", "boolean")],
        decisions: [literal("d", "x in (true)")],
      },
      values: { x: true, q: false },
      value: false,
    },
    {
      // a name that starts with `date and time` makes parseName read on past the literal after a name `date`
      what: "InputData `date` and `date and time x` around `date and time(...)`",
      model: {
        inputData: [inputData("a", "date", "boolean"), inputData("b", "date and time x", "number")],
        decisions: [literal("d", 'date and time("2020-01-01T00:00:00")')],
      },
      values: { a: true, b: 5 },
      value: null,
    },
    {
      what: "`a-b` read as `a - b`",
      model: { inputData: [inputData("i", "a-b", "number")], decisions: [literal("d", "a - b + 1")] },
      values: { i: 4 },
      value: 5,
    },
    ...["customer   age", "customer age", "customer\tage"].map((text) => ({
      what: `\`customer age\` read as ${JSON.stringify(text)}`,
      model: { inputData: [inputData("i", "customer age", "number")], decisions: [literal("d", `${text} * 2`)] },
      values: { i: 21 },
    })),
    {
      what: "an InputData read without a requirement",
      model: { inputData: [inputData("i", "amount", "number")], decisions: [literal("d", "amount * 2")] },
      values: { i: 21 },
      value: 42,
    },
    {
      what: "a decision read without a requirement, before and after it in the file",
      model: {
        inputData: [],
        decisions: [literal("late", "base * 3", "late"), literal("base", "5", "base"), literal("total", "base * 2")],
      },
      values: {},
    },
    {
      what: "an InputData named like a builtin, called",
      model: {
        inputData: [inputData("s", "sum", "number"), inputData("x", "x", "number")],
        decisions: [literal("d", "sum([x, 1])")],
      },
      values: { s: 3, x: 1 },
    },
    {
      what: "names that read as numbers, and their order",
      model: {
        inputData: [inputData("b", "42", "number"), inputData("a", "1", "number"), inputData("c", "x", "number")],
        decisions: [literal("d", "{a: x}"), literal("e", "x + 1", "1")],
      },
      values: { a: 1, b: 2, c: 3 },
    },
    {
      what: "a function a decision makes, called by the next",
      model: {
        inputData: [inputData("x", "x", "number")],
        decisions: [literal("f", "function(z) z + x", "f"), literal("g", "f(2)", "g", ["f"])],
      },
      values: { x: 10 },
      at: "g",
      value: 12,
    },
    ...[
      "for i in 1..3 return i + x",
      "some v in [x] satisfies v > 1",
      "[x, 2, 3][item > 1]",
      "{p: x, q: p + 1}.q",
      "if x > 5 then customer else amount",
    ].map((expression) => ({
      what: `\`${expression}\` reading outer names`,
      model: {
        inputData: [
          inputData("x", "x", "number"),
          inputData("c", "customer", "string"),
          inputData("a", "amount", "number"),
        ],
        decisions: [literal("d", expression)],
      },
      values: { x: 7, c: "stamm", a: 3 },
    })),
    {
      what: "duplicate ids, a cycle and a missing required decision",
      model: {
        inputData: [inputData("x", "x", "number")],
        decisions: [
          literal("d", "x + 1", "one"),
          literal("d", "x + 2", "two"),
          literal("c1", "c2 + 1", "c1", ["c2"]),
          literal("c2", "c1 + 1", "c2", ["c1"]),
          literal("m", "x", "m", ["gone"]),
          literal("after", "one + two", "after", ["d"]),
        ],
      },
      values: { x: 1 },
    },
    {
      what: "`__proto__` as a name",
      model: { inputData: [inputData("p", "__proto__", "number")], decisions: [literal("d", "__proto__ + 1")] },
      values: { p: 1 },
    },
    // an assignment to `__proto__` sets the context's prototype where the value is an object: a date, a context
    {
      what: "an InputData `__proto__` given a date, and names after it",
      model: {
        inputData: [inputData("p", "__proto__", "date"), inputData("x", "x", "number"), inputData("y", "year")],
        decisions: [literal("d", "x + 1"), literal("e", "__proto__"), literal("f", "year")],
      },
      values: { p: "2020-01-01", x: 1, y: "1999" },
    },
    {
      what: "a decision `__proto__` that gives a context, read by the decisions after it",
      model: {
        inputData: [inputData("x", "x", "number")],
        decisions: [
          literal("p", "{a: 5, year: 1, x: 9}", "__proto__"),
          literal("d", "a + x", "d", ["p"]),
          literal("e", "x + 1", "year", ["p"]),
          literal("f", "year + a", "f", ["e"]),
        ],
      },
      values: { x: 1 },
    },
    {
      what: "a decision `__proto__` that gives a date, and a decision `year` after it",
      model: {
        inputData: [inputData("x", "x", "number")],
        decisions: [
          literal("p", 'date("2020-01-01")', "__proto__"),
          literal("e", "x + 1", "year", ["p"]),
          literal("f", "year", "f", ["e"]),
        ],
      },
      values: { x: 1 },
    },
  ];
  for (const { what, model, values, at = "d", value } of cases) {
    assertSame(model, values, what);
    if (value !== undefined) assert.deepEqual(evaluateDrd(model, values).results[at]?.value ?? null, value, what);
  }
});

test("the engine's order and its skips: a hub, a chain, cycles, duplicate and dangling ids", () => {
  const none = (id: string, requires: string[] = []): EngineDrdDecision => ({
    ...literal(id, "1"),
    requiredDecisionIds: requires,
    logic: { kind: "none" },
  });
  const shapes: Record<string, EngineDrdDecision[]> = {
    hub: Array.from({ length: 30 }, (_, i) =>
      i === 0 ? literal("d0", "1") : literal(`d${i}`, "d0 + 1", `v${i}`, ["d0"]),
    ),
    chain: Array.from({ length: 30 }, (_, i) =>
      literal(`d${i}`, i === 0 ? "1" : `d${i - 1} + 1`, `d${i}`, i ? [`d${i - 1}`] : []),
    ),
    reversed: Array.from({ length: 30 }, (_, i) =>
      literal(`d${i}`, `d${i + 1} + 1`, `d${i}`, i < 29 ? [`d${i + 1}`] : []),
    ),
    cycles: [
      literal("a", "b", "a", ["b"]),
      literal("b", "a", "b", ["a"]),
      literal("c", "1", "c", ["c"]),
      literal("e", "2"),
      literal("f", "a", "f", ["a", "e"]),
    ],
    duplicates: [
      literal("d", "1"),
      literal("x", "d", "x", ["d"]),
      literal("d", "2", "d", ["y"]),
      literal("y", "3", "y"),
    ],
    dangling: [
      literal("a", "1", "a", ["nowhere", "a2"]),
      literal("a2", "2", "a2", ["nowhere"]),
      none("n"),
      literal("m", "n", "m", ["n"]),
    ],
  };
  for (const [what, decisions] of Object.entries(shapes)) assertSame({ inputData: [], decisions }, {}, what);
});

test("the order stays linear: a hub of 40,000 decisions", () => {
  // the engine copies the hub's list of dependents for each of them and searches the order for each at the end: its
  // order alone took 6.3 seconds of CPU, the fastest of 3 runs
  const decisions: EngineDrdDecision[] = Array.from({ length: 40_000 }, (_, i) => ({
    id: `d_${i}`,
    name: `d_${i}`,
    variableName: `d_${i}`,
    requiredDecisionIds: i === 0 ? [] : ["d_0"],
    requiredInputIds: [],
    logic: { kind: "none" },
  }));
  const bound = 2_000;
  const { ms, runs } = fastestCpuMs(() => {
    const { order, results } = evaluateDrd({ inputData: [], decisions }, {});
    assert.equal(order.length, 40_000);
    assert.equal(results["d_39999"]?.skipped, true);
  }, bound);
  assert.ok(ms < bound, `${ms} ms of CPU time, the fastest of ${runs} runs; the bound is ${bound} ms`);
});

/** every .dmn of the repository, and the decisions of this package's fixtures */
function repositoryModels(): Array<{ source: string; view: DerivedDecision }> {
  const files: string[] = [];
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".dmn")) files.push(path);
    }
  };
  for (const top of ["apps", "packages", "process-documentation"]) walk(join(ROOT, top));
  const models = files.map((path) => ({
    source: path.slice(ROOT.length + 1),
    view: fixtures.view(readFileSync(path, "utf8")),
  }));
  for (const [name, xml] of Object.entries(fixtures)) {
    if (typeof xml === "string") models.push({ source: `test/fixtures.ts ${name}`, view: fixtures.view(xml) });
  }
  return models;
}

test("the repository's models give the engine's results, scenario by scenario", () => {
  const models = repositoryModels();
  assert.ok(models.length >= 20, `${models.length} models`);
  let seed = 42;
  const next = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed / 0x80000000);
  let scenarios = 0;
  for (const { source, view } of models) {
    const variables = decisionVariables(view);
    const profiles = new Map(analyzeDecision(view).variables.map((p) => [p.name, p]));
    const candidates = new Map(
      variables.map((v) => {
        const profile = profiles.get(v.name);
        const values: RawValue[] = [
          null,
          undefined,
          "",
          "abc",
          0,
          1,
          -1,
          100,
          1000.5,
          true,
          false,
          "true",
          "2024-03-01",
        ];
        for (const text of profile?.literals ?? []) values.push(text);
        for (const b of profile?.boundaries ?? []) values.push(b, b - 1, b + 1, String(b));
        return [v.name, values];
      }),
    );
    for (let i = 0; i < 25; i++) {
      const scenario: Record<string, RawValue> = {};
      for (const v of variables) {
        const list = candidates.get(v.name)!;
        const value = list[Math.floor(next() * list.length)];
        if (value !== undefined) scenario[v.name] = value;
      }
      const { model, values } = engineInputs(view, scenario);
      assertSame(model, values, `${source} ${JSON.stringify(scenario)}`);
      scenarios++;
    }
  }
  assert.ok(scenarios >= 500);
});

const FUZZ = Number(process.env.DESIGNIQ_DRD_FUZZ ?? "") || 0;

for (const { seed, tricky } of [
  { seed: 101, tricky: false },
  { seed: 202, tricky: false },
  { seed: 22, tricky: true },
]) {
  const drds = FUZZ || 300;
  test(`random DRDs give the engine's results: seed ${seed}${tricky ? ", the names feelin reads apart" : ""}, ${drds} DRDs`, () => {
    const next = randomDrds(seed, { tricky });
    for (let k = 0; k < drds; k++) {
      const { view, scenarios } = next();
      for (const scenario of scenarios) {
        const { model, values } = engineInputs(view, scenario);
        assertSame(model, values, `DRD ${k} of seed ${seed}: ${JSON.stringify(view)} ${JSON.stringify(scenario)}`);
      }
    }
  });
}
