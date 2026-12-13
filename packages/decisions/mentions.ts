/**
 * Whether a decision's text mentions a variable's name on its own, not as a
 * part of a longer name: the wiring check's question for each decision a
 * decision requires (`requirement-unused`, analyze.ts). An occurrence of the
 * name's code units counts where the character before it and the one after it
 * are no name characters (a letter, a digit or `_` of any script), or where it
 * touches the text's edge; only those two are checked, whatever the name holds
 * between them. A word boundary (`\b`) knows ASCII letters only, so a name that
 * starts or ends in another letter (`Übertrag`) never matched, and a
 * requirement it is read through was reported unused (review L23). The text is
 * read as it is: a name in a string literal or a comment counts, and a name
 * with a space matches one space only.
 *
 * A search of the text for each required decision visited every occurrence of
 * the name, each one inside a longer name too, and searched the text again for
 * each requirement: 500 names `x`, `xx`, ... against a string literal of 200,000
 * x's took 29 seconds, and 2,000 requirements of a text of 1 MB that names none
 * of them took 6.6. A MentionIndex reads a decision's text once into its runs
 * of name characters, so a name of one word is a lookup, and a name that holds
 * another character is searched where its first word can start a run.
 * A run longer than 16,383 code units is keyed by its number (TextNumbers),
 * not by itself: V8 hashes such a string by its length alone.
 * Isomorphic: regexes and a typed array, nothing Node-bound.
 */

import { MAX_HASHED_UNITS, TextNumbers } from "./text-numbers.ts";

/** a letter, a digit or `_` of any script: a character a FEEL name runs on with */
const NAME_CHAR = /[\p{L}\p{N}_]/u;
/** a maximal run of name characters */
const RUNS = /[\p{L}\p{N}_]+/gu;
/** a name of name characters alone */
const ONE_WORD = /^[\p{L}\p{N}_]+$/u;
/** the name characters from a place on, to the end of their run */
const RUN_REST = /[\p{L}\p{N}_]*/uy;

/**
 * the failed occurrences of a name of several words after which its search turns to the places its first or last
 * word starts a run: a search of every occurrence costs the name's length at each one
 */
export const FAILED_MAX = 32;

/** each code unit of the BMP read once: 0 not yet, 1 no name character, 2 a name character */
const BMP = new Uint8Array(0x10000);

/** whether the code point `point` is a name character (NAME_CHAR) */
function isNamePoint(point: number): boolean {
  if (point >= 0x10000) return NAME_CHAR.test(String.fromCodePoint(point));
  let known = BMP[point]!;
  if (known === 0) BMP[point] = known = NAME_CHAR.test(String.fromCharCode(point)) ? 2 : 1;
  return known === 2;
}

const isHigh = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;
const pointOf = (high: number, low: number): number => ((high - 0xd800) << 10) + (low - 0xdc00) + 0x10000;

/**
 * whether the character before `at` (at > 0) is a name character: a surrogate pair that ends there as one character,
 * any other unit as itself, a lone half of a pair too
 */
function nameBefore(text: string, at: number): boolean {
  const unit = text.charCodeAt(at - 1);
  if (isLow(unit) && at >= 2) {
    const high = text.charCodeAt(at - 2);
    if (isHigh(high)) return isNamePoint(pointOf(high, unit));
  }
  return isNamePoint(unit);
}

/** whether the character at `at` (at < length) is a name character, read as nameBefore reads one */
function nameAt(text: string, at: number): boolean {
  const unit = text.charCodeAt(at);
  if (isHigh(unit) && at + 1 < text.length) {
    const low = text.charCodeAt(at + 1);
    if (isLow(low)) return isNamePoint(pointOf(unit, low));
  }
  return isNamePoint(unit);
}

/** whether an occurrence of `length` units at `at` stands on its own: no name character right before or after it */
const onItsOwn = (text: string, at: number, length: number): boolean =>
  (at === 0 || !nameBefore(text, at)) && (at + length >= text.length || !nameAt(text, at + length));

/**
 * A name as its search reads it, worked out once per required decision:
 * - `never`: the empty name, which nothing mentions;
 * - `word`: name characters alone, a mention of which is a whole run of the text;
 * - `edge`: a name that starts with the second half of a surrogate pair or ends with the first, which a saved file
 *   cannot hold (UTF-8 has no lone half) but a live document can: it is searched occurrence by occurrence;
 * - `others`: no name character at all, a mention of which lies in a run of other characters and touches no name
 *   character;
 * - `words`: name characters and others, a mention of which holds its first and its last word as whole runs, at
 *   their offsets in the name.
 */
export type NameShape =
  | { readonly kind: "never" | "word" | "edge" | "others"; readonly name: string }
  | {
      readonly kind: "words";
      readonly name: string;
      readonly first: string;
      readonly firstAt: number;
      readonly last: string;
      readonly lastAt: number;
    };

/** the shape of the name `name` (NameShape) */
export function nameShape(name: string): NameShape {
  if (name === "") return { kind: "never", name };
  if (ONE_WORD.test(name)) return { kind: "word", name };
  if (isLow(name.charCodeAt(0)) || isHigh(name.charCodeAt(name.length - 1))) return { kind: "edge", name };
  let first: RegExpExecArray | undefined;
  let last: RegExpExecArray | undefined;
  for (const word of name.matchAll(RUNS)) {
    first ??= word;
    last = word;
  }
  if (first === undefined || last === undefined) return { kind: "others", name };
  return { kind: "words", name, first: first[0], firstAt: first.index, last: last[0], lastAt: last.index };
}

/** the first index from `from` on of `starts` (ascending) whose place, less `offset`, lies after `place` */
function placeAfter(starts: readonly number[], offset: number, place: number, from: number): number {
  let low = from;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (starts[middle]! - offset <= place) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** what a MentionIndex did, for the tests that count its work */
export interface MentionWork {
  /** texts read into their runs */
  runs: number;
  /** occurrences of a name tested */
  occurrences: number;
  /** places a name of several words was tested at after its search turned to its words' runs */
  candidates: number;
  /** searches of the text for a name of several words from such a place */
  searches: number;
}

/**
 * One decision's text, read only as far as a question needs: its runs of name
 * characters, each with the places it starts, on the first question about a
 * name of name characters; its stretches of other characters on the first one
 * about a name without any. Exact: it answers what a search of every
 * occurrence answers (the module's header).
 */
export class MentionIndex {
  readonly #text: string;
  readonly #failedMax: number;
  #runs: Map<string | number, number[]> | undefined;
  /** the runs longer than MAX_HASHED_UNITS, each keyed in #runs by its number here */
  #long: TextNumbers | undefined;
  #others: string | undefined;
  readonly work: MentionWork = { runs: 0, occurrences: 0, candidates: 0, searches: 0 };

  /** `failedMax` is FAILED_MAX unless a test asks for another */
  constructor(text: string, options: { failedMax?: number } = {}) {
    this.#text = text;
    this.#failedMax = options.failedMax ?? FAILED_MAX;
  }

  /**
   * the key of the run `run` in #runs: itself, or where it is longer than MAX_HASHED_UNITS its number, which `add`
   * gives it where it has none (else undefined: no run of the text is that one)
   */
  #keyOf(run: string, add: boolean): string | number | undefined {
    if (run.length <= MAX_HASHED_UNITS) return run;
    this.#long ??= new TextNumbers();
    return add ? this.#long.numberOf(run) : this.#long.find(run);
  }

  /** each maximal run of name characters, with the places it starts in order */
  #runIndex(): Map<string | number, number[]> {
    if (this.#runs !== undefined) return this.#runs;
    const runs = new Map<string | number, number[]>();
    for (const run of this.#text.matchAll(RUNS)) {
      const key = this.#keyOf(run[0], true)!;
      const starts = runs.get(key);
      if (starts) starts.push(run.index);
      else runs.set(key, [run.index]);
    }
    this.work.runs++;
    return (this.#runs = runs);
  }

  /** the places the run `word` starts, in order; undefined where no run of the text is `word` */
  #startsOf(word: string): number[] | undefined {
    const runs = this.#runIndex();
    const key = this.#keyOf(word, false);
    return key === undefined ? undefined : runs.get(key);
  }

  /**
   * each stretch of other characters without its first unit where a name character comes before it and without its
   * last unit where one follows, joined by a name character (`a`): a name without any holds none, so it is found in
   * one of them, and where it touches no name character
   */
  #otherStretches(): string {
    if (this.#others !== undefined) return this.#others;
    const text = this.#text;
    const stretches: string[] = [];
    // where the last run ends, -1 before the first: a stretch after a run starts one unit after it
    let after = -1;
    for (const run of text.matchAll(RUNS)) {
      stretches.push(text.slice(after + 1, Math.max(0, run.index - 1)));
      after = run.index + run[0].length;
    }
    stretches.push(text.slice(after + 1));
    return (this.#others = stretches.join("a"));
  }

  /**
   * the occurrences of `name`, each tested, until one stands on its own (true), none is left (false) or more than
   * `failedMax` failed (the place of the last one, negated less one, so it reads below zero)
   */
  #search(name: string, leads: boolean, failedMax: number): boolean | number {
    const text = this.#text;
    let failed = 0;
    for (let at = text.indexOf(name); at !== -1;) {
      this.work.occurrences++;
      if (onItsOwn(text, at, name.length)) return true;
      if (++failed > failedMax) return -at - 1;
      // a mention of a name that starts with a name character starts where a run does: the rest of this one is no place
      if (leads) {
        RUN_REST.lastIndex = at;
        RUN_REST.exec(text);
        at = text.indexOf(name, Math.max(RUN_REST.lastIndex, at + 1));
      } else at = text.indexOf(name, at + 1);
    }
    return false;
  }

  /** whether the text mentions the name of `shape` on its own */
  mentions(shape: NameShape): boolean {
    const text = this.#text;
    const name = shape.name;
    if (shape.kind === "never" || name.length > text.length) return false;
    if (shape.kind === "word") return this.#startsOf(name) !== undefined;
    if (shape.kind === "others") return this.#otherStretches().includes(name);
    // a lone surrogate at an edge of the name: every occurrence searched, as before
    if (shape.kind !== "words") return this.#search(name, false, Infinity) === true;
    const firsts = this.#startsOf(shape.first);
    const lasts = this.#startsOf(shape.last);
    if (firsts === undefined || lasts === undefined) return false;
    const searched = this.#search(name, shape.firstAt === 0, this.#failedMax);
    if (typeof searched === "boolean") return searched;
    // past the failed occurrences, the places the rarer of the two words starts a run, less its offset in the name.
    // The text is searched from a place where the name would stand on its own: the occurrence found stands on its own
    // too, or it fails and the places up to it are passed over. So each search ends at an occurrence of its own, as
    // each of a search of every occurrence did. Comparing the name with the text at each such place read up to the
    // whole name there: a name of 1,003 units at 20,000 places of a run of a's one space apart
    const failedAt = -searched - 1;
    const [starts, offset] = firsts.length <= lasts.length ? [firsts, shape.firstAt] : [lasts, shape.lastAt];
    for (let i = placeAfter(starts, offset, failedAt, 0); i < starts.length;) {
      const at = starts[i]! - offset;
      if (at + name.length > text.length) break;
      this.work.candidates++;
      if (!onItsOwn(text, at, name.length)) {
        i++;
        continue;
      }
      this.work.searches++;
      const found = text.indexOf(name, at);
      if (found === -1) return false;
      if (found === at || onItsOwn(text, found, name.length)) return true;
      i = placeAfter(starts, offset, found, i + 1);
    }
    return false;
  }
}
