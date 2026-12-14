/**
 * freeVariablesOf (model.ts, free-variables.ts): the variables a FEEL text
 * reads, from feelin's parse tree. The analysis evaluated the text against an
 * empty context to find them, and a loop or a recursion in a literal
 * expression ran there without bound (`count(for a in 1..8000, b in 1..8000
 * return 0)` took a minute and the validator's heap); the tests count the
 * engine's evaluations instead of timing them. The names are the ones the
 * evaluation named wherever it read the whole text, and more where it read a
 * part only, never fewer: the evaluating reading is kept here as the
 * reference, and random texts run through both.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";
import { evaluate } from "feelin";

import type * as Analyze from "../analyze.ts";
import { decisionVariables, freeVariablesOf } from "../model.ts";
import type * as FeelinCounted from "./feelin-counted.ts";

/**
 * the reading the analysis had, kept as the reference: the names the engine warns it cannot find, evaluating, and
 * whether the engine threw instead (a syntax error, or a value it failed on while it ran: then it named none)
 */
function evaluation(expression: string): { names: string[]; threw: boolean } {
  const text = expression.trim();
  if (text === "") return { names: [], threw: false };
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) return { names: [text], threw: false };
  let warnings: Array<{ type?: string; message?: string }>;
  try {
    warnings = (evaluate(text, {}) as { warnings?: Array<{ type?: string; message?: string }> }).warnings ?? [];
  } catch {
    return { names: [], threw: true };
  }
  const names = new Set<string>();
  for (const w of warnings) {
    if (w.type !== "NO_VARIABLE_FOUND") continue;
    const name = /Variable '([^']+)' not found/.exec(w.message ?? "")?.[1];
    if (name) names.add(name);
  }
  return { names: [...names], threw: false };
}

const evaluated = (expression: string): string[] => evaluation(expression).names;

/** a file of one literal expression and one table whose input expressions are `columns` */
function fileOf(literal: string, columns: string[]): DerivedDecision {
  const decisions: DecisionView[] = [
    {
      id: "lit",
      name: null,
      variable: "lit",
      typeRef: "Any",
      kind: "literalExpression",
      expression: literal,
      inputs: [],
      outputs: [],
      rules: [],
      requires: { inputData: [], decisions: [] },
    },
    {
      id: "tab",
      name: null,
      variable: "tab",
      typeRef: "string",
      kind: "decisionTable",
      hitPolicy: "FIRST",
      inputs: columns.map((expression, n) => ({
        id: `Input_${n}`,
        label: "",
        expression,
        typeRef: "string",
        inputValues: [],
      })),
      outputs: [{ id: "Output_0", name: "o", label: "", typeRef: "string", outputValues: [] }],
      rules: [{ id: "Rule_0", when: columns.map(() => "-"), then: ['"ok"'] }],
      requires: { inputData: [], decisions: [] },
    },
  ];
  return { name: null, decisions, inputData: [], stats: { decisions: 2, inputData: 0, rules: 1 } };
}

test("the analysis evaluates no FEEL to find the variables a text reads: a loop and a recursion are read, not run", async () => {
  // an instance of analyze.ts and every module of this package it loads reads feelin with each evaluate counted
  const FEELIN = new URL("./feelin-counted.ts", import.meta.url).href;
  const PACKAGE = new URL("../", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      const counted = context.parentURL?.endsWith("?free-variables-counted") === true;
      if (counted && specifier === "feelin") return { url: FEELIN, shortCircuit: true };
      const resolved = next(specifier, context);
      if (counted && resolved.url.startsWith(PACKAGE) && !resolved.url.includes("/node_modules/")) {
        return { ...resolved, url: `${resolved.url}?free-variables-counted` };
      }
      return resolved;
    },
  });
  const counted = (await import(
    new URL("../analyze.ts?free-variables-counted", import.meta.url).href
  )) as typeof Analyze;
  const { evaluated: asked } = (await import(FEELIN)) as typeof FeelinCounted;

  // 90,000 iterations and 2,000 calls: what main ran, smaller; the issue's 64 million ran out of the validator's heap
  const loop = "count(for a in 1..300, b in 1..300 return 0) + Zuschlag";
  const recursion = "{f: function(n) if n = 0 then Basis else f(n - 1), r: f(2000)}.r";
  const analysis = counted.analyzeDecision(fileOf(loop, [recursion, "Kunden  Typ", "upper case(kunde.name)"]));
  assert.deepEqual(asked, [], "no text was evaluated");
  assert.deepEqual(
    analysis.variables.map((v) => v.name),
    ["Zuschlag", "Basis", "Kunden Typ", "kunde"],
  );
});

test("a text that reads every name it holds gives the names the evaluation gave, in its order", () => {
  for (const [text, names] of [
    // words with one space between them, as the engine joins them; a path reads its first name
    ['Kunden  Typ = "neu"', ["Kunden Typ"]],
    ["a.b.c + d.e", ["a", "d"]],
    ["upper case(kunde.name)", ["kunde"]],
    ["date and time(x) > today()", ["x"]],
    ["string length(Name) > 3 and x or z", ["Name", "x", "z"]],
    ["a /* Rabatt */ + b // Rabatt", ["a", "b"]],
    ['x in [1..Max] and @"2020-01-01" + Dauer > Stichtag', ["x", "Max", "Dauer", "Stichtag"]],
    // what a binder binds is no variable: loops, quantifiers, `partial`, a context's keys, a function's parameters
    ["for i in 1..n return partial[-1] + i", ["n"]],
    ["every p in [1, 2] satisfies p > Grenze", ["Grenze"]],
    ["{Rabatt: 0.1, Preis: Betrag * (1 - Rabatt)}.Preis", ["Betrag"]],
    ['{"Brutto Betrag": Netto * 1.19, r: Brutto  Betrag}.r', ["Netto"]],
    ["{f: function(n) if n = 0 then Basis else f(n - 1), r: f(3)}.r", ["Basis"]],
    ["{f: function(a: number) a + b, r: f(1)}.r", ["b"]],
    // a filter of a name nothing binds is not read; a test binds `item`; a type the engine checks reads nothing
    ["Bestellungen[item.Betrag > Grenze]", ["Bestellungen"]],
    ["[1, 2][item > Grenze]", ["Grenze"]],
    ["x instance of list<string>", ["x"]],
    // a syntax error reads nothing, an apostrophe in a name too
    ["Kunde's Typ + x", []],
    ["1 +", []],
    ["", []],
    ['function(a) external {java: {class: "x"}}', []],
    // a parameter a call leaves out is null whatever a scenario holds, and was named
    ["(function(a, b) b + c)(1)", ["b", "c"]],
    ["{f: function(a, b) b, r: f(1)}.r", ["b"]],
    ["{f: function(a, b) a, r: f(b: 1)}.r", ["a"]],
    ["{f: function(a, b) if a > 0 then f(a - 1) else b, r: f(3, 1)}.r", ["b"]],
  ] as const) {
    assert.deepEqual(freeVariablesOf(text), names, text);
    assert.deepEqual(evaluated(text), names, `${text}: the evaluation's names`);
  }
});

test("where the evaluation reads a part of the text only, the walk names more, and every name the evaluation named", () => {
  for (const [text, before, now] of [
    // the branch an `if` does not take, a loop over a list that is null, a value compared with a null bound
    ['if Kunde = "neu" then Rabatt else 0', ["Kunde"], ["Kunde", "Rabatt"]],
    ["for x in Positionen return x.Preis * Menge", ["Positionen"], ["Positionen", "Menge"]],
    ["Alter between Min and Max", ["Min", "Max"], ["Min", "Max", "Alter"]],
    // the arguments of a call of a name that is no function, a function no one calls
    ["Tarif(Alter)", ["Tarif"], ["Tarif", "Alter"]],
    ["{f: function(x) x * Faktor}", [], ["Faktor"]],
    // a function's body is read where it is written, so a name it reads comes before an argument's
    ["{f: function(x) x * Faktor, r: f(Menge)}.r", ["Menge", "Faktor"], ["Faktor", "Menge"]],
    // in a filter's test a name may be a key of the element tested, and a filter of it is read
    ["[{a: [1]}][a[item > Grenze] = [1]]", ["Grenze"], ["a", "Grenze"]],
    // a function an entry holds may be called before a key after it is written, where its key is read before that
    ["{f: function() g, h: f, g: 1, r: h()}.r", [], ["g"]],
    // a type `instance of` names is looked up in the value of its first name, which the walk does not know
    ["{a: {b: 1}, r: 1 instance of a.b}.r", [], ["b"]],
    // and a type of a value that is null is not looked up at all
    ["x instance of list<Typ>", ["x"], ["x", "Typ"]],
  ] as const) {
    assert.deepEqual(evaluated(text), before, `${text}: the evaluation's names`);
    assert.deepEqual(freeVariablesOf(text), now, text);
  }
  // the one the walk does not follow: a function called through another name, with a parameter left out
  assert.deepEqual(evaluated("{f: function(a, b) b, g: f, r: g(1)}.r"), ["b"]);
  assert.deepEqual(freeVariablesOf("{f: function(a, b) b, g: f, r: g(1)}.r"), []);
});

test("a function a context's entry holds reads the context's keys as they are when it is called", () => {
  for (const [text, names] of [
    // a key written after the function and before its first call: the engine finds it there
    [
      "{netto von: function(brutto) brutto / (1 + steuersatz), steuersatz: 0.19, ergebnis: netto von(Betrag)}.ergebnis",
      ["Betrag"],
    ],
    ["{f: function() g, g: 5, r: f()}.r", []],
    ["{f: function() function() g, g: 1, r: f()()}.r", []],
    ["{f: [function() g], g: 1, r: f[1]()}.r", []],
    ["{f: if true then function() g else null, g: 1, r: f()}.r", []],
    ["{f: function() g, g: 1}", []],
    ["{f: function() g, g: 1, h: f, r: h()}.r", []],
    ["{f: function() {h: function() g, r: h()}.r, g: 1, out: f()}.out", []],
    // functions that call each other, by keys written before or after them
    [
      "{isEven: function(n) if n = 0 then true else isOdd(n - 1), isOdd: function(n) if n = 0 then false else isEven(n - 1), r: isEven(4)}.r",
      [],
    ],
    ["{h: function() f(), f: function() g, g: 1, r: h()}.r", []],
    // a key written after the first call is read where the context does not hold it yet
    ["{f: function() g, r: f(), g: 1}.r", ["g"]],
    ["{f: function() g, g: f(), r: g}.r", ["g"]],
    ["{f: function() g, h: function() f(), r: h(), g: 1}.r", ["g"]],
    ["{h: function() f(), f: function() g, r: h(), g: 1}.r", ["g"]],
    // a filter of a key written later is read, and so is the parameter a call of a later key's function leaves out
    ["{f: function() l[item > x], l: [1, 2], r: f()}.r", ["x"]],
    ["{f: function() g(1), g: function(a, b) b, r: f()}.r", ["b"]],
    // a nested context holds the keys of the one around it as they were when it was read
    ["{c: {f: function() g}, g: 1, r: c.f()}.r", ["g"]],
  ] as const) {
    assert.deepEqual(evaluated(text), names, `${text}: the evaluation's names`);
    assert.deepEqual(freeVariablesOf(text), names, text);
  }
});

test("a filter binds `item` wherever the engine types its test a test: an if of tests and arithmetic of tests too", () => {
  for (const [text, names] of [
    ['[1, 2, 3][if Modus = "hoch" then item > 2 else item < 2]', ["Modus"]],
    ['{l: Positionen, r: l[if item.Typ = "A" then item.Preis > 100 else item.Preis > 50]}.r', ["Positionen"]],
    ["[1, 2, 3][(item > 1) + (item > 2)]", []],
    ["[1][-(item > 1)]", []],
    // an if of a test and a number is no test: the engine reads `item` as a variable there
    ["[1, 2][if true then item > 1 else 1]", ["item"]],
    ["[1, 2][item + 1]", ["item"]],
  ] as const) {
    assert.deepEqual(evaluated(text), names, `${text}: the evaluation's names`);
    assert.deepEqual(freeVariablesOf(text), names, text);
  }
});

test("`__proto__` is bound by nothing, as the engine binds nothing by it", () => {
  for (const [text, names] of [
    ["{__proto__: 1, r: __proto__ + c}.r", ["__proto__", "c"]],
    ['{"__proto__": 1, r: __proto__}.r', ["__proto__"]],
    ["for __proto__ in [1] return __proto__ + c", ["__proto__", "c"]],
    ["(function(__proto__) __proto__)(1)", ["__proto__"]],
    // a key the engine reads as `__proto__` only once it compares it: a key of its own
    ['{"__proto__ ": 1, r: __proto__}.r', []],
  ] as const) {
    assert.deepEqual(evaluated(text), names, `${text}: the evaluation's names`);
    assert.deepEqual(freeVariablesOf(text), names, text);
  }
});

/** the calls of String.prototype.replace while `work` runs: the walk normalizes each name it compares with it */
function replacesOf(work: () => void): number {
  const { replace } = String.prototype;
  let calls = 0;
  String.prototype.replace = function (this: string, ...args: Parameters<typeof replace>) {
    calls++;
    return replace.apply(this, args);
  } as typeof replace;
  try {
    work();
  } finally {
    String.prototype.replace = replace;
  }
  return calls;
}

test("calls of a function that leave parameters out cost the call and the parameters once, not each per call", () => {
  // p parameters left out by each of c calls, and c reads of a parameter left out by each of c calls: each call read
  // every parameter again, and every read of a parameter once per call (a function of 1,000 parameters called 5,000
  // times took 7 seconds, its evaluation 1.4). Such a text is over the cap of FEEL now (feel-size.ts) and not parsed:
  // the walk is held to linear time on texts under it, of at most 1,700 tokens
  const work = (parameters: number, calls: number): number => {
    const call = Array.from({ length: calls }, () => "f(1)").join(", ");
    const names = Array.from({ length: parameters }, (_, i) => `p${i}`).join(", ");
    const wide = `{f: function(${names}) 0, r: [${call}]}.r`;
    const reads = `{f: function(a, b) [${Array.from({ length: calls }, () => "b").join(", ")}], r: [${call}]}.r`;
    let found: string[][] = [];
    const replaces = replacesOf(() => (found = [freeVariablesOf(wide), freeVariablesOf(reads)]));
    assert.deepEqual(found, [[], ["b"]]);
    return replaces;
  };
  const once = work(40, 120);
  const twice = work(80, 240);
  // linear: twice the parameters, calls and reads, twice the names normalized (the square was four times)
  assert.ok(twice <= 2.5 * once, `${once} names normalized, then ${twice}`);
  assert.ok(twice <= 10 * (80 + 3 * 240), `${twice} names normalized`);
});

test("random texts: every name the evaluation names is named, and a text of no binder, branch or function the same", () => {
  let seed = 7;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const pick = <T>(items: readonly T[]): T => items[next(items.length)]!;
  const NAMES = ["a", "b", "x", "item", "partial", "Kunden Typ", "Kunden  Typ", "kunden typ", "Über trag", "f"];
  const BUILTINS = ["count", "sum", "upper case", "string length", "not", "date"];
  const LITERALS = ["1", "2.5", '"s"', "true", "null", "[1, 2]", "[{a: 1}, {b: 2}]", '@"2020-01-01"'];
  const BINDERS = ["a", "x", "item", "f", "Kunden Typ"];
  // a text without binders, branches or functions of its own: the evaluation reads all of it
  const flat = (depth: number): string => {
    if (depth === 0) return next(3) === 0 ? pick(LITERALS) : pick(NAMES);
    const e = (): string => flat(depth - 1);
    switch (next(8)) {
      case 0:
        return `${e()} ${pick(["+", "-", "*", "=", "!=", "<", "and", "or"])} ${e()}`;
      case 1:
        return `${pick(BUILTINS)}(${e()})`;
      case 2:
        return `${e()}.${pick(["a", "year", "x y"])}`;
      case 3:
        return `[${e()}, ${e()}]`;
      case 4:
        return `(${e()})`;
      case 5:
        return `${e()} in ${pick(["[1, 2]", "(1..3)", e()])}`;
      case 6:
        return `${e()} instance of ${pick(["number", "string", "list<number>"])}`;
      default:
        return `-${e()} /* ${pick(NAMES)} */`;
    }
  };
  const full = (depth: number): string => {
    if (depth === 0) return flat(0);
    const e = (): string => full(depth - 1);
    switch (next(10)) {
      case 0:
        return `if ${e()} then ${e()} else ${e()}`;
      case 1:
        return `for ${pick(BINDERS)} in ${pick(["[1, 2]", e()])} return ${e()}`;
      case 2:
        return `${pick(["some", "every"])} ${pick(BINDERS)} in ${pick(["[1, 2]", e()])} satisfies ${e()}`;
      case 3:
        return `${pick(["[1, 2, 3]", "[{a: 1}, {b: 2}]", e()])}[${pick(["item", "a", "x"])} > ${e()}]`;
      case 4:
        return `{${pick(BINDERS)}: ${e()}, r: ${pick(NAMES)}}.r`;
      case 5:
        return `{${pick(BINDERS)}: function(${pick(BINDERS)}, ${pick(BINDERS)}) ${e()}, r: ${pick(BINDERS)}(${e()})}.r`;
      case 6:
        return `(function(${pick(BINDERS)}, ${pick(BINDERS)}) ${e()})(${e()})`;
      case 7:
        return `${e()} between ${e()} and ${e()}`;
      case 8:
        return `{f: function(a, b) ${e()}, r: f(${pick(["a", "b"])}: ${e()})}.r`;
      default:
        return flat(depth);
    }
  };
  let same = 0;
  let more = 0;
  // the engine fails on a few while it runs (`x < "s" instance of number` compares with false): it named none there
  let threw = 0;
  for (let n = 0; n < 3_000; n++) {
    const text = flat(1 + next(3));
    const { names, threw: failed } = evaluation(text);
    if (failed) threw++;
    else assert.deepEqual(freeVariablesOf(text), names, text);
  }
  assert.ok(threw < 300, `${threw} flat texts the engine failed on`);
  for (let n = 0; n < 3_000; n++) {
    const text = full(1 + next(3));
    const before = evaluated(text);
    const now = freeVariablesOf(text);
    assert.deepEqual(
      before.filter((name) => !now.includes(name)),
      [],
      `${text}: ${JSON.stringify(before)}, now ${JSON.stringify(now)}`,
    );
    if (JSON.stringify(before) === JSON.stringify(now)) same++;
    else more++;
  }
  assert.ok(same > 1_000 && more > 500, `${same} the same, ${more} with more names`);
});

test("random contexts of functions that read keys written before and after them: every name the evaluation names", () => {
  let seed = 23;
  const next = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const pick = <T>(items: readonly T[]): T => items[next(items.length)]!;
  const KEYS = ["a", "b", "g", "f", "h", "Kunden Typ"];
  const FREE = ["x", "y", "Rabatt"];
  // what an entry or a function's body computes: names, calls of keys, branches, filters of keys
  const expression = (depth: number, parameter?: string): string => {
    const name = (): string => pick([...KEYS, ...FREE, ...(parameter ? [parameter, parameter] : [])]);
    if (depth === 0) return next(4) === 0 ? pick(["1", "null", "[1, 2]"]) : name();
    const e = (): string => expression(depth - 1, parameter);
    switch (next(7)) {
      case 0:
        return `${pick(KEYS)}(${pick(["", "1", "1, 2", e()])})`;
      case 1:
        // a call through a filter gives every parameter: the walk does not follow it (the one name it does not give)
        return `${pick(KEYS)}[1](1, 2)`;
      case 2:
        return `if ${e()} then ${e()} else ${e()}`;
      case 3:
        return `${pick(KEYS)}[item > ${e()}]`;
      case 4:
        return `count(${e()}) + ${e()}`;
      default:
        return `${e()} ${pick(["+", "*", "and"])} ${e()}`;
    }
  };
  const value = (): string => {
    switch (next(5)) {
      case 0:
      case 1:
        return `function(p, ${pick(["a", "z"])}) ${expression(1 + next(2), "p")}`;
      case 2:
        return `[function(p, z) ${expression(1 + next(2), "p")}]`;
      case 3:
        return `if ${pick(["true", "x"])} then function(p, z) ${expression(1, "p")} else null`;
      default:
        return expression(1 + next(2));
    }
  };
  let same = 0;
  let more = 0;
  for (let n = 0; n < 1_000; n++) {
    const entries = Array.from({ length: 2 + next(4) }, () => `${pick(KEYS)}: ${value()}`);
    entries.splice(next(entries.length + 1), 0, `r: ${expression(1)}`);
    const text = `{${entries.join(", ")}}.r`;
    const before = evaluated(text);
    const now = freeVariablesOf(text);
    assert.deepEqual(
      before.filter((name) => !now.includes(name)),
      [],
      `${text}: ${JSON.stringify(before)}, now ${JSON.stringify(now)}`,
    );
    if ([...before].sort().join() === [...now].sort().join()) same++;
    else more++;
  }
  assert.ok(same > 100 && more > 100, `${same} the same, ${more} with more names`);
});

test("a key written after a read more often than the walk follows: every name the evaluation names, and more", () => {
  const writes = (n: number, key = "g"): string => Array.from({ length: n }, (_, i) => `${key}: ${i}`).join(", ");
  const nested = (n: number): string => {
    let text = "{f: function() k, r: f()}.r";
    for (let i = 0; i < n; i++) text = `{a: ${text}, k: 1}.a`;
    return text;
  };
  for (const [text, before, now] of [
    // up to eight writes of one key after the read are followed, as the evaluation finds them
    [`{f: function() g, ${writes(8)}, r: f()}.r`, [], []],
    // past that the read counts as made where nothing writes the key
    [`{f: function() g, ${writes(9)}, r: f()}.r`, [], ["g"]],
    // and every parameter of a function an entry holds as left out, so a call through another name loses none
    [`{f: function(a, b) g + b, h: f, ${writes(9)}, r: h(1, 2)}.r`, [], ["g", "b"]],
    [`{f: function(a, b) g + b, h: f, ${writes(9)}, r: h(1)}.r`, ["b"], ["g", "b"]],
    // eight contexts around a read that write its key after it are followed, nine are not: here both read `k`
    [nested(8), ["k"], ["k"]],
    [nested(9), ["k"], ["k"]],
  ] as const) {
    assert.deepEqual(evaluated(text), before, `${text}: the evaluation's names`);
    assert.deepEqual(freeVariablesOf(text), now, text);
  }
});

test("the built-in functions a name reads are the engine's own", () => {
  // the keys of feelin's `builtins`, read from its build: a function the engine adds is a name the walk must know
  const source = readFileSync(fileURLToPath(import.meta.resolve("feelin")), "utf8");
  const start = source.indexOf("\nconst builtins = {");
  const body = source.slice(start, source.indexOf("\n};", start));
  const keys = [...body.matchAll(/^ {4}'([^']+)':/gm)].map((m) => m[1]);
  return import("../free-variables.ts").then(({ BUILTIN_NAMES }) => {
    assert.equal(keys.length, 86);
    assert.deepEqual([...BUILTIN_NAMES].sort(), [...keys].sort());
  });
});

test("decisionVariables takes the names each text reads from its parse, in the order the decisions read them", () => {
  // `Alter` is an input now: the evaluation compared no value with bounds that are null, and never read it
  const variables = decisionVariables(fileOf("Zuschlag * Menge", ["Kunden  Typ", "Alter between Min and Max"]));
  assert.deepEqual(
    variables.map((v) => [v.name, v.usedBy]),
    [
      ["Zuschlag", ["lit"]],
      ["Menge", ["lit"]],
      ["Kunden Typ", ["tab"]],
      ["Min", ["tab"]],
      ["Max", ["tab"]],
      ["Alter", ["tab"]],
    ],
  );
});
