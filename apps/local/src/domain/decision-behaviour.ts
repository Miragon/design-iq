/**
 * The words of a DMN change's behaviour diff (docs/local-designiq-phase-2.md, 3.3
 * step 3, 4.5 and PR 10): what a change does to the decision's stored test cases,
 * from the runs of every case on the decision before and after it
 * (application/decisions.ts runs them). The lines are what the change loop's
 * behaviour step shows: in an edit's `tests`, and in the refusal of a change that
 * turns a case red the batch does not accept (`dmn-edit/tests-would-fail`).
 *
 * A case is named by its number (1 for the test file's first) and its name, cut as
 * the outline cuts a name; a failure as @designiq/decisions words it (run_decision_tests
 * shows the same lines), cut at the outline's item slot; a variable cut at a
 * word's length. Never the test file's YAML: a file that does not read is one
 * fixed line.
 *
 * Pure: no I/O.
 */
import { feelPlan, planRefusal } from "@designiq/decisions/feel-size";
import type { DecisionView, DerivedDecision } from "@designiq/notations/derive";

import { SERVER_TITLE } from "./names.ts";
import { cut as cutItem } from "./outline/budget.ts";
import { ITEM_TEXT_CAP } from "./outline/types.ts";

/** the longest case name a line carries, as the outline cuts a name */
const NAME_CAP = ITEM_TEXT_CAP;
/** the longest failure a line carries */
const FAILURE_CAP = ITEM_TEXT_CAP;
/** the longest variable name a line carries */
const VARIABLE_CAP = 60;
/** the failures a case's line shows, then how many more */
const FAILURES = 2;
/** the cases a line lists by number, then how many more */
const LISTED = 10;
/**
 * the cases that turn red, and those that turn green, a line each; then one line counts the rest, naming no
 * tool: before a save (a refusal, a dry run) run_decision_tests runs the decision as stored, where none of it
 * shows, and a refusal names every red case by number itself
 */
const CASE_LINES = 20;

/** what one stored case's run costs besides its FEEL (the DRD's model and evaluator, the comparison), in steps */
const PER_CASE = 1_000;

/**
 * The most one change's behaviour diff runs, in caseWeight's units (FEEL steps): the stored cases times the
 * weight of the decision before the change plus after it (once when the text did not change). The runs happen on
 * the server's thread, so a change over it is refused `tests-too-large` instead, never saved unchecked. On the
 * development VM (12 cores, a load of 1 to 2) 7 cases on a table of 1,762 rules of short cells at the budget ran in
 * 1.7 to 2.0 s, about 2.3 microseconds a step with a case's own share (feelin's cost for each call, which a short
 * cell is charged too little for), and 3 cases on lists of 500 strings, whose steps the parse's square term counts
 * high, in 0.25 to 0.3 s.
 */
export const BEHAVIOUR_BUDGET = 800_000;

/** "800,000" */
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * What one stored case's run on a decision weighs: PER_CASE, plus the FEEL steps of every text the engine may
 * evaluate for it (@designiq/decisions/feel-size feelPlan: literal expressions, input expressions, the rule cells
 * that are no "any", each in the names it is evaluated in, and a step for every 50 characters, so a long string,
 * one token, weighs its length), which grow faster than a text's tokens as feelin's parse does; 0 for a text that
 * does not read as a decision, on which no case runs. A decision the engine does not evaluate at all (planRefusal: a
 * text or a name too long for it, or more steps than one scenario may take) weighs PER_CASE alone: the engine refuses
 * the run before it reads a text (decisionBehaviour says so), so a change that fixes it runs its cases after it. A
 * decision the engine evaluates weighs its steps: where its cases before the change, or after it, weigh more than
 * BEHAVIOUR_BUDGET, the change is refused, so one that leaves the decision as costly, a fix of part of it included,
 * is refused too (#576 review 2)
 */
export function caseWeight(view: DerivedDecision | undefined): number {
  if (view === undefined) return 0;
  const plan = feelPlan(view);
  return planRefusal(plan) === undefined ? PER_CASE + plan.steps : PER_CASE;
}

/** what a host says when the stored cases' runs exceed BEHAVIOUR_BUDGET: `weight` at least */
export const overBudget = (cases: number, weight: number): string =>
  `the ${verb(cases, "stored test case", "stored test cases")}, run on the decision before and after the ` +
  `change, weigh at least ${thousands(weight)}, more than ${SERVER_TITLE} runs for one change ` +
  `(${thousands(BEHAVIOUR_BUDGET)}; a case's run weighs ${thousands(PER_CASE)} and the FEEL it reads, in steps)`;

/**
 * What a host says when the engine does not evaluate the decision after the change (`after`), or neither before
 * nor after it: `why` is the engine's sentence (@designiq/decisions DecisionTooLarge), which names a text by its
 * ids and says how much it holds, never quoting it
 */
export const notRun = (cases: number, when: "after" | "both", why: string): string =>
  `the ${verb(cases, "stored test case", "stored test cases")} do${cases === 1 ? "es" : ""} not run on the ` +
  `decision${when === "after" ? " after the change" : ", before or after the change"}: ${why}`;

/** what a test file that does not read says: its rule and line are validate's to name */
export const UNREADABLE_TESTS =
  "the decision's test file does not read (validate names its line), so no stored case ran";

/** one case's run on one text of the decision */
export interface CaseRun {
  readonly status: "pass" | "fail" | "pending";
  /** @designiq/decisions' lines, one per unmet expectation */
  readonly failures: readonly string[];
  /** the variables the case gives that the decision does not read */
  readonly unknownInputs: readonly string[];
  /** the variables the decision reads that the case leaves unset */
  readonly missingInputs: readonly string[];
  /** what the case gave: the result and the rules, compared, never shown */
  readonly result: string;
}

/** a stored case: its name and the decisions whose value it expects */
export interface StoredCase {
  readonly name: string;
  readonly expects: readonly string[];
}

export interface BehaviourWords {
  readonly cases: readonly StoredCase[];
  readonly before: readonly CaseRun[];
  readonly after: readonly CaseRun[];
  /** each decision's result shape in words (shapeOf), before and after the change */
  readonly shapes: { readonly before: ReadonlyMap<string, string>; readonly after: ReadonlyMap<string, string> };
  /**
   * the variables a decision of the file reads, before and after the change: an input data's that a requirement
   * connects to it, and one its cells read that no input data binds. A case's missingInputs also name an input
   * data nothing connects (the runs bind every variable), which no decision reads.
   */
  readonly reads: { readonly before: ReadonlySet<string>; readonly after: ReadonlySet<string> };
}

/** `text` cut as the outline cuts an item, a control character left after the cut a space (as the engines' lines) */
const cut = (text: string, cap: number): string =>
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  cutItem(text, cap).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

/** "a", "a and b", "a, b and c" */
const joined = (words: readonly string[]): string =>
  words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** `case 5 "name"` */
const caseWords = (cases: readonly StoredCase[], n: number): string =>
  `case ${n} "${cut(cases[n - 1]?.name ?? "", NAME_CAP)}"`;

/** "case 3", "case 1, 2 and 7", the first LISTED and how many more */
function caseNumbers(numbers: readonly number[]): string {
  const shown = numbers.slice(0, LISTED).map(String);
  return numbers.length > LISTED
    ? `case ${shown.join(", ")} and ${numbers.length - LISTED} more`
    : `case ${joined(shown)}`;
}

/** "1 turns", "2 turn" */
const verb = (n: number, singular: string, plural: string): string => `${n} ${n === 1 ? singular : plural}`;

/**
 * A decision's result in words: one value, an object of N outputs, a list of
 * either for a hit policy that collects (COLLECT without an aggregation, RULE
 * ORDER, OUTPUT ORDER). What a stored expected value of it compares against.
 */
export function shapeOf(decision: DecisionView): string {
  const outputs = decision.kind === "decisionTable" ? decision.outputs.length : 1;
  const listed =
    decision.kind === "decisionTable" &&
    ((decision.hitPolicy === "COLLECT" && decision.aggregation === undefined) ||
      decision.hitPolicy === "RULE ORDER" ||
      decision.hitPolicy === "OUTPUT ORDER");
  const one = outputs > 1 ? `an object of ${outputs} outputs` : "one value";
  const many = outputs > 1 ? `objects of ${outputs} outputs` : "values";
  return listed ? `a list of ${many}` : one;
}

/** the variables no run of `before` names and some run of `after` does, each with the cases (1-based) that name it */
function newVariables(
  before: ReadonlyArray<readonly string[]>,
  after: ReadonlyArray<readonly string[]>,
): Map<string, number[]> {
  const known = new Set(before.flat());
  const out = new Map<string, number[]>();
  after.forEach((variables, i) => {
    for (const v of variables) {
      if (known.has(v)) continue;
      out.set(v, [...(out.get(v) ?? []), i + 1]);
    }
  });
  return out;
}

/**
 * The lines, and the cases by number that pass (or wait for an expected value)
 * before the change and fail after it: a summary; what moves the cases (the
 * variables the decision newly reads or no longer reads, the result shapes that
 * move under a stored expected value), first, since a refusal keeps its first
 * lines; a line per case that turns red or green; the cases without an expected
 * value whose result moves.
 */
export function behaviourLines(w: BehaviourWords): { lines: string[]; newlyFailing: number[] } {
  const { cases, before, after } = w;
  const red: number[] = [];
  const green: number[] = [];
  let moved = 0;
  cases.forEach((_c, i) => {
    const a = before[i];
    const b = after[i];
    if (a === undefined || b === undefined) return;
    if (a.status !== "fail" && b.status === "fail") red.push(i + 1);
    else if (a.status === "fail" && b.status !== "fail") green.push(i + 1);
    else if (a.status === "pending" && b.status === "pending" && a.result !== b.result) moved++;
  });

  const verdicts = [
    ...(red.length > 0 ? [verb(red.length, "turns red", "turn red")] : []),
    ...(green.length > 0 ? [verb(green.length, "turns green", "turn green")] : []),
  ];
  const lines = [
    `${verb(cases.length, "stored test case", "stored test cases")}, run on the decision before and after the ` +
      `change: ${verdicts.length > 0 ? verdicts.join(", ") : "every verdict stays"}`,
  ];

  // why cases move, before the cases themselves: a refusal that fits its bytes keeps its first lines; a variable
  // no case gives counts where a decision reads it, so an input data nothing connects yet is no news
  const unsetReads = (runs: readonly CaseRun[], reads: ReadonlySet<string>): string[][] =>
    runs.map((r) => r.missingInputs.filter((v) => reads.has(v)));
  for (const [v, numbers] of newVariables(unsetReads(before, w.reads.before), unsetReads(after, w.reads.after))) {
    const name = cut(v, VARIABLE_CAP);
    lines.push(
      numbers.length === cases.length
        ? `no stored case gives ${name}, which the decision reads after the change`
        : `${caseNumbers(numbers)} ${numbers.length === 1 ? "gives" : "give"} no ${name}, which the decision ` +
            "reads after the change",
    );
  }
  for (const [v, numbers] of newVariables(
    before.map((r) => r.unknownInputs),
    after.map((r) => r.unknownInputs),
  )) {
    lines.push(
      `${caseNumbers(numbers)} ${numbers.length === 1 ? "gives" : "give"} ${cut(v, VARIABLE_CAP)}, which the ` +
        "decision no longer reads",
    );
  }
  const expected = new Set(cases.flatMap((c) => c.expects));
  for (const id of [...expected].sort()) {
    const was = w.shapes.before.get(id);
    const is = w.shapes.after.get(id);
    if (was === undefined || is === undefined || was === is) continue;
    lines.push(
      `decision ${cut(id, NAME_CAP)} gives ${is} after the change, ${was} before it: a stored expected value of it ` +
        "compares against the new shape",
    );
  }

  for (const n of red.slice(0, CASE_LINES)) {
    const failures = after[n - 1]?.failures ?? [];
    const shown = failures.slice(0, FAILURES).map((f) => cut(f, FAILURE_CAP));
    const more = failures.length > FAILURES ? `; and ${failures.length - FAILURES} more` : "";
    lines.push(`${caseWords(cases, n)} turns red: ${shown.join("; ")}${more}`);
  }
  if (red.length > CASE_LINES) {
    lines.push(`${red.length - CASE_LINES} more cases turn red`);
  }
  for (const n of green.slice(0, CASE_LINES)) lines.push(`${caseWords(cases, n)} turns green`);
  if (green.length > CASE_LINES) {
    lines.push(`${green.length - CASE_LINES} more cases turn green`);
  }
  if (moved > 0) {
    lines.push(
      `${verb(moved, "stored case without an expected value gives", "stored cases without an expected value give")} ` +
        "another result after the change",
    );
  }
  return { lines, newlyFailing: red };
}
