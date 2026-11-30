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
  isMap,
  isScalar,
  isSeq,
  type Node,
  parse as parseYaml,
  parseDocument,
  stringify as stringifyYaml,
  type YAMLMap,
} from "yaml";

import { plainValue, type RawValue } from "./engine.ts";
import { type Scenario, simulateDecision } from "./simulate.ts";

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
  /** variables the case left unset */
  missingInputs: string[];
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
  /** rules whose result no case ever observed — "<decision>/<rule>" */
  uncoveredRules: string[];
  /** true when nothing failed (pending cases do not fail a suite) */
  ok: boolean;
}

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
 * first case; a case no longer in the suite goes, with the comment lines above it.
 * A text that does not parse as a suite is written anew (serializeTestSuite); one
 * whose `decision` changes, or whose cases are no block list, is written again from
 * its parsed document, which keeps the comments but not every spacing.
 */
export function updateTestSuiteText(raw: string, suite: TestSuite): string {
  let storedCases: TestCase[];
  let storedDecision: string | undefined;
  try {
    ({ cases: storedCases, decision: storedDecision } = parseTestSuite(raw));
  } catch {
    return serializeTestSuite(suite);
  }
  const parsed = parseDocument(raw);
  if (parsed.errors.length > 0 || !isMap(parsed.contents)) return serializeTestSuite(suite);
  const doc = parsed as unknown as Document;
  const root = parsed.contents as unknown as YAMLMap<unknown, unknown>;
  const list = root.get("cases", true);
  const items = isSeq(list) ? (list.items as Node[]) : [];

  // each case of the suite: the stored node it continues (changed or not), or a new one
  const plain = suite.cases.map(plainCase);
  const used = new Set<number>();
  const plan = plain.map((value, n) => {
    const at = n < items.length && !used.has(n) && storedCases[n]?.name === value.name ? n : undefined;
    const stored = at ?? storedCases.findIndex((c, i) => !used.has(i) && c.name === value.name && isMap(items[i]));
    if (stored < 0 || !isMap(items[stored])) return { value, stored: undefined, same: false };
    used.add(stored);
    return { value, stored, same: sameValue(plainCase(storedCases[stored]!), value) };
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
    if (!step.same) writeCase(doc, node, step.value, storedCases[step.stored]!.name, template);
    return node;
  };

  const spliceable =
    (suite.decision ?? undefined) === storedDecision &&
    isSeq(list) &&
    !list.flow &&
    items.length > 0 &&
    items.every((node) => node.range && raw.slice(lineStart(raw, node.range[0]), node.range[0]).trim() === "-");
  if (!spliceable) {
    if (suite.decision) root.set("decision", suite.decision);
    else root.delete("decision");
    if (isSeq(list)) list.items = plan.map(nodeOf);
    else root.set("cases", doc.createNode(plain, { aliasDuplicateObjects: false }));
    return doc.toString({ lineWidth: 0 });
  }

  // the stored text around and between the cases, each case's own span after the
  // comment lines above it (`gap`)
  const span = (i: number): { gapFrom: number; from: number; to: number } => {
    const range = items[i]!.range!;
    return {
      gapFrom: i === 0 ? lineStart(raw, range[0]) : items[i - 1]!.range![2],
      from: lineStart(raw, range[0]),
      to: range[2],
    };
  };
  const first = span(0);
  const column = first.from === items[0]!.range![0] ? 0 : raw.slice(first.from, items[0]!.range![0]).indexOf("-");
  const out: string[] = [raw.slice(0, first.from)];
  // a file that ends without a newline after its last case: the next one starts a line
  const newline = (): void => {
    if (!(out.at(-1) ?? "\n").endsWith("\n")) out.push("\n");
  };
  plan.forEach((step, n) => {
    if (n > 0) newline();
    if (step.stored !== undefined) {
      const { gapFrom, from, to } = span(step.stored);
      // the comment lines above a case stay with it; the first case's are the file's head.
      // A case that moves first leaves its blank line behind, the former first takes one
      const gap = step.stored > 0 ? raw.slice(gapFrom, from) : spaced ? "\n" : "";
      out.push(n === 0 ? gap.replace(/^\n+/, "") : gap);
      out.push(step.same ? raw.slice(from, to) : renderItem(nodeOf(step, n), column));
      return;
    }
    const node = nodeOf(step, n);
    out.push(`${node.spaceBefore ? "\n" : ""}${renderItem(node, column)}`);
  });
  out.push(raw.slice(items[items.length - 1]!.range![2]));
  return out.join("");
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

/** a stored case node takes the new values: its name only when it reads otherwise */
function writeCase(
  doc: Document,
  node: Node,
  value: Record<string, unknown>,
  storedName: string,
  like: Node | undefined,
): void {
  if (!isMap(node)) return;
  for (const [key, next] of Object.entries(value)) {
    // a name the file spells otherwise (padded, or left out: `case 3`) stays as written
    if (key === "name" && storedName === next) continue;
    setKey(doc, node, key, next, like);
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

const show = (value: unknown): string => (typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? "null"));

/** Run a suite against a decision view. Pure: no filesystem, no engine state. */
export function runDecisionTests(view: DerivedDecision, suite: TestSuite): SuiteOutcome {
  const main = suite.decision ?? mainDecisionOf(view) ?? "";
  const matched = new Map<string, string[]>(); // "<decision>/<rule>" → case names
  const decided = new Map<string, string[]>();

  const cases: CaseOutcome[] = suite.cases.map((testCase) => {
    const run = simulateDecision(view, testCase.given as Record<string, RawValue>);
    const byId = new Map(run.decisions.map((d) => [d.id, d]));
    for (const decision of run.decisions) {
      for (const [into, rules] of [
        [matched, decision.matchedRules],
        [decided, decision.reportedRules],
      ] as const) {
        for (const rule of rules) {
          const key = `${decision.id}/${rule}`;
          into.set(key, [...(into.get(key) ?? []), testCase.name]);
        }
      }
    }

    const actual = {
      value: byId.get(main)?.value ?? null,
      rules: byId.get(main)?.reportedRules ?? [],
      decisions: Object.fromEntries(run.decisions.map((d) => [d.id, { value: d.value, rules: d.reportedRules }])),
    };

    const failures: string[] = [];
    for (const key of run.unknownInputs) {
      failures.push(`'${key}' is not an input of this decision (check the spelling and the case)`);
    }
    const expectation = testCase.expect;
    if (expectation) {
      const check = (id: string, want: { value?: unknown; rules?: string[] }, label: string): void => {
        const got = byId.get(id);
        if (!got) {
          failures.push(`${label} did not evaluate (is '${id}' a decision in this file?)`);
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
            failures.push(
              `${label}: expected rule(s) ${expected.join(", ") || "(none)"}, got ${fired.join(", ") || "(none)"}`,
            );
          }
        }
      };
      if ("value" in expectation || expectation.rules) {
        check(main, expectation, `decision '${main}'`);
      }
      for (const [id, want] of Object.entries(expectation.decisions ?? {})) {
        check(id, want, `decision '${id}'`);
      }
    }

    return {
      name: testCase.name,
      status: failures.length > 0 ? "fail" : expectation ? "pass" : "pending",
      given: testCase.given,
      actual,
      failures,
      unknownInputs: run.unknownInputs,
      missingInputs: run.missingInputs,
    };
  });

  const coverage = view.decisions.flatMap((decision) =>
    decision.rules.map((rule) => ({
      decision: decision.id,
      rule: rule.id,
      matchedBy: matched.get(`${decision.id}/${rule.id}`) ?? [],
      decidedBy: decided.get(`${decision.id}/${rule.id}`) ?? [],
    })),
  );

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
