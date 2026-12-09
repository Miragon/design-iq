/**
 * The overlap check of the decision analysis (analyze.ts, `rules-overlap`):
 * which rules of a UNIQUE table, or of an ANY table whose results differ, one
 * input can match together. UNIQUE allows one rule per input and ANY several
 * that agree, so such a pair violates the hit policy, which the simulator only
 * reports for an input that hits it.
 *
 * A pair is named only when that is certain from the model alone: the check
 * finds one input both rules match, and the engine's own unary tests (feelin's,
 * as the simulator evaluates a cell) accept it in every cell of both. A cell
 * it reads is "-" or empty, a number, string or boolean literal, a comparison
 * with a number (<, <=, >, >=, =, !=), a range of numbers ([a..b], (a..b),
 * ]a..b[ and their mixes), = or != with a string or a boolean, a list of these
 * of one kind, or not(...) of such a list. Anything else (a function, a name,
 * a date, a range read backwards, a list of mixed kinds) makes no claim for
 * the rule it stands in. A column whose value no one states as it is (an
 * expression that computes, another decision's result, no expression) makes a
 * claim only where both rules leave it open, and the columns that read one
 * variable take one value: the example is per variable. Its value is one the
 * variable's type and the columns' types and allowed values admit, never a
 * blank string (the simulator reads one as a missing value).
 *
 * Bounded: each later rule is charged its pairs with the earlier rules it is
 * compared with, times the columns compared, before it is compared; once a
 * charge would pass OVERLAP_BUDGET the check stops, and the analysis says
 * where. A rule the analysis already named as a duplicate or as shadowed is
 * not searched again: what overlaps it overlaps the rule that subsumes it.
 */
import type { DecisionView } from "@designiq/notations/derive";
import { evaluate, parseUnaryTests, unaryTest } from "feelin";

import { type DecisionVariable, isUntyped, variableOf } from "./model.ts";

/** at most this many pairs of cells in one table: pairs of rules times the columns they are compared on */
export const OVERLAP_BUDGET = 4_000_000;

/** a value of an example input: a number, a string or a boolean, as a scenario states it */
export type ExampleValue = string | number | boolean;

/** a node of feelin's lezer parse tree, as this module walks it */
export interface FeelTreeNode {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly firstChild: FeelTreeNode | null;
  readonly nextSibling: FeelTreeNode | null;
}

/** a parse of feelin's, as far as this module reads it */
export interface FeelTree {
  readonly topNode: FeelTreeNode;
}

/** numbers from `lo` to `hi`, each end included or not; an end at infinity is never included */
interface Range {
  readonly lo: number;
  readonly loIn: boolean;
  readonly hi: number;
  readonly hiIn: boolean;
}

/**
 * The values a cell accepts, of one kind: a value of another kind is not in
 * it, even where FEEL's not(...) would accept one, so a cell is never more
 * than what the engine matches (an example drawn from it is one the engine
 * accepts, and the check asks the engine again).
 */
export type Cell =
  | { readonly kind: "any" }
  | { readonly kind: "number"; readonly ranges: readonly Range[] }
  | { readonly kind: "string"; readonly values: ReadonlySet<string>; readonly negated: boolean }
  | { readonly kind: "boolean"; readonly values: ReadonlySet<boolean> };

const ANY: Cell = { kind: "any" };

/** "-" and "" both mean "any" in a decision table */
const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

/** a number as FEEL writes one in a cell: no exponent, no sign but a minus */
const PLAIN_NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;

const childrenOf = (node: FeelTreeNode): FeelTreeNode[] => {
  const out: FeelTreeNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) out.push(child);
  return out;
};

type Literal =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "boolean"; readonly value: boolean };

/** the value a literal node writes, when it is a number, a string or a boolean the check reads */
function literalOf(node: FeelTreeNode, text: string): Literal | undefined {
  const written = text.slice(node.from, node.to);
  if (node.name === "NumericLiteral") {
    return PLAIN_NUMBER.test(written) ? { kind: "number", value: Number(written) } : undefined;
  }
  if (node.name === "BooleanLiteral") {
    return written === "true" || written === "false" ? { kind: "boolean", value: written === "true" } : undefined;
  }
  if (node.name !== "StringLiteral" || written.length < 2 || !written.startsWith('"') || !written.endsWith('"')) {
    return undefined;
  }
  const inner = written.slice(1, -1);
  if (!inner.includes("\\")) return { kind: "string", value: inner };
  // an escape: the engine says what the literal is
  try {
    const value: unknown = evaluate(written, {}).value;
    return typeof value === "string" ? { kind: "string", value } : undefined;
  } catch {
    return undefined;
  }
}

const point = (value: number): Range => ({ lo: value, loIn: true, hi: value, hiIn: true });
const isEmpty = (r: Range): boolean => r.lo > r.hi || (r.lo === r.hi && !(r.loIn && r.hiIn));

/** ranges sorted by their start, the empty ones left out and the ones that meet or touch joined */
function normalized(ranges: readonly Range[]): Range[] {
  const sorted = ranges
    .filter((r) => !isEmpty(r))
    .sort((a, b) => a.lo - b.lo || (a.loIn === b.loIn ? 0 : a.loIn ? -1 : 1));
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && (r.lo < last.hi || (r.lo === last.hi && (r.loIn || last.hiIn)))) {
      if (r.hi > last.hi || (r.hi === last.hi && r.hiIn)) out[out.length - 1] = { ...last, hi: r.hi, hiIn: r.hiIn };
    } else out.push(r);
  }
  return out;
}

/** every number that none of `ranges` (normalized) holds */
function complementOf(ranges: readonly Range[]): Range[] {
  const out: Range[] = [];
  let lo = -Infinity;
  let loIn = false;
  for (const r of ranges) {
    out.push({ lo, loIn, hi: r.lo, hiIn: !r.loIn && Number.isFinite(r.lo) });
    lo = r.hi;
    loIn = !r.hiIn && Number.isFinite(r.hi);
  }
  out.push({ lo, loIn, hi: Infinity, hiIn: false });
  return normalized(out);
}

/** the numbers both ranges hold, maybe none (isEmpty) */
function bothOf(a: Range, b: Range): Range {
  const [lo, loIn] = a.lo === b.lo ? [a.lo, a.loIn && b.loIn] : a.lo > b.lo ? [a.lo, a.loIn] : [b.lo, b.loIn];
  const [hi, hiIn] = a.hi === b.hi ? [a.hi, a.hiIn && b.hiIn] : a.hi < b.hi ? [a.hi, a.hiIn] : [b.hi, b.hiIn];
  return { lo, loIn, hi, hiIn };
}

/** what a comparison accepts: `op` a CompareOp's text */
function comparison(op: string, literal: Literal): Cell | undefined {
  if (literal.kind === "number") {
    const v = literal.value;
    const ranges: Record<string, Range[]> = {
      "<": [{ lo: -Infinity, loIn: false, hi: v, hiIn: false }],
      "<=": [{ lo: -Infinity, loIn: false, hi: v, hiIn: true }],
      ">": [{ lo: v, loIn: false, hi: Infinity, hiIn: false }],
      ">=": [{ lo: v, loIn: true, hi: Infinity, hiIn: false }],
      "=": [point(v)],
      "!=": complementOf([point(v)]),
    };
    const out = Object.hasOwn(ranges, op) ? ranges[op] : undefined;
    return out && { kind: "number", ranges: out };
  }
  if (op !== "=" && op !== "!=") return undefined;
  if (literal.kind === "string") return { kind: "string", values: new Set([literal.value]), negated: op === "!=" };
  return { kind: "boolean", values: new Set([op === "=" ? literal.value : !literal.value]) };
}

/** what one positive unary test accepts (the only child of a PositiveUnaryTest) */
function testOf(node: FeelTreeNode, text: string): Cell | undefined {
  if (node.name === "SimplePositiveUnaryTest") {
    const parts = childrenOf(node);
    if (parts.length === 2 && parts[0]!.name === "CompareOp") {
      const literal = literalOf(parts[1]!, text);
      return literal && comparison(text.slice(parts[0]!.from, parts[0]!.to), literal);
    }
    if (parts.length === 1 && parts[0]!.name === "Interval") {
      const [open, start, dots, end, close] = childrenOf(parts[0]!);
      if (!open || !start || dots?.name !== ".." || !end || !close) return undefined;
      const [lo, hi] = [literalOf(start, text), literalOf(end, text)];
      // a range read backwards ([5..1]) the engine reads as it likes: no claim
      if (lo?.kind !== "number" || hi?.kind !== "number" || lo.value > hi.value) return undefined;
      const range = { lo: lo.value, loIn: open.name === "[", hi: hi.value, hiIn: close.name === "]" };
      return { kind: "number", ranges: normalized([range]) };
    }
    return undefined;
  }
  const literal = literalOf(node, text);
  if (!literal) return undefined;
  if (literal.kind === "number") return { kind: "number", ranges: [point(literal.value)] };
  if (literal.kind === "string") return { kind: "string", values: new Set([literal.value]), negated: false };
  return { kind: "boolean", values: new Set([literal.value]) };
}

/** the values either cell accepts, when both are of one kind and neither is negated */
function eitherOf(a: Cell, b: Cell): Cell | undefined {
  if (a.kind === "number" && b.kind === "number")
    return { kind: "number", ranges: normalized([...a.ranges, ...b.ranges]) };
  if (a.kind === "string" && b.kind === "string" && !a.negated && !b.negated) {
    return { kind: "string", values: new Set([...a.values, ...b.values]), negated: false };
  }
  if (a.kind === "boolean" && b.kind === "boolean")
    return { kind: "boolean", values: new Set([...a.values, ...b.values]) };
  return undefined;
}

/** what a list of positive unary tests (a PositiveUnaryTests node) accepts */
function listOf(node: FeelTreeNode, text: string): Cell | undefined {
  let out: Cell | undefined;
  for (const test of childrenOf(node)) {
    const parts = test.name === "PositiveUnaryTest" ? childrenOf(test) : [];
    const cell = parts.length === 1 ? testOf(parts[0]!, text) : undefined;
    if (!cell) return undefined;
    out = out ? eitherOf(out, cell) : cell;
    if (!out) return undefined;
  }
  return out;
}

/** the values of a cell's kind it does not accept */
function negationOf(cell: Cell): Cell | undefined {
  if (cell.kind === "number") return { kind: "number", ranges: complementOf(cell.ranges) };
  if (cell.kind === "string") return { kind: "string", values: cell.values, negated: !cell.negated };
  if (cell.kind === "boolean")
    return { kind: "boolean", values: new Set([true, false].filter((v) => !cell.values.has(v))) };
  return undefined;
}

/**
 * What a cell accepts, read from the parse of its text (which has no syntax
 * error), or undefined when it is of no shape the check reads.
 */
export function cellOf(tree: FeelTree, text: string): Cell | undefined {
  const top = childrenOf(tree.topNode);
  if (top.length === 1 && top[0]!.name === "Wildcard") return ANY;
  if (top.length === 1 && top[0]!.name === "PositiveUnaryTests") return listOf(top[0]!, text);
  if (top.length === 4 && top[0]!.name === "not" && top[2]!.name === "PositiveUnaryTests") {
    const list = listOf(top[2]!, text);
    return list && negationOf(list);
  }
  return undefined;
}

/** a text of unary tests read on its own (a column's allowed values): its cell, or undefined */
function readCell(text: string): Cell | undefined {
  let broken = false;
  let tree;
  try {
    tree = parseUnaryTests(text, {}, undefined);
    tree.iterate({
      enter(node) {
        if (node.type.isError) broken = true;
      },
    });
  } catch {
    return undefined;
  }
  return broken ? undefined : cellOf(tree, text);
}

/** whether some number is in both normalized range lists */
function rangesMeet(a: readonly Range[], b: readonly Range[]): boolean {
  const holds = (r: Range, x: number): boolean =>
    (x > r.lo || (r.loIn && x === r.lo)) && (x < r.hi || (r.hiIn && x === r.hi));
  for (const r of a) {
    for (const s of b) {
      const [lo, hi] = [Math.max(r.lo, s.lo), Math.min(r.hi, s.hi)];
      if (lo < hi || (lo === hi && holds(r, lo) && holds(s, lo))) return true;
    }
  }
  return false;
}

/** some value of `values` that `other` holds (or, `outside`, does not hold) */
function someOf<T>(values: ReadonlySet<T>, other: ReadonlySet<T>, outside: boolean): boolean {
  for (const v of values) if (other.has(v) !== outside) return true;
  return false;
}

/** whether some value is in both cells: the quick test of each pair of cells, which allocates nothing */
function meets(a: Cell, b: Cell): boolean {
  if (a.kind === "any" || b.kind === "any") return true;
  if (a.kind === "number" && b.kind === "number") return rangesMeet(a.ranges, b.ranges);
  if (a.kind === "boolean" && b.kind === "boolean") return someOf(a.values, b.values, false);
  if (a.kind !== "string" || b.kind !== "string") return false;
  if (a.negated && b.negated) return true;
  if (a.negated) return someOf(b.values, a.values, true);
  if (b.negated) return someOf(a.values, b.values, true);
  return a.values.size <= b.values.size ? someOf(a.values, b.values, false) : someOf(b.values, a.values, false);
}

/** the values both cells accept, or undefined when there are none */
function meet(a: Cell, b: Cell): Cell | undefined {
  if (a.kind === "any") return b;
  if (b.kind === "any") return a;
  if (a.kind === "number" && b.kind === "number") {
    const ranges = normalized(a.ranges.flatMap((r) => b.ranges.map((s) => bothOf(r, s))));
    return ranges.length > 0 ? { kind: "number", ranges } : undefined;
  }
  if (a.kind === "boolean" && b.kind === "boolean") {
    const values = new Set([...a.values].filter((v) => b.values.has(v)));
    return values.size > 0 ? { kind: "boolean", values } : undefined;
  }
  if (a.kind !== "string" || b.kind !== "string") return undefined;
  if (a.negated && b.negated) return { kind: "string", values: new Set([...a.values, ...b.values]), negated: true };
  const [listed, other] = a.negated ? [b, a] : [a, b];
  const values = new Set(
    [...listed.values].filter((v) => (other.negated ? !other.values.has(v) : other.values.has(v))),
  );
  return values.size > 0 ? { kind: "string", values, negated: false } : undefined;
}

/** a number in the range, a whole one where `integer`: an end it holds, else a whole number near its start */
function numberIn(r: Range, integer: boolean): number | undefined {
  const inside = (x: number): boolean => (x > r.lo || (r.loIn && x === r.lo)) && (x < r.hi || (r.hiIn && x === r.hi));
  const candidates: number[] = [];
  if (r.loIn) candidates.push(r.lo);
  if (r.hiIn) candidates.push(r.hi);
  if (Number.isFinite(r.lo)) candidates.push(Math.floor(r.lo) + 1);
  else candidates.push(Number.isFinite(r.hi) ? Math.ceil(r.hi) - 1 : 0);
  if (Number.isFinite(r.lo) && Number.isFinite(r.hi)) candidates.push((r.lo + r.hi) / 2);
  return candidates.find((x) => Number.isFinite(x) && inside(x) && (!integer || Number.isInteger(x)));
}

/** one value a cell accepts, never a blank string; undefined when it accepts none such */
function valueIn(cell: Cell, integer: boolean): ExampleValue | undefined {
  if (cell.kind === "number") {
    for (const r of cell.ranges) {
      const value = numberIn(r, integer);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  if (cell.kind === "boolean") return [...cell.values][0];
  if (cell.kind !== "string") return undefined;
  if (!cell.negated) return [...cell.values].find((v) => v.trim() !== "");
  for (let n = 1; ; n++) {
    const value = n === 1 ? "other" : `other ${n}`;
    if (!cell.values.has(value)) return value;
  }
}

/** whether the engine's unary test accepts the value, as the simulator evaluates a cell */
function accepts(text: string, value: ExampleValue): boolean {
  if (isAny(text)) return true;
  try {
    return unaryTest(text, { "?": value }).value === true;
  } catch {
    return false;
  }
}

type Family = "number" | "string" | "boolean";
const NUMBER_TYPES = new Set(["number", "integer", "long", "int", "double", "decimal", "float"]);
const INTEGER_TYPES = new Set(["integer", "long", "int"]);

/** the kind of value a typeRef admits: "any" where it states none, null where the check reads no such type */
function familyOf(typeRef: string): Family | "any" | null {
  if (isUntyped(typeRef)) return "any";
  const type = typeRef.trim().toLowerCase();
  if (NUMBER_TYPES.has(type)) return "number";
  return type === "string" || type === "boolean" ? type : null;
}

const narrowed = (a: Family | "any" | null, b: Family | "any" | null): Family | "any" | null =>
  a === null || b === null ? null : a === "any" ? b : b === "any" || b === a ? a : null;

/** the columns that read one variable a caller states: they take one value */
interface Group {
  readonly variable: string;
  readonly columns: number[];
  family: Family | "any" | null;
  integer: boolean;
}

/** the analysis's reading of one rule's cells, for the check */
export interface RuleCells {
  /** per input column: what its cell accepts, undefined where the check reads no such cell */
  readonly when: readonly (Cell | undefined)[];
  /** per output column: the value it yields as a key, undefined where it computes one */
  readonly then: readonly (string | undefined)[];
}

/** two rules one input matches together: the later rule's index, the earlier one's, and that input */
export interface Overlap {
  readonly later: number;
  readonly earlier: number;
  /** by variable, in the order of the columns that read them; a variable both rules leave open is not in it */
  readonly example: ReadonlyArray<readonly [string, ExampleValue]>;
}

export interface OverlapResult {
  readonly overlaps: Overlap[];
  /** the index of the first rule the check did not compare, when its bound stopped it */
  readonly stoppedAt?: number;
}

/** a rule the check compares: its index, its cells as compared (allowed values applied) and its results */
interface Compared {
  readonly index: number;
  readonly cells: readonly Cell[];
  readonly then: readonly (string | undefined)[];
}

/**
 * The overlaps of a decision table under UNIQUE or, with `differing`, ANY: for
 * each rule not in `skip`, the first earlier rule one input matches together
 * with it (under ANY, one whose result certainly differs), with that input.
 * `cells` is the analysis's reading of each rule; `variables` what a caller
 * states, and `produced` the names decisions bind, which no caller states.
 */
export function overlapsOf(
  view: DecisionView,
  cells: readonly RuleCells[],
  variables: readonly DecisionVariable[],
  produced: ReadonlySet<string>,
  skip: ReadonlySet<number>,
  differing: boolean,
): OverlapResult {
  const stated = new Map(variables.map((v) => [v.name, v]));
  const groups = new Map<string, Group>();
  const groupOf = view.inputs.map((input, c) => {
    const name = variableOf(input.expression);
    const variable = name === undefined || produced.has(name) ? undefined : stated.get(name);
    if (variable === undefined) return undefined;
    let group = groups.get(variable.name);
    if (group === undefined) {
      const type = variable.typeRef.trim().toLowerCase();
      group = {
        variable: variable.name,
        columns: [],
        family: familyOf(variable.typeRef),
        integer: INTEGER_TYPES.has(type),
      };
      groups.set(variable.name, group);
    }
    group.columns.push(c);
    group.family = narrowed(group.family, familyOf(input.typeRef));
    group.integer ||= INTEGER_TYPES.has(input.typeRef.trim().toLowerCase());
    return group;
  });
  // a column's allowed values: none (every value), what they accept, or null where the check does not read them
  const allowedText = view.inputs.map((input) => {
    const items = input.inputValues.filter((v) => v.trim() !== "");
    return items.length > 0 ? items.join(",") : undefined;
  });
  const allowed = allowedText.map((text) => (text === undefined ? undefined : (readCell(text) ?? null)));
  const read = view.inputs.map((_, c) => c).filter((c) => groupOf[c] !== undefined);
  const width = Math.max(1, read.length);

  /** a rule as the check compares it, or undefined where one of its cells makes no claim */
  const compared = (index: number): Compared | undefined => {
    const rule = view.rules[index]!;
    const of = cells[index];
    if (!of || rule.when.length !== view.inputs.length) return undefined;
    const out: Cell[] = [];
    for (let c = 0; c < view.inputs.length; c++) {
      if (isAny(rule.when[c]!)) {
        out.push(ANY);
        continue;
      }
      const group = groupOf[c];
      let cell = of.when[c];
      if (!group || !cell || cell.kind === "any" || group.family === null) return undefined;
      if (group.family !== "any" && cell.kind !== group.family) return undefined;
      const values = allowed[c];
      if (values === null) return undefined;
      if (values !== undefined) cell = meet(cell, values);
      if (!cell) return undefined;
      out.push(cell);
    }
    return { index, cells: out, then: of.then };
  };

  const differ = (a: Compared, b: Compared): boolean =>
    a.then.some((key, n) => key !== undefined && b.then[n] !== undefined && key !== b.then[n]);

  /** one input both rules match, checked by the engine's unary tests, or undefined */
  const exampleOf = (a: Compared, b: Compared): Array<[string, ExampleValue]> | undefined => {
    const example: Array<[string, ExampleValue]> = [];
    for (const group of groups.values()) {
      let cell: Cell | undefined = ANY;
      for (const c of group.columns) {
        cell = meet(cell, a.cells[c]!);
        cell = cell && meet(cell, b.cells[c]!);
        if (!cell) return undefined;
      }
      if (cell.kind === "any") continue;
      const value = valueIn(cell, group.integer);
      if (value === undefined) return undefined;
      for (const c of group.columns) {
        const text = allowedText[c];
        if (!accepts(view.rules[a.index]!.when[c]!, value) || !accepts(view.rules[b.index]!.when[c]!, value)) {
          return undefined;
        }
        if (text !== undefined && !accepts(text, value)) return undefined;
      }
      example.push([group.variable, value]);
    }
    return example;
  };

  const overlaps: Overlap[] = [];
  const earlier: Compared[] = [];
  let spent = 0;
  for (let index = 0; index < view.rules.length; index++) {
    const rule = compared(index);
    if (!rule) continue;
    if (!skip.has(index)) {
      const charge = earlier.length * width;
      if (spent + charge > OVERLAP_BUDGET) return { overlaps, stoppedAt: index };
      spent += charge;
      for (const before of earlier) {
        if (differing && !differ(before, rule)) continue;
        if (!read.every((c) => meets(before.cells[c]!, rule.cells[c]!))) continue;
        const example = exampleOf(before, rule);
        if (example) {
          overlaps.push({ later: index, earlier: before.index, example });
          break;
        }
      }
    }
    earlier.push(rule);
  }
  return { overlaps };
}

/**
 * The value an output cell yields as a key two cells compare by, read from
 * the parse of its text (which has no syntax error): a number, string or
 * boolean literal, or null; undefined where the cell computes its value.
 */
export function resultOf(tree: FeelTree, text: string): string | undefined {
  const top = childrenOf(tree.topNode);
  if (top.length !== 1) return undefined;
  if (top[0]!.name === "null") return "null";
  const literal = literalOf(top[0]!, text);
  return literal && JSON.stringify(literal.value);
}
