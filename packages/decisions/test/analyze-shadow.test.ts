/**
 * The shadow and duplicate checks of analyzeDecision (analyze.ts): an index of
 * the earlier rules' entries finds what a comparison of every earlier rule
 * with every later one found, the findings and their order alike. The pairwise
 * loop is kept here as the reference, which asks the simulator whether two
 * rules' results agree under ANY; random tables of every hit policy run
 * through both. Under ANY the analysis names a shadowed rule only where the
 * results certainly differ, so where an entry computes a result it names a
 * part of what the reference names, and never anything else. Past its bound
 * of steps, which every table of a file shares, the search stops and the
 * check names duplicates alone, in that table and in the later ones.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";

import { analyzeDecision, type DecisionFinding, earlierRuleOf, SHADOW_BUDGET } from "../analyze.ts";
import { simulateDecision } from "../simulate.ts";

const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

const subsumes = (general: string[], specific: string[]): boolean =>
  general.length === specific.length &&
  general.every((entry, n) => isAny(entry) || entry.trim() === (specific[n] ?? "").trim());

/**
 * whether two rules of these tables yield the same results under ANY, as the simulator says: both match in a table
 * of the two with the outputs given, and it reports no violation (each pair of outputs and entries asked once)
 */
const agreed = new Map<string, boolean>();
const sameOutputs = (outputs: DecisionView["outputs"], a: string[], b: string[]): boolean => {
  const key = JSON.stringify([outputs.map((o) => [o.name, o.label]), a, b]);
  let same = agreed.get(key);
  if (same === undefined) {
    const decision: DecisionView = {
      id: "d",
      name: null,
      variable: "d",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy: "ANY",
      inputs: [{ id: "Input_0", label: "c0", expression: "c0", typeRef: "string", inputValues: [] }],
      outputs,
      rules: [
        { id: "Rule_0", when: ["-"], then: a },
        { id: "Rule_1", when: ["-"], then: b },
      ],
      requires: { inputData: [], decisions: [] },
    };
    const derived = {
      name: null,
      decisions: [decision],
      inputData: [],
      stats: { decisions: 1, inputData: 0, rules: 2 },
    };
    const outcome = simulateDecision(derived, { c0: "v" }).decisions[0]!;
    assert.deepEqual(outcome.matchedRules, ["Rule_0", "Rule_1"], `${key}: both rules match`);
    same = outcome.violation === undefined;
    agreed.set(key, same);
  }
  return same;
};

/** a finding of the check: its code, the rule it is about and the earlier rule its message names */
interface Shadow {
  readonly code: string;
  readonly rule: string;
  readonly other: string;
}

/** the check as it compared every pair of rules, kept as the reference: under ANY, by what the simulator says */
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
        if (policy === "ANY" && sameOutputs(view.outputs, before.then, rule.then)) continue;
        found.push({ code: "rule-shadowed", rule: rule.id, other: before.id });
      }
      break;
    }
  }
  return found;
}

const POLICIES: HitPolicy[] = ["UNIQUE", "FIRST", "ANY", "PRIORITY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"];

/** the earlier rule a finding's message names beside the rule it is about */
const otherOf = (f: { message: string; rule?: string }): string | undefined =>
  [...f.message.matchAll(/'([^']*)'/g)].map((m) => m[1]).find((id) => id !== f.rule);

/**
 * random tables of every hit policy of `count`, their input entries drawn from `entries`, through the analysis and
 * the reference: what each names, and how many findings were compared
 */
function compareRandom(entries: readonly string[], count: number) {
  // literals, and entries that compute a result the engine may read as one of them (10, null, null, "x")
  const literals = ['"x"', '"y"', ' "x" ', "10", "10.0", "", "null"];
  const outputs = [...literals, "5 + 5", "null + 1", '"x', '"" + "x"'];
  let seed = 41;
  // a draw from the seed's high bits: its low bits repeat every few draws (the lowest three every eight), which once
  // made nearly every rule of these tables a duplicate of an earlier one and none a shadowed one
  const next = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((seed / 2 ** 31) * n);
  };
  let compared = 0;
  const shadowed = new Map<HitPolicy, number>();
  // under ANY, where an entry computes a result: the shadows the analysis names, and the ones it leaves to the
  // reference since the results may agree
  let claimed = 0;
  let left = 0;
  for (let i = 0; i < count; i++) {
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
    const all = reference(decision);
    const computing = policy === "ANY" && rules.some((r) => r.then.some((entry) => !literals.includes(entry)));
    // where every result is a literal the analysis names what the reference names; else a part of it
    const named = new Set(found.map((f) => f.rule));
    const expected = computing ? all.filter((e) => named.has(e.rule)) : all;
    if (computing) {
      claimed += expected.filter((e) => e.code === "rule-shadowed").length;
      left += all.length - expected.length;
    }
    compared += expected.length;
    const shadows = expected.filter((e) => e.code === "rule-shadowed").length;
    shadowed.set(policy, (shadowed.get(policy) ?? 0) + shadows);
    assert.deepEqual(
      found.map((f) => ({ severity: f.severity, code: f.code, decision: f.decision, rule: f.rule, other: otherOf(f) })),
      expected.map((e) => ({ severity: "WARN", code: e.code, decision: "d", rule: e.rule, other: e.other })),
      `table ${i} (${policy}): ${JSON.stringify(rules).slice(0, 2_000)}`,
    );
  }
  return { compared, shadowed, claimed, left };
}

test("the shadow and duplicate findings are the pairwise comparison's: random tables of every hit policy", () => {
  // few distinct entries, so that rules subsume each other often; spaces around a test and a rule of
  // another arity (a broken table) among them, and rules that leave outputs out or write one past them
  const entries = ["-", "", " - ", '"a"', ' "a" ', '"b"', ">= 3", "< 3"];
  const { compared, shadowed, claimed, left } = compareRandom(entries, 3_000);
  assert.ok(compared > 1_000, `${compared} findings compared`);
  for (const policy of ["FIRST", "UNIQUE", "ANY"] as const) {
    assert.ok((shadowed.get(policy) ?? 0) > 100, `${policy}: ${shadowed.get(policy) ?? 0} shadowed rules compared`);
  }
  assert.ok(claimed > 100 && left > 50, `ANY with computed results: ${claimed} shadows named, ${left} left`);
});

test("the shadow and duplicate findings are the pairwise comparison's where entries are longer than 16,383 code units", () => {
  // the analysis numbers each entry by its text, a long one by its pieces (text-numbers.ts): two of one length that
  // differ in their last unit, one of them padded with spaces, beside short ones
  const long = (k: number): string => `"${"a".repeat(16_390)}${k}"`;
  const entries = ["-", "", long(0), ` ${long(0)}  `, long(1), '"a"', ">= 3"];
  const { compared, shadowed } = compareRandom(entries, 600);
  assert.ok(compared > 200, `${compared} findings compared`);
  for (const policy of ["FIRST", "UNIQUE"] as const) {
    assert.ok((shadowed.get(policy) ?? 0) > 20, `${policy}: ${shadowed.get(policy) ?? 0} shadowed rules compared`);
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
  // per case: the outputs, each rule's entries, whether the simulator reports a violation and, where it differs from
  // that, whether the analysis names the later rule
  const cases: [string, string[], string[], string[], boolean, boolean?][] = [
    ["one number written two ways", ["a"], ["10"], ["10.0"], false],
    ["an empty entry and null", ["a"], [""], ["null"], false],
    ["an entry the rule leaves out and null", ["a", "b"], ['"x"', "null"], ['"x"'], false],
    ["no output entries, and null and an empty one", ["a", "b"], [], ["null", ""], false],
    ["two outputs of one key, the last agreeing", ["a", "a"], ['"x"', '"z"'], ['"y"', '"z"'], false],
    ["two outputs of one label, the last agreeing", ["|g", "g|G"], ['"x"', '"z"'], ['"y"', '"z"'], false],
    ["an entry past the outputs", ["a"], ['"x"', '"p"'], ['"x"', '"q"'], false],
    // a result an entry computes may be the other rule's: no claim on it, though a literal beside it can differ
    ["a sum and the number it gives", ["a"], ["5 + 5"], ["10.0"], false],
    ["null + 1 and an entry the rule leaves out", ["a", "b"], ['"x"', "null + 1"], ['"x"'], false],
    ["an entry with a syntax error and null + 1", ["a"], ['"x'], ["null + 1"], false],
    ["a sum beside literals that differ", ["a", "b"], ['"x"', "5 + 5"], ['"y"', "5 + 5"], true],
    ["a sum and a number it does not give: the analysis computes none", ["a"], ["5 + 5"], ["11"], true, false],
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
  for (const [what, outputs, first, second, differ, claim = differ] of cases) {
    const derived = table(outputs, first, second);
    const outcome = simulateDecision(derived, { amount: 2 }).decisions[0]!;
    assert.deepEqual(outcome.matchedRules, ["Rule_0", "Rule_1"], `${what}: both rules match`);
    assert.equal(
      outcome.violation !== undefined,
      differ,
      `${what}: the simulator ${differ ? "reports" : "sees no"} violation`,
    );
    assert.deepEqual(named(derived), claim ? ["rule-shadowed Rule_1"] : [], what);
  }
});

/**
 * The table whose shadow search passes its bound: the first 1,024 rules hold every mix of "-" and "v" in 10 columns
 * and close with "q" (the first subsumes the others); the rules after them test "v" throughout and close with a
 * value of their own, so no earlier rule subsumes one, and the search for each takes every one of the 2,047 nodes of
 * those 10 columns from its stack. `after` are rules added at its end.
 */
const COLUMNS = 10;
const NODES = 2 ** (COLUMNS + 1) - 1;
const MIXES = 2 ** COLUMNS;
const UNSUBSUMED = Math.ceil(SHADOW_BUDGET / NODES) + 10;
const BOUNDED = MIXES + UNSUBSUMED;
function bounded(hitPolicy: HitPolicy, after: { when: string[]; then: string[] }[] = []): DecisionView {
  const rules = [
    ...Array.from({ length: MIXES }, (_, i) => ({
      when: [...Array.from({ length: COLUMNS }, (_, k) => ((i >> k) & 1 ? '"v"' : "-")), '"q"'],
      then: ['"x"'],
    })),
    ...Array.from({ length: UNSUBSUMED }, (_, j) => ({
      when: [...Array.from({ length: COLUMNS }, () => '"v"'), `"r${j}"`],
      then: ['"y"'],
    })),
    ...after,
  ];
  return {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: Array.from({ length: COLUMNS + 1 }, (_, c) => ({
      id: `Input_${c}`,
      label: `c${c}`,
      expression: `c${c}`,
      typeRef: "string",
      inputValues: [],
    })),
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: rules.map((r, i) => ({ id: `Rule_${i}`, ...r })),
    requires: { inputData: [], decisions: [] },
  };
}

/** a file of the decisions given */
const fileOf = (...decisions: DecisionView[]): DerivedDecision => ({
  name: null,
  decisions,
  inputData: [],
  stats: { decisions: decisions.length, inputData: 0, rules: decisions.reduce((s, d) => s + d.rules.length, 0) },
});

/** the rule the shadow check's INFO names, by its number */
const stopOf = (f: { rule?: string }): number => Number(/^Rule_(\d+)$/.exec(f.rule ?? "")?.[1]);

test("the shadow check is bounded by its steps, each node its search takes from its stack: past them it names where it stopped, as an INFO, and then names a rule only as a duplicate", () => {
  // past the bound: a rule identical to the first, one identical to a rule after the mixes, and one the first
  // subsumes that is identical to none
  const after = [
    { when: [...Array.from({ length: COLUMNS }, () => "-"), '"q"'], then: ['"z"'] },
    { when: [...Array.from({ length: COLUMNS }, () => '"v"'), '"r3"'], then: ['"z"'] },
    { when: ['"w"', ...Array.from({ length: COLUMNS - 1 }, () => "-"), '"q"'], then: ['"z"'] },
  ];
  const n = BOUNDED;
  // the first rules' searches take some 20 steps each (under ANY one, as their results are the first one's), so the
  // bound stops the search for an unsubsumed rule at most 16 before the one whose search would pass it alone
  const last = MIXES + Math.floor(SHADOW_BUDGET / NODES);
  for (const policy of ["FIRST", "UNIQUE", "ANY"] as const) {
    const { findings, ok } = analyzeDecision(fileOf(bounded(policy, after)));
    assert.equal(ok, true, policy);
    const infos = findings.filter((f) => f.severity === "INFO" && f.code === "rules-shadow-unchecked");
    assert.equal(infos.length, 1, `${policy}: ${JSON.stringify(findings.filter((f) => f.severity === "INFO"))}`);
    const stop = stopOf(infos[0]!);
    assert.ok(stop >= last - 16 && stop <= last, `${policy}: stopped at ${stop}, the bound passes at ${last}`);
    assert.equal(
      infos[0]!.message,
      `decision 'd': the shadow check stopped at rule 'Rule_${stop}' (${(stop + 1).toLocaleString("en-US")} of ` +
        `${(n + 3).toLocaleString("en-US")}), at its bound of ${SHADOW_BUDGET.toLocaleString("en-US")} steps, ` +
        "which the decision tables of the file share, so that rule and the ones after it are named only as a " +
        "duplicate of an earlier rule",
    );
    // past the bound, the rules identical to an earlier one are named as before, and the one the first subsumes not
    const shadows = findings.filter((f) => f.code === "duplicate-rule" || f.code === "rule-shadowed");
    assert.deepEqual(
      shadows.filter((f) => Number(f.rule?.slice("Rule_".length)) >= stop).map((f) => [f.code, f.rule, otherOf(f)]),
      [
        ["duplicate-rule", `Rule_${n}`, "Rule_0"],
        ["duplicate-rule", `Rule_${n + 1}`, `Rule_${MIXES + 3}`],
      ],
      policy,
    );
    // before it, what the comparison of every pair names: under FIRST and UNIQUE each mix but the first shadowed
    if (policy !== "ANY") {
      assert.deepEqual(
        shadows.filter((f) => Number(f.rule?.slice("Rule_".length)) < stop).map((f) => [f.code, f.rule, otherOf(f)]),
        Array.from({ length: MIXES - 1 }, (_, i) => ["rule-shadowed", `Rule_${i + 1}`, "Rule_0"]),
        policy,
      );
    }
  }
});

test("the shadow check's bound is the file's: once one table spends it, a later table names a rule only as a duplicate, which the INFO of the table it stopped in counts", () => {
  // a table of a rule that subsumes the next one and is identical to the third: on its own, a shadowed rule and a
  // duplicate; and a table of one rule, which has nothing to search
  const later = (id: string, when: string[]): DecisionView => ({
    ...bounded("FIRST"),
    id,
    variable: id,
    inputs: [{ id: "Input_0", label: "c0", expression: "c0", typeRef: "string", inputValues: [] }],
    rules: when.map((w, i) => ({ id: `Rule_${i}`, when: [w], then: [`"r${i}"`] })),
  });
  const general = later("e", ["-", '"a"', ""]);
  const single = later("f", ['"a"']);
  const named = (f: DecisionFinding): string[] => [f.severity, f.code, f.decision ?? "", f.rule ?? ""];
  assert.deepEqual(analyzeDecision(fileOf(general)).findings.map(named), [
    ["WARN", "rule-shadowed", "e", "Rule_1"],
    ["WARN", "duplicate-rule", "e", "Rule_2"],
  ]);
  const { findings } = analyzeDecision(fileOf(bounded("FIRST"), general, single));
  const first = findings.filter((f) => f.decision === "d" && f.severity === "INFO");
  assert.equal(first.length, 1, JSON.stringify(first));
  const stop = stopOf(first[0]!);
  assert.deepEqual(
    findings.filter((f) => f.decision !== "d").map(named),
    [["WARN", "duplicate-rule", "e", "Rule_2"]],
    "the later table names the duplicate, not the shadowed rule, and the table of one rule nothing",
  );
  assert.ok(first[0]!.message.includes(`stopped at rule 'Rule_${stop}'`), first[0]!.message);
  assert.ok(
    first[0]!.message.endsWith(
      `steps, which the decision tables of the file share, so that rule, the ones after it and the rules of 1 later ` +
        "table are named only as a duplicate of an earlier rule",
    ),
    first[0]!.message,
  );
});

test("a rule's identity is the numbers of its entries: no Map is asked about one longer than 16,383 code units", () => {
  // V8 hashes a longer string by its length alone, so the identities of 960 rules of a string of 4,100 backslash
  // pairs, each twice as long once written as JSON, were each compared with every one as long: looked up four times
  // for each rule they took 2.9 seconds, then once and kept once 1.8. Now an identity is a number of the numbers of
  // its entries (entryNumbersOf), and no key is that long
  const rules = Array.from({ length: 60 }, (_, k) => ({
    id: `Rule_${k}`,
    when: [`"${"\\\\".repeat(4_100)}${k}"`],
    then: [`"x${k}"`],
  }));
  for (const hitPolicy of ["UNIQUE", "FIRST", "ANY"] as const) {
    const decision: DecisionView = {
      id: "d",
      name: null,
      variable: "d",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy,
      inputs: [{ id: "Input_0", label: "x", expression: "x", typeRef: "string", inputValues: [] }],
      outputs: [{ id: "Output_0", name: "d", label: "", typeRef: "string", outputValues: [] }],
      rules,
      requires: { inputData: [], decisions: [] },
    };
    const asked = new Map<string, number>();
    const { get, has, set } = Map.prototype;
    const count = (name: string, key: unknown): void => {
      if (typeof key === "string" && key.length > 16_383) asked.set(name, (asked.get(name) ?? 0) + 1);
    };
    Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) {
      count("get", key);
      return get.call(this, key);
    };
    Map.prototype.has = function (this: Map<unknown, unknown>, key: unknown) {
      count("has", key);
      return has.call(this, key);
    };
    Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
      count("set", key);
      return set.call(this, key, value);
    };
    try {
      analyzeDecision(fileOf(decision));
    } finally {
      Object.assign(Map.prototype, { get, has, set });
    }
    assert.deepEqual(Object.fromEntries(asked), {}, hitPolicy);
  }
});

test("a duplicate's and a shadowed rule's finding holds the earlier rule's id once, in its message: the analysis is written out no longer than before", () => {
  // a field that held it again doubled the analysis's JSON where the earlier id is long: 3,000 duplicates of a rule
  // whose id is 100,000 characters wrote out 600,000,000 characters, past what a string holds, where main wrote 300
  const long = "r".repeat(10_000);
  for (const [hitPolicy, first, later, code] of [
    ["UNIQUE", '"v"', '"v"', "duplicate-rule"],
    ["FIRST", "-", '"v"', "rule-shadowed"],
  ] as const) {
    const rules = [
      { id: long, when: [first], then: ['"a"'] },
      ...Array.from({ length: 1_000 }, (_, k) => ({ id: `R${k}`, when: [later], then: ['"a"'] })),
    ];
    const decision: DecisionView = {
      id: "d",
      name: null,
      variable: "d",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy,
      inputs: [{ id: "Input_0", label: "x", expression: "x", typeRef: "string", inputValues: [] }],
      outputs: [{ id: "Output_0", name: "d", label: "", typeRef: "string", outputValues: [] }],
      rules,
      requires: { inputData: [], decisions: [] },
    };
    const named = analyzeDecision(fileOf(decision)).findings.filter((f) => f.code === code);
    assert.equal(named.length, 1_000, hitPolicy);
    const written = JSON.stringify(named).length;
    assert.ok(written < 1_000 * (long.length + 300), `${hitPolicy}: ${written} characters`);
  }
});

test("earlierRuleOf reads the earlier rule a rule finding names by its place, whatever its ids quote of the message around them", () => {
  const ids = [
    "A'B",
    "x' tests exactly the same inputs as 'y",
    "' matches whenever it does",
    "' — every match violates UNIQUE",
    "\u0000",
    "",
  ];
  for (const [hitPolicy, first, code] of [
    ["UNIQUE", '"v"', "duplicate-rule"],
    ["UNIQUE", "-", "rule-shadowed"],
    ["ANY", "-", "rule-shadowed"],
    ["FIRST", "-", "rule-shadowed"],
  ] as const) {
    for (const before of ids) {
      for (const later of ids) {
        if (later === before) continue;
        const decision: DecisionView = {
          id: "d",
          name: null,
          variable: "d",
          typeRef: "string",
          kind: "decisionTable",
          hitPolicy,
          inputs: [{ id: "Input_0", label: "x", expression: "x", typeRef: "string", inputValues: [] }],
          outputs: [{ id: "Output_0", name: "d", label: "", typeRef: "string", outputValues: [] }],
          rules: [
            { id: before, when: [first], then: ['"a"'] },
            // a different result: under ANY a rule is shadowed only where the results certainly differ
            { id: later, when: ['"v"'], then: ['"b"'] },
          ],
          requires: { inputData: [], decisions: [] },
        };
        const file = fileOf(decision);
        const [found] = analyzeDecision(file).findings.filter((f) => f.code === code);
        const what = `${hitPolicy} ${JSON.stringify([before, later])}`;
        assert.ok(found, what);
        // a finding names no rule without an id (`at`), its message still does
        assert.equal(found.rule, later === "" ? undefined : later, what);
        assert.equal(earlierRuleOf(found, file), before, what);
      }
    }
  }
  assert.equal(
    earlierRuleOf({ severity: "WARN", code: "rule-shadowed", message: "an earlier rule", rule: "r" }, fileOf()),
    undefined,
  );
  assert.equal(
    earlierRuleOf({ severity: "INFO", code: "variables", message: "rule 'r'", rule: "r" }, fileOf()),
    undefined,
  );
});

test("an INFO of a check its bound stopped names the decision and the rule by their ids cut at 40 characters in its message: a long id is in no field", () => {
  // the INFO wrote each table's id whole in its message beside its decision field, which no step counts: 425 tables
  // with ids of 16,000 backslashes after a table that spent the bound made the analysis's JSON outgrow what a string
  // holds, where main's did not
  const long = (tag: string): string => `${tag}${"\\".repeat(20_000)}`;
  const decision = (id: string, rules: Array<{ id: string; when: string }>): DecisionView => ({
    id,
    name: null,
    variable: id,
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy: "UNIQUE",
    inputs: [{ id: `${id}_in`, label: "x", expression: "x", typeRef: "number", inputValues: [] }],
    outputs: [{ id: `${id}_out`, name: id, label: "", typeRef: "string", outputValues: [] }],
    rules: rules.map((r) => ({ id: r.id, when: [r.when], then: ['"a"'] })),
    requires: { inputData: [], decisions: [] },
  });
  // every rule overlaps the first: the overlap check stops in the first table, at a rule with a long id (each but the
  // first has one)
  const first = decision(
    long("a"),
    Array.from({ length: 2_500 }, (_, i) => ({
      id: i === 0 ? "R0" : `${long("r")}${i}`,
      when: i === 0 ? ">= 0" : `${i}`,
    })),
  );
  const later = [long("b"), long("c"), long("d")].map((id) =>
    decision(id, [
      { id: "R0", when: "1" },
      { id: "R1", when: "2" },
    ]),
  );
  const file: DerivedDecision = { ...fileOf(first), decisions: [first, ...later] };
  const infos = analyzeDecision(file).findings.filter((f) => f.code.endsWith("-unchecked"));
  assert.deepEqual(
    infos.map((f) => [f.code, f.decision, f.rule]),
    [["rules-overlap-unchecked", undefined, undefined]],
    "one INFO for the file, without fields",
  );
  for (const info of infos) assert.ok(info.message.length < 600, `${info.code}: ${info.message.length} characters`);
  assert.ok(infos[0]!.message.includes("and the rules of 3 later tables"), infos[0]!.message.slice(-200));
});

test("each check's INFO counts the later tables it would have taken a step in: the shadow and the overlap bound spent in different tables, under every hit policy", () => {
  const table = (id: string, hitPolicy: HitPolicy | undefined, rules: Array<[string, string]>): DecisionView => ({
    id,
    name: null,
    variable: id,
    typeRef: "string",
    kind: "decisionTable",
    ...(hitPolicy ? { hitPolicy } : {}),
    inputs: [{ id: `${id}_in`, label: "x", expression: "x", typeRef: "number", inputValues: [] }],
    outputs: [{ id: `${id}_out`, name: id, label: "", typeRef: "string", outputValues: [] }],
    rules: rules.map(([when, then], i) => ({ id: `${id}_${i}`, when: [when], then: [then] })),
    requires: { inputData: [], decisions: [] },
  });
  // every rule overlaps the first: the overlap check stops in this table, the shadow check having stopped before it
  const overlapping = table(
    "o",
    "UNIQUE",
    Array.from({ length: 2_500 }, (_, i): [string, string] => [i === 0 ? ">= 0" : `${i}`, '"a"']),
  );
  const later = [
    table("pair", "UNIQUE", [
      ["1", '"a"'],
      ["2", '"b"'],
    ]),
    table("differing", "ANY", [
      ["> 1", '"a"'],
      ["< 5", '"b"'],
    ]),
    table("agreeing", "ANY", [
      ["> 1", '"a"'],
      ["< 5", '"a"'],
    ]),
    table("first", "FIRST", [
      ["> 1", '"a"'],
      ["< 5", '"b"'],
    ]),
    table("single", "UNIQUE", [["1", '"a"']]),
    table("duplicate", "UNIQUE", [
      ["1", '"a"'],
      ["1", '"a"'],
    ]),
    table("unknown", undefined, [
      ["1", '"a"'],
      ["2", '"b"'],
    ]),
  ];
  const { findings } = analyzeDecision(fileOf(bounded("FIRST"), overlapping, ...later));
  const infos = findings.filter((f) => f.severity === "INFO");
  assert.deepEqual(
    infos.map((f) => [f.code, f.decision]),
    [
      ["rules-shadow-unchecked", "d"],
      ["rules-overlap-unchecked", "o"],
    ],
  );
  // the shadow check would search every later table of two rules, the overlapping one included; the overlap check
  // would compare the pairs of the UNIQUE table, both ANY tables (results that agree are compared too) and the one
  // without a hit policy (UNIQUE), not the FIRST table, the one of one rule nor the duplicate the shadow check names
  assert.ok(
    infos[0]!.message.endsWith("the rules of 7 later tables are named only as a duplicate of an earlier rule"),
    infos[0]!.message,
  );
  assert.ok(infos[1]!.message.endsWith("the rules of 4 later tables are not checked for one"), infos[1]!.message);
});
