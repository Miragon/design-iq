/**
 * decisionVariables, toDrdModel and simulateDecision (model.ts, simulate.ts)
 * on many decisions: the decisions reading a variable are collected in a set
 * per variable, turned into `usedBy` at the end in the order they were found,
 * an InputData and a decision are looked up by id in a map, not found again
 * in the list for each variable and each result.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionInputData, DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { decisionVariables, toDrdModel } from "../model.ts";
import { simulateDecision } from "../simulate.ts";
import { fastestCpuMs } from "./cpu-time.ts";

/** a literal decision `id` that reads `expression` and requires the InputData `inputs` */
const literal = (id: string, expression: string, inputs: string[] = []): DecisionView => ({
  id,
  name: id,
  variable: id,
  typeRef: "number",
  kind: "literalExpression",
  inputs: [],
  outputs: [],
  rules: [],
  expression,
  requires: { inputData: inputs, decisions: [] },
});

const input = (id: string, variable: string, name: string | null = variable): DecisionInputData => ({
  id,
  name,
  variable,
  typeRef: "number",
});

const file = (decisions: DecisionView[], inputData: DecisionInputData[] = []): DerivedDecision => ({
  name: null,
  decisions,
  inputData,
  stats: { decisions: decisions.length, inputData: inputData.length, rules: 0 },
});

/** a list whose element reads are counted, as many as a scan of it takes */
function counted<T>(items: T[]): { list: T[]; reads: () => number } {
  let reads = 0;
  const list = new Proxy(items, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  return { list, reads: () => reads };
}

test("usedBy names each decision once, in the order the decisions read the variable, an id read twice included", () => {
  const view = file(
    [literal("d1", "x + a"), literal("d2", "x"), literal("d1", "x * 2"), literal("d3", "a + x"), literal("d2", "a")],
    [input("Input_a", "a")],
  );
  assert.deepEqual(
    decisionVariables(view).map((v) => [v.name, v.source, v.usedBy]),
    [
      ["a", "inputData", ["d1", "d3", "d2"]],
      ["x", "free", ["d1", "d2", "d3"]],
    ],
  );
});

test("decisionVariables and toDrdModel stay linear: 60,000 decisions that read one variable, 20,000 InputData read once each", () => {
  // usedBy.includes for each decision that reads a variable cost the square of their number: 60,000 decisions took
  // 4 seconds of CPU time in decisionVariables and again in toDrdModel, and inputData.find for each of 20,000
  // InputData 1.9 seconds in toDrdModel (8 to 10 seconds in all, now 0.15 to 0.35)
  const many = file(Array.from({ length: 60_000 }, (_, i) => literal(`d${i}`, "x")));
  const inputs = file(
    Array.from({ length: 20_000 }, (_, i) => literal(`d${i}`, `i${i}`, [`Input_${i}`])),
    Array.from({ length: 20_000 }, (_, i) => input(`Input_${i}`, `i${i}`, `Input ${i}`)),
  );
  const bound = 1_000;
  const { ms, runs } = fastestCpuMs(() => {
    const variables = decisionVariables(many);
    assert.equal(variables[0]!.usedBy.length, 60_000);
    const model = toDrdModel(many);
    assert.equal(model.decisions.at(-1)!.requiredInputIds.join(), "free:x");
    const drd = toDrdModel(inputs);
    assert.equal(drd.inputData.at(-1)!.label, "Input 19999");
  }, bound);
  assert.ok(ms < bound, `${ms} ms of CPU time, the fastest of ${runs} runs; the bound is ${bound} ms`);
});

test("toDrdModel and simulateDecision read each decision and InputData a number of times linear in their count", () => {
  // inputData.find for each variable and view.decisions.find for each result read the lists once per lookup: 300
  // InputData and 300 decisions took 45,750 and 47,250 reads, now 900 and 2,400
  const n = 300;
  const decisions = counted(Array.from({ length: n }, (_, i) => literal(`d${i}`, `i${i}`, [`Input_${i}`])));
  const inputData = counted(Array.from({ length: n }, (_, i) => input(`Input_${i}`, `i${i}`, `Input ${i}`)));
  const view = file(decisions.list, inputData.list);
  const scenario = Object.fromEntries(Array.from({ length: n }, (_, i) => [`i${i}`, i]));
  const result = simulateDecision(view, scenario);
  assert.equal(result.decisions.length, n);
  assert.deepEqual(result.decisions.at(-1)!.value, n - 1);
  assert.ok(decisions.reads() < 20 * n, `${decisions.reads()} reads of ${n} decisions`);
  assert.ok(inputData.reads() < 20 * n, `${inputData.reads()} reads of ${n} InputData`);
});

test("an id two InputData or two decisions share is looked up as before: the first of them", () => {
  const view = file(
    [
      { ...literal("d", "a + 1", ["Input_a"]), name: "First" },
      { ...literal("d", "a + 2", ["Input_a"]), name: "Second" },
    ],
    [input("Input_a", "a", "First"), input("Input_a", "b", "Second")],
  );
  assert.deepEqual(
    toDrdModel(view).inputData.map((i) => [i.id, i.name, i.label]),
    [
      ["Input_a", "a", "First"],
      ["Input_a", "b", "First"],
    ],
  );
  const outcome = simulateDecision(view, { a: 1, b: 5 });
  assert.ok(outcome.decisions.length > 0);
  for (const decision of outcome.decisions) assert.deepEqual([decision.id, decision.name], ["d", "First"]);
});
