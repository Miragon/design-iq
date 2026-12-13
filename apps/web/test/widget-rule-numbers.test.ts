/**
 * The Checks card's rule numbers (src/mcp-app/core/checks-view.ts) for a large model: the coverage grouped by
 * decision, the numbering of each decision's rules and the coverage line stay linear in the rules. A search of the
 * groups for each rule cost the rules times the decisions, and a key joined from a decision id near 16,384 units and
 * a rule id was one V8 hashes by its length alone. The tests count that work and hold the text to the functions as
 * they were, copied below, on random coverage.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { runId } from "@designiq/decisions";
import { runDecisionTests, type SuiteOutcome } from "@designiq/decisions/tests";
import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import {
  coverageLine,
  coverageRules,
  type RuleLists,
  ruleNumbering,
  type RuleNumbers,
} from "../src/mcp-app/core/checks-view.ts";

/** `work` with the predicate calls of Array.prototype.find and findIndex counted into `calls.n` */
function countingSearches<T>(work: () => T): { result: T; calls: number } {
  const { find, findIndex } = Array.prototype;
  let calls = 0;
  const counted = (search: typeof find | typeof findIndex) =>
    function (this: unknown[], predicate: (value: unknown, index: number, array: unknown[]) => unknown, at?: unknown) {
      return search.call(
        this,
        (value: unknown, index: number, array: unknown[]) => (calls++, predicate(value, index, array)),
        at,
      );
    };
  Array.prototype.find = counted(find) as typeof find;
  Array.prototype.findIndex = counted(findIndex) as typeof findIndex;
  try {
    const result = work();
    return { result, calls };
  } finally {
    Array.prototype.find = find;
    Array.prototype.findIndex = findIndex;
  }
}

/** how many Map and Set operations of `work` take a string key over 16,383 units, which V8 hashes by its length */
function longKeys<T>(work: () => T): { result: T; operations: number } {
  const methods: Array<[object, string]> = [
    [Map.prototype, "get"],
    [Map.prototype, "set"],
    [Map.prototype, "has"],
    [Set.prototype, "add"],
    [Set.prototype, "has"],
  ];
  const originals = methods.map(([owner, name]) => (owner as Record<string, (...a: unknown[]) => unknown>)[name]!);
  let operations = 0;
  methods.forEach(([owner, name], i) => {
    const original = originals[i]!;
    (owner as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      if (typeof args[0] === "string" && args[0].length > 16_383) operations++;
      return original.apply(this, args);
    };
  });
  try {
    const result = work();
    return { result, operations };
  } finally {
    methods.forEach(([owner, name], i) => ((owner as Record<string, unknown>)[name] = originals[i]));
  }
}

const entry = (decision: string, rule: string): SuiteOutcome["coverage"][number] => ({
  decision,
  rule,
  matchedBy: [],
  decidedBy: [],
});

test("the coverage of 3,000 decisions is grouped and spoken without a search of the groups for each rule", () => {
  // two rules each: a search of the groups for each rule asked 9 million predicates of the coverage, as many of
  // the line
  const decisions = Array.from({ length: 3_000 }, (_, i) => `d${i}`);
  const coverage = decisions.flatMap((d) => [entry(d, "R1"), entry(d, "R2")]);
  const grouped = countingSearches(() => coverageRules(coverage));
  assert.ok(grouped.calls <= coverage.length, `${grouped.calls} predicate calls for ${coverage.length} rules`);
  assert.equal(grouped.result.length, 3_000);
  assert.deepEqual(grouped.result[2_999], { decision: "d2999", ruleIds: ["R1", "R2"] });

  const numbers = ruleNumbering(grouped.result);
  const uncovered = coverage.map(({ decision, rule }) => `${decision}/${rule}`);
  const line = countingSearches(() => coverageLine(uncovered, numbers, "d0"));
  assert.ok(line.calls <= uncovered.length, `${line.calls} predicate calls for ${uncovered.length} rules`);
  assert.ok(line.result?.startsWith("No case decides rules 1 and 2; rules 1 and 2 of d1; "));
  assert.ok(line.result?.endsWith("; rules 1 and 2 of d2999."));
});

test("a decision id near 16,384 units is no part of a longer key: its rules are numbered and spoken by short keys", () => {
  // `${decision}/${rule}` was a key of 16,388 units: a set for each rule and a lookup for each uncovered one
  const id = `d${"x".repeat(16_379)}`;
  const rules = Array.from({ length: 200 }, (_, i) => `r${String(i).padStart(6, "0")}`);
  const coverage = rules.map((rule) => entry(id, rule));
  const { result, operations } = longKeys(() => {
    const numbers = ruleNumbering(coverageRules(coverage));
    return coverageLine(
      rules.map((rule) => `${id}/${rule}`),
      numbers,
      id,
    );
  });
  assert.equal(operations, 0, `${operations} operations on keys over 16,383 units`);
  assert.equal(result, `No case decides rules ${Array.from({ length: 199 }, (_, i) => i + 1).join(", ")} and 200.`);
});

test("a decision `a` with a rule `b/c` and a decision `a/b` with a rule `c` each keep their own number", () => {
  // joined, both keys read `a/b/c`, so the later list gave both rules its number
  const numbers = ruleNumbering([
    { decision: "a", ruleIds: ["b/c"] },
    { decision: "a/b", ruleIds: ["x", "c"] },
  ]);
  assert.equal(numbers("a", "b/c"), 1);
  assert.equal(numbers("a/b", "c"), 2);
});

// ── the functions as they were, the reference of the random comparison ──────────────────────────────────────────

function coverageRulesBefore(coverage: SuiteOutcome["coverage"]): RuleLists {
  const lists: RuleLists = [];
  for (const { decision, rule } of coverage) {
    const list = lists.find((l) => l.decision === decision);
    if (list) list.ruleIds.push(rule);
    else lists.push({ decision, ruleIds: [rule] });
  }
  return lists;
}

function ruleNumberingBefore(...sources: Array<RuleLists | undefined>): RuleNumbers {
  const index = new Map<string, number>();
  const seen = new Set<string>();
  for (const lists of sources) {
    for (const { decision, ruleIds } of lists ?? []) {
      if (seen.has(decision)) continue;
      seen.add(decision);
      ruleIds.forEach((rule, i) => index.set(`${decision}/${rule}`, i + 1));
    }
  }
  return (decision, rule) => index.get(`${decision}/${rule}`);
}

function coverageLineBefore(uncovered: string[], numbers: RuleNumbers, mainDecision?: string): string | undefined {
  if (uncovered.length === 0) return undefined;
  const parts = uncovered.map((key) => {
    const cut = key.lastIndexOf("/");
    const decision = cut < 0 ? "" : key.slice(0, cut);
    const rule = key.slice(cut + 1);
    const n = numbers(decision, rule);
    return { decision, label: n === undefined ? rule : String(n) };
  });
  const groups: Array<{ decision: string; labels: string[] }> = [];
  for (const p of parts) {
    const group = groups.find((g) => g.decision === p.decision);
    if (group) group.labels.push(p.label);
    else groups.push({ decision: p.decision, labels: [p.label] });
  }
  const list = (labels: string[]): string =>
    labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  const phrase = groups
    .map(
      (g) =>
        `${g.labels.length === 1 ? "rule" : "rules"} ${list(g.labels)}` +
        (mainDecision !== undefined && g.decision !== mainDecision && g.decision ? ` of ${g.decision}` : ""),
    )
    .join("; ");
  return `No case decides ${phrase}.`;
}

test("the groups, the numbers and the line are the ones computed before, on random coverage of every shape", () => {
  let seed = 4_242;
  const random = (): number => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff) / 0x80000000;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
  const several = <T>(xs: readonly T[], most: number): T[] =>
    Array.from({ length: Math.floor(random() * (most + 1)) }, () => pick(xs));
  // a decision id may hold `/`, a rule id never does: the one place the two ways differ (the test above)
  const decisionIds = ["credit", "risk", "", "a/b", "a", "__proto__", "constructor", "d 1", "toString"];
  const ruleIds = ["R1", "R2", "R3", "Rule_x", "__proto__", "hasOwnProperty", "", "r.1"];
  let lines = 0;
  for (let round = 0; round < 3_000; round++) {
    const coverage = several(decisionIds, 4).flatMap((d) => several(ruleIds, 4).map((r) => entry(d, r)));
    const analysis: RuleLists = several(decisionIds, 3).map((decision) => ({ decision, ruleIds: several(ruleIds, 4) }));
    assert.deepEqual(coverageRules(coverage), coverageRulesBefore(coverage));
    const sources = pick([
      [coverageRules(coverage), analysis],
      [analysis, coverageRules(coverage)],
      [undefined, analysis],
      [coverageRules(coverage), undefined, analysis],
      [analysis],
      [],
    ]);
    const now = ruleNumbering(...sources);
    const before = ruleNumberingBefore(...sources);
    for (const decision of decisionIds) {
      for (const rule of ruleIds) assert.equal(now(decision, rule), before(decision, rule), `${decision} ${rule}`);
    }
    const uncovered = several(
      [...coverage.map(({ decision, rule }) => `${decision}/${rule}`), "Rule_new", "credit/Rule_new", "/R1", "a/b/R2"],
      6,
    );
    const main = pick([undefined, ...decisionIds]);
    assert.equal(coverageLine(uncovered, now, main), coverageLineBefore(uncovered, before, main));
    if (uncovered.length > 0) lines++;
  }
  assert.ok(lines > 2_000, `${lines} lines compared`);
});

/** a FIRST table `id` reading `score`, rules `<id>_low` (< 50) and `<id>_high` (>= 50) */
const table = (id: string): DecisionView =>
  ({
    id,
    name: id,
    variable: id,
    typeRef: "",
    kind: "decisionTable",
    hitPolicy: "FIRST",
    inputs: [{ id: `In_${id}`, label: "score", expression: "score", typeRef: "number", inputValues: [] }],
    outputs: [{ id: `Out_${id}`, name: "ok", typeRef: "boolean", outputValues: [] }],
    rules: [
      { id: `${id}_low`, when: ["< 50"], then: ["false"] },
      { id: `${id}_high`, when: [">= 50"], then: ["true"] },
    ],
    requires: { inputData: [], decisions: [] },
  }) as unknown as DecisionView;

/** the card's coverage line for a run of `decisions` whose suite is about `main`, one case of score 10 */
function lineOf(decisions: string[], main: string): string | undefined {
  const view: DerivedDecision = {
    name: null,
    decisions: decisions.map(table),
    inputData: [],
    stats: { decisions: decisions.length, inputData: 0, rules: 2 * decisions.length },
  };
  const outcome = runDecisionTests(view, { decision: main, cases: [{ name: "low score", given: { score: 10 } }] });
  const analysis = decisions.map((decision) => ({ decision, ruleIds: [`${decision}_low`, `${decision}_high`] }));
  return coverageLine(
    outcome.uncoveredRules,
    ruleNumbering(coverageRules(outcome.coverage), analysis),
    outcome.decision,
  );
}

test("two decisions whose ids share their first 40 characters keep their own rules and numbers", () => {
  const retail = "Decision_check_customer_creditworthiness_retail";
  const business = "Decision_check_customer_creditworthiness_business";
  assert.equal(lineOf([retail, business], business), `No case decides rule 2 of ${retail}; rule 2.`);
});

test("a decision id over 200 characters, which the suite answers cut and by its place, meets its whole id", () => {
  const long = (end: string): string => `credit_${"x".repeat(250)}_${end}`;
  const [a, b] = [long("a"), long("b")];
  assert.equal(lineOf([a, "short"], a), "No case decides rule 2; rule 2 of short.");
  assert.equal(lineOf(["short", a], "short"), `No case decides rule 2; rule 2 of ${runId(a)} (decision 2).`);
  // two that share their first 200 characters: each keeps its rules, and neither is the suite's by its cut
  assert.equal(
    lineOf([a, b], b),
    `No case decides rule 2 of ${runId(a)} (decision 1); rule 2 of ${runId(b)} (decision 2).`,
  );
  // the suite's list comes first, and is found by the whole id where one decision of it has that cut
  const coverage = ["R1", "R2"].map((rule) => entry(`${runId(a)} (decision 1)`, rule));
  const numbers = ruleNumbering(coverageRules(coverage), [{ decision: a, ruleIds: ["R2", "R1", "R3"] }]);
  assert.equal(numbers(a, "R2"), 2);
  assert.equal(numbers(`${runId(a)} (decision 1)`, "R1"), 1);
  assert.equal(numbers(a, "R3"), undefined);
  assert.equal(numbers(`other_${"z".repeat(250)}`, "R1"), undefined, "a decision the lists do not hold");
  assert.equal(coverageLine([`${runId(a)} (decision 1)/R2`], numbers, a), "No case decides rule 2.");
  assert.equal(
    coverageLine([`${runId(a)} (decision 1)/R2`], numbers, "other"),
    `No case decides rule 2 of ${runId(a)} (decision 1).`,
  );
  // two cut decisions that share their first 200 characters: neither is found by a whole id, each by its own key
  const both = ruleNumbering([
    { decision: `${runId(a)} (decision 1)`, ruleIds: ["R1"] },
    { decision: `${runId(b)} (decision 2)`, ruleIds: ["R9", "R1"] },
  ]);
  assert.equal(both(`${runId(b)} (decision 2)`, "R1"), 2);
  assert.equal(both(a, "R1"), undefined);
});
