/**
 * The Checks card's vocabulary (spec §6.4, §7.2) — what the decision widget's
 * three sections and its toggle SAY, derived from the server's answers
 * (analyze_decision, run_decision_tests) and the simulation store:
 *
 *   Findings        the summary chip ("Sound" / "2 warnings" / "1 error") and one row per finding
 *   Try a scenario  the outcome line ("Rule 3 → "approve"") and the form's controls
 *   Test cases      failing first, the expanded row's lines, the coverage line, the verdicts
 *
 * Rule NUMBERS, never ids: a table shows "3", the suite reports
 * `Rule_key_account` — the coverage list (and the analysis) carry every rule
 * of the model in table order, which is the mapping. The SPA-shared phrases
 * (case status names, the golden-master hint) stay in lib/decision-view.
 * Pure: dmn-checks.ts draws, node --test drives this.
 */
import {
  type DecisionAnalysis,
  type DecisionFinding,
  isUntyped,
  runId,
  type Scenario,
  valueOfText,
} from "@designiq/decisions";
import type { CaseOutcome, SuiteOutcome, TestCase } from "@designiq/decisions/tests";

import {
  type CaseStatus,
  findingColumn,
  findingDecision,
  findingsTally,
  pendingActualLine,
} from "../../lib/decision-view.ts";
import type { IconName } from "../icons.ts";
import type { ScenarioInput, ScenarioOutcome, ScenarioValue } from "./engine.ts";
import type { PanelBadge } from "./feedback.ts";
import { quotablePath } from "./local.ts";

/** a chip's look: chrome.css `.verdict.<tone>` (warn: dmn-styles.css) — icon + words, never colour alone */
export type ChipTone = "ok" | "bad" | "warn" | "muted";
export interface Chip {
  text: string;
  tone: ChipTone;
  icon?: IconName;
  spinner?: boolean;
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** a value as the table writes it: strings quoted, the rest as JSON */
export const show = (value: unknown): string =>
  typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? "null");

/** the last path segment — "credit-limit-check.tests.yaml" */
export const fileName = (path: string): string => path.split("/").pop() ?? path;

// ── rule numbers ────────────────────────────────────────────────────────────

/** every rule of the model in table order, per decision */
export type RuleLists = Array<{ decision: string; ruleIds: string[] }>;
/** 1-based table position of a rule — undefined when the model has no such rule */
export type RuleNumbers = (decision: string, rule: string) => number | undefined;

/** the coverage list IS the rule order (runDecisionTests maps view.decisions → rules);
 *  grouped by a map of the decisions, not a search of the groups for each rule */
export function coverageRules(coverage: SuiteOutcome["coverage"]): RuleLists {
  const lists = new Map<string, string[]>();
  for (const { decision, rule } of coverage) {
    const ruleIds = lists.get(decision);
    if (ruleIds) ruleIds.push(rule);
    else lists.set(decision, [rule]);
  }
  return [...lists].map(([decision, ruleIds]) => ({ decision, ruleIds }));
}

/**
 * The keys a run names a decision by where it cuts its id (runId: an id over 200 characters,
 * `<first 200>... (decision 2)`), by that cut: the one key of each cut, undefined where two
 * decisions share it.
 */
function cutKeys(keys: Iterable<string>): Map<string, string | undefined> {
  const byCut = new Map<string, string | undefined>();
  for (const key of keys) {
    const at = key.lastIndexOf(" (decision ");
    if (at < 0 || !key.endsWith(")") || !key.endsWith("...", at)) continue;
    const cut = key.slice(0, at);
    byCut.set(cut, byCut.has(cut) ? undefined : key);
  }
  return byCut;
}

/** the key of `byCut` (cutKeys) a decision's whole id has where a run cuts it */
const cutKeyOf = (decision: string, byCut: Map<string, string | undefined>): string | undefined => {
  const cut = runId(decision);
  return cut === decision ? undefined : byCut.get(cut);
};

/** first list wins per decision — pass the freshest source first. Kept by decision, then
 *  rule: a key joined from both was one V8 hashes by its length alone where the decision's
 *  id is near 16,384 units. A decision the suite names cut (runId, with its place) is found
 *  by its whole id too, where one decision of the lists has that cut */
export function ruleNumbering(...sources: Array<RuleLists | undefined>): RuleNumbers {
  const index = new Map<string, { numbers: Map<string, number>; source: number }>();
  sources.forEach((lists, source) => {
    for (const { decision, ruleIds } of lists ?? []) {
      if (index.has(decision)) continue;
      const numbers = new Map<string, number>();
      ruleIds.forEach((rule, i) => numbers.set(rule, i + 1));
      index.set(decision, { numbers, source });
    }
  });
  let byCut: Map<string, string | undefined> | undefined;
  return (decision, rule) => {
    const whole = index.get(decision);
    byCut ??= cutKeys(index.keys());
    const key = cutKeyOf(decision, byCut);
    const cut = key === undefined ? undefined : index.get(key);
    // of the two, the list of the fresher source
    return (cut && (!whole || cut.source < whole.source) ? cut : whole)?.numbers.get(rule);
  };
}

/** rule id → its 1-based position, across the model's decisions (XML ids
 *  are unique per document) — for annotating the server's failure lines */
export function ruleIdNumbers(...sources: Array<RuleLists | undefined>): Map<string, number> {
  const ids = new Map<string, number>();
  for (const lists of sources) {
    for (const { ruleIds } of lists ?? []) ruleIds.forEach((rule, i) => ids.has(rule) || ids.set(rule, i + 1));
  }
  return ids;
}

/** "expected rule(s) Rule_small_order, got Rule_review" → "… Rule_small_order
 *  (rule 4), got Rule_review (rule 5)" — the table shows numbers, the server ids */
export function annotateRuleIds(line: string, ids: Map<string, number>): string {
  if (ids.size === 0) return line;
  return line.replace(/[A-Za-z_][\w.-]*/g, (token) => {
    const n = ids.get(token);
    return n === undefined ? token : `${token} (rule ${n})`;
  });
}

/** "Rule 3" / "Rules 1, 3" / "No rule" */
export function rulesLabel(numbers: number[]): string {
  if (numbers.length === 0) return "No rule";
  return `${numbers.length === 1 ? "Rule" : "Rules"} ${numbers.join(", ")}`;
}

/** "No case decides rule 4." / "… rules 2 and 4." — a rule of another
 *  decision of the DRD names its decision; one the numbering misses keeps its id. The
 *  suite names a decision longer than 200 characters cut and by its place (runId), its own
 *  included, which is found by its cut where no other decision shares it */
export function coverageLine(uncovered: string[], numbers: RuleNumbers, mainDecision?: string): string | undefined {
  if (uncovered.length === 0) return undefined;
  const parts = uncovered.map((key) => {
    const cut = key.lastIndexOf("/");
    const decision = cut < 0 ? "" : key.slice(0, cut);
    const rule = key.slice(cut + 1);
    const n = numbers(decision, rule);
    return { decision, label: n === undefined ? rule : String(n) };
  });
  const byDecision = new Map<string, string[]>();
  for (const p of parts) {
    const labels = byDecision.get(p.decision);
    if (labels) labels.push(p.label);
    else byDecision.set(p.decision, [p.label]);
  }
  const groups = [...byDecision].map(([decision, labels]) => ({ decision, labels }));
  const main = mainDecision === undefined ? undefined : cutKeyOf(mainDecision, cutKeys(byDecision.keys()));
  const list = (labels: string[]): string =>
    labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  const phrase = groups
    .map(
      (g) =>
        `${g.labels.length === 1 ? "rule" : "rules"} ${list(g.labels)}` +
        (mainDecision !== undefined && g.decision !== mainDecision && g.decision !== main && g.decision
          ? ` of ${g.decision}`
          : ""),
    )
    .join("; ");
  return `No case decides ${phrase}.`;
}

// ── Findings (analyze_decision) ─────────────────────────────────────────────

const SEVERITY_ORDER: Record<DecisionFinding["severity"], number> = { ERROR: 0, WARN: 1, INFO: 2 };
const SEVERITY_ICON: Record<DecisionFinding["severity"], IconName> = {
  ERROR: "circle-x",
  WARN: "triangle-exclamation-point",
  INFO: "info",
};

/** the SPA's badge (findingsTally): the errors, else the warnings, else the notes */
export function findingsChip(analysis: Pick<DecisionAnalysis, "findings">): Chip {
  const tally = findingsTally(analysis.findings);
  if (tally === undefined) return { text: "Sound", tone: "ok", icon: "check" };
  const { level, count } = tally;
  if (level === "error") return { text: plural(count, "error"), tone: "bad", icon: "circle-x" };
  if (level === "warning") return { text: plural(count, "warning"), tone: "warn", icon: "triangle-exclamation-point" };
  return { text: plural(count, "note"), tone: "muted", icon: "info" };
}

/** the SPA's empty line, word for word */
export const NO_FINDINGS = "No findings: the FEEL parses, no rule is dead, every requirement is read.";

export interface FindingRow {
  severity: DecisionFinding["severity"];
  icon: IconName;
  message: string;
  /** "credit-limit-check · rule 3 · Customer segment" (SPA Finding) — empty when unanchored */
  where: string;
}

export function findingRows(analysis: Pick<DecisionAnalysis, "findings" | "rules">): FindingRow[] {
  const numbers = ruleNumbering(analysis.rules);
  return analysis.findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] || a.i - b.i)
    .map(({ f }) => {
      // by its place, which every finding of the analysis has: it leaves an id longer than 40 characters out
      const n = f.ruleAt !== undefined ? f.ruleAt + 1 : f.decision && f.rule ? numbers(f.decision, f.rule) : undefined;
      const rule = n !== undefined ? `rule ${n}` : f.rule;
      return {
        severity: f.severity,
        icon: SEVERITY_ICON[f.severity],
        message: f.message,
        where: [findingDecision(f, analysis.rules), rule, findingColumn(f)].filter(Boolean).join(" · "),
      };
    });
}

// ── Try a scenario (the add-on's store) ─────────────────────────────────────

/** the decision's answer: one output → its value; several columns → `name: value`;
 *  COLLECT with an aggregator → `SUM(score) = 12`; undefined = nothing reported */
export function outputText(outcome: Pick<ScenarioOutcome, "outputs" | "aggregation">): string | undefined {
  if (outcome.aggregation) {
    const { fn, output, value } = outcome.aggregation;
    return `${fn}(${output}) = ${show(value)}`;
  }
  if (outcome.outputs.length === 0) return undefined;
  return outcome.outputs
    .map((o) => {
      const entries = Object.entries(o);
      return entries.length === 1 ? show(entries[0]![1]) : entries.map(([k, v]) => `${k}: ${show(v)}`).join(", ");
    })
    .join(", ");
}

export interface ScenarioSummary {
  /** "Rule 3" / "Rules 1, 2" — empty when nothing matched */
  rules: string;
  /** the answer, formatted (`"approve"`) */
  value?: string;
  /** the collapsed section's summary: `Rule 3 → "approve"` / "No rule matches" */
  line: string;
  /** no rule matched — the strip reads as a miss, not a result */
  miss: boolean;
  /** the hit policy broke (UNIQUE matched twice) */
  violation?: string;
}

export function scenarioSummary(outcome: ScenarioOutcome): ScenarioSummary {
  const value = outputText(outcome);
  const reported = outcome.reported.map((i) => i + 1);
  const miss = outcome.matched.length === 0;
  const rules = reported.length > 0 ? rulesLabel(reported) : "";
  const line = miss ? "No rule matches" : rules ? `${rules} → ${value ?? "null"}` : (value ?? "No rule reported");
  return {
    rules,
    ...(value !== undefined ? { value } : {}),
    line,
    miss,
    ...(outcome.violation ? { violation: outcome.violation } : {}),
  };
}

/** the native control a column gets — the add-on's own mapping (htmlInputType):
 *  rule literals → a select, numbers → number, temporals → their picker */
export type FieldKind = "select" | "number" | "date" | "datetime-local" | "time" | "text";
const NUMERIC = new Set(["integer", "long", "int", "number", "double", "decimal", "float"]);
const TEMPORAL: Record<string, FieldKind> = {
  date: "date",
  datetime: "datetime-local",
  "date and time": "datetime-local",
  time: "time",
};

export function fieldKind(input: Pick<ScenarioInput, "typeRef" | "options">): FieldKind {
  if (input.options.length > 0) return "select";
  const type = (input.typeRef || "").toLowerCase();
  if (NUMERIC.has(type)) return "number";
  return TEMPORAL[type] ?? "text";
}

/** the select's options: the rule literals, plus a value that is not among
 *  them (a replayed case's "standard" when no rule names it) — never dropped */
export function selectOptions(options: string[], value: ScenarioValue): string[] {
  const v = value === null || value === undefined ? "" : String(value);
  return v !== "" && !options.includes(v) ? [v, ...options] : options;
}

/** a form value as a test case states it — the column's type, like the
 *  SPA's scenarioValue: the store holds what the inputs emit ("50000"), the
 *  YAML should read 50000. Anything that does not parse stays as typed. A
 *  column the model does not type reads it as valueOfText does (`100` a
 *  number, `01067` a string): the server reads a string as a string. */
export function typedValue(value: ScenarioValue, typeRef: string): ScenarioValue {
  if (typeof value !== "string") return value;
  if (isUntyped(typeRef || "")) return valueOfText(value);
  const type = (typeRef || "").toLowerCase();
  if (NUMERIC.has(type)) {
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? n : value;
  }
  if (type === "boolean" && (value === "true" || value === "false")) return value === "true";
  return value;
}

/** a captured scenario, typed per column (computed columns are not in it) */
export function typedScenario(inputs: ScenarioInput[], scenario: Scenario): Scenario {
  const types = new Map(inputs.flatMap((i) => (i.variable ? [[i.variable, i.typeRef] as const] : [])));
  return Object.fromEntries(
    Object.entries(scenario).map(([k, v]) => {
      const type = types.get(k);
      return [k, type === undefined ? v : typedValue(v, type)];
    }),
  );
}

const blank = (v: unknown): boolean => v === undefined || v === null || v === "";

/** does the store hold exactly this case's values? (the selected row stays
 *  selected until someone edits the scenario). Only the columns a case can
 *  state (plain variable reads) are compared; a computed one is ignored. */
export function matchesCase(inputs: ScenarioInput[], values: ScenarioValue[], given: Scenario): boolean {
  let compared = 0;
  for (const [i, input] of inputs.entries()) {
    if (!input.variable) continue;
    compared++;
    const want = given[input.variable];
    const have = values[i];
    if (blank(want) && blank(have)) continue;
    if (blank(want) || blank(have) || String(want) !== String(have)) return false;
  }
  return compared > 0;
}

// ── Test cases (run_decision_tests) ─────────────────────────────────────────

export interface CaseRow {
  /** position in the stored suite — the key (names are free text and may repeat) */
  index: number;
  testCase: TestCase;
  result?: CaseOutcome;
  status: CaseStatus;
}

const STATUS_ORDER: Record<CaseStatus, number> = { fail: 0, pending: 1, pass: 2, unrun: 3 };

/** failing first, then the cases without an expectation, then the rest — in
 *  file order inside each group, so a click never makes the list jump.
 *  Results pair up BY POSITION (outcome.cases maps suite.cases), by name only
 *  when the counts disagree (a run of an older suite). */
export function caseRows(cases: TestCase[], outcome?: Pick<SuiteOutcome, "cases">): CaseRow[] {
  const byPosition = outcome && outcome.cases.length === cases.length;
  const byName = new Map((outcome?.cases ?? []).map((c) => [c.name, c]));
  return cases
    .map((testCase, index): CaseRow => {
      const result = outcome ? (byPosition ? outcome.cases[index] : byName.get(testCase.name)) : undefined;
      return { index, testCase, ...(result ? { result } : {}), status: result?.status ?? "unrun" };
    })
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.index - b.index);
}

/** `customerSegment: "key-account" · orderValue: 50000` */
export const givenLine = (given: Scenario): string =>
  Object.entries(given)
    .map(([k, v]) => `${k}: ${show(v ?? null)}`)
    .join(" · ");

/** the expanded row's verdict line(s): a pass names rule and value, a failure
 *  its expected/actual lines (the server's own words), a pending case what it
 *  produces today (the SPA-shared golden-master hint) */
export function caseLines(
  result: CaseOutcome,
  numbers: RuleNumbers,
  decision: string,
  ids: Map<string, number> = new Map(),
): string[] {
  if (result.status === "fail") return result.failures.map((line) => annotateRuleIds(line, ids));
  if (result.status === "pending") return [pendingActualLine(result.actual.value)];
  const rules = result.actual.rules.map((r) => numbers(decision, r)).filter((n): n is number => n !== undefined);
  const value = show(result.actual.value);
  return [rules.length > 0 ? `${rulesLabel(rules)} → ${value} as expected` : `${value} as expected`];
}

export interface SuiteState {
  /** cases in the stored suite; undefined = not loaded yet */
  cases?: number;
  outcome?: Pick<SuiteOutcome, "passed" | "failed" | "pending" | "cases">;
  running: boolean;
}

/** the Test cases section's chip */
export function suiteChip(s: SuiteState): Chip | undefined {
  if (s.running) return { text: "Running…", tone: "muted", spinner: true };
  if (s.cases === undefined) return undefined;
  if (s.cases === 0) return { text: "No cases yet", tone: "muted" };
  const o = s.outcome;
  if (!o) return { text: plural(s.cases, "case"), tone: "muted" };
  if (o.failed > 0) return { text: `${o.failed} failing`, tone: "bad", icon: "x" };
  if (o.pending > 0) return { text: `${o.passed}/${o.cases.length} pass`, tone: "muted", icon: "circle-question-mark" };
  return { text: `${o.passed}/${o.cases.length} pass`, tone: "ok", icon: "check" };
}

/** the TR toggle's chip and name — the verdict lives HERE, never in the sync
 *  pill (§5.4). While a run is out the last verdict stays, with a spinner, so
 *  the corner does not re-measure twice per run. */
export function toggleBadge(
  s: SuiteState,
  previous?: { text: string; tone: "ok" | "bad" | "muted" },
): PanelBadge | undefined {
  if (s.running) {
    return {
      verdict: { text: previous?.text ?? "", tone: previous?.tone ?? "muted", spinner: true },
      ariaLabel: "Checks, running the test cases",
    };
  }
  if (s.cases === undefined) return undefined;
  if (s.cases === 0) return { ariaLabel: "Checks, no test cases yet" };
  const o = s.outcome;
  if (!o) return { ariaLabel: `Checks, ${plural(s.cases, "test case")}` };
  const n = o.cases.length;
  if (o.failed > 0) {
    return {
      verdict: { text: `${o.failed} failing`, tone: "bad", icon: "x" },
      ariaLabel: `Checks, ${o.failed} of ${n} failing`,
    };
  }
  if (o.pending > 0) {
    return {
      verdict: { text: `${o.passed}/${n}`, tone: "muted", icon: "circle-question-mark" },
      ariaLabel: `Checks, ${o.passed} of ${n} pass, ${o.pending} without expectation`,
    };
  }
  return {
    verdict: { text: `${o.passed}/${n}`, tone: "ok", icon: "check" },
    ariaLabel: `Checks, ${o.passed} of ${n} pass`,
  };
}

/** the toast after an explicit Run whose card is closed by the time it answers */
export function runToast(o: Pick<SuiteOutcome, "passed" | "failed" | "pending" | "cases">): {
  tone: "success" | "info" | "danger";
  title: string;
  detail?: string;
} {
  const n = o.cases.length;
  if (n === 0) return { tone: "info", title: "No test cases yet" };
  if (o.failed > 0) {
    const first = o.cases.find((c) => c.status === "fail");
    return {
      tone: "danger",
      title: `${plural(o.failed, "test case")} failing`,
      ...(first ? { detail: first.name } : {}),
    };
  }
  if (o.pending > 0) {
    return { tone: "info", title: `${o.passed} of ${n} pass — ${o.pending} without expectation` };
  }
  return { tone: "success", title: n === 1 ? "The test case passes" : `All ${n} test cases pass` };
}

/** the success toast after Save as test case */
export const capturedTitle = (name: string, path: string): string => `Saved “${name}” to ${fileName(path)}`;

/** the tests file as a context line names it: its path between backticks by the one rule of a quoted path
 *  (quotablePath in core/local.ts, which refuses the backtick, so nothing in it ends the quote), else no path, since
 *  a cleaned one would name another file */
const testsFile = (path: string): string => (quotablePath(path) ? `\`${path}\`` : "the decision's tests file");

/** what the model hears after Save as test case (ui/update-model-context): the file and the case's name as
 *  quotedItem quotes it, or the file alone */
export function capturedContext(name: string, path: string): string {
  const quoted = quotedItem(name);
  return `User saved a test case in ${testsFile(path)}${quoted ? `: ${quoted}` : ""}.`;
}

// ── Update to today's result (a failing case, a person's two clicks) ────────

/** the offer under a failing case: its expectation becomes what the saved decision produces now */
export const UPDATE_TO_TODAY = "Update to today's result";

/**
 * A failing case whose expectation is unmet: what the save records for it
 * (recordExpectations, the suite's decision's value and rules) is its result
 * today. A case without an expectation fails nothing, and every save records
 * it anyway (`record: true`). A case that names an input the decision does
 * not read would fail again, whatever its expectation (runDecisionTests
 * writes one failure per unknown input): its own red line asks to fix the
 * input, so it is not offered.
 */
export function canUpdateToToday(row: Pick<CaseRow, "testCase" | "result" | "status">): boolean {
  const r = row.result;
  return (
    row.status === "fail" &&
    row.testCase.expect !== undefined &&
    !!r &&
    r.unknownInputs.length === 0 &&
    r.failures.length > 0
  );
}

/** "from Rule_key_account (rule 3)": the server's ids with the number the table shows */
const fromRules = (rules: string[], ids: Map<string, number>): string =>
  rules.length === 0 ? "from no rule" : `from ${rules.map((r) => annotateRuleIds(r, ids)).join(", ")}`;

/**
 * What the update changes, in words, before anything is written: the
 * expectation that goes and the result the save records in its place, the
 * suite's decision's value and rules (recordExpectations). Expectations of
 * other decisions are not recorded, and a save with `record: true` also
 * records every other case without an expectation (`alsoRecorded`): both are
 * said.
 */
export function todayLines(
  testCase: Pick<TestCase, "expect">,
  result: Pick<CaseOutcome, "actual">,
  ids: Map<string, number>,
  alsoRecorded: number,
): string[] {
  const expect = testCase.expect ?? {};
  const lines: string[] = [];
  const value = "value" in expect ? show(expect.value ?? null) : undefined;
  if (value !== undefined && expect.rules) lines.push(`Expected ${value} ${fromRules(expect.rules, ids)}.`);
  else if (value !== undefined) lines.push(`Expected ${value}.`);
  else if (expect.rules) lines.push(`Expected a result ${fromRules(expect.rules, ids)}.`);
  const { actual } = result;
  lines.push(
    actual.rules.length > 0
      ? `Today: ${show(actual.value)} ${fromRules(actual.rules, ids)}.`
      : `Today: ${show(actual.value)}.`,
  );
  const others = Object.keys(expect.decisions ?? {});
  if (others.length > 0) {
    lines.push(
      `The expectations for ${others.length === 1 ? "decision" : "decisions"} ${others.join(", ")} are removed.`,
    );
  }
  if (alsoRecorded > 0) {
    lines.push(`The save also records today's result for ${plural(alsoRecorded, "case")} without an expectation.`);
  }
  return lines;
}

/** the success toast after the update */
export const updatedTitle = (name: string, path: string): string => `Updated “${name}” in ${fileName(path)}`;

/** the most of a case name or a value the model's line repeats, in characters (the outline's item slot) */
const CONTEXT_ITEM_CAP = 120;

/** one line, cut at CONTEXT_ITEM_CAP with an ellipsis */
function item(text: string): string {
  const flat = [...text.replace(/[\p{Cc}\u2028\u2029]/gu, " ")];
  return flat.length <= CONTEXT_ITEM_CAP ? flat.join("") : `${flat.slice(0, CONTEXT_ITEM_CAP - 1).join("")}…`;
}

/**
 * A case's name, or a value as show() writes it, as a context line quotes
 * it: between backticks, cut by item, when the one rule of a quoted path
 * (quotablePath) holds for the text and for its cut, else undefined and the
 * line leaves it out. The name comes from the tests file or the name field,
 * the value from the decision in the model file; between double quotes or
 * bare either could close a quote and name another tests file.
 */
function quotedItem(text: string): string | undefined {
  if (!quotablePath(text)) return undefined;
  const cut = item(text);
  return quotablePath(cut) ? `\`${cut}\`` : undefined;
}

/**
 * What the model hears after the update (ui/update-model-context): one short
 * line with the case's name (else "a test case") and its new value (else
 * none), each as quotedItem quotes it, and the tests file as testsFile names
 * it, never the file's YAML. run_decision_tests shows the model both anyway.
 */
export function updatedContext(name: string, path: string, value: unknown): string {
  const quoted = quotedItem(name);
  const which = quoted ? `the test case ${quoted}` : "a test case";
  const today = quotedItem(show(value ?? null));
  return `User set ${which} in ${testsFile(path)} to today's result${today ? `: ${today}` : ""}.`;
}

/**
 * Why designIQ local's Open…, New decision… and Back wait for the Checks card: a
 * test case it holds and has not saved (its name field is open), or one whose
 * save is out. The switch would drop it with the decision it belongs to.
 */
export function caseDraftReason(o: { naming: boolean; saving: boolean }): string | undefined {
  if (o.saving) return "Your test case is still being saved, so this decision stays open. Try again in a moment.";
  if (o.naming) {
    return "Your test case in Checks is not saved yet, so this decision stays open. Save it there with Save test case, or cancel it.";
  }
  return undefined;
}
