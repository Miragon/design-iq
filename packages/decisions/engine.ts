/**
 * The ONE module that touches @emaarco/dmn-js-simulation — the FEEL/hit-policy
 * engine the dmn-js modeler add-on also runs in the browser. Everything else
 * in this package talks to the shapes declared here.
 *
 * The shapes below are this package's own API: DMN-spec shapes (inputs,
 * outputs, rules, hit policy), not vendor inventions. What the engine returns
 * is typed by the package's own declarations, which resolve under NodeNext
 * since 0.5.1 (emaarco/dmn-js-simulation#97), so evaluateDrd's mapping is
 * checked against the engine as it is.
 *
 * It also keeps the engine swappable at one seam: an upstream `/core`
 * subexport (which would also drop the inferno import the bundle pulls in) or
 * a fork changes this file and nothing else.
 *
 * The loop over a DRD's decisions is designIQ's own (evaluateDecisions), a
 * copy of the engine's DecisionRequirementsDiagramEvaluator.evaluate (0.8.0)
 * around the engine's own steps: its context of the InputData, its evaluation
 * of one decision (FEEL by feelin, the hit policies) and its skipped result.
 * The copy hands each decision the names its FEEL could read (context-names.ts)
 * where the engine hands it every InputData and every result so far, which
 * feelin pays for on every evaluate: 10,000 literal decisions took 142 seconds
 * per scenario, now about one. A decision table's outputs are evaluated by a
 * copy of the engine's step too (evaluateTable), in the names of the table's
 * inputs each output cell could read, where the engine binds every input's
 * expression and label for each: an output cell of a constant in a table of 40
 * inputs took 0.44 ms, and a table where 3,000 output cells match 3.3 seconds a
 * scenario. Everything else is the engine's, step for step: the order (its
 * Kahn order, in linear time), the skips, the input expressions and the rules
 * that match (the engine evaluates the table without its outputs), the hit
 * policies (its HitPolicyResolver), the results. The steps it reads are private
 * in the engine's declarations and read here by name, so a release that
 * renames them fails every simulation test, and test/engine-drd.test.ts
 * compares this loop with the engine's own evaluate on the repository's models
 * and on random DRDs. What a model's decisions and the names of its InputData
 * alone decide (the order, the names each decision and each output cell could
 * read) is worked out once for all the scenarios of one model (drdEvaluator).
 *
 * The engine reads a string a DRD hands a decision table as the type of the
 * column that compares it (0.5.1, emaarco/dmn-js-simulation#95): an InputData
 * without a type, or with dmn-js's default `Any`, still compares as a number,
 * boolean or date there, and an unresolved column is reported as null. A
 * string column keeps any string; in another, a string that does not read as
 * its type ("abc" in a number column, a boolean column reads only
 * "true"/"false") is missing since 0.8.0, as in the table's form; a non-string
 * value keeps its own type, unlike 0.3. The last cases of
 * test/simulate.test.ts pin this.
 */
import {
  coerceValue,
  type DecisionEvaluation,
  type DecisionRequirementsDiagramEvaluationResult,
  DecisionRequirementsDiagramEvaluator,
  evaluateExpression,
  HitPolicyResolver,
  type Message,
} from "@emaarco/dmn-js-simulation";

import { ContextNames } from "./context-names.ts";

/** a value before the engine coerces it to its DMN type */
export type RawValue = string | number | boolean | null | undefined;

export type HitPolicy = "UNIQUE" | "FIRST" | "ANY" | "PRIORITY" | "COLLECT" | "RULE ORDER" | "OUTPUT ORDER";
export type Aggregation = "SUM" | "MIN" | "MAX" | "COUNT";

export interface EngineInput {
  id: string;
  label: string;
  /** the FEEL input expression = what the column reads */
  expression: string;
  typeRef: string;
  /** distinct literals the column tests against (drives the widget's dropdown) */
  options: string[];
}

export interface EngineOutput {
  id: string;
  /** result key */
  name: string;
  label: string;
  typeRef: string;
  /** allowed values, highest priority first (PRIORITY / OUTPUT ORDER) */
  priorityValues: string[];
}

export interface EngineRule {
  id: string;
  /** raw FEEL unary tests, aligned to the inputs */
  inputEntries: string[];
  /** raw FEEL expressions, aligned to the outputs */
  outputEntries: string[];
}

export interface EngineDecisionModel {
  decisionId: string;
  decisionName: string;
  hitPolicy: HitPolicy;
  aggregation?: Aggregation;
  inputs: EngineInput[];
  outputs: EngineOutput[];
  rules: EngineRule[];
}

export type EngineLogic =
  | { kind: "decisionTable"; model: EngineDecisionModel }
  | { kind: "literalExpression"; expression: string }
  | { kind: "none" };

export interface EngineDrdDecision {
  id: string;
  name: string;
  /** the name downstream decisions read the result under */
  variableName: string;
  requiredDecisionIds: string[];
  requiredInputIds: string[];
  logic: EngineLogic;
}

export interface EngineDrdModel {
  inputData: Array<{ id: string; name: string; label: string; typeRef: string }>;
  decisions: EngineDrdDecision[];
}

export interface EngineTableResult {
  /** every rule that matched, by ROW INDEX, in table order */
  matchedRuleIndices: number[];
  /** the subset the hit policy reports */
  reportedRuleIndices: number[];
  outputs: Array<Record<string, unknown>>;
  aggregation?: { fn: string; output: string; value: unknown };
  /** e.g. "UNIQUE hit policy violated: 2 rules matched" */
  violation?: string;
}

export interface EngineDecisionEvaluation {
  value: unknown;
  table?: EngineTableResult;
  /** the values the table's columns saw, in column order */
  inputs?: RawValue[];
  skipped?: boolean;
}

export interface EngineDrdResult {
  /** decision ids in evaluation (topological) order */
  order: string[];
  results: Record<string, EngineDecisionEvaluation>;
}

/**
 * A text as the engine hands it out since 0.5.0, a hit-policy violation for
 * one: an English template and the values of its `{placeholders}`, for
 * dmn-js's `translate`. evaluateDrd turns it into text with messageText, so
 * everything past this module reads text.
 */
export type EngineMessage = Message;

/**
 * A FEEL value as plain data, the shape a result travels in (JSON, YAML, a
 * test's comparison): a date, a time, a date and time or a duration as its
 * ISO text (what its toJSON gives), a number without the noise of binary
 * floating point (`0.1 + 0.2` is 0.3, as in FEEL's decimals) but with every
 * digit it has beyond that noise, a list and a context item by item, anything
 * else that holds no value (a function) null.
 * Every result simulateDecision reports goes through it, so the value a test
 * records is the value the next run compares it to (review M14): before, a
 * date was recorded as `2024-03-01` and compared, as an object, to the text.
 */
export function plainValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (Number.isInteger(value)) return value;
    // binary noise sits in the last bits of a double: its 15 significant
    // digits stand in for it only where the two differ by about two bits at
    // most (0.1 + 0.2 is 0.3). A double needs up to 17 digits to come back as
    // itself, so one of 16 or 17 digits farther off than that
    // (1234567.123456789) is no noise and keeps every digit
    const rounded = Number(value.toPrecision(15));
    return Math.abs(rounded - value) <= 2 * Number.EPSILON * Math.abs(value) ? rounded : value;
  }
  if (Array.isArray(value)) return value.map(plainValue);
  if (typeof value === "object") {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return plainValue(toJSON.call(value));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainValue(item)]));
  }
  return null;
}

/** Evaluate a whole DRD. `values` is keyed by InputData ID (not name). */
export function evaluateDrd(model: EngineDrdModel, values: Record<string, RawValue>): EngineDrdResult {
  return drdEvaluator(model)(values);
}

/**
 * evaluateDrd for many scenarios of one model, a suite's cases: what the model's
 * decisions and the names of its InputData alone decide (the engine's order, the names
 * each decision could read) is worked out once, and each scenario only evaluates.
 * `typed` is the model a scenario is evaluated against where its InputData are typed by
 * its values (drdModelFor): the same decisions and the same InputData ids and names.
 * Worked out for each scenario, the index of the names cost every case the length of
 * every name (an InputData of 1,000,000 characters that nothing reads took 2 seconds a case).
 */
export function drdEvaluator(
  model: EngineDrdModel,
): (values: Record<string, RawValue>, typed?: EngineDrdModel) => EngineDrdResult {
  const plan = planOf(model);
  return (values, typed = model) => {
    const { order, results } = evaluateDecisions(plan, typed, values);
    const withViolationText = Object.entries(results).map(
      ([id, evaluation]) => [id, violationAsText(evaluation)] as const,
    );
    return { order, results: Object.fromEntries(withViolationText) };
  };
}

/** a FEEL context: the values a decision reads, by name */
type FeelContext = Record<string, unknown>;

/**
 * what a model alone decides for its walk: the engine's order, the names of the context each decision could read, and
 * the names of its table's output context each output cell could read
 */
interface DrdPlan {
  order: string[];
  cyclic: string[];
  /** the last decision of an id, as the engine's map keeps it */
  byId: Map<string, EngineDrdDecision>;
  readable: (decision: EngineDrdDecision) => string[];
  /** the names of a table's inputs (expressions, labels) the cell of its rule `rule` in output `output` could read */
  outputReads: (model: EngineDecisionModel, rule: number, output: number) => ReadonlySet<string>;
  /** a table decision without its outputs, which the engine evaluates as far as the rules that match (evaluateTable) */
  inputsOf: (decision: EngineDrdDecision) => EngineDrdDecision;
}

function planOf(model: EngineDrdModel): DrdPlan {
  const names = new Set([
    ...model.inputData.map((i) => String(i.name)),
    ...model.decisions.map((d) => String(d.variableName)),
  ]);
  const texts = new Map(model.decisions.map((d) => [d, textOf(d)]));
  let longest = 0;
  for (const text of texts.values()) longest = Math.max(longest, text.length);
  // a name no text of the model is long enough to spell is never read: the index leaves it out
  const index = new ContextNames(names, longest);
  const readable = new Map<EngineDrdDecision, string[]>();
  // per table: the index of the names its outputs are evaluated in, and per rule and output what its cell could read
  const outputs = new Map<EngineDecisionModel, { index: ContextNames; cells: ReadonlySet<string>[][] }>();
  const withoutOutputs = new Map<EngineDrdDecision, EngineDrdDecision>();
  return {
    ...topologicalOrder(model.decisions),
    byId: new Map(model.decisions.map((d) => [d.id, d])),
    readable(decision) {
      let kept = readable.get(decision);
      if (kept === undefined) readable.set(decision, (kept = index.in(texts.get(decision) ?? textOf(decision))));
      return kept;
    },
    outputReads(table, rule, output) {
      let kept = outputs.get(table);
      if (kept === undefined) {
        const names: string[] = [];
        for (const input of table.inputs) names.push(input.expression, input.label);
        let longest = 0;
        for (const cells of table.rules)
          for (const cell of cells.outputEntries) longest = Math.max(longest, cell.length);
        kept = { index: new ContextNames(names.filter(Boolean), longest), cells: [] };
        outputs.set(table, kept);
      }
      const row = (kept.cells[rule] ??= []);
      return (row[output] ??= new Set(kept.index.in((table.rules[rule]?.outputEntries[output] ?? "").trim())));
    },
    inputsOf(decision) {
      let kept = withoutOutputs.get(decision);
      if (kept === undefined && decision.logic.kind === "decisionTable") {
        kept = { ...decision, logic: { kind: "decisionTable", model: { ...decision.logic.model, outputs: [] } } };
        withoutOutputs.set(decision, kept);
      }
      return kept ?? decision;
    },
  };
}

/**
 * The engine's DecisionRequirementsDiagramEvaluator.evaluate (0.8.0), step for step,
 * with one change: each decision is evaluated against the names of the context its
 * FEEL could read (ContextNames), in the order the context holds them, not against the
 * whole context. The context itself, the skips and the results are the engine's.
 */
function evaluateDecisions(
  plan: DrdPlan,
  model: EngineDrdModel,
  values: Record<string, RawValue>,
): DecisionRequirementsDiagramEvaluationResult {
  const evaluator = new DecisionRequirementsDiagramEvaluator(model);
  // the engine's steps, private in its declarations (see the module comment)
  const context: FeelContext = evaluator["inputDataContext"](values);
  const evaluateDecision = (decision: EngineDrdDecision, of: FeelContext): DecisionEvaluation =>
    evaluator["evaluateDecision"](decision, of);
  const skippedEvaluation = (id: string): DecisionEvaluation => evaluator["skippedEvaluation"](id);

  // where each name stands in the context: a key keeps its place when a decision sets it again
  const rank = new Map<string, number>();
  for (const key of Object.keys(context)) rank.set(key, rank.size);
  const { order, cyclic, byId } = plan;
  const results: Record<string, DecisionEvaluation> = {};
  const skipped = new Set<string>();
  for (const id of order) {
    const decision = byId.get(id)!;
    // a decision whose required decision was skipped is skipped, as the engine does
    if (decision.requiredDecisionIds.some((required) => skipped.has(required))) {
      results[id] = skippedEvaluation(id);
      skipped.add(id);
      continue;
    }
    const keys = plan.readable(decision).filter((name) => Object.hasOwn(context, name));
    keys.sort((a, b) => rank.get(a)! - rank.get(b)!);
    const seen = contextOf(context, keys);
    const evaluation =
      decision.logic.kind === "decisionTable"
        ? evaluateTable(
            evaluator,
            plan,
            decision,
            decision.logic.model,
            evaluateDecision(plan.inputsOf(decision), seen),
          )
        : evaluateDecision(decision, seen);
    results[id] = evaluation;
    if (evaluation.skipped) skipped.add(id);
    else {
      const key = String(decision.variableName);
      if (!rank.has(key)) rank.set(key, rank.size);
      context[decision.variableName] = evaluation.value;
    }
  }
  for (const id of cyclic) results[id] = skippedEvaluation(id);
  return { order: [...order], results };
}

/**
 * The entries `keys` of `context` in a context of their own, on the same prototype: an
 * assignment to `__proto__` (an InputData or a decision of that name) sets the engine's
 * context's prototype where the value is an object, and a decision sees what it holds as
 * it does there. On another prototype an entry is defined, as a setter there would refuse it.
 */
function contextOf(context: FeelContext, keys: string[]): FeelContext {
  const prototype = Object.getPrototypeOf(context) as object | null;
  if (prototype === Object.prototype) {
    const seen: FeelContext = {};
    for (const key of keys) seen[key] = context[key];
    return seen;
  }
  const seen = Object.create(prototype) as FeelContext;
  for (const key of keys) {
    Object.defineProperty(seen, key, { value: context[key], writable: true, enumerable: true, configurable: true });
  }
  return seen;
}

/**
 * The engine's evaluation of a decision table (0.8.0) with one change: an output cell is evaluated in the names of the
 * table's output context its text could read (DrdPlan.outputReads), where the engine binds every input's expression
 * and label for each (its outputContext), which feelin indexes on every evaluate. The engine evaluates the table
 * without its outputs (`inputs`: its input expressions, the values compared as the column's type, the rules that
 * match, each rule's cells in column order to the first that does not); the outputs of the rules that match are its
 * ruleOutput's, in the names they read; the hit policy is its HitPolicyResolver's, the decision's value its
 * decisionTableValue's (private, read by name).
 */
function evaluateTable(
  evaluator: DecisionRequirementsDiagramEvaluator,
  plan: DrdPlan,
  decision: EngineDrdDecision,
  model: EngineDecisionModel,
  inputs: DecisionEvaluation,
): DecisionEvaluation {
  const matchedRuleIndices = inputs.table?.matchedRuleIndices ?? [];
  // the engine's outputContext: each input's value, a string as the column's type, by its expression and its label
  const bound: FeelContext = {};
  model.inputs.forEach((input, i) => {
    const raw = inputs.inputs?.[i];
    const value = typeof raw === "string" ? readStringAsType(raw, input.typeRef) : raw;
    if (value === undefined) return;
    if (input.expression) bound[input.expression] = value;
    if (input.label) bound[input.label] = value;
  });
  const names = Object.keys(bound);
  const outputsByRule: Record<number, Record<string, unknown>> = {};
  for (const ri of matchedRuleIndices) {
    const rule = model.rules[ri]!;
    const output: Record<string, unknown> = {};
    model.outputs.forEach((column, ci) => {
      const text = (rule.outputEntries[ci] || "").trim();
      if (text === "") {
        output[column.name] = null;
        return;
      }
      const reads = plan.outputReads(model, ri, ci);
      output[column.name] = evaluateExpression(
        text,
        contextOf(
          bound,
          names.filter((name) => reads.has(name)),
        ),
      );
    });
    outputsByRule[ri] = output;
  }
  const table = { matchedRuleIndices, ...new HitPolicyResolver(model).resolve(matchedRuleIndices, outputsByRule) };
  const value: unknown = evaluator["decisionTableValue"](model, table);
  return { ...inputs, decisionId: decision.id, value, table };
}

/** the typeRefs the engine reads as another type than a string (its KIND_BY_TYPE_REF, 0.8.0); any other is a string */
const TYPED_REFS: ReadonlySet<string> = new Set([
  "integer",
  "long",
  "int",
  "number",
  "double",
  "decimal",
  "float",
  "boolean",
  "date",
  "time",
  "datetime",
  "date and time",
  "duration",
  "daytimeduration",
  "yearmonthduration",
]);

/**
 * A string as the type of the column that compares it (the engine's readStringAsType, 0.8.0): a string column keeps
 * it as it is, a boolean column reads "true" and "false" alone, another what its coerceValue reads; a string that does
 * not read as the column's type is missing (undefined), where 0.5.1 kept it as it was
 */
function readStringAsType(value: string, typeRef: string): unknown {
  const kind = (typeRef || "").toLowerCase();
  if (!TYPED_REFS.has(kind)) return value;
  if (kind === "boolean") return value === "true" ? true : value === "false" ? false : undefined;
  return coerceValue(value, typeRef);
}

/** the FEEL a decision evaluates against the DRD's context: a table's input expressions, a literal expression */
function textOf({ logic }: EngineDrdDecision): string {
  if (logic.kind === "decisionTable") return logic.model.inputs.map((input) => input.expression ?? "").join("\n");
  if (logic.kind === "literalExpression") return String(logic.expression);
  return "";
}

/**
 * The engine's order of the decisions (its topologicalOrder, 0.8.0): Kahn's algorithm
 * over the requirements between decisions of the model, the decisions left over (a
 * cycle) apart. The same order, duplicate ids included, in time linear in the
 * decisions and requirements: the engine copies a decision's list of dependents for
 * each requirement, takes the queue's head with shift, and searches the order for
 * each decision at the end (a hub of 40,000 decisions took 6.3 seconds of CPU).
 */
function topologicalOrder(decisions: EngineDrdDecision[]): { order: string[]; cyclic: string[] } {
  const ids = new Set(decisions.map((d) => d.id));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const d of decisions) indegree.set(d.id, 0);
  for (const d of decisions) {
    for (const required of d.requiredDecisionIds) {
      // a requirement outside the model is left out, as the engine does
      if (!ids.has(required)) continue;
      indegree.set(d.id, (indegree.get(d.id) ?? 0) + 1);
      const list = dependents.get(required);
      if (list) list.push(d.id);
      else dependents.set(required, [d.id]);
    }
  }
  const queue = decisions.filter((d) => (indegree.get(d.id) ?? 0) === 0).map((d) => d.id);
  const order: string[] = [];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    order.push(id);
    for (const dependent of dependents.get(id) ?? []) {
      indegree.set(dependent, (indegree.get(dependent) ?? 0) - 1);
      if ((indegree.get(dependent) ?? 0) === 0) queue.push(dependent);
    }
  }
  const ordered = new Set(order);
  const cyclic = decisions.filter((d) => !ordered.has(d.id)).map((d) => d.id);
  return { order, cyclic };
}

function violationAsText({ table, ...evaluation }: DecisionEvaluation): EngineDecisionEvaluation {
  if (!table) return evaluation;
  const { violation, ...result } = table;
  return { ...evaluation, table: { ...result, ...(violation ? { violation: messageText(violation) } : {}) } };
}

/** A message's text, its `{placeholders}` filled in: what dmn-js's translate gives without a translation. */
export function messageText({ template, replacements = {} }: EngineMessage): string {
  return template.replace(/{([^{}]+)}/g, (placeholder, key: string) => replacements[key] ?? placeholder);
}
