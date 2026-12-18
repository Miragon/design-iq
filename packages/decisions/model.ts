/**
 * DerivedDecision (@designiq/notations/derive) → the evaluation models of
 * @emaarco/dmn-js-simulation. The platform parses DMN exactly ONCE (the
 * notation registry's extractor); this module only re-shapes that view, so the
 * server and the dmn-js widget simulate against the same numbers.
 *
 * The one thing it adds is FREE VARIABLES. Most real decision tables are
 * written without modelling InputData nodes: the columns simply read
 * `kundentyp`, and nothing in the DRD declares it. Evaluation still needs a
 * value for it, so every variable a table reads but no InputData / upstream
 * decision binds becomes a SYNTHETIC input — which is also exactly the list a
 * test case has to fill in.
 *
 * Node-safe: only the framework-free half of the simulation package is used
 * here (its dmn-js/inferno integration is never touched at runtime).
 */
import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { ContextNames } from "./context-names.ts";
import type { EngineDecisionModel, EngineDrdDecision, EngineDrdModel, RawValue } from "./engine.ts";
import type { FeelBudget } from "./feel-size.ts";
import { type FeelReading, freeVariablesOf } from "./free-variables.ts";

export type { RawValue };

/** id prefix of the InputData we synthesize for an unmodelled variable */
export const FREE_INPUT_PREFIX = "free:";

/**
 * The typeRef of a variable whose type the model does not say: an InputData
 * without a typeRef or with dmn-js's default "Any", a free variable read only
 * in an expression (`amount * quantity`, a literal expression), unless a
 * typed column reads it directly. A simulation gives such a variable the
 * type of the value it is handed (typeRefOfValue).
 */
export const ANY_TYPE = "Any";

/** whether a typeRef declares no type (ANY_TYPE, or nothing) */
export const isUntyped = (typeRef: string): boolean => typeRef.trim() === "" || typeRef.trim().toLowerCase() === "any";

/**
 * The type a value of an untyped variable is evaluated as: a number or a
 * boolean stays one, and anything else is a string, a string that spells a
 * number included. A scenario states a value as JSON does and a test case as
 * YAML does, so `"01067"` is a postal code there and 100 a number: a postal,
 * customer or article number keeps its leading zeros, its comparison with a
 * string and its string functions. Before, every untyped value was read as a
 * string, and FEEL arithmetic on a string is null: `orderValue * 0.1` gave
 * no result for 100 (review M10). Form text is no JSON: a form states its
 * value with valueOfText.
 */
export function typeRefOfValue(value: unknown): string {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "string";
}

/** a number as JSON and FEEL write one: no sign but a minus, no leading zero, no exponent */
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * The value a form field states for a variable the model does not type
 * (isUntyped). A field holds text, where a scenario's JSON and a test case's
 * YAML say what a value is, so the SPA's Checks panel and the MCP-App widget
 * read it here: a number as JSON writes one (`100`, `-4.5`, `0.25`) is that
 * number, `true` and `false` are booleans, a text in double quotes is the
 * string between them (`"80331"`), and any other text is the string as
 * typed, so `01067`, `1e3` and an integer beyond what a number holds exactly
 * keep their digits.
 */
export function valueOfText(text: string): RawValue {
  const value = text.trim();
  if (PLAIN_NUMBER.test(value)) {
    const number = Number(value);
    if (value.includes(".") || Number.isSafeInteger(number)) return number;
  }
  if (value === "true" || value === "false") return value === "true";
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return text;
}

/** one value a simulation/test case must supply */
export interface DecisionVariable {
  /** the key a scenario supplies the value under */
  name: string;
  /** InputData id, or "free:<name>" for a synthesized one */
  id: string;
  /** the declared type, or a column's that reads it directly; ANY_TYPE where
   *  the model declares none (isUntyped) */
  typeRef: string;
  /** "inputData" = modelled in the DRD, "free" = only read by a table column */
  source: "inputData" | "free";
  /** ids of the decisions that read it */
  usedBy: string[];
}

/** a FEEL identifier we can treat as a plain variable read */
const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The variable a column reads DIRECTLY — `kundentyp` → "kundentyp", but
 * `upper case(kundentyp)` → undefined.
 *
 * The distinction matters wherever a dmn-js decision-table simulator meets a
 * scenario: the simulator holds the value of the EXPRESSION (what the column
 * computed), a scenario holds the value of the VARIABLE (what the model reads).
 * For a plain read they are the same thing; for anything compound they are not,
 * so capture/replay skip such a column instead of inventing a key that binds
 * nothing.
 */
export function variableOf(expression: string): string | undefined {
  const text = expression.trim();
  return SIMPLE_NAME.test(text) ? text : undefined;
}

/**
 * The variables a FEEL expression reads, from feelin's parse tree
 * (free-variables.ts): every name nothing in the text binds and no built-in
 * function of the engine takes, in the order the text reads them. The text is
 * parsed, never evaluated: the engine's evaluation against an empty context,
 * which named them before, ran a loop or a recursion of a literal expression
 * without bound. A plain name is itself; a text with a syntax error reads
 * nothing (analyze.ts reports the syntax itself). A text over the cap of FEEL
 * (feel-size.ts) is not parsed: it reads the stated names it could spell.
 *
 * Where the evaluation read a part of the text only (`if a then b else c`
 * with `a` unset read `a` and `c`), the walk names every name the text reads
 * (`a`, `b` and `c`): a variable such a branch reads is an input too.
 */
export { freeVariablesOf };

/**
 * How decisionVariables reads its texts where it shares the reads of its caller (the analysis): the steps of FEEL its
 * parses spend, and the caller's read of the expression at a place (an input, a literal decision), which its syntax
 * check reads too (FeelReading.read of free-variables.ts)
 */
export interface VariablesReading {
  readonly budget?: FeelBudget;
  readonly read?: (text: string, place: object) => ReturnType<NonNullable<FeelReading["read"]>>;
}

/**
 * Every value a caller must supply to evaluate this DMN: the modelled
 * InputData first (declaration order), then the free variables in the order
 * the tables read them. `shared` is how the analysis reads its texts
 * (FeelReading of free-variables.ts): the steps of FEEL its parses spend, and
 * its reads of an expression, which its syntax check shares. A text it does
 * not parse (over the cap of FEEL, or past the budget) reads every InputData
 * it could spell, so none is reported unread for it; a free variable only such
 * a text reads is not found (the engine refuses to evaluate a file with a text
 * over the cap).
 */
export function decisionVariables(view: DerivedDecision, shared: VariablesReading = {}): DecisionVariable[] {
  const bound = new Map<string, DecisionVariable>();
  for (const input of view.inputData) {
    bound.set(input.variable, {
      name: input.variable,
      id: input.id,
      typeRef: input.typeRef,
      source: "inputData",
      usedBy: [],
    });
  }
  // a decision's own result is bound by evaluation, never supplied
  const produced = new Set(view.decisions.map((d) => d.variable));
  const typed = typedColumns(view);

  const out = [...bound.values()];
  const free = new Map<string, DecisionVariable>();
  // the decisions that read each variable, in the order they read it: a set while they are collected, `usedBy` at
  // the end (an includes per decision cost the square of their number: 60,000 decisions that read one variable took
  // 4 seconds)
  const readers = new Map<DecisionVariable, Set<string>>();
  const readBy = (variable: DecisionVariable, decision: string): void => {
    const ids = readers.get(variable);
    if (ids) ids.add(decision);
    else readers.set(variable, new Set([decision]));
  };
  // the InputData names a text not parsed reads, indexed where the first such text needs them
  let stated: ContextNames | undefined;
  const base: FeelReading = {
    ...(shared.budget !== undefined ? { budget: shared.budget } : {}),
    stated: () => (stated ??= new ContextNames(bound.keys())),
  };
  /** how the text at `place` is read: the caller's read there, where it shares one */
  const readingAt = (place: object): FeelReading =>
    shared.read === undefined ? base : { ...base, read: (text) => shared.read!(text, place) };
  for (const decision of view.decisions) {
    const reads = new Set<string>();
    for (const input of decision.inputs) {
      for (const name of freeVariablesOf(input.expression, readingAt(input))) reads.add(name);
    }
    if (decision.kind === "literalExpression") {
      for (const name of freeVariablesOf(decision.expression ?? "", readingAt(decision))) reads.add(name);
    }
    for (const name of reads) {
      const known = bound.get(name);
      if (known) {
        readBy(known, decision.id);
        continue;
      }
      if (produced.has(name)) continue; // fed by an upstream decision
      const existing = free.get(name);
      if (existing) {
        readBy(existing, decision.id);
        continue;
      }
      // the type of a column that reads it directly; a variable read only in
      // an expression (`amount * quantity`, a literal expression) has none the
      // model states: the decision's own typeRef is that of its RESULT
      // (`if kundentyp = "stamm" then 10 else 0` reads a string, yields a number)
      const variable: DecisionVariable = {
        name,
        id: `${FREE_INPUT_PREFIX}${name}`,
        typeRef: typed.get(name) ?? ANY_TYPE,
        source: "free",
        usedBy: [],
      };
      free.set(name, variable);
      readBy(variable, decision.id);
    }
  }
  for (const [variable, ids] of readers) variable.usedBy = [...ids];
  // an InputData the model does not type (dmn-js gives every new one "Any")
  // is read as a column that reads it directly declares, as a free variable
  // is: in a string column, "01067" a form holds is a postal code, not 1067
  for (const variable of out) {
    if (!isUntyped(variable.typeRef)) continue;
    const typeRef = typed.get(variable.name);
    if (typeRef !== undefined) variable.typeRef = typeRef;
  }
  return [...out, ...free.values()];
}

/**
 * The type the first column of the DMN that reads a name directly (variableOf)
 * declares, by that name: one pass over the columns, not one per name
 */
function typedColumns(view: DerivedDecision): Map<string, string> {
  const typed = new Map<string, string>();
  for (const decision of view.decisions) {
    for (const input of decision.inputs) {
      const name = variableOf(input.expression);
      if (name !== undefined && !isUntyped(input.typeRef) && !typed.has(name)) typed.set(name, input.typeRef);
    }
  }
  return typed;
}

/** the distinct FEEL string literals a column tests against — the value set a
 *  test case can pick from (and what the widget offers as a dropdown) */
function optionsOf(view: DecisionView, column: number): string[] {
  const declared = view.inputs[column]?.inputValues ?? [];
  const source = declared.length > 0 ? declared : view.rules.map((r) => r.when[column] ?? "");
  const options = new Set<string>();
  for (const entry of source) {
    const text = entry.trim();
    // only unambiguous single literals — a range or a test like `> 5` is not a value
    const literal = /^"([^"]*)"$/.exec(text);
    if (literal?.[1] !== undefined) options.add(literal[1]);
  }
  return [...options];
}

/** an allowed output value as the value a rule yields: a FEEL string literal
 *  without its quotes and escapes (`"say \"hi\""` → `say "hi"`), anything else as written */
function literalText(entry: string): string {
  const text = entry.trim();
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) return text;
  return text.slice(1, -1).replace(/\\(.)/g, "$1");
}

/**
 * A rule as the simulation, a test run and the analysis's rule lists report it: by its id, or, where the file gives it
 * none (an empty id, as the view reads a missing one), by its place in its table, `(rule 3)`, as a message names it.
 * The engine reports the rules that match by their place, so the name is exact, and it can be no id of the file (an
 * XML id holds no space or parenthesis). The extractor gave such a rule `Rule_3`, which named a rule the file does
 * not have, or another rule of that id; the empty id would name all of them at once.
 */
export const ruleKeyOf = (rule: { readonly id: string }, at: number): string =>
  rule.id === "" ? `(rule ${at + 1})` : rule.id;

/**
 * The key the engine reports an output column's value under: its name, else
 * its label, else "result" (an unnamed single output still needs a result
 * key). The engine keys a rule's results by it, so of columns that share one
 * the last one's value is the result.
 */
export const outputKeyOf = (output: DecisionView["outputs"][number]): string => output.name || output.label || "result";

/** one decision table → the engine's evaluation model */
export function toDecisionModel(view: DecisionView): EngineDecisionModel {
  return {
    decisionId: view.id,
    decisionName: view.name ?? view.id,
    hitPolicy: view.hitPolicy ?? "UNIQUE",
    ...(view.aggregation ? { aggregation: view.aggregation } : {}),
    inputs: view.inputs.map((input, n) => ({
      id: input.id,
      label: input.label || input.expression,
      expression: input.expression,
      typeRef: input.typeRef,
      options: optionsOf(view, n),
    })),
    outputs: view.outputs.map((output) => ({
      id: output.id,
      name: outputKeyOf(output),
      label: output.label || output.name,
      typeRef: output.typeRef,
      priorityValues: output.outputValues.map(literalText),
    })),
    rules: view.rules.map((rule) => ({
      id: rule.id,
      inputEntries: rule.when,
      outputEntries: rule.then,
    })),
  };
}

/**
 * The whole DMN → the engine's DRD model, with the free variables added as
 * synthetic InputData so tables written without a DRD evaluate like modelled
 * ones. Decision order/dependencies stay exactly as modelled. An input of no
 * declared type (isUntyped) takes the type of the value `values` (keyed by
 * InputData id, as evaluateDrd takes them) holds for it: the engine reads an
 * input as its typeRef, and one it does not know as a string.
 */
export function toDrdModel(view: DerivedDecision, values: Record<string, RawValue> = {}): EngineDrdModel {
  return drdModelFor(view)(values);
}

/**
 * toDrdModel for many scenarios of one view, a suite's cases: what the view
 * alone decides (its variables, unless the caller has them, and the engine's
 * model of each decision) is built once, and each call only types the inputs
 * by its values. Every model it gives shares the decisions, which the engine
 * reads and never writes. Built again for each case, the variables evaluated
 * every expression that is no plain name with feelin twice per case.
 */
export function drdModelFor(
  view: DerivedDecision,
  variables: DecisionVariable[] = decisionVariables(view),
): (values?: Record<string, RawValue>) => EngineDrdModel {
  const freeByDecision = new Map<string, string[]>();
  for (const variable of variables) {
    if (variable.source !== "free") continue;
    for (const decisionId of variable.usedBy) {
      const ids = freeByDecision.get(decisionId);
      if (ids) ids.push(variable.id);
      else freeByDecision.set(decisionId, [variable.id]);
    }
  }
  // each InputData's name by its id, the first of an id where two share it, as a search of the list finds it: a
  // search for each variable cost the number of InputData times the variables (20,000 InputData took 1.9 seconds)
  const inputNames = new Map<string, string | null>();
  for (const input of view.inputData) if (!inputNames.has(input.id)) inputNames.set(input.id, input.name);
  const decisions: EngineDrdDecision[] = view.decisions.map((decision) => ({
    id: decision.id,
    name: decision.name ?? decision.id,
    variableName: decision.variable,
    requiredDecisionIds: decision.requires.decisions,
    requiredInputIds: [...decision.requires.inputData, ...(freeByDecision.get(decision.id) ?? [])],
    logic:
      decision.kind === "decisionTable"
        ? { kind: "decisionTable", model: toDecisionModel(decision) }
        : decision.kind === "literalExpression"
          ? { kind: "literalExpression", expression: decision.expression ?? "" }
          : { kind: "none" },
  }));
  const labels = variables.map((v) => inputNames.get(v.id) ?? v.name);
  return (values = {}) => ({
    inputData: variables.map((v, n) => ({
      id: v.id,
      name: v.name,
      label: labels[n]!,
      typeRef: isUntyped(v.typeRef) ? typeRefOfValue(values[v.id]) : v.typeRef,
    })),
    decisions,
  });
}
