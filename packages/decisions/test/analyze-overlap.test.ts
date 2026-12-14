/**
 * The overlap check of analyzeDecision (analyze.ts, overlap.ts): under UNIQUE,
 * and under ANY where the results differ, two rules that one input can match
 * together are named, with that input. Only what is certain from the model:
 * every example a finding gives is run through the simulator here and matches
 * both rules, and on random tables of the shapes the check reads, the first
 * earlier rule a later one overlaps with is the one a search over every value
 * that matters finds.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";

import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";
import { evaluate, parseUnaryTests, unaryTest } from "feelin";

import type * as Analyze from "../analyze.ts";
import { analyzeDecision, type DecisionFinding, numberText } from "../analyze.ts";
import { checkDecision } from "../gate.ts";
import {
  cellOf,
  ENGINE_CALL_STEPS,
  ENGINE_CHAR_STEPS,
  FINDING_CHARS,
  hasShortSpaceRuns,
  MAX_SPACE_RUN,
  mayReadAsCell,
  OVERLAP_BUDGET,
  VARIABLE_CHARS,
  WRITE_STEPS,
} from "../overlap.ts";
import { simulateDecision } from "../simulate.ts";
import { Fastest, fastestCpuMs, timeWords } from "./cpu-time.ts";
import type * as FeelinCounted from "./feelin-counted.ts";
import { view } from "./fixtures.ts";

const EXAMPLE = join(import.meta.dirname, "../../../process-documentation/processes");
const CREDIT = readFileSync(join(EXAMPLE, "credit-limit-check.dmn"), "utf8");
const CREDIT_TESTS = readFileSync(join(EXAMPLE, "credit-limit-check.tests.yaml"), "utf8");
const withPolicy = (policy: string): string => CREDIT.replace('hitPolicy="FIRST"', `hitPolicy="${policy}"`);

const overlaps = (derived: DerivedDecision): DecisionFinding[] =>
  analyzeDecision(derived).findings.filter((f) => f.code === "rules-overlap");

/** a column of a test table: its expression, and its type, allowed values and label when given */
interface Column {
  readonly expression: string;
  readonly typeRef?: string;
  readonly inputValues?: string[];
}

/** a decision table of the given columns and rules (`when` per column, `then` one output) */
function table(
  hitPolicy: HitPolicy,
  columns: readonly (Column | string)[],
  rules: readonly { when: string[]; then?: string[] }[],
  extra: Partial<DerivedDecision> = {},
): DerivedDecision {
  const decision: DecisionView = {
    id: "d",
    name: null,
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: columns.map((c, n) => {
      const column = typeof c === "string" ? { expression: c } : c;
      return {
        id: `Input_${n}`,
        label: `c${n}`,
        expression: column.expression,
        typeRef: column.typeRef ?? "",
        inputValues: column.inputValues ?? [],
      };
    }),
    outputs: [{ id: "Output_1", name: "o", label: "o", typeRef: "string", outputValues: [] }],
    rules: rules.map((r, n) => ({ id: `Rule_${n}`, when: r.when, then: r.then ?? [`"r${n}"`] })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision, ...(extra.decisions ?? [])],
    inputData: extra.inputData ?? [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
  };
}

/** the example of the one overlap of two one-column rules, or undefined when none is named */
function pair(typeRef: string, a: string, b: string, inputValues?: string[]): DecisionFinding["example"] {
  const found = overlaps(table("UNIQUE", [{ expression: "x", typeRef, inputValues }], [{ when: [a] }, { when: [b] }]));
  assert.ok(found.length <= 1, `${a} / ${b}: at most one finding`);
  if (found[0]) assert.equal(found[0].rule, "Rule_1", `${a} / ${b}: about the later rule`);
  return found[0]?.example;
}

/** each finding's example, simulated: the rules it names both match it */
function assertCertain(derived: DerivedDecision, findings: readonly DecisionFinding[], what: string): void {
  for (const f of findings) {
    const [earlier] = [...f.message.matchAll(/'([^']*)'/g)].map((m) => m[1]).filter((id) => id !== f.rule);
    const outcome = simulateDecision(derived, f.example ?? {}).decisions.find((d) => d.id === f.decision);
    assert.ok(outcome, `${what}: the decision runs`);
    assert.ok(
      outcome.matchedRules.includes(f.rule!) && outcome.matchedRules.includes(earlier!),
      `${what}: ${JSON.stringify(f.example)} matches ${f.rule} and ${earlier}, got ${outcome.matchedRules.join(", ")}`,
    );
    assert.match(outcome.violation ?? "", /hit policy violated/, `${what}: the simulator reports the violation`);
  }
}

test("the example decision under UNIQUE: each rule after the first matches one input together with an earlier one, named with it", () => {
  const unique = view(withPolicy("UNIQUE"));
  const found = overlaps(unique);
  assert.deepEqual(
    found.map((f) => [f.severity, f.decision, f.rule, f.message, f.example]),
    [
      [
        "WARN",
        "credit-limit-check",
        "Rule_too_many_overdue",
        "rules 'Rule_blocked_customer' and 'Rule_too_many_overdue' both match one input " +
          '(customerSegment "blocked", overdueInvoices 3): it violates UNIQUE',
        { customerSegment: "blocked", overdueInvoices: 3 },
      ],
      [
        "WARN",
        "credit-limit-check",
        "Rule_key_account",
        "rules 'Rule_too_many_overdue' and 'Rule_key_account' both match one input " +
          '(customerSegment "key-account", orderValue 50000, overdueInvoices 3): it violates UNIQUE',
        { customerSegment: "key-account", orderValue: 50000, overdueInvoices: 3 },
      ],
      [
        "WARN",
        "credit-limit-check",
        "Rule_small_order",
        "rules 'Rule_blocked_customer' and 'Rule_small_order' both match one input " +
          '(customerSegment "blocked", orderValue 1000, overdueInvoices 0): it violates UNIQUE',
        { customerSegment: "blocked", orderValue: 1000, overdueInvoices: 0 },
      ],
      [
        "WARN",
        "credit-limit-check",
        "Rule_manual_review",
        "rules 'Rule_blocked_customer' and 'Rule_manual_review' both match one input " +
          '(customerSegment "blocked"): it violates UNIQUE',
        { customerSegment: "blocked" },
      ],
    ],
  );
  assertCertain(unique, found, "the example under UNIQUE");
  assert.deepEqual(
    analyzeDecision(unique).findings.filter((f) => f.code !== "rules-overlap"),
    [],
    "nothing else: the old checks only compared an earlier rule that subsumes a later one",
  );

  // the overlap the probe found: two ranges, <= 50000 and <= 1000, which only interval arithmetic compares
  const ranges = overlaps(
    view(
      withPolicy("UNIQUE").replace(
        /<rule id="Rule_blocked_customer">[\s\S]*?<rule id="Rule_key_account">/,
        '<rule id="Rule_key_account">',
      ),
    ),
  ).find((f) => f.rule === "Rule_small_order");
  assert.deepEqual(ranges?.example, { customerSegment: "key-account", orderValue: 1000, overdueInvoices: 0 });

  for (const policy of ["FIRST", "PRIORITY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"]) {
    assert.deepEqual(overlaps(view(withPolicy(policy))), [], `${policy} allows rules to match together`);
  }
});

test("the gate reports each overlap as a WARN on the model, never an ERROR: the cases still run", () => {
  const result = checkDecision("processes/credit-limit-check.dmn", withPolicy("UNIQUE"), CREDIT_TESTS);
  assert.deepEqual(
    result.findings.map((f) => [f.severity, f.ruleId, f.file]),
    Array.from({ length: 4 }, () => ["WARN", "decision/rules-overlap", "processes/credit-limit-check.dmn"]),
  );
  assert.equal(
    result.findings[0]?.message,
    "(credit-limit-check/Rule_too_many_overdue) rules 'Rule_blocked_customer' and 'Rule_too_many_overdue' both " +
      'match one input (customerSegment "blocked", overdueInvoices 3): it violates UNIQUE',
  );
  assert.deepEqual([result.cases, result.failedCases], [7, 0]);
});

test("numbers, ranges and their lists: an overlap is named with a value both accept, a touching or disjoint pair is not", () => {
  const cases: [string, string, unknown][] = [
    ["<= 50000", "<= 1000", 1000],
    ["< 3", ">= 3", undefined],
    ["[1..5)", "[5..10]", undefined],
    ["(1..5]", "[5..10]", 5],
    ["]1..5[", "[4..4]", 4],
    ["> 10", "< 0, > 20", 21],
    ["not([1..5])", "3", undefined],
    ["not(3)", "[3..4]", 4],
    ["!= 5", "5", undefined],
    ["= 5", "5", 5],
    ["-2", "[-5..0]", -2],
    ["1, 7", "[5..10]", 7],
    ["< 0.5", ">= 0.25", 0.25],
  ];
  for (const [a, b, value] of cases) {
    assert.deepEqual(pair("number", a, b), value === undefined ? undefined : { x: value }, `${a} / ${b}`);
  }
  // an integer column takes no fraction: the two ranges share none
  assert.deepEqual(pair("number", "(1..2)", "(1.5..3)"), { x: 1.8 });
  // a value between two ends is a short decimal, not their midpoint's binary noise
  assert.deepEqual(pair("number", "(0.1..0.2)", "-"), { x: 0.15 });
  // the one number between two ends, however long; none where the ends are next to each other (one ulp apart)
  assert.deepEqual(pair("number", "(0.5..0.5000000000000002)", "-"), { x: 0.5000000000000001 });
  assert.equal(pair("number", "(0.5..0.5000000000000001)", "-"), undefined);
  assert.equal(pair("integer", "(0.5..0.5000000000000002)", "-"), undefined);
  // past 2 ** 53 every number is whole: a short one between the ends, in an integer column too
  const huge = "(100000000000000000000..1000000000000000000000)";
  assert.deepEqual(pair("number", huge, "-"), { x: 6e20 });
  assert.deepEqual(pair("integer", huge, "-"), { x: 6e20 });
  assert.deepEqual(pair("integer", "(9007199254740992..9007199254741000)", "-"), { x: 9007199254740996 });
  // below -(2 ** 53) a number plus one is the same number again: the whole number between the ends is found anyway
  assert.deepEqual(pair("integer", "(-9007199254740996..4.75)", "-"), { x: -5000000000000000 });
  assert.equal(pair("integer", "(1..2)", "(1.5..3)"), undefined);
  assert.deepEqual(pair("long", "(1..3)", "(1.5..3)"), { x: 2 });
});

test("a number in a message is written as a cell writes it: no exponent", () => {
  const derived = table(
    "UNIQUE",
    [{ expression: "x", typeRef: "number" }],
    [{ when: ["1000000000000000000000"] }, { when: [">= 0.0000001, < -5"] }, { when: ["-"] }],
  );
  assert.deepEqual(
    overlaps(derived).map((f) => [f.message, f.example]),
    [
      ["rules 'Rule_0' and 'Rule_1' both match one input (x 1000000000000000000000): it violates UNIQUE", { x: 1e21 }],
      ["rules 'Rule_0' and 'Rule_2' both match one input (x 1000000000000000000000): it violates UNIQUE", { x: 1e21 }],
    ],
  );
  assert.equal(numberText(-0.0000001), "-0.0000001");
  assert.equal(numberText(5e-324), "5e-324", "too small for its digits: as JavaScript writes it");
});

test("the analysis loads and writes numbers as before where Intl formats at most 20 fraction digits, as on Node 20", () => {
  // a format of 100 fraction digits, made as the module loaded, threw on Node 20 (which designIQ local's bundle runs
  // on in Claude Desktop): the server ended before its first answer
  let seed = 11;
  const next = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const bits = new DataView(new ArrayBuffer(8));
  const values: number[] = [0, -0, 5e-324, -5e-324, 1e21, 1e-7, 1e-6, 1e-100, 1.5e-100, 1e-101, 123e-102, 1e300];
  values.push(Number.MAX_VALUE, Number.MIN_SAFE_INTEGER, 0.1 + 0.2, NaN, Infinity, -Infinity, 2 ** 70, -(2 ** -60));
  for (let i = 0; i < 20_000; i++) {
    if (i % 2 === 0) values.push((next() - 0.5) * 10 ** Math.floor(next() * 700 - 350));
    else {
      bits.setUint32(0, Math.floor(next() * 2 ** 32));
      bits.setUint32(4, Math.floor(next() * 2 ** 32));
      values.push(bits.getFloat64(0));
    }
  }
  const asText = (v: number): string => (Object.is(v, -0) ? "-0" : String(v));
  const child = `
    const RealFormat = Intl.NumberFormat;
    const check = (options) => {
      if (options && options.maximumFractionDigits > 20) throw new RangeError("maximumFractionDigits value is out of range.");
    };
    Intl.NumberFormat = function NumberFormat(locales, options) { check(options); return new RealFormat(locales, options); };
    const realLocale = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (locales, options) { check(options); return realLocale.call(this, locales, options); };
    const { numberText } = await import(${JSON.stringify(new URL("../analyze.ts", import.meta.url).href)});
    const values = JSON.parse(await new Response(process.stdin).text()).map(Number);
    process.stdout.write(JSON.stringify(values.map(numberText)));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", child], {
    input: JSON.stringify(values.map(asText)),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(run.status, 0, run.stderr);
  const written = JSON.parse(run.stdout) as string[];
  values.forEach((v, i) => {
    const text = v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 100 });
    assert.equal(written[i], Number(text) === v ? text : String(v), asText(v));
  });
});

test("a number in a message is written without a formatter of its own: 100,000 numbers in well under a second, as each was written before", () => {
  // a formatter made for each number took 30 microseconds: 52,900 overlaps of number columns took 5.2 seconds, where
  // main took 2.7
  let seed = 5;
  const next = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const values = Array.from({ length: 100_000 }, (_, i) =>
    i % 4 === 0
      ? Math.round(next() * 1e6)
      : i % 4 === 1
        ? next() * 10 ** Math.floor(next() * 40 - 20)
        : i % 4 === 2
          ? -next() * 1e25
          : Number((next() * 100).toFixed(2)),
  );
  values.push(0, -0, 5e-324, 1e21, 1e-7, Number.MAX_VALUE, Number.MIN_SAFE_INTEGER, 0.1 + 0.2);
  // the CPU time of this thread, which writes the numbers, the fastest of up to three runs: the runner shares its
  // cores with the other test files, and the process's time would count the garbage collector's threads too
  let written: string[] = [];
  const time = fastestCpuMs(() => (written = values.map((v) => numberText(v))), 1_000, { clock: "thread" });
  assert.ok(time.ms < 1_000, timeWords(time));
  for (let i = 0; i < values.length; i += i < 100_000 ? 10 : 1) {
    const v = values[i]!;
    const text = v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 100 });
    assert.equal(written[i], Number(text) === v ? text : String(v), String(v));
  }
});

test("strings and booleans: literal lists, not(...) of them, = and !=", () => {
  const strings: [string, string, unknown][] = [
    ['"a","b"', '"c"', undefined],
    ['"a","b"', 'not("a")', "b"],
    ['= "a"', '"a","c"', "a"],
    ['!= "a"', '"a"', undefined],
    ['"y", "z"', '"z", "x"', "z"],
    // a blank string is no value: the simulator reads it as a missing one
    ['""', '"", "x"', undefined],
  ];
  for (const [a, b, value] of strings) {
    assert.deepEqual(pair("string", a, b), value === undefined ? undefined : { x: value }, `${a} / ${b}`);
  }
  // two exclusions share every other string: the example is one neither names
  const other = pair("string", 'not("a")', 'not("b")');
  assert.ok(typeof other?.x === "string" && other.x !== "a" && other.x !== "b", JSON.stringify(other));

  const booleans: [string, string, unknown][] = [
    ["true", "false", undefined],
    ["not(true)", "false", false],
    ["= true", "true", true],
  ];
  for (const [a, b, value] of booleans) {
    assert.deepEqual(pair("boolean", a, b), value === undefined ? undefined : { x: value }, `${a} / ${b}`);
  }
  // a column without a type takes any of them, as a simulation does
  assert.deepEqual(pair("", '"a"', '"a","b"'), { x: "a" });
  assert.deepEqual(pair("Any", "> 3", "5"), { x: 5 });
});

test("allowed values bound the example: a value outside them is no input the model allows", () => {
  const allowed = ['"a"', '"b"'];
  assert.deepEqual(pair("string", 'not("a")', "-", allowed), { x: "b" });
  assert.equal(pair("string", '"c"', "-", allowed), undefined);
  assert.deepEqual(pair("number", "> 5", "-", ["[1..10]"]), { x: 10 });
  assert.equal(pair("number", "> 5", "-", ["[1..3]"]), undefined);
  // allowed values the check does not read leave a column it has to pick a value for unclaimed
  assert.equal(pair("number", "> 5", "-", ["< limit"]), undefined);
  // two exclusions within allowed values: one value they list that neither excludes, never a blank one
  assert.deepEqual(pair("string", 'not("a")', 'not("b")', ['"a"', '"b"', '"c"']), { x: "c" });
  assert.equal(pair("string", 'not("a")', 'not("b")', ['"a"', '"b"', '""']), undefined);
});

test("reading a column's allowed values counts against the bound: a list of literals by its values, one the engine parses by what its parser takes", () => {
  // a pair that overlaps in the column, so its example needs the column's allowed values
  const run = (inputValues: string[]): unknown[] =>
    analyzeDecision(
      table(
        "UNIQUE",
        [{ expression: "x", typeRef: "number", inputValues }],
        [{ when: ["[0..3]"] }, { when: ["[1..5]"] }],
      ),
    ).findings.map((f) => [f.severity, f.code, f.rule, f.example]);
  // 20,000 numbers are read as they are
  const numbers = Array.from({ length: 20_000 }, (_, i) => `${i}`);
  assert.deepEqual(run(numbers), [["WARN", "rules-overlap", "Rule_1", { x: 1 }]]);
  // ranges the engine parses as one list, which takes a time that grows with the square of its values: 1,000 of them
  // stay within the bound, 2,000 pass it
  const ranges = (n: number): string[] => Array.from({ length: n }, (_, i) => `[${2 * i}..${2 * i + 1}]`);
  assert.deepEqual(run(ranges(1_000)), [["WARN", "rules-overlap", "Rule_1", { x: 1 }]]);
  assert.deepEqual(run(ranges(2_000)), [["INFO", "rules-overlap-unchecked", "Rule_1", undefined]]);
});

test("allowed values are read only where an example needs them: a table of one rule, a pair its cells rule out and a column both rules leave open cost no step", () => {
  // 2,000 allowed ranges pass the bound once read (the test above)
  const costly = Array.from({ length: 2_000 }, (_, i) => `[${2 * i}..${2 * i + 1}]`);
  const decision = (id: string, rules: string[][], columns = 1): DecisionView => ({
    ...table(
      "UNIQUE",
      [
        { expression: "x", typeRef: "number", inputValues: costly },
        { expression: "y", typeRef: "number" },
      ].slice(0, columns),
      rules.map((when) => ({ when })),
    ).decisions[0]!,
    id,
    variable: id,
  });
  const decisions = [
    decision("d", [["[0..1]"]]),
    decision("e", [["[0..1]"], ["[5..6]"]]),
    decision(
      "f",
      [
        ["-", "[0..3]"],
        ["-", "[1..5]"],
      ],
      2,
    ),
    decision("g", [["[0..3]"], ["[1..5]"]]),
  ];
  const { findings } = analyzeDecision({
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: 4, inputData: 0, rules: 7 },
  });
  assert.deepEqual(
    findings.map((f) => [f.severity, f.code, f.decision, f.example]),
    [
      ["WARN", "rules-overlap", "f", { y: 1 }],
      ["INFO", "rules-overlap-unchecked", "g", undefined],
    ],
    "the steps are spent where an example first needs the allowed values, not before",
  );
});

test("allowed values of a shape the check does not read make no claim and cost no step: many words, or numbers it does not read, without a comma", () => {
  // the engine's parser takes a time that grows faster than its text for many tokens without a comma (20,000 words
  // took 5 seconds, 25,000 items "1." ran out of heap), so such a text never reaches it: 45,000 of them, which its
  // parse would cost past the bound, leave the rules with a cell in their column unclaimed as 3 do, and the check
  // goes on to the pair of another column
  for (const [typeRef, word, cells] of [
    ["string", "x", ['"v0","v1"', '"v1","v2"']],
    ["number", "1.", ["[0..2]", "[1..3]"]],
  ] as const) {
    for (const n of [3, 45_000]) {
      const inputValues = [Array.from({ length: n }, () => word).join(" ")];
      const { findings } = analyzeDecision(
        table(
          "UNIQUE",
          [
            { expression: "x", typeRef, inputValues },
            { expression: "y", typeRef: "number" },
          ],
          [{ when: [cells[0], "-"] }, { when: [cells[1], "-"] }, { when: ["-", "[0..3]"] }, { when: ["-", "[1..5]"] }],
        ),
      );
      assert.deepEqual(
        findings.map((f) => [f.severity, f.code, f.rule, f.example]),
        [["WARN", "rules-overlap", "Rule_3", { y: 1 }]],
        `${n} times ${word}`,
      );
    }
  }
});

/** what the check read of a text of allowed values before the pass (mayReadAsCell): the engine's parse of it, as it reads a cell */
function readWhole(text: string): boolean {
  let broken = false;
  const tree = parseUnaryTests(text, {}, undefined);
  tree.iterate({
    enter(node) {
      if (node.type.isError) broken = true;
    },
  });
  return !broken && cellOf(tree, text) !== undefined;
}

/**
 * a text of allowed values with a run of space in each place a cell of the shapes the check reads may hold one, none
 * of them a list of literals as a cell writes them (which the check reads as it is, without the engine's parser)
 */
const SPACED: Readonly<Record<string, (run: string) => string>> = {
  "at the start": (s) => s + "1,2",
  "at the end": (s) => "1,2" + s,
  "after a comparison": (s) => "<" + s + "1",
  "after a range's opening bracket": (s) => "[" + s + "1..2]",
  "before a range's dots": (s) => "[1" + s + "..2]",
  "after a range's dots": (s) => "[1.." + s + "2]",
  "before a range's closing bracket": (s) => "[1..2" + s + "]",
  "before a comma": (s) => "1" + s + ",2",
  "after a comma": (s) => "1," + s + "2",
  "after not": (s) => "not" + s + "(1)",
  "after not's bracket": (s) => "not(" + s + "1)",
  "before not's closing bracket": (s) => "not(1" + s + ")",
  "around a dash": (s) => s + "-" + s,
};

/** every code unit the engine's tokenizer reads as space somewhere, line breaks and the byte order mark */
const SPACE_UNITS = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
  0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
];

test("allowed values with a long run of space make no claim and never reach the engine's parser: every code unit it reads as space, in every place a cell may hold one", () => {
  // the engine's parser takes a time that grows with the square of a run of some of them: U+1680 and U+FEFF, which
  // it reads as the start of a name in most places, and U+2028 and U+2029 after `not` (79,000 U+1680 in a range took
  // 34 seconds, 60,000 U+2028 after not 40), so a text with a run of 20,000 is not read in any place: the rules with
  // a cell in its column make no claim, and the check goes on to the pair of another column
  const [slow, claimed]: [string[], string[]] = [[], []];
  for (const unit of SPACE_UNITS) {
    for (const [place, spaced] of Object.entries(SPACED)) {
      const what = `U+${unit.toString(16).padStart(4, "0")} ${place}`;
      const derived = (): DerivedDecision =>
        table(
          "UNIQUE",
          [
            { expression: "x", typeRef: "number", inputValues: [spaced(String.fromCharCode(unit).repeat(20_000))] },
            { expression: "y", typeRef: "number" },
          ],
          [{ when: ["[0..2]", "-"] }, { when: ["[1..3]", "-"] }, { when: ["-", "[0..3]"] }, { when: ["-", "[1..5]"] }],
        );
      // the CPU time of this thread, which runs the analysis, the fastest of up to three runs, each on a table of its
      // own: the runner shares its cores with the other test files, and the process's time would count the garbage
      // collector's threads too
      let findings: DecisionFinding[] = [];
      const time = fastestCpuMs((fresh) => ({ findings } = analyzeDecision(fresh)), 1_000, {
        input: derived,
        clock: "thread",
      });
      if (time.ms >= 1_000) slow.push(`${what}: ${timeWords(time)}`);
      const named = findings.map((f) => [f.severity, f.code, f.rule, f.example]);
      if (!isDeepStrictEqual(named, [["WARN", "rules-overlap", "Rule_3", { y: 1 }]])) {
        claimed.push(`${what}: ${JSON.stringify(named)}`);
      }
    }
  }
  assert.deepEqual(slow, [], "every analysis within a second");
  assert.deepEqual(claimed, [], "no claim from the column");
});

test("a rule cell with a long run of space makes no claim and is never asked of the engine: every code unit its parser reads as space, in every place a cell may hold one", () => {
  // the check asks the engine about a cell once per value it tries, and the engine parses the cell each time, in a
  // time that grows with the square of a run of some space (not, 5,000 U+2028 and (0), overlapped by 30 later rules,
  // took 4.6 seconds in a 20 KB file): such a rule makes no claim, and the rules after it are compared among themselves.
  // The analysis without the check (FIRST) parses such a cell too, as main does, in up to 0.7 seconds on a CI runner:
  // the check is measured against it, right before it, both in the CPU time of this thread, which runs them: the
  // process's would count the garbage collector's threads too, still busy with what the run before left them. The
  // runner shares its cores with the other test files, so a pair over the bound is timed again, up to three runs each
  // on tables of their own, and the fastest of each counts: a busy runner slows one run, a check that parses the cell
  // again every run
  const [slow, claimed]: [string[], string[]] = [[], []];
  for (const unit of SPACE_UNITS) {
    for (const [place, spaced] of Object.entries(SPACED)) {
      const what = `U+${unit.toString(16).padStart(4, "0")} ${place}`;
      const later = Array.from({ length: 10 }, (_, k) => ({ when: [`${k}`] }));
      const rules = [{ when: [spaced(String.fromCharCode(unit).repeat(5_000))] }, ...later];
      const [without, checked] = [new Fastest("thread"), new Fastest("thread")];
      let findings: DecisionFinding[];
      do {
        const first = table("FIRST", [{ expression: "x", typeRef: "number" }], rules);
        const unique = table("UNIQUE", [{ expression: "x", typeRef: "number" }], rules);
        without.time(() => analyzeDecision(first));
        ({ findings } = checked.time(() => analyzeDecision(unique)));
      } while (checked.runs < 3 && checked.ms > 1.5 * without.ms + 100);
      if (checked.ms > 1.5 * without.ms + 100)
        slow.push(`${what}: ${timeWords(checked)}, without the check ${timeWords(without)}`);
      const named = findings.filter((f) => f.code === "rules-overlap" && f.message.includes("'Rule_0'"));
      if (named.length > 0) claimed.push(`${what}: ${named.map((f) => f.message).join(" | ")}`);
    }
  }
  assert.deepEqual(slow, [], "the check adds no parse of the cell");
  assert.deepEqual(claimed, [], "no claim with the rule of the long run");
});

test("a rule cell with runs of space no longer than MAX_SPACE_RUN is compared as before, and one longer run is not", () => {
  const ruled = (cell: string): (string | undefined)[] =>
    overlaps(table("UNIQUE", [{ expression: "x", typeRef: "number" }], [{ when: [cell] }, { when: ["[1..3]"] }])).map(
      (f) => f.rule,
    );
  assert.deepEqual(ruled(`[0${" ".repeat(MAX_SPACE_RUN)}..2]`), ["Rule_1"]);
  assert.deepEqual(ruled(`not${"\u2028".repeat(MAX_SPACE_RUN)}(0)`), ["Rule_1"]);
  assert.deepEqual(ruled(`[0${" ".repeat(MAX_SPACE_RUN + 1)}..2]`), []);
  assert.deepEqual(ruled(`not${"\u2028".repeat(MAX_SPACE_RUN + 1)}(0)`), []);
});

test("allowed values with runs of space no longer than MAX_SPACE_RUN are read as before: in every place, of every code unit, a text the engine's parser reads as a cell gets through the pass, and a longer run does not", () => {
  let read = 0;
  for (const unit of SPACE_UNITS) {
    for (const [place, spaced] of Object.entries(SPACED)) {
      const what = `U+${unit.toString(16).padStart(4, "0")} ${place}`;
      const short = spaced(String.fromCharCode(unit).repeat(MAX_SPACE_RUN));
      if (readWhole(short)) {
        assert.ok(mayReadAsCell(short), `${what}: read as a cell, so the pass lets it through`);
        read++;
      }
      assert.equal(mayReadAsCell(spaced(String.fromCharCode(unit).repeat(MAX_SPACE_RUN + 1))), false, what);
    }
  }
  assert.ok(read >= 280, `${read} texts read as a cell`);
  // a run of several code units counts whole, wherever its parts start
  assert.equal(mayReadAsCell(`[1${" ".repeat(MAX_SPACE_RUN)}..2]`), true);
  assert.equal(mayReadAsCell(`[1${" ".repeat(MAX_SPACE_RUN / 2)}\u2028${"\t".repeat(MAX_SPACE_RUN / 2)}..2]`), false);
  // and a string holds no space of a run: the engine's parser reads a long one in a time its length bounds
  assert.equal(mayReadAsCell(`"${"\u1680".repeat(5_000)}","b"`), true);
});

test("allowed values written as literals are read as the engine reads their list: random lists give the example that list read whole gives", () => {
  let seed = 41;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  // literals of each kind as a cell writes them, and items the engine reads otherwise or not at all
  const items = [
    "1",
    "7",
    "-3",
    "2.5",
    ".5",
    "007",
    "-0",
    "1e3",
    "5.",
    "- 4",
    '"a"',
    '"b"',
    '"a,b"',
    '"x y"',
    '""',
    '" "',
    '"a\\"b"',
    '"a\nb"',
    '"\\u0061"',
    "true",
    "false",
    "[1..3]",
    "> 5",
    "-",
    'not("a")',
    " 7 ",
    '"a" "b"',
    ">= -2",
    "]1..3[",
    '!= "a"',
    "x x x",
    "1. 1. 1.",
  ];
  const cells: Record<string, string[]> = {
    number: ["> 0", "-", "[1..10]", "7", "not(7)", "< 0"],
    string: ['not("a")', '"b"', "-", '"a,b"', '"a\\"b"', 'not("x y")'],
    boolean: ["true", "-", "false"],
    "": ["-", "7", '"a"', "true"],
  };
  let named = 0;
  for (let t = 0; t < 600; t++) {
    const typeRef = Object.keys(cells)[next(4)]!;
    const of = cells[typeRef]!;
    const [a, b] = [of[next(of.length)]!, of[next(of.length)]!];
    const list = Array.from({ length: 1 + next(4) }, () => items[next(items.length)]!);
    const example = pair(typeRef, a, b, list);
    assert.deepEqual(
      example,
      pair(typeRef, a, b, [list.join(",")]),
      `${typeRef} ${a} / ${b} in ${JSON.stringify(list)}`,
    );
    if (example) named++;
  }
  assert.ok(named >= 80, `${named} overlaps named`);
});

test("allowed values the check reads are read as before: every text the engine's parser reads as a cell gets through the pass before it, random lists of every shape", () => {
  // a text the pass lets through is parsed as it was before the pass, so where this holds the check reads what it read
  let seed = 29;
  // the high bits of the generator: its low ones repeat after a few draws
  const next = (n: number): number => (
    (seed = (seed * 1103515245 + 12345) & 0x7fffffff),
    Math.floor((seed / 2 ** 31) * n)
  );
  // the code units the engine reads as space between tokens, none, and runs as long as the pass lets through
  const spaces = [
    "",
    "",
    " ",
    "  ",
    "\t",
    "\n",
    "\r",
    "\v",
    "\u00a0",
    "\u1680",
    "\u2003",
    "\u2028",
    "\u2029",
    "\u3000",
    "\ufeff",
    " \u1680",
    "\u2028".repeat(MAX_SPACE_RUN),
    " ".repeat(MAX_SPACE_RUN - 1) + "\ufeff",
  ];
  const space = (): string => spaces[next(spaces.length)]!;
  const pick = (of: readonly string[]): string => of[next(of.length)]!;
  /** mostly one of `read`, now and then one of `unread` */
  const mostly = (read: readonly string[], unread: readonly string[]): string => pick(next(6) === 0 ? unread : read);
  const numbers = ["1", "-3", "2.5", ".5", "-.5", "007", "-0", "10"];
  const strings = [
    '"a"',
    '""',
    '"a,b"',
    '"x y"',
    '"a\\"b"',
    '"\\u0061"',
    '"\\q"',
    '"a\\\nb"',
    '"a\rb"',
    '"a\tb"',
    '"\u00e4\u{1f600}"',
  ];
  const literalsOf: Record<string, [string[], string[]]> = {
    number: [numbers, ["1e3", "5.", "- 4", "+1", "1.5.3", "-", "0x1", "1 1"]],
    string: [strings, ['"a\nb"', '"a', "'a'", '"a" "b"', '"\ud800"']],
    boolean: [
      ["true", "false"],
      ["True", "null"],
    ],
  };
  const others = ["x", "?", 'date("2020-01-01")', "x x x", "1. 1. 1.", "<1 <1", "? ? ?", "(1)", "[1,2]", "not(1)", "-"];
  /** an item of the kind, mostly of a shape the check reads */
  const item = (kind: string): string => {
    if (next(8) === 0) return pick(others);
    const [read, unread] = literalsOf[kind]!;
    const shape = next(3);
    if (shape === 2 && kind === "number") {
      const [lo, hi] = [mostly(numbers, unread), mostly(numbers, unread)];
      const [open, close] = [mostly(["[", "(", "]"], ["{", "<"]), mostly(["]", ")", "["], ["}", "("])];
      return open + space() + lo + space() + mostly([".."], [". .", "..."]) + space() + hi + space() + close;
    }
    const literal = mostly(read, unread);
    return shape === 1
      ? mostly(["<", "<=", ">", ">=", "=", "!="], ["! =", "==", "< =", "=<", "<>"]) + space() + literal
      : literal;
  };
  const kinds = Object.keys(literalsOf);
  let [read, refused] = [0, 0];
  for (let t = 0; t < 10_000; t++) {
    // a list of one kind, now and then of mixed kinds
    const kind = pick(kinds);
    const items = Array.from({ length: 1 + next(3) }, () => item(next(8) === 0 ? pick(kinds) : kind));
    const list = items.map((i) => space() + i + space()).join(",");
    const wrap = next(10);
    const text = wrap < 3 ? `${space()}not${space()}(${list})${space()}` : wrap === 3 ? `${space()}-${space()}` : list;
    if (readWhole(text)) {
      assert.ok(mayReadAsCell(text), `${JSON.stringify(text)}: read as a cell, so the pass lets it through`);
      read++;
    } else if (!mayReadAsCell(text)) refused++;
  }
  assert.ok(read >= 1_200, `${read} texts read as a cell`);
  assert.ok(refused >= 2_000, `${refused} texts refused before the engine's parser`);
  // the texts the engine's parser takes a time for that grows faster than their length, and comments
  for (const text of ["x x x", "1. 1. 1.", "<1 <1", "? ? ?", "1 1 1", "1 /* a */", "[1..2 /* a */]", "1 // a"]) {
    assert.equal(mayReadAsCell(text), false, text);
  }
});

test("a cell that excludes values stays an exclusion under a long list of allowed values: the check compares as far as without them", () => {
  // 3,000 rules of not("v<i>") and a value of another column no two of them share: no pair overlaps, every pair is
  // three steps with or without the 5,000 allowed values, so the check stops at the same rule
  const rules = Array.from({ length: 3_000 }, (_, i) => ({ when: [`not("v${i}")`, `"t${i}"`] }));
  const allowedValues = Array.from({ length: 5_000 }, (_, i) => `"v${i}"`);
  const stops = [[], allowedValues].map((inputValues) => {
    const columns = [
      { expression: "s", typeRef: "string", inputValues },
      { expression: "t", typeRef: "string" },
    ];
    const { findings } = analyzeDecision(table("UNIQUE", columns, rules));
    assert.deepEqual(
      findings.map((f) => f.code),
      ["rules-overlap-unchecked"],
    );
    return findings[0]!.rule;
  });
  let stop = 1;
  while (3 * stop * (stop + 1) <= 2 * OVERLAP_BUDGET) stop++;
  assert.deepEqual(stops, [`Rule_${stop}`, `Rule_${stop}`]);
});

test("no claim where the model alone cannot say: references, functions, dates, computed columns, upstream results, types that disagree", () => {
  const none: [string, string, string][] = [
    ["number", "< limit", "-"],
    ["number", "[1..limit]", "5"],
    ["string", 'starts with(?, "a")', '"abc"'],
    ["date", '< date("2024-01-01")', "-"],
    ["number", "[5..1]", "3"],
    ["number", '"5"', "-"],
    ["string", "5", "-"],
    ["boolean", '"true"', "-"],
    ["tSegment", '"a"', "-"],
    ["number", "1e2", "-"],
    ["number", ">= ", "-"],
    ["string", 'not("a", 5)', '"b"'],
    ["number", "null", "-"],
  ];
  for (const [typeRef, a, b] of none) assert.equal(pair(typeRef, a, b), undefined, `${typeRef}: ${a} / ${b}`);

  // a column that computes: its value is no input anyone states
  const computed = table(
    "UNIQUE",
    [{ expression: "amount * 2", typeRef: "number" }],
    [{ when: ["> 5"] }, { when: ["< 10"] }],
  );
  assert.deepEqual(overlaps(computed), []);
  // ...unless both rules leave it open: then any value of it matches both
  const open = table(
    "UNIQUE",
    [
      { expression: "amount * 2", typeRef: "number" },
      { expression: "y", typeRef: "number" },
    ],
    [{ when: ["-", "> 5"] }, { when: ["", "< 10"] }],
  );
  assert.deepEqual(
    overlaps(open).map((f) => f.example),
    [{ y: 6 }],
  );

  // a column that reads another decision's result: only what that decision gives can come
  const upstream: DecisionView = {
    id: "zone",
    name: null,
    variable: "zone",
    typeRef: "string",
    kind: "literalExpression",
    expression: '"inland"',
    inputs: [],
    outputs: [],
    rules: [],
    requires: { inputData: [], decisions: [] },
  };
  const chained = table("UNIQUE", [{ expression: "zone", typeRef: "string" }], [{ when: ['"eu"'] }, { when: ["-"] }], {
    decisions: [upstream],
  });
  chained.decisions[0]!.requires.decisions.push("zone");
  assert.deepEqual(overlaps(chained), []);
});

test("two columns that read one variable are one input: a claim needs one value that both rules accept in each", () => {
  const columns = [
    { expression: "x", typeRef: "number" },
    { expression: "x", typeRef: "number" },
  ];
  assert.deepEqual(overlaps(table("UNIQUE", columns, [{ when: ["> 5", "-"] }, { when: ["-", "< 3"] }])), []);
  assert.deepEqual(
    overlaps(table("UNIQUE", columns, [{ when: ["> 5", "-"] }, { when: ["-", "< 10"] }])).map((f) => f.example),
    [{ x: 6 }],
  );
});

test("a column that reads a variable by a name of any script, or of words, is compared like any other", () => {
  for (const name of ["größe", "Kunden Typ", "très_grand 2"]) {
    const derived = table(
      "UNIQUE",
      [{ expression: name, typeRef: "number" }],
      [{ when: ["<= 50000"] }, { when: ["<= 1000"] }],
    );
    const found = overlaps(derived);
    assert.deepEqual(
      found.map((f) => f.example),
      [{ [name]: 1000 }],
      name,
    );
    assertCertain(derived, found, name);
  }
  // no claim where the text is not that one name: two spaces, an operator between names, a call
  for (const expression of ["Kunden  Typ", "a - b", "x and y", "abs(größe)"]) {
    const derived = table(
      "UNIQUE",
      [{ expression, typeRef: "number" }],
      [{ when: ["<= 50000"] }, { when: ["<= 1000"] }],
    );
    assert.deepEqual(overlaps(derived), [], expression);
  }
});

test("ANY: an overlap counts only where the results certainly differ", () => {
  const rules = (a: string, b: string) => [
    { when: ['"a"', "-"], then: [a] },
    { when: ["-", "> 5"], then: [b] },
  ];
  const columns = [
    { expression: "s", typeRef: "string" },
    { expression: "n", typeRef: "number" },
  ];
  const differing = overlaps(table("ANY", columns, rules('"x"', '"y"')));
  assert.deepEqual(
    differing.map((f) => [f.rule, f.message, f.example]),
    [
      [
        "Rule_1",
        "rules 'Rule_0' and 'Rule_1' both match one input (s \"a\", n 6) with different results: it violates ANY",
        { s: "a", n: 6 },
      ],
    ],
  );
  assertCertain(table("ANY", columns, rules('"x"', '"y"')), differing, "ANY");
  assert.deepEqual(overlaps(table("ANY", columns, rules('"x"', ' "x" '))), [], "the same result");
  assert.deepEqual(overlaps(table("ANY", columns, rules("10", "10.0"))), [], "the same number");
  assert.deepEqual(overlaps(table("ANY", columns, rules("n * 2", '"y"'))), [], "a result the input computes");
  assert.equal(overlaps(table("ANY", columns, rules("10", '"10"'))).length, 1, "a number and a string differ");

  // the engine keys a rule's results by output name (its label, else "result", where it has none): of columns
  // that share one, the last one's value is the result, so only it tells two rules apart; an entry past the table's
  // outputs is none. Each output is written "name|label".
  const keyed = (outputs: readonly string[], first: string[], second: string[]): DerivedDecision => {
    const amount = [{ expression: "amount", typeRef: "number" }];
    const derived = table("ANY", amount, [
      { when: ["> 1"], then: first },
      { when: ["< 5"], then: second },
    ]);
    const columns = outputs.map((written, n) => {
      const [name = "", label = ""] = written.split("|");
      return { id: `Output_${n}`, name, label, typeRef: "string", outputValues: [] };
    });
    return { ...derived, decisions: [{ ...derived.decisions[0]!, outputs: columns }] };
  };
  for (const outputs of [
    ["result", "result"],
    ["|grade", "grade|Grade"],
    ["", ""],
  ]) {
    const agreeing = keyed(outputs, ['"x"', '"z"'], ['"y"', '"z"']);
    const found = overlaps(agreeing);
    assertCertain(agreeing, found, `${outputs.join(", ")}: keyed alike, the last one agreeing`);
    assert.deepEqual(found, [], `${outputs.join(", ")}: keyed alike, the last one agreeing`);
    const differing = keyed(outputs, ['"x"', '"z"'], ['"x"', '"w"']);
    const named = overlaps(differing);
    assert.equal(named.length, 1, `${outputs.join(", ")}: keyed alike, the last one differing`);
    assertCertain(differing, named, `${outputs.join(", ")}: keyed alike, the last one differing`);
  }
  const apart = keyed(["a", "b"], ['"x"', '"z"'], ['"y"', '"z"']);
  assert.equal(overlaps(apart).length, 1, "outputs of their own names: the first one differs");
  assertCertain(apart, overlaps(apart), "outputs of their own names");
  const past = keyed(["a"], ['"x"', '"p"'], ['"x"', '"q"']);
  assertCertain(past, overlaps(past), "an entry past the outputs");
  assert.deepEqual(overlaps(past), [], "an entry past the outputs");

  // the engine sets a result by assignment, and a literal assigned to `__proto__` is no key of the object it
  // builds: under that key, by name or by label, the results of two rules never differ, whatever they write
  const protos: [string[], string[], string[]][] = [
    [["__proto__"], ['"x"'], ['"y"']],
    [["|__proto__"], ["10"], ["null"]],
    [
      ["__proto__", "__proto__|b"],
      ['"x"', '"z"'],
      ['"y"', "true"],
    ],
  ];
  for (const [outputs, first, second] of protos) {
    const proto = keyed(outputs, first, second);
    const outcome = simulateDecision(proto, { amount: 2 }).decisions[0]!;
    assert.deepEqual(outcome.matchedRules, ["Rule_0", "Rule_1"], `${outputs.join(", ")}: both rules match`);
    assert.equal(outcome.violation, undefined, `${outputs.join(", ")}: the engine sees no violation`);
    assert.deepEqual(overlaps(proto), [], `${outputs.join(", ")}: no claim`);
  }
  const beside = keyed(["__proto__", "b"], ['"x"', '"z"'], ['"y"', '"w"']);
  assert.equal(overlaps(beside).length, 1, "an output of its own name beside it still differs");
  assertCertain(beside, overlaps(beside), "an output of its own name beside it");
  // the engine compares results by the JSON of that object: a value an entry computes under `__proto__` becomes its
  // prototype, whose toJSON (a date's, a duration's, a context's) then writes the object, as does a function under
  // `toJSON`, and the other results are hidden. A rule that writes such a value makes no claim under ANY
  const hiding: [string[], string[], string[]][] = [
    [
      ["a", "__proto__"],
      ['"x"', 'date("2020-01-01")'],
      ['"y"', 'date("2020-01-01")'],
    ],
    [
      ["a", "|__proto__"],
      ['"x"', 'duration("P1D")'],
      ['"y"', 'duration("P1D")'],
    ],
    [
      ["a", "__proto__"],
      ['"x"', "{toJSON: upper case}"],
      ['"y"', "{toJSON: upper case}"],
    ],
    [
      ["a", "toJSON"],
      ['"x"', "string"],
      ['"y"', "string"],
    ],
  ];
  for (const [outputs, first, second] of hiding) {
    const what = `${outputs.join(", ")}: ${first.join(", ")} and ${second.join(", ")}`;
    const hidden = keyed(outputs, first, second);
    const outcome = simulateDecision(hidden, { amount: 2 }).decisions[0]!;
    assert.deepEqual(outcome.matchedRules, ["Rule_0", "Rule_1"], `${what}: both rules match`);
    assert.equal(outcome.violation, undefined, `${what}: the engine sees no violation`);
    const found = overlaps(hidden);
    assertCertain(hidden, found, what);
    assert.deepEqual(found, [], `${what}: no claim`);
  }
  // a literal under `toJSON` is no function: the object is written as it is, and the results differ
  const literalToJson = keyed(["a", "toJSON"], ['"x"', '"t"'], ['"y"', '"t"']);
  assert.equal(overlaps(literalToJson).length, 1, "a literal under toJSON");
  assertCertain(literalToJson, overlaps(literalToJson), "a literal under toJSON");
  // the other names an object has are keys of its own once assigned
  for (const name of ["constructor", "toString", "hasOwnProperty", "valueOf", "__defineGetter__"]) {
    const own = keyed([name], ['"x"'], ['"y"']);
    assert.equal(overlaps(own).length, 1, `an output named ${name}`);
    assertCertain(own, overlaps(own), `an output named ${name}`);
  }
});

test("a rule already named a duplicate or shadowed gets no second finding for it", () => {
  const derived = table(
    "UNIQUE",
    [
      { expression: "s", typeRef: "string" },
      { expression: "n", typeRef: "number" },
    ],
    [{ when: ['"a"', "-"] }, { when: ['"a"', "> 5"] }, { when: ['"a"', ""] }, { when: ["-", "< 3"] }],
  );
  const { findings } = analyzeDecision(derived);
  assert.deepEqual(
    findings.map((f) => [f.code, f.rule]),
    [
      ["rule-shadowed", "Rule_1"],
      ["duplicate-rule", "Rule_2"],
      ["rules-overlap", "Rule_3"],
    ],
  );
  assert.match(findings[2]!.message, /^rules 'Rule_0' and 'Rule_3' both match one input \(s "a", n 2\)/);
});

test("the check is bounded by its steps: a pair of rules, and each pair of cells one per value or range it lists; past them it names where it stopped, as an INFO", () => {
  for (const width of [1, 50]) {
    // disjoint cells of `width` numbers each, but the last rule overlaps rule 2: every later rule is compared with
    // every earlier one, each pair one step and its cells `width` more
    const cellOf = (i: number): string => Array.from({ length: width }, (_, k) => `${1000 * i + k}`).join(", ");
    let stop = 1;
    while (stop * (stop + 1) * (width + 1) <= 2 * OVERLAP_BUDGET) stop++;
    const n = stop + 10;
    const rules = Array.from({ length: n }, (_, i) => ({ when: [i === n - 1 ? "[2000..2000.5]" : cellOf(i)] }));
    const { findings, ok } = analyzeDecision(table("UNIQUE", [{ expression: "x", typeRef: "number" }], rules));
    assert.equal(ok, true);
    assert.deepEqual(
      findings.map((f) => [f.severity, f.code, f.rule]),
      [["INFO", "rules-overlap-unchecked", `Rule_${stop}`]],
      `cells of ${width}: the rule whose comparisons pass the bound, and none after it, is not checked`,
    );
    assert.equal(
      findings[0]!.message,
      `decision 'd': the overlap check stopped at rule 'Rule_${stop}' (${(stop + 1).toLocaleString("en-US")} of ` +
        `${n.toLocaleString("en-US")}), at its bound of ${OVERLAP_BUDGET.toLocaleString("en-US")} steps, which ` +
        "the decision tables of the file share, so that rule and the ones after it are not checked for one",
    );
  }
});

test("the bound is the file's: once one table spends it, a later table the check would compare is not checked, which the INFO of the table it stopped in counts", () => {
  // the first table as in the test above (cells of one number), whose last rule overlaps rule 2 past the bound
  let stop = 1;
  while (stop * (stop + 1) * 2 <= 2 * OVERLAP_BUDGET) stop++;
  const n = stop + 10;
  const rules = Array.from({ length: n }, (_, i) => ({ when: [i === n - 1 ? "[2000..2000.5]" : `${1000 * i}`] }));
  const first = table("UNIQUE", [{ expression: "x", typeRef: "number" }], rules).decisions[0]!;
  const later = (id: string, policy: HitPolicy, when: string[]): DecisionView => ({
    ...table(
      policy,
      [{ expression: "y", typeRef: "number" }],
      when.map((w) => ({ when: [w] })),
    ).decisions[0]!,
    id,
    variable: id,
  });
  // two rules that overlap, which a file of their table alone names; a table of one rule, which has no pair to
  // compare; and the same two rules under FIRST, which the overlap check does not read
  const overlapping = later("e", "UNIQUE", ["> 1", "< 5"]);
  const single = later("f", "UNIQUE", ["> 1"]);
  const firstWins = later("g", "FIRST", ["> 1", "< 5"]);
  const fileOf = (...decisions: DecisionView[]): DerivedDecision => ({
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: decisions.length, inputData: 0, rules: decisions.reduce((s, d) => s + d.rules.length, 0) },
  });
  assert.deepEqual(
    overlaps(fileOf(overlapping)).map((f) => [f.decision, f.rule, f.example]),
    [["e", "Rule_1", { y: 2 }]],
  );
  const { findings, ok } = analyzeDecision(fileOf(first, overlapping, single, firstWins));
  assert.equal(ok, true);
  assert.deepEqual(
    findings.map((f) => [f.severity, f.code, f.decision, f.rule]),
    [["INFO", "rules-overlap-unchecked", "d", `Rule_${stop}`]],
    "the table where the steps ran out, never the later table's overlap",
  );
  const bound = `at its bound of ${OVERLAP_BUDGET.toLocaleString("en-US")} steps, which the decision tables of the file share`;
  assert.deepEqual(
    findings.map((f) => f.message),
    [
      `decision 'd': the overlap check stopped at rule 'Rule_${stop}' (${(stop + 1).toLocaleString("en-US")} of ` +
        `${n.toLocaleString("en-US")}), ${bound}, so that rule, the ones after it and the rules of 1 later table ` +
        "are not checked for one",
    ],
    "it counts the later table whose pair the check would compare, not the one of one rule nor the one under FIRST",
  );
});

test("under ANY a pair of rules costs one step more per output the table has, an output a rule writes no entry for too", () => {
  // rules without output entries (an entry-arity ERROR, still analysed): no result of theirs differs, and telling
  // that walks every output of the table for each pair
  const outputs = 2_000;
  let stop = 1;
  while (stop * (stop + 1) * (outputs + 1) <= 2 * OVERLAP_BUDGET) stop++;
  const n = stop + 10;
  const rules = Array.from({ length: n }, (_, i) => ({ when: [`"s${i}"`], then: [] }));
  const derived = table("ANY", [{ expression: "s", typeRef: "string" }], rules);
  const columns = Array.from({ length: outputs }, (_, k) => ({
    id: `Output_${k}`,
    name: `o${k}`,
    label: "",
    typeRef: "string",
    outputValues: [],
  }));
  const wide = { ...derived, decisions: [{ ...derived.decisions[0]!, outputs: columns }] };
  assert.deepEqual(
    analyzeDecision(wide)
      .findings.filter((f) => f.code.startsWith("rules-overlap"))
      .map((f) => [f.severity, f.code, f.rule]),
    [["INFO", "rules-overlap-unchecked", `Rule_${stop}`]],
    "the rule whose pairs pass the bound, and none after it, is not checked",
  );
});

test("the digits that make an example's decimal short are worked out once the example is complete: at most twice per rule and variable, not once per pair", (t) => {
  // every pair meets in ten ranges that hold no decimal shorter than their midpoint (16 rounds of digits each, one
  // toPrecision a round), and in an integer column where no two rules share a whole number: no example is complete
  const k = 10;
  const n = 200;
  const columns = [
    ...Array.from({ length: k }, (_, c) => ({ expression: `x${c}`, typeRef: "number" })),
    { expression: "y", typeRef: "integer" },
  ];
  const rules = Array.from({ length: n }, (_, i) => ({
    when: [...Array.from({ length: k }, () => "(0.5..0.5000000000000004)"), `${10 * (i + 1)}, (0.5..0.6)`],
  }));
  const rounds = t.mock.method(Number.prototype, "toPrecision");
  const { findings } = analyzeDecision(table("UNIQUE", columns, rules));
  const count = rounds.mock.callCount();
  rounds.mock.restore();
  assert.deepEqual(findings, [], "no pair has a whole number in common, and the check runs to the end");
  assert.ok(count <= 2 * 16 * n * (k + 1), `${count} rounds of digits for ${n} rules of ${k + 1} variables`);
});

test("the bound counts what the check asks the engine: a table whose every rule overlaps the first stops long before its end", () => {
  // each overlap asks the engine about two cells of at most 4 characters, after five steps of its own and a step per
  // byte its finding writes, WRITE_STEPS each: FINDING_CHARS, VARIABLE_CHARS, the decision's id, twice each rule's
  // id and the variable's name, and its value as the message and the example write it
  const n = 2_500;
  const held =
    WRITE_STEPS *
    (FINDING_CHARS +
      VARIABLE_CHARS +
      "d".length +
      2 * ("Rule_0".length + `Rule_${n}`.length + "x".length + `${n}`.length));
  const rules = Array.from({ length: n }, (_, i) => ({ when: [i === 0 ? ">= 0" : `${i}`] }));
  const { findings } = analyzeDecision(table("UNIQUE", [{ expression: "x", typeRef: "number" }], rules));
  const info = findings.at(-1)!;
  assert.equal(info.code, "rules-overlap-unchecked");
  const stop = Number(info.rule!.slice("Rule_".length));
  assert.deepEqual(
    findings.slice(0, -1).map((f) => [f.code, f.rule, f.example]),
    Array.from({ length: stop - 1 }, (_, i) => ["rules-overlap", `Rule_${i + 1}`, { x: i + 1 }]),
  );
  const most = OVERLAP_BUDGET / (2 * ENGINE_CALL_STEPS);
  const least = OVERLAP_BUDGET / (2 * (ENGINE_CALL_STEPS + 4 * ENGINE_CHAR_STEPS) + 5 + held);
  assert.ok(stop - 1 >= Math.floor(least) - 1 && stop - 1 <= most, `${stop - 1} overlaps named`);
});

test("what an overlap's finding holds counts against the bound, a step per character of its rules' ids and its variables' names and values: long ones end in an INFO, not in a finding for every rule", () => {
  // a finding writes its variables' names and values out, in its message and its example: names of 100,000 letters
  // that 10,000 rules overlapped with ran out of heap, and a listed value of 1,000,000 letters that 3,000 rules
  // overlapped with took 24 seconds
  const held = (f: DecisionFinding): number => f.message.length + JSON.stringify(f.example ?? {}).length;
  const long = Array.from({ length: 6 }, (_, k) => `${"n".repeat(20_000)}${k}`);
  const named = table(
    "UNIQUE",
    [...long.map((expression) => ({ expression, typeRef: "string" })), { expression: "y", typeRef: "string" }],
    [
      { when: [...long.map(() => '"v"'), "-"] },
      ...Array.from({ length: 200 }, (_, k) => ({ when: [...long.map(() => "-"), `"k${k}"`] })),
    ],
  );
  const valued = table(
    "UNIQUE",
    [
      { expression: "x", typeRef: "string", inputValues: [`"${"v".repeat(16_000)}"`] },
      { expression: "y", typeRef: "string" },
    ],
    [{ when: ['!= "a"', "-"] }, ...Array.from({ length: 600 }, (_, k) => ({ when: ['!= "b"', `"k${k}"`] }))],
  );
  for (const [what, derived] of [
    ["long names", named],
    ["a long value", valued],
  ] as const) {
    const { findings } = analyzeDecision(derived);
    const found = findings.filter((f) => f.code === "rules-overlap");
    const total = found.reduce((sum, f) => sum + held(f), 0);
    assert.ok(found.length > 0, `${what}: the first overlaps are named`);
    assert.ok(total <= 2 * OVERLAP_BUDGET + 1_000 * found.length, `${what}: ${found.length} findings hold ${total}`);
    assert.equal(findings.at(-1)?.code, "rules-overlap-unchecked", `${what}: the INFO says where the check stopped`);
  }
});

test("asking the engine about a list costs what its parser takes, the square of its commas too: a long list every later rule overlaps is not parsed again for each of them", () => {
  // the engine parses a cell again for each value it is asked about, in a time that grows with the square of a
  // list's values (4,400 numbers each followed by U+1680, asked about by 6 later rules, took 5.6 seconds). A list of
  // 1,000 numbers is 1,999 FEEL tokens, under the cap (feel-size.ts): asked about once for each of 20 later rules, its
  // characters alone would take 3.9 million of the 4 million steps, and the square of its commas passes the bound at
  // the second
  const list = Array.from({ length: 1_000 }, (_, i) => `${i}`).join(",");
  const derived = table(
    "UNIQUE",
    [{ expression: "x", typeRef: "number" }],
    [{ when: [list] }, ...Array.from({ length: 20 }, (_, k) => ({ when: [`${k}`] }))],
  );
  const { findings } = analyzeDecision(derived);
  assert.deepEqual(
    findings.map((f) => [f.code, f.rule]),
    [
      ["rules-overlap", "Rule_1"],
      ["rules-overlap-unchecked", "Rule_2"],
    ],
  );
});

test("a string with an escape is read as the engine's parser reads it, without asking the engine: a table of many is compared as one without them", () => {
  // asking the engine what each such string is took longer than the parse of its cell (3,000 rules of 100 strings
  // "\n" each took 5 seconds), and counting it against the overlap check's bound made a later table's claims, and an
  // ANY table's shadowed rules, depend on what an earlier table spent
  const rules = Array.from({ length: 40 }, (_, k) => ({
    when: [Array.from({ length: 100 }, (_, i) => `"\\t${k}_${i}"`).join(",")],
  }));
  const derived = table(
    "UNIQUE",
    [{ expression: "x", typeRef: "string" }],
    [...rules, { when: ['"z\\n"'] }, { when: ['"z\\n","w"'] }],
  );
  assert.deepEqual(
    analyzeDecision(derived).findings.map((f) => [f.code, f.rule, f.example]),
    [["rules-overlap", "Rule_41", { x: "z\n" }]],
  );
});

test("strings of escapes are read in one pass over their code units: 478 cells of 5,460 escapes each in well under a quarter of a second", () => {
  // a callback for each escape took 0.6 seconds for these 2,600,000 escapes, of a file the engine's parse and the
  // rest of the analysis read in 0.8 on main
  const texts = Array.from({ length: 478 }, (_, k) => `"${"a\\t".repeat(5_460)}${k}"`);
  // the CPU time of this thread, which reads the trees, the fastest of up to three runs, each on trees parsed for it:
  // the runner shares its cores with the other test files, and the process's time would count the garbage collector's
  // threads too
  const time = fastestCpuMs(
    (trees) =>
      trees.forEach((tree, n) => {
        const cell = cellOf(tree, texts[n]!);
        assert.ok(cell?.kind === "string" && [...cell.values][0] === `${"a\t".repeat(5_460)}${n}`);
      }),
    250,
    { input: () => texts.map((text) => parseUnaryTests(text, {}, undefined)), clock: "thread" },
  );
  assert.ok(time.ms < 250, timeWords(time));
});

test("a string with an escape reads as the engine evaluates it: random strings of escapes, quotes and backslashes", () => {
  let seed = 41;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  const PARTS = [
    "\\",
    '\\"',
    "\\n",
    "\\N",
    "\\r",
    "\\t",
    "\\T",
    "\\u",
    "\\U",
    "\\x",
    "\\R",
    "\\\\",
    "\\u0041",
    "\\u12345",
    "\\U123456",
    "\\uD83D\\uDE00",
    "\\u1234567",
    "\\u12\\u3456789",
    "\\U0041\\u",
    "a",
    "0",
    "4",
    "1F",
    "fF",
    "D83D",
    "DE00",
    "10FFFF",
    "110000",
    " ",
    "\u00e9",
    "\ud83d\ude00",
  ];
  let compared = 0;
  for (let n = 0; n < 4_000; n++) {
    const written = `"${Array.from({ length: 1 + next(8) }, () => PARTS[next(PARTS.length)]).join("")}"`;
    let expected: unknown;
    try {
      expected = evaluate(written, {}).value;
    } catch {
      expected = undefined;
    }
    const tree = parseUnaryTests(written, {}, undefined);
    let broken = false;
    tree.iterate({
      enter(node) {
        if (node.type.isError) broken = true;
      },
    });
    if (broken) continue;
    const cell = cellOf(tree, written);
    const read = cell?.kind === "string" && cell.values.size === 1 ? [...cell.values][0] : undefined;
    assert.equal(read, typeof expected === "string" ? expected : undefined, written);
    compared++;
  }
  assert.ok(compared > 2_000, `${compared} strings compared`);
});

test("under ANY a shadowed rule whose results hold an escape is named whatever an earlier table spent of the overlap check's bound", () => {
  const big = table(
    "UNIQUE",
    [{ expression: "x", typeRef: "number" }],
    Array.from({ length: 3_000 }, (_, k) => ({ when: [`[${k}..${k}]`] })),
  ).decisions[0]!;
  const any: DecisionView = {
    ...table(
      "ANY",
      [{ expression: "s", typeRef: "string" }],
      [
        { when: ["-"], then: ['"r\\"0"'] },
        { when: ['"a"'], then: ['"r\\"1"'] },
        { when: ['"b"'], then: ['"r\\"2"'] },
      ],
    ).decisions[0]!,
    id: "e",
    variable: "e",
  };
  const shadowed = (decisions: DecisionView[]): (string | undefined)[] =>
    analyzeDecision({
      name: null,
      decisions,
      inputData: [],
      stats: { decisions: decisions.length, inputData: 0, rules: 0 },
    })
      .findings.filter((f) => f.code === "rule-shadowed")
      .map((f) => f.rule);
  assert.deepEqual(shadowed([any]), ["Rule_1", "Rule_2"]);
  assert.deepEqual(shadowed([big, any]), ["Rule_1", "Rule_2"]);
});

test("a string's own spaces are no run of space: a rule cell with a long string is compared as allowed values are read", () => {
  const long = `"note${" ".repeat(MAX_SPACE_RUN + 1)}end"`;
  assert.deepEqual(
    overlaps(
      table("UNIQUE", [{ expression: "x", typeRef: "string" }], [{ when: [long] }, { when: [`${long},"b"`] }]),
    ).map((f) => [f.rule, f.example]),
    [["Rule_1", { x: `note${" ".repeat(MAX_SPACE_RUN + 1)}end` }]],
  );
});

test("a rule cell with a comment is kept from the overlap check: a quote in a comment starts no string that would hide a run of space", () => {
  // the engine parsed this cell, with its run of U+1680 outside any string, in 0.9 seconds, once for each of the
  // values the later rules asked about (5.2 seconds in all, on main 1.5); the check takes about 0.75 seconds now,
  // a Windows runner 1.03, so the bound lies between that and the 5.2
  const cell = `[1..50 /*"*/], 0${"\u1680".repeat(12_000)}, 99`;
  const derived = (): DerivedDecision =>
    table(
      "UNIQUE",
      [{ expression: "x", typeRef: "number" }],
      [{ when: [cell] }, ...Array.from({ length: 40 }, (_, k) => ({ when: [`${k + 1}`] }))],
    );
  // the CPU time of this thread, which runs the analysis, the fastest of up to three runs, each on a table of its own:
  // the runner shares its cores with the other test files, and the process's time would count the garbage collector's
  // threads too
  const time = fastestCpuMs((fresh) => assert.deepEqual(overlaps(fresh), []), 2_500, {
    input: derived,
    clock: "thread",
  });
  assert.ok(time.ms < 2_500, timeWords(time));
  assert.equal(hasShortSpaceRuns("[1..2 /* c */]"), false);
  assert.equal(hasShortSpaceRuns("[1..2] // c"), false);
  assert.equal(hasShortSpaceRuns('"/* no comment */", "//"'), true);
  assert.equal(hasShortSpaceRuns("< 10, > 20"), true);
});

test("the INFO of the table the check stopped in names the rule cut short in its message, and counts the later tables: a long id is written out once, not once per table", () => {
  // 18,000 later tables whose INFOs each named a rule id of 1,000,000 characters ran out of heap when the analysis
  // was written out as JSON, as every host writes it
  const long = "r".repeat(100_000);
  // a list of 1,000 strings, under the cap of FEEL (feel-size.ts): the bound passes at the second rule that overlaps it
  const first = table(
    "UNIQUE",
    [{ expression: "x", typeRef: "string" }],
    [{ when: [Array.from({ length: 1_000 }, (_, i) => `"a${i}"`).join(",")] }, { when: ['"a1"'] }, { when: ['"a2"'] }],
  ).decisions[0]!;
  const stopper: DecisionView = { ...first, rules: first.rules.map((r, n) => (n === 2 ? { ...r, id: long } : r)) };
  const later = Array.from({ length: 1_000 }, (_, k): DecisionView => ({
    ...table("UNIQUE", [{ expression: "y", typeRef: "string" }], [{ when: ['"a"'] }, { when: ['"b"'] }]).decisions[0]!,
    id: `t${k}`,
    variable: `t${k}`,
  }));
  const decisions = [stopper, ...later];
  const { findings } = analyzeDecision({
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: decisions.length, inputData: 0, rules: 3 + 2 * later.length },
  });
  const infos = findings.filter((f) => f.code === "rules-overlap-unchecked");
  assert.equal(infos.length, 1, "one INFO for the file");
  assert.equal(infos[0]!.rule, undefined, "a long id is in no field");
  assert.equal(infos[0]!.decision, "d", "a short one is");
  assert.ok(infos[0]!.message.includes(`'${"r".repeat(40)}...'`), infos[0]!.message.slice(0, 200));
  assert.ok(
    infos[0]!.message.endsWith("and the rules of 1,000 later tables are not checked for one"),
    infos[0]!.message,
  );
  const written = JSON.stringify(findings).length;
  assert.ok(written < long.length + 500 * later.length, `${written} characters`);
});

test("a string longer than 16,383 code units as written is not read: in a cell or an allowed value its rule makes no claim, as a result it counts as computed, and no lookup compares it whole", () => {
  // V8 hashes a longer string by its length alone, so a set of many such strings of one length is one chain, and each
  // lookup compared it with all of them: 2 columns of 200 allowed strings of 17,000 characters and 40 rules took 12
  // seconds (main 0.06)
  const long = (side: string, k: number): string => `"${"p".repeat(17_000)}${side}${String(k).padStart(3, "0")}"`;
  const derived = (): DerivedDecision =>
    table(
      "UNIQUE",
      [
        { expression: "x", typeRef: "string", inputValues: Array.from({ length: 200 }, (_, k) => long("A", k)) },
        { expression: "x", typeRef: "string", inputValues: Array.from({ length: 200 }, (_, k) => long("B", k)) },
      ],
      Array.from({ length: 40 }, (_, j) => ({ when: [`not("v${j}")`, "-"] })),
    );
  // the CPU time of this thread, which runs the analysis, the fastest of up to three runs, each on a table of its own:
  // the runner shares its cores with the other test files, and the process's time would count the garbage collector's
  // threads too
  const time = fastestCpuMs((fresh) => assert.deepEqual(overlaps(fresh), []), 1_000, {
    input: derived,
    clock: "thread",
  });
  assert.ok(time.ms < 1_000, timeWords(time));
  const at = (n: number): string => `"${"a".repeat(n)}"`;
  assert.deepEqual(pair("string", at(16_383), `${at(16_383)},"b"`), { x: "a".repeat(16_383) });
  assert.equal(pair("string", at(16_384), `${at(16_384)},"b"`), undefined);
  assert.equal(pair("string", '"a"', '"a","b"', [at(16_384)]), undefined, "nor as an allowed value");
  // the text as written counts, escapes and all, not the value it reads as
  const tabs = (n: number): string => `"${"\\t".repeat(n)}a"`;
  assert.deepEqual(pair("string", tabs(8_191), `${tabs(8_191)},"b"`), { x: `${"\t".repeat(8_191)}a` });
  assert.equal(pair("string", tabs(8_192), `${tabs(8_192)},"b"`), undefined);
  // as a result under ANY, such a string counts as computed: it tells no difference, another column still does
  const results = (then: [string, string][]) => {
    const derived = table(
      "ANY",
      [{ expression: "x", typeRef: "number" }],
      [
        { when: ["< 5"], then: then[0] },
        { when: ["> 2"], then: then[1] },
      ],
    );
    const decision = derived.decisions[0]!;
    const outputs = ["o", "p"].map((name, n) => ({ ...decision.outputs[0]!, id: `Output_${n}`, name, label: name }));
    return analyzeDecision({ ...derived, decisions: [{ ...decision, outputs }] }).findings.map((f) => [f.code, f.rule]);
  };
  const longResult = (end: string): string => `"${"p".repeat(17_000)}${end}"`;
  assert.deepEqual(
    results([
      [longResult("a"), '"same"'],
      [longResult("b"), '"same"'],
    ]).filter(([code]) => code === "rules-overlap"),
    [],
  );
  assert.deepEqual(
    results([
      [longResult("a"), '"one"'],
      [longResult("b"), '"two"'],
    ]).filter(([code]) => code === "rules-overlap"),
    [["rules-overlap", "Rule_1"]],
  );
});

test("a blank string in a cell is told blank once per table, not once for each pair it is in", () => {
  // the check picks no blank string for an example, and trimmed a cell's values again for each pair: 1,069 rules of a
  // string of 7,400 spaces and one of their own took 3.4 seconds (main 0.3)
  const blank = `"${" ".repeat(7_400)}"`;
  const derived = (): DerivedDecision =>
    table(
      "UNIQUE",
      [{ expression: "x", typeRef: "string" }],
      Array.from({ length: 1_069 }, (_, k) => ({ when: [`${blank}, "v${k}"`] })),
    );
  // the CPU time of this thread, which runs the analysis, the fastest of up to three runs, each on a table of its own:
  // the runner shares its cores with the other test files, and the process's time would count the garbage collector's
  // threads too
  const time = fastestCpuMs((fresh) => assert.deepEqual(overlaps(fresh), []), 1_000, {
    input: derived,
    clock: "thread",
  });
  assert.ok(time.ms < 1_000, timeWords(time));
});

test("under ANY a result true, false or null is read as computed where an input column's label or expression holds that word: the engine binds both", () => {
  // the engine evaluates an output entry in a context that binds each input column's expression and label to its
  // value, and feelin reads true, false and null from a context that holds them: an input labelled false makes the
  // result `false` that input's value
  const labelled = (
    label: string,
    expression: string,
    typeRef: string,
    rules: { when: string[]; then: string[] }[],
  ) => {
    const derived = table("ANY", [{ expression, typeRef }], rules);
    const decision = derived.decisions[0]!;
    return { ...derived, decisions: [{ ...decision, inputs: [{ ...decision.inputs[0]!, label }] }] };
  };
  const cases: [string, DerivedDecision, Record<string, unknown>][] = [
    [
      "label false",
      labelled("false", "b", "boolean", [
        { when: ["true"], then: ["true"] },
        { when: ["not(false)"], then: ["false"] },
      ]),
      { b: true },
    ],
    [
      "label null",
      labelled("null", "n", "number", [
        { when: ["< 5"], then: ["null"] },
        { when: ["> 2"], then: ["3"] },
      ]),
      { n: 3 },
    ],
    [
      "label false, the earlier rule general (main named it shadowed)",
      labelled("false", "b", "boolean", [
        { when: ["-"], then: ["true"] },
        { when: ["true"], then: ["false"] },
      ]),
      { b: true },
    ],
  ];
  for (const [what, derived, given] of cases) {
    const named = analyzeDecision(derived).findings.filter((f) => ["rules-overlap", "rule-shadowed"].includes(f.code));
    assert.deepEqual(named, [], what);
    const outcome = simulateDecision(derived, given as never).decisions[0]!;
    assert.equal(outcome.matchedRules.length, 2, `${what}: both rules match`);
    assert.equal(outcome.violation, undefined, `${what}: the engine sees no violation`);
  }
  // a label that holds none of the words leaves the literals as they are
  const plain = labelled("flag", "b", "boolean", [
    { when: ["true"], then: ["true"] },
    { when: ["not(false)"], then: ["false"] },
  ]);
  assert.deepEqual(
    analyzeDecision(plain).findings.map((f) => [f.code, f.rule]),
    [["rules-overlap", "Rule_1"]],
  );
});

test("a column that reads a variable named __proto__ makes no claim: the engine can never bind it, so the column sees null", () => {
  // the engine binds each variable on a plain object, where a value given to __proto__ binds nothing
  for (const policy of ["UNIQUE", "ANY"] as const) {
    const rules = [
      { when: ["> 1"], then: ['"low"'] },
      { when: ["< 5"], then: ['"high"'] },
    ];
    const free = table(policy, [{ expression: "__proto__", typeRef: "number" }], rules);
    const modelled = table(policy, [{ expression: "__proto__", typeRef: "number" }], rules, {
      inputData: [{ id: "i", name: "__proto__", variable: "__proto__", typeRef: "number" }],
    });
    for (const [what, derived] of [
      ["free", free],
      ["InputData", modelled],
    ] as const) {
      assert.deepEqual(overlaps(derived), [], `${policy}, ${what}`);
      // as a key of its own, as a scenario read from JSON holds it (an object literal would set the prototype)
      const outcome = simulateDecision(derived, JSON.parse('{"__proto__": 2}') as never).decisions[0]!;
      assert.deepEqual(outcome.matchedRules, [], `${policy}, ${what}: the engine matches no rule`);
    }
  }
  // a name that is only like it reads as any other
  const like = table("UNIQUE", [{ expression: "proto", typeRef: "number" }], [{ when: ["> 1"] }, { when: ["< 5"] }]);
  assert.deepEqual(
    overlaps(like).map((f) => f.example),
    [{ proto: 2 }],
  );
});

test("under ANY results equal as the engine compares them make no claim however they are written, and a bound word counts with space around it", () => {
  const anyOf = (first: string, second: string, label = "c0"): DerivedDecision => {
    const derived = table(
      "ANY",
      [{ expression: "x", typeRef: "number" }],
      [
        { when: ["< 5"], then: [first] },
        { when: ["> 2"], then: [second] },
      ],
    );
    const decision = derived.decisions[0]!;
    return { ...derived, decisions: [{ ...decision, inputs: [{ ...decision.inputs[0]!, label }] }] };
  };
  const huge = `1${"0".repeat(400)}`;
  for (const [first, second, label] of [
    ['"a"', '"\\u0061"'],
    ['"a"', '"\\U0061"'],
    ["-0", "0"],
    ["1", "1.0"],
    [".5", "0.50"],
    [huge, "null"],
    [huge, ""],
    // x is 3 in the scenario below: a label " false " binds false to it
    ["3", "false", " false "],
    ["null", "3", "  null"],
  ] as const) {
    const derived = anyOf(first, second, label);
    assert.deepEqual(overlaps(derived), [], `${first} / ${second}`);
    const outcome = simulateDecision(derived, { x: 3 }).decisions[0]!;
    assert.equal(outcome.matchedRules.length, 2, `${first} / ${second}: both match`);
    assert.equal(outcome.violation, undefined, `${first} / ${second}: the engine sees them agree`);
  }
});

test("a variable whose id the engine cannot bind its value under makes no claim: an empty id, one shared, __proto__", () => {
  // the engine keeps a scenario's values by variable id, on a plain object: two InputData without an id share "", a
  // value under __proto__ binds nothing, and an InputData whose id is a free variable's ("free:b") shares it
  type InputData = DerivedDecision["inputData"][number];
  const rules = [{ when: ["[1..5]", '"gold"'] }, { when: ["> 3", '"gold","silver"'] }];
  const columns = [
    { expression: "amount", typeRef: "number" },
    { expression: "segment", typeRef: "string" },
  ];
  const file = (inputData: InputData[]): DerivedDecision => table("UNIQUE", columns, rules, { inputData });
  const amount = (id: string): InputData => ({ id, name: "Amount", variable: "amount", typeRef: "number" });
  const segment = (id: string): InputData => ({ id, name: "Segment", variable: "segment", typeRef: "string" });
  for (const [what, inputData] of [
    ["two without an id", [amount(""), segment("")]],
    ["one id shared", [amount("i"), segment("i")]],
    ["__proto__", [amount("__proto__")]],
    ["a free variable's", [amount("free:segment")]],
  ] as const) {
    const derived = file([...inputData]);
    assert.deepEqual(overlaps(derived), [], what);
    const outcome = simulateDecision(derived, { amount: 5, segment: "gold" }).decisions[0]!;
    assert.equal(outcome.violation, undefined, `${what}: the engine sees no violation`);
  }
  // an id of its own, even one an object has a member of, binds
  for (const id of ["i", "constructor", "toString"]) {
    const derived = file([amount(id), segment("s")]);
    const found = overlaps(derived);
    assert.deepEqual(
      found.map((f) => f.example),
      [{ amount: 5, segment: "gold" }],
      id,
    );
    assertCertain(derived, found, id);
  }
});

test("a stated name of any script is read once per analysis, not again for each column that reads it", async () => {
  // each column whose expression is a name of non-ASCII words had the engine evaluate it again, which no step counts:
  // 12 tables of 5,000 such columns took 6.3 seconds under UNIQUE, 4.1 on main. The reads are counted: an instance of
  // this package of its own reads feelin with each evaluate and parse recorded, and the check reads the name once
  // more than the analysis without it (FIRST) does, at 1 column and at 2,000
  const TAG = "?names-counted";
  const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
  const PACKAGE = new URL("../", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      const counted = context.parentURL?.endsWith(TAG) === true;
      if (counted && specifier === "feelin") return { url: FEELIN, shortCircuit: true };
      const resolved = next(specifier, context);
      if (counted && resolved.url.startsWith(PACKAGE) && !resolved.url.includes("/node_modules/")) {
        return { ...resolved, url: `${resolved.url}${TAG}` };
      }
      return resolved;
    },
  });
  const counted = (await import(new URL(`../analyze.ts${TAG}`, import.meta.url).href)) as typeof Analyze;
  const { evaluated, parsed } = (await import(FEELIN)) as typeof FeelinCounted;
  const named = (n: number, hitPolicy: HitPolicy): DerivedDecision => {
    const columns = Array.from({ length: n }, () => ({ expression: "größe", typeRef: "number" }));
    const rules = [0, 1].map(() => ({ when: columns.map(() => "-") }));
    return table(hitPolicy, columns, rules);
  };
  const reads = (n: number, hitPolicy: HitPolicy): number => {
    const [e, p] = [evaluated.length, parsed.length];
    counted.analyzeDecision(named(n, hitPolicy));
    return [...evaluated.slice(e), ...parsed.slice(p)].filter((text) => text === "größe").length;
  };
  for (const n of [1, 2_000]) {
    const [without, checked] = [reads(n, "FIRST"), reads(n, "UNIQUE")];
    assert.equal(checked - without, 1, `${n} columns: UNIQUE reads the name ${checked} times, FIRST ${without}`);
  }

  // and the check over them costs no more than the analysis without it: in the CPU time of this thread, which runs
  // the analysis, the fastest of three runs each, every run on a table of its own. The runner shares its cores with
  // the other test files, so the runs are taken in turn: a burst of their work slows a run of each, not every run of
  // one. The process's CPU time counts the garbage collector's threads too, which go on with what one run left them
  // while the next runs: 60 runs of this test with more busy processes than cores put its ratio between 0.5 and 1.56,
  // the thread's between 0.6 and 1.22
  for (let run = 0; run < 3; run++) analyzeDecision(named(2_000, "UNIQUE"));
  const [first, unique] = [new Fastest("thread"), new Fastest("thread")];
  for (let run = 0; run < 3; run++) {
    const without = named(2_000, "FIRST");
    first.time(() => analyzeDecision(without));
    const checked = named(2_000, "UNIQUE");
    unique.time(() => analyzeDecision(checked));
  }
  assert.ok(unique.ms < 1.35 * first.ms, `UNIQUE ${timeWords(unique)}, FIRST ${timeWords(first)}`);
});

test("a column whose expression the analysis reports as no valid FEEL makes no claim: a form feed around a name", () => {
  // JavaScript's trim takes a form feed away, FEEL does not: the engine evaluates `amount\f` to null, so neither rule
  // matched the example of the overlap the check named beside the feel-syntax ERROR (main names none)
  type InputData = DerivedDecision["inputData"][number];
  const rules = [{ when: [">= 0"] }, { when: ["5"] }];
  const amount: InputData = { id: "i", name: "Amount", variable: "amount", typeRef: "number" };
  const größe: InputData = { id: "g", name: "Größe", variable: "größe", typeRef: "number" };
  for (const [expression, inputData] of [
    ["amount\f", []],
    ["\famount", []],
    ["amount\f", [amount]],
    ["größe\f", [größe]],
  ] as const) {
    const derived = table("UNIQUE", [{ expression, typeRef: "number" }], rules, { inputData: [...inputData] });
    const { findings } = analyzeDecision(derived);
    assert.deepEqual(
      findings.filter((f) => f.code === "feel-syntax" || f.code === "rules-overlap").map((f) => f.code),
      ["feel-syntax"],
      JSON.stringify(expression),
    );
  }
  // a space around it is FEEL's own: the column still claims
  const spaced = table("UNIQUE", [{ expression: " amount ", typeRef: "number" }], rules);
  const found = overlaps(spaced);
  assert.deepEqual(
    found.map((f) => f.example),
    [{ amount: 5 }],
  );
  assertCertain(spaced, found, "spaced");
});

test("what an overlap's findings write out stays within an eighth of the bound, in UTF-8 bytes: JSON's escapes and punctuation of their ids, names and values, and a number's digits as the message writes them", () => {
  // a finding was counted by the characters of its ids, names and values: a control character JSON writes as six and
  // a number of 309 digits the message writes whole, counted as the 23 of its shortest form, made the findings' JSON
  // six times the bound (23 MB for a file of 75 KB, past what designIQ local answers)
  // a host's answer holds the findings more than once, in UTF-8: designIQ local refused one of 11 to 22 MB for a file
  // of 26 KB whose first rule's id was 16,000 backslashes or CJK characters
  const longFirst = (id: string, n: number): DerivedDecision => {
    const derived = table(
      "UNIQUE",
      [
        { expression: "x", typeRef: "number" },
        { expression: "y", typeRef: "number" },
      ],
      [{ when: ["1", "-"] }, ...Array.from({ length: n }, (_, i) => ({ when: ["-", `${i + 1}`] }))],
    );
    const decision = derived.decisions[0]!;
    const rules = decision.rules.map((r, i) => (i === 0 ? { ...r, id } : r));
    return { ...derived, decisions: [{ ...decision, rules }] };
  };
  // 3,432 rules, each with 7 of 14 columns at 1 (none holds another), that all overlap a first rule of 6 numbers of
  // 309 digits each, which the message of each writes
  const big = numberText(Number.MAX_VALUE);
  const halves: string[][] = [];
  for (let mask = 0; mask < 1 << 14; mask++) {
    let ones = 0;
    for (let bit = 0; bit < 14; bit++) ones += (mask >> bit) & 1;
    if (ones === 7) halves.push(Array.from({ length: 14 }, (_, bit) => ((mask >> bit) & 1 ? "1" : "-")));
  }
  const digits = table(
    "UNIQUE",
    Array.from({ length: 20 }, (_, c) => ({ expression: `n${c}`, typeRef: "number" })),
    [
      { when: [...Array<string>(6).fill(big), ...Array<string>(14).fill("-")] },
      ...halves.map((half) => ({ when: [...Array<string>(6).fill("-"), ...half] })),
    ],
  );
  // 1,199 rules of 52 one-letter number columns (not d, the decision's own), told apart by 1 or 2 in the first 20,
  // that all overlap a first rule of ">= 0": the quotes, colon and comma each variable writes in the example, and the
  // space and comma in the message, wrote 590,066 bytes where 500,000 were counted
  const letters = [..."abcefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_"];
  const many = table(
    "UNIQUE",
    letters.map((expression) => ({ expression, typeRef: "number" })),
    [
      { when: letters.map(() => ">= 0") },
      ...Array.from({ length: 1_199 }, (_, r) => ({
        when: letters.map((_, c) => (c < 20 && ((r + 1) >> c) & 1 ? "2" : "1")),
      })),
    ],
  );
  for (const [what, derived] of [
    ["6 numbers of 309 digits", digits],
    ["52 one-letter variables", many],
    ["an id of 4,000 control characters", longFirst("\u0001".repeat(4_000), 400)],
    ["an id of 16,000 backslashes", longFirst("\\".repeat(16_000), 70)],
    ["an id of 16,000 CJK characters", longFirst("\u4e00".repeat(16_000), 70)],
  ] as const) {
    const found = overlaps(derived);
    assert.ok(found.length > 0, what);
    const written = Buffer.byteLength(JSON.stringify(found));
    assert.ok(written <= OVERLAP_BUDGET / WRITE_STEPS, `${what}: ${found.length} findings write ${written} bytes`);
  }
});

test("a check its bound stopped writes one INFO for the file, which counts the later tables it leaves: none of them gets an INFO of its own", () => {
  // each later table the check would compare got an INFO of its own, which no step counts: 16,000 small tables after
  // one that spent the bound wrote 32,000, twelve times main's analysis and past what designIQ local answers
  const tableOf = (id: string, when: string[]): DecisionView => ({
    ...table(
      "UNIQUE",
      [{ expression: "x", typeRef: "number" }],
      when.map((w) => ({ when: [w] })),
    ).decisions[0]!,
    id,
    variable: id,
  });
  const first = tableOf(
    "d",
    Array.from({ length: 2_500 }, (_, i) => (i === 0 ? ">= 0" : `${i}`)),
  );
  const later = Array.from({ length: 2_000 }, (_, k) => tableOf(`t${k}`, ["1", "2"]));
  const single = tableOf("one", ["1"]);
  const decisions = [first, ...later, single];
  const { findings } = analyzeDecision({
    name: null,
    decisions,
    inputData: [],
    stats: { decisions: decisions.length, inputData: 0, rules: decisions.reduce((n, d) => n + d.rules.length, 0) },
  });
  const infos = findings.filter((f) => f.severity === "INFO");
  assert.deepEqual(
    infos.map((f) => [f.code, f.decision]),
    [["rules-overlap-unchecked", "d"]],
  );
  assert.match(
    infos[0]!.message,
    /, so that rule, the ones after it and the rules of 2,000 later tables are not checked for one$/,
  );
});

// ── random tables: certain, and complete on the shapes the check reads ────────

const NUMBER_ENTRIES = [
  "-",
  "",
  "< 3",
  "<= 3",
  "> 3",
  ">= 3",
  "3",
  "= 5",
  "!= 5",
  "[1..5]",
  "(1..5)",
  "[1..5)",
  "]1..5]",
  "[3..8]",
  "1, 7",
  "< 0, > 10",
  "not(3)",
  "not([1..5])",
  "not((1..5))",
  "not(< 3)",
  "-2",
  "[-2..0]",
  "< limit",
  "[8..1]",
  "0.5",
];
const STRING_ENTRIES = [
  "-",
  '"a"',
  '"b"',
  '"a","b"',
  '"c"',
  'not("a")',
  'not("a","b")',
  '= "b"',
  '!= "c"',
  '""',
  '< "m"',
];
const BOOLEAN_ENTRIES = ["-", "true", "false", "not(true)", "= false"];
const OUTPUTS = ['"x"', '"y"', "10", "10.0", "n * 2"];
/** the values a brute-force search tries per column: every region the entries above draw borders between */
const NUMBERS = [-2, 0, 0.5, 1, 3, 5, 7, 8, 10].flatMap((b) => [b - 0.25, b, b + 0.25]);
const STRINGS = ["a", "b", "c", "m", "zz"];
const BOOLEANS = [true, false];
/** entries the check makes no claim on: a reference, a range read backwards, a string comparison */
const UNREAD = new Set(["< limit", "[8..1]", '< "m"']);

const matches = (entry: string, value: unknown): boolean =>
  entry.trim() === "" || entry.trim() === "-" || unaryTest(entry, { "?": value }).value === true;

test("random tables: every example matches both rules, and the earlier rule named is the first one a brute-force search finds", () => {
  let seed = 23;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  const columns = [
    { expression: "n", typeRef: "number", entries: NUMBER_ENTRIES, values: NUMBERS as unknown[] },
    { expression: "s", typeRef: "string", entries: STRING_ENTRIES, values: STRINGS as unknown[] },
    { expression: "b", typeRef: "boolean", entries: BOOLEAN_ENTRIES, values: BOOLEANS as unknown[] },
  ];
  let named = 0;
  for (let t = 0; t < 400; t++) {
    const policy: HitPolicy = next(3) === 0 ? "ANY" : "UNIQUE";
    const used = columns.slice(0, 1 + next(3));
    const rules = Array.from({ length: 2 + next(9) }, () => ({
      when: used.map((c) => c.entries[next(c.entries.length)]!),
      then: [OUTPUTS[next(OUTPUTS.length)]!],
    }));
    const derived = table(policy, used, rules);
    const { findings } = analyzeDecision(derived);
    const skipped = new Set(
      findings.filter((f) => f.code === "duplicate-rule" || f.code === "rule-shadowed").map((f) => f.rule),
    );
    const literal = (text: string): unknown =>
      text === "n * 2" ? undefined : text.startsWith('"') ? text.slice(1, -1) : Number(text);
    const differ = (a: string, b: string): boolean => {
      const [x, y] = [literal(a.trim()), literal(b.trim())];
      return x !== undefined && y !== undefined && x !== y;
    };
    const overlap = (i: number, j: number): boolean =>
      used.every((c, n) => {
        const [a, b] = [rules[i]!.when[n]!, rules[j]!.when[n]!];
        if (UNREAD.has(a) || UNREAD.has(b)) return false;
        return c.values.some((v) => matches(a, v) && matches(b, v));
      });
    const expected: [string, string][] = [];
    rules.forEach((_, j) => {
      if (skipped.has(`Rule_${j}`)) return;
      for (let i = 0; i < j; i++) {
        if (policy === "ANY" && !differ(rules[i]!.then[0]!, rules[j]!.then[0]!)) continue;
        if (overlap(i, j)) {
          expected.push([`Rule_${j}`, `Rule_${i}`]);
          return;
        }
      }
    });
    const found = findings.filter((f) => f.code === "rules-overlap");
    assert.deepEqual(
      found.map((f) => [f.rule, [...f.message.matchAll(/'([^']*)'/g)].map((m) => m[1]).find((id) => id !== f.rule)]),
      expected,
      `table ${t} (${policy}): ${JSON.stringify(rules)}`,
    );
    assertCertain(derived, found, `table ${t}`);
    named += found.length;
  }
  assert.ok(named > 200, `${named} overlaps named`);
});

test("the INFO of a stopped check names its decision and rule in fields only where its message names them whole, and by their places: a long id is not written once more", () => {
  // the INFO kept both ids whole in its fields, which no step counts: a decision id of 400,000 control characters,
  // whose overlap findings the bound refuses, wrote 2.4 MB more than main's analysis, past what designIQ local answers,
  // and one of 2,000,000 characters made JSON.stringify of an analysis throw that main's writes
  const twoRules = (decisionId: string, laterId: string): DerivedDecision => {
    const derived = table("UNIQUE", [{ expression: "x", typeRef: "number" }], [{ when: [">= 0"] }, { when: [">= 1"] }]);
    const decision = derived.decisions[0]!;
    const rules = decision.rules.map((r, i) => (i === 1 ? { ...r, id: laterId } : r));
    return { ...derived, decisions: [{ ...decision, id: decisionId, rules }] };
  };
  for (const [what, derived, fields] of [
    [
      "a decision id of 400,000 control characters",
      twoRules("\u0001".repeat(400_000), "Rule_1"),
      { decisionAt: 0, rule: "Rule_1", ruleAt: 1 },
    ],
    ["a rule id of 300,000 letters", twoRules("d", "x".repeat(300_000)), { decision: "d", decisionAt: 0, ruleAt: 1 }],
    ["two ids of 41 letters", twoRules("d".repeat(41), "x".repeat(41)), {}],
    [
      "two ids of 40 letters",
      twoRules("d".repeat(40), "y".repeat(500_000)),
      { decision: "d".repeat(40), decisionAt: 0, ruleAt: 1 },
    ],
  ] as const) {
    const infos = analyzeDecision(derived).findings.filter((f) => f.code === "rules-overlap-unchecked");
    if (what === "two ids of 41 letters") {
      // short ids leave the bound room for the finding: no INFO
      assert.equal(infos.length, 0, what);
      continue;
    }
    assert.equal(infos.length, 1, what);
    const { severity, code, message, ...rest } = infos[0]!;
    assert.deepEqual(rest, fields, what);
    assert.ok(Buffer.byteLength(JSON.stringify(infos[0])) < 1_000, `${what}: ${message.slice(0, 200)}`);
    assert.ok(severity === "INFO" && code === "rules-overlap-unchecked", what);
  }
});
