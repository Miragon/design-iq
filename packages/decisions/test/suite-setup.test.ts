/**
 * What a decision view alone decides is derived once for a suite (tests.ts, simulate.ts, model.ts): its variables,
 * which freeVariablesOf reads from feelin's parse of every expression that is no plain name, and the engine's model of
 * its decisions, and the walk's index of the names each decision could read. Each case only types the inputs by its
 * values and evaluates. An instance of tests.ts of its own reads feelin with each parse counted (feelin-counted.ts) and
 * the index with each one built counted (context-names-counted.ts), so the test counts the work instead of timing it.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { evaluateDrd } from "../engine.ts";
import * as model from "../model.ts";
import type * as Simulate from "../simulate.ts";
import type * as Tests from "../tests.ts";
import { runDecisionTests } from "../tests.ts";
import type * as NamesCounted from "./context-names-counted.ts";
import type * as FeelinCounted from "./feelin-counted.ts";
import { resultText } from "./random-drd.ts";

const COUNTED = "?counted";
const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
const NAMES = new URL("./context-names-counted.ts", import.meta.url).href;
// an instance of the package of its own: tests.ts and what it imports, each read with feelin and the index counted
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith(COUNTED)) return next(specifier, context);
    if (specifier === "feelin") return { url: FEELIN, shortCircuit: true };
    if (specifier === "./context-names.ts") return { url: NAMES, shortCircuit: true };
    if (specifier.startsWith("./"))
      return { url: `${new URL(specifier, context.parentURL).href}${COUNTED}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const counted = {
  tests: (await import(new URL(`../tests.ts${COUNTED}`, import.meta.url).href)) as typeof Tests,
  simulate: (await import(new URL(`../simulate.ts${COUNTED}`, import.meta.url).href)) as typeof Simulate,
  ...((await import(FEELIN)) as typeof FeelinCounted),
  ...((await import(NAMES)) as typeof NamesCounted),
};

/** a literal decision `total` reading `amount * 2`, and a table `level` of a column `upper case(kind)` and one `total` */
function decision(): DerivedDecision {
  const total: DecisionView = {
    id: "total",
    name: "Total",
    variable: "total",
    typeRef: "number",
    kind: "literalExpression",
    inputs: [],
    outputs: [],
    rules: [],
    expression: "amount * 2",
    requires: { inputData: [], decisions: [] },
  };
  const level: DecisionView = {
    id: "level",
    name: "Level",
    variable: "level",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: [
      { id: "In_kind", label: "Kind", expression: "upper case(kind)", typeRef: "string", inputValues: [] },
      { id: "In_total", label: "Total", expression: "total", typeRef: "number", inputValues: [] },
    ],
    outputs: [{ id: "Out_level", name: "level", label: "", typeRef: "string", outputValues: [] }],
    rules: [
      { id: "Rule_gold", when: ['"GOLD"', "> 100"], then: ['"high"'] },
      { id: "Rule_any", when: ["-", "-"], then: ['"low"'] },
    ],
    requires: { inputData: [], decisions: ["total"] },
  };
  return { name: null, decisions: [total, level], inputData: [], stats: { decisions: 2, inputData: 0, rules: 2 } };
}

test("a suite derives the variables once, not twice for each case: 2 parses for 50 cases, not 200", () => {
  const view = decision();
  const suite = {
    cases: Array.from({ length: 50 }, (_, i) => ({
      name: `case ${i}`,
      given: { amount: i * 3, kind: i % 2 ? "gold" : "silver" },
      ...(i % 3 ? { expect: { value: i * 6 > 100 && i % 2 ? "high" : "low" } } : {}),
    })),
  };
  counted.parsed.length = 0;
  counted.evaluated.length = 0;
  const outcome = counted.tests.runDecisionTests(view, suite);
  // one for each expression that is no plain name, `amount * 2` and `upper case(kind)`; the engine runs its own feelin
  assert.equal(counted.parsed.length, 2, `${counted.parsed.length} parses for 50 cases`);
  assert.deepEqual([...counted.parsed].sort(), ["amount * 2", "upper case(kind)"]);
  assert.equal(counted.evaluated.length, 0, "the variables are read without evaluating");
  assert.equal(outcome.cases.length, 50);
  assert.equal(outcome.failed, 0);
  assert.deepEqual(outcome, runDecisionTests(view, suite), "the instance that does not count gives the same outcome");

  counted.parsed.length = 0;
  const run = counted.simulate.simulateDecision(view, { amount: 60, kind: "gold" });
  assert.deepEqual(run.decisions.at(-1)?.value, "high");
  assert.equal(counted.parsed.length, 2, "one simulation derives them once too");
});

test("the engine's model of a view, built once, is read and never written by an evaluation", () => {
  const view = decision();
  const variables = model.decisionVariables(view);
  const modelFor = model.drdModelFor(view, variables);
  /** `value` and everything in it frozen: a write to it throws in the engine's strict code */
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const item of Object.values(value)) freeze(item);
    }
    return value;
  };
  for (const scenario of [{ amount: 60, kind: "gold" }, { amount: "7" }, {}]) {
    const values = Object.fromEntries(
      variables.filter((v) => v.name in scenario).map((v) => [v.id, scenario[v.name as keyof typeof scenario]]),
    );
    const shared = modelFor(values);
    freeze(shared.decisions);
    // the same model as toDrdModel builds for the scenario, and the same result
    const built = model.toDrdModel(view, values);
    assert.equal(resultText(shared), resultText(built));
    assert.equal(resultText(evaluateDrd(shared, values)), resultText(evaluateDrd(built, values)));
  }
});

test("a suite indexes the names of its model once, not for each case: four indexes for 20 cases", () => {
  // the names each decision could read (context-names.ts) were indexed for every case, which cost each case the length
  // of every name: an InputData of 1,000,000 characters that nothing reads took 2 seconds a case. The suite indexes
  // the DRD's names and the names the outputs of its one table are evaluated in twice each: for the weight of a
  // scenario (feelPlan of feel-size.ts) and for the engine's walk
  const view = decision();
  const suite = {
    cases: Array.from({ length: 20 }, (_, i) => ({ name: `case ${i}`, given: { amount: i * 7, kind: "gold" } })),
  };
  counted.indexed.length = 0;
  const outcome = counted.tests.runDecisionTests(view, suite);
  assert.equal(counted.indexed.length, 4, `${counted.indexed.length} indexes of the names for 20 cases`);
  assert.equal(outcome.cases.length, 20);
  assert.deepEqual(outcome, runDecisionTests(view, suite), "the instance that counts gives the same outcome");
});
