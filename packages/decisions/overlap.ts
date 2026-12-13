/**
 * The overlap check of the decision analysis (analyze.ts, `rules-overlap`):
 * which rules of a UNIQUE table, or of an ANY table whose results differ, one
 * input can match together. UNIQUE allows one rule per input and ANY several
 * that agree, so such a pair violates the hit policy, which the simulator only
 * reports for an input that hits it. Results differ where two literals of
 * other values stand under one key the engine reports a result by
 * (outputKeyOf): of output columns that share a key only the last counts, as
 * the engine keeps its value, and `__proto__` is none, as the engine sets a
 * result by assignment, which keeps no literal under that key. A rule that
 * writes a value no literal gives under `__proto__` or `toJSON` makes no
 * claim under ANY: the engine compares results by their JSON, and such a
 * value (a date, a duration, a context with a `toJSON`, a function) can
 * write the whole object the rule's results are kept in (hidingColumnsOf).
 *
 * A pair is named only when that is certain from the model alone: the check
 * finds one input both rules match, and the engine's own unary tests (feelin's,
 * as the simulator evaluates a cell) accept it in every cell of both. A cell
 * it reads is "-" or empty, a number, string or boolean literal, a comparison
 * with a number (<, <=, >, >=, =, !=), a range of numbers ([a..b], (a..b),
 * ]a..b[ and their mixes), = or != with a string or a boolean, a list of these
 * of one kind, or not(...) of such a list. Anything else (a function, a name,
 * a date, a range read backwards, a list of mixed kinds) makes no claim for
 * the rule it stands in. A column reads a variable when its expression is a
 * stated variable's name, of any script and of words too (`größe`, `Kunden
 * Typ`). A column whose value no one states as it is (an expression that
 * computes, another decision's result, no expression) makes a claim only
 * where both rules leave it open, and the columns that read one variable
 * take one value: the example is per variable. Its value is one the
 * variable's type and the columns' types and allowed values admit, never a
 * blank string (the simulator reads one as a missing value). A column's
 * allowed values are read once, when an example first needs them: a list of
 * literals as a cell writes them (a number, a string without an escape, a
 * boolean) as it is, any other list whole as the engine reads a cell, once
 * one pass over its text found only the shapes the check reads in a cell,
 * with at most MAX_SPACE_RUN code units of space in a row (mayReadAsCell). A
 * text of any other shape is not read, and never reaches the engine's
 * parser, which takes a time that grows faster than its text for one of many
 * tokens without a comma (20,000 words `x` took 5 seconds, 25,000 items `1.`
 * ran out of heap) and with the square of a long run of some space (79,000
 * U+1680 in a range took 34 seconds). They apply only when the value is
 * picked: a cell that excludes values takes one its column lists. A rule
 * with a cell in a column whose allowed values the check does not read makes
 * no claim, and so does a rule with a cell that holds a run of more than
 * MAX_SPACE_RUN code units of space (hasShortSpaceRuns): the engine parses a
 * cell again for each value it is asked about, in a time that grows with the
 * square of such a run (not, 10,000 U+2028 and (0), overlapped by 30 later
 * rules, took 8.8 seconds). A cell the engine refuses a value in that the
 * check read in it makes no claim from then on, nor does its rule.
 *
 * Bounded, since an editing engine analyses a decision before and after each
 * edit, and the Checks panel on each change: at most OVERLAP_BUDGET steps in
 * one analysis, which every decision table of the file shares (Steps), as the
 * analysis checks each of them (a bound per table let a file of 60 small tables
 * that each reached it take 12 seconds). A pair of rules the check looks at is
 * a step (under ANY, one more per output), each pair of cells it compares one
 * per value or range it walks (two lists of numbers side by side, a list of
 * strings looked up in the other), working out an example as many again (a
 * range costs that step: its number is an end, a whole number near its start or
 * the midpoint of its ends), and asking the engine about a cell what the
 * engine's parse of it takes (parseStepsOf): ENGINE_CALL_STEPS,
 * ENGINE_CHAR_STEPS per character of its text and ENGINE_LIST_STEPS per square
 * of its commas, as that parser takes a time that grows with the square of a
 * list's values and parses the cell again for each value it is asked about
 * (4,400 numbers each followed by U+1680, asked about by 6 later rules, took
 * 5.6 seconds); a cell and value the engine was asked about before cost
 * nothing. Reading a column's allowed values costs ALLOWED_VALUE_STEPS per
 * value, and for a list that is not one of literals and that the engine parses
 * what that parse takes on top (the pass before it is linear in the text and
 * costs nothing on top). The check reads them only where an example needs them,
 * so a table of one rule, a pair its cells rule out and a table past the bound
 * read none (it once read every column's first, the whole list with the
 * engine's parser: a table of one rule over 6,000 columns of 80 allowed ranges
 * took 6 seconds, and one column of 40,000 allowed numbers ran out of heap).
 * The engine is asked only once every variable has a value, so a pair one of
 * them rules out costs no engine call, and only then are the rounds of digits
 * that make a midpoint short run (`0.15` for `(0.1..0.2)`, at most 16 per
 * number): such an example ends in an overlap or in a rule the engine refuses
 * it in, which the check compares no more, so they run at most twice per rule
 * and variable, not once per pair. An overlap found costs a step per character
 * its finding holds: the ids of the decision and of both rules, and each
 * variable's name and value, which its message and its example write out
 * (heldBy: names of 100,000 letters that 10,000 rules overlapped with ran out
 * of heap). Once a step would pass the bound the check stops at the rule it
 * compares and compares no pair of a later table: the analysis says where it
 * stopped, in that table and in each later one where it would have compared a
 * pair. A rule the analysis already named as a duplicate or as shadowed is not
 * searched again: what overlaps it overlaps the rule that subsumes it.
 */
import type { DecisionView } from "@designiq/notations/derive";
import { parseUnaryTests, unaryTest } from "feelin";

import { type DecisionVariable, freeVariablesOf, isUntyped, outputKeyOf, variableOf } from "./model.ts";

/** at most this many steps in one analysis, for every table of the file (the module comment says what a step is) */
export const OVERLAP_BUDGET = 4_000_000;
/** the steps of asking the engine about one cell: this many, and ENGINE_CHAR_STEPS per character of the cell */
export const ENGINE_CALL_STEPS = 1_000;
export const ENGINE_CHAR_STEPS = 50;
/** the steps of reading one of a column's allowed values (allowedOf) */
const ALLOWED_VALUE_STEPS = 20;
/** the steps the engine's parser takes per square of a list's commas, besides those of asking about a cell of it */
const ENGINE_LIST_STEPS = 2;

/**
 * The steps one check takes in one analysis (analyzeDecision), which every
 * decision table of the file shares: a file of many tables is bounded as one
 * of them is. Once a step would pass `bound` the check stops, and every step
 * after it passes the bound too, so a later table is not checked, however few
 * steps it would take. `stop` is where it stopped, which the INFO of each
 * later table names.
 */
export class Steps {
  readonly bound: number;
  #spent = 0;
  /** which strings are blank, told once per analysis (blank) */
  readonly #blank = new Map<string, boolean>();
  /** the one copy of each string the analysis read (held) */
  readonly #strings = new Map<string, string>();

  constructor(bound: number) {
    this.bound = bound;
  }

  /** whether `n` more steps stay within the bound: false once they pass it, and from then on */
  take(n: number): boolean {
    this.#spent += n;
    return this.#spent <= this.bound;
  }

  /**
   * Whether a string is blank, which no example of the check is: told once per
   * string in the analysis, not once for each pair of rules whose cells hold
   * it (1,069 rules of a string of 7,400 spaces and one of their own took 3.4
   * seconds, trimming it for each pair).
   */
  blank(value: string): boolean {
    let blank = this.#blank.get(value);
    if (blank === undefined) this.#blank.set(value, (blank = value.trim() === ""));
    return blank;
  }

  /**
   * A cell as read, each string it holds the one copy the analysis keeps of
   * it: two cells or lists that hold a string then hold one string, which a
   * lookup tells equal at once, where two copies of it are compared whole (240
   * blank allowed values of 16,383 code units that a rule listed too were
   * compared with the rule's for each pair of 400 rules, 9 to 14 seconds).
   * Each string read is looked up once, as it is read.
   */
  held<T extends Cell | null | undefined>(cell: T): T {
    if (!cell || cell.kind !== "string") return cell;
    const values = new Set<string>();
    for (const value of cell.values) {
      let one = this.#strings.get(value);
      if (one === undefined) this.#strings.set(value, (one = value));
      values.add(one);
    }
    return { ...cell, values };
  }
}

/** what a step of the check returns when the bound stopped it */
const STOP = Symbol("stop");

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

/** a cell of strings */
type StringCell = Extract<Cell, { kind: "string" }>;

/** "-" and "" both mean "any" in a decision table */
const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

/** a number as FEEL writes one in a cell: no exponent, no sign but a minus */
const PLAIN_NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;

const childrenOf = (node: FeelTreeNode): FeelTreeNode[] => {
  const out: FeelTreeNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) out.push(child);
  return out;
};

export type Literal =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "boolean"; readonly value: boolean };

/** the value of a hex digit's code unit, -1 for any other */
function hexDigit(unit: number): number {
  if (unit >= 0x30 && unit <= 0x39) return unit - 0x30;
  const lower = unit | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1;
}

/**
 * The code units escapedString writes a string's value into: as many as the
 * longest string the check reads (MAX_STRING_UNITS), since an escape writes
 * no more code units than its text holds.
 */
const UNITS = new Uint16Array(16_384);

/**
 * The value of a string literal's text between its quotes, as the engine's
 * parser reads it (feelin's parseString, a regular expression): \", \\, \n,
 * \r and \t, a code point of 5 or 6 hex digits after \u, and a run of \u with
 * 1 to 4 hex digits each as UTF-16 code units, each letter in either case;
 * any other backslash stays as it is. Undefined where its reading fails (a
 * code point past U+10FFFF), or where the text is longer than a string the
 * check reads (UNITS). Read in one pass over its code units: the engine was
 * once asked for it (3,000 rules of 100 strings "\n" took 5 seconds), and a
 * callback for each escape took 0.6 seconds for a file of 2,600,000 of them,
 * where main took none. No run of \u escapes in a text this short is longer
 * than the engine builds.
 */
function escapedString(inner: string): string | undefined {
  if (inner.length > UNITS.length) return undefined;
  let length = 0;
  for (let at = 0; at < inner.length;) {
    const unit = inner.charCodeAt(at);
    if (unit !== 0x5c) {
      UNITS[length++] = unit;
      at++;
      continue;
    }
    const next = inner.charCodeAt(at + 1);
    const lower = next | 0x20;
    if (next === 0x22 || next === 0x5c) UNITS[length++] = next;
    else if (lower === 0x6e) UNITS[length++] = 0x0a;
    else if (lower === 0x72) UNITS[length++] = 0x0d;
    else if (lower === 0x74) UNITS[length++] = 0x09;
    else if (lower !== 0x75 || hexDigit(inner.charCodeAt(at + 2)) === -1) {
      // any other backslash stays, and the text after it is read on
      UNITS[length++] = 0x5c;
      at++;
      continue;
    } else {
      let point = 0;
      let digits = 0;
      for (let d; digits < 6 && (d = hexDigit(inner.charCodeAt(at + 2 + digits))) !== -1; digits++) {
        point = point * 16 + d;
      }
      if (digits >= 5) {
        if (point > 0x10ffff) return undefined;
        if (point > 0xffff) {
          UNITS[length++] = 0xd800 + ((point - 0x10000) >> 10);
          UNITS[length++] = 0xdc00 + ((point - 0x10000) & 0x3ff);
        } else UNITS[length++] = point;
        at += 2 + digits;
        continue;
      }
      // a run of \u with 1 to 4 hex digits each, each one code unit
      while (inner.charCodeAt(at) === 0x5c && (inner.charCodeAt(at + 1) | 0x20) === 0x75) {
        let code = 0;
        let n = 0;
        for (let d; n < 4 && (d = hexDigit(inner.charCodeAt(at + 2 + n))) !== -1; n++) code = code * 16 + d;
        if (n === 0) break;
        UNITS[length++] = code;
        at += 2 + n;
      }
      continue;
    }
    at += 2;
  }
  const chunks: string[] = [];
  for (let from = 0; from < length; from += 4_096) {
    // apply, not a spread: a spread of a typed array goes through its iterator, three times as slow
    chunks.push(
      String.fromCharCode.apply(null, UNITS.subarray(from, Math.min(length, from + 4_096)) as unknown as number[]),
    );
  }
  return chunks.join("");
}

/**
 * At most this many code units in a string the check reads, in a cell, an
 * allowed value or a result: V8 hashes a longer string by its length alone,
 * and a set's first lookup of a string finds it among the strings of its
 * hash in V8's one table of strings for the process, so each such string is
 * compared with every one as long (2 columns of 200 allowed strings of 17,000
 * characters and 40 rules took 12 seconds). A longer one makes no claim.
 */
export const MAX_STRING_UNITS = 16_383;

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
  if (written.length > MAX_STRING_UNITS + 2) return undefined;
  const inner = written.slice(1, -1);
  if (!inner.includes("\\")) return { kind: "string", value: inner };
  const value = escapedString(inner);
  return value === undefined ? undefined : { kind: "string", value };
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
  return literal && literalCell(literal);
}

/** what a literal accepts: its value */
function literalCell(literal: Literal): Cell {
  if (literal.kind === "number") return { kind: "number", ranges: [point(literal.value)] };
  if (literal.kind === "string") return { kind: "string", values: new Set([literal.value]), negated: false };
  return { kind: "boolean", values: new Set([literal.value]) };
}

/**
 * What a list of positive unary tests (a PositiveUnaryTests node) accepts:
 * the values any of them does (joinedOf). Gathered in one pass and joined
 * once, so a long list costs what its items do.
 */
function listOf(node: FeelTreeNode, text: string): Cell | undefined {
  const tests: Cell[] = [];
  for (const test of childrenOf(node)) {
    const parts = test.name === "PositiveUnaryTest" ? childrenOf(test) : [];
    const cell = parts.length === 1 ? testOf(parts[0]!, text) : undefined;
    if (!cell) return undefined;
    tests.push(cell);
  }
  return joinedOf(tests);
}

/**
 * What a list of tests accepts: the values any of them does, when they are of
 * one kind and, in a list of more than one, none is a != of a string.
 */
function joinedOf(tests: readonly Cell[]): Cell | undefined {
  if (tests.length <= 1) return tests[0];
  const kind = tests[0]!.kind;
  if (tests.some((cell) => cell.kind !== kind)) return undefined;
  if (kind === "number") {
    const ranges: Range[] = [];
    for (const cell of tests) if (cell.kind === "number") ranges.push(...cell.ranges);
    return { kind, ranges: normalized(ranges) };
  }
  if (kind === "string") {
    const values = new Set<string>();
    for (const cell of tests) {
      if (cell.kind !== "string" || cell.negated) return undefined;
      for (const v of cell.values) values.add(v);
    }
    return { kind, values, negated: false };
  }
  if (kind === "boolean") {
    const values = new Set<boolean>();
    for (const cell of tests) if (cell.kind === "boolean") for (const v of cell.values) values.add(v);
    return { kind, values };
  }
  return undefined;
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

/**
 * The code units feelin reads as space between two tokens somewhere. U+1680
 * and U+FEFF it reads as space in some places only (after an item that ends
 * in a number, for one), as in others it takes them for the start of a name:
 * the pass lets them through where it lets space through, and feelin's parse
 * decides.
 */
const SPACE: ReadonlySet<number> = new Set([
  0x09, 0x0a, 0x0b, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008,
  0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
]);
/**
 * At most this many code units of space in a row in a text the check hands
 * feelin's parser (mayReadAsCell), which takes a time that grows with the
 * square of a run of some of them: U+1680 and U+FEFF where it takes them for
 * a name, U+2028 and U+2029 after `not` (79,000 U+1680 in a range took 34
 * seconds, 60,000 U+2028 after not 40). Runs this short keep its parse within
 * what the text is charged (parseStepsOf).
 */
export const MAX_SPACE_RUN = 100;

/**
 * Whether a text holds no run of more than MAX_SPACE_RUN code units of space
 * (SPACE) between its tokens, told in one pass: a rule's cell with a longer
 * run is not read for the overlap check, which would ask the engine about it
 * once per value it tries, and the engine parses the cell each time, in a
 * time that grows with the square of the run. The space in a string is no
 * run, as mayReadAsCell reads it: the engine reads a string in a time its
 * length bounds. A text with a comment is refused, as mayReadAsCell refuses
 * one: a quote in it would start no string, and the space after it is a run.
 */
export function hasShortSpaceRuns(text: string): boolean {
  let run = 0;
  let inString = false;
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at);
    if (inString) {
      if (unit === 0x5c) at++;
      else if (unit === 0x22) inString = false;
    } else if (unit === 0x22) {
      inString = true;
      run = 0;
    } else if (unit === 0x2f && (text.charCodeAt(at + 1) === 0x2a || text.charCodeAt(at + 1) === 0x2f)) {
      return false;
    } else if (!SPACE.has(unit)) run = 0;
    else if (++run > MAX_SPACE_RUN) return false;
  }
  return true;
}
const isDigit = (unit: number): boolean => unit >= 0x30 && unit <= 0x39;
const isSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdfff;
const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * Whether a text of unary tests may read as a cell (cellOf), told by one pass
 * over it in a time its length bounds, without a regular expression: true
 * only where it is "-", a list of items or not(...) of one, an item a literal
 * (a number of the PLAIN_NUMBER shape, a string feelin reads as one, true or
 * false), a comparison (<, <=, >, >=, =, !=) with one, or a range of two
 * numbers between [, ( or ] and ], ) or [, with space as feelin reads it
 * between the tokens, at most MAX_SPACE_RUN code units of it in a row. Every
 * text cellOf reads is of these shapes, but for one with a comment (a range
 * with one before its closing bracket), which this refuses, and one with a
 * longer run of space. feelin's parser takes a time that grows faster than
 * its text for one of many tokens and no comma (20,000 words `x` took 5
 * seconds, and 25,000 items `1.` ran out of heap, which ends the process),
 * and with the square of a long run of some space (MAX_SPACE_RUN), which no
 * text of these shapes holds: an item is a few tokens with short runs of
 * space between them, so the parse takes what parseStepsOf charges.
 */
export function mayReadAsCell(text: string): boolean {
  let at = 0;
  const unit = (offset = 0): number => text.charCodeAt(at + offset);
  /** space, false where it is a run of more than MAX_SPACE_RUN code units */
  const space = (): boolean => {
    const start = at;
    while (at < text.length && SPACE.has(unit())) at++;
    return at - start <= MAX_SPACE_RUN;
  };
  const word = (w: string): boolean => {
    if (!text.startsWith(w, at)) return false;
    at += w.length;
    return true;
  };
  /** a number of the PLAIN_NUMBER shape: an optional minus, digits, and a point with digits after them, or only those */
  const number = (): boolean => {
    const start = at;
    if (unit() === 0x2d) at++;
    const digits = at;
    while (isDigit(unit())) at++;
    if (unit() === 0x2e && isDigit(unit(1))) {
      at++;
      while (isDigit(unit())) at++;
      return true;
    }
    if (at > digits) return true;
    at = start;
    return false;
  };
  /** a string feelin reads as one: no quote, line break (LF) or lone surrogate inside but after a backslash */
  const string = (): boolean => {
    if (unit() !== 0x22) return false;
    for (let i = at + 1; i < text.length;) {
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        at = i + 1;
        return true;
      }
      if (c === 0x5c) {
        // feelin reads any character after a backslash as the string's
        if (i + 1 >= text.length) return false;
        i += isHighSurrogate(text.charCodeAt(i + 1)) && isLowSurrogate(text.charCodeAt(i + 2)) ? 3 : 2;
      } else if (isHighSurrogate(c) && isLowSurrogate(text.charCodeAt(i + 1))) i += 2;
      else if (c === 0x0a || isSurrogate(c)) return false;
      else i++;
    }
    return false;
  };
  const literal = (): boolean => number() || word("true") || word("false") || string();
  const item = (): boolean => {
    if (word("<=") || word(">=") || word("!=") || word("<") || word(">") || word("=")) {
      return space() && literal();
    }
    const open = text[at];
    if (open === "[" || open === "(" || open === "]") {
      at++;
      if (!space() || !number() || !space() || !word("..") || !space() || !number() || !space()) return false;
      const close = text[at];
      at++;
      return close === "]" || close === ")" || close === "[";
    }
    return literal();
  };
  /** items, a comma between each two, and space at both ends */
  const list = (): boolean => {
    for (;;) {
      if (!space() || !item() || !space()) return false;
      if (text[at] !== ",") return true;
      at++;
    }
  };
  if (!space()) return false;
  if (text[at] === "-") {
    at++;
    if (!space()) return false;
    if (at === text.length) return true;
    at = 0;
    space();
  }
  if (word("not")) {
    if (!space() || text[at] !== "(") return false;
    at++;
    if (!list() || text[at] !== ")") return false;
    at++;
  } else if (!list()) return false;
  return space() && at === text.length;
}

/** a string literal as a cell writes it: no escape, no quote and no line break inside (feelin reads none in one) */
const PLAIN_STRING = /^"[^"\\\n]*"$/;

/** the value an item writes where it is a literal as a cell writes it: a number, a string without an escape, a boolean */
function plainLiteralOf(item: string): Literal | undefined {
  if (PLAIN_NUMBER.test(item)) return { kind: "number", value: Number(item) };
  if (item === "true" || item === "false") return { kind: "boolean", value: item === "true" };
  return PLAIN_STRING.test(item) ? { kind: "string", value: item.slice(1, -1) } : undefined;
}

/**
 * The steps of the engine's parse of a text: those of asking about a cell of
 * it, and ENGINE_LIST_STEPS per square of its commas, as the parser takes a
 * time that grows with the square of a list's values (20,000 numbers took 2.5
 * seconds, 20,000 ranges 14, and 40,000 numbers ran out of heap). Every comma
 * counts, one in a string too: that costs more than it takes, never less.
 */
function parseStepsOf(text: string): number {
  let commas = 0;
  for (let at = text.indexOf(","); at !== -1; at = text.indexOf(",", at + 1)) commas++;
  return ENGINE_CALL_STEPS + ENGINE_CHAR_STEPS * text.length + ENGINE_LIST_STEPS * commas * commas;
}

/**
 * What a column's allowed values accept, the items extract split them into
 * (`"a","b"` the items `"a"` and `"b"`): undefined where there are none (every
 * value), null where the check does not read them, STOP where reading them
 * would pass the bound. ALLOWED_VALUE_STEPS per item; a list of literals as a
 * cell writes them (plainLiteralOf) is read as it is, which is how the engine
 * reads it, any other the engine parses whole, as it reads a cell, for what
 * its parser takes on top (parseStepsOf), once one pass found only shapes the
 * check reads in it (mayReadAsCell): a text of another shape is not read.
 */
function allowedOf(
  inputValues: readonly string[],
  spend: (n: number) => boolean,
): Cell | null | undefined | typeof STOP {
  if (inputValues.length === 0) return undefined;
  if (!spend(ALLOWED_VALUE_STEPS * inputValues.length)) return STOP;
  const items = inputValues.filter((v) => v.trim() !== "");
  if (items.length === 0) return undefined;
  // an item longer than a string the check reads is not read, nor are the column's other values (MAX_STRING_UNITS)
  if (items.some((item) => item.length > MAX_STRING_UNITS + 2)) return null;
  const literals: Cell[] = [];
  for (const item of items) {
    const literal = plainLiteralOf(item.trim());
    if (literal === undefined) break;
    literals.push(literalCell(literal));
  }
  if (literals.length === items.length) return joinedOf(literals) ?? null;
  const text = items.join(",");
  if (!mayReadAsCell(text)) return null;
  if (!spend(parseStepsOf(text))) return STOP;
  return readCell(text) ?? null;
}

/** whether `r`, which starts no later than `s` ends, ends before `s` does: the one a walk of two lists moves past */
const endsFirst = (r: Range, s: Range): boolean => r.hi < s.hi || (r.hi === s.hi && !r.hiIn && s.hiIn);

/** whether some number is in both normalized range lists: one walk of both, side by side */
function rangesMeet(a: readonly Range[], b: readonly Range[]): boolean {
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (!isEmpty(bothOf(a[i]!, b[j]!))) return true;
    if (endsFirst(a[i]!, b[j]!)) i++;
    else j++;
  }
  return false;
}

/** the numbers both normalized range lists hold, normalized: one walk of both, side by side */
function rangesBoth(a: readonly Range[], b: readonly Range[]): Range[] {
  const out: Range[] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const both = bothOf(a[i]!, b[j]!);
    if (!isEmpty(both)) out.push(both);
    if (endsFirst(a[i]!, b[j]!)) i++;
    else if (endsFirst(b[j]!, a[i]!)) j++;
    else {
      i++;
      j++;
    }
  }
  return out;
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
    const ranges = rangesBoth(a.ranges, b.ranges);
    return ranges.length > 0 ? { kind: "number", ranges } : undefined;
  }
  if (a.kind === "boolean" && b.kind === "boolean") {
    const values = new Set([...a.values].filter((v) => b.values.has(v)));
    return values.size > 0 ? { kind: "boolean", values } : undefined;
  }
  if (a.kind !== "string" || b.kind !== "string") return undefined;
  if (a.negated && b.negated) return { kind: "string", values: new Set([...a.values, ...b.values]), negated: true };
  // the listed values of the shorter list (or of the one that lists them) that the other accepts
  const [listed, other] = a.negated ? [b, a] : b.negated || a.values.size <= b.values.size ? [a, b] : [b, a];
  const values = new Set<string>();
  for (const v of listed.values) if (other.values.has(v) !== other.negated) values.add(v);
  return values.size > 0 ? { kind: "string", values, negated: false } : undefined;
}

/** the values or ranges a cell lists, at least one: what reading it once costs */
function sizeOf(cell: Cell): number {
  if (cell.kind === "number") return Math.max(1, cell.ranges.length);
  if (cell.kind === "string") return Math.max(1, cell.values.size + (cell.negated ? 1 : 0));
  return 1;
}

/**
 * The steps comparing two cells takes (meets, meet), at least one: the
 * values or ranges the comparison walks. Two lists of numbers it walks side
 * by side, a list of strings it looks up in the other one, the shorter of two
 * or the one that lists them where the other excludes, and two exclusions it
 * joins.
 */
function stepsOf(a: Cell, b: Cell): number {
  if (a.kind === "number" && b.kind === "number") return Math.max(1, a.ranges.length, b.ranges.length);
  if (a.kind !== "string" || b.kind !== "string") return 1;
  if (a.negated && b.negated) return Math.max(1, a.values.size, b.values.size);
  if (a.negated || b.negated) return Math.max(1, (a.negated ? b : a).values.size);
  return Math.max(1, Math.min(a.values.size, b.values.size));
}

/** a short number strictly between two finite numbers: `from`, one between them, to as few digits as stay between */
function shortBetween(lo: number, hi: number, from: number): number {
  for (let digits = 1; digits < 17; digits++) {
    const x = Number(from.toPrecision(digits));
    if (x > lo && x < hi) return x;
  }
  return from;
}

/** whether `x` is a number of the range, a whole one where `integer` */
function fitsIn(r: Range, integer: boolean, x: number): boolean {
  const inside = (x > r.lo || (r.loIn && x === r.lo)) && (x < r.hi || (r.hiIn && x === r.hi));
  return Number.isFinite(x) && inside && (!integer || Number.isInteger(x));
}

/** a value picked for an example: as it is, or the midpoint of a range's ends, which shortIn makes short */
type Pick =
  | { readonly value: ExampleValue; readonly midpointOf?: undefined }
  | { readonly value: number; readonly midpointOf: Range };

/**
 * A number in the range, a whole one where `integer`: an end it holds, else
 * a whole number near its start, else the midpoint of its ends (in an
 * integer column the whole number nearest it, which finds one where adding
 * one to the start gives the start again, past 2 ** 53). A few comparisons,
 * the one step the check counts for a range: the midpoint is made short only
 * once the example it is in has every value (shortIn).
 */
function numberIn(r: Range, integer: boolean): Pick | undefined {
  if (r.loIn && fitsIn(r, integer, r.lo)) return { value: r.lo };
  if (r.hiIn && fitsIn(r, integer, r.hi)) return { value: r.hi };
  const near = Number.isFinite(r.lo) ? Math.floor(r.lo) + 1 : Number.isFinite(r.hi) ? Math.ceil(r.hi) - 1 : 0;
  if (fitsIn(r, integer, near)) return { value: near };
  const mid = r.lo / 2 + r.hi / 2;
  const from = integer ? Math.round(mid) : mid;
  return fitsIn(r, integer, from) ? { value: from, midpointOf: r } : undefined;
}

/**
 * `mid`, the midpoint numberIn picked in the range, to as few digits as stay
 * in it (`0.15` for `(0.1..0.2)`, not the midpoint's binary noise): at most
 * 16 rounds of digits, and `mid` itself where none is shorter.
 */
function shortIn(r: Range, integer: boolean, mid: number): number {
  const short = shortBetween(r.lo, r.hi, mid);
  return fitsIn(r, integer, short) ? short : mid;
}

/** one value a cell accepts, never a blank string (as `steps` tells it); undefined when it accepts none such */
function pickIn(cell: Cell, integer: boolean, steps: Steps): Pick | undefined {
  if (cell.kind === "number") {
    for (const r of cell.ranges) {
      const pick = numberIn(r, integer);
      if (pick !== undefined) return pick;
    }
    return undefined;
  }
  if (cell.kind === "boolean") {
    const [value] = cell.values;
    return value === undefined ? undefined : { value };
  }
  if (cell.kind !== "string") return undefined;
  if (!cell.negated) {
    for (const value of cell.values) if (!steps.blank(value)) return { value };
    return undefined;
  }
  for (let n = 1; ; n++) {
    const value = n === 1 ? "other" : `other ${n}`;
    if (!cell.values.has(value)) return { value };
  }
}

/** whether the engine's unary test accepts the value, as the simulator evaluates a cell */
function accepts(text: string, value: ExampleValue): boolean {
  try {
    return unaryTest(text, { "?": value }).value === true;
  } catch {
    return false;
  }
}

/** a word of a FEEL name: letters, digits and `_` of any script */
const NAME_WORD = /^[\p{L}\p{N}_]+$/u;

/**
 * The variable a column reads as it is: its expression is a stated
 * variable's name, of ASCII (variableOf) or of words of any script with one
 * space between them (`größe`, `Kunden Typ`) that the engine reads as that
 * one name; undefined for anything else.
 */
function readName(expression: string, stated: ReadonlyMap<string, DecisionVariable>): string | undefined {
  const ascii = variableOf(expression);
  if (ascii !== undefined) return ascii;
  const text = expression.trim();
  const variable = stated.get(text);
  if (variable === undefined || /^\p{N}/u.test(text) || !text.split(" ").every((word) => NAME_WORD.test(word))) {
    return undefined;
  }
  let one = readAsOne.get(variable);
  if (one === undefined) {
    const read = freeVariablesOf(text);
    readAsOne.set(variable, (one = read.length === 1 && read[0] === text));
  }
  return one ? text : undefined;
}

/**
 * Whether the engine reads a stated variable's name as that one name, asked
 * once per analysis (freeVariablesOf, which parses it): no step counts that,
 * and each column that reads it asked again (12 tables of 5,000 columns that
 * read `größe` took 6.3 seconds, 4.1 on main, when the engine evaluated it).
 */
const readAsOne = new WeakMap<DecisionVariable, boolean>();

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
  /** per output column: the number of the literal it yields (ResultNumbers), undefined where it computes one */
  readonly then: readonly (number | undefined)[];
  /**
   * under ANY: the rule writes a value no literal gives in a column hidingColumnsOf names, which can hide its
   * results from the engine's comparison, so it makes no claim that they differ
   */
  hides: boolean;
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
  /** the index of the rule the check was comparing when its bound stopped it: neither it nor a later one is named */
  readonly stoppedAt?: number;
}

/** a rule the check compares: its index, its cells as the check reads them and its results */
interface Compared {
  readonly index: number;
  readonly cells: readonly Cell[];
  readonly then: readonly (number | undefined)[];
  /**
   * the check makes no claim on it from then on: one of its cells stands in a column whose allowed values it does not
   * read, or the engine accepted no value the check read in one of its cells
   */
  refused: boolean;
  /** the check reads the allowed values of every column it has a cell in: known once an example first needed them */
  admitted: boolean;
}

/**
 * The variables a caller states, by name, and each one's type as the check
 * reads it: worked out once per analysis (its list of variables), not once
 * per table. 10,000 tables that each read a variable of their own took 12
 * seconds, and 1,000 tables that read one variable whose type is 4,000,000
 * characters long 14.
 */
const statedOf = new WeakMap<readonly DecisionVariable[], ReadonlyMap<string, DecisionVariable>>();
const typeOf = new WeakMap<DecisionVariable, { readonly family: Family | "any" | null; readonly integer: boolean }>();
function stated(variables: readonly DecisionVariable[]): ReadonlyMap<string, DecisionVariable> {
  let byName = statedOf.get(variables);
  if (byName === undefined) statedOf.set(variables, (byName = new Map(variables.map((v) => [v.name, v]))));
  return byName;
}

/**
 * The variables the engine binds a stated value to, worked out once per
 * analysis: it keeps a scenario's values by variable id on a plain object, so
 * a variable whose id is empty, __proto__ (a value under it binds nothing) or
 * another's too (two InputData without an id share "", an InputData's id can
 * be a free variable's "free:<name>") may be bound to nothing or to another
 * value, and its column makes no claim.
 */
const bindableOf = new WeakMap<readonly DecisionVariable[], ReadonlySet<DecisionVariable>>();
function bindable(variables: readonly DecisionVariable[]): ReadonlySet<DecisionVariable> {
  let bound = bindableOf.get(variables);
  if (bound === undefined) {
    const ids = new Map<string, number>();
    for (const v of variables) ids.set(v.id, (ids.get(v.id) ?? 0) + 1);
    bound = new Set(variables.filter((v) => v.id !== "" && v.id !== "__proto__" && ids.get(v.id) === 1));
    bindableOf.set(variables, bound);
  }
  return bound;
}
function variableType(variable: DecisionVariable): {
  readonly family: Family | "any" | null;
  readonly integer: boolean;
} {
  let type = typeOf.get(variable);
  if (type === undefined) {
    type = { family: familyOf(variable.typeRef), integer: INTEGER_TYPES.has(variable.typeRef.trim().toLowerCase()) };
    typeOf.set(variable, type);
  }
  return type;
}

/**
 * The overlaps of a decision table under UNIQUE or, with `differing`, ANY: for
 * each rule not in `skip`, the first earlier rule one input matches together
 * with it (under ANY, one whose result certainly differs), with that input.
 * `cells` is the analysis's reading of each rule; `variables` what a caller
 * states, and `produced` the names decisions bind, which no caller states.
 * `unparsed` are the input columns whose expression the analysis reports as
 * no valid FEEL: the engine reads null there, so they make no claim (a form
 * feed around a name, which JavaScript's trim takes away and FEEL does not).
 * `steps` are the check's in the analysis, which the tables before this one
 * took from too: once they are spent, the first pair the check would compare
 * is where it stops.
 */
export function overlapsOf(
  view: DecisionView,
  cells: readonly RuleCells[],
  variables: readonly DecisionVariable[],
  produced: ReadonlySet<string>,
  unparsed: ReadonlySet<number>,
  skip: ReadonlySet<number>,
  differing: boolean,
  steps: Steps,
): OverlapResult {
  const byName = stated(variables);
  const groups = new Map<string, Group>();
  const groupOf = view.inputs.map((input, c) => {
    if (unparsed.has(c)) return undefined;
    const name = readName(input.expression, byName);
    // a variable named __proto__ the engine never binds (it binds each on a plain object), so its column sees null
    const variable = name === undefined || produced.has(name) || name === "__proto__" ? undefined : byName.get(name);
    if (variable === undefined || !bindable(variables).has(variable)) return undefined;
    let group = groups.get(variable.name);
    if (group === undefined) {
      const { family, integer } = variableType(variable);
      group = { variable: variable.name, columns: [], family, integer };
      groups.set(variable.name, group);
    }
    group.columns.push(c);
    group.family = narrowed(group.family, familyOf(input.typeRef));
    group.integer ||= INTEGER_TYPES.has(input.typeRef.trim().toLowerCase());
    return group;
  });
  const read = view.inputs.map((_, c) => c).filter((c) => groupOf[c] !== undefined);

  /** whether the check may take `n` more steps: false once they pass the bound of the analysis */
  const spend = (n: number): boolean => steps.take(n);

  // the columns' allowed values read so far (allowedOf), each the first time an example needed them
  const allowed = new Map<number, Cell | null | undefined>();
  const allowedAt = (c: number): Cell | null | undefined | typeof STOP => {
    if (allowed.has(c)) return allowed.get(c);
    const values = allowedOf(view.inputs[c]!.inputValues, spend);
    if (values === STOP) return STOP;
    const held = steps.held(values);
    allowed.set(c, held);
    return held;
  };

  /** a rule as the check compares it, or undefined where one of its cells makes no claim */
  const compared = (index: number): Compared | undefined => {
    const rule = view.rules[index]!;
    const of = cells[index];
    if (!of || rule.when.length !== view.inputs.length || (differing && of.hides)) return undefined;
    const out: Cell[] = [];
    for (let c = 0; c < view.inputs.length; c++) {
      if (isAny(rule.when[c]!)) {
        out.push(ANY);
        continue;
      }
      const group = groupOf[c];
      const cell = of.when[c];
      if (!group || !cell || cell.kind === "any" || group.family === null) return undefined;
      if (group.family !== "any" && cell.kind !== group.family) return undefined;
      // a cell no value of the variable's type passes (a blank string alone, no whole number) matches no input
      if (pickIn(cell, group.integer, steps) === undefined) return undefined;
      out.push(cell);
    }
    return { index, cells: out, then: of.then, refused: false, admitted: false };
  };

  const results = resultColumnsOf(view);
  const differ = (a: Compared, b: Compared): boolean =>
    results.some((n) => a.then[n] !== undefined && b.then[n] !== undefined && a.then[n] !== b.then[n]);

  /**
   * One input both rules match by the cells as the check reads them, each
   * variable's value one its columns' allowed values admit; undefined when
   * there is none, STOP when the bound stopped it. Asks the engine nothing:
   * a variable no value of which both rules accept rules a pair out before
   * the engine is asked about any other. A midpoint is made short only once
   * every variable has a value: such an example ends in an overlap or in a
   * rule the engine refuses it in, which the check compares no more, so the
   * rounds of digits run at most twice per rule and variable, not per pair.
   */
  const exampleOf = (a: Compared, b: Compared): Array<[string, ExampleValue]> | undefined | typeof STOP => {
    const example: Array<[string, ExampleValue]> = [];
    // the midpoints picked, by their place in the example, and the range and column type each was picked for
    const midpoints: Array<[number, number, Range, boolean]> = [];
    for (const group of groups.values()) {
      let cell: Cell | undefined = ANY;
      for (const c of group.columns) {
        // each meet costs what its own two cells hold: the second meets what the earlier columns carried, which a
        // count of the two rules' cells missed (50 columns that carried an exclusion of 10,000 strings past an open
        // cell took 5.7 seconds for 150 rules at 45,770 steps)
        for (const rule of [a, b]) {
          if (!spend(stepsOf(cell, rule.cells[c]!))) return STOP;
          cell = meet(cell, rule.cells[c]!);
          if (!cell) return undefined;
        }
      }
      if (cell.kind === "any") continue;
      // the lists of strings allowed where the cell excludes strings: a value is picked from them, not their rest
      const lists: StringCell[] = [];
      for (const c of group.columns) {
        const values = allowedAt(c);
        if (values === STOP) return STOP;
        if (values === null) return undefined;
        if (values === undefined) continue;
        if (cell.kind === "string" && cell.negated && values.kind === "string" && !values.negated) {
          lists.push(values);
          continue;
        }
        if (!spend(stepsOf(cell, values))) return STOP;
        cell = meet(cell, values);
        if (!cell) return undefined;
      }
      if (lists.length > 0) {
        const value = listedIn(cell, lists);
        if (value === STOP || value === undefined) return value;
        example.push([group.variable, value]);
        continue;
      }
      if (!spend(sizeOf(cell))) return STOP;
      const pick = pickIn(cell, group.integer, steps);
      if (pick === undefined) return undefined;
      if (pick.midpointOf) midpoints.push([example.length, pick.value, pick.midpointOf, group.integer]);
      example.push([group.variable, pick.value]);
    }
    for (const [at, mid, range, integer] of midpoints) example[at]![1] = shortIn(range, integer, mid);
    return example;
  };

  /**
   * A string every list holds and the cell does not exclude, never a blank
   * one; looks at the values of the shortest list, one step each per list.
   */
  const listedIn = (cell: Cell, lists: StringCell[]): string | undefined | typeof STOP => {
    if (cell.kind !== "string") return undefined;
    const [shortest, ...rest] = [...lists].sort((x, y) => x.values.size - y.values.size);
    for (const v of shortest!.values) {
      if (!spend(lists.length)) return STOP;
      if (!steps.blank(v) && cell.values.has(v) !== cell.negated && rest.every((list) => list.values.has(v))) {
        return v;
      }
    }
    return undefined;
  };

  /**
   * The rule of the two with a cell in a column whose allowed values the check
   * does not read, undefined where neither has one: asked of a rule before an
   * example of it is first worked out, so allowed values are read only where
   * an example needs them.
   */
  const unread = (a: Compared, b: Compared): Compared | undefined | typeof STOP => {
    for (const rule of [a, b]) {
      if (rule.admitted) continue;
      for (const c of read) {
        if (rule.cells[c]!.kind === "any") continue;
        const values = allowedAt(c);
        if (values === STOP) return STOP;
        if (values === null) return rule;
      }
      rule.admitted = true;
    }
    return undefined;
  };

  // the engine's verdicts by cell text and value: what it was asked once costs nothing again
  const verdicts = new Map<string, Map<ExampleValue, boolean>>();
  /** whether the engine accepts the value in a cell the check read (not "-"), STOP when asking would pass the bound */
  const engineAccepts = (text: string, value: ExampleValue): boolean | typeof STOP => {
    let known = verdicts.get(text);
    const verdict = known?.get(value);
    if (verdict !== undefined) return verdict;
    if (!spend(parseStepsOf(text))) return STOP;
    if (known === undefined) verdicts.set(text, (known = new Map()));
    const accepted = accepts(text, value);
    known.set(value, accepted);
    return accepted;
  };

  /** the rule of the two with a cell the engine does not accept the example in, undefined when both accept it */
  const refusing = (
    a: Compared,
    b: Compared,
    example: ReadonlyArray<readonly [string, ExampleValue]>,
  ): Compared | undefined | typeof STOP => {
    for (const [variable, value] of example) {
      for (const c of groups.get(variable)!.columns) {
        for (const rule of [a, b]) {
          // a cell of "-" or none accepts it, which its reading says: its text, which can be as long as spaces make
          // it, is read once per rule, not once per pair (a "-" within 4 MB of spaces, trimmed again for each rule its
          // rule overlapped, took 13 seconds)
          if (rule.cells[c]!.kind === "any") continue;
          const verdict = engineAccepts(view.rules[rule.index]!.when[c]!, value);
          if (verdict === STOP) return STOP;
          if (!verdict) return rule;
        }
      }
    }
    return undefined;
  };

  const overlaps: Overlap[] = [];
  const earlier: Compared[] = [];
  for (let index = 0; index < view.rules.length; index++) {
    const rule = compared(index);
    if (!rule) continue;
    const stopped = { overlaps, stoppedAt: index };
    if (!skip.has(index)) {
      for (const before of earlier) {
        // a pair of rules is a step, and under ANY one more per result differ walks, whether the rules write it or not
        if (!spend(differing ? 1 + results.length : 1)) return stopped;
        if (before.refused || (differing && !differ(before, rule))) continue;
        let all = true;
        for (const c of read) {
          if (!spend(stepsOf(before.cells[c]!, rule.cells[c]!))) return stopped;
          if (!meets(before.cells[c]!, rule.cells[c]!)) {
            all = false;
            break;
          }
        }
        if (!all) continue;
        const unclaimed = unread(before, rule);
        if (unclaimed === STOP) return stopped;
        if (unclaimed !== undefined) {
          unclaimed.refused = true;
          if (unclaimed === rule) break;
          continue;
        }
        const example = exampleOf(before, rule);
        if (example === STOP) return stopped;
        if (example === undefined) continue;
        // the engine's own unary tests decide: a cell that refuses what the check read in it makes its rule unclaimed
        const refused = refusing(before, rule, example);
        if (refused === STOP) return stopped;
        if (refused !== undefined) {
          refused.refused = true;
          if (refused === rule) break;
          continue;
        }
        if (!spend(heldBy(view, before.index, index, example))) return stopped;
        overlaps.push({ later: index, earlier: before.index, example });
        break;
      }
    }
    if (!rule.refused) earlier.push(rule);
  }
  return { overlaps };
}

/** the most digits numberText writes after the point; a number that needs more is written as JavaScript writes it */
const MAX_FRACTION_DIGITS = 100;

/**
 * A number as a cell writes it, without an exponent (1000000000000000000000,
 * 0.0000001); one too small for its digits (5e-324) as JavaScript writes it.
 * Its digits are JavaScript's own, the point moved by the exponent: no Intl
 * format, which took 30 microseconds a number made for each (52,900 overlaps
 * of number columns took 5.2 seconds), and one of 100 fraction digits, made
 * once, threw on Node 20 as the module loaded.
 */
export function numberText(value: number): string {
  return digitsOf(value, MAX_FRACTION_DIGITS);
}

/** a number as numberText writes it, but never with an exponent (5e-324 as its 324 fraction digits) */
export function numberDigits(value: number): string {
  return digitsOf(value, Infinity);
}

/** a number without an exponent where it needs at most `maxFraction` digits after the point */
function digitsOf(value: number, maxFraction: number): string {
  if (Object.is(value, -0)) return "-0";
  const text = String(value);
  const e = text.indexOf("e");
  if (e < 0) return text;
  const sign = text.startsWith("-") ? "-" : "";
  const mantissa = text.slice(sign.length, e);
  const dot = mantissa.indexOf(".");
  const digits = dot < 0 ? mantissa : mantissa.slice(0, dot) + mantissa.slice(dot + 1);
  const point = (dot < 0 ? mantissa.length : dot) + Number(text.slice(e + 1));
  if (point <= 0) {
    if (digits.length - point > maxFraction) return text;
    return `${sign}0.${"0".repeat(-point)}${digits}`;
  }
  if (point >= digits.length) return sign + digits + "0".repeat(point - digits.length);
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * The UTF-8 bytes JSON writes for a string, its quotes left out: a quote or a
 * backslash as two, a control character as two or six, a lone surrogate as
 * six, any other character as UTF-8 does (one to three bytes, four for a pair
 * of surrogates).
 */
function writtenBytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20) n += c === 0x08 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d ? 2 : 6;
    else if (c === 0x22 || c === 0x5c) n += 2;
    else if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        n += 4;
        i++;
      } else n += 6;
    } else if (c >= 0xd800 && c <= 0xdfff) n += 6;
    else n += 3;
  }
  return n;
}

/**
 * what a finding on an overlap writes besides its ids, names and values: its keys, its code, its message's words and
 * its places (the decision's, the rule's and the earlier rule's, 37 characters and their digits)
 */
export const FINDING_CHARS = 260;

/**
 * what each variable of a finding's example writes besides its name and
 * value: two quotes, a colon and a comma in the example, a space and a comma
 * in the message (left out, 53 one-letter variables wrote 590,066 bytes where
 * 500,000 were counted)
 */
export const VARIABLE_CHARS = 8;

/**
 * The steps each byte an overlap's finding writes costs: the findings of a
 * file write at most an eighth of the bound, 500,000 bytes. A host's answer
 * holds them more than once (designIQ local's as its text and as structured
 * content, the text escaped once more): at a step a character they wrote up
 * to 4,000,000 characters, an answer of 11 to 22 MB for a file of 26 KB,
 * which designIQ local refused where main answers.
 */
export const WRITE_STEPS = 8;

/**
 * The UTF-8 bytes the finding on an overlap writes out as JSON, WRITE_STEPS each:
 * the decision's id, twice each rule's id (in the message and as `rule` or
 * `earlier`) and each variable's name (in the message and the example), each
 * value as the message writes it and as the example does (a number's digits,
 * a string three times: escaped once more in the message), JSON's escapes
 * included, VARIABLE_CHARS a variable and FINDING_CHARS. A finding for
 * every overlap of a rule with long names or a long value held more than
 * memory does, and counted by their characters alone, a control character
 * JSON writes as six and a number of 309 digits counted as 23 made the
 * findings six times the bound.
 */
function heldBy(
  view: DecisionView,
  earlier: number,
  later: number,
  example: ReadonlyArray<readonly [string, ExampleValue]>,
): number {
  const ids = writtenBytes(view.rules[earlier]!.id) + writtenBytes(view.rules[later]!.id);
  let held = FINDING_CHARS + writtenBytes(view.id) + 2 * ids;
  for (const [name, value] of example) {
    held += VARIABLE_CHARS + 2 * writtenBytes(name);
    if (typeof value === "number") held += numberText(value).length + String(value).length;
    else if (typeof value === "string") held += 3 * writtenBytes(value) + 6;
    else held += 10;
  }
  return WRITE_STEPS * held;
}

/**
 * The output columns that tell two rules' results apart: the engine keys a
 * rule's results by outputKeyOf, so of columns that share a key the last
 * one's value is the result, and only it differs or not. It sets each by
 * assignment, and a literal assigned to `__proto__` is no key of the object
 * it builds (null makes the object's prototype, and a string, number or
 * boolean is dropped): a column keyed so tells none apart. A value an entry
 * computes there is another matter (hidingColumnsOf).
 */
export function resultColumnsOf(view: DecisionView): number[] {
  const lastOfKey = new Map<string, number>();
  view.outputs.forEach((output, n) => lastOfKey.set(outputKeyOf(output), n));
  lastOfKey.delete("__proto__");
  return [...lastOfKey.values()];
}

/** the keys under which a value an entry computes can hide a rule's other results (hidingColumnsOf) */
const HIDING_KEYS: ReadonlySet<string> = new Set(["__proto__", "toJSON"]);

/**
 * Per output column, whether a value no literal gives can hide every other
 * result of the rule that writes it there. The engine compares the results
 * of rules under ANY by the JSON of the object it keeps each rule's results
 * in, and JSON calls a `toJSON` the object has. A value an entry computes
 * under `__proto__` (a date, a duration, a context with a `toJSON`) becomes
 * the object's prototype, and its `toJSON` then writes the object; under
 * `toJSON`, a function (`string`, `upper case`) does the same. Two rules that
 * write such a value can thus agree in what the engine compares however
 * their other results differ: a rule that writes one there (a computed
 * entry, one with a syntax error or an exponent, anything but a literal)
 * makes no claim under ANY.
 */
export function hidingColumnsOf(view: DecisionView): boolean[] {
  return view.outputs.map((output) => HIDING_KEYS.has(outputKeyOf(output)));
}

/**
 * The value an output cell yields, read from the parse of its text (which has
 * no syntax error): a number, string or boolean literal, or null; undefined
 * where the cell computes its value.
 */
export function resultOf(tree: FeelTree, text: string): Literal | null | undefined {
  const top = childrenOf(tree.topNode);
  if (top.length !== 1) return undefined;
  if (top[0]!.name === "null") return null;
  return literalOf(top[0]!, text);
}

/** the number of the result null, an empty or missing entry's or the literal's (ResultNumbers) */
export const NULL_RESULT = 0;

/**
 * The numbers a table gives the results its rules write under ANY, which the
 * checks compare instead of their text: one per literal as the engine compares
 * it (by its JSON, so an infinite number is null), and one per text that
 * computes a result, a text longer than a string the check reads one of its
 * own, which no other equals (two such rules may agree all the same, which
 * makes no claim). Compared by their text, results of 16,400 code units that
 * differ at their end were each compared with all the others as long (V8
 * hashes a longer string by its length alone, MAX_STRING_UNITS: 1,430 rules
 * took 11 seconds), and one result of 3,885
 * tabs in 2,000 rules was compared whole for each pair (3.5 seconds).
 */
export class ResultNumbers {
  readonly #strings = new Map<string, number>();
  readonly #others = new Map<string, number>();
  readonly #texts = new Map<string, number>();
  #next = NULL_RESULT + 1;

  /** the number of a literal result, NULL_RESULT for null; a string is no longer than MAX_STRING_UNITS (literalOf) */
  literal(value: Literal | null): number {
    if (value === null) return NULL_RESULT;
    if (value.kind === "string") return this.#numberOf(this.#strings, value.value);
    const json = JSON.stringify(value.value);
    return json === "null" ? NULL_RESULT : this.#numberOf(this.#others, json);
  }

  /** the number of a text that computes a result */
  text(text: string): number {
    return text.length > MAX_STRING_UNITS ? this.#next++ : this.#numberOf(this.#texts, text);
  }

  #numberOf(numbers: Map<string, number>, key: string): number {
    let number = numbers.get(key);
    if (number === undefined) numbers.set(key, (number = this.#next++));
    return number;
  }
}
