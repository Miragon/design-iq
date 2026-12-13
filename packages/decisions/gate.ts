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

import { analyzeDecision, type DecisionFinding } from "./analyze.ts";
import { parseTestSuite, runDecisionTests, testsPathFor } from "./tests.ts";

/** one finding of the gate, in the validator's shape */
export interface DecisionGateFinding {
  severity: "ERROR" | "WARN";
  /** stable rule id: `decision/<analysis code>` (decision/feel-syntax, …) or
   *  one of the test rules (decision/test-failed, decision/test-pending,
   *  decision/no-tests, decision/tests-invalid, decision/uncovered-rule) */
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

/**
 * The gate of the decision at `dmnPath` (repo-relative): its `.dmn` text and
 * the text of its tests (testsPathFor), undefined when there are none. A
 * failing case and an analysis ERROR are ERRORs; a case without an
 * expectation (it reports what the decision gives today), a rule no case
 * decides and a decision without tests are WARNs.
 */
export function checkDecision(dmnPath: string, dmn: string, tests: string | undefined): DecisionGateResult {
  const findings: DecisionGateFinding[] = [];
  const result = { findings, cases: 0, failedCases: 0 };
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
  let outcome;
  try {
    outcome = runDecisionTests(view, parseTestSuite(tests, testsPath));
  } catch (e) {
    findings.push({
      severity: "ERROR",
      ruleId: "decision/tests-invalid",
      file: testsPath,
      message: e instanceof Error ? e.message : String(e),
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
        message: `${c.name}: ${c.failures.join("; ")}`,
      });
    } else if (c.status === "pending") {
      findings.push({
        severity: "WARN",
        ruleId: "decision/test-pending",
        file: testsPath,
        message: `${c.name} has no expectation: it produced ${JSON.stringify(c.actual.value)}`,
      });
    }
  }
  if (outcome.uncoveredRules.length > 0) {
    findings.push({
      severity: "WARN",
      ruleId: "decision/uncovered-rule",
      file: dmnPath,
      message: `no case decides ${outcome.uncoveredRules.join(", ")}`,
    });
  }
  return result;
}
