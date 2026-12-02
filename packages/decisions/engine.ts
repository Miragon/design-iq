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
 * The engine reads a string a DRD hands a decision table as the type of the
 * column that compares it (0.5.1, emaarco/dmn-js-simulation#95): an InputData
 * without a type, or with dmn-js's default `Any`, still compares as a number,
 * boolean or date there, and an unresolved column is reported as null. Only a
 * string that parses as the column's type is read so ("abc" stays text, a
 * boolean column reads only "true"/"false"); a non-string value keeps its own
 * type, unlike 0.3. The last cases of test/simulate.test.ts pin this.
 */
import {
  type DecisionEvaluation,
  DecisionRequirementsDiagramEvaluator,
  type Message,
} from "@emaarco/dmn-js-simulation";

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
  const { order, results } = new DecisionRequirementsDiagramEvaluator(model).evaluate(values);
  const withViolationText = Object.entries(results).map(
    ([id, evaluation]) => [id, violationAsText(evaluation)] as const,
  );
  return { order, results: Object.fromEntries(withViolationText) };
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
