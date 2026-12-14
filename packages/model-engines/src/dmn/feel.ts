/**
 * A variable rename in FEEL texts (docs/local-designiq-phase-2.md, 4.5): every
 * name a text reads the variable by (feelin's `VariableName` node) is rewritten,
 * never a context key (`{orderValue: 1}`, a `Key`), a path segment
 * (`x.orderValue`, a `PathName`) or a string. A text that binds the name itself
 * (`for orderValue in ...`, `some`, `every`, a function's parameter) reads its
 * own variable by it: it stays as it is, and the caller counts it.
 *
 * feelin's parsers are error-tolerant: a text whose tree holds an error node is
 * left as it is too (the cell checks and the analysis say what is wrong with
 * it). A text too large for feelin (isTooLarge of @designiq/decisions/feel-size:
 * more than 2,000 tokens, or names that alone take more steps than a file may)
 * that holds the name is never parsed: feelin's parse grows faster than the
 * text. Nor is one past the steps of FEEL the batch may take (FeelChecks of
 * ./cells.ts, which parses each text once for the whole batch). A rename does
 * not touch either and says so (`too-long`, `unchecked`), and whether such a
 * text reads the name is read from its words. Pure.
 */
import { feelSizeWords, type FeelTokens, feelTokens, isTooLarge } from "@designiq/decisions/feel-size";
import { parseExpression, parseUnaryTests } from "feelin";

import { type FeelChecks, UNCHECKED } from "./cells.ts";

/** a FEEL keyword: never a variable's name */
const KEYWORDS = new Set([
  "true",
  "false",
  "null",
  "and",
  "or",
  "not",
  "in",
  "between",
  "instance",
  "of",
  "if",
  "then",
  "else",
  "for",
  "some",
  "every",
  "return",
  "satisfies",
  "function",
  "external",
]);

/** a name a rename may give: a FEEL name of one word, which every text reads without a context */
export const isVariableName = (name: string): boolean => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !KEYWORDS.has(name);

/**
 * the outcome of a rename in one text; `too-long` a text too large for feelin that holds the name, `size` its size in
 * words; `unchecked` one past the batch's steps of FEEL that holds the name
 */
export type Renamed =
  | { kind: "same" }
  | { kind: "renamed"; text: string }
  | { kind: "binds" }
  | { kind: "too-long"; size: string }
  | { kind: "unchecked" };

/** whitespace runs as one space: how a FEEL name of several words compares */
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();

/** the nodes that bind a name of their own: an iteration's, a quantifier's, a parameter's */
const BINDERS = new Set(["InExpression", "QuantifiedInExpression", "ParameterName"]);

/**
 * Where a text reads a name (its `VariableName` nodes), whether it binds the name itself, whether its tree is
 * broken; `over` the size of a text too large for feelin, `unchecked` one past the batch's steps of FEEL: neither is
 * parsed (each counts as broken)
 */
interface Reads {
  readonly reads: readonly { from: number; to: number }[];
  readonly binds: boolean;
  readonly broken: boolean;
  readonly over?: FeelTokens;
  readonly unchecked?: true;
}

/**
 * the reads of `name` in `text`, or undefined when the text does not hold the name's first word at all; parsed by the
 * batch's checks (`feel`) where it has them, so its steps count against the batch's
 */
function readsOf(text: string, as: "unary" | "expression", name: string, feel?: FeelChecks): Reads | undefined {
  if (!text.includes(name.split(/\s+/)[0] ?? name)) return undefined;
  const size = feelTokens(text);
  if (isTooLarge(size)) return { reads: [], binds: false, broken: true, over: size };
  let tree;
  if (feel !== undefined) {
    const checked = feel.tree(as, text, size);
    if (checked === UNCHECKED) return { reads: [], binds: false, broken: true, unchecked: true };
    // a broken tree: the checks keep none
    if (checked === undefined) return { reads: [], binds: false, broken: true };
    tree = checked;
  } else {
    try {
      tree = as === "unary" ? parseUnaryTests(text, {}, undefined) : parseExpression(text, {}, undefined);
    } catch {
      return { reads: [], binds: false, broken: true };
    }
  }
  const wanted = flat(name);
  const reads: { from: number; to: number }[] = [];
  let broken = false;
  let binds = false;
  tree.iterate({
    enter(node) {
      if (node.type.isError) broken = true;
      if (node.name === "Name" && BINDERS.has(node.node.parent?.name ?? "")) {
        if (flat(text.slice(node.from, node.to)) === wanted) binds = true;
      }
      if (node.name === "VariableName") {
        if (flat(text.slice(node.from, node.to)) === wanted) reads.push({ from: node.from, to: node.to });
        return false;
      }
      return !broken;
    },
  });
  return { reads, binds, broken };
}

/**
 * Whether `text` reads the variable `name`: a `VariableName` node of it, where
 * the text does not bind the name itself. A text whose tree is broken, one too
 * large for feelin or one past the batch's steps of FEEL (`feel`) reads it when
 * it holds the name as a word, so a check that keeps a variable another text
 * needs errs on the side of keeping it.
 */
export function readsVariable(text: string, as: "unary" | "expression", name: string, feel?: FeelChecks): boolean {
  const found = readsOf(text, as, name, feel);
  if (found === undefined) return false;
  if (found.broken) {
    const word = flat(name)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/ /g, "\\s+");
    return new RegExp(`(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])`, "u").test(text);
  }
  return found.reads.length > 0 && !found.binds;
}

/** `text` with every read of `from` named `to` (see the header); parsed by the batch's checks (`feel`) */
export function renameVariable(
  text: string,
  as: "unary" | "expression",
  from: string,
  to: string,
  feel?: FeelChecks,
): Renamed {
  const found = readsOf(text, as, from, feel);
  if (found?.over) return { kind: "too-long", size: feelSizeWords(found.over) };
  if (found?.unchecked) return { kind: "unchecked" };
  if (found === undefined || found.broken) return { kind: "same" };
  const { reads, binds } = found;
  if (binds) return { kind: "binds" };
  if (reads.length === 0) return { kind: "same" };
  let out = "";
  let at = 0;
  for (const read of reads) {
    out += `${text.slice(at, read.from)}${to}`;
    at = read.to;
  }
  return { kind: "renamed", text: `${out}${text.slice(at)}` };
}
