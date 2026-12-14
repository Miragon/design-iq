/**
 * runDecisionTests' coverage (tests.ts): the cases that matched and decided each rule, kept per decision id and then
 * per rule id, each list grown in place. A key joined from both ids was a new string for every lookup, which a
 * decision id near 16,384 units made one V8 hashes by its length alone, and copying a rule's list for each case that
 * matched it cost the square of those cases. The tests count the work (the case names copied into the lists, the map
 * operations on a long key) and hold the coverage to the way it was computed before, on fixtures and random DRDs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { type RawValue } from "../engine.ts";
import { simulateDecision } from "../simulate.ts";
import { mainDecisionOf, runDecisionTests, type SuiteOutcome, type TestSuite } from "../tests.ts";
import * as fixtures from "./fixtures.ts";
import { randomDrds } from "./random-drd.ts";

/** a COLLECT table `id` of one column `x` without outputs, its rules `ruleIds`, all `-`: every case matches them all */
function collect(id: string, ruleIds: string[]): DecisionView {
  return {
    id,
    name: null,
    variable: "out",
    typeRef: "",
    kind: "decisionTable",
    hitPolicy: "COLLECT",
    inputs: [{ id: "In_x", label: "x", expression: "x", typeRef: "number", inputValues: [] }],
    outputs: [],
    rules: ruleIds.map((rule) => ({ id: rule, when: ["-"], then: [] })),
    requires: { inputData: [], decisions: [] },
  };
}

const file = (decisions: DecisionView[]): DerivedDecision => ({
  name: null,
  decisions,
  inputData: [],
  stats: { decisions: decisions.length, inputData: 0, rules: 0 },
});

const cases = (n: number): TestSuite["cases"] =>
  Array.from({ length: n }, (_, i) => ({ name: `case-${String(i).padStart(4, "0")}`, given: { x: i } }));

/** `work` with the Map and Set methods of the process watched by `watch`, restored after */
function watching<T>(watch: (method: string, key: unknown, value: unknown) => void, work: () => T): T {
  const methods: Array<[object, string]> = [
    [Map.prototype, "get"],
    [Map.prototype, "set"],
    [Map.prototype, "has"],
    [Map.prototype, "delete"],
    [Set.prototype, "add"],
    [Set.prototype, "has"],
    [Set.prototype, "delete"],
  ];
  const originals = methods.map(([owner, name]) => (owner as Record<string, (...a: unknown[]) => unknown>)[name]!);
  methods.forEach(([owner, name], i) => {
    const original = originals[i]!;
    (owner as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      watch(`${owner === Map.prototype ? "Map" : "Set"}.${name}`, args[0], args[1]);
      return original.apply(this, args);
    };
  });
  try {
    return work();
  } finally {
    methods.forEach(([owner, name], i) => ((owner as Record<string, unknown>)[name] = originals[i]));
  }
}

test("a rule's case names are added to its list, not copied into a new one for each case", () => {
  // 300 cases that each match 20 rules: the list of each rule was copied for every case that matched it, 1,806,000
  // names in all for the two lists of each rule
  const rules = Array.from({ length: 20 }, (_, i) => `Rule_${i}`);
  const view = file([collect("t", rules)]);
  let copied = 0;
  const outcome = watching(
    (method, _key, value) => {
      if (method !== "Map.set" || !Array.isArray(value)) return;
      if (typeof value[0] === "string" && value[0].startsWith("case-")) copied += value.length;
    },
    () => runDecisionTests(view, { cases: cases(300) }),
  );
  assert.ok(copied <= 2 * rules.length, `${copied} case names copied into new lists`);
  assert.equal(outcome.coverage.length, 20);
  for (const entry of outcome.coverage) {
    assert.deepEqual(
      entry.matchedBy,
      cases(300).map((c) => c.name),
    );
    assert.deepEqual(entry.decidedBy, entry.matchedBy);
  }
});

test("a decision id near 16,384 units is no part of a longer key: no map operation on a key V8 hashes by its length", () => {
  // `${decision}/${rule}` was a key of 16,388 units, a new string for each lookup: 1,200 such operations for one case
  // of 200 rules, each compared in full with the others of its length (2,000 rules took 12.9 s in the gate)
  const id = `d${"x".repeat(16_379)}`;
  const rules = Array.from({ length: 200 }, (_, i) => `r${String(i).padStart(6, "0")}`);
  const view = file([collect(id, rules)]);
  for (const suite of [{ cases: cases(1) }, { cases: [] }]) {
    let long = 0;
    const outcome = watching(
      (_method, key) => {
        if (typeof key === "string" && key.length > 16_383) long++;
      },
      () => runDecisionTests(view, suite),
    );
    assert.equal(long, 0, `${long} operations on keys over 16,383 units, ${suite.cases.length} case(s)`);
    assert.equal(outcome.coverage.length, 200);
    assert.equal(outcome.uncoveredRules.length, suite.cases.length === 0 ? 200 : 0);
  }
});

test("a decision `a` with a rule `b/c` and a decision `a/b` with a rule `c` each keep the cases of their own rule", () => {
  // both rules match the case. Joined, both keys read `a/b/c`, so both rules shared one list that named the case twice
  const view = file([collect("a", ["b/c"]), collect("a/b", ["c"])]);
  const outcome = runDecisionTests(view, { cases: cases(1) });
  assert.deepEqual(
    outcome.coverage.map(({ decision, rule, matchedBy, decidedBy }) => [decision, rule, matchedBy, decidedBy]),
    [
      ["a", "b/c", ["case-0000"], ["case-0000"]],
      ["a/b", "c", ["case-0000"], ["case-0000"]],
    ],
  );
});

/**
 * The coverage as runDecisionTests computed it before: the case names of each rule under a key joined from the
 * decision id and the rule id, its list copied for each case. A reference for the outcomes of the tests below.
 */
function coverageBefore(view: DerivedDecision, suite: TestSuite): Pick<SuiteOutcome, "coverage" | "uncoveredRules"> {
  const matched = new Map<string, string[]>();
  const decided = new Map<string, string[]>();
  for (const testCase of suite.cases) {
    const run = simulateDecision(view, testCase.given as Record<string, RawValue>);
    for (const decision of run.decisions) {
      for (const [into, rules] of [
        [matched, decision.matchedRules],
        [decided, decision.reportedRules],
      ] as const) {
        for (const rule of rules) {
          const key = `${decision.id}/${rule}`;
          into.set(key, [...(into.get(key) ?? []), testCase.name]);
        }
      }
    }
  }
  const coverage = view.decisions.flatMap((decision) =>
    decision.rules.map((rule) => ({
      decision: decision.id,
      rule: rule.id,
      matchedBy: matched.get(`${decision.id}/${rule.id}`) ?? [],
      decidedBy: decided.get(`${decision.id}/${rule.id}`) ?? [],
    })),
  );
  const uncoveredRules = coverage.filter((c) => c.decidedBy.length === 0).map((c) => `${c.decision}/${c.rule}`);
  return { coverage, uncoveredRules };
}

test("the coverage is the one computed before, on the fixtures and on random DRDs with ids that repeat", () => {
  const views: Array<{ view: DerivedDecision; scenarios: Array<Record<string, RawValue>> }> = [];
  for (const xml of Object.values(fixtures)) {
    if (typeof xml !== "string") continue;
    views.push({ view: fixtures.view(xml), scenarios: [{}, { x: 1 }, { kundentyp: "stamm", bestellwert: 500 }] });
  }
  const next = randomDrds(606);
  for (let k = 0; k < 200; k++) views.push(next());
  let compared = 0;
  for (const { view, scenarios } of views) {
    // names repeat, so a case's name stands in a list once for each time it matched
    const suite: TestSuite = {
      cases: [...scenarios, ...scenarios].map((given, i) => ({ name: `case ${i % 4}`, given })),
    };
    const outcome = runDecisionTests(view, suite);
    assert.deepEqual(
      { coverage: outcome.coverage, uncoveredRules: outcome.uncoveredRules },
      coverageBefore(view, suite),
      JSON.stringify(view),
    );
    assert.equal(outcome.decision, mainDecisionOf(view) ?? "");
    compared++;
  }
  assert.ok(compared >= 210);
});
