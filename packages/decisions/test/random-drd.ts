/**
 * Random DRDs for the differential tests of evaluateDrd (test/engine-drd.test.ts), from a seed:
 * names with spaces and symbols and their other spellings (`a-b` read as `a - b`), the names
 * feelin treats apart (`?`, `date`, `date and time x`), names that hold a piece twice (`a b a`),
 * `__proto__`, builtin and keyword names, InputData and
 * decisions read without a requirement, duplicate ids, cycles, missing requirements, every hit
 * policy and one the engine does not know, aggregations, literal expressions and tables, and
 * scenarios with missing, wrong-typed and unknown keys. Also the two ends of each comparison:
 * the engine's own DRD loop (upstream) and a text of a result that tells every value apart.
 */
import type { DecisionInputData, DecisionView, DerivedDecision } from "@designiq/notations/derive";
import { DecisionRequirementsDiagramEvaluator } from "@emaarco/dmn-js-simulation";

import { type EngineDrdModel, type EngineDrdResult, messageText, type RawValue } from "../engine.ts";

/** every name a random DRD draws from */
const NAMES = [
  ...["a", "b", "c", "x", "y", "x1", "amount", "Amount", "customer age", "customer", "customer age group"],
  ...["date of birth", "a-b", "a - b", "a.b", "a/b", "a+b", "a*b", "a'b", "a ** b", "a^b", "a b", "a b c", "a  b"],
  ...["date", "time", "duration", "dates", "date and", "date and time", "date and time x", "date and timex", "time x"],
  ...["x and y", "for", "if then", "in", "item", "partial", "?", "1", "42", "sum", "count", "max", "string length"],
  ...["not", "Größe", "a b", "a\tb", "", " ", "-", "constructor", "toString", "hasOwnProperty", "valueOf"],
  ...["null", "true", "kundentyp", "bestellwert", "rabatt", "level", "level 2", "score", "risk score", "risk"],
  // pieces a name holds twice, or that overlap in a short text (`ab ba` in `aba`)
  ...["a a", "a b a", "ab ba", "x x", "x1 x", "amount amount"],
];
/** the names feelin reads in ways a context cut to the names a text spells must keep */
const TRICKY = ["date", "date and", "date and time", "date and time x", "date and timex", "?", "x", "a b", "a-b"];
const TRICKY_MORE = ["a - b", "time", "dates", "and", "b"];

const VALUES = ["1", "2.5", "-3", '"abc"', '"stamm"', "true", "false", "null", "[1, 2, 3]", "{p: 1}"];
const MORE_VALUES = ['date("2020-01-01")', 'duration("P1D")', '@"2021-02-03"'];
const TESTS = ["-", "", "> 5", "< 0", '"abc"', '"stamm"', "[1..10]", 'not("x")', "true", "false", "null", "1, 2"];
const MORE_TESTS = ['< date("2021-01-01")', "? > 3", "x", ">= 100", "(0..1]"];
const POLICIES = ["UNIQUE", "FIRST", "ANY", "PRIORITY", "COLLECT", "RULE ORDER", "OUTPUT ORDER", "BOGUS"];
const TYPES = ["number", "string", "boolean", "date", "Any", "", "integer", "duration", "dateTime"];
const SCENARIO_VALUES: RawValue[] = [1, 0, -2, 7.5, 100, "abc", "stamm", "", "01067", true, false, null];
const MORE_SCENARIO_VALUES: RawValue[] = ["2020-01-01", "P1D", "true", "5"];

/** a random DRD: its view and scenarios for it */
export interface RandomDrd {
  view: DerivedDecision;
  scenarios: Array<Record<string, RawValue>>;
}

/**
 * The DRDs of `seed`, one per call. `tricky` draws the names from the few feelin reads in
 * special ways, and mostly from them, so a mistake there shows in fewer DRDs.
 */
export function randomDrds(seed: number, { tricky = false } = {}): () => RandomDrd {
  let state = seed;
  // a draw from the state's high bits: its low bits repeat every few draws
  const next = (): number => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff), state / 0x80000000);
  const int = (n: number): number => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)]!;
  const chance = (p: number): boolean => next() < p;
  const values = [...VALUES, ...MORE_VALUES];
  const tests = [...TESTS, ...MORE_TESTS];

  /** a name as an expression might write it: the spacing around symbols and between words may differ */
  const spelled = (name: string): string => {
    let text = name;
    if (chance(0.2)) text = text.replace(/ /g, "  ");
    if (chance(0.2)) text = text.replace(/([./\-'+*])/g, " $1 ");
    return text;
  };
  const expression = (names: string[], functions: string[]): string => {
    const n = (): string => (names.length > 0 && chance(0.85) ? spelled(pick(names)) : pick(values));
    const forms: Array<() => string> = [
      () => n(),
      () => `${n()} + 1`,
      () => `${n()} * ${n()}`,
      () => `${n()} - ${n()}`,
      () => `if ${n()} > 5 then "hi" else ${n()}`,
      () => `sum([${n()}, ${n()}])`,
      () => `count([${n()}])`,
      () => `string length(${n()})`,
      () => `${n()} in (1, 2)`,
      () => `${n()} in (true)`,
      () => `[${n()}, ${n()}][item > 1]`,
      () => `for i in 1..3 return i + ${n()}`,
      () => `{p: ${n()}, q: p + 1}`,
      () => `function(z) z + ${n()}`,
      () => `date and time("2020-01-01T00:00:00")`,
      () => `date("2020-01-01")`,
      () => `time("10:00:00")`,
      () => `${n()}.p`,
      () => `some v in [${n()}] satisfies v > 1`,
      () => `"text"`,
      () => `get value({x: 1}, "x")`,
      () => `${n()} = null`,
      () => `not(${n()})`,
      () => `${n()} and ${n()}`,
      () => `upper case(${n()})`,
      () => `${n()} instance of number`,
      () => `[${n()}, 1]`,
      () => `${n()} ** 2`,
      () => `${n()}(2)`,
      () => (functions.length > 0 ? `${pick(functions)}(3)` : n()),
      () => `date and time(${n()})`,
      () => `?`,
      () => `${n()} between 1 and 10`,
      () => `{a: ${n()}}.a`,
      () => `x y z`,
      () => `1 +`,
      () => `${n()} ${n()}`,
    ];
    return pick(forms)();
  };

  return () => {
    const pool = [...(tricky ? [...TRICKY, ...TRICKY_MORE] : NAMES), ...(chance(0.02) ? ["__proto__"] : [])];
    const inputData: DecisionInputData[] = Array.from({ length: int(5) }, (_, i) => {
      const name = pick(pool);
      return {
        id: chance(0.05) ? "Input_0" : `Input_${i}`,
        name: chance(0.1) ? null : name,
        variable: name,
        typeRef: pick(TYPES),
      };
    });
    const ids = Array.from({ length: 1 + int(10) }, (_, i) => (chance(0.05) ? "d0" : `d${i}`));
    const variables = ids.map(() => pick(pool));
    const known = [...inputData.map((i) => i.variable), ...variables, ...(tricky ? pool : pool.slice(0, 12))];
    const decisions = ids.map((id, i): DecisionView => {
      const requires = {
        decisions: ids.filter((_, j) => j !== i && chance(0.25)).concat(chance(0.05) ? ["missing"] : []),
        inputData: inputData.filter(() => chance(0.4)).map((d) => d.id),
      };
      // most decisions read any name, some only what they require
      const readable = chance(0.7)
        ? known
        : [
            ...requires.decisions.map((r) => variables[ids.indexOf(r)] ?? "zz"),
            ...inputData.filter((d) => requires.inputData.includes(d.id)).map((d) => d.variable),
          ];
      const kind = chance(0.45) ? "literalExpression" : chance(0.9) ? "decisionTable" : "none";
      const base = {
        id,
        name: chance(0.2) ? null : `Decision ${i}`,
        variable: variables[i]!,
        typeRef: pick(TYPES),
        requires,
      };
      if (kind === "literalExpression") {
        return { ...base, kind, inputs: [], outputs: [], rules: [], expression: expression(readable, variables) };
      }
      if (kind === "none") return { ...base, kind, inputs: [], outputs: [], rules: [] };
      const inputs = Array.from({ length: 1 + int(3) }, (_, c) => ({
        id: `${id}_in${c}`,
        label: chance(0.5) ? `Col ${c}` : "",
        expression:
          chance(0.7) && readable.length > 0
            ? spelled(pick(readable))
            : chance(0.1)
              ? ""
              : expression(readable, variables),
        typeRef: pick(TYPES),
        inputValues: chance(0.2) ? ['"abc"', '"stamm"'] : [],
      }));
      const outputs = Array.from({ length: 1 + int(2) }, (_, c) => ({
        id: `${id}_out${c}`,
        name: chance(0.8) ? `o${c}` : "",
        label: chance(0.3) ? `Out ${c}` : "",
        typeRef: pick(TYPES),
        outputValues: chance(0.3) ? ['"hi"', '"lo"', "1"] : [],
      }));
      const rules = Array.from({ length: int(5) }, (_, r) => ({
        id: `${id}_r${r}`,
        when: inputs.map(() => pick(tests)),
        // an output reads the first input, or any input's expression or label (the names the engine binds it,
        // evaluateTable of engine.ts), or none
        then: outputs.map(() =>
          chance(0.3)
            ? spelled(inputs[0]!.expression || "x")
            : chance(0.25)
              ? expression(
                  inputs.flatMap((input) => [input.expression, input.label]).filter((name) => name !== ""),
                  variables,
                )
              : pick(["1", "2", '"hi"', '"lo"', "null", "10 * 2", ""]),
        ),
      }));
      const hitPolicy = pick(POLICIES) as DecisionView["hitPolicy"];
      const aggregation =
        hitPolicy === "COLLECT" && chance(0.5) ? { aggregation: pick(["SUM", "MIN", "MAX", "COUNT"] as const) } : {};
      return { ...base, kind, inputs, outputs, rules, hitPolicy, ...aggregation };
    });
    const view: DerivedDecision = {
      name: null,
      decisions,
      inputData,
      stats: { decisions: decisions.length, inputData: inputData.length, rules: 0 },
    };
    // three scenarios: most names set, some to a value of another type, now and then a key nothing reads
    const names = [...new Set([...inputData.map((i) => i.variable), ...known])];
    const scenarios = Array.from({ length: 3 }, () => {
      const scenario: Record<string, RawValue> = {};
      for (const name of names) if (chance(0.8)) scenario[name] = pick([...SCENARIO_VALUES, ...MORE_SCENARIO_VALUES]);
      if (chance(0.1)) scenario["nobody"] = 1;
      return scenario;
    });
    return { view, scenarios };
  };
}

/** the engine's own evaluation of a DRD, its violation as text, as evaluateDrd did before it had a loop of its own */
export function upstreamDrd(model: EngineDrdModel, values: Record<string, RawValue>): EngineDrdResult {
  const { order, results } = new DecisionRequirementsDiagramEvaluator(model).evaluate(values);
  return {
    order,
    results: Object.fromEntries(
      Object.entries(results).map(([id, { table, ...evaluation }]) => {
        if (!table) return [id, evaluation];
        const { violation, ...result } = table;
        return [
          id,
          { ...evaluation, table: { ...result, ...(violation ? { violation: messageText(violation) } : {}) } },
        ];
      }),
    ),
  };
}

/**
 * A text of a value that tells apart everything a caller of evaluateDrd could see: types,
 * classes (a FEEL date is no plain object), the order of keys, -0, undefined.
 */
export function resultText(value: unknown, depth = 0): string {
  if (depth > 200) return "<deep>";
  if (value === undefined) return "u";
  if (value === null) return "n";
  if (typeof value === "number") return Object.is(value, -0) ? "#-0" : `#${String(value)}`;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (typeof value === "function") return `fn:${value.name}`;
  if (Array.isArray(value)) return `[${value.map((item) => resultText(item, depth + 1)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const own = Object.keys(record)
    .map((key) => `${JSON.stringify(key)}:${resultText(record[key], depth + 1)}`)
    .join(",");
  const prototype: unknown = Object.getPrototypeOf(record);
  if (prototype === Object.prototype || prototype === null) return `{${own}}`;
  const name = (prototype as { constructor?: { name?: string } }).constructor?.name ?? "?";
  return `${name}(${String(record)}){${own}}`;
}
