/**
 * The pre-scan of @designiq/decisions/feel-size: the tokens it counts against what feelin's tree reads, its runs and
 * depth, the weight and steps of a text, and what the engine would evaluate of a file (feelPlan, planRefusal).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DerivedDecision } from "@designiq/notations/derive";
import { parseExpression, parseUnaryTests } from "feelin";

import {
  FEEL_BUDGET,
  FeelBudget,
  feelPlan,
  feelSizeWords,
  feelSteps,
  feelTokens,
  feelWeight,
  inputRefusal,
  isOverCap,
  isTooLarge,
  keyStats,
  keySteps,
  MAX_FEEL_DEPTH,
  MAX_FEEL_TOKENS,
  MAX_KEY_UNITS,
  MAX_NAME_UNITS,
  planRefusal,
  textSteps,
} from "../feel-size.ts";

const wordsOf = (n: number): string => Array.from({ length: n }, () => "w").join(" ");

/**
 * the leaves of feelin's tree that cover a unit of the text at least: what it read as tokens (`read`), and of them
 * those that are no error (`sound`). Recovering from an error, feelin may read a token in pieces (`return` as an
 * error `re` and a name `turn`): the recovery's cost is charged apart (FEEL_ERROR_STEPS)
 */
function leaves(text: string, as: "expression" | "unary"): { read: number; sound: number } {
  const tree = as === "expression" ? parseExpression(text, {}, undefined) : parseUnaryTests(text, {}, undefined);
  let read = 0;
  let sound = 0;
  tree.iterate({
    enter(node) {
      if (node.node.firstChild !== null || node.to === node.from) return;
      read++;
      if (!node.type.isError) sound++;
    },
  });
  return { read, sound };
}

test("feelTokens counts a token where feelin reads one: words, numbers, operators, strings and comments", () => {
  const cases: [string, number][] = [
    ["", 0],
    ["   ", 0],
    ["x", 1],
    ["Kunden Typ", 2],
    ["a1 _b ?c größe", 4],
    ["12", 1],
    ["12.50", 1],
    ["1..2", 4],
    [".5", 2],
    ["1e5", 2],
    ['"a, b"', 1],
    ['"say \\"hi\\""', 1],
    ['@"2020-01-01"', 2],
    ["<= 10, > 20", 6],
    ["[1..10]", 6],
    ["a.b.c", 5],
    ["// a comment\n1", 2],
    ["/* a\ncomment */ 1", 2],
    ["not(1, 2)", 6],
    ["{a: 1}", 5],
  ];
  for (const [text, tokens] of cases) assert.equal(feelTokens(text).tokens, tokens, JSON.stringify(text));
});

test("a string ends where feelin's does: a line feed or a lone surrogate before the quote ends none", () => {
  // the words inside count, as feelin reads them: 8,000 of them took a second when the string counted as one
  assert.equal(feelTokens('"a b\nc d"').tokens, 1 + 2 + 2 + 1);
  assert.equal(feelTokens('"a\uD800b"').tokens, 1 + 1 + 1);
  assert.equal(feelTokens('"a\uDC00b"').tokens, 1 + 1 + 1);
  assert.equal(feelTokens('"a😀b"').tokens, 1, "a surrogate pair is no lone surrogate");
  assert.equal(feelTokens('"a\\\nb"').tokens, 1, "a backslash takes the line feed");
  assert.equal(feelTokens('"a\\\uD800"').tokens, 5, "a backslash before a lone surrogate ends no string");
  assert.equal(feelTokens('"a\rb"').tokens, 1, "a carriage return is in the string");
  assert.equal(feelTokens('"unclosed words here').tokens, 4);
  assert.equal(feelTokens('"ends in a backslash\\').tokens, 1 + 4 + 1);
});

test("a comment that does not end counts its slash, and what follows is counted on", () => {
  assert.equal(feelTokens("/* a b c").tokens, 1 + 1 + 3);
  assert.equal(feelTokens("// a b c\r1 2").tokens, 1, "a carriage return ends no line comment");
  // a lone surrogate ends a comment for feelin: what follows it is read on
  assert.equal(feelTokens("// a \uDC00 b c").tokens, 1 + 1 + 2);
  assert.equal(feelTokens("/* a \uD800 b */ c").tokens, 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1);
  assert.equal(feelTokens("1 / 2").tokens, 3);
});

test("the classes of lezer-feel: a character that starts no name is a token of its own", () => {
  // U+2192 starts no name: feelin reads `a`, an error, `b`; counted as one name it let 30,000 of them through
  assert.equal(feelTokens("a→b").tokens, 3);
  assert.equal(feelTokens("a·b").tokens, 1, "U+00B7 continues a name");
  assert.equal(feelTokens("̀b").tokens, 2, "a mark starts no name");
  assert.equal(feelTokens("àb").tokens, 1);
  assert.equal(feelTokens("1\u000c+\u00852").tokens, 5, "U+000C and U+0085 are no space between tokens");
  assert.equal(feelTokens("a b").tokens, 1, "U+1680 is a character of a name");
});

test("the longest run of space, of a name, and the depth of brackets", () => {
  assert.equal(feelTokens(`a${" ".repeat(150)}b`).longestSpaceRun, 0, "feelin reads a run of plain space at no cost");
  assert.equal(feelTokens(`not${" \u2028".repeat(75)}(0)`).longestSpaceRun, 150, "U+2028 makes the whole run costly");
  assert.equal(feelTokens(`[1..${" ".repeat(120)}2]`).longestSpaceRun, 120);
  assert.equal(feelTokens(`x${" ".repeat(130)}`).longestSpaceRun, 130, "U+1680 inside a name is space all the same");
  assert.equal(feelTokens(`"${"\u2028".repeat(500)}"`).longestSpaceRun, 0, "space in a string is no run");
  assert.equal(feelTokens(`// ${"\u2028".repeat(500)}`).longestSpaceRun, 0, "space in a comment is no run");
  assert.equal(feelTokens(`ab${"c".repeat(98)} x`).longestNameRun, 100);
  assert.equal(feelTokens("((1)) [[[2]]] {a: {b: 1}}").depth, 3);
  assert.equal(feelTokens(")))((").depth, 2, "a closing bracket without an opening one leaves the depth at 0");
  assert.equal(feelTokens('"(((("').depth, 0, "a bracket in a string is none");
});

test("feelTokens: the names a text defines, its runs of words, its filters, paths and units", () => {
  const keys = (text: string): [number, number, number] => {
    const { count, units, parts } = feelTokens(text).keys;
    return [count, units, parts];
  };
  assert.deepEqual(keys("a + b"), [0, 0, 0], "a text that defines nothing");
  assert.deepEqual(keys("{a: 1, Kunden Typ: 2}"), [2, 1 + 10, 2], "a context's keys, of words");
  assert.deepEqual(keys('{"a b": 1, "c": 2, "d"}'), [2, 3 + 1, 2], "a string a `:` follows, never one alone");
  assert.deepEqual(keys("{a + b: 1}"), [1, 5, 3], "the symbols feelin joins into a name");
  assert.deepEqual(keys("{a\n b: 1}"), [1, 4, 2], "a key over a line feed, as feelin defines `a\\n b`");
  assert.deepEqual(keys("function(a b, c) a b + c"), [2, 3 + 1, 2], "a parameter list, to its closing bracket");
  assert.deepEqual(keys("function(a: number) a"), [2, 1 + 6, 1], "a typed parameter counted once, its type too");
  assert.deepEqual(keys("for x in [1], y in [2] return x + y"), [2, 8 + 4, 3], "an iteration's head, keyword and all");
  assert.deepEqual(keys("some x in xs satisfies x > 1"), [1, 12, 4]);
  const runs = feelTokens("Kunden Typ + 1 > alter, a.b").runs;
  assert.deepEqual([runs.count, runs.longest, runs.parts], [4, 10, 2], "words with space between them alone");
  const lines = feelTokens("Kunden\nTyp").runs;
  assert.deepEqual(
    [lines.count, lines.longest],
    [2, 6],
    "a run of words never spans a line feed: feelin reads none so",
  );
  const scopes = feelTokens('[1..2][item > 1].a + [3] + "[."');
  assert.deepEqual([scopes.filters, scopes.paths], [1, 1], "a `[` after a value, a `.` outside a string and a range");
  assert.equal(feelTokens("{a: {b: 1}, c: a.b}").pathSteps, keySteps(1), "the keys of a context the text holds");
  assert.equal(feelTokens("{a: 1}.a").pathSteps, keySteps(1), "the keys of a context a path is read of");
  assert.equal(feelTokens('"abc"').units, 5);
});

test("feelTokens: a key over line feeds or with a comment before its `:` counts whole, as feelin defines it", () => {
  // each defines a key of the whole length in feelin: `{"a...a" /*x*/ : 1}` of 128,000 characters ran out of memory
  const keys = (text: string): [number, number] => {
    const { count, units } = feelTokens(text).keys;
    return [count, units];
  };
  assert.deepEqual(keys('{"abc" /*x*/ : 1}'), [1, 3], "a string, a block comment, the `:`");
  assert.deepEqual(keys('{"abc" // x\n : 1}'), [1, 3], "a string, a line comment, the `:`");
  assert.deepEqual(keys("{abc /*x*/ : 1}"), [1, 9], "a name and the comment after it");
  assert.deepEqual(keys("{a /*x*/ b: 1}"), [1, 9], "feelin defines `a /*x*/ b`");
  assert.deepEqual(
    keys(`{${Array.from({ length: 300 }, () => "w").join("\n")}: 1}`),
    [1, 599],
    "300 words over line feeds",
  );
  const long = "a".repeat(64_000);
  for (const text of [`{"${long}" /*x*/ : 1}`, `{${long} // x\n: 1}`, `{a\n${long}: 1}`]) {
    assert.equal(isTooLarge(feelTokens(text)), true, JSON.stringify(text.slice(0, 8)));
  }
});

test("textSteps: a text without names as before, a short name a step or two, a long one its length squared", () => {
  assert.equal(textSteps(feelTokens(wordsOf(2_000))), feelSteps(2_000) + 79);
  assert.equal(textSteps(feelTokens("x > 1")), feelSteps(3));
  // the context of an output cell of the repository's decisions: names of up to 20 units take 4 steps at most
  assert.deepEqual([keySteps(1), keySteps(6), keySteps(20), keySteps(100), keySteps(2_000)], [0, 1, 4, 41, 10_333]);
  const context = keyStats(["Kunden Typ", "kundenTyp", "Alter", "alter"]);
  assert.deepEqual([context.count, context.units, context.steps, context.longest, context.parts], [4, 29, 2, 10, 2]);
  assert.equal(textSteps(feelTokens('"A"'), context), feelSteps(1) + 2);
  // a key of 2,000 units a text defines, a filter that indexes it again, a name of 990 words it reads again
  const key = feelTokens(`{"${"a".repeat(2_000)}": 1}`);
  assert.equal(textSteps(key), feelSteps(5) + 40 + 10_333 + 25);
  assert.equal(textSteps(feelTokens(`{"${"a".repeat(2_000)}": 1}[item > 0]`)) > 2 * 10_333, true);
  const name = wordsOf(990);
  assert.ok(textSteps(feelTokens(`{${name}: 1, r: ${name}}`)) > FEEL_BUDGET);
  assert.equal(isTooLarge(feelTokens(`{${name}: 1, r: ${name}}`)), true);
  assert.equal(isTooLarge(feelTokens(`{${wordsOf(50)}: 1, r: ${wordsOf(50)}}`)), false);
});

/** a context literal of `n` entries, its keys strings of about 40 characters of words, its values `value(i)` */
const contextOf = (n: number, value: (i: number) => string): string => {
  const words = ["monthly", "net", "income", "of", "the", "applicant", "in", "euro", "after", "tax"];
  const key = (i: number): string => {
    let text = "";
    for (let k = i; text.length < 36; k = Math.floor(k / 3) + 7) text += `${text ? " " : ""}${words[k % words.length]}`;
    return `${text.slice(0, 36).trim()} ${i}`;
  };
  return `{${Array.from({ length: n }, (_, i) => `"${key(i)}": ${value(i)}`).join(",\n")}}`;
};

test("textSteps: a path opens the keys of the value left of its dot, a list literal no scope (#576 review 2)", () => {
  // 200 entries of keys of 40 characters: feelin parsed the numbers' context in 76 ms, the paths' in 67 ms, the
  // lists' in 57 ms, and the filters', each of which indexes the names in scope again, in 320 ms
  const numbers = textSteps(feelTokens(contextOf(200, (i) => `income * ${i}`)));
  const paths = textSteps(feelTokens(contextOf(200, (i) => `applicant.income * ${i}`)));
  const lists = textSteps(feelTokens(contextOf(200, (i) => `[income, ${i}]`)));
  const filters = textSteps(feelTokens(contextOf(200, (i) => `incomes[item > ${i}]`)));
  assert.ok(paths < 1.2 * numbers, `paths ${paths}, numbers ${numbers}`);
  assert.ok(lists < 1.2 * numbers, `lists ${lists}, numbers ${numbers}`);
  assert.ok(filters > 1.5 * numbers, `filters ${filters}, numbers ${numbers}`);
  // a path whose left side is a context the text defines opens its keys: each `inner.` indexes the 200 keys again
  const inner = feelTokens(`{inner: ${contextOf(200, (i) => `${i}`)}, r: inner.a + inner.b}`);
  const keys = feelTokens(contextOf(200, (i) => `${i}`)).keys.steps;
  assert.ok(textSteps(inner) >= textSteps(feelTokens(contextOf(200, (i) => `${i}`))) + 2 * keys);
  // as is a context the text ends a path on, and a list of contexts
  for (const text of [`${contextOf(200, (i) => `${i}`)}.a`, `[${contextOf(200, (i) => `${i}`)}].a`]) {
    assert.ok(
      textSteps(feelTokens(text)) >= textSteps(feelTokens(contextOf(200, (i) => `${i}`))) + keys,
      text.slice(-4),
    );
  }
});

test("textSteps: each name a text defines copies the prefixes of the names defined before it (#576 review 2)", () => {
  // the n-th key copies the prefixes of the n - 1 before it, not of all n: 200 keys of 40 characters copy about
  // 200 * 199 / 2 * 40 prefixes, which took 45 MB of heap
  const size = feelTokens(contextOf(200, (i) => `${i}`));
  const prefixes = Math.ceil((size.keys.units * 199) / 2);
  const steps = textSteps(size);
  assert.ok(steps < feelSteps(size.tokens) + size.keys.steps + Math.ceil(prefixes / 4) + 2_000, `${steps} steps`);
  assert.ok(steps > Math.floor(prefixes / 4), `${steps} steps`);
  // a literal expression of 200 such entries is checked, twice over in one file
  assert.ok(2 * textSteps(feelTokens(contextOf(200, (i) => `applicant.income${i % 10} * ${i}`))) < FEEL_BUDGET);
});

test("feelWeight: the tokens, a long run of space, infinity past a name or a depth feelin cannot read", () => {
  assert.equal(feelWeight("a b c"), 3);
  assert.equal(feelWeight(`a${"\u2028".repeat(100)}b`), 2, "a run of 100 is short");
  assert.equal(feelWeight(`a${"\u2028".repeat(101)}b`), 2 + 101);
  assert.equal(feelWeight(`a${" ".repeat(100_000)}b`), 2);
  assert.equal(feelWeight("w".repeat(MAX_NAME_UNITS)), 1);
  assert.equal(feelWeight("w".repeat(MAX_NAME_UNITS + 1)), Infinity);
  assert.equal(feelWeight(`${"(".repeat(MAX_FEEL_DEPTH)}1${")".repeat(MAX_FEEL_DEPTH)}`), 2 * MAX_FEEL_DEPTH + 1);
  assert.equal(feelWeight(`${"(".repeat(MAX_FEEL_DEPTH + 1)}1${")".repeat(MAX_FEEL_DEPTH + 1)}`), Infinity);
  const words = (n: number): string => Array.from({ length: n }, () => "w").join(" ");
  assert.equal(isOverCap(feelWeight(words(MAX_FEEL_TOKENS))), false);
  assert.equal(isOverCap(feelWeight(words(MAX_FEEL_TOKENS + 1))), true);
});

test("feelSteps: a call, a step per token and the square's share", () => {
  assert.equal(feelSteps(1), 7);
  assert.equal(feelSteps(1_000), 21_005);
  assert.equal(feelSteps(2_000), 82_005);
  assert.equal(Math.floor(FEEL_BUDGET / feelSteps(2_000)), 18);
});

test("FeelBudget: a parse past the bound stops it, and every one after it", () => {
  const [cap, short, thousand] = [feelTokens(wordsOf(2_000)), feelTokens("w"), feelTokens(wordsOf(1_000))];
  const budget = new FeelBudget();
  let parsed = 0;
  while (budget.take(cap)) parsed++;
  assert.equal(parsed, 18);
  assert.equal(budget.take(short), false, "a short text after the stop is not parsed either");
  // a text of 1,000 tokens takes 21,044 steps (39 of them for its 1,999 units), and 40,000 more where feelin met a
  // syntax error in it
  const sound = new FeelBudget();
  let n = 0;
  while (sound.take(thousand)) n++;
  assert.equal(n, 71);
  const broken = new FeelBudget();
  let m = 0;
  while (broken.take(thousand)) {
    m++;
    broken.broken(1_000);
  }
  assert.equal(m, 25);
});

test("feelSizeWords: the tokens, a run counted, a name, a depth, the steps of the names it defines", () => {
  const words = Array.from({ length: 2_450 }, () => "w").join(" ");
  assert.equal(feelSizeWords(feelTokens(words)), "2,450 FEEL tokens, over the bound of 2,000");
  assert.equal(
    feelSizeWords(feelTokens(`a${"\u2028".repeat(2_500)}b`)),
    "2,502 FEEL tokens (each of its 2,500 spaces in a row counted as one), over the bound of 2,000",
  );
  assert.equal(feelSizeWords(feelTokens("w".repeat(70_000))), "a name of 70,000 characters, over the bound of 65,536");
  assert.equal(feelSizeWords(feelTokens("[".repeat(600))), "brackets nested 600 deep, over the bound of 500");
  assert.equal(
    feelSizeWords(feelTokens(`{"${"a".repeat(30_000)}": 1}`)),
    "names that take 2,255,986 steps of FEEL to read, over the bound of 1,500,000",
  );
});

/** a small generator of numbers, the same on every run (mulberry32) */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** the pieces a generated text is made of: every operator and keyword, names, numbers, strings, comments, spaces */
const PIECES = [
  ...["+", "-", "*", "/", "**", "=", "!=", "<", "<=", ">", ">=", "..", ",", ":", ".", "?", "@", "`", "'", "^", "#"],
  ...["(", ")", "[", "]", "{", "}", "and", "or", "not", "in", "between", "instance of", "if", "then", "else"],
  ...["for", "return", "some", "every", "satisfies", "function", "null", "true", "false", "date and time"],
  ...["x", "Kunden Typ", "a1", "_b", "größe", "a·b", "àb", "̀", "→", "été", "w"],
  ...["0", "12", "1.5", "1.", ".5", "1e5", "007"],
  ...['"s"', '"a b"', '"\\""', '"\\\\"', '"', '"\n', '"\\\n', '"\uD800', '"\uDC00"', '"😀"', "\\"],
  ...["//", "// c", "\n", "/*", "*/", "/* c */", "\r"],
  ...[" ", "  ", "\t", "\u000b", "\u000c", "\u0085", " ", " ", " ", " ", " ", "﻿"],
  ...["\uD800", "\uDC00", "😀", "　", "\u0000", "~", "$", "%", "&", "|", ";", "!"],
];

test("feelTokens never counts fewer tokens than feelin's tree reads, nor half its leaves: 4,000 generated texts", () => {
  const next = random(576);
  for (let n = 0; n < 4_000; n++) {
    const parts: string[] = [];
    const length = 1 + Math.floor(next() * 60);
    for (let i = 0; i < length; i++) {
      parts.push(PIECES[Math.floor(next() * PIECES.length)]!);
      if (next() < 0.5) parts.push(" ");
    }
    const text = parts.join("");
    const tokens = feelTokens(text).tokens;
    for (const as of ["expression", "unary"] as const) {
      const { read, sound } = leaves(text, as);
      assert.ok(tokens >= sound, `${JSON.stringify(text)} as ${as}: ${tokens} tokens counted, feelin read ${sound}`);
      assert.ok(2 * tokens >= read, `${JSON.stringify(text)} as ${as}: ${tokens} tokens counted, ${read} leaves`);
    }
  }
});

test("feelTokens counts at least what feelin reads of long texts of one shape each", () => {
  const fill = (n: number, item: (i: number) => string, sep: string): string =>
    Array.from({ length: n }, (_, i) => item(i)).join(sep);
  const shapes: [string, "expression" | "unary"][] = [
    [fill(300, () => "w", " "), "unary"],
    [fill(300, (i) => String(i), ", "), "unary"],
    [fill(300, (i) => `"v${i}"`, ","), "unary"],
    [
      fill(100, (i) => `k${i}: ${i}`, ", ")
        .replace(/^/, "{")
        .concat("}"),
      "expression",
    ],
    [fill(200, (i) => String(i), " "), "unary"],
    [fill(200, () => "1.", ","), "unary"],
    [fill(100, (i) => `x > ${i}`, " or "), "expression"],
    [fill(100, () => "a b", ", "), "unary"],
    [`"${fill(200, () => "w", " ")}\n${fill(200, () => "w", " ")}"`, "expression"],
    [`/* ${fill(200, () => "w", " ")}`, "expression"],
    [fill(300, () => "a→", ""), "expression"],
  ];
  for (const [text, as] of shapes) {
    const tokens = feelTokens(text).tokens;
    const { read } = leaves(text, as);
    assert.ok(tokens >= read, `${JSON.stringify(text.slice(0, 40))}...: ${tokens} tokens counted, feelin read ${read}`);
  }
});

/** a file of one decision table */
function table(
  rules: { id: string; when: string[]; then: string[] }[],
  inputs: { expression: string; label?: string }[] = [{ expression: "x" }],
  outputs: { name: string }[] = [{ name: "r" }],
): DerivedDecision {
  return {
    name: null,
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
    decisions: [
      {
        id: "d",
        name: "d",
        variable: "d",
        typeRef: "string",
        kind: "decisionTable",
        hitPolicy: "FIRST",
        inputs: inputs.map((input, n) => ({
          id: `in${n}`,
          label: input.label ?? "",
          expression: input.expression,
          typeRef: "string",
          inputValues: [],
        })),
        outputs: outputs.map((output, n) => ({
          id: `out${n}`,
          name: output.name,
          label: "",
          typeRef: "string",
          outputValues: [],
        })),
        rules,
        requires: { inputData: [], decisions: [] },
      },
    ],
  };
}

test('feelPlan: the steps of each text the engine evaluates once, an "any" cell and an empty output none', () => {
  const plan = feelPlan(
    table([
      { id: "r1", when: ['"a"'], then: ['"ok"'] },
      { id: "r2", when: ["-"], then: [""] },
      { id: "r3", when: [" "], then: [wordsOf(1_000)] },
    ]),
  );
  assert.deepEqual(plan.over, []);
  assert.deepEqual(plan.longKeys, []);
  // the output of 1,000 tokens: 39 steps for its 1,999 units, none for the input's names, which it does not spell
  assert.equal(plan.steps, feelSteps(1) + 2 * feelSteps(1) + feelSteps(1_000) + 39);
  assert.equal(planRefusal(plan), undefined);
});

test("feelPlan names each text over the cap by its place, and planRefusal the first", () => {
  const view = table(
    [
      { id: "R1", when: ['"a"', "1"], then: ["1"] },
      { id: "R7", when: ['"a"', wordsOf(2_450)], then: ["1"] },
      { id: "R8", when: ['"a"', "1"], then: [wordsOf(2_001)] },
    ],
    [{ expression: "x" }, { expression: "age", label: "Age" }],
  );
  const plan = feelPlan(view);
  assert.deepEqual(
    plan.over.map((p) => [p.kind, p.rule, p.ruleAt, p.column, p.inputAt, p.outputAt]),
    [
      ["input cell", "R7", 1, "Age", 1, undefined],
      ["output cell", "R8", 2, "r", undefined, 0],
    ],
  );
  const refusal = planRefusal(plan);
  assert.equal(refusal?.reason, "feel-too-long");
  assert.equal(
    refusal?.message,
    "decision 'd' is not evaluated: rule 'R7', column 'Age' holds 2,450 FEEL tokens, over the bound of 2,000 " +
      "(and 1 more text like it)",
  );
  assert.equal(refusal?.place?.rule, "R7");
});

test("feelPlan: an input's expression or label longer than a key, and a long name a text reads", () => {
  const long = "q".repeat(MAX_KEY_UNITS + 1);
  const label = feelPlan(table([{ id: "r", when: ["-"], then: ["1"] }], [{ expression: "x", label: long }]));
  assert.deepEqual(
    label.longKeys.map((p) => [p.kind, p.units]),
    [["input label", MAX_KEY_UNITS + 1]],
  );
  assert.equal(
    planRefusal(label)?.message,
    `decision 'd' is not evaluated: the label of input column '${"q".repeat(40)}...' has 2,001 characters, over the ` +
      "bound of 2,000 for a name the engine binds",
  );
  const expression = feelPlan(table([{ id: "r", when: ["-"], then: ["1"] }], [{ expression: `"${long}"` }]));
  // its label is its expression, which the engine binds once
  assert.deepEqual(
    expression.longKeys.map((p) => p.kind),
    ["input expression"],
  );
  // a long InputData name: refused where a text reads it, not where none could
  const reads = (text: string): DerivedDecision => {
    const view = table([]);
    const [decision] = view.decisions;
    return {
      ...view,
      decisions: [{ ...decision!, kind: "literalExpression", expression: text, inputs: [], outputs: [] }],
      inputData: [{ id: "i", name: long, variable: long, typeRef: "number" }],
    };
  };
  assert.deepEqual(feelPlan(reads("x")).longKeys, []);
  const read = feelPlan(reads(`${long} + 1`)).longKeys;
  assert.deepEqual(
    read.map((p) => [p.kind, p.owner, p.units]),
    [["name", "InputData", MAX_KEY_UNITS + 1]],
  );
  assert.match(
    planRefusal(feelPlan(reads(`${long} + 1`)))!.message,
    /the name of the InputData 'q{40}\.\.\.' it reads has 2,001 /,
  );
  assert.equal(inputRefusal([{ name: "x", decision: "d", decisionAt: 0 }]), undefined);
  assert.match(
    inputRefusal([{ name: long, decision: "d", decisionAt: 0 }])!.message,
    /^decision 'd' is not evaluated: the name of the input 'q{40}\.\.\.' it reads has 2,001 characters/,
  );
});

test("feelPlan: a file whose texts together take more steps than one scenario may", () => {
  const rules = Array.from({ length: 19 }, (_, i) => ({ id: `r${i}`, when: [wordsOf(2_000)], then: ["1"] }));
  const plan = feelPlan(table(rules));
  assert.deepEqual(plan.over, []);
  // each cell of 2,000 tokens takes 79 steps besides for its 3,999 units
  assert.equal(plan.steps, feelSteps(1) + 19 * (feelSteps(2_000) + 79 + feelSteps(1)));
  const refusal = planRefusal(plan);
  assert.equal(refusal?.reason, "feel-too-costly");
  assert.equal(
    refusal?.message,
    "the decisions are not evaluated: one scenario takes 1,559,736 steps of FEEL, over the bound of 1,500,000",
  );
});

/** a file of decisions: literal ones (`literal`) and tables, each of an id that may repeat */
function decisions(...list: { id: string; literal?: string; then?: string[] }[]): DerivedDecision {
  const view = table([]);
  const [template] = view.decisions;
  return {
    ...view,
    decisions: list.map((d) =>
      d.literal !== undefined
        ? {
            ...template!,
            id: d.id,
            variable: d.id,
            kind: "literalExpression",
            expression: d.literal,
            inputs: [],
            rules: [],
          }
        : {
            ...template!,
            id: d.id,
            variable: d.id,
            rules: (d.then ?? []).map((cell, n) => ({ id: `r${n}`, when: ["-"], then: [cell] })),
          },
    ),
  };
}

test("feelPlan charges the names a text defines: feelin indexes every prefix of each, at its length squared", () => {
  // `{"a...": 1}` is 5 tokens: a key of 128,000 characters ran the analysis and the engine out of memory (#576 review)
  const key = feelPlan(table([{ id: "r", when: ["-"], then: [`{"${"a".repeat(128_000)}": 1}`] }]));
  assert.equal(planRefusal(key)?.reason, "feel-too-long");
  // 100 keys of 2,000 characters in one context: 915 ms and 717 MB for one evaluate
  const keys = `{${Array.from({ length: 100 }, (_, i) => `"${`k${i}`.padEnd(2_000, "a")}": 1`).join(", ")}}`;
  assert.ok(planRefusal(feelPlan(table([{ id: "r", when: ["-"], then: [keys] }]))) !== undefined);
  // a parameter, an iteration's variable and a key of several words are names it defines too
  const long = "a".repeat(64_000);
  for (const text of [`function(${long}) 1`, `for ${long} in [1] return 1`, `{${long} b: 1}`]) {
    assert.ok(planRefusal(feelPlan(table([{ id: "r", when: ["-"], then: [text] }]))), text.slice(0, 12));
  }
});

test("feelPlan charges a name a text defines and reads again: feelin joins its words again for each word", () => {
  // one cell took 5.4 seconds, 18 of them 100 seconds a scenario (#576 review)
  const name = wordsOf(990);
  const plan = feelPlan(table([{ id: "r", when: ["-"], then: [`{${name}: 1, r: ${name}}`] }]));
  assert.ok(plan.over.length + (plan.steps > FEEL_BUDGET ? 1 : 0) > 0, `${plan.steps} steps`);
});

test("feelPlan charges an output cell the names of the inputs it reads, which the engine binds for it", () => {
  // 400 labels of 1,999 characters, 100 rules of one output each, bound for every output: 69 seconds and 2 GB a
  // scenario (#576 review). The engine binds an output cell the names it could read alone (#576 review 2)
  const inputs = Array.from({ length: 400 }, (_, i) => ({ expression: `x${i}`, label: `L${i}`.padEnd(1_999, "a") }));
  const rules = (then: (i: number) => string, n = 100) =>
    Array.from({ length: n }, (_, i) => ({ id: `r${i}`, when: inputs.map(() => "-"), then: [then(i)] }));
  const unread = feelPlan(
    table(
      rules(() => "x0"),
      inputs,
    ),
  );
  assert.deepEqual([unread.over, unread.longKeys], [[], []]);
  assert.equal(planRefusal(unread), undefined, `${unread.steps} steps`);
  // the engine's own evaluator, which the browser's add-on runs, binds them all for each output cell
  const every = feelPlan(
    table(
      rules(() => "x0"),
      inputs,
    ),
    { outputNames: "every" },
  );
  assert.equal(planRefusal(every)?.reason, "feel-too-costly");
  // a cell that reads a label of 1,999 characters is charged its prefixes: 200 of them pass the bound
  const read = feelPlan(
    table(
      rules((i) => inputs[i]!.label, 200),
      inputs,
    ),
  );
  assert.ok(read.steps >= 200 * keySteps(1_999), `${read.steps} steps`);
  assert.equal(planRefusal(read)?.reason, "feel-too-costly");
});

test("feelPlan charges a long string by its characters: a string is one token, which feelin reads unit by unit", () => {
  // a string of 1,000,000 characters takes 14 ms to evaluate: 7 of them in 40 cases ran 9.8 seconds (#576 review)
  const plan = feelPlan(table([{ id: "r", when: ["-"], then: [`"${"a".repeat(1_000_000)}"`] }]));
  assert.ok(plan.steps >= 20_000, `${plan.steps} steps`);
});

test("feelPlan weighs decisions that share an id as the engine evaluates them: the last of the id, once for each", () => {
  const cells = [wordsOf(1_999), wordsOf(1_999)];
  const alone = feelPlan(decisions({ id: "d", then: cells }));
  const copies = feelPlan(
    decisions(...Array.from({ length: 100 }, () => ({ id: "d", literal: "1" })), { id: "d", then: cells }),
  );
  assert.ok(copies.steps >= 101 * alone.steps, `${copies.steps} steps, ${alone.steps} alone`);
});
