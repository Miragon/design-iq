/**
 * Static analysis of a DMN — everything that can be said about a decision
 * WITHOUT test cases: broken FEEL, rules that can never be reported, wiring
 * that silently does nothing, and the value set a test case should draw from.
 *
 * Why it earns its keep: the evaluation engine (like every FEEL engine) treats
 * a broken expression as "did not match" — so a typo in a rule looks exactly
 * like a rule that legitimately did not apply. Analysis is the only place that
 * tells the two apart, and it is the input an agent needs to write meaningful
 * test cases instead of guessing values.
 *
 * Deliberately conservative: a finding is only raised when it is certain from
 * the model alone. Shadowing, for instance, is reported only for entries that
 * literally subsume each other ("-" or an identical test), never for ranges
 * that would need interval arithmetic to compare. Two rules of a UNIQUE table
 * (or of an ANY table, with results that differ) that one input matches
 * together are named with that input (`rules-overlap`, overlap.ts): ranges,
 * comparisons and literal lists are compared there, and only a pair whose
 * input the engine's own unary tests accept in every cell of both is named.
 */
import type { DecisionView, DerivedDecision, HitPolicy } from "@designiq/notations/derive";
import { evaluate, parseExpression, parseUnaryTests } from "feelin";

import {
  FEEL_BUDGET,
  FeelBudget,
  feelSizeWords,
  type FeelTokens,
  feelTokens,
  feelWeight,
  isTooLarge,
  MAX_KEY_UNITS,
} from "./feel-size.ts";
import { MentionIndex, type NameShape, nameShape } from "./mentions.ts";
import { type DecisionVariable, decisionVariables, ruleKeyOf, variableOf, type VariablesReading } from "./model.ts";
import {
  cellOf,
  type ExampleValue,
  type FeelTree,
  hasShortSpaceRuns,
  hidingColumnsOf,
  MAX_STRING_UNITS,
  NULL_RESULT,
  numberDigits,
  numberText,
  OVERLAP_BUDGET,
  overlapsOf,
  resultColumnsOf,
  ResultNumbers,
  resultOf,
  type RuleCells,
  Steps,
} from "./overlap.ts";
import { TextNumbers } from "./text-numbers.ts";

export { numberDigits, numberText };

export type Severity = "ERROR" | "WARN" | "INFO";

/**
 * One finding. Its message and its fields write an id or a name of the file
 * whole only where it is at most SHOWN_CHARACTERS (40) characters: a longer one
 * the message cuts after 40 characters and the fields leave out, and the
 * finding's places (`decisionAt`, `ruleAt`, `earlierAt`, `inputAt`,
 * `outputAt`) name it whatever its length, read against the file the analysis
 * read (or the analysis's `rules`, in the same order). An id or a name many
 * findings quote (a decision's, a rule's, a column's, the earlier rule of
 * every rule a long first rule shadows) was written once per finding: a rule
 * id of 1,000,000 letters shadowing 300 rules made the analysis's JSON 301 MB
 * for a file of 1 MB, and designIQ local's server process died answering it.
 */
export interface DecisionFinding {
  severity: Severity;
  /** stable check id, e.g. "feel-syntax" — safe to key on */
  code: string;
  message: string;
  /** the decision this is about: its id, where it is at most 40 characters */
  decision?: string;
  /** the place of the decision this is about among the file's decisions (DerivedDecision.decisions, the analysis's `rules`) */
  decisionAt?: number;
  /** the rule id, when the finding is about one row: where it is at most 40 characters, and not empty */
  rule?: string;
  /** the place of that rule among its decision table's rules */
  ruleAt?: number;
  /**
   * duplicate-rule, rule-shadowed, rules-overlap: the id of the earlier rule
   * the finding names beside `rule`, where it is at most 40 characters and not
   * empty; earlierRuleOf reads it whole from `earlierAt` for every rule finding
   */
  earlier?: string;
  /** the place of that earlier rule among the same table's rules */
  earlierAt?: number;
  /** the column label, when the finding is about one cell: where it is at most 40 characters */
  column?: string;
  /** the place of the input column the finding is about (its expression or a cell of it) among the table's inputs */
  inputAt?: number;
  /** the place of the output column the finding is about (a cell of it) among the table's outputs */
  outputAt?: number;
  /**
   * rules-overlap: one input both rules match, by variable name as a scenario
   * states it (simulate_decision's `given`); a variable both rules leave open
   * is not in it
   */
  example?: Record<string, ExampleValue>;
}

/** the raw material for writing test cases against one variable */
export interface VariableProfile {
  name: string;
  typeRef: string;
  source: "inputData" | "free";
  /** distinct string literals the rules test against */
  literals: string[];
  /** numbers the rules compare against — the boundary candidates */
  boundaries: number[];
}

export interface DecisionAnalysis {
  findings: DecisionFinding[];
  /** what a scenario has to supply, with value candidates per variable */
  variables: VariableProfile[];
  /** per decision: the rule ids, so a caller can diff coverage against them; a rule without an id by its place,
   *  `(rule 3)`, as a simulation and a run name it (ruleKeyOf) */
  rules: Array<{ decision: string; ruleIds: string[] }>;
  ok: boolean;
}

/** the characters of an id or a name a finding writes whole; a longer one it cuts (shortId) and its fields leave out */
const SHOWN_CHARACTERS = 40;

/**
 * An id or a name as a finding's message writes it: whole up to SHOWN_CHARACTERS (40) characters, else its first 40
 * and "...", of which no more than its first 81 code units are read (40 characters are at most 80 of them). A
 * consumer that names an element a finding's fields leave out (by its place) cuts it so too.
 */
export function shortId(id: string): string {
  return cutAfter(id, SHOWN_CHARACTERS);
}

/** the characters of an id a test run writes whole (runDecisionTests: a decision in its coverage, a decision or a rule
 *  in a failure line); a longer one it cuts after them and names by its place */
const RUN_CHARACTERS = 200;

/**
 * An id as a test run writes it where it repeats it (runDecisionTests): whole up to 200 characters, else its first 200
 * and "...", which the run follows with the element's place (`(decision 2)`, `(rule 3)`) where it has one. Ids a
 * modeler writes are whole; one of 16,380 characters was written once for each of its rules.
 */
export function runId(id: string): string {
  return cutAfter(id, RUN_CHARACTERS);
}

/** `id` whole up to `characters` characters, else its first ones and "...", of which no more than twice as many code
 *  units and one are read */
function cutAfter(id: string, characters: number): string {
  const points = Array.from(id.slice(0, 2 * characters + 1));
  return points.length <= characters ? id : `${points.slice(0, characters).join("")}...`;
}

/**
 * A decision or a rule as a message names it: its id quoted as shortId writes it, or, where it has none (an empty id,
 * as the view reads a missing one), by its place (`at`) among the file's decisions or the table's rules,
 * `(decision 2)`, `(rule 3)`, as a run names an element whose id it cuts (runId). The validator reports a decision
 * without an id (`dmn/structure`), and an id made up for one would read as an id of the file; quoted, the empty id
 * named none.
 */
function idOrPlace(what: "decision" | "rule", id: string, at: number): string {
  return id === "" ? `(${what} ${at + 1})` : `'${shortId(id)}'`;
}

/**
 * a rule a message names beside another one (a duplicate, a shadowed rule, an overlap), its id quoted as shortId
 * writes it; a cut one also by its number in the table (`at`), as two ids that share their first 40 characters read
 * the same cut, and one without an id by that number alone (idOrPlace)
 */
function ruleNamed(id: string, at: number): string {
  if (id === "") return idOrPlace("rule", id, at);
  const shown = shortId(id);
  return shown === id ? `'${id}'` : `'${shown}' (rule ${at + 1})`;
}

/** a finding's field `key` holding an id or a name: only where a message writes it whole (shortId) and it is not empty */
function field<K extends "decision" | "rule" | "earlier" | "column">(
  key: K,
  id: string | undefined,
): Partial<Record<K, string>> {
  return id !== undefined && id !== "" && shortId(id) === id ? ({ [key]: id } as Record<K, string>) : {};
}

/** "-" and "" both mean "any" in a decision table — never FEEL to parse */
const isAny = (entry: string): boolean => entry.trim() === "" || entry.trim() === "-";

/** a node of feelin's lezer parse tree, as far as the checks read it */
interface FeelNode {
  type: { isError: boolean; name: string };
  from: number;
  to: number;
}
type FeelParse = () => FeelTree & { iterate(spec: { enter(node: FeelNode): void }): void };

/**
 * `parse`, run once however often it is asked: its tree again, or its error
 * thrown again. A cell is checked for its syntax, for an exponent and, under
 * UNIQUE and ANY, read for the overlap check, all on one parse.
 */
function once(parse: FeelParse): FeelParse {
  let done: { tree: ReturnType<FeelParse> } | { error: unknown } | undefined;
  return () => {
    if (done === undefined) {
      try {
        done = { tree: parse() };
      } catch (error) {
        done = { error };
      }
    }
    if ("error" in done) throw done.error;
    return done.tree;
  };
}

/** does the lezer parse tree contain error nodes? feelin's parsers are
 *  error-tolerant and return a tree with ⚠ nodes rather than throwing */
function hasSyntaxError(parse: FeelParse) {
  let broken = false;
  try {
    parse().iterate({
      enter(node) {
        if (node.type.isError) broken = true;
      },
    });
  } catch {
    return true;
  }
  return broken;
}

const unaryTestOf = (text: string): FeelParse => once(() => parseUnaryTests(text, {}, undefined));
const expressionOf = (text: string): FeelParse => once(() => parseExpression(text, {}, undefined));

/**
 * A text the analysis reads with feelin (its parse, run once, and its weight: feel-size.ts), or why it does not: it is
 * too large to hand feelin (`over`, its pre-scan: more than the cap, or names that alone take more steps than a file
 * may), or the file's FEEL steps are spent (`unchecked`). feelin's parse grows faster than its text: a cell of 4,000
 * words took 150 ms, of 64,000 words 14 seconds, and a list of 256,000 numbers ran out of memory; 7.9 MB of cells of
 * 2,000 characters took a minute or more; a key of 128,000 characters, which feelin indexes by every prefix, ran out
 * of memory.
 */
type FeelRead =
  { readonly parse: FeelParse; readonly weight: number } | { readonly over: FeelTokens } | { readonly unchecked: true };

function feelRead(text: string, as: "unary" | "expression", feel: FeelBudget): FeelRead {
  const size = feelTokens(text);
  if (isTooLarge(size)) return { over: size };
  if (!feel.take(size)) return { unchecked: true };
  return { parse: as === "unary" ? unaryTestOf(text) : expressionOf(text), weight: feelWeight(size) };
}

/** a text the analysis parses (FeelRead): its parse, run once, and its weight */
type Parsed = { readonly parse: FeelParse; readonly weight: number };

/**
 * The FEEL one analysis reads, and the steps of FEEL it spends (FeelBudget), which every text of the file shares. An
 * input expression and a literal expression are read once, however many of its checks read them: the variables of the
 * file (decisionVariables) and the syntax check both read them, and read apart, such a text was parsed and charged
 * twice, so one of more than half the bound went unchecked even alone in its file. Its parse, its charge and its
 * recovery after a syntax error count once. A read is kept by its place (the input, the decision), never by its text:
 * V8 hashes a string longer than 16,383 units by its length alone, so a map of long texts of one length is a list.
 */
class FeelReads {
  readonly budget = new FeelBudget();
  readonly #read = new WeakMap<object, { readonly text: string; readonly read: FeelRead }>();
  readonly #recovered = new WeakSet<Parsed>();

  /** `text` read as `as`; once for its `place` (an input, a literal decision), where it is the same text there */
  read(text: string, as: "unary" | "expression", place?: object): FeelRead {
    if (place === undefined) return feelRead(text, as, this.budget);
    const known = this.#read.get(place);
    if (known !== undefined && known.text === text) return known.read;
    const read = feelRead(text, as, this.budget);
    this.#read.set(place, { text, read });
    return read;
  }

  /** whether a text read has a syntax error (hasSyntaxError), its recovery charged to the file's steps once */
  broken(read: Parsed): boolean {
    if (!hasSyntaxError(read.parse)) return false;
    if (!this.#recovered.has(read)) {
      this.#recovered.add(read);
      this.budget.broken(read.weight);
    }
    return true;
  }

  /** the variables' reads (decisionVariables): an expression's read at its place, shared with the syntax check */
  readonly reading: VariablesReading = {
    read: (text, place) => {
      const read = this.read(text, "expression", place);
      if (!("parse" in read)) return undefined;
      // the parse is feelin's parseExpression's (expressionOf), which FeelParse types as far as the checks read it
      const parse = read.parse as unknown as () => ReturnType<typeof parseExpression>;
      return { parse, broken: () => this.broken(read) };
    },
  };
}

/** what a text over the cap says of it, its size in words (feelSizeWords): its syntax is not checked */
const overWords = (size: FeelTokens): string => `holds ${feelSizeWords(size)}, so its syntax is not checked`;

/**
 * The first number `text` writes with an exponent (`1e2`), which FEEL has no
 * notation for. The engine still parses one, and reads it without a point as
 * the digits before the `e` (`1e2` is 1, `1.5e2` is 150); another engine does
 * not read it at all. A walk over the number tokens of the parse tree, no
 * pattern over the text: a string (`"1e2"`) or a name (`x1e2`) holds no number.
 */
function exponentIn(parse: FeelParse, text: string): string | undefined {
  let found: string | undefined;
  try {
    parse().iterate({
      enter(node) {
        if (found !== undefined || node.type.name !== "NumericLiteral") return;
        const literal = text.slice(node.from, node.to);
        if (literal.includes("e") || literal.includes("E")) found = literal;
      },
    });
  } catch {
    return undefined;
  }
  return found;
}

/**
 * What exponentMessage said of each literal in the analysis running now: a file holds few distinct literals, and
 * asking the engine again for each cell took 1.7 of the 3.9 seconds of a table of 15,000 rules whose 180,000 cells
 * write `1e5`. analyzeDecision empties it as it starts and ends, so it holds one file's literals at most, for one
 * analysis. A literal longer than 16,383 code units is not kept: V8 hashes a longer string by its length alone, and
 * a map's first lookup of a string finds it among the strings of its hash in V8's one table of strings for the
 * process, so it would be compared with every one as long (MAX_STRING_UNITS, text-numbers.ts).
 */
const exponentMessages = new Map<string, string>();

/** what an exponent finding says: what the engine reads, and the number to write instead */
function exponentMessage(literal: string): string {
  const known = exponentMessages.get(literal);
  if (known !== undefined) return known;
  let read: unknown = null;
  try {
    read = evaluate(literal, {}).value;
  } catch {
    // the message names what to write all the same
  }
  const number = Number(literal);
  const written = Number.isFinite(number) && !String(number).includes("e") ? `, write ${String(number)}` : "";
  const message = `'${literal}' writes a number with an exponent, which FEEL does not have: the engine reads it as ${JSON.stringify(read)}${written}`;
  if (literal.length <= MAX_STRING_UNITS) exponentMessages.set(literal, message);
  return message;
}

/** every number a unary test compares against — `>= 500` → 500, `[1..5]` → 1,5 */
function boundariesOf(entry: string): number[] {
  if (isAny(entry)) return [];
  const numbers: number[] = [];
  for (const match of entry.matchAll(/-?\d+(?:\.\d+)?/g)) {
    const value = Number(match[0]);
    if (Number.isFinite(value)) numbers.push(value);
  }
  return numbers;
}

/** the string literals a unary test accepts — `"AT","CH"` → AT, CH */
function literalsOf(entry: string): string[] {
  if (isAny(entry)) return [];
  return [...entry.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
}

/** hit policies where an earlier rule makes a subsumed later one unreachable */
const FIRST_WINS = new Set(["FIRST", "UNIQUE", "ANY"]);

/**
 * at most this many steps for the shadow check in one analysis, for every table of the file: a node its search takes
 * from its stack is one
 */
export const SHADOW_BUDGET = 4_000_000;

/** a trie node of the rules' input entries: one level per column */
interface EntryNode {
  /** the entries that test a value, by the number of their trimmed text (entryNumbersOf) */
  readonly tests: Map<number, EntryNode>;
  /** the entries that accept anything ("-" or "") */
  any?: EntryNode;
  /** the first rule below this node (rules are added in their order), and its results (their id, resultsKeyOf) */
  readonly first: number;
  readonly firstOutputs: number;
  /** the first rule below this node whose results key differs from the first's */
  other?: number;
}

/** the results true, false and null whose word an input column's label or expression holds */
function boundLiterals(view: DecisionView): Set<string> {
  const bound = new Set<string>();
  for (const input of view.inputs) {
    for (const word of ["true", "false", "null"]) {
      if (input.label?.includes(word) || input.expression.includes(word)) bound.add(word);
    }
  }
  return bound;
}

/**
 * A rule's entries as numbers, each its trimmed text's of the table's TextNumbers, -1 for "-" and "" alike: two rules
 * subsume each other when these are the same. Keyed by the text itself, a table whose cells were distinct literals of
 * 16,408 code units took 2.7 seconds at 960 rules, now 0.37 (text-numbers.ts)
 */
const entryNumbersOf = (when: readonly string[], texts: TextNumbers): number[] =>
  when.map((e) => (isAny(e) ? -1 : texts.numberOf(e.trim())));

/**
 * A rule's results as the engine compares them under ANY, whose legality
 * condition is that they agree: per output column that tells results apart
 * (`isResult`, from resultColumnsOf) and that the rule writes, the number of
 * the literal it yields, else of the text that computes it (ResultNumbers),
 * and per column where such a text can hide the others (`hiding`, from
 * hidingColumnsOf) that text's number. A null is left out, as is a column the
 * rule leaves out (it yields null too), so an empty entry, a missing one and
 * `null` agree, and the key is as long as what the rule writes, not as the
 * table's outputs (a key over every output once made a table of 20,000
 * outputs and 60,000 rules without output entries take a minute or run out of
 * heap), and holds numbers, never a result's text. Two rules with the same
 * key agree; two with other keys may agree as well (`5 + 5` and `10`), which
 * certainlyDiffer tells.
 */
function resultsKeyOf(
  rule: DecisionView["rules"][number],
  cells: RuleCells,
  isResult: readonly boolean[],
  hiding: readonly boolean[],
  numbers: ResultNumbers,
): string {
  const written: number[] = [];
  rule.then.forEach((entry, c) => {
    if (!isResult[c] && !hiding[c]) return;
    const literal = cells.then[c];
    if (literal === NULL_RESULT) return;
    // a literal counts in a column that tells results apart, a text that computes a value in either
    if (literal !== undefined) {
      if (isResult[c]) written.push(c, literal);
    } else written.push(c, numbers.text(entry.trim()));
  });
  return written.join(",");
}

/**
 * Which earlier rule subsumes a later one first, found without comparing it
 * to each of them. Subsumption is conservative: an earlier rule subsumes a
 * later one of as many entries where each of its entries accepts anything or
 * is the later one's test (both trimmed); any other pair is unknown. Two
 * rules that subsume each other are duplicates: their identities (the
 * numbers of their entries, entryNumbersOf, joined) are one. The earlier rules' input entries form a trie per
 * arity, and a later rule's search follows, column by column, the entries
 * that accept anything and the one that tests what it tests. Each node keeps
 * the first rule below it, so the search goes depth first towards the
 * smallest index and leaves a subtree whose first rule comes after the best
 * found so far, on a stack of its own (a call per column overflowed the call
 * stack at some 8,000 input columns). Under ANY an earlier rule counts only
 * when it is identical or may have other results (another resultsKeyOf): the
 * identical ones are a lookup of their own, and each node also keeps the
 * first rule below it whose results key differs from its first rule's, which
 * bounds the search the same way. The keys are compared by the number the
 * table gives each distinct one, so a node of a rule's path compares two
 * numbers, however long the texts a key holds (keys compared in full at each
 * node once took 15 seconds for two rules of 23,000 columns). A table near
 * the save gate's 8 MB holds some 20,000 rules, whose pairs took seconds to
 * compare (an editing engine analyses a decision before and after each
 * edit).
 *
 * Bounded all the same: a rule no earlier rule subsumes leaves no subtree
 * out, and its search takes every node its entries match from its stack
 * (8,192 rules over every mix of "-" and one test in 13 columns, then 4,300
 * none of them subsumes, took 6 to 7 seconds). Each node taken from a stack
 * is a step, of the steps every table of the file shares (`steps`, at most
 * SHADOW_BUDGET in one analysis), and once a step would pass the bound the
 * search stops at the rule it searches for (`stoppedAt`): from that rule on,
 * only the identical earlier rule is looked up, a duplicate is named as
 * before, and a rule the analysis leaves unnamed goes to the overlap check,
 * which has a bound of its own. In a later table the first search that would
 * take a step stops there, so its rules are named as duplicates alone too.
 */
class EarlierRules {
  readonly #byArity = new Map<number, EntryNode>();
  /** the first rule of each identity (its number): the identical earlier rule, for ANY and past the bound */
  readonly #identical = new Map<number, number>();
  /** the nodes the searches take from their stacks, counted for the whole analysis */
  readonly #steps: Steps;
  /** the index of the rule whose search passed the bound: it and the rules after it are searched no more */
  stoppedAt: number | undefined;

  constructor(steps: Steps) {
    this.#steps = steps;
  }

  /**
   * adds the rule at `index`, after every rule before it, with its entries' numbers (entryNumbersOf), its identity
   * and its results (the id of its resultsKeyOf); past the bound, its identity alone. `identical` is the first rule
   * of its identity added before it (identical), which this rule's identity is kept as where there is none
   */
  add(when: readonly number[], identity: number, identical: number | undefined, outputs: number, index: number): void {
    if (identical === undefined) this.#identical.set(identity, index);
    if (this.stoppedAt !== undefined) return;
    const nodeAt = (node: EntryNode | undefined): EntryNode => {
      if (node === undefined) return { tests: new Map(), first: index, firstOutputs: outputs };
      if (node.other === undefined && node.firstOutputs !== outputs) node.other = index;
      return node;
    };
    let node = nodeAt(this.#byArity.get(when.length));
    this.#byArity.set(when.length, node);
    for (const key of when) {
      if (key === -1) {
        node = node.any = nodeAt(node.any);
        continue;
      }
      const child = nodeAt(node.tests.get(key));
      node.tests.set(key, child);
      node = child;
    }
  }

  /** the first rule added so far of the identity given */
  identical(identity: number): number | undefined {
    return this.#identical.get(identity);
  }

  /**
   * The smallest index of a rule added so far that subsumes the rule at
   * `index`, whose entries' numbers are `when` and whose first identical
   * rule added so far is `identical`
   * (identical); with `outputs`, the id of its results key (ANY), of one that
   * is identical to it or has another key. Once the searches pass the bound,
   * the first rule identical to it.
   */
  first(when: readonly number[], identical: number | undefined, index: number, outputs?: number): number | undefined {
    if (this.stoppedAt !== undefined) return identical;
    const root = this.#byArity.get(when.length);
    if (!root) return undefined;
    const bound = (node: EntryNode): number =>
      outputs === undefined || node.firstOutputs !== outputs ? node.first : (node.other ?? Infinity);
    let best = outputs === undefined ? Infinity : (identical ?? Infinity);
    // depth first, on a stack of its own rather than one call per column (a table of some 8,000 input columns
    // overflowed the call stack): the nodes still to search and their depths, the last one next. A node is left
    // out when it is taken from the stack, against the best found by then, as a call for it would have
    const nodes: EntryNode[] = [root];
    const depths: number[] = [0];
    const push = (node: EntryNode | undefined, depth: number): void => {
      if (node === undefined) return;
      nodes.push(node);
      depths.push(depth);
    };
    while (nodes.length > 0) {
      if (!this.#steps.take(1)) {
        this.stoppedAt = index;
        return identical;
      }
      const node = nodes.pop()!;
      const depth = depths.pop()!;
      if (bound(node) >= best) continue;
      if (depth === when.length) {
        best = bound(node);
        continue;
      }
      const any = node.any;
      const test = node.tests.get(when[depth]!);
      // the child whose first rule comes first, first (pushed last): its search may leave the other one out
      if (any !== undefined && test !== undefined && bound(test) < bound(any)) {
        push(any, depth + 1);
        push(test, depth + 1);
      } else {
        push(test, depth + 1);
        push(any, depth + 1);
      }
    }
    return best === Infinity ? undefined : best;
  }
}

/** a number as the analysis's messages write it: with thousands separated */
const counted = (n: number): string => n.toLocaleString("en-US");

/**
 * a value of an example in a message: a number as a cell writes it, a string quoted as FEEL writes one, cut after 40
 * characters, of which no more than its first 81 code units are read (40 characters are at most 80 of them)
 */
function exampleValue(value: ExampleValue): string {
  if (typeof value === "number") return numberText(value);
  if (typeof value !== "string") return String(value);
  const points = Array.from(value.slice(0, 81));
  return points.length <= 40
    ? JSON.stringify(value)
    : `${JSON.stringify(points.slice(0, 40).join("")).slice(0, -1)}..."`;
}

/** an example input in a message: at most six of its variables, then how many more */
function exampleWords(example: ReadonlyArray<readonly [string, ExampleValue]>): string {
  const shown = example.slice(0, 6).map(([name, value]) => `${name} ${exampleValue(value)}`);
  return example.length > shown.length
    ? `${shown.join(", ")} and ${example.length - shown.length} more`
    : shown.join(", ");
}

/**
 * An output column's allowed values as the output-value-not-allowed check reads them, once per column: each trimmed,
 * in a set a rule's trimmed entry is looked up in, and the few its message names. Trimmed and compared again for
 * each rule, 4,000 rules against 20,000 allowed values took 5 seconds. The values are numbered by their text
 * (TextNumbers), so one longer than 16,383 code units is looked up by its pieces' numbers too. The editing engine
 * tells a finding's column by it too.
 */
export class AllowedOutputValues {
  readonly #trimmed = new TextNumbers();
  /**
   * the values a message names: at most six, each cut after 40 characters as an id is (shortId) and a cut string
   * closed again as an example's value is (exampleValue), then how many more, as an example's words do
   * (exampleWords). The whole list in each message made 2,000 rules against 8,000 allowed values an analysis of
   * 254 MB of JSON, and 64,000 rules ran the process out of heap
   */
  readonly words: string;

  constructor(allowed: readonly string[]) {
    for (const value of allowed) {
      this.#trimmed.numberOf(value.trim());
    }
    const shown = allowed.slice(0, 6).map((value) => {
      const word = shortId(value);
      return word !== value && value.trimStart().startsWith('"') ? `${word}"` : word;
    });
    this.words =
      allowed.length > shown.length
        ? `${shown.join(", ")} and ${counted(allowed.length - shown.length)} more`
        : shown.join(", ");
  }

  /** whether `entry` is one of the values, both trimmed */
  has(entry: string): boolean {
    return this.#trimmed.find(entry.trim()) !== undefined;
  }
}

/** the names a caller states, and the names the decisions of the file bind */
interface Inputs {
  readonly variables: readonly DecisionVariable[];
  readonly produced: ReadonlySet<string>;
}

/** the texts the FEEL bound left unparsed in one analysis: how many, and where the first one is */
interface Unchecked {
  count: number;
  first?: { readonly where: string; readonly at: Omit<DecisionFinding, "severity" | "code" | "message"> };
}

/**
 * the steps of the shadow and the overlap check in one analysis, each shared by every table of the file, and the
 * steps of FEEL its parses take (FeelBudget), shared by every text of the file
 */
interface Bounds {
  readonly shadow: Steps;
  readonly overlap: Steps;
  readonly feel: FeelReads;
  readonly unchecked: Unchecked;
  /** the INFO of each check its bound stopped, how many later tables it leaves, and its message for that many */
  readonly stops: Map<
    Steps,
    { readonly info: DecisionFinding; readonly words: (later: number) => string; later: number }
  >;
}

/**
 * The INFO of a check whose bound stopped it at the rule at `index` of a table: where it stopped, and what that
 * leaves of the check (`left`, what holds for the rules it did not check). The steps are the file's (Steps), so the
 * file gets one such INFO per check: where an earlier table spent them, that table's INFO counts this one among the
 * later tables it leaves, and this one gets none of its own (an INFO for each later table, which no step counts,
 * made 16,000 small tables after one that spent the bound twelve times main's analysis). Its message cuts every id
 * short (shortId): written out whole, a rule id of 1,000,000 characters in the INFOs of 18,000 later tables ran out of
 * heap. Its fields hold the decision's and the rule's id only where the message names them whole.
 */
function stopped(
  view: DecisionView,
  decisionAt: number,
  steps: Steps,
  bounds: Bounds,
  index: number,
  code: string,
  check: string,
  left: string,
  findings: DecisionFinding[],
): void {
  const earlier = bounds.stops.get(steps);
  if (earlier !== undefined) {
    earlier.later++;
    earlier.info.message = earlier.words(earlier.later);
    return;
  }
  const rule = view.rules[index]!;
  const bound = `at its bound of ${counted(steps.bound)} steps, which the decision tables of the file share`;
  // the rule's place follows its id: one without an id is named by its place alone
  const ruleQuoted = rule.id === "" ? "" : `'${shortId(rule.id)}' `;
  const words = (later: number): string =>
    `decision ${idOrPlace("decision", view.id, decisionAt)}: the ${check} check stopped at rule ${ruleQuoted}` +
    `(${counted(index + 1)} of ${counted(view.rules.length)}), ${bound}, so ` +
    (later === 0
      ? "that rule and the ones after it"
      : `that rule, the ones after it and the rules of ${counted(later)} later table${later === 1 ? "" : "s"}`) +
    ` ${left}`;
  // no step counts the INFO: a long id in its field wrote it once more (a decision id of 400,000 control characters,
  // 2.4 MB past main's analysis, which designIQ local refused to answer)
  const info: DecisionFinding = {
    severity: "INFO",
    code,
    message: words(0),
    ...field("decision", view.id),
    decisionAt,
    ...field("rule", rule.id),
    ruleAt: index,
  };
  bounds.stops.set(steps, { info, words, later: 0 });
  findings.push(info);
}

function analyzeTable(
  view: DecisionView,
  decisionAt: number,
  inputs: Inputs,
  bounds: Bounds,
  findings: DecisionFinding[],
): void {
  const policy = view.hitPolicy ?? "UNIQUE";
  // UNIQUE and ANY forbid rules that match together (ANY where their results differ): the overlap check reads the cells
  const overlapChecked = policy === "UNIQUE" || policy === "ANY";
  const cells: RuleCells[] = [];
  // under ANY, the output columns where a value an entry computes can hide a rule's other results
  const hiding = policy === "ANY" ? hidingColumnsOf(view) : [];
  /**
   * where a finding sits: the decision, and the rule, the input or the output column it is about, by its place;
   * `column` is the label a cell's finding names its column by
   */
  const at = (
    where: { rule?: number; input?: number; output?: number; column?: string } = {},
  ): Pick<DecisionFinding, "decision" | "decisionAt" | "rule" | "ruleAt" | "column" | "inputAt" | "outputAt"> => ({
    ...field("decision", view.id),
    decisionAt,
    ...(where.rule !== undefined ? { ...field("rule", view.rules[where.rule]?.id), ruleAt: where.rule } : {}),
    ...field("column", where.column),
    ...(where.input !== undefined ? { inputAt: where.input } : {}),
    ...(where.output !== undefined ? { outputAt: where.output } : {}),
  });
  // the decision as its messages name it: its id quoted, or its place where it has none
  const decisionShown = idOrPlace("decision", view.id, decisionAt);

  if (!view.hitPolicy) {
    findings.push({
      severity: "WARN",
      code: "hit-policy-unknown",
      message: `decision ${decisionShown} has no recognizable hit policy — evaluation falls back to UNIQUE`,
      ...at(),
    });
  }
  if (view.aggregation && view.hitPolicy !== "COLLECT") {
    findings.push({
      severity: "WARN",
      code: "aggregation-without-collect",
      message: `aggregation '${view.aggregation}' is ignored under hit policy ${view.hitPolicy ?? "UNIQUE"}`,
      ...at(),
    });
  }
  if (view.rules.length === 0) {
    findings.push({
      severity: "WARN",
      code: "no-rules",
      message: `decision ${decisionShown} has no rules — it can never produce a result`,
      ...at(),
    });
  }
  if (view.outputs.length === 0) {
    findings.push({
      severity: "ERROR",
      code: "no-outputs",
      message: `decision ${decisionShown} has no output column`,
      ...at(),
    });
  }
  if (view.outputs.length > 1 && view.outputs.some((o) => !o.name)) {
    findings.push({
      severity: "ERROR",
      code: "output-unnamed",
      message: `decision ${decisionShown} has several outputs but not all are named — results are not addressable`,
      ...at(),
    });
  }

  /** a text the FEEL bound leaves unparsed (FeelRead `unchecked`): counted, and the first one's place kept */
  const unchecked = (where: string, place: Omit<DecisionFinding, "severity" | "code" | "message">): void => {
    if (bounds.unchecked.count++ === 0)
      bounds.unchecked.first = { where: `${where} of decision ${decisionShown}`, at: place };
  };

  // the input columns whose expression is no valid FEEL, or is not read: the engine reads null there, so they make no
  // claim
  const unparsed = new Set<number>();
  view.inputs.forEach((input, n) => {
    const column = input.label || `#${n + 1}`;
    if (input.expression.trim() === "") {
      // WARN, not ERROR: the blank-decision template ships exactly like this,
      // so an unfinished table must not read as a broken one
      findings.push({
        severity: "WARN",
        code: "input-expression-missing",
        message: `input column '${shortId(column)}' has no expression — it reads nothing, so no rule can match on it`,
        ...at({ input: n, column }),
      });
      return;
    }
    const read = bounds.feel.read(input.expression, "expression", input);
    if ("over" in read) {
      unparsed.add(n);
      findings.push({
        severity: "WARN",
        code: "feel-too-long",
        message: `input column '${shortId(column)}': the expression ${overWords(read.over)} and the column makes no claim in the overlap check`,
        ...at({ input: n, column }),
      });
      return;
    }
    // the engine binds the column's value under its expression and its label for each output it evaluates, and feelin
    // indexes every prefix of a name it is handed (a key of 16,000 characters took 86 ms and 190 MB an output)
    const key =
      input.expression.length > MAX_KEY_UNITS ? "expression" : input.label.length > MAX_KEY_UNITS ? "label" : "";
    if (key !== "") {
      findings.push({
        severity: "WARN",
        code: "feel-too-long",
        message:
          `input column '${shortId(column)}': its ${key} has ${counted(input[key].length)} characters, over the ` +
          `bound of ${counted(MAX_KEY_UNITS)} for a name the engine binds, so the engine does not evaluate the decision`,
        ...at({ input: n, column }),
      });
    }
    if ("unchecked" in read) {
      unparsed.add(n);
      unchecked(`input column '${shortId(column)}'`, at({ input: n, column }));
      return;
    }
    const parse = read.parse;
    if (bounds.feel.broken(read)) {
      unparsed.add(n);
      findings.push({
        severity: "ERROR",
        code: "feel-syntax",
        message: `input column '${shortId(column)}': '${input.expression}' is not valid FEEL`,
        ...at({ input: n, column }),
      });
    } else {
      const literal = exponentIn(parse, input.expression);
      if (literal) {
        findings.push({
          severity: "ERROR",
          code: "feel-exponent",
          message: `input column '${shortId(column)}': ${exponentMessage(literal)}`,
          ...at({ input: n, column }),
        });
      }
    }
  });

  // each output column's allowed values, read once for every rule of the table (AllowedOutputValues)
  const allowedValues: (AllowedOutputValues | undefined)[] = [];
  const allowedOf = (n: number): AllowedOutputValues | undefined => {
    const allowed = view.outputs[n]?.outputValues ?? [];
    if (allowed.length === 0) return undefined;
    return (allowedValues[n] ??= new AllowedOutputValues(allowed));
  };

  // the literals an input column's label or expression can stand for in an output entry: the engine evaluates one in
  // a context that binds each input's expression and label to its value, and feelin reads true, false and null from
  // a context that holds them (an input labelled false makes the result `false` that input's value), so such a
  // literal is read as computed. Any label or expression that holds the word counts, whatever space is around it.
  const bound = policy === "ANY" ? boundLiterals(view) : new Set<string>();
  const numbers = new ResultNumbers();
  for (const [r, rule] of view.rules.entries()) {
    // the rule as its messages name it: its id quoted, or its place where it has none
    const ruleShown = idOrPlace("rule", rule.id, r);
    if (rule.when.length !== view.inputs.length) {
      findings.push({
        severity: "ERROR",
        code: "entry-arity",
        message: `rule ${ruleShown} has ${rule.when.length} input entries but the table has ${view.inputs.length} columns`,
        ...at({ rule: r }),
      });
    }
    if (rule.then.length !== view.outputs.length) {
      findings.push({
        severity: "ERROR",
        code: "entry-arity",
        message: `rule ${ruleShown} has ${rule.then.length} output entries but the table has ${view.outputs.length} outputs`,
        ...at({ rule: r }),
      });
    }
    const when: RuleCells["when"][number][] = [];
    const then: RuleCells["then"][number][] = [];
    const read: RuleCells = { when, then, hides: false };
    if (overlapChecked) cells.push(read);
    rule.when.forEach((entry, n) => {
      if (isAny(entry)) {
        when.push(undefined);
        return;
      }
      const column = view.inputs[n]?.label || `#${n + 1}`;
      const read = bounds.feel.read(entry, "unary");
      if ("over" in read) {
        when.push(undefined);
        findings.push({
          severity: "WARN",
          code: "feel-too-long",
          message: `rule ${ruleShown}, column '${shortId(column)}': the cell ${overWords(read.over)} and it makes no claim in the overlap check`,
          ...at({ rule: r, input: n, column: view.inputs[n]?.label }),
        });
        return;
      }
      if ("unchecked" in read) {
        when.push(undefined);
        unchecked(
          `rule ${ruleShown}, column '${shortId(column)}'`,
          at({ rule: r, input: n, column: view.inputs[n]?.label }),
        );
        return;
      }
      const parse = read.parse;
      if (bounds.feel.broken(read)) {
        when.push(undefined);
        findings.push({
          severity: "ERROR",
          code: "feel-syntax",
          message: `rule ${ruleShown}, column '${shortId(column)}': '${entry}' is not a valid FEEL unary test — it silently matches nothing`,
          ...at({ rule: r, input: n, column: view.inputs[n]?.label }),
        });
        return;
      }
      const literal = exponentIn(parse, entry);
      if (literal) {
        findings.push({
          severity: "ERROR",
          code: "feel-exponent",
          message: `rule ${ruleShown}, column '${shortId(column)}': ${exponentMessage(literal)}`,
          ...at({ rule: r, input: n, column: view.inputs[n]?.label }),
        });
      }
      // a cell with a long run of space is not read: the overlap check would ask the engine about it once per value
      // it tries, and the engine parses the cell each time, in a time that grows with the square of the run
      when.push(
        overlapChecked && !literal && hasShortSpaceRuns(entry)
          ? bounds.overlap.held(cellOf(parse(), entry))
          : undefined,
      );
    });
    rule.then.forEach((entry, n) => {
      const output = view.outputs[n]?.name || `#${n + 1}`;
      if (entry.trim() === "") {
        findings.push({
          severity: "WARN",
          code: "output-empty",
          message: `rule ${ruleShown} leaves output '${shortId(output)}' empty — it yields null when this rule fires`,
          ...at({ rule: r, output: n, column: output }),
        });
        then.push(NULL_RESULT);
        return;
      }
      const read = bounds.feel.read(entry, "expression");
      if ("over" in read) {
        // a result the analysis does not read counts as computed: it may be anything
        then.push(undefined);
        findings.push({
          severity: "WARN",
          code: "feel-too-long",
          message: `rule ${ruleShown}, output '${shortId(output)}': the cell ${overWords(read.over)} and its result counts as computed`,
          ...at({ rule: r, output: n, column: output }),
        });
        return;
      }
      if ("unchecked" in read) {
        then.push(undefined);
        unchecked(`rule ${ruleShown}, output '${shortId(output)}'`, at({ rule: r, output: n, column: output }));
        return;
      }
      const parse = read.parse;
      if (bounds.feel.broken(read)) {
        then.push(undefined);
        findings.push({
          severity: "ERROR",
          code: "feel-syntax",
          message: `rule ${ruleShown}, output '${shortId(output)}': '${entry}' is not a valid FEEL expression`,
          ...at({ rule: r, output: n, column: output }),
        });
        return;
      }
      const literal = exponentIn(parse, entry);
      if (literal) {
        findings.push({
          severity: "ERROR",
          code: "feel-exponent",
          message: `rule ${ruleShown}, output '${shortId(output)}': ${exponentMessage(literal)}`,
          ...at({ rule: r, output: n, column: output }),
        });
      }
      // only ANY compares results: a table of another policy reads none
      const result = policy === "ANY" && !literal ? resultOf(parse(), entry) : undefined;
      const word = result === null ? "null" : result?.kind === "boolean" ? String(result.value) : undefined;
      then.push(result === undefined || (word !== undefined && bound.has(word)) ? undefined : numbers.literal(result));
      const allowed = allowedOf(n);
      if (allowed !== undefined && !allowed.has(entry)) {
        findings.push({
          severity: "WARN",
          code: "output-value-not-allowed",
          message: `rule ${ruleShown} returns ${entry} for '${shortId(output)}', which is not among its allowed values (${allowed.words})`,
          ...at({ rule: r, output: n, column: output }),
        });
      }
    });
    // a value no literal gives (then holds none for it) under a key that can hide the rule's other results
    read.hides = policy === "ANY" && rule.then.some((_, n) => hiding[n] === true && then[n] === undefined);
  }

  // shadowing / duplicates — only where subsumption is certain
  const named = new Set<number>();
  const earlierRules = new EarlierRules(bounds.shadow);
  // each distinct trimmed entry, and each distinct rule identity, as a number
  const entryTexts = new TextNumbers();
  const identities = new TextNumbers();
  const isResult: boolean[] = [];
  if (policy === "ANY") for (const c of resultColumnsOf(view)) isResult[c] = true;
  // each distinct results key once, as a number: the search compares those at every node of a rule's path
  const resultIds = new Map<string, number>();
  const resultIdOf = (key: string): number => {
    let id = resultIds.get(key);
    if (id === undefined) resultIds.set(key, (id = resultIds.size));
    return id;
  };
  /**
   * the number of the literal a rule's entry in an output column yields (ResultNumbers): NULL_RESULT for an empty or
   * missing entry, undefined for one that computes. Read from the rule's cells, which hold one value per entry, read
   * as the table was: never from its text again, which a later rule would pay for as long as that text is
   */
  const literalAt = (index: number, c: number): number | undefined => {
    const then = cells[index]!.then;
    return c < then.length ? then[c] : NULL_RESULT;
  };
  // per earlier rule a later one is compared with: its result columns that hold a literal other than null
  const literalsOf = new Map<number, Map<number, number>>();
  const literalsAt = (index: number): Map<number, number> => {
    let literals = literalsOf.get(index);
    if (literals === undefined) {
      literals = new Map();
      for (let c = 0; c < view.rules[index]!.then.length; c++) {
        const value = isResult[c] ? literalAt(index, c) : undefined;
        if (value !== undefined && value !== NULL_RESULT) literals.set(c, value);
      }
      literalsOf.set(index, literals);
    }
    return literals;
  };
  /**
   * Under ANY: whether the results of two rules certainly differ as the engine compares them. In some result
   * column both yield a literal (null for an empty or missing entry) and the two differ, and neither rule may hide
   * its results (hidingColumnsOf); a result an entry computes may be anything. One pass over the later rule's
   * results, with the earlier rule's literals gathered once for every later rule, both from the cells: no text is
   * read again (an earlier entry of 4 MB of spaces, trimmed again for each of 29,800 later rules, took a minute).
   */
  const certainlyDiffer = (earlier: number, later: number): boolean => {
    if (cells[earlier]!.hides || cells[later]!.hides) return false;
    const literals = literalsAt(earlier);
    // the columns where the earlier rule's literal meets a value of the later rule's other than null
    let met = 0;
    for (let c = 0; c < view.rules[later]!.then.length; c++) {
      const value = isResult[c] ? literalAt(later, c) : NULL_RESULT;
      if (value === NULL_RESULT) continue;
      const literal = literals.get(c);
      if (literal !== undefined) met++;
      if (value === undefined) continue;
      const other = literal ?? literalAt(earlier, c);
      if (other !== undefined && other !== value) return true;
    }
    // a literal of the earlier rule's where the later rule yields null
    return literals.size > met;
  };
  for (let later = 0; later < view.rules.length; later++) {
    const rule = view.rules[later];
    if (!rule) continue;
    // the first earlier rule that subsumes this one: what a check of every earlier rule in order stops at.
    // ANY is the one policy that EXISTS to allow overlapping rules: it is violated only when the overlapping
    // rules disagree on the result, as the engine compares results. An agreeing overlap is well-formed DMN, so
    // the search skips a rule of the same results key for one of another, and names it only where their
    // results certainly differ: a pair that may agree is no claim.
    const outputs =
      policy === "ANY" ? resultIdOf(resultsKeyOf(rule, cells[later]!, isResult, hiding, numbers)) : undefined;
    const entries = entryNumbersOf(rule.when, entryTexts);
    const identity = identities.numberOf(entries.join(","));
    const identical = earlierRules.identical(identity);
    const earlier = earlierRules.first(entries, identical, later, outputs);
    if (earlier !== undefined) {
      const before = view.rules[earlier]!;
      // a duplicate where this rule subsumes the earlier one too, that is where the two are identical: then the
      // earlier one is the first identical rule, which subsumes this one as well (and counts under ANY whatever its
      // results). This rule's identity alone is read: comparing the earlier rule's entries again cost as long as they
      // are for each later rule (an entry of 4 MB of spaces around its test took a minute under the 29,800 rules of
      // that test after it)
      const duplicate = earlier === identical;
      const shadowed = !duplicate && FIRST_WINS.has(policy) && (policy !== "ANY" || certainlyDiffer(earlier, later));
      if (duplicate || shadowed) named.add(later);
      // the earlier rule's id cut in the message and named by its place: written whole for each rule it shadows, a
      // rule id of 1,000,000 letters made the analysis of 300 rules after it 301 MB of JSON
      if (duplicate) {
        findings.push({
          severity: "WARN",
          code: "duplicate-rule",
          message: duplicateMessage(ruleNamed(rule.id, later), ruleNamed(before.id, earlier)),
          ...at({ rule: later }),
          ...field("earlier", before.id),
          earlierAt: earlier,
        });
      } else if (shadowed) {
        findings.push({
          severity: "WARN",
          code: "rule-shadowed",
          message: shadowedMessage(ruleNamed(rule.id, later), ruleNamed(before.id, earlier), policy),
          ...at({ rule: later }),
          ...field("earlier", before.id),
          earlierAt: earlier,
        });
      }
    }
    earlierRules.add(entries, identity, identical, outputs ?? 0, later);
  }
  if (earlierRules.stoppedAt !== undefined) {
    const left = "are named only as a duplicate of an earlier rule";
    const at = earlierRules.stoppedAt;
    stopped(view, decisionAt, bounds.shadow, bounds, at, "rules-shadow-unchecked", "shadow", left, findings);
  }

  if (!overlapChecked) return;
  const { overlaps, stoppedAt } = overlapsOf(
    view,
    cells,
    inputs.variables,
    inputs.produced,
    unparsed,
    named,
    policy === "ANY",
    bounds.overlap,
  );
  for (const { later, earlier, example } of overlaps) {
    const [a, b] = [view.rules[earlier]!.id, view.rules[later]!.id];
    findings.push({
      severity: "WARN",
      code: "rules-overlap",
      message:
        `rules ${ruleNamed(a, earlier)} and ${ruleNamed(b, later)} both match one input (${exampleWords(example)})` +
        `${policy === "ANY" ? " with different results" : ""}: it violates ${policy}`,
      ...at({ rule: later }),
      ...field("earlier", a),
      earlierAt: earlier,
      example: Object.fromEntries(example),
    });
  }
  if (stoppedAt !== undefined) {
    const left = "are not checked for one";
    stopped(view, decisionAt, bounds.overlap, bounds, stoppedAt, "rules-overlap-unchecked", "overlap", left, findings);
  }
}

/** a duplicate's message, of the rules as ruleNamed names them: it names the earlier rule last */
const duplicateMessage = (rule: string, earlier: string): string =>
  `rule ${rule} tests exactly the same inputs as ${earlier}`;

/** a shadowed rule's message, of the rules as ruleNamed names them: it names the earlier rule last */
const shadowedMessage = (rule: string, earlier: string, policy: HitPolicy): string =>
  policy === "UNIQUE" || policy === "ANY"
    ? `rule ${rule} can only fire together with the more general ${earlier} — every match violates ${policy}`
    : `rule ${rule} is unreachable: the earlier ${earlier} matches whenever it does`;

/** the codes whose finding names an earlier rule beside its own (`earlierAt`) */
const EARLIER_CODES: ReadonlySet<string> = new Set(["duplicate-rule", "rule-shadowed", "rules-overlap"]);

/**
 * The earlier rule a rule finding names beside its own (duplicate-rule,
 * rule-shadowed, rules-overlap): its id whole, read from `file`, the file the
 * analysis read, at the finding's places. Its message cuts a long id (and
 * gives that rule's number), and no field holds one: written whole for each
 * later rule, the earlier rule's id made the analysis's JSON outgrow what a
 * string holds. Undefined for any other finding, and for places `file` does
 * not have.
 */
export function earlierRuleOf(
  f: DecisionFinding,
  file: { readonly decisions: readonly { readonly rules: readonly { readonly id: string }[] }[] },
): string | undefined {
  if (!EARLIER_CODES.has(f.code) || f.decisionAt === undefined || f.earlierAt === undefined) return undefined;
  return file.decisions[f.decisionAt]?.rules[f.earlierAt]?.id;
}

/**
 * wiring: an information requirement whose value nothing reads does nothing. A finding names the element a
 * requirement names by its id whole, as the requirement in the file does (its href), and every other id and name
 * cut (shortId)
 */
function analyzeWiring(
  view: DerivedDecision,
  variables: readonly DecisionVariable[],
  findings: DecisionFinding[],
): void {
  const byId = new Map(view.decisions.map((d) => [d.id, d]));
  // each decision's place, by its id: the one byId holds (the last of an id)
  const placeOf = new Map(view.decisions.map((d, n) => [d.id, n]));
  const inputById = new Map(view.inputData.map((i) => [i.id, i]));
  // the variables each decision reads, from `usedBy` in one pass, not one pass per decision
  const readsOf = new Map<string, Set<string>>();
  for (const v of variables) {
    for (const id of v.usedBy) {
      const reads = readsOf.get(id);
      if (reads) reads.add(v.name);
      else readsOf.set(id, new Set([v.name]));
    }
  }

  // each required decision's variable as its search reads it (nameShape), worked out once
  const shapes = new Map<DecisionView, NameShape>();
  for (const [decisionAt, decision] of view.decisions.entries()) {
    const reads = readsOf.get(decision.id) ?? new Set<string>();
    const at = { ...field("decision", decision.id), decisionAt };
    // the decision as its messages name it: its id quoted, or its place where it has none
    const shown = idOrPlace("decision", decision.id, decisionAt);
    // a decision's expressions also read upstream decision variables: its text is read once (MentionIndex), and a
    // decision it requires several times over is asked about once
    const expressions = [...decision.inputs.map((i) => i.expression), decision.expression ?? ""].join(" ");
    const index = new MentionIndex(expressions);
    const answered = new Map<DecisionView, boolean>();
    for (const required of decision.requires.decisions) {
      const upstream = byId.get(required);
      if (!upstream) {
        findings.push({
          severity: "ERROR",
          code: "requirement-dangling",
          message: `decision ${shown} requires '${required}', which does not exist in this file`,
          ...at,
        });
        continue;
      }
      // the variable name is what the expressions must mention — matching on the
      // raw text keeps compound expressions (`upper case(zone)`) in scope
      let mentioned = answered.get(upstream);
      if (mentioned === undefined) {
        let shape = shapes.get(upstream);
        if (shape === undefined) shapes.set(upstream, (shape = nameShape(upstream.variable)));
        answered.set(upstream, (mentioned = index.mentions(shape)));
      }
      if (!mentioned) {
        findings.push({
          severity: "WARN",
          code: "requirement-unused",
          message: `decision ${shown} requires '${upstream.id}' but never reads its result variable '${shortId(upstream.variable)}' — the chain has no effect (case-sensitive)`,
          ...at,
        });
      }
    }
    for (const required of decision.requires.inputData) {
      const input = inputById.get(required);
      if (!input) {
        findings.push({
          severity: "ERROR",
          code: "requirement-dangling",
          message: `decision ${shown} requires input data '${required}', which does not exist in this file`,
          ...at,
        });
        continue;
      }
      if (!reads.has(input.variable)) {
        findings.push({
          severity: "WARN",
          code: "requirement-unused",
          message: `decision ${shown} requires input data '${input.id}' but no column reads its variable '${shortId(input.variable)}'`,
          ...at,
        });
      }
    }
  }

  // a decision of a loop as its message names it: its id cut, or, where it has none, its place (the one byId holds)
  const inLoop = (id: string): string => (id === "" ? idOrPlace("decision", id, placeOf.get(id) ?? 0) : shortId(id));
  // a cycle never evaluates: the engine would silently skip the decisions. One finding per set of decisions that
  // require each other, naming one loop through its first: a finding per requirement back into a loop, each naming
  // the path to it, wrote the ids of a loop of 4,000 decisions 1,000 times (172 MB of JSON from a file of 2.4 MB)
  for (const { first, cycle, size } of requirementLoops(view, byId)) {
    const shown = cycle.length - 1;
    const loop =
      shown <= CYCLE_SHOWN
        ? cycle.map(inLoop).join(" → ")
        : `${cycle
            .slice(0, CYCLE_SHOWN - 1)
            .map(inLoop)
            .join(" → ")} → (${shown - (CYCLE_SHOWN - 1)} more) → ${inLoop(first)}`;
    const all = size > shown ? ` (${size} decisions require each other in all)` : "";
    findings.push({
      severity: "ERROR",
      code: "requirement-cycle",
      message: `decisions form a cycle: ${loop}${all} — none of them can evaluate`,
      ...field("decision", first),
      ...(placeOf.has(first) ? { decisionAt: placeOf.get(first) } : {}),
    });
  }
}

/** the decisions a requirement cycle's message names at most: the first ones of the loop, then how many more */
const CYCLE_SHOWN = 10;

/**
 * The sets of decisions that require each other (the strongly connected
 * components of the requirements, Tarjan's), in the order a walk of the file's
 * decisions meets their first: each with the shortest loop from its first
 * decision back to it (`cycle`, the first one at both ends) and its size. A set
 * of one decision is a loop only where it requires itself. Walked on a stack of
 * its own, once per decision and requirement: the walk recursed once per
 * required decision and copied its path at each step, and a chain of 5,000
 * decisions overflowed the stack (issue #576, 2).
 */
function requirementLoops(
  view: DerivedDecision,
  byId: ReadonlyMap<string, DecisionView>,
): { first: string; cycle: string[]; size: number }[] {
  const requires = (id: string): readonly string[] => byId.get(id)?.requires.decisions ?? [];
  // each decision's place in the walk, and the earliest one it reaches back to on the open stack (Tarjan's low link)
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const open: string[] = [];
  const isOpen = new Set<string>();
  const loops: { first: string; members: ReadonlySet<string> }[] = [];
  const frames: { id: string; next: number }[] = [];
  const enter = (id: string): void => {
    index.set(id, index.size);
    low.set(id, index.get(id)!);
    open.push(id);
    isOpen.add(id);
    frames.push({ id, next: 0 });
  };
  for (const start of view.decisions) {
    if (index.has(start.id)) continue;
    enter(start.id);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const edges = requires(frame.id);
      if (frame.next < edges.length) {
        const to = edges[frame.next++]!;
        if (!byId.has(to)) continue;
        if (!index.has(to)) enter(to);
        else if (isOpen.has(to)) low.set(frame.id, Math.min(low.get(frame.id)!, index.get(to)!));
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      if (low.get(frame.id) !== index.get(frame.id)) continue;
      // the first decision of its set: the set is what the open stack holds from it on
      const members = new Set<string>();
      let member: string;
      do {
        member = open.pop()!;
        isOpen.delete(member);
        members.add(member);
      } while (member !== frame.id);
      if (members.size > 1 || edges.includes(frame.id)) loops.push({ first: frame.id, members });
    }
  }
  loops.sort((a, b) => index.get(a.first)! - index.get(b.first)!);
  return loops.map(({ first, members }) => ({
    first,
    cycle: shortestLoop(first, members, requires),
    size: members.size,
  }));
}

/** the shortest loop from `first` back to it through `members` (a breadth-first search), `first` at both ends */
function shortestLoop(
  first: string,
  members: ReadonlySet<string>,
  requires: (id: string) => readonly string[],
): string[] {
  const before = new Map<string, string>();
  const queue = [first];
  for (let q = 0; q < queue.length; q++) {
    const id = queue[q]!;
    for (const to of requires(id)) {
      if (to === first) {
        const loop: string[] = [];
        for (let at: string | undefined = id; at !== undefined; at = at === first ? undefined : before.get(at)) {
          loop.push(at);
        }
        return [...loop.reverse(), first];
      }
      if (members.has(to) && !before.has(to)) {
        before.set(to, id);
        queue.push(to);
      }
    }
  }
  // a set of decisions that require each other always holds a loop through each of them
  return [first, first];
}

/** the value candidates a test case can draw from, per variable */
function profileVariables(view: DerivedDecision, variables: readonly DecisionVariable[]): VariableProfile[] {
  // the columns that read each variable directly, in the decisions' and their columns' order: one pass
  const columnsOf = new Map<string, { decision: DecisionView; input: DecisionView["inputs"][number]; n: number }[]>();
  for (const decision of view.decisions) {
    decision.inputs.forEach((input, n) => {
      const name = variableOf(input.expression);
      if (name === undefined) return;
      const columns = columnsOf.get(name);
      if (columns) columns.push({ decision, input, n });
      else columnsOf.set(name, [{ decision, input, n }]);
    });
  }
  return variables.map((variable) => {
    // each literal once, in the order the columns and rules first write it, numbered by its text (TextNumbers)
    const seen = new TextNumbers();
    const literals: string[] = [];
    const literal = (l: string): void => {
      const before = seen.size;
      seen.numberOf(l);
      if (seen.size > before) literals.push(l);
    };
    const boundaries = new Set<number>();
    for (const { decision, input, n } of columnsOf.get(variable.name) ?? []) {
      for (const value of input.inputValues) for (const l of literalsOf(value)) literal(l);
      for (const rule of decision.rules) {
        const entry = rule.when[n] ?? "";
        for (const l of literalsOf(entry)) literal(l);
        for (const b of boundariesOf(entry)) boundaries.add(b);
      }
    }
    return {
      name: variable.name,
      typeRef: variable.typeRef,
      source: variable.source,
      literals,
      boundaries: [...boundaries].sort((a, b) => a - b),
    };
  });
}

/** Static analysis of a whole DMN file. `ok` is false iff an ERROR was found. */
export function analyzeDecision(view: DerivedDecision): DecisionAnalysis {
  const findings: DecisionFinding[] = [];
  // the words of each exponent literal, for this analysis alone (exponentMessage)
  exponentMessages.clear();
  if (view.decisions.length === 0) {
    findings.push({ severity: "ERROR", code: "no-decisions", message: "the file declares no decision" });
  }
  // the FEEL the file's texts are read with and the steps they share, its variables' parses first (feel-size.ts)
  const feel = new FeelReads();
  // ONCE, not per decision nor per step: every call parses FEEL for every
  // column of every decision, and `usedBy` already carries the per-decision answer
  const variables = decisionVariables(view, feel.reading);
  const inputs: Inputs = { variables, produced: new Set(view.decisions.map((d) => d.variable)) };
  // the checks' bounds hold for the file, not for each table: the analysis checks every table of it, and a bound per
  // table let a file of 60 small tables that each reached the overlap check's bound take 12 seconds
  const bounds: Bounds = {
    shadow: new Steps(SHADOW_BUDGET),
    overlap: new Steps(OVERLAP_BUDGET),
    feel,
    unchecked: { count: 0 },
    stops: new Map(),
  };
  for (const [decisionAt, decision] of view.decisions.entries()) {
    const at = { ...field("decision", decision.id), decisionAt };
    if (decision.kind === "decisionTable") analyzeTable(decision, decisionAt, inputs, bounds, findings);
    else if (decision.kind === "literalExpression") {
      const expression = decision.expression ?? "";
      const read = expression.trim() === "" ? undefined : feel.read(expression, "expression", decision);
      if (read !== undefined && "over" in read) {
        findings.push({
          severity: "WARN",
          code: "feel-too-long",
          message: `decision ${idOrPlace("decision", decision.id, decisionAt)}: the literal expression ${overWords(read.over)}`,
          ...at,
        });
        continue;
      }
      if (read !== undefined && "unchecked" in read) {
        if (bounds.unchecked.count++ === 0) {
          bounds.unchecked.first = {
            where: `the literal expression of decision ${idOrPlace("decision", decision.id, decisionAt)}`,
            at,
          };
        }
        continue;
      }
      if (read === undefined || feel.broken(read)) {
        findings.push({
          severity: "ERROR",
          code: "feel-syntax",
          message: `decision ${idOrPlace("decision", decision.id, decisionAt)}: '${expression}' is not a valid FEEL expression`,
          ...at,
        });
      } else {
        const literal = exponentIn(read.parse, expression);
        if (literal) {
          findings.push({
            severity: "ERROR",
            code: "feel-exponent",
            message: `decision ${idOrPlace("decision", decision.id, decisionAt)}: ${exponentMessage(literal)}`,
            ...at,
          });
        }
      }
    } else {
      findings.push({
        severity: "WARN",
        code: "decision-without-logic",
        message: `decision ${idOrPlace("decision", decision.id, decisionAt)} has neither a decision table nor a literal expression`,
        ...at,
      });
    }
  }
  // one WARN for the texts past the file's steps of FEEL, where the first of them is
  const { count, first } = bounds.unchecked;
  if (first !== undefined) {
    findings.push({
      severity: "WARN",
      code: "feel-unchecked",
      message:
        `the FEEL syntax check stopped at ${first.where} at its bound of ${counted(FEEL_BUDGET)} steps, which the ` +
        `texts of the file share: ${counted(count)} text${count === 1 ? " is" : "s are"} not checked`,
      ...first.at,
    });
  }
  analyzeWiring(view, variables, findings);
  exponentMessages.clear();

  return {
    findings,
    variables: profileVariables(view, variables),
    rules: view.decisions.map((d) => ({ decision: d.id, ruleIds: d.rules.map(ruleKeyOf) })),
    ok: !findings.some((f) => f.severity === "ERROR"),
  };
}
