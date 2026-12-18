/**
 * Decision test cases: the versioned, reviewable artefact next to a `.dmn`.
 *
 *   processes/rabatt.dmn
 *   processes/rabatt.tests.yaml     ← this
 *
 * A sidecar file, NOT DMN extension elements: `.yaml` is already an editable
 * live document on the platform, it diffs and reviews like prose, it ships in
 * the same release PR as the model — and a dmn-js round-trip would silently
 * drop foreign extension elements it has no moddle descriptor for.
 *
 *   decision: rabatt              # optional, defaults to the file stem
 *   cases:
 *     - name: Stammkunde ab 500 EUR
 *       given: { kundentyp: stamm, bestellwert: 500 }
 *       expect:
 *         value: 10               # the decision's result
 *         rules: [Rule_stamm_gross]   # the rule(s) that MUST fire
 *     - name: Unbekannter Kundentyp
 *       given: { kundentyp: partner }
 *       expect: { value: null }
 *
 * A case with NO `expect` is legal and reported as `pending` together with the
 * value it actually produced — that is the golden-master path: record today's
 * behaviour, review it, then freeze it. Expectations that a human (or the
 * business) did not sign off on are worth little; recording what the model
 * does today is worth a lot, because it makes the NEXT change visible.
 *
 * `value` is compared against the decision's DMN result: a scalar for a single
 * output, an object for several, a list under COLLECT. `rules` is compared as
 * a SET against the rules the hit policy reported.
 */
import type { DerivedDecision } from "@designiq/notations/derive";
import {
  Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  type Node,
  parse as parseYaml,
  parseDocument,
  stringify as stringifyYaml,
  visit,
  type YAMLMap,
} from "yaml";

import { runId } from "./analyze.ts";
import { plainValue, type RawValue } from "./engine.ts";
import { DecisionTooLarge, type DecisionTooLargeReason } from "./feel-size.ts";
import { ruleKeyOf } from "./model.ts";
import { decisionSimulator, type Scenario } from "./simulate.ts";

/** the sidecar's file suffix — `rabatt.dmn` → `rabatt.tests.yaml` */
export const TESTS_SUFFIX = ".tests.yaml";

/** the test file belonging to a .dmn path (same folder, same stem) */
export function testsPathFor(dmnPath: string): string {
  return dmnPath.replace(/\.dmn$/i, "") + TESTS_SUFFIX;
}

export interface CaseExpectation {
  /** the expected result of the suite's decision */
  value?: unknown;
  /** rule ids the hit policy must report, compared as a set */
  rules?: string[];
  /** per-decision expectations, for chained DRDs */
  decisions?: Record<string, { value?: unknown; rules?: string[] }>;
}

export interface TestCase {
  name: string;
  given: Scenario;
  /** absent = golden-master candidate: run it, report what it does */
  expect?: CaseExpectation;
}

export interface TestSuite {
  /** the decision the top-level expectations are about */
  decision?: string;
  cases: TestCase[];
}

export interface CaseOutcome {
  name: string;
  status: "pass" | "fail" | "pending";
  given: Scenario;
  /** what the model actually produced — always present, also on pass */
  actual: {
    value: unknown;
    rules: string[];
    decisions: Record<string, { value: unknown; rules: string[] }>;
  };
  /** one human-readable line per unmet expectation */
  failures: string[];
  /** scenario keys that match no variable of the model */
  unknownInputs: string[];
  /** variables the case left unset: every one a decision reads (its FEEL reads it, or a requirement connects it), and
   *  the first six no decision reads */
  missingInputs: string[];
  /** the variables no decision reads that the case left unset past those six, where there are more */
  missingInputsOmitted?: number;
}

export interface SuiteOutcome {
  /** the decision the suite is about */
  decision: string;
  cases: CaseOutcome[];
  passed: number;
  failed: number;
  pending: number;
  /**
   * Every rule of the model with the cases that touched it. `matchedBy` = the
   * rule's conditions held; `decidedBy` = the hit policy actually reported it.
   * The distinction matters: under FIRST a shadowed rule matches all day
   * without its result ever being observed.
   */
  coverage: Array<{ decision: string; rule: string; matchedBy: string[]; decidedBy: string[] }>;
  /** rules whose result no case ever observed — "<decision>/<rule>". Here and in `coverage` a decision id
   *  longer than 200 characters is cut and named by its place, `<first 200>... (decision 2)` (runId): whole, it was
   *  written once for each of its rules. A decision or a rule without an id is named by its place alone,
   *  `(decision 1)/(rule 2)` */
  uncoveredRules: string[];
  /** true when nothing failed (pending cases do not fail a suite) and the cases ran */
  ok: boolean;
  /**
   * Set where the engine does not evaluate the decision (DecisionTooLarge, @designiq/decisions/feel-size): why, in
   * its words. No case ran: `cases`, `coverage` and `uncoveredRules` are empty and `ok` is false (notRunMessage says
   * it for the cases of the suite). Never set for a suite of no case, which evaluates nothing
   */
  refused?: { reason: DecisionTooLargeReason; message: string };
}

/** what a host says of `cases` test cases a refused run (SuiteOutcome.refused) did not run */
export const notRunMessage = (cases: number, refused: { message: string }): string =>
  `${cases.toLocaleString("en-US")} test case${cases === 1 ? "" : "s"} not run: ${refused.message}`;

/** the decision top-level expectations refer to: the one nothing else needs
 *  (the leaf of the DRD), else the last one declared */
export function mainDecisionOf(view: DerivedDecision): string | undefined {
  const required = new Set(view.decisions.flatMap((d) => d.requires.decisions));
  const leaves = view.decisions.filter((d) => !required.has(d.id));
  return (leaves[leaves.length - 1] ?? view.decisions[view.decisions.length - 1])?.id;
}

/** Parse a sidecar. Throws with an actionable message — a malformed test file
 *  must never look like "0 cases, all green". */
export function parseTestSuite(raw: string, file = "<tests>"): TestSuite {
  let doc: unknown;
  try {
    doc = parseYaml(raw);
  } catch (e) {
    throw new Error(`${file}: not valid YAML — ${(e as Error).message}`);
  }
  if (doc === null || doc === undefined) return { cases: [] };
  if (typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error(`${file}: expected a mapping with a 'cases' list`);
  }
  const record = doc as Record<string, unknown>;
  const rawCases = record.cases;
  if (rawCases !== undefined && !Array.isArray(rawCases)) {
    throw new Error(`${file}: 'cases' must be a list`);
  }
  const cases: TestCase[] = (rawCases ?? []).map((entry, n) => {
    const at = `${file}: case #${n + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`${at} must be a mapping with 'name' and 'given'`);
    }
    const c = entry as Record<string, unknown>;
    const name = typeof c.name === "string" && c.name.trim() !== "" ? c.name.trim() : `case ${n + 1}`;
    if (c.given !== undefined && (typeof c.given !== "object" || c.given === null || Array.isArray(c.given))) {
      throw new Error(`${at} ('${name}'): 'given' must be a mapping of variable → value`);
    }
    const given = (c.given ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(given)) {
      const kind = typeof value;
      if (value !== null && kind !== "string" && kind !== "number" && kind !== "boolean") {
        throw new Error(`${at} ('${name}'): given.${key} must be a string, number, boolean or null`);
      }
    }
    if (c.expect !== undefined && (typeof c.expect !== "object" || c.expect === null || Array.isArray(c.expect))) {
      throw new Error(`${at} ('${name}'): 'expect' must be a mapping (omit it to record the current behaviour)`);
    }
    return {
      name,
      given: given as Scenario,
      ...(c.expect === undefined ? {} : { expect: c.expect as CaseExpectation }),
    };
  });
  const decision = typeof record.decision === "string" ? record.decision : undefined;
  return { ...(decision ? { decision } : {}), cases };
}

/** Render a suite back to YAML (stable key order, block style) */
export function serializeTestSuite(suite: TestSuite): string {
  const doc = {
    ...(suite.decision ? { decision: suite.decision } : {}),
    cases: suite.cases.map((c) => ({
      name: c.name,
      given: c.given,
      ...(c.expect ? { expect: c.expect } : {}),
    })),
  };
  return stringifyYaml(doc, { lineWidth: 0 });
}

/**
 * The suite written into the sidecar's own text (finding 13): what a save does not
 * change stays as it was, byte for byte, its comments, blank lines and flow style
 * (`given: { a: 1 }`) included, so the release diff shows the cases that changed and
 * nothing else. A case is matched to the stored one at its place, or else to the
 * first unmatched one of the same name. An unchanged case keeps its text; a changed
 * one is written again from its own nodes (its flow style and inner comments kept)
 * after the comment lines above it; a new one is written in the style of the file's
 * first case; a case no longer in the suite goes, with the comment lines above it
 * (the first case's are those after the `cases:` line, indented like the cases). A
 * case the file names by its place (`case 2`, no `name`) gets its name written when
 * it moves. A save that leaves no case, changes the `decision`, or meets a flow list
 * is written again from the parsed document, which keeps the comments but not every
 * spacing; so is a file whose aliases a case lost (its aliases resolved first).
 *
 * Every text is read back before it is returned: one that does not read as the suite
 * (an alias whose anchor went, an anchored value two cases share) is not written, the
 * next way is tried, and a fresh dump (serializeTestSuite) is the last. A text that
 * does not parse as a suite is written anew.
 */
export function updateTestSuiteText(raw: string, suite: TestSuite): string {
  const fresh = serializeTestSuite(suite);
  // what the suite reads as once written: the bar every other text must clear
  let want: TestSuite;
  try {
    want = parseTestSuite(fresh);
  } catch {
    return fresh;
  }
  for (const mode of ["splice", "document"] as const) {
    let out: string | undefined;
    try {
      out = writeInto(raw, suite, mode);
    } catch {
      out = undefined;
    }
    if (out !== undefined && readsAs(out, want)) return out;
  }
  return fresh;
}

/** whether `text` parses as `want`: the same decision and the same cases in order */
function readsAs(text: string, want: TestSuite): boolean {
  let got: TestSuite;
  try {
    got = parseTestSuite(text);
  } catch {
    return false;
  }
  return (
    (got.decision ?? "") === (want.decision ?? "") &&
    got.cases.length === want.cases.length &&
    got.cases.every((c, n) => sameValue(plainCase(c), plainCase(want.cases[n]!)))
  );
}

/**
 * `suite` into the stored text, one way: `splice` keeps the stored text around and
 * between the cases (undefined where it cannot: no case left, a new `decision`, a
 * flow list); `document` writes the parsed document again, its aliases resolved.
 * undefined when the stored text is no suite.
 */
function writeInto(raw: string, suite: TestSuite, mode: "splice" | "document"): string | undefined {
  let storedCases: TestCase[];
  let storedDecision: string | undefined;
  try {
    ({ cases: storedCases, decision: storedDecision } = parseTestSuite(raw));
  } catch {
    return undefined;
  }
  const parsed = parseDocument(raw);
  if (parsed.errors.length > 0 || !isMap(parsed.contents)) return undefined;
  const doc = parsed as unknown as Document;
  // each case its own nodes: a changed anchored value must not change the cases that alias it
  if (mode === "document") resolveAliases(doc);
  const root = doc.contents as unknown as YAMLMap<unknown, unknown>;
  const list = root.get("cases", true);
  const items = isSeq(list) ? (list.items as Node[]) : [];

  // each case of the suite: the stored node it continues (changed or not), or a new one
  const plain = suite.cases.map(plainCase);
  const used = new Set<number>();
  // the stored cases of each name that are a mapping, in file order, read up to the first one not used yet: a case
  // takes the one at its place, or else that first unmatched one of its name. Indexed once, where a search of the
  // stored cases for each case cost the square of the cases that moved (1,000 cases behind a new first one asked
  // 502,500 times whether a stored case was used)
  const byName = new Map<string, { next: number; indexes: number[] }>();
  storedCases.forEach((c, i) => {
    if (!isMap(items[i])) return;
    const named = byName.get(c.name);
    if (named) named.indexes.push(i);
    else byName.set(c.name, { next: 0, indexes: [i] });
  });
  const firstUnused = (name: string): number => {
    const named = byName.get(name);
    if (!named) return -1;
    while (named.next < named.indexes.length && used.has(named.indexes[named.next]!)) named.next++;
    return named.indexes[named.next] ?? -1;
  };
  const plan = plain.map((value, n) => {
    const at = n < items.length && !used.has(n) && storedCases[n]?.name === value.name ? n : undefined;
    const stored = at ?? firstUnused(suite.cases[n]!.name);
    if (stored < 0 || !isMap(items[stored])) return { value, stored: undefined, same: false, keepName: false };
    used.add(stored);
    // a case the file names by its place (`case 2`) reads otherwise at another place
    const keepName = spellsName(items[stored]) || `case ${n + 1}` === value.name;
    return { value, stored, same: keepName && sameValue(plainCase(storedCases[stored]!), value), keepName };
  });
  const template = items.find((node) => isMap(node));
  const spaced = items.some((item, i) => i > 0 && item.spaceBefore === true);
  const nodeOf = (step: (typeof plan)[number], n: number): Node => {
    if (step.stored === undefined) {
      const node = doc.createNode(step.value, { aliasDuplicateObjects: false });
      if (template) mimic(node, template);
      if (n > 0 && spaced) node.spaceBefore = true;
      return node;
    }
    const node = items[step.stored]!;
    if (!step.same)
      writeCase(doc, node, step.value, step.keepName ? storedCases[step.stored]!.name : undefined, template);
    return node;
  };

  if (mode === "document") {
    if (suite.decision) root.set("decision", suite.decision);
    else root.delete("decision");
    if (!isSeq(list)) {
      root.set("cases", doc.createNode(plain, { aliasDuplicateObjects: false }));
      return doc.toString({ lineWidth: 0 });
    }
    // the comment lines above the first case are the list's in the document: they are that case's
    if (list.commentBefore && items[0]) {
      items[0].commentBefore = [list.commentBefore, items[0].commentBefore].filter(Boolean).join("\n");
      list.commentBefore = undefined;
    }
    const next = plan.map(nodeOf);
    next.forEach((node, n) => {
      if (n === 0) node.spaceBefore = false;
      else if (spaced) node.spaceBefore = true;
    });
    list.items = next;
    return doc.toString({ lineWidth: 0 });
  }

  const key = root.items.find((pair) => isScalar(pair.key) && pair.key.value === "cases")?.key as Node | undefined;
  const spliceable =
    plan.length > 0 &&
    key?.range !== undefined &&
    key.range !== null &&
    (suite.decision ?? undefined) === storedDecision &&
    isSeq(list) &&
    !list.flow &&
    items.length > 0 &&
    items.every((node) => node.range && raw.slice(lineStart(raw, node.range[0]), node.range[0]).trim() === "-");
  if (!spliceable) return undefined;

  const first = lineStart(raw, items[0]!.range![0]);
  const column = raw.slice(first, items[0]!.range![0]).indexOf("-");
  // the first case's own comment lines: from the first comment line after the `cases:` line
  // that is indented like the cases. What comes before is the file's head
  let firstGap = first;
  let at = raw.indexOf("\n", key.range![1]) + 1;
  while (at > 0 && at < first) {
    const end = raw.indexOf("\n", at) + 1 || first;
    const line = raw.slice(at, end);
    const text = line.trimStart();
    if (text.startsWith("#") && line.length - text.length >= column) {
      firstGap = at;
      break;
    }
    at = end;
  }
  // the stored text around and between the cases, each case's own span after the
  // comment lines above it (`gap`)
  const span = (i: number): { gapFrom: number; from: number; to: number } => {
    const range = items[i]!.range!;
    return {
      gapFrom: i === 0 ? firstGap : items[i - 1]!.range![2],
      from: lineStart(raw, range[0]),
      to: range[2],
    };
  };
  const out: string[] = [raw.slice(0, firstGap)];
  // a file that ends without a newline after its last case: the next one starts a line
  const newline = (): void => {
    if (!(out.at(-1) ?? "\n").endsWith("\n")) out.push("\n");
  };
  plan.forEach((step, n) => {
    if (n > 0) newline();
    if (step.stored !== undefined) {
      const { gapFrom, from, to } = span(step.stored);
      // the comment lines above a case stay with it. A case that moves first leaves its
      // blank line behind, the former first takes one
      const gap = raw.slice(gapFrom, from);
      out.push(n === 0 ? gap.replace(/^\n+/, "") : step.stored === 0 && spaced ? `\n${gap}` : gap);
      out.push(step.same ? raw.slice(from, to) : renderItem(nodeOf(step, n), column));
      return;
    }
    const node = nodeOf(step, n);
    out.push(`${node.spaceBefore ? "\n" : ""}${renderItem(node, column)}`);
  });
  out.push(raw.slice(items[items.length - 1]!.range![2]));
  return out.join("");
}

/** every alias replaced by a copy of what it names, and the anchors gone */
function resolveAliases(doc: Document): void {
  visit(doc, {
    Alias(_, alias) {
      const target = alias.resolve(doc);
      return target ? (target.clone() as Node) : undefined;
    },
  });
  dropAnchors(doc);
}

/** `of` and everything in it without an anchor; returns `of` */
function dropAnchors<T extends Document | Node>(of: T): T {
  visit(of, {
    Node(_, node) {
      if ((isMap(node) || isSeq(node) || isScalar(node)) && node.anchor) node.anchor = undefined;
    },
  });
  return of;
}

/** whether a stored case node spells its name (else the file names it by its place) */
function spellsName(node: Node | undefined): boolean {
  if (!isMap(node)) return false;
  const name = node.get("name");
  return typeof name === "string" && name.trim() !== "";
}

/** the offset where the line holding `offset` starts */
const lineStart = (text: string, offset: number): number => text.lastIndexOf("\n", offset - 1) + 1;

/** one case as a block list item at `column`, the comment lines above it left to the caller */
function renderItem(node: Node, column: number): string {
  const { commentBefore, spaceBefore } = node;
  node.commentBefore = undefined;
  node.spaceBefore = false;
  const one = new Document([node]);
  const text = one.toString({ lineWidth: 0 });
  node.commentBefore = commentBefore;
  node.spaceBefore = spaceBefore;
  const pad = " ".repeat(column);
  return text
    .split("\n")
    .map((line) => (line === "" ? line : pad + line))
    .join("\n");
}

/** a stored case node takes the new values: its name only when it reads otherwise.
 *  `storedName` is the name the stored case reads as where it stays, undefined when
 *  the name must be written (it moved from the place that named it) */
function writeCase(
  doc: Document,
  node: Node,
  value: Record<string, unknown>,
  storedName: string | undefined,
  like: Node | undefined,
): void {
  if (!isMap(node)) return;
  for (const [key, next] of Object.entries(value)) {
    // a name the file spells otherwise (padded, or left out: `case 3`) stays as written
    if (key === "name" && storedName !== undefined && storedName === next) continue;
    // a name the file left out comes first, where every case has it
    if (key === "name" && !node.has("name")) node.items.unshift(doc.createPair("name", next));
    else setKey(doc, node, key, next, like);
  }
  if (!("expect" in value)) node.delete("expect");
}

/** a case as the file holds it: name, given, then expect when there is one */
const plainCase = (c: TestCase): Record<string, unknown> => ({
  name: c.name,
  given: c.given,
  ...(c.expect ? { expect: c.expect } : {}),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);

/** `key` of `map` set to `value` in place: the node it has keeps its style and comments */
function setKey(doc: Document, map: Node, key: string, value: unknown, like: Node | undefined): void {
  if (!isMap(map)) return;
  const current = map.get(key, true);
  const next = current === undefined ? undefined : assign(doc, current as Node, value);
  if (next === current && current !== undefined) return;
  const node = next ?? doc.createNode(value, { aliasDuplicateObjects: false });
  const model = isMap(like) ? like.get(key, true) : undefined;
  if (current === undefined && model) mimic(node as Node, model as Node);
  map.set(key, node);
}

/** `value` into the stored `node`: the same node, changed where it differs, or a new
 *  one (of the same flow style) when the shape changed */
function assign(doc: Document, node: Node, value: unknown): Node {
  // an alias: a copy of what it names takes the value, in its style, and no anchor of its own
  if (isAlias(node)) {
    const target = node.resolve(doc);
    if (!target) return doc.createNode(value, { aliasDuplicateObjects: false });
    return assign(doc, dropAnchors(target.clone() as Node), value);
  }
  if (isRecord(value) && isMap(node)) {
    for (const [key, next] of Object.entries(value)) setKey(doc, node, key, next, node);
    for (const pair of [...node.items]) {
      const key = isScalar(pair.key) ? pair.key.value : pair.key;
      if (typeof key !== "string" || !(key in value)) node.delete(pair.key);
    }
    return node;
  }
  if (Array.isArray(value) && isSeq(node)) {
    const like = node.items[0] as Node | undefined;
    node.items = value.map((item, n) => {
      const stored = node.items[n] as Node | undefined;
      if (stored !== undefined) return assign(doc, stored, item);
      const created = doc.createNode(item, { aliasDuplicateObjects: false });
      if (like) mimic(created, like);
      return created;
    });
    return node;
  }
  const scalar = value === null || ["string", "number", "boolean"].includes(typeof value);
  if (scalar && isScalar(node)) {
    if (!sameValue(node.value, value) || typeof node.value !== typeof value) node.value = value;
    return node;
  }
  const created = doc.createNode(value, { aliasDuplicateObjects: false });
  mimic(created, node);
  return created;
}

/** give a new node the flow style of the stored one it stands in for, key by key */
function mimic(node: Node, like: Node): void {
  if ((isMap(node) || isSeq(node)) && (isMap(like) || isSeq(like)) && like.flow) node.flow = true;
  if (isMap(node) && isMap(like)) {
    for (const pair of node.items) {
      const model = like.get(pair.key, true);
      if (model && pair.value) mimic(pair.value as Node, model as Node);
    }
  }
  if (isSeq(node) && isSeq(like) && like.items[0]) {
    for (const item of node.items) mimic(item as Node, like.items[0] as Node);
  }
}

/** DMN numbers are decimals; YAML gives us JS numbers. Compare structurally,
 *  with a tolerance that only forgives float representation (4.90 vs 4.9). */
function sameValue(expected: unknown, actual: unknown): boolean {
  if (typeof expected === "number" && typeof actual === "number") {
    return Math.abs(expected - actual) < 1e-9;
  }
  if (expected === null || actual === null) return expected === actual;
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) return false;
    return expected.every((v, i) => sameValue(v, actual[i]));
  }
  if (typeof expected === "object" && typeof actual === "object") {
    const e = expected as Record<string, unknown>;
    const a = actual as Record<string, unknown>;
    const keys = new Set([...Object.keys(e), ...Object.keys(a)]);
    return [...keys].every((k) => sameValue(e[k], a[k]));
  }
  return expected === actual;
}

/** the characters of a value a failure line writes whole; a longer one it cuts after them */
const VALUE_CHARACTERS = 200;
/** the rule ids of a list a failure line writes, then how many more */
const LISTED_RULES = 20;
/** the unknown inputs of a case written in a failure line each; the rest are counted in one line */
const UNKNOWN_LINES = 6;
/** the unset variables no decision reads that a case's missingInputs name; the rest it counts */
const UNREAD_MISSING = 6;

/** how many of a case's failure lines, at their front, are about its `unknown` inputs (a line each, then one line
 *  that counts the rest) */
export const unknownInputLines = (unknown: number): number =>
  Math.min(unknown, UNKNOWN_LINES) + (unknown > UNKNOWN_LINES ? 1 : 0);

/**
 * an id as a run writes it (runId), and where runId cuts it its `place` (0-based) where it has one: `<cut> (rule 3)`;
 * an element without an id (an empty one) by its place alone, `(rule 3)`, as the analysis names it
 */
const placed = (id: string, what: "decision" | "rule", place: number | undefined): string => {
  if (id === "" && place !== undefined) return `(${what} ${place + 1})`;
  const shown = runId(id);
  return shown === id || place === undefined ? shown : `${shown} (${what} ${place + 1})`;
};

/** `text` whole up to `characters` characters, else its first ones and "...", of which no more than twice as many
 *  code units and one are read */
function cut(text: string, characters: number): string {
  const points = Array.from(text.slice(0, 2 * characters + 1));
  return points.length <= characters ? text : `${points.slice(0, characters).join("")}...`;
}

/** a value in a failure line: a string in quotes, anything else as JSON, cut after VALUE_CHARACTERS characters */
const show = (value: unknown): string =>
  cut(typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? "null"), VALUE_CHARACTERS);

/** rule ids in a failure line: the first LISTED_RULES, each as `placed` writes it by its place in the table
 *  (`placeOf`), then how many more */
const ruleList = (ids: string[], placeOf: (rule: string) => number | undefined): string =>
  ids
    .slice(0, LISTED_RULES)
    .map((id) => placed(id, "rule", placeOf(id)))
    .join(", ") +
    (ids.length > LISTED_RULES ? ` and ${(ids.length - LISTED_RULES).toLocaleString("en-US")} more` : "") || "(none)";

/**
 * Run a suite against a decision view. Pure: no filesystem, no engine state.
 * What the view alone decides is derived once for the suite (decisionSimulator).
 * A decision the engine does not evaluate (DecisionTooLarge) is one refusal for
 * the suite (`refused`), never a failed case for each; a suite of no case
 * evaluates nothing and is not weighed.
 */
export function runDecisionTests(view: DerivedDecision, suite: TestSuite): SuiteOutcome {
  const main = suite.decision ?? mainDecisionOf(view) ?? "";
  if (suite.cases.length === 0) return casesRun(view, main, []);
  let simulator: ReturnType<typeof decisionSimulator>;
  try {
    simulator = decisionSimulator(view);
  } catch (e) {
    if (!(e instanceof DecisionTooLarge)) throw e;
    return {
      decision: main,
      cases: [],
      passed: 0,
      failed: 0,
      pending: 0,
      coverage: [],
      uncoveredRules: [],
      ok: false,
      refused: { reason: e.reason, message: e.message },
    };
  }
  const { variables, simulate } = simulator;
  // the variables a decision reads: one its FEEL reads (usedBy; the engine hands every input data to every decision
  // by name, a requirement or not) or a requirement connects, which designIQ local tells a variable no case gives by.
  // A case's missingInputs keep each of them, and only the first few of the rest. Each case listed every variable it
  // left unset, 2,000 input data nothing reads once for every case
  const required = new Set(view.decisions.flatMap((d) => d.requires.inputData));
  const read = new Set(variables.filter((v) => v.usedBy.length > 0 || required.has(v.id)).map((v) => v.name));
  // where a decision and each of its rules stand, by id (the first of an id, as the simulator reports it): a run
  // names an id runId cuts by its place too, as two ids that share their first 200 characters read the same cut
  const decisionAt = new Map<string, number>();
  view.decisions.forEach((d, n) => decisionAt.has(d.id) || decisionAt.set(d.id, n));
  const rulesAt = new Map<string, Map<string, number>>();
  const ruleAt = (decision: string, rule: string): number | undefined => {
    let places = rulesAt.get(decision);
    if (places === undefined) {
      places = new Map();
      view.decisions[decisionAt.get(decision) ?? -1]?.rules.forEach((r, n) => {
        // by the rule's name in a result (ruleKeyOf): one without an id is named by its place
        const key = ruleKeyOf(r, n);
        if (!places!.has(key)) places!.set(key, n);
      });
      rulesAt.set(decision, places);
    }
    return places.get(rule);
  };
  // the case names of each rule, by decision id and then rule id, each list grown in place. A key joined from both
  // ids was a new string for every lookup, which a decision id near 16,384 units made one V8 hashes by its length
  // alone (the gate of 2,000 rules took 6 to 7 seconds), and copying a rule's list for each case that matched it
  // cost the square of those cases (40,000 cases of one rule took 22 to 24 seconds, now 8 to 10)
  const matched: CasesByRule = new Map();
  const decided: CasesByRule = new Map();

  const cases: CaseOutcome[] = suite.cases.map((testCase) => {
    const run = simulate(testCase.given as Record<string, RawValue>);
    const byId = new Map(run.decisions.map((d) => [d.id, d]));
    for (const decision of run.decisions) {
      for (const [into, rules] of [
        [matched, decision.matchedRules],
        [decided, decision.reportedRules],
      ] as const) {
        if (rules.length === 0) continue;
        let byRule = into.get(decision.id);
        if (!byRule) into.set(decision.id, (byRule = new Map()));
        for (const rule of rules) {
          const names = byRule.get(rule);
          if (names) names.push(testCase.name);
          else byRule.set(rule, [testCase.name]);
        }
      }
    }

    const actual = {
      value: byId.get(main)?.value ?? null,
      rules: byId.get(main)?.reportedRules ?? [],
      decisions: Object.fromEntries(run.decisions.map((d) => [d.id, { value: d.value, rules: d.reportedRules }])),
    };

    // the first unknown inputs a line each, the rest counted in one: unknownInputs names them all
    const failures: string[] = [];
    for (const key of run.unknownInputs.slice(0, UNKNOWN_LINES)) {
      failures.push(`'${key}' is not an input of this decision (check the spelling and the case)`);
    }
    if (run.unknownInputs.length > UNKNOWN_LINES) {
      const more = run.unknownInputs.length - UNKNOWN_LINES;
      failures.push(
        `${more.toLocaleString("en-US")} more ${more === 1 ? "key is not an input" : "keys are not inputs"} of this ` +
          "decision (check the spelling and the case)",
      );
    }
    const expectation = testCase.expect;
    if (expectation) {
      const check = (id: string, want: { value?: unknown; rules?: string[] }, label: string): void => {
        const got = byId.get(id);
        if (!got) {
          // a decision without an id is one of the file: a cycle left it out
          const ask = id === "" && decisionAt.has(id) ? "" : ` (is '${runId(id)}' a decision in this file?)`;
          failures.push(`${label} did not evaluate${ask}`);
          return;
        }
        // both sides as plain data: an expectation is YAML (a date is its
        // text there), the result is a FEEL value
        if ("value" in want && !sameValue(plainValue(want.value), plainValue(got.value))) {
          failures.push(`${label}: expected ${show(want.value)}, got ${show(got.value)}`);
        }
        if (want.rules) {
          const expected = [...want.rules].sort();
          const fired = [...got.reportedRules].sort();
          if (expected.length !== fired.length || expected.some((r, i) => r !== fired[i])) {
            const placeOf = (rule: string): number | undefined => ruleAt(id, rule);
            failures.push(`${label}: expected rule(s) ${ruleList(expected, placeOf)}, got ${ruleList(fired, placeOf)}`);
          }
        }
      };
      // a decision by its id as a run writes it (runId, its place after a cut id, and one without an id by its place
      // alone): whole, a decision id of any length was written in each line of each case
      const label = (id: string): string => {
        const shown = runId(id);
        const at = decisionAt.get(id);
        if (id === "" && at !== undefined) return `decision (decision ${at + 1})`;
        return `decision '${shown}'${shown === id || at === undefined ? "" : ` (decision ${at + 1})`}`;
      };
      if ("value" in expectation || expectation.rules) {
        check(main, expectation, label(main));
      }
      for (const [id, want] of Object.entries(expectation.decisions ?? {})) {
        check(id, want, label(id));
      }
    }

    let unread = 0;
    const missingInputs = run.missingInputs.filter((name) => read.has(name) || ++unread <= UNREAD_MISSING);
    return {
      name: testCase.name,
      status: failures.length > 0 ? "fail" : expectation ? "pass" : "pending",
      given: testCase.given,
      actual,
      failures,
      unknownInputs: run.unknownInputs,
      missingInputs,
      ...(unread > UNREAD_MISSING ? { missingInputsOmitted: unread - UNREAD_MISSING } : {}),
    };
  });

  return casesRun(view, main, cases, matched, decided);
}

/** the case names of each rule, by decision id and then rule id */
type CasesByRule = Map<string, Map<string, string[]>>;

/** the outcome of a suite whose cases ran: `cases`, and the coverage of the names `matched` and `decided` hold */
function casesRun(
  view: DerivedDecision,
  main: string,
  cases: CaseOutcome[],
  matched: CasesByRule = new Map(),
  decided: CasesByRule = new Map(),
): SuiteOutcome {
  const casesOf = (of: CasesByRule, decision: string, rule: string): string[] => of.get(decision)?.get(rule) ?? [];
  const coverage = view.decisions.flatMap((decision, n) => {
    const shown = placed(decision.id, "decision", n);
    return decision.rules.map((rule, r) => {
      // as the simulation names the rule: one without an id by its place
      const key = ruleKeyOf(rule, r);
      return {
        decision: shown,
        rule: key,
        matchedBy: casesOf(matched, decision.id, key),
        decidedBy: casesOf(decided, decision.id, key),
      };
    });
  });

  return {
    decision: main,
    cases,
    passed: cases.filter((c) => c.status === "pass").length,
    failed: cases.filter((c) => c.status === "fail").length,
    pending: cases.filter((c) => c.status === "pending").length,
    coverage,
    uncoveredRules: coverage.filter((c) => c.decidedBy.length === 0).map((c) => `${c.decision}/${c.rule}`),
    ok: cases.every((c) => c.status !== "fail"),
  };
}

/**
 * Fill every `pending` case with the value it actually produced — the
 * golden-master step. Returns a NEW suite; the caller decides whether to save
 * it (and a human still reviews the diff).
 *
 * Matched BY POSITION, never by name: `outcome.cases` is a straight map over
 * `suite.cases`, while names are free text (the widget's capture form asks the
 * user for one) — two cases called the same would otherwise both be frozen to
 * the last one's result.
 */
export function recordExpectations(suite: TestSuite, outcome: SuiteOutcome): TestSuite {
  return {
    ...suite,
    cases: suite.cases.map((testCase, n) => {
      if (testCase.expect) return testCase;
      const result = outcome.cases[n];
      if (!result) return testCase;
      return {
        ...testCase,
        expect: { value: result.actual.value, rules: [...result.actual.rules] },
      };
    }),
  };
}
