/**
 * The decision gate of a content repo: what `designiq-validate --decisions`
 * (@miragon/design-iq-validator) adds to the model checks for each `.dmn`.
 * The FEEL analysis (analyzeDecision: expressions that do not parse, rules
 * that can never decide anything, chains that read a variable nobody
 * produces) and the test cases next to the decision (runDecisionTests,
 * `<decision>.tests.yaml`), as findings in the validator's shape.
 *
 * Pure, like the rest of the package: the caller reads the files. The
 * validator does, so the published validator runs it in a content repo's CI
 * (review M35), the same computation the Live Host and the DMN editor run.
 */
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { analyzeDecision, type DecisionFinding, shortId } from "./analyze.ts";
import {
  type CaseOutcome,
  notRunMessage,
  parseTestSuite,
  runDecisionTests,
  testsPathFor,
  unknownInputLines,
} from "./tests.ts";

/** one finding of the gate, in the validator's shape */
export interface DecisionGateFinding {
  severity: "ERROR" | "WARN";
  /** stable rule id: `decision/<analysis code>` (decision/feel-syntax, …) or
   *  one of the test rules (decision/test-failed, decision/test-pending,
   *  decision/no-tests, decision/tests-invalid, decision/tests-not-run,
   *  decision/uncovered-rule) */
  ruleId: string;
  /** the repo-relative file it is about: the `.dmn` or its tests */
  file: string;
  message: string;
}

export interface DecisionGateResult {
  findings: DecisionGateFinding[];
  /** test cases run */
  cases: number;
  /** of them, the ones that failed (each an ERROR) */
  failedCases: number;
  /** the cases of the test file the engine did not run, where it does not evaluate the decision
   *  (decision/tests-not-run, @designiq/decisions/feel-size); absent where they ran */
  notRun?: number;
}

/**
 * Where a finding sits, for the front of its line: a decision, a rule and a
 * column by their ids where the finding writes them (at most 40 characters), a
 * longer one by its place (`rule 3`, `input 2`), which the finding always
 * carries: its message writes a long id once, cut.
 */
function whereOf(f: DecisionFinding): string {
  const at = (what: string, place: number | undefined) => (place === undefined ? undefined : `${what} ${place + 1}`);
  const column = f.column ?? at("input", f.inputAt) ?? at("output", f.outputAt);
  return [f.decision ?? at("decision", f.decisionAt), f.rule ?? at("rule", f.ruleAt), column].filter(Boolean).join("/");
}

/** the characters of a case's value a message writes whole; a longer one it cuts after them */
const VALUE_CHARACTERS = 200;
/** the failure lines of a case a message writes, then how many more */
const FAILURE_LINES = 6;
/** the characters of a failure line a message writes whole; a longer one it cuts after them */
const LINE_CHARACTERS = 300;

/** `text` whole up to `characters` characters, else its first ones and "...", of which no more than twice as many
 *  code units and one are read */
function cut(text: string, characters: number): string {
  const points = Array.from(text.slice(0, 2 * characters + 1));
  return points.length <= characters ? text : `${points.slice(0, characters).join("")}...`;
}

/** a number as the analysis's messages write it: with thousands separated */
const counted = (n: number): string => n.toLocaleString("en-US");

/**
 * A failing case's lines as its message writes them: every line where there are FAILURE_LINES at most, else that many,
 * each cut, then how many more. Of those, the lines about the expectations (what the decision gave) keep at least half,
 * after the lines about unknown inputs that come first: six of these hid the value the decision gave.
 */
function failureText(c: CaseOutcome): string {
  const lines = c.failures;
  const unknown = Math.min(unknownInputLines(c.unknownInputs.length), lines.length);
  const expectations = lines.length - unknown;
  const shownExpectations =
    lines.length <= FAILURE_LINES
      ? expectations
      : Math.min(expectations, Math.max(FAILURE_LINES - unknown, FAILURE_LINES / 2));
  const shownUnknown = lines.length <= FAILURE_LINES ? unknown : Math.min(unknown, FAILURE_LINES - shownExpectations);
  const shown = [...lines.slice(0, shownUnknown), ...lines.slice(unknown, unknown + shownExpectations)];
  const more = lines.length - shown.length;
  return shown.map((line) => cut(line, LINE_CHARACTERS)).join("; ") + (more > 0 ? `; and ${counted(more)} more` : "");
}

/**
 * The gate of the decision at `dmnPath` (repo-relative): its `.dmn` text and
 * the text of its tests (testsPathFor), undefined when there are none. A
 * failing case and an analysis ERROR are ERRORs; a case without an
 * expectation (it reports what the decision gives today), a rule no case
 * decides and a decision without tests are WARNs. A test file whose cases the
 * engine does not run, as the decision holds a FEEL text or a name too long for
 * it or costs more FEEL than it evaluates, is an ERROR (decision/tests-not-run)
 * that says why.
 */
export function checkDecision(dmnPath: string, dmn: string, tests: string | undefined): DecisionGateResult {
  const findings: DecisionGateFinding[] = [];
  const result: DecisionGateResult = { findings, cases: 0, failedCases: 0 };
  let view;
  try {
    const graph = extractModelGraph(dmnPath, dmn);
    if (!graph || graph.notation !== "dmn") throw new Error("not a DMN file");
    view = deriveDecision(graph);
  } catch (e) {
    findings.push({
      severity: "ERROR",
      ruleId: "decision/unreadable",
      file: dmnPath,
      message: `could not be read as DMN: ${e instanceof Error ? e.message : String(e)}`,
    });
    return result;
  }

  for (const finding of analyzeDecision(view).findings) {
    if (finding.severity === "INFO") continue;
    const where = whereOf(finding);
    findings.push({
      severity: finding.severity,
      ruleId: `decision/${finding.code}`,
      file: dmnPath,
      message: `${where ? `(${where}) ` : ""}${finding.message}`,
    });
  }

  const testsPath = testsPathFor(dmnPath);
  if (tests === undefined) {
    findings.push({
      severity: "WARN",
      ruleId: "decision/no-tests",
      file: dmnPath,
      message: `no test cases (${testsPath} does not exist)`,
    });
    return result;
  }
  let suite;
  let outcome;
  try {
    suite = parseTestSuite(tests, testsPath);
    outcome = runDecisionTests(view, suite);
  } catch (e) {
    findings.push({
      severity: "ERROR",
      ruleId: "decision/tests-invalid",
      file: testsPath,
      message: e instanceof Error ? e.message : String(e),
    });
    return result;
  }
  if (outcome.refused) {
    const cases = suite.cases.length;
    result.notRun = cases;
    findings.push({
      severity: "ERROR",
      ruleId: "decision/tests-not-run",
      file: testsPath,
      message: notRunMessage(cases, outcome.refused),
    });
    return result;
  }
  result.cases = outcome.cases.length;
  for (const c of outcome.cases) {
    if (c.status === "fail") {
      result.failedCases++;
      findings.push({
        severity: "ERROR",
        ruleId: "decision/test-failed",
        file: testsPath,
        // six lines at most, each cut, then how many more: every line of every case whole wrote a value the
        // decision computes, and a list of rules, once for each case
        message: `${c.name}: ${failureText(c)}`,
      });
    } else if (c.status === "pending") {
      findings.push({
        severity: "WARN",
        ruleId: "decision/test-pending",
        file: testsPath,
        message: `${c.name} has no expectation: it produced ${cut(String(JSON.stringify(c.actual.value)), VALUE_CHARACTERS)}`,
      });
    }
  }
  if (outcome.uncoveredRules.length > 0) {
    // each rule by its decision's id and its own, a long one cut (shortId) and also named by its place, and one
    // without an id by its place alone, as the analysis names them (two ids that share their first 40 characters read
    // the same cut): whole, a decision id was written once for each of its rules. The coverage lists the rules of
    // view.decisions in their order
    const uncovered: string[] = [];
    const placed = (id: string, what: string, n: number): string => {
      if (id === "") return `(${what} ${n + 1})`;
      const shown = shortId(id);
      return shown === id ? id : `${shown} (${what} ${n + 1})`;
    };
    let at = 0;
    view.decisions.forEach((decision, d) => {
      decision.rules.forEach((rule, n) => {
        if (outcome.coverage[at++]?.decidedBy.length !== 0) return;
        uncovered.push(`${placed(decision.id, "decision", d)}/${placed(rule.id, "rule", n)}`);
      });
    });
    findings.push({
      severity: "WARN",
      ruleId: "decision/uncovered-rule",
      file: dmnPath,
      message: `no case decides ${uncovered.join(", ")}`,
    });
  }
  return result;
}
