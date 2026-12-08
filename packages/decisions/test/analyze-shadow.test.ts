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

import { analyzeDecision } from "../analyze.ts";

const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

const subsumes = (general: string[], specific: string[]): boolean =>
  general.length === specific.length &&
  general.every((entry, n) => isAny(entry) || entry.trim() === (specific[n] ?? "").trim());

const sameOutputs = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((entry, n) => entry.trim() === (b[n] ?? "").trim());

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
        if (policy === "ANY" && sameOutputs(before.then, rule.then)) continue;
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
  // another arity (a broken table) among them
  const entries = ["-", "", " - ", '"a"', ' "a" ', '"b"', ">= 3", "< 3"];
  const outputs = ['"x"', '"y"', ' "x" '];
  let seed = 41;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  let compared = 0;
  for (let i = 0; i < 3_000; i++) {
    const columns = 1 + next(3);
    const policy = POLICIES[next(POLICIES.length)]!;
    const rules = Array.from({ length: next(14) }, (_, n) => ({
      id: `Rule_${n}`,
      when: Array.from({ length: next(10) === 0 ? columns + 1 : columns }, () => entries[next(entries.length)]!),
      then: [outputs[next(outputs.length)]!],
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
      outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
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
      view(policy, 12, generalFirst(400, 12, ['"x"', '"y"', ' "x" '])),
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
