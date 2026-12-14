/**
 * The cell checks of the DMN engine (docs/local-designiq-phase-2.md, 4.5): what
 * a decision table's FEEL texts must be before the engine writes them.
 *
 * - FEEL syntax: an input cell and a column's allowed values are unary tests, an
 *   output cell, a column's expression and a literal expression are expressions.
 *   feelin's parsers are error-tolerant (a tree with error nodes, no throw), so a
 *   text is broken when its tree holds one; the parser's message is never read.
 * - No number with an exponent (`5e4`): FEEL has none, and the evaluation reads
 *   one as the digits before the `e` (packages/decisions/analyze.ts).
 * - No text too large for feelin (isTooLarge of @designiq/decisions/feel-size:
 *   more than 2,000 tokens, or names that alone take more steps than a file
 *   may): feelin's parse grows faster than the text, so a text is weighed first,
 *   in one pass, and one too large is never parsed (`feel-too-long`): neither the
 *   checks nor the engine read it. The texts one batch parses share the steps of
 *   FEEL a file may take (FeelChecks): each is parsed once, and past the bound
 *   the rest are not checked, as the analysis does.
 * - Arity: a rule has one cell per input column and one per output column.
 * - The literal's kind against the column's typeRef as dmn-moddle reads it: an
 *   absent typeRef, `Any` or a type of the file's own is untyped, never the
 *   "string" extractDmn defaults to (F37). The evaluation does not check it:
 *   feelin's `>= 3` matches "abc" (F36). Only a literal has a kind here; a test
 *   that names a variable or calls a function is not compared.
 * - A string the cell tests for equality (or returns) is one of the column's
 *   allowed values, when those are strings.
 * - What the hit policy needs: PRIORITY and OUTPUT ORDER rank by an output
 *   column's allowed values, an aggregation needs COLLECT and one output column.
 *
 * Pure: dmn-moddle's elements in (the engine's tables), problems out. A problem
 * names only what the decision's outline shows: the decision, its columns and
 * its rules by id, kind and type words, and the cell, its literal or the
 * column's allowed values cut at 120 characters, the slot the outline shows
 * (ITEM_TEXT_CAP, the one exception of ADR 0010's hard rule for DMN). Never an
 * entry's own id, an annotation, DMNDI or a parser's message. Loaded only
 * through ./engines (pnpm arch: model-engines-index-loads-no-engine).
 */
import {
  FEEL_BUDGET,
  FeelBudget,
  feelSizeWords,
  type FeelTokens,
  feelTokens,
  feelWeight,
  isTooLarge,
} from "@designiq/decisions/feel-size";
import { evaluate, parseExpression, parseUnaryTests } from "feelin";

import { EngineRefusal } from "../core/contract.ts";
import { folded } from "../kit/report.ts";

/** a FEEL text as dmn-moddle reads it: dmn:UnaryTests, dmn:LiteralExpression */
export interface FeelTextElement {
  text?: string;
}

/** dmn:InputClause: its typeRef is its input expression's */
export interface InputClauseElement {
  id?: string;
  label?: string;
  inputExpression?: FeelTextElement & { typeRef?: string };
  inputValues?: FeelTextElement;
}

/** dmn:OutputClause */
export interface OutputClauseElement {
  id?: string;
  name?: string;
  label?: string;
  typeRef?: string;
  outputValues?: FeelTextElement;
}

/** dmn:DecisionRule: one cell per column, in column order */
export interface DecisionRuleElement {
  id?: string;
  inputEntry?: FeelTextElement[];
  outputEntry?: FeelTextElement[];
}

/** dmn:DecisionTable as dmn-moddle reads it (an absent hitPolicy reads as UNIQUE) */
export interface DecisionTableElement {
  hitPolicy?: string;
  aggregation?: string;
  input?: InputClauseElement[];
  output?: OutputClauseElement[];
  rule?: DecisionRuleElement[];
}

/** the refusal codes of the cell checks: `dmn-edit/<code>` */
export type CellCode = "feel-syntax" | "feel-too-long" | "cell-type" | "value-not-allowed" | "arity" | "hit-policy";

export interface CellProblem {
  readonly code: CellCode;
  /** what is wrong, in the words of a refusal after its `op <n> (<verb>): ` */
  readonly what: string;
  /** the outline ids it names: the decision, then a rule, then a column */
  readonly ids: readonly string[];
}

/** what an operation touched; the checks leave a problem elsewhere in the table alone */
export interface CellScope {
  /**
   * The hit policy and what it needs. Set it for an op that sets the hit policy
   * or the aggregation, and for one that removes an output column: a column gone
   * is in no table to name in `columns`.
   */
  readonly hitPolicy?: boolean;
  /**
   * Columns by id: their expression, their allowed values and every rule's cell
   * in them. An output column also checks what the hit policy needs of the
   * output columns (allowed values under PRIORITY and OUTPUT ORDER, one output
   * column under an aggregation), so an op that adds one or sets its allowed
   * values needs no `hitPolicy`.
   */
  readonly columns?: readonly string[];
  /** rules by id: their arity and every cell */
  readonly rules?: readonly string[];
}

/** the outline's slot for a cell, a name or an id (apps/local ITEM_TEXT_CAP) */
const TEXT_CAP = 120;

/**
 * Whitespace runs as one space; a longer text keeps its first TEXT_CAP - 1
 * characters and "…" (the outline's cut), read no further than those
 */
const cut = (text: string): string => folded(text, TEXT_CAP);

const HIT_POLICIES = ["UNIQUE", "FIRST", "PRIORITY", "ANY", "COLLECT", "RULE ORDER", "OUTPUT ORDER"];
const AGGREGATIONS = ["SUM", "MIN", "MAX", "COUNT"];
/** the hit policies that rank the matching rules by the output columns' allowed values */
const RANKING = new Set(["PRIORITY", "OUTPUT ORDER"]);

/** what a literal is: what a column's type admits */
type Kind = "string" | "number" | "boolean" | "date" | "time" | "date and time" | "duration";
const TEMPORAL: ReadonlySet<Kind> = new Set(["date", "time", "date and time", "duration"]);

/**
 * The kind each typeRef dmn-js offers admits (dmn-js-shared's DefaultDataTypesProvider),
 * with the legacy names dmn-js still reads and the number types of Camunda's
 * engines. Any other typeRef (Any, none, a type of the file's own) is untyped.
 */
const KIND_OF_TYPE: Readonly<Record<string, Kind>> = {
  string: "string",
  number: "number",
  integer: "number",
  long: "number",
  double: "number",
  boolean: "boolean",
  date: "date",
  time: "time",
  "date and time": "date and time",
  dateTime: "date and time",
  "days and time duration": "duration",
  dayTimeDuration: "duration",
  "years and months duration": "duration",
  yearMonthDuration: "duration",
};

const typeKind = (typeRef: string | undefined): Kind | undefined =>
  typeRef !== undefined && Object.hasOwn(KIND_OF_TYPE, typeRef) ? KIND_OF_TYPE[typeRef] : undefined;

type FeelTree = ReturnType<typeof parseUnaryTests>;
type FeelNode = FeelTree["topNode"];

/** "-" and "" mean "any" in an input cell: never FEEL to parse */
const isAny = (text: string): boolean => text.trim() === "" || text.trim() === "-";

/** a text's size when it is too large for feelin (isTooLarge): never handed to it */
function oversized(text: string): FeelTokens | undefined {
  const size = feelTokens(text);
  return isTooLarge(size) ? size : undefined;
}

/** whether a text is too large for feelin (isTooLarge of @designiq/decisions/feel-size): weighed, never parsed */
export const isFeelTooLarge = (text: string): boolean => oversized(text) !== undefined;

/** `text`'s parse tree, or undefined when it holds an error node (or the parser threw); weigh it first (oversized) */
function parsed(as: "unary" | "expression", text: string): FeelTree | undefined {
  try {
    const tree = as === "unary" ? parseUnaryTests(text, {}, undefined) : parseExpression(text, {}, undefined);
    let broken = false;
    tree.iterate({
      enter(node) {
        if (node.type.isError) broken = true;
        return !broken;
      },
    });
    return broken ? undefined : tree;
  } catch {
    return undefined;
  }
}

/** a text the batch does not parse: past the steps of FEEL it may take (FeelChecks) */
export const UNCHECKED = Symbol("unchecked");

/**
 * The FEEL one batch parses: the cell checks of each table before the batch and after it, a rename's texts and the
 * requirement checks' (feel.ts). Each text is parsed once, however many of them read it, and all of them share the
 * steps of FEEL one analysis may spend (FEEL_BUDGET of @designiq/decisions/feel-size): once a parse would pass it,
 * no text after it is parsed (UNCHECKED), and `stopped` says so. An op on a column of a table near the size cap
 * parsed each of its cells twice, before the batch and after it, and none counted: 1,900 cells of 1,999 tokens took
 * 357 seconds. A text too large for feelin is the caller's to weigh first (oversized).
 */
export class FeelChecks {
  readonly #budget = new FeelBudget();
  readonly #unary = new Map<string, FeelTree | undefined | typeof UNCHECKED>();
  readonly #expression = new Map<string, FeelTree | undefined | typeof UNCHECKED>();
  #stopped = false;

  /** whether a text was past the bound, so not parsed */
  get stopped(): boolean {
    return this.#stopped;
  }

  /** `text`'s parse tree, undefined where it is broken, UNCHECKED past the bound; `size` its pre-scan, if at hand */
  tree(as: "unary" | "expression", text: string, size?: FeelTokens): FeelTree | undefined | typeof UNCHECKED {
    const known = as === "unary" ? this.#unary : this.#expression;
    if (known.has(text)) return known.get(text);
    const weighed = size ?? feelTokens(text);
    let tree: FeelTree | undefined | typeof UNCHECKED = UNCHECKED;
    if (this.#budget.take(weighed)) {
      tree = parsed(as, text);
      // feelin's recovery after a syntax error, as the analysis charges it
      if (tree === undefined) this.#budget.broken(feelWeight(weighed));
    } else this.#stopped = true;
    known.set(text, tree);
    return tree;
  }
}

/** what a batch notes where its checks stopped at the bound (FeelChecks) */
export const CHECKS_STOPPED =
  `the cell checks stopped at the bound of ${FEEL_BUDGET.toLocaleString("en-US")} steps of FEEL one batch reads, so ` +
  "some texts the batch touched were not checked; the decision analysis checks them as far as its own bound";

function childrenOf(node: FeelNode): FeelNode[] {
  const children: FeelNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child);
  return children;
}

/** the first number written with an exponent, as written */
function exponentIn(tree: FeelTree, text: string): string | undefined {
  let found: string | undefined;
  tree.iterate({
    enter(node) {
      if (found !== undefined) return false;
      if (node.name !== "NumericLiteral") return true;
      const literal = text.slice(node.from, node.to);
      if (/[eE]/.test(literal)) found = literal.replace(/\s+/g, "");
      return false;
    },
  });
  return found;
}

/**
 * What the decision analysis finds wrong with one FEEL text, by its codes: a
 * text too large for feelin, which it does not parse (`feel-too-long`), a text that
 * does not parse (`feel-syntax`), else one that writes a number with an
 * exponent (`feel-exponent`), else nothing. The same bound, the same parse and
 * the same walk as @designiq/decisions/analyze, so the engine can tell which
 * cell a finding of the analysis is about.
 */
export function feelProblemOf(
  as: "unary" | "expression",
  text: string,
): "feel-too-long" | "feel-syntax" | "feel-exponent" | undefined {
  if (isFeelTooLarge(text)) return "feel-too-long";
  const tree = parsed(as, text);
  if (!tree) return "feel-syntax";
  return exponentIn(tree, text) === undefined ? undefined : "feel-exponent";
}

/** what to write instead of a number with an exponent, when it has a plain form */
function plainNumber(literal: string): string {
  const number = Number(literal);
  return Number.isFinite(number) && !String(number).includes("e") ? ` (write ${String(number)})` : "";
}

/** a literal's kind; null fits any column, a variable or a call has none ("null" and undefined) */
function kindOf(node: FeelNode, text: string): Kind | "null" | "temporal" | undefined {
  switch (node.name) {
    case "StringLiteral":
      return "string";
    case "NumericLiteral":
      return "number";
    case "BooleanLiteral":
      return "boolean";
    case "null":
      return "null";
    case "DateTimeLiteral": {
      const head = node.firstChild;
      // @"2024-01-01" is a date, a time, a date and time or a duration by its text: a temporal column takes it
      if (head?.name === "AtLiteral") return "temporal";
      if (head?.name !== "DateTimeConstructor") return undefined;
      const constructor = childrenOf(head)
        .map((word) => text.slice(word.from, word.to))
        .join(" ");
      return constructor === "date" || constructor === "time" || constructor === "date and time"
        ? constructor
        : constructor === "duration"
          ? "duration"
          : undefined;
    }
    default:
      return undefined;
  }
}

const KIND_WORDS: Readonly<Record<Kind | "temporal", string>> = {
  string: "a string",
  number: "a number",
  boolean: "a boolean",
  date: "a date",
  time: "a time",
  "date and time": "a date and time",
  duration: "a duration",
  temporal: "a date, time or duration",
};

/** a literal a cell holds: its kind, its text, and whether it is a value the cell tests for (or returns) as such */
interface Literal {
  readonly kind: Kind | "temporal";
  readonly node: FeelNode;
  /** a value it tests for equality (bare, under `=` or `!=`, inside `not(...)`) or returns, not an ordering's or an interval's end */
  readonly value: boolean;
}

/** the comparisons that test for equality: `= "gold"` matches as `"gold"` does, `!= "gold"` as `not("gold")` */
const EQUALITY = new Set(["=", "!="]);

/** the literals of a unary test, `not(...)` included: values (`=` and `!=` operands too), comparisons' and intervals' ends */
function unaryLiterals(tree: FeelTree, text: string): Literal[] {
  const literals: Literal[] = [];
  const add = (node: FeelNode, value: boolean): void => {
    const kind = kindOf(node, text);
    if (kind !== undefined && kind !== "null") literals.push({ kind, node, value });
  };
  for (const part of childrenOf(tree.topNode)) {
    if (part.name !== "PositiveUnaryTests") continue;
    for (const test of childrenOf(part)) {
      const inner = test.firstChild;
      if (test.name !== "PositiveUnaryTest" || !inner) continue;
      if (inner.name !== "SimplePositiveUnaryTest") {
        add(inner, true);
        continue;
      }
      const op = inner.firstChild?.name === "CompareOp" ? text.slice(inner.firstChild.from, inner.firstChild.to) : "";
      for (const piece of childrenOf(inner)) {
        if (piece.name === "Interval") for (const end of childrenOf(piece)) add(end, false);
        else if (piece.name !== "CompareOp") add(piece, EQUALITY.has(op.trim()));
      }
    }
  }
  return literals;
}

/** an expression's literal: the whole expression, when it is one */
function expressionLiteral(tree: FeelTree, text: string): Literal | undefined {
  const node = tree.topNode.firstChild;
  const kind = node ? kindOf(node, text) : undefined;
  return node && kind !== undefined && kind !== "null" ? { kind, node, value: true } : undefined;
}

const fits = (literal: Kind | "temporal", column: Kind): boolean =>
  literal === "temporal" ? TEMPORAL.has(column) : literal === column;

/**
 * A string literal's value: without a backslash its text between the quotes (all
 * feelin's parseString changes is an escape), else FEEL's escapes read by FEEL
 * itself. An evaluation per literal costs about 10 µs, a table near 8 MB holds
 * tens of thousands of them (K13). The literal is one token of a text under the
 * cap, which feelin reads in a time that grows with its length alone.
 */
function stringValue(literal: string): string | undefined {
  if (!literal.includes("\\")) return literal.slice(1, -1);
  try {
    const { value } = evaluate(literal, {});
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** a string literal's value, read once per literal text for one table's check: cells repeat */
type StringValues = (literal: string) => string | undefined;

function stringValues(): StringValues {
  const known = new Map<string, string | undefined>();
  return (literal) => {
    if (!known.has(literal)) known.set(literal, stringValue(literal));
    return known.get(literal);
  };
}

/**
 * A column's allowed values when they are strings (and null) alone; undefined
 * when there are none or they test anything else (a range, a comparison, a
 * number): then they hold no list of strings to check a cell against.
 */
function allowedValues(
  values: FeelTextElement | undefined,
  valueOf: StringValues,
  feel: FeelChecks,
): AllowedValues | undefined {
  const text = values?.text ?? "";
  if (text.trim() === "") return undefined;
  // the common list, read without feelin: so a list over the cap or past the batch's steps still holds the cells
  const plain = plainStrings(text, valueOf);
  if (plain !== undefined) return plain.size > 0 ? { text, strings: plain } : undefined;
  if (oversized(text)) return undefined;
  const tree = feel.tree("unary", text);
  if (!tree || tree === UNCHECKED) return undefined;
  const parts = childrenOf(tree.topNode);
  if (parts.length !== 1 || parts[0]?.name !== "PositiveUnaryTests") return undefined;
  const strings = new Set<string>();
  for (const test of childrenOf(parts[0])) {
    const inner = test.firstChild;
    if (inner?.name === "null") continue;
    if (inner?.name !== "StringLiteral") return undefined;
    const value = valueOf(text.slice(inner.from, inner.to));
    if (value === undefined) return undefined;
    strings.add(value);
  }
  return strings.size > 0 ? { text, strings } : undefined;
}

/**
 * A list of string literals and nulls, `"a", "b", null`, read in one pass without feelin: its strings, or undefined
 * where the text holds anything else (a comment, another test, a space other than a blank, a tab or a line break).
 * A literal with an escape is read by FEEL itself (stringValue), in a text under the cap only.
 */
function plainStrings(text: string, valueOf: StringValues): Set<string> | undefined {
  const strings = new Set<string>();
  const blank = (at: number): boolean => " \t\n\r".includes(text[at] ?? "x");
  /** whether the text is over the cap, weighed once, at its first escape */
  let over: boolean | undefined;
  let at = 0;
  for (;;) {
    while (blank(at)) at++;
    if (text.startsWith("null", at) && !/[\p{L}\p{N}_?$.]/u.test(text[at + 4] ?? "")) at += 4;
    else if (text[at] === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      if (end >= text.length) return undefined;
      const literal = text.slice(at, end + 1);
      if (literal.includes("\\") && (over ??= oversized(text) !== undefined)) return undefined;
      const value = valueOf(literal);
      if (value === undefined) return undefined;
      strings.add(value);
      at = end + 1;
    } else return undefined;
    while (blank(at)) at++;
    if (at === text.length) return strings;
    if (text[at] !== ",") return undefined;
    at++;
  }
}

/** a column's words: its id, or its place when it has none */
const inputName = (column: InputClauseElement | undefined, n: number): string =>
  column?.id ? cut(column.id) : `input column ${n + 1}`;
const outputName = (column: OutputClauseElement | undefined, n: number): string =>
  column?.id ? cut(column.id) : `output column ${n + 1}`;
/**
 * A rule's words: its id, or its place in its decision's table when it has none
 * ("rule 2 of decision d", `decision` the decision's id as cut), since the
 * outline numbers its rows through the whole file. `rule` puts the kind word in
 * front of an id ("rule Rule_x").
 */
const ruleName = (rule: DecisionRuleElement, n: number, decision: string): string =>
  rule.id ? cut(rule.id) : `rule ${n + 1} of decision ${decision}`;
const ruleWords = (rule: DecisionRuleElement, n: number, decision: string): string =>
  rule.id ? `rule ${cut(rule.id)}` : ruleName(rule, n, decision);

const idsOf = (...ids: Array<string | undefined>): string[] => ids.filter((id): id is string => !!id);

/** a FEEL text to check: where it sits, the ids that name it, how it reads */
interface FeelSlot {
  readonly where: string;
  readonly ids: readonly string[];
  readonly text: string;
  readonly as: "unary" | "expression";
  /** what a broken text is: "is no FEEL unary test", "are no FEEL unary tests", "is no FEEL expression" */
  readonly broken: string;
  /** what a text over the cap does, "holds" (a cell, an expression) or "hold" (allowed values) */
  readonly holds: "holds" | "hold";
  /** what to do with a text over the cap: "split it into rules", "list fewer values" */
  readonly instead: string;
}

/** a cell: an input cell tests, an output cell is; its column's name, type and allowed values */
interface CellSlot extends FeelSlot {
  readonly verb: "tests" | "is";
  readonly columnName: string;
  readonly typeRef: string | undefined;
  readonly allowed: AllowedValues | undefined;
  readonly valueOf: StringValues;
}

/** a column's allowed values, as written and as the strings they hold */
interface AllowedValues {
  readonly text: string;
  readonly strings: ReadonlySet<string>;
}

/** a FEEL text's problem when it is too large for feelin: its size in words, never the text itself */
function sizeProblem(slot: FeelSlot): CellProblem | undefined {
  const size = oversized(slot.text);
  if (size === undefined) return undefined;
  const what = `${slot.where} ${slot.holds} ${feelSizeWords(size)}; ${slot.instead}`;
  return { code: "feel-too-long", what, ids: slot.ids };
}

/** a FEEL text's size, syntax or exponent problem, else its parse tree; undefined past the batch's bound */
function syntaxProblem(slot: FeelSlot, feel: FeelChecks): { problem: CellProblem } | { tree: FeelTree } | undefined {
  const tooLong = sizeProblem(slot);
  if (tooLong) return { problem: tooLong };
  const tree = feel.tree(slot.as, slot.text);
  if (tree === UNCHECKED) return undefined;
  if (!tree)
    return { problem: { code: "feel-syntax", what: `${slot.where} ${slot.broken}: ${cut(slot.text)}`, ids: slot.ids } };
  const exponent = exponentIn(tree, slot.text);
  if (exponent === undefined) return { tree };
  const what = `${slot.where} writes ${cut(exponent)} with an exponent, which FEEL does not have${plainNumber(exponent)}: ${cut(slot.text)}`;
  return { problem: { code: "feel-syntax", what, ids: slot.ids } };
}

/** the words of an expression's problems: an output cell's, a column's expression's, a literal expression's */
const EXPRESSION_WORDS = {
  broken: "is no FEEL expression",
  holds: "holds",
  instead: "compute part of it in a decision of its own",
} as const;
/** the words of a column's allowed values' problems */
const ALLOWED_WORDS = { broken: "are no FEEL unary tests", holds: "hold", instead: "list fewer values" } as const;

const problemOf = (checked: { problem: CellProblem } | { tree: FeelTree } | undefined): CellProblem | undefined =>
  checked !== undefined && "problem" in checked ? checked.problem : undefined;

/** a cell's problem: its syntax, then its literals' kind, then its strings against the allowed values */
function cellProblem(slot: CellSlot, feel: FeelChecks): CellProblem | undefined {
  const checked = syntaxProblem(slot, feel);
  if (checked === undefined) return undefined;
  if ("problem" in checked) return checked.problem;
  const { tree } = checked;
  const literals =
    slot.as === "unary"
      ? unaryLiterals(tree, slot.text)
      : [expressionLiteral(tree, slot.text)].filter((literal): literal is Literal => literal !== undefined);
  const columnKind = typeKind(slot.typeRef);
  const wrong = columnKind ? literals.find((literal) => !fits(literal.kind, columnKind)) : undefined;
  if (wrong) {
    const what = `${slot.where} ${slot.verb} ${KIND_WORDS[wrong.kind]}, but ${slot.columnName} is of type ${slot.typeRef}: ${cut(slot.text)}`;
    return { code: "cell-type", what, ids: slot.ids };
  }
  if (!slot.allowed) return undefined;
  for (const literal of literals) {
    if (!literal.value || literal.kind !== "string") continue;
    const written = slot.text.slice(literal.node.from, literal.node.to);
    const value = slot.valueOf(written);
    if (value === undefined || slot.allowed.strings.has(value)) continue;
    const what = `${slot.where} ${slot.verb} ${cut(written)}, which is not one of the allowed values of ${slot.columnName}: ${cut(slot.allowed.text)}`;
    return { code: "value-not-allowed", what, ids: slot.ids };
  }
  return undefined;
}

/**
 * What the hit policy needs: `all` for the hit policy itself, `outputs` for an
 * output column (what it needs of the output columns only; an unknown hit policy
 * or aggregation and an aggregation under another policy are no output column's
 * doing). An unknown hit policy or aggregation is named by the lists it is none
 * of, never by its text: derive drops a value it does not know and the outline
 * prints UNIQUE, so the file's text would reach the model.
 */
function hitPolicyProblems(decision: string, table: DecisionTableElement, of: "all" | "outputs"): CellProblem[] {
  const ids = [decision];
  const at = `decision ${cut(decision)}`;
  const policy = table.hitPolicy ?? "UNIQUE";
  if (!HIT_POLICIES.includes(policy)) {
    if (of === "outputs") return [];
    return [{ code: "hit-policy", what: `${at}: its hit policy is none of ${HIT_POLICIES.join(", ")}`, ids }];
  }
  const outputs = table.output ?? [];
  if (RANKING.has(policy) && !outputs.some((output) => (output.outputValues?.text ?? "").trim() !== "")) {
    const what = `${at}: hit policy ${policy} ranks the rules by the allowed values of the output columns, and no output column has any`;
    return [{ code: "hit-policy", what, ids }];
  }
  const aggregation = table.aggregation;
  if (aggregation === undefined) return [];
  if (!AGGREGATIONS.includes(aggregation)) {
    if (of === "outputs") return [];
    return [{ code: "hit-policy", what: `${at}: its aggregation is none of ${AGGREGATIONS.join(", ")}`, ids }];
  }
  if (policy !== "COLLECT") {
    if (of === "outputs") return [];
    return [
      { code: "hit-policy", what: `${at}: aggregation ${aggregation} needs hit policy COLLECT, not ${policy}`, ids },
    ];
  }
  if (outputs.length !== 1) {
    const what = `${at}: aggregation ${aggregation} needs exactly one output column, and the table has ${outputs.length}`;
    return [{ code: "hit-policy", what, ids }];
  }
  return [];
}

/** "1 input cell", "3 input columns" */
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * The problems of decision `decision`'s table within `scope` (the whole table
 * without one), in table order: the hit policy, the columns' own texts, then
 * rule by rule its arity and its cells. The engine refuses the first
 * (cellRefusal) before it writes anything. Its parses are the batch's (`feel`):
 * a text past their bound is not checked.
 */
export function tableProblems(
  decision: string,
  table: DecisionTableElement,
  scope?: CellScope,
  feel: FeelChecks = new FeelChecks(),
): CellProblem[] {
  const inputs = table.input ?? [];
  const outputs = table.output ?? [];
  const inScope = (list: readonly string[] | undefined, id: string | undefined): boolean =>
    scope === undefined || (id !== undefined && list?.includes(id) === true);
  const problems: CellProblem[] = [];
  const push = (problem: CellProblem | undefined): void => {
    if (problem) problems.push(problem);
  };
  const valueOf = stringValues();
  // each column's allowed values once, not once per cell
  const inputAllowed = new Map<number, AllowedValues | undefined>();
  const outputAllowed = new Map<number, AllowedValues | undefined>();
  const allowedOf = (
    memo: Map<number, AllowedValues | undefined>,
    n: number,
    values: FeelTextElement | undefined,
  ): AllowedValues | undefined => {
    if (!memo.has(n)) memo.set(n, allowedValues(values, valueOf, feel));
    return memo.get(n);
  };

  // the decision's and each column's words once, not once per rule or cell: a long id is cut once
  const decisionWords = cut(decision);
  const inputNames: string[] = [];
  const outputNames: string[] = [];
  const inputNameOf = (n: number): string => (inputNames[n] ??= inputName(inputs[n], n));
  const outputNameOf = (n: number): string => (outputNames[n] ??= outputName(outputs[n], n));

  if (scope === undefined || scope.hitPolicy) problems.push(...hitPolicyProblems(decision, table, "all"));
  else if (outputs.some((column) => inScope(scope.columns, column.id)))
    problems.push(...hitPolicyProblems(decision, table, "outputs"));

  inputs.forEach((column, n) => {
    if (!inScope(scope?.columns, column.id)) return;
    const name = inputNameOf(n);
    const ids = idsOf(decision, column.id);
    const expression = column.inputExpression?.text ?? "";
    // an empty expression reads nothing: the analysis warns, the blank template ships so
    if (expression.trim() !== "") {
      const where = `the expression of ${name}`;
      push(problemOf(syntaxProblem({ where, ids, text: expression, as: "expression", ...EXPRESSION_WORDS }, feel)));
    }
    const values = column.inputValues?.text ?? "";
    if (values.trim() !== "") {
      const where = `the allowed values of ${name}`;
      push(problemOf(syntaxProblem({ where, ids, text: values, as: "unary", ...ALLOWED_WORDS }, feel)));
    }
  });
  outputs.forEach((column, n) => {
    const values = column.outputValues?.text ?? "";
    if (!inScope(scope?.columns, column.id) || values.trim() === "") return;
    const where = `the allowed values of ${outputNameOf(n)}`;
    const ids = idsOf(decision, column.id);
    push(problemOf(syntaxProblem({ where, ids, text: values, as: "unary", ...ALLOWED_WORDS }, feel)));
  });

  const tableWords = `the table of decision ${decisionWords}`;
  (table.rule ?? []).forEach((rule, r) => {
    const wholeRule = inScope(scope?.rules, rule.id);
    const name = ruleName(rule, r, decisionWords);
    const when = rule.inputEntry ?? [];
    const then = rule.outputEntry ?? [];
    if (wholeRule) {
      const ids = idsOf(decision, rule.id);
      if (when.length !== inputs.length) {
        const what = `${ruleWords(rule, r, decisionWords)} has ${count(when.length, "input cell")}, but ${tableWords} has ${count(inputs.length, "input column")}`;
        push({ code: "arity", what, ids });
      }
      if (then.length !== outputs.length) {
        const what = `${ruleWords(rule, r, decisionWords)} has ${count(then.length, "output cell")}, but ${tableWords} has ${count(outputs.length, "output column")}`;
        push({ code: "arity", what, ids });
      }
    }
    inputs.forEach((column, c) => {
      const text = when[c]?.text ?? "";
      if (!(wholeRule || inScope(scope?.columns, column.id)) || isAny(text)) return;
      const columnName = inputNameOf(c);
      push(
        cellProblem(
          {
            where: `the cell of ${name} in ${columnName}`,
            ids: idsOf(decision, rule.id, column.id),
            text,
            as: "unary",
            broken: "is no FEEL unary test",
            holds: "holds",
            instead: "split it into rules",
            verb: "tests",
            columnName,
            typeRef: column.inputExpression?.typeRef,
            allowed: allowedOf(inputAllowed, c, column.inputValues),
            valueOf,
          },
          feel,
        ),
      );
    });
    outputs.forEach((column, c) => {
      const text = then[c]?.text ?? "";
      // an empty output cell yields null: the analysis warns, it is no FEEL to check
      if (!(wholeRule || inScope(scope?.columns, column.id)) || text.trim() === "") return;
      const columnName = outputNameOf(c);
      push(
        cellProblem(
          {
            where: `the cell of ${name} in ${columnName}`,
            ids: idsOf(decision, rule.id, column.id),
            text,
            as: "expression",
            ...EXPRESSION_WORDS,
            verb: "is",
            columnName,
            typeRef: column.typeRef,
            allowed: allowedOf(outputAllowed, c, column.outputValues),
            valueOf,
          },
          feel,
        ),
      );
    });
  });
  return problems;
}

/**
 * the problems of decision `decision`'s literal expression: it is one FEEL expression, without an exponent; its parse
 * the batch's (`feel`)
 */
export function literalProblems(decision: string, text: string, feel: FeelChecks = new FeelChecks()): CellProblem[] {
  const where = `the literal expression of decision ${cut(decision)}`;
  if (text.trim() === "") return [{ code: "feel-syntax", what: `${where} is empty`, ids: [decision] }];
  const slot = { where, ids: [decision], text, as: "expression", ...EXPRESSION_WORDS } as const;
  const problem = problemOf(syntaxProblem(slot, feel));
  return problem ? [problem] : [];
}

/**
 * The problem of a new decision's literal expression when it is over the cap, else none: the expression is weighed,
 * not parsed (its syntax is the analysis's to check, as before)
 */
export function newLiteralProblem(decision: string, text: string): CellProblem | undefined {
  const where = `the literal expression of decision ${cut(decision)}`;
  return sizeProblem({ where, ids: [decision], text, as: "expression", ...EXPRESSION_WORDS });
}

/**
 * A problem as the engine's refusal: `dmn-edit/<code>`, 422 (the gate's
 * category "model"), its message `op <n> (<verb>): <what>` when an operation
 * caused it, and the ids it names.
 */
export function cellRefusal(problem: CellProblem, at?: { op: number; verb: string }): EngineRefusal {
  const message = at ? `op ${at.op} (${at.verb}): ${problem.what}` : problem.what;
  return new EngineRefusal(problem.code, message, "model", {
    ...(at ? { op: at.op } : {}),
    // cut as the outline cuts an id: a long one's tail is no part of a result
    ids: problem.ids.map((id) => cut(id)),
  });
}
