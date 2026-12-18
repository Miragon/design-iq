/**
 * How much FEEL a text is for feelin, told without feelin: one linear pass over
 * the text (feelTokens) and the bounds every caller that hands feelin a text
 * keeps to (issue #576, section 1).
 *
 * feelin's parse of a long text grows faster than the text: lezer-feel joins
 * the words of a name read so far for every word it adds, copies its arrays of
 * children, keeps every node's parent, and evaluate builds a set of every prefix
 * of every name in its context. A cell of 2,000 words took 53 ms, of 4,000 words
 * 150 ms, of 16,000 words 827 ms and of 64,000 words 14 seconds; a list of
 * 256,000 numbers ran out of memory; a file of such cells, which the save gate,
 * the analysis, the engine and the editing engine each parsed, a minute or more.
 * So a text is weighed first (feelWeight), and one over MAX_FEEL_TOKENS, or one
 * whose names alone take more steps than a file may (isTooLarge), is never handed
 * to feelin: the analysis says so (`feel-too-long`), the engine refuses to
 * evaluate the decision (DecisionTooLarge), the editing engine refuses to write
 * one, the validator warns (`dmn/feel-size`). What is left is bounded per file:
 * a parse of a text costs textSteps (feelSteps of its weight, its units, the
 * names it defines and reads, and those of the context it is parsed in), and a
 * file may spend FEEL_BUDGET (`feel-unchecked` in the analysis, a refusal in the
 * engine and in the editing engine).
 *
 * The weight never counts fewer tokens than feelin reads (a property test holds
 * it to feelin's tree): a token is what lezer-feel's tokenizer reads as one, with
 * its character classes, or more than one where it reads one (a name with spaces,
 * `>=`, `@"..."` count as several).
 *
 * - A string literal is one token where feelin reads one: it ends at its closing
 *   quote, never at a line feed or a lone surrogate, and a backslash takes the
 *   next unit or surrogate pair. A string that does not end counts its quote and
 *   the text after it is counted on, as feelin reads it.
 * - A number (digits, and a point and digits after them) is one, a name run (a
 *   start character of lezer-feel's, then its start and part characters) is one,
 *   a `//` comment is one, a `/* *\/` comment that ends is one (one that does
 *   not counts its slash, and the text after it is counted on), and every other
 *   unit but white space is one.
 *
 * Besides the tokens, three things cost feelin more than their tokens say:
 *
 * - a run of space that holds U+2028, U+2029, U+1680 or U+FEFF, which it reads
 *   in a time that grows with the square of the run (8,000 units of U+2028 and
 *   a space after `not` took 0.6 seconds, 32,000 of them 8 seconds; 79,000
 *   U+1680 in a range 34 seconds): such a run longer than MAX_SPACE_RUN counts
 *   each of its units as a token. A run of other space (a space, a tab, a line
 *   feed) it reads in a time its length bounds (160,000 spaces took 4 ms);
 * - a name of more than MAX_NAME_UNITS units, which lezer-feel spreads into the
 *   arguments of one call (`String.fromCharCode(...chars)`) and throws on;
 * - brackets nested deeper than MAX_FEEL_DEPTH: within the cap, contexts nest
 *   at most 666 deep and take 31 ms, but 1,500 levels took 2 seconds, and lezer's
 *   parser gives up past about 1,400 (a false syntax error).
 *
 * The last two make a text's weight infinite, over every bound. And names cost
 * feelin more than their tokens: it indexes every prefix of every name in scope
 * for each text it parses and in each scope the text opens, and reads a name of
 * many words again for each word (keySteps, textSteps). A key of 128,000
 * characters, 5 tokens, ran out of memory; a name of 990 words defined and read
 * again took 5.4 seconds; 400 input labels of 1,999 characters, bound for each
 * output, 69 seconds a scenario.
 *
 * Pure: no feelin, no Node builtins (`pnpm arch`): the validator, the editing
 * engine, both MCP servers and the browser read it.
 */
import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { ContextNames } from "./context-names.ts";

/** at most this many FEEL tokens in a text anything hands feelin (feelWeight) */
export const MAX_FEEL_TOKENS = 2_000;
/** at most this many units in one run of name characters: lezer-feel throws a RangeError on a longer name */
export const MAX_NAME_UNITS = 65_536;
/** at most this many brackets nested in a text */
export const MAX_FEEL_DEPTH = 500;
/**
 * at most this many units in a name the engine binds in a context: an input column's expression and label, the
 * name of an InputData or a decision a text reads. feelin indexes every prefix of every name of a context on each
 * evaluate (a key of 16,000 units took 86 ms and 190 MB for each output a rule evaluates, one of 64,000 2 GB)
 */
export const MAX_KEY_UNITS = 2_000;
/** at most this many units of space in a row: a longer run that is costly counts each unit as a token (feelWeight) */
export const MAX_SPACE_RUN = 100;
/** the steps of one call of feelin's parser, besides those of its tokens (feelSteps) */
export const FEEL_CALL_STEPS = 5;
/** a text of weight w takes w * w / FEEL_QUAD_DIVISOR steps besides one per token (feelSteps) */
export const FEEL_QUAD_DIVISOR = 50;
/** the steps per token feelin's recovery from a syntax error takes, after the parse that met one (FeelBudget) */
export const FEEL_ERROR_STEPS = 40;
/**
 * at most this many steps of FEEL in one analysis of a file, in one scenario the engine evaluates, and in one batch of
 * the editing engine: a step of a long text took 0.15 to 0.5 µs of feelin here and 72 to 171 bytes (words, keys,
 * names of many words, a context of long names, filters, paths), so the bound is some 0.75 seconds and 260 MB. A text
 * of a few tokens is charged less than its call costs (feelin sets up a parser and copies the context for each: a
 * short cell took 38 to 66 µs for its 9 to 12 steps), so a scenario of short cells at the bound takes some 6.4
 * seconds, and the values a scenario binds are not weighed at all. No file under the save cap of 8 MB reaches it with
 * texts of one token (a text the engine reads takes at least 40 bytes of XML, so 200,000 texts of 7 steps: 1.4
 * million); the costliest decision of the corpus the bound was measured on (1,845 files of the DMN TCK, dmn-js,
 * dmn-scala, kogito, drools and the Camunda platform), dmn-js's performance test, takes 9.3% of it in one scenario
 */
export const FEEL_BUDGET = 1_500_000;
/**
 * the units of a text feelin reads for one step besides its tokens (textSteps): a string is one token however long,
 * and feelin reads it unit by unit (a string of 1,000,000 characters took 14 ms to evaluate)
 */
export const FEEL_UNITS_PER_STEP = 50;
/**
 * the units of a name feelin indexes for one step (keySteps): for each name of the context it parses a text in, and
 * each name the text defines, it makes every prefix of the name a string of its own and keeps them in a set (a
 * context of 10 names of 30 characters added 59 µs to each evaluate, of 10 names of 300 characters 600 µs)
 */
export const KEY_UNITS_PER_STEP = 6;
/**
 * a name of u units takes u * u / KEY_SQUARE_DIVISOR steps besides (keySteps): its prefixes hold u * u / 2 units, all
 * kept while feelin reads the text (a context of 100 names of 2,000 characters took 327 ms and 287 MB for each
 * evaluate, a key of 128,000 characters ran out of memory). The divisor holds the memory of one scenario at the budget
 * to some 400 MB, where the time alone would allow ten times as many
 */
export const KEY_SQUARE_DIVISOR = 400;
/**
 * the prefixes feelin copies for one step (textSteps): each name a text defines copies the set of every prefix of the
 * names in scope, those of the context and those the text defined before it (100 keys of 2,000 characters in one
 * context took 915 ms and 717 MB, 400 of them ran out of memory, 200 keys of 40 characters 76 ms and 45 MB)
 */
export const KEY_COPIES_PER_STEP = 4;
/**
 * the units feelin joins for one step where a text reads a name some key begins with (textSteps): from each word of
 * the name it reads on while the words so far begin a key, and joins them all again for each word, so reading a name
 * of n words takes some n * n * its length (a key of 800 words defined and read again took 2.9 seconds)
 */
export const KEY_READ_DIVISOR = 400;

/**
 * The code units feelin reads as space between two tokens somewhere. U+1680
 * and U+FEFF it reads as space in some places only (after an item that ends
 * in a number, for one), as in others it takes them for the start of a name:
 * the overlap check (overlap.ts) lets them through where it lets space
 * through, and feelin's parse decides.
 */
export const SPACE: ReadonlySet<number> = new Set([
  0x09, 0x0a, 0x0b, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008,
  0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
]);

/** the units a run of space is counted of: SPACE and what lezer-feel joins the words of a name over (U+000C, U+0085) */
const RUN_SPACE: readonly number[] = [...SPACE, 0x0c, 0x85];

/**
 * the units that make a run of space costly (feelTokens' longestSpaceRun): feelin reads a run that holds one in a
 * time that grows with the square of the whole run, another run in a time its length bounds
 */
const COSTLY_SPACE: readonly number[] = [0x0c, 0x85, 0x1680, 0x2028, 0x2029, 0xfeff];

/** the units lezer-feel skips between tokens: no token of their own (U+000C, U+0085, U+1680 and U+FEFF are one) */
const SKIPPED: readonly number[] = [
  0x09, 0x0a, 0x0b, 0x0d, 0x20, 0xa0, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
  0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
];

/** the units a name starts with, as lezer-feel's isStartChar reads them (3.0.1): `?`, letters, `_`, most of Unicode */
const START_RANGES: readonly (readonly [number, number])[] = [
  [0x3f, 0x3f],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
  [0xc0, 0xd6],
  [0xd8, 0xf6],
  [0xf8, 0x2ff],
  [0x370, 0x37d],
  [0x37f, 0x1fff],
  [0x200c, 0x200d],
  [0x2070, 0x218f],
  [0x2c00, 0x2fef],
  [0x3001, 0xd7ff],
  [0xd800, 0xdfff],
  [0xf900, 0xfdcf],
  [0xfdf0, 0xfffd],
];

/** the units a name holds after its first one besides the start units (lezer-feel's isPartChar): digits, U+00B7, marks */
const PART_RANGES: readonly (readonly [number, number])[] = [
  [0x30, 0x39],
  [0xb7, 0xb7],
  [0x300, 0x36f],
  [0x203f, 0x2040],
];

const IS_SKIPPED = 1;
const IS_RUN_SPACE = 2;
const IS_START = 4;
const IS_PART = 8;
const IS_COSTLY_SPACE = 16;
/** the symbols lezer-feel joins into a name between its words (its additionalNameChars) */
const IS_JOINER = 32;

/** the classes of each code unit, one table of 64 KB built once: a pass looks a unit up instead of testing ranges */
const CLASSES = new Uint8Array(0x10000);
for (const unit of SKIPPED) CLASSES[unit]! |= IS_SKIPPED;
for (const unit of RUN_SPACE) CLASSES[unit]! |= IS_RUN_SPACE;
for (const unit of COSTLY_SPACE) CLASSES[unit]! |= IS_COSTLY_SPACE;
for (const [from, to] of START_RANGES) for (let unit = from; unit <= to; unit++) CLASSES[unit]! |= IS_START;
for (const [from, to] of PART_RANGES) for (let unit = from; unit <= to; unit++) CLASSES[unit]! |= IS_PART;
for (const unit of [0x27, 0x2e, 0x2f, 0x2d, 0x2b, 0x2a, 0x5e]) CLASSES[unit]! |= IS_JOINER;

const isDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

/** what one pass over a text tells of it for feelin (feelTokens) */
export interface FeelTokens {
  /** the tokens, never fewer than feelin reads */
  readonly tokens: number;
  /** the longest run of space that holds a unit feelin reads it slowly for (COSTLY_SPACE), in code units */
  readonly longestSpaceRun: number;
  /** the longest run of name characters, in code units */
  readonly longestNameRun: number;
  /** how deep its brackets nest */
  readonly depth: number;
  /** its code units */
  readonly units: number;
  /**
   * its filters: a `[` after a value (a name, a literal, a closing bracket), in each of which feelin indexes the names
   * in scope again, with `item`. A `[` anywhere else opens a list, which keeps the names it is in, indexed once
   */
  readonly filters: number;
  /** its paths: each `.` outside a string and a number, in each of which feelin indexes the keys of the value left of it */
  readonly paths: number;
  /**
   * the steps of indexing the names a path may open (keySteps): the keys of the contexts the text defines (a value it
   * may hold and read a path of), but those of a text that is one context, `{...}` alone, which no path of it opens
   */
  readonly pathSteps: number;
  /** the names it may define: a context's keys, a parameter, an iteration's or a quantifier's variable */
  readonly keys: KeyStats;
  /**
   * the units of the names each name it defines copies: feelin copies the set of the prefixes of the names defined
   * before it, so the n-th name copies the units of the n - 1 before it (summed over every name it defines)
   */
  readonly copied: number;
  /** every run of a name in it (words, the symbols feelin joins into a name, space): what it may read as a name */
  readonly runs: KeyStats;
}

/**
 * Names as feelin indexes them (keySteps): of a context a text is parsed in, of what a text defines (FeelTokens.keys),
 * of the runs of a name a text holds (FeelTokens.runs)
 */
export interface KeyStats {
  /** how many */
  readonly count: number;
  /** their units together: the prefixes feelin makes of them */
  readonly units: number;
  /** the steps of indexing each of them once (keySteps) */
  readonly steps: number;
  /** the units of the longest */
  readonly longest: number;
  /** the most parts one holds: its words and the symbols feelin joins into a name (`' . / - + * ^`) */
  readonly parts: number;
}

/** no name at all */
export const NO_KEYS: KeyStats = { count: 0, units: 0, steps: 0, longest: 0, parts: 0 };

/**
 * The steps of indexing one name of `units` units, as feelin does for each name of a context and each name a text
 * defines (lezer-feel's cacheKey): a step for each KEY_UNITS_PER_STEP of its prefixes, and its length squared over
 * KEY_SQUARE_DIVISOR for the units they hold. A name of up to 20 units takes 4 steps at most.
 */
export const keySteps = (units: number): number =>
  Math.floor(units / KEY_UNITS_PER_STEP) + Math.floor((units * units) / KEY_SQUARE_DIVISOR);

/** stats being counted: KeyStats, open to `addKey` */
type KeyCount = { -readonly [K in keyof KeyStats]: KeyStats[K] };

const keyCount = (): KeyCount => ({ ...NO_KEYS });

function addKey(to: KeyCount, units: number, parts: number): void {
  to.count++;
  to.units += units;
  to.steps += keySteps(units);
  if (units > to.longest) to.longest = units;
  if (parts > to.parts) to.parts = parts;
}

/** the parts of a name: its runs of other characters and each symbol feelin joins into a name, apart from space */
function partsOf(name: string): number {
  let parts = 0;
  let inside = false;
  for (let i = 0; i < name.length; i++) {
    const kind = CLASSES[name.charCodeAt(i)]!;
    if (kind & IS_JOINER) {
      parts++;
      inside = false;
    } else if (kind & IS_RUN_SPACE) inside = false;
    else if (!inside) {
      parts++;
      inside = true;
    }
  }
  return parts;
}

/** The names a text is parsed in the context of, as feelin indexes them: an input's expression and label, say */
export function keyStats(names: Iterable<string>): KeyStats {
  const stats = keyCount();
  for (const name of names) addKey(stats, name.length, partsOf(name));
  return stats;
}

/** two sets of names together, as one context holds them */
export function bothKeys(a: KeyStats, b: KeyStats): KeyStats {
  return {
    count: a.count + b.count,
    units: a.units + b.units,
    steps: a.steps + b.steps,
    longest: Math.max(a.longest, b.longest),
    parts: Math.max(a.parts, b.parts),
  };
}

/**
 * The end of the string literal whose quote is at `at`: the index after its
 * closing quote, or -1 where feelin reads no string there (a line feed, a lone
 * surrogate or the end of the text before the closing quote).
 */
function stringEnd(text: string, at: number): number {
  for (let i = at + 1; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c === 0x22) return i + 1;
    if (c === 0x0a || isLow(c)) return -1;
    if (c === 0x5c) {
      // a backslash takes the next unit, a line feed too, or the next pair; a lone surrogate after it ends no string
      const next = text.charCodeAt(i + 1);
      if (Number.isNaN(next) || isLow(next)) return -1;
      if (isHigh(next)) {
        if (!isLow(text.charCodeAt(i + 2))) return -1;
        i += 3;
      } else i += 2;
      continue;
    }
    if (isHigh(c)) {
      if (!isLow(text.charCodeAt(i + 1))) return -1;
      i += 2;
      continue;
    }
    i++;
  }
  return -1;
}

/**
 * where a comment from `from` ends before `to`: at a lone surrogate, which no comment of feelin's holds, and a line
 * comment (`line`) at a line feed
 */
function commentEnd(text: string, from: number, to: number, line: boolean): number {
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if ((line && c === 0x0a) || isLow(c)) return i;
    if (isHigh(c)) {
      if (!isLow(text.charCodeAt(i + 1))) return i;
      i++;
    }
  }
  return to;
}

/** whether the word of `length` units at `at` is `word` */
const isWord = (text: string, at: number, length: number, word: string): boolean =>
  length === word.length && text.startsWith(word, at);

/**
 * The tokens of a text as feelin reads them, or more, its longest runs of space and of a name, its depth, its filters
 * and paths, the names it may define and its runs of words: one pass.
 *
 * A name the text may define is what lezer-feel's parseName may join into one name (words, the symbols it joins,
 * `' . / - + * ^`, digits after a word, and the space, line feeds and comments between them) where a `:` follows it
 * (a context's key, a typed parameter, a comment between them or not), where it stands in a parameter list
 * (`function(` to its `)`) or in the head of an iteration or a quantifier (from `for`, `some` or `every` to `return`
 * or `satisfies`), and a string a `:` follows. Each is counted whole, a keyword in it too: never less than feelin
 * defines. A run of words is words with space or comments between them, never a line feed: a name feelin reads from
 * a text it parses without a context is no longer.
 */
export function feelTokens(text: string): FeelTokens {
  let tokens = 0;
  let run = 0;
  let costly = false;
  let longestSpaceRun = 0;
  let longestNameRun = 0;
  let depth = 0;
  let deepest = 0;
  let filters = 0;
  let paths = 0;
  const keys = keyCount();
  const runs = keyCount();
  // the units of the names defined so far, which the next one copies; the steps of the keys a text that is one
  // context defines for itself (at the depth of its brace), which no path of it opens
  let copied = 0;
  let definedUnits = 0;
  let ownSteps = 0;
  // whether the text opens with a brace (`whole` while the brace is open), and whether a token followed its close
  let opensContext = false;
  let whole = false;
  let afterWhole = false;
  // whether the last token read is a value, so that a `[` after it is a filter
  let afterValue = false;
  /** a name the text defines: counted, and the prefixes it copies */
  const define = (units: number, parts: number): void => {
    addKey(keys, units, parts);
    copied += definedUnits;
    definedUnits += units;
  };
  // the name being read, as parseName may join it: where it starts and ends, its parts, whether the text defines it
  let nameStart = -1;
  let nameEnd = 0;
  let nameParts = 0;
  let defines = false;
  // the run of words being read
  let wordsStart = -1;
  let wordsEnd = 0;
  let words = 0;
  // the name or string just read, a key where a `:` follows it: its units, its parts (-1: a string's, counted where
  // needed) and whether it is counted as one already; `from` -1 where there is none
  let pendingFrom = -1;
  let pendingTo = 0;
  let pendingParts = 0;
  let pendingDefined = false;
  let head = false;
  let params = 0;
  let afterFunction = false;
  const closeWords = (): void => {
    if (wordsStart < 0) return;
    addKey(runs, wordsEnd - wordsStart, words);
    wordsStart = -1;
  };
  const close = (): void => {
    closeWords();
    if (nameStart < 0) return;
    if (defines) define(nameEnd - nameStart, nameParts);
    pendingFrom = nameStart;
    pendingTo = nameEnd;
    pendingParts = nameParts;
    pendingDefined = defines;
    nameStart = -1;
  };
  const length = text.length;
  for (let at = 0; at < length;) {
    const c = text.charCodeAt(at);
    const kind = CLASSES[c]!;
    if (kind & IS_RUN_SPACE) {
      run++;
      if (kind & IS_COSTLY_SPACE) costly = true;
      if (costly && run > longestSpaceRun) longestSpaceRun = run;
    } else {
      run = 0;
      costly = false;
    }
    if (kind & IS_SKIPPED) {
      // parseName reads a name over space, never over a line feed, but a key it defines over line feeds too
      // (`{a\nb: 1}` defines `a\nb`): a line feed ends a run of words, never a name
      if ((c === 0x0a || c === 0x0d) && wordsStart >= 0) closeWords();
      at++;
      continue;
    }
    tokens++;
    if (tokens === 1 && c === 0x7b) opensContext = whole = true;
    else if (opensContext && !whole) afterWhole = true;
    if (c === 0x22) {
      close();
      const end = stringEnd(text, at);
      // a string a `:` follows is a key, of the parts of its text
      pendingFrom = end < 0 ? -1 : at + 1;
      pendingTo = end - 1;
      pendingParts = -1;
      pendingDefined = false;
      afterFunction = false;
      afterValue = end >= 0;
      at = end < 0 ? at + 1 : end;
      continue;
    }
    if (c === 0x2f) {
      const next = text.charCodeAt(at + 1);
      const end = next === 0x2a ? text.indexOf("*/", at + 2) : -1;
      if (next === 0x2f || (end >= 0 && commentEnd(text, at + 2, end, false) === end)) {
        // a line comment to the line feed (or to a lone surrogate, where feelin reads on), a block comment that ends;
        // one that does not end (or holds a lone surrogate) is a slash, then the rest as feelin reads it. feelin reads
        // a name on over a comment (`a /*x*/ b` reads `a b`, `{a /*x*/ b: 1}` defines `a /*x*/ b`), and a key's `:`
        // may follow one (`{"k" /*x*/ : 1}`): it ends neither, and a name counts its units
        at = next === 0x2f ? commentEnd(text, at + 2, length, true) : end + 2;
        if (nameStart >= 0) nameEnd = at;
        if (wordsStart >= 0) wordsEnd = at;
        continue;
      }
    }
    if (isDigit(c)) {
      at++;
      while (at < length && isDigit(text.charCodeAt(at))) at++;
      if (text.charCodeAt(at) === 0x2e && isDigit(text.charCodeAt(at + 1))) {
        at += 2;
        while (at < length && isDigit(text.charCodeAt(at))) at++;
      }
      if (wordsStart >= 0) closeWords();
      // after a word, parseName reads digits as a part of the name
      if (nameStart >= 0) {
        nameParts++;
        nameEnd = at;
      } else pendingFrom = -1;
      afterFunction = false;
      afterValue = true;
      continue;
    }
    if (kind & IS_START) {
      const start = at;
      for (at++; at < length; at++) {
        const inside = CLASSES[text.charCodeAt(at)]!;
        if (!(inside & (IS_START | IS_PART))) break;
        // a run of U+1680 or U+FEFF inside a name is a costly run of space all the same
        if (inside & IS_RUN_SPACE) {
          run++;
          if (inside & IS_COSTLY_SPACE) costly = true;
          if (costly && run > longestSpaceRun) longestSpaceRun = run;
        } else {
          run = 0;
          costly = false;
        }
      }
      const units = at - start;
      if (units > longestNameRun) longestNameRun = units;
      // the keywords that open and close the names an iteration or a quantifier defines, and a parameter list
      if (
        isWord(text, start, units, "for") ||
        isWord(text, start, units, "some") ||
        isWord(text, start, units, "every")
      ) {
        head = true;
      } else if (isWord(text, start, units, "return") || isWord(text, start, units, "satisfies")) {
        // the head ends before the keyword: the name it defines too
        head = false;
        close();
      }
      afterFunction = isWord(text, start, units, "function");
      if (nameStart < 0) {
        nameStart = start;
        nameParts = 0;
        defines = false;
      }
      nameParts++;
      nameEnd = at;
      if (head || params > 0) defines = true;
      if (wordsStart < 0) {
        wordsStart = start;
        words = 0;
      }
      words++;
      wordsEnd = at;
      pendingFrom = -1;
      afterValue = true;
      continue;
    }
    if (nameStart >= 0 && (kind & IS_JOINER || c === 0x0c || c === 0x85)) {
      // a symbol parseName joins into a name, or space it reads between its words (U+000C, U+0085)
      if (kind & IS_JOINER) {
        closeWords();
        nameParts++;
      }
      nameEnd = at + 1;
      if (c === 0x2e) paths++;
      afterFunction = false;
      afterValue = false;
      at++;
      continue;
    }
    if (nameStart >= 0 || wordsStart >= 0) close();
    if (c === 0x3a && pendingFrom >= 0 && !pendingDefined) {
      const parts = pendingParts >= 0 ? pendingParts : partsOf(text.slice(pendingFrom, pendingTo));
      const steps = keys.steps;
      define(pendingTo - pendingFrom, parts);
      if (whole && depth === 1) ownSteps += keys.steps - steps;
    }
    pendingFrom = -1;
    // a dot of a range (`..`) opens no path
    if (c === 0x2e && text.charCodeAt(at + 1) !== 0x2e && text.charCodeAt(at - 1) !== 0x2e) paths++;
    if (c === 0x5b && afterValue) filters++;
    if (c === 0x28 || c === 0x5b || c === 0x7b) {
      if (++depth > deepest) deepest = depth;
      if (c === 0x28 && afterFunction) params = depth;
    } else if ((c === 0x29 || c === 0x5d || c === 0x7d) && depth > 0) {
      if (depth === params) params = 0;
      depth--;
      if (depth === 0) whole = false;
    }
    afterValue = c === 0x29 || c === 0x5d || c === 0x7d || c === 0x3f;
    afterFunction = false;
    at++;
  }
  close();
  // a text that is one context alone, its brace closed at its end: its own keys are no value a path of it opens
  const pathSteps = opensContext && !whole && !afterWhole ? keys.steps - ownSteps : keys.steps;
  return {
    tokens,
    longestSpaceRun,
    longestNameRun,
    depth: deepest,
    units: length,
    filters,
    paths,
    pathSteps,
    keys,
    copied,
    runs,
  };
}

/**
 * What a text weighs for feelin: its tokens, and each unit of its longest costly run of space where that run is
 * longer than MAX_SPACE_RUN; infinite for a name longer than MAX_NAME_UNITS or brackets nested deeper than MAX_FEEL_DEPTH.
 */
export function feelWeight(text: string | FeelTokens): number {
  const size = typeof text === "string" ? feelTokens(text) : text;
  if (size.longestNameRun > MAX_NAME_UNITS || size.depth > MAX_FEEL_DEPTH) return Infinity;
  return size.tokens + (size.longestSpaceRun > MAX_SPACE_RUN ? size.longestSpaceRun : 0);
}

/** whether a text of this weight is over the cap: never handed to feelin */
export const isOverCap = (weight: number): boolean => weight > MAX_FEEL_TOKENS;

/** the steps of one parse of a text of weight `weight` (feelWeight): a call, one per token, and the square's share */
export function feelSteps(weight: number): number {
  return FEEL_CALL_STEPS + weight + Math.ceil((weight * weight) / FEEL_QUAD_DIVISOR);
}

/**
 * The steps of one parse of a text (feelTokens) in a context of the names `context` (none where feelin parses it
 * without one, as the analysis and the editing engine do): feelSteps of its weight, a step for each
 * FEEL_UNITS_PER_STEP of its units, and its names as feelin indexes them. It indexes the names in scope once (keySteps
 * of each, the context's and the text's own), again in each filter (`[` after a value), and in each path the keys of
 * the value left of its dot, at most those of the contexts the text defines (pathSteps: a value of the context it is
 * evaluated in is data, which no text weighs); each name the text defines copies the set of the prefixes of the names
 * in scope before it, the context's and those it defined before (KEY_COPIES_PER_STEP); and where it reads a name some
 * key begins with, it joins the words read so far for each word, which its tokens times the parts and the units of
 * the longest key bound (KEY_READ_DIVISOR). Infinite for a text of infinite weight.
 */
export function textSteps(size: FeelTokens, context: KeyStats = NO_KEYS): number {
  const weight = feelWeight(size);
  if (weight === Infinity) return Infinity;
  const { keys } = size;
  const index = (1 + size.filters) * (keys.steps + context.steps) + size.paths * size.pathSteps;
  const copies = Math.floor((keys.count * context.units + size.copied) / KEY_COPIES_PER_STEP);
  const parts = Math.max(keys.parts, context.parts);
  const longest = Math.max(keys.longest, context.longest);
  const reads = Math.floor((size.tokens * parts * longest) / KEY_READ_DIVISOR);
  return feelSteps(weight) + Math.floor(size.units / FEEL_UNITS_PER_STEP) + index + copies + reads;
}

/**
 * Whether a text is too large to hand feelin at all: over the cap of tokens (or nested too deep, or a name longer than
 * feelin reads), or one parse of it alone, without a context, takes more steps than a file may spend (a key it
 * defines of some 24,500 characters, a name of hundreds of words it defines and reads again)
 */
export const isTooLarge = (size: FeelTokens): boolean => isOverCap(feelWeight(size)) || textSteps(size) > FEEL_BUDGET;

const counted = (n: number): string => n.toLocaleString("en-US");

/**
 * What makes a text too large (isTooLarge), in words, with the bound it is over: `2,450 FEEL tokens, over the bound
 * of 2,000`, `a name of 70,000 characters, over the bound of 65,536`, `brackets nested 600 deep, over the bound of
 * 500`, `names that take 5,760,018 steps of FEEL to read, over the bound of 1,500,000`. The same words wherever a text
 * is weighed: the analysis, the engine, the editing engine, the validator.
 */
export function feelSizeWords(size: FeelTokens): string {
  if (size.longestNameRun > MAX_NAME_UNITS) {
    return `a name of ${counted(size.longestNameRun)} characters, over the bound of ${counted(MAX_NAME_UNITS)}`;
  }
  if (size.depth > MAX_FEEL_DEPTH) {
    return `brackets nested ${counted(size.depth)} deep, over the bound of ${counted(MAX_FEEL_DEPTH)}`;
  }
  const weight = feelWeight(size);
  if (!isOverCap(weight)) {
    return `names that take ${counted(textSteps(size))} steps of FEEL to read, over the bound of ${counted(FEEL_BUDGET)}`;
  }
  const run =
    size.longestSpaceRun > MAX_SPACE_RUN
      ? ` (each of its ${counted(size.longestSpaceRun)} spaces in a row counted as one)`
      : "";
  return `${counted(weight)} FEEL tokens${run}, over the bound of ${counted(MAX_FEEL_TOKENS)}`;
}

/**
 * The steps of FEEL one analysis may spend (FEEL_BUDGET), which every text it parses shares: once a parse would pass
 * the bound, the analysis parses no text after it, however few steps it would take (as Steps of overlap.ts).
 */
export class FeelBudget {
  readonly bound: number;
  #spent = 0;

  constructor(bound: number = FEEL_BUDGET) {
    this.bound = bound;
  }

  /**
   * whether a parse of a text (feelTokens, parsed without a context: textSteps) stays within the bound: false once
   * one passes it, and from then on
   */
  take(size: FeelTokens): boolean {
    this.#spent += textSteps(size);
    return this.#spent <= this.bound;
  }

  /** the steps of feelin's recovery after a parse of a text of weight `weight` that met a syntax error */
  broken(weight: number): void {
    this.#spent += FEEL_ERROR_STEPS * weight;
  }
}

/** an id as a message writes it: whole up to 40 characters, else its first 40 and "..." (as shortId of analyze.ts) */
function shortId(id: string): string {
  const points = Array.from(id.slice(0, 81));
  return points.length <= 40 ? id : `${points.slice(0, 40).join("")}...`;
}

/** a text or a name of a decision the engine reads, by its place in the file */
export interface FeelPlace {
  /** the decision's id and its place among the decisions of the file */
  readonly decision: string;
  readonly decisionAt: number;
  readonly kind: "input expression" | "input label" | "input cell" | "output cell" | "literal expression" | "name";
  readonly rule?: string;
  readonly ruleAt?: number;
  /** the column's label (an input's, else `#n`) or name (an output's, else `#n`) */
  readonly column?: string;
  readonly inputAt?: number;
  readonly outputAt?: number;
  /** a text's pre-scan (feelTokens), for a text too large (isTooLarge) */
  readonly size?: FeelTokens;
  /** a name's units, for a name over MAX_KEY_UNITS: an input's expression or label, an InputData's or a decision's name */
  readonly units?: number;
  /** a name the decision reads: whose it is (an input: one the file reads without an InputData for it) */
  readonly owner?: "InputData" | "decision" | "input";
}

/** what the engine would evaluate of a file for one scenario (feelPlan) */
/** what evaluates the decisions a plan weighs */
export interface FeelPlanOptions {
  /**
   * the names an output cell is evaluated in: "read" (the default), the input columns' expressions and labels it could
   * read, as the walk of engine.ts binds them; "every", all of them for each output cell, as the engine's own
   * DecisionTableEvaluator binds them, which dmn-js-simulation's add-on runs in the browser
   */
  readonly outputNames?: "read" | "every";
}

export interface FeelPlan {
  /** the texts too large to hand feelin (isTooLarge), in the order of the file */
  readonly over: readonly FeelPlace[];
  /** the names longer than MAX_KEY_UNITS the engine would bind for a text that reads them */
  readonly longKeys: readonly FeelPlace[];
  /** the steps of parsing every text it evaluates once in its context (textSteps), those too large left out */
  readonly steps: number;
}

/** "-" and "" both mean "any" in a decision table: the engine evaluates no such cell */
const isAny = (entry: string): boolean => {
  const text = entry.trim();
  return text === "" || text === "-";
};

/**
 * What the engine would hand feelin to evaluate a file for one scenario at most: per decision table the input
 * expressions, each rule's input cells that are no "any" and its output cells that are not empty, and each literal
 * expression, each weighed once (a scenario evaluates each at most once) in the context the engine parses it in
 * (textSteps): an input expression and a literal expression in the names of the DRD it could read (ContextNames, as
 * the engine's walk hands them) and the inputs it reads that no InputData states, which are runs of its words; an
 * output cell in the input columns' expressions and labels it could read (ContextNames, as the engine's evaluateTable
 * hands them); an input cell in `?` alone. The engine evaluates a decision for each decision of its id, the last of
 * the id each time, so a decision's steps are those of the last of its id. And the names it would bind that are longer than a key may
 * be: each input column's expression and label, and each InputData's and decision's name some text of the file could
 * read. One pass over the texts.
 */
export function feelPlan(view: DerivedDecision, options: FeelPlanOptions = {}): FeelPlan {
  const over: FeelPlace[] = [];
  const longKeys: FeelPlace[] = [];
  /** the texts each decision reads the DRD's names with: its input expressions, or its literal expression */
  const textOf = (decision: DecisionView): string =>
    decision.kind === "literalExpression"
      ? (decision.expression ?? "")
      : decision.kind === "decisionTable"
        ? decision.inputs.map((input) => input.expression).join("\n")
        : "";
  let longest = 0;
  for (const decision of view.decisions) longest = Math.max(longest, textOf(decision).length);
  const owners = new Map<string, "InputData" | "decision">();
  for (const input of view.inputData) if (!owners.has(input.variable)) owners.set(input.variable, "InputData");
  for (const decision of view.decisions) if (!owners.has(decision.variable)) owners.set(decision.variable, "decision");
  // the names of the DRD's context each decision could read, as the engine's walk hands them (engine.ts planOf)
  const index = new ContextNames(owners.keys(), longest);
  /** the steps of each decision, by its place */
  const stepsAt: number[] = [];
  view.decisions.forEach((decision, decisionAt) => {
    const at = { decision: decision.id, decisionAt };
    let steps = 0;
    const weigh = (text: string, place: Omit<FeelPlace, "size">, context: (size: FeelTokens) => KeyStats): void => {
      const size = feelTokens(text);
      if (isTooLarge(size)) over.push({ ...place, size });
      else steps += textSteps(size, context(size));
    };
    const reads = textOf(decision);
    const readable = decision.kind === "decisionTable" || decision.kind === "literalExpression" ? index.in(reads) : [];
    for (const name of readable) {
      if (name.length > MAX_KEY_UNITS) {
        longKeys.push({ ...at, kind: "name", column: name, units: name.length, owner: owners.get(name)! });
      }
    }
    // the DRD's names it could read, and the inputs no InputData states, which the engine binds as InputData
    const drd = bothKeys(keyStats(readable), feelTokens(reads).runs);
    if (decision.kind === "literalExpression") {
      weigh(reads, { ...at, kind: "literal expression" }, () => drd);
    } else if (decision.kind === "decisionTable") {
      const inputs = decision.inputs.map((input, n) => ({ column: input.label || `#${n + 1}`, inputAt: n }));
      // the names an output cell is evaluated in: each input's expression and its label (the expression where it has
      // none), as the engine binds them for every output it evaluates
      const bound = new Set<string>();
      decision.inputs.forEach((input, n) => {
        const column = inputs[n]!;
        if (input.expression) {
          weigh(input.expression, { ...at, kind: "input expression", ...column }, () => drd);
          bound.add(input.expression);
        }
        if (input.label) bound.add(input.label);
        if (input.expression.length > MAX_KEY_UNITS) {
          longKeys.push({ ...at, kind: "input expression", ...column, units: input.expression.length });
        }
        if (input.label.length > MAX_KEY_UNITS) {
          longKeys.push({ ...at, kind: "input label", ...column, units: input.label.length });
        }
      });
      // the names of them each output cell could read, which the walk evaluates it in (engine.ts evaluateTable), or
      // all of them, which the engine's own evaluator binds for every output cell
      let longestOutput = 0;
      for (const rule of decision.rules)
        for (const entry of rule.then) longestOutput = Math.max(longestOutput, entry.length);
      const every = options.outputNames === "every" ? keyStats(bound) : undefined;
      const outputNames = every ? undefined : new ContextNames(bound, longestOutput);
      decision.rules.forEach((rule, ruleAt) => {
        rule.when.forEach((entry, n) => {
          if (isAny(entry)) return;
          weigh(entry.trim(), { ...at, kind: "input cell", rule: rule.id, ruleAt, ...inputs[n] }, () => NO_KEYS);
        });
        rule.then.forEach((entry, n) => {
          const text = entry.trim();
          const column = decision.outputs[n]?.name || `#${n + 1}`;
          if (text === "") return;
          const place = { ...at, kind: "output cell", rule: rule.id, ruleAt, column, outputAt: n } as const;
          weigh(text, place, () => every ?? keyStats(outputNames!.in(text)));
        });
      });
    }
    stepsAt.push(steps);
  });
  // each decision is evaluated as the last of its id, as the engine's map of the decisions keeps it (engine.ts)
  const last = new Map<string, number>();
  view.decisions.forEach((decision, n) => last.set(decision.id, n));
  let steps = 0;
  for (const decision of view.decisions) steps += stepsAt[last.get(decision.id)!]!;
  return { over, longKeys, steps };
}

/**
 * a decision or a rule as a refusal names it: its id quoted, cut (shortId), or, where it has none (an empty id), its
 * place, `(decision 2)`, `(rule 3)`, as the analysis names it
 */
function idOrPlace(what: "decision" | "rule", id: string, at: number | undefined): string {
  return id === "" && at !== undefined ? `(${what} ${at + 1})` : `'${shortId(id)}'`;
}

/** where a place is, as a refusal names it: `rule 'R7', column 'Age'`, `the label of input column 'x'` */
function placeWords(place: FeelPlace): string {
  const column = `'${shortId(place.column ?? "")}'`;
  const rule = `rule ${idOrPlace("rule", place.rule ?? "", place.ruleAt)}`;
  switch (place.kind) {
    case "input cell":
      return `${rule}, column ${column}`;
    case "output cell":
      return `${rule}, output ${column}`;
    case "input expression":
      return `the expression of input column ${column}`;
    case "input label":
      return `the label of input column ${column}`;
    case "literal expression":
      return "its literal expression";
    case "name":
      return `the name of the ${place.owner ?? "input"} ${column} it reads`;
  }
}

/** why the engine does not evaluate a decision (DecisionTooLarge) */
export type DecisionTooLargeReason = "feel-too-long" | "key-too-long" | "feel-too-costly";

/**
 * The engine's refusal to evaluate a file (simulateDecision throws it, runDecisionTests reports it for the suite):
 * a text over the cap, a name longer than a key may be, or more steps of FEEL than one scenario may take. Its
 * message is the sentence every host shows; its fields say where, with ids whole (the message cuts them).
 */
export class DecisionTooLarge extends Error {
  override readonly name = "DecisionTooLarge";
  readonly reason: DecisionTooLargeReason;
  /** the place the message names, for the first two reasons */
  readonly place?: FeelPlace;

  constructor(reason: DecisionTooLargeReason, message: string, place?: FeelPlace) {
    super(message);
    this.reason = reason;
    if (place !== undefined) this.place = place;
  }
}

/** the engine's refusal of a file by its plan (feelPlan), undefined where it evaluates it */
export function planRefusal(plan: FeelPlan): DecisionTooLarge | undefined {
  const [text] = plan.over;
  if (text !== undefined) {
    const others = plan.over.length - 1;
    const more = others > 0 ? ` (and ${counted(others)} more text${others === 1 ? "" : "s"} like it)` : "";
    return new DecisionTooLarge(
      "feel-too-long",
      `decision ${idOrPlace("decision", text.decision, text.decisionAt)} is not evaluated: ${placeWords(text)} holds ` +
        `${feelSizeWords(text.size!)}${more}`,
      text,
    );
  }
  const [key] = plan.longKeys;
  if (key !== undefined) {
    return new DecisionTooLarge(
      "key-too-long",
      `decision ${idOrPlace("decision", key.decision, key.decisionAt)} is not evaluated: ${placeWords(key)} has ${counted(key.units ?? 0)} ` +
        `characters, over the bound of ${counted(MAX_KEY_UNITS)} for a name the engine binds`,
      key,
    );
  }
  if (plan.steps > FEEL_BUDGET) {
    return new DecisionTooLarge(
      "feel-too-costly",
      `the decisions are not evaluated: one scenario takes ${counted(plan.steps)} steps of FEEL, over the bound of ` +
        counted(FEEL_BUDGET),
    );
  }
  return undefined;
}

/**
 * The engine's refusal of an input the file reads without an InputData for it (a free variable, which the engine
 * binds as one) whose name is longer than a key may be (MAX_KEY_UNITS); undefined where there is none
 */
export function inputRefusal(
  inputs: Iterable<{ name: string; decision: string; decisionAt: number }>,
): DecisionTooLarge | undefined {
  for (const { name, decision, decisionAt } of inputs) {
    if (name.length <= MAX_KEY_UNITS) continue;
    return planRefusal({
      over: [],
      longKeys: [{ decision, decisionAt, kind: "name", column: name, units: name.length, owner: "input" }],
      steps: 0,
    });
  }
  return undefined;
}
