/**
 * The wiring check's mention search (analyze.ts, mentions.ts): a requirement
 * of a decision is unused where the decision's text never mentions the
 * required decision's variable on its own. The search as analyze.ts had it is
 * kept here word for word as the reference, and random files run through the
 * analysis must name exactly the requirements it predicts, in the same order.
 * The work is counted, not timed: the searches of a decision's whole text, of
 * which the reference made one per occurrence of a name, also inside a longer
 * name, and one per requirement.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { analyzeDecision } from "../analyze.ts";

// ── the reference: the search of analyze.ts at 47a6b702, word for word ──────

/** a letter, a digit or `_` of any script: a character a FEEL name runs on with */
const NAME_CHAR = /[\p{L}\p{N}_]/u;

/** the character before `at` and the one at `at`, by code point (a letter
 *  beyond the BMP is two UTF-16 units) */
const charBefore = (text: string, at: number): string =>
  at > 0 ? (Array.from(text.slice(Math.max(0, at - 2), at)).pop() ?? "") : "";
const charAt = (text: string, at: number): string => String.fromCodePoint(text.codePointAt(at) ?? 32);

function mentions(text: string, name: string): boolean {
  if (name === "") return false;
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const end = at + name.length;
    const before = charBefore(text, at);
    const after = end < text.length ? charAt(text, end) : "";
    if (!(before !== "" && NAME_CHAR.test(before)) && !(after !== "" && NAME_CHAR.test(after))) return true;
  }
  return false;
}

// ── files ────────────────────────────────────────────────────────────────────

/** a literal decision `id` of the variable `variable` that reads `expression` and requires the decisions `requires` */
const literal = (id: string, variable: string, expression: string, requires: string[] = []): DecisionView => ({
  id,
  name: id,
  variable,
  typeRef: "number",
  kind: "literalExpression",
  inputs: [],
  outputs: [],
  rules: [],
  expression,
  requires: { inputData: [], decisions: requires },
});

/** a table `id` whose input columns read `expressions`, of one rule, that requires the decisions `requires` */
const table = (id: string, variable: string, expressions: string[], requires: string[] = []): DecisionView => ({
  id,
  name: id,
  variable,
  typeRef: "string",
  kind: "decisionTable",
  hitPolicy: "FIRST",
  inputs: expressions.map((expression, n) => ({
    id: `${id}_in${n}`,
    label: "",
    expression,
    typeRef: "string",
    inputValues: [],
  })),
  outputs: [{ id: `${id}_out`, name: "out", label: "", typeRef: "string", outputValues: [] }],
  rules: [{ id: `${id}_rule`, when: expressions.map(() => "-"), then: ['"ok"'] }],
  requires: { inputData: [], decisions: requires },
});

const file = (decisions: DecisionView[]): DerivedDecision => ({
  name: null,
  decisions,
  inputData: [],
  stats: { decisions: decisions.length, inputData: 0, rules: decisions.length },
});

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** the requirement-unused messages for a required decision, as the reference names them, in the analysis's order */
function predicted(view: DerivedDecision): string[] {
  const byId = new Map(view.decisions.map((d) => [d.id, d]));
  const out: string[] = [];
  for (const decision of view.decisions) {
    const text = [...decision.inputs.map((i) => i.expression), decision.expression ?? ""].join(" ");
    for (const required of decision.requires.decisions) {
      const upstream = byId.get(required);
      if (upstream && !mentions(text, upstream.variable)) out.push(`${decision.id} -> ${upstream.id}`);
    }
  }
  return out;
}

/** the requirement-unused findings for a required decision, as `decision -> required` */
const named = (view: DerivedDecision): string[] =>
  analyzeDecision(view)
    .findings.filter((f) => f.code === "requirement-unused" && f.message.includes("never reads its result variable"))
    .map((f) => {
      const [, decision, required] = /^decision '(.*)' requires '(.*)' but never reads/s.exec(f.message) ?? [];
      return `${decision} -> ${required}`;
    });

/** the searches (indexOf, includes, lastIndexOf) made of a string at least `length` units long while `work` runs */
function searchesOf(length: number, work: () => void): number {
  const { indexOf, includes, lastIndexOf } = String.prototype;
  let searches = 0;
  const count = (text: string): void => {
    if (text.length >= length) searches++;
  };
  String.prototype.indexOf = function (this: string, ...args: Parameters<typeof indexOf>) {
    count(this);
    return indexOf.apply(this, args);
  };
  String.prototype.includes = function (this: string, ...args: Parameters<typeof includes>) {
    count(this);
    return includes.apply(this, args);
  };
  String.prototype.lastIndexOf = function (this: string, ...args: Parameters<typeof lastIndexOf>) {
    count(this);
    return lastIndexOf.apply(this, args);
  };
  try {
    work();
  } finally {
    Object.assign(String.prototype, { indexOf, includes, lastIndexOf });
  }
  return searches;
}

// ── same findings ────────────────────────────────────────────────────────────

test("a requirement is named unused exactly where a search of every occurrence of its variable finds none on its own", () => {
  // names and texts from letters of several scripts, digits, `_`, marks, space, NBSP, punctuation, pairs and lone
  // halves of surrogate pairs: names recur as themselves, inside longer ones and across two input expressions
  const alphabet = [
    "x",
    "x",
    "y",
    "é",
    "é",
    "Ü",
    "1",
    "٣",
    "²",
    "_",
    " ",
    " ",
    " ",
    ".",
    "?",
    "'",
    '"',
    "(",
    "-",
    "\n",
    "𝔸",
    "😀",
    "\uD835",
    "\uDD38",
    "a",
    "+",
  ];
  let seed = 7;
  const rand = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
  const word = (n: number): string =>
    range(n)
      .map(() => pick(alphabet))
      .join("");
  let unused = 0;
  let read = 0;
  for (let c = 0; c < 2_000; c++) {
    const n = 2 + Math.floor(rand() * 4);
    const variables = range(n).map(() => (rand() < 0.15 ? "" : word(1 + Math.floor(rand() * 3))));
    const pieces = [...variables, word(2)];
    const text = (): string =>
      range(Math.floor(rand() * 4))
        .map(() => pick(pieces))
        .join(pick([" ", "", ".", "x"]));
    const decisions = variables.map((variable, i) => {
      // repeated, dangling and self requirements
      const requires = range(Math.floor(rand() * 4)).map(() =>
        rand() < 0.1 ? "missing" : `d${Math.floor(rand() * n)}`,
      );
      return rand() < 0.5
        ? table(`d${i}`, variable, range(Math.floor(rand() * 4)).map(text), requires)
        : literal(`d${i}`, variable, text(), requires);
    });
    const view = file(decisions);
    const want = predicted(view);
    assert.deepEqual(named(view), want, JSON.stringify(view.decisions.map((d) => [d.variable, d.expression])));
    unused += want.length;
    read += view.decisions.reduce((sum, d) => sum + d.requires.decisions.length, 0) - want.length;
  }
  // both answers are asked many times over
  assert.ok(unused > 2_000 && read > 1_000, `${unused} unused, ${read} read or dangling`);
});

// ── the work ─────────────────────────────────────────────────────────────────

test("a name inside longer names is looked up, not searched for at each place it occurs", () => {
  // top reads one string literal of 20,000 x's and requires 60 decisions whose variables are x, xx, ..., x x 60: the
  // reference tested every place each name occurs, nearly 20,000 per name (500 names against 200,000 x's took 29 s)
  const length = 20_000;
  const view = file([
    table(
      "top",
      "top",
      [`"${"x".repeat(length)}"`],
      range(60).map((i) => `d_${i}`),
    ),
    ...range(60).map((i) => literal(`d_${i}`, "x".repeat(i + 1), "1")),
  ]);
  let findings: string[] = [];
  const searches = searchesOf(length, () => (findings = named(view)));
  assert.deepEqual(findings, predicted(view));
  assert.ok(searches <= 60, `${searches} searches of the text`);
});

test("a requirement whose variable the text never names costs no search of the whole text", () => {
  // top's literal is "d d d ..." of 200,000 characters, and it requires 2,000 decisions it never names: the reference
  // searched the whole text once per requirement (8,000 requirements of a text of 1 MB took 27 s)
  const length = 200_000;
  const view = file([
    literal(
      "top",
      "top",
      `"${"d ".repeat(length / 2)}"`,
      range(2_000).map((i) => `d_${i}`),
    ),
    ...range(2_000).map((i) => literal(`d_${i}`, `d_${i}`, "1")),
  ]);
  let findings: string[] = [];
  const searches = searchesOf(length, () => (findings = named(view)));
  assert.equal(findings.length, 2_000);
  assert.ok(searches <= 10, `${searches} searches of the text`);
});

test("a name that starts with another character is searched at the runs of its words once a few places fail", () => {
  // top's literal is "a.x.x...x" of 5,000 parts, and it requires 40 decisions whose variables are .x, .x.x, ...: each
  // occurs at every second place, always after a name character, and the reference tested every one of them
  const length = 10_000;
  const view = file([
    literal(
      "top",
      "top",
      `"a${".x".repeat(length / 2)}"`,
      range(40).map((i) => `d_${i}`),
    ),
    ...range(40).map((i) => literal(`d_${i}`, ".x".repeat(i + 1), "1")),
  ]);
  let findings: string[] = [];
  const searches = searchesOf(length, () => (findings = named(view)));
  assert.deepEqual(findings, predicted(view));
  assert.ok(searches <= 40 * 40, `${searches} searches of the text`);
});

test("a decision required many times over is asked about once", () => {
  // top's literal is a name of 20,000 x's, the variable of the one decision it requires 2,000 times over: the
  // reference searched the text twice per requirement
  const name = "x".repeat(20_000);
  const view = file([
    literal(
      "top",
      "top",
      `"${name}"`,
      range(2_000).map(() => "u"),
    ),
    literal("u", name, "1"),
  ]);
  let findings: string[] = [];
  const searches = searchesOf(name.length, () => (findings = named(view)));
  assert.deepEqual(findings, []);
  assert.ok(searches <= 10, `${searches} searches of the text`);
});

/** the calls of String's search methods made with `name` as what they look for while `work` runs */
function comparisonsWith(name: string, work: () => void): number {
  const methods = ["indexOf", "lastIndexOf", "includes", "startsWith", "endsWith"] as const;
  const originals = methods.map((method) => String.prototype[method]);
  let calls = 0;
  methods.forEach((method, n) => {
    const original = originals[n] as (this: string, ...args: unknown[]) => unknown;
    Object.defineProperty(String.prototype, method, {
      configurable: true,
      writable: true,
      value(this: string, ...args: unknown[]) {
        if (args[0] === name) calls++;
        return original.apply(this, args);
      },
    });
  });
  try {
    work();
  } finally {
    methods.forEach((method, n) => {
      Object.defineProperty(String.prototype, method, { configurable: true, writable: true, value: originals[n] });
    });
  }
  return calls;
}

test("a name of several words is searched for from the places its words take, not compared with the text at each", () => {
  // the name is 500 a's and a `b a`, each one space apart; top's literal holds it 33 times with a name character right
  // after it, then 20,000 a's one space apart: each of those a's is a place the name's first word takes on its own,
  // and comparing the name with the text there read 1,000 units before the `b` (a file of 2.7 MB took 67 seconds in
  // the validator's decision gate, main 0.37)
  const name = `${"a ".repeat(500)}b a`;
  const view = file([
    literal("top", "top", `"${`${"a ".repeat(500)}b ab `.repeat(33)}${"a ".repeat(20_000)}"`, ["d"]),
    literal("d", name, "1"),
  ]);
  let findings: string[] = [];
  const calls = comparisonsWith(name, () => (findings = named(view)));
  assert.deepEqual(findings, predicted(view));
  assert.deepEqual(findings, ["top -> d"]);
  // one search for each of the 33 places that fail, and one from the first place of the a's, which finds no more
  assert.ok(calls <= 35, `${calls} searches and comparisons of the name`);
});
