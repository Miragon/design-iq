/**
 * The shadow and duplicate checks of analyzeDecision (analyze.ts): an index of
 * the earlier rules' entries finds what a comparison of every earlier rule
 * with every later one found, the findings and their order alike. The pairwise
 * loop is kept here as the reference; random tables of every hit policy run
 * through both.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";
import { evaluate } from "feelin";

import { analyzeDecision } from "../analyze.ts";
import { simulateDecision } from "../simulate.ts";

const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

const subsumes = (general: string[], specific: string[]): boolean =>
  general.length === specific.length &&
  general.every((entry, n) => isAny(entry) || entry.trim() === (specific[n] ?? "").trim());

/** the value an output entry yields, as the engine evaluates it (null for an empty one): each text once */
const values = new Map<string, string>();
const valueOf = (entry: string): string => {
  let value = values.get(entry);
  if (value === undefined) {
    value = JSON.stringify(entry.trim() === "" ? null : evaluate(entry, {}).value);
    values.set(entry, value);
  }
  return value;
};
/**
 * whether two rules of these tables (outputs of names of their own) yield the same results, as the engine compares
 * them: per output, an entry the rule leaves out yields null, and one past the outputs yields nothing
 */
const sameOutputs = (a: string[], b: string[], outputs: number): boolean =>
  Array.from({ length: outputs }, (_, n) => n).every((n) => valueOf(a[n] ?? "") === valueOf(b[n] ?? ""));

/** a finding of the check: its code, the rule it is about and the earlier rule its message names */
interface Shadow {
  readonly code: string;
  readonly rule: string;
  readonly other: string;
}

/** the check as it compared every pair of rules, kept as the reference */
function reference(view: DecisionView): Shadow[] {
  const found: Shadow[] = [];
  const policy = view.hitPolicy ?? "UNIQUE";
  for (let later = 0; later < view.rules.length; later++) {
    const rule = view.rules[later]!;
    for (let earlier = 0; earlier < later; earlier++) {
      const before = view.rules[earlier]!;
      if (!subsumes(before.when, rule.when)) continue;
      if (subsumes(rule.when, before.when)) {
        found.push({ code: "duplicate-rule", rule: rule.id, other: before.id });
      } else if (["FIRST", "UNIQUE", "ANY"].includes(policy)) {
        if (policy === "ANY" && sameOutputs(before.then, rule.then, view.outputs.length)) continue;
        found.push({ code: "rule-shadowed", rule: rule.id, other: before.id });
      }
      break;
    }
  }
  return found;
}

const POLICIES: HitPolicy[] = ["UNIQUE", "FIRST", "ANY", "PRIORITY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"];

test("the shadow and duplicate findings are the pairwise comparison's: random tables of every hit policy", () => {
  // few distinct entries, so that rules subsume each other often; spaces around a test and a rule of
  // another arity (a broken table) among them, and rules that leave outputs out or write one past them
  const entries = ["-", "", " - ", '"a"', ' "a" ', '"b"', ">= 3", "< 3"];
  const outputs = ['"x"', '"y"', ' "x" ', "10", "10.0", "", "null"];
  let seed = 41;
  // a draw from the seed's high bits: its low bits repeat every few draws (the lowest three every eight), which once
  // made nearly every rule of these tables a duplicate of an earlier one and none a shadowed one
  const next = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((seed / 2 ** 31) * n);
  };
  let compared = 0;
  const shadowed = new Map<HitPolicy, number>();
  for (let i = 0; i < 3_000; i++) {
    const columns = 1 + next(3);
    const policy = POLICIES[next(POLICIES.length)]!;
    const rules = Array.from({ length: next(14) }, (_, n) => ({
      id: `Rule_${n}`,
      when: Array.from({ length: next(10) === 0 ? columns + 1 : columns }, () => entries[next(entries.length)]!),
      then: Array.from({ length: next(4) }, () => outputs[next(outputs.length)]!),
    }));
    const decision: DecisionView = {
      id: "d",
      name: null,
      variable: "d",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy: policy,
      inputs: Array.from({ length: columns }, (_, n) => ({
        id: `Input_${n}`,
        label: `c${n}`,
        expression: `c${n}`,
        typeRef: "string",
        inputValues: [],
      })),
      outputs: [
        { id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] },
        { id: "Output_2", name: "p", label: "p", typeRef: "string", outputValues: [] },
      ],
      rules,
      requires: { inputData: [], decisions: [] },
    };
    const view: DerivedDecision = {
      name: null,
      decisions: [decision],
      inputData: [],
      stats: { decisions: 1, inputData: 0, rules: rules.length },
    };
    const found = analyzeDecision(view).findings.filter(
      (f) => f.code === "duplicate-rule" || f.code === "rule-shadowed",
    );
    const expected = reference(decision);
    compared += expected.length;
    const shadows = expected.filter((e) => e.code === "rule-shadowed").length;
    shadowed.set(policy, (shadowed.get(policy) ?? 0) + shadows);
    assert.deepEqual(
      found.map((f) => ({ severity: f.severity, code: f.code, decision: f.decision, rule: f.rule })),
      expected.map((e) => ({ severity: "WARN", code: e.code, decision: "d", rule: e.rule })),
      `table ${i} (${policy})`,
    );
    found.forEach((f, n) => {
      const { rule, other } = expected[n]!;
      assert.ok(
        f.message.includes(`'${rule}'`) && f.message.includes(`'${other}'`),
        `table ${i}: ${f.code} names both`,
      );
    });
  }
  assert.ok(compared > 1_000, `${compared} findings compared`);
  for (const policy of ["FIRST", "UNIQUE", "ANY"] as const) {
    assert.ok((shadowed.get(policy) ?? 0) > 100, `${policy}: ${shadowed.get(policy) ?? 0} shadowed rules compared`);
  }
});

test("the shadow and duplicate findings are the pairwise comparison's on the tables the search prunes: the first rules general, an ANY table whose overlaps agree", () => {
  let seed = 7;
  const next = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const view = (hitPolicy: HitPolicy, columns: number, rules: { when: string[]; then: string[] }[]): DecisionView => ({
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: Array.from({ length: columns }, (_, n) => ({
      id: `Input_${n}`,
      label: `c${n}`,
      expression: `c${n}`,
      typeRef: "string",
      inputValues: [],
    })),
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: rules.map((r, n) => ({ id: `Rule_${n}`, ...r })),
    requires: { inputData: [], decisions: [] },
  });
  // the first half general over "-" and one test, the second half that test throughout; the outputs agree or not
  const generalFirst = (n: number, columns: number, outputs: readonly string[]) =>
    Array.from({ length: n }, (_, i) => ({
      when: Array.from({ length: columns }, () => (i < n / 2 ? (next() < 0.5 ? "-" : '"v"') : '"v"')),
      then: [outputs[Math.floor(next() * outputs.length)]!],
    }));
  // a rule whose path matches deep and then fails, before the one that subsumes
  const deadEnds = (n: number, columns: number) =>
    Array.from({ length: n }, (_, i) => ({
      when: Array.from({ length: columns }, (_, c) =>
        i < n / 3 ? (c === columns - 1 ? '"w"' : next() < 0.5 ? "-" : '"v"') : i < n / 2 ? "-" : '"v"',
      ),
      then: ['"x"'],
    }));
  const agreeing = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ when: [i < n / 2 ? "-" : '"b"', '"a"'], then: ['"same"'] }));
  const tables: [string, DecisionView][] = [];
  for (const policy of POLICIES) {
    tables.push([`${policy}, general first, one output`, view(policy, 12, generalFirst(400, 12, ['"x"']))]);
    tables.push([
      `${policy}, general first, outputs differ`,
      view(policy, 12, generalFirst(400, 12, ['"x"', '"y"', ' "x" ', "10", "10.0"])),
    ]);
    tables.push([`${policy}, dead ends`, view(policy, 10, deadEnds(300, 10))]);
    tables.push([`${policy}, overlaps agreeing`, view(policy, 2, agreeing(600))]);
  }
  for (const [name, decision] of tables) {
    const derived: DerivedDecision = {
      name: null,
      decisions: [decision],
      inputData: [],
      stats: { decisions: 1, inputData: 0, rules: decision.rules.length },
    };
    const found = analyzeDecision(derived).findings.filter(
      (f) => f.code === "duplicate-rule" || f.code === "rule-shadowed",
    );
    const expected = reference(decision);
    assert.deepEqual(
      found.map((f) => [f.code, f.rule, f.message.includes(`'${expected.find((e) => e.rule === f.rule)?.other}'`)]),
      expected.map((e) => [e.code, e.rule, true]),
      name,
    );
  }
});

test("ANY: a rule an earlier one subsumes is named only where the engine reads their results as different, as the simulator shows", () => {
  /** an ANY table of one number column: "-" and then "> 1", with outputs written "name|label" and these entries */
  const table = (outputs: readonly string[], first: string[], second: string[]): DerivedDecision => {
    const decision: DecisionView = {
      id: "d",
      name: null,
      variable: "d",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy: "ANY",
      inputs: [{ id: "Input_0", label: "amount", expression: "amount", typeRef: "number", inputValues: [] }],
      outputs: outputs.map((written, n) => {
        const [name = "", label = ""] = written.split("|");
        return { id: `Output_${n}`, name, label, typeRef: "string", outputValues: [] };
      }),
      rules: [
        { id: "Rule_0", when: ["-"], then: first },
        { id: "Rule_1", when: ["> 1"], then: second },
      ],
      requires: { inputData: [], decisions: [] },
    };
    return { name: null, decisions: [decision], inputData: [], stats: { decisions: 1, inputData: 0, rules: 2 } };
  };
  const named = (derived: DerivedDecision): string[] =>
    analyzeDecision(derived)
      .findings.filter((f) => ["rule-shadowed", "duplicate-rule", "rules-overlap"].includes(f.code))
      .map((f) => `${f.code} ${f.rule}`);
  const cases: [string, string[], string[], string[], boolean][] = [
    ["one number written two ways", ["a"], ["10"], ["10.0"], false],
    ["an empty entry and null", ["a"], [""], ["null"], false],
    ["an entry the rule leaves out and null", ["a", "b"], ['"x"', "null"], ['"x"'], false],
    ["no output entries, and null and an empty one", ["a", "b"], [], ["null", ""], false],
    ["two outputs of one key, the last agreeing", ["a", "a"], ['"x"', '"z"'], ['"y"', '"z"'], false],
    ["two outputs of one label, the last agreeing", ["|g", "g|G"], ['"x"', '"z"'], ['"y"', '"z"'], false],
    ["an entry past the outputs", ["a"], ['"x"', '"p"'], ['"x"', '"q"'], false],
    ["an output keyed __proto__", ["__proto__"], ['"x"'], ['"y"'], false],
    // a value an entry computes under `__proto__` or `toJSON` can write the object the engine compares by its JSON
    ["a date under __proto__", ["a", "__proto__"], ['"x"', 'date("2020-01-01")'], ['"y"', 'date("2020-01-01")'], false],
    [
      "a duration under a label __proto__",
      ["a", "|__proto__"],
      ['"x"', 'duration("P1D")'],
      ['"y"', 'duration("P1D")'],
      false,
    ],
    [
      "a context with a toJSON under __proto__",
      ["a", "__proto__"],
      ['"x"', "{toJSON: upper case}"],
      ['"y"', "{toJSON: upper case}"],
      false,
    ],
    ["a function under toJSON", ["a", "toJSON"], ['"x"', "string"], ['"y"', "string"], false],
    ["a literal under toJSON", ["a", "toJSON"], ['"x"', '"t"'], ['"y"', '"t"'], true],
    ["a number and a string", ["a"], ["10"], ['"10"'], true],
    ["two outputs of one key, the last differing", ["a", "a"], ['"x"', '"z"'], ['"x"', '"w"'], true],
    ["an entry the rule leaves out and a string", ["a", "b"], ['"x"', '"y"'], ['"x"'], true],
    ["no output entries and a string", ["a", "b"], [], ["null", '"y"'], true],
  ];
  for (const [what, outputs, first, second, differ] of cases) {
    const derived = table(outputs, first, second);
    const outcome = simulateDecision(derived, { amount: 2 }).decisions[0]!;
    assert.deepEqual(outcome.matchedRules, ["Rule_0", "Rule_1"], `${what}: both rules match`);
    assert.equal(
      outcome.violation !== undefined,
      differ,
      `${what}: the simulator ${differ ? "reports" : "sees no"} violation`,
    );
    assert.deepEqual(named(derived), differ ? ["rule-shadowed Rule_1"] : [], what);
  }
});
