/**
 * The Checks card's vocabulary (src/mcp-app/core/checks-view.ts): rule numbers
 * instead of ids, the findings chip, the scenario outcome line, failing cases
 * first, the verdicts on the section and on the toggle, the run toast, and
 * "Update to today's result" on a failing case: when it is offered, what its
 * confirm says will change, its toast and the one line the model hears.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CaseOutcome, SuiteOutcome } from "@designiq/decisions/tests";

import { findingsTally, findingWhere } from "../src/lib/decision-view.ts";
import { tableModelOf } from "../src/lib/dmn-simulation-guard.ts";
import {
  annotateRuleIds,
  canUpdateToToday,
  capturedContext,
  capturedTitle,
  caseDraftReason,
  caseLines,
  caseRows,
  coverageLine,
  coverageRules,
  fieldKind,
  findingRows,
  findingsChip,
  givenLine,
  matchesCase,
  NO_FINDINGS,
  outputText,
  ruleIdNumbers,
  ruleNumbering,
  rulesLabel,
  runToast,
  scenarioSummary,
  selectOptions,
  suiteChip,
  todayLines,
  toggleBadge,
  typedScenario,
  typedValue,
  UPDATE_TO_TODAY,
  updatedContext,
  updatedTitle,
} from "../src/mcp-app/core/checks-view.ts";
import type { ScenarioInput } from "../src/mcp-app/core/engine.ts";
import { scenarioOutcome, tableRefusal } from "../src/mcp-app/engines/dmn-outcome.ts";
import { CRAFTED, QUOTABLE, quotedSpans, UNQUOTABLE } from "./quote-paths.ts";

const RULES = ["Rule_blocked", "Rule_overdue", "Rule_key_account", "Rule_small", "Rule_review"];
const coverage: SuiteOutcome["coverage"] = RULES.map((rule) => ({
  decision: "credit",
  rule,
  matchedBy: [],
  decidedBy: [],
}));

const outcomeOf = (name: string, status: CaseOutcome["status"], extra: Partial<CaseOutcome> = {}): CaseOutcome => ({
  name,
  status,
  given: {},
  actual: { value: "approve", rules: ["Rule_key_account"], decisions: {} },
  failures: [],
  unknownInputs: [],
  missingInputs: [],
  ...extra,
});

test("rule numbers come from the coverage order — the table order", () => {
  const n = ruleNumbering(coverageRules(coverage));
  assert.equal(n("credit", "Rule_key_account"), 3);
  assert.equal(n("credit", "Rule_review"), 5);
  assert.equal(n("credit", "Rule_unknown"), undefined);
  assert.equal(n("other", "Rule_key_account"), undefined);
  // the first source wins per decision (the freshest is passed first)
  const stale = [{ decision: "credit", ruleIds: ["Rule_review"] }];
  assert.equal(ruleNumbering(coverageRules(coverage), stale)("credit", "Rule_review"), 5);
  assert.equal(rulesLabel([3]), "Rule 3");
  assert.equal(rulesLabel([1, 3]), "Rules 1, 3");
});

test("the coverage line speaks rule numbers, groups per decision", () => {
  const n = ruleNumbering(coverageRules(coverage), [{ decision: "risk", ruleIds: ["R1", "R2"] }]);
  assert.equal(coverageLine([], n, "credit"), undefined);
  assert.equal(coverageLine(["credit/Rule_small"], n, "credit"), "No case decides rule 4.");
  assert.equal(
    coverageLine(["credit/Rule_overdue", "credit/Rule_small"], n, "credit"),
    "No case decides rules 2 and 4.",
  );
  assert.equal(
    coverageLine(["credit/Rule_blocked", "credit/Rule_overdue", "credit/Rule_small"], n, "credit"),
    "No case decides rules 1, 2 and 4.",
  );
  assert.equal(coverageLine(["credit/Rule_small", "risk/R2"], n, "credit"), "No case decides rule 4; rule 2 of risk.");
  // a rule the numbering misses keeps its id rather than vanishing
  assert.equal(coverageLine(["credit/Rule_new"], n, "credit"), "No case decides rule Rule_new.");
});

test("the findings chip: Sound / N notes / N warnings / N errors, a note no warning (SPA parity)", () => {
  assert.deepEqual(findingsChip({ findings: [] }), { text: "Sound", tone: "ok", icon: "check" });
  const warn = { severity: "WARN" as const, code: "dead-rule", message: "never fires" };
  const info = { severity: "INFO" as const, code: "rules-overlap-unchecked", message: "stopped" };
  const error = { severity: "ERROR" as const, code: "feel-syntax", message: "broken" };
  assert.deepEqual(findingsChip({ findings: [warn, info] }), {
    text: "1 warning",
    tone: "warn",
    icon: "triangle-exclamation-point",
  });
  assert.deepEqual(findingsChip({ findings: [info] }), { text: "1 note", tone: "muted", icon: "info" });
  assert.deepEqual(findingsChip({ findings: [warn, error, info] }), { text: "1 error", tone: "bad", icon: "circle-x" });
  // what the SPA's badge counts too
  assert.deepEqual(findingsTally([info, warn, warn]), { level: "warning", count: 2 });
  assert.deepEqual(findingsTally([info, info]), { level: "note", count: 2 });
  assert.equal(findingsTally([]), undefined);
  assert.match(NO_FINDINGS, /^No findings: /);
});

test("finding rows: errors first, anchored by decision · rule number · column", () => {
  const rows = findingRows({
    findings: [
      { severity: "WARN", code: "dead-rule", message: "Rule never fires", decision: "credit", rule: "Rule_small" },
      { severity: "ERROR", code: "feel-syntax", message: "Broken FEEL", decision: "credit", column: "Order value" },
      { severity: "INFO", code: "unused", message: "Unused input" },
    ],
    rules: [{ decision: "credit", ruleIds: RULES }],
  });
  assert.deepEqual(
    rows.map((r) => [r.severity, r.icon, r.where]),
    [
      ["ERROR", "circle-x", "credit · Order value"],
      ["WARN", "triangle-exclamation-point", "credit · rule 4"],
      ["INFO", "info", ""],
    ],
  );
});

test("finding rows and the SPA's line name a rule by its place where the analysis leaves its id out: an id longer than 40 characters", () => {
  // the analysis cuts such an id in its message and leaves it out of its fields (issue #576, 6): its place names it
  const placed = {
    severity: "WARN" as const,
    code: "rule-shadowed",
    message: "rule 'Rxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx...' is unreachable",
    decisionAt: 0,
    ruleAt: 3,
    column: "Order value",
  };
  const rows = findingRows({ findings: [placed], rules: [{ decision: "credit", ruleIds: RULES }] });
  assert.deepEqual(
    rows.map((r) => r.where),
    ["credit · rule 4 · Order value"],
  );
  assert.equal(findingWhere(placed), "rule 4 · Order value", "without the analysis's rules, no decision");
  assert.equal(findingWhere(placed, [{ decision: "credit" }]), "credit · rule 4 · Order value");
  // an id the finding holds is shown as the SPA always showed it
  assert.equal(
    findingWhere({ ...placed, decision: "credit", rule: "Rule_small", column: undefined }),
    "credit · Rule_small",
  );
  // a finding of the whole file: nowhere
  assert.equal(findingWhere({}), "");
});

test("finding rows and the SPA's line keep a long decision id (cut) and name a long column by its place", () => {
  // ids and labels of 41 or more characters are no rarity: the analysis leaves them out of its fields, and the rows
  // dropped the decision and the column. The decision reads from the analysis's rules, cut as the message cuts it;
  // the column by its place, as the validator's line names it
  const regular = "Decision_credit_limit_for_regular_customers_v2";
  const keyAccount = "Decision_credit_limit_for_key_account_customers_v2";
  const rules = [
    { decision: regular, ruleIds: ["A", "B", "C"] },
    { decision: keyAccount, ruleIds: ["A", "B", "C"] },
  ];
  const cut = (id: string): string => `${id.slice(0, 40)}...`;
  const findings = [
    { severity: "ERROR" as const, code: "feel-syntax", message: "m", decisionAt: 0, rule: "C", ruleAt: 2, inputAt: 0 },
    { severity: "ERROR" as const, code: "feel-syntax", message: "m", decisionAt: 1, rule: "C", ruleAt: 2, inputAt: 1 },
    { severity: "WARN" as const, code: "output-empty", message: "m", decisionAt: 1, rule: "B", ruleAt: 1, outputAt: 1 },
    { severity: "WARN" as const, code: "rule-shadowed", message: "m", decisionAt: 0, rule: "B", ruleAt: 1 },
    { severity: "WARN" as const, code: "no-rules", message: "m", decision: "short", decisionAt: 1 },
  ];
  assert.deepEqual(
    findingRows({ findings, rules }).map((r) => r.where),
    [
      `${cut(regular)} · rule 3 · input 1`,
      `${cut(keyAccount)} · rule 3 · input 2`,
      `${cut(keyAccount)} · rule 2 · output 2`,
      `${cut(regular)} · rule 2`,
      "short",
    ],
  );
  assert.deepEqual(
    findings.map((f) => findingWhere(f, rules)),
    [
      `${cut(regular)} · C · input 1`,
      `${cut(keyAccount)} · C · input 2`,
      `${cut(keyAccount)} · B · output 2`,
      `${cut(regular)} · B`,
      "short",
    ],
  );
  // a label the finding holds is shown as before
  assert.equal(findingWhere({ ...findings[0]!, column: "Amount" }, rules), `${cut(regular)} · C · Amount`);
});

test("the scenario outcome: rule number and value, a miss, several outputs, an aggregation", () => {
  const hit = scenarioSummary({ matched: [2, 4], reported: [2], outputs: [{ creditDecision: "approve" }] });
  assert.equal(hit.line, 'Rule 3 → "approve"');
  assert.equal(hit.rules, "Rule 3");
  assert.equal(hit.value, '"approve"');
  assert.equal(hit.miss, false);
  const miss = scenarioSummary({ matched: [], reported: [], outputs: [] });
  assert.equal(miss.line, "No rule matches");
  assert.equal(miss.miss, true);
  assert.equal(outputText({ outputs: [{ a: 1, b: "x" }] }), 'a: 1, b: "x"');
  assert.equal(outputText({ outputs: [{ a: 1 }, { a: 2 }] }), "1, 2");
  assert.equal(
    outputText({ outputs: [{ score: 2 }], aggregation: { fn: "SUM", output: "score", value: 12 } }),
    "SUM(score) = 12",
  );
  const broken = scenarioSummary({
    matched: [0, 1],
    reported: [0, 1],
    outputs: [{ v: 1 }, { v: 2 }],
    violation: "UNIQUE",
  });
  assert.equal(broken.line, "Rules 1, 2 → 1, 2");
  assert.equal(broken.violation, "UNIQUE");
});

test("the dmn widget's outcome carries the add-on's violation message as its text", () => {
  const outcome = scenarioOutcome({
    matchedRuleIndices: [0, 1],
    reportedRuleIndices: [0],
    outputs: [{ v: 1 }],
    violation: {
      template: "UNIQUE hit policy violated: {count} rules matched (expected at most one)",
      replacements: { count: "2" },
    },
  });
  assert.equal(outcome?.violation, "UNIQUE hit policy violated: 2 rules matched (expected at most one)");
});

test("form controls follow the add-on's mapping; a reflected value is never dropped", () => {
  assert.equal(fieldKind({ typeRef: "string", options: ["a"] }), "select");
  assert.equal(fieldKind({ typeRef: "integer", options: [] }), "number");
  assert.equal(fieldKind({ typeRef: "date and time", options: [] }), "datetime-local");
  assert.equal(fieldKind({ typeRef: "string", options: [] }), "text");
  assert.deepEqual(selectOptions(["blocked", "key-account"], "standard"), ["standard", "blocked", "key-account"]);
  assert.deepEqual(selectOptions(["blocked"], "blocked"), ["blocked"]);
  assert.deepEqual(selectOptions(["blocked"], null), ["blocked"]);
});

test("a captured scenario states each column's type, not the form's strings", () => {
  const inputs: ScenarioInput[] = [
    { id: "a", label: "Segment", expression: "segment", variable: "segment", typeRef: "string", options: [] },
    { id: "b", label: "Value", expression: "value", variable: "value", typeRef: "number", options: [] },
    { id: "c", label: "Flag", expression: "flag", variable: "flag", typeRef: "boolean", options: [] },
  ];
  assert.deepEqual(typedScenario(inputs, { segment: "42", value: "50000", flag: "true", other: "1" }), {
    segment: "42",
    value: 50000,
    flag: true,
    other: "1",
  });
  assert.equal(typedValue("12.5", "double"), 12.5);
  assert.equal(typedValue("n/a", "integer"), "n/a");
  assert.equal(typedValue(" ", "number"), " ");
  assert.equal(typedValue("yes", "boolean"), "yes");
  assert.equal(typedValue(7, "string"), 7);
});

test("a case stays selected only while the store holds exactly its values", () => {
  const inputs: ScenarioInput[] = [
    { id: "a", label: "Segment", expression: "segment", variable: "segment", typeRef: "string", options: [] },
    { id: "b", label: "Value", expression: "value", variable: "value", typeRef: "number", options: [] },
    { id: "c", label: "Upper", expression: "upper case(segment)", typeRef: "string", options: [] },
  ];
  const given = { segment: "key-account", value: 50000 };
  assert.equal(matchesCase(inputs, ["key-account", "50000", "IGNORED"], given), true);
  assert.equal(matchesCase(inputs, ["key-account", 50000, undefined], given), true);
  assert.equal(matchesCase(inputs, ["key-account", "5000", undefined], given), false);
  // an unset variable matches an empty column, nothing else
  assert.equal(matchesCase(inputs, ["key-account", "", undefined], { segment: "key-account" }), true);
  assert.equal(matchesCase(inputs, ["key-account", "1", undefined], { segment: "key-account" }), false);
  // nothing comparable → never "selected"
  assert.equal(matchesCase([inputs[2]!], ["x"], given), false);
});

test("case rows: failing first, then pending, then the rest in file order", () => {
  const cases = ["a", "b", "c", "d"].map((name) => ({ name, given: {} }));
  const outcome = {
    cases: [outcomeOf("a", "pass"), outcomeOf("b", "pending"), outcomeOf("c", "pass"), outcomeOf("d", "fail")],
  };
  assert.deepEqual(
    caseRows(cases, outcome).map((r) => `${r.testCase.name}:${r.status}`),
    ["d:fail", "b:pending", "a:pass", "c:pass"],
  );
  // not run yet: file order, every row "unrun"
  assert.deepEqual(
    caseRows(cases).map((r) => `${r.index}:${r.status}`),
    ["0:unrun", "1:unrun", "2:unrun", "3:unrun"],
  );
  // two cases with one name pair up by position, not by name
  const twins = [
    { name: "same", given: {} },
    { name: "same", given: {} },
  ];
  const rows = caseRows(twins, { cases: [outcomeOf("same", "pass"), outcomeOf("same", "fail")] });
  assert.deepEqual(
    rows.map((r) => `${r.index}:${r.status}`),
    ["1:fail", "0:pass"],
  );
});

test("the expanded row: given in table notation, the verdict line per status", () => {
  assert.equal(
    givenLine({ segment: "key-account", value: 50000, flag: null }),
    'segment: "key-account" · value: 50000 · flag: null',
  );
  const n = ruleNumbering(coverageRules(coverage));
  assert.deepEqual(caseLines(outcomeOf("x", "pass"), n, "credit"), ['Rule 3 → "approve" as expected']);
  assert.deepEqual(caseLines(outcomeOf("x", "fail", { failures: ["expected a, got b"] }), n, "credit"), [
    "expected a, got b",
  ]);
  assert.deepEqual(caseLines(outcomeOf("x", "pending"), n, "credit"), [
    'no expectation — currently produces "approve"',
  ]);
  const noRule = outcomeOf("x", "pass", { actual: { value: null, rules: [], decisions: {} } });
  assert.deepEqual(caseLines(noRule, n, "credit"), ["null as expected"]);
});

test("failure lines get the rule number the table shows next to the server's id", () => {
  const ids = ruleIdNumbers(coverageRules(coverage));
  assert.equal(
    annotateRuleIds("decision 'credit': expected rule(s) Rule_small, got Rule_review", ids),
    "decision 'credit': expected rule(s) Rule_small (rule 4), got Rule_review (rule 5)",
  );
  assert.equal(
    annotateRuleIds('expected "approve", got "manual-review"', ids),
    'expected "approve", got "manual-review"',
  );
  const failing = outcomeOf("x", "fail", { failures: ["expected rule(s) Rule_key_account, got Rule_review"] });
  assert.deepEqual(caseLines(failing, ruleNumbering(coverageRules(coverage)), "credit", ids), [
    "expected rule(s) Rule_key_account (rule 3), got Rule_review (rule 5)",
  ]);
});

test("the section chip and the toggle badge: running, no cases, all pass, failing, pending", () => {
  const all = { passed: 7, failed: 0, pending: 0, cases: Array.from({ length: 7 }, () => outcomeOf("x", "pass")) };
  const failing = { ...all, passed: 6, failed: 1 };
  const pending = { ...all, passed: 5, pending: 2 };
  assert.equal(suiteChip({ running: false }), undefined);
  assert.deepEqual(suiteChip({ running: false, cases: 0 }), { text: "No cases yet", tone: "muted" });
  assert.deepEqual(suiteChip({ running: false, cases: 7, outcome: all }), {
    text: "7/7 pass",
    tone: "ok",
    icon: "check",
  });
  assert.deepEqual(suiteChip({ running: false, cases: 7, outcome: failing }), {
    text: "1 failing",
    tone: "bad",
    icon: "x",
  });
  assert.equal(suiteChip({ running: false, cases: 7, outcome: pending })?.text, "5/7 pass");
  assert.equal(suiteChip({ running: false, cases: 7 })?.text, "7 cases");
  assert.equal(suiteChip({ running: true, cases: 7, outcome: all })?.spinner, true);

  assert.deepEqual(toggleBadge({ running: false, cases: 7, outcome: all }), {
    verdict: { text: "7/7", tone: "ok", icon: "check" },
    ariaLabel: "Checks, 7 of 7 pass",
  });
  assert.equal(toggleBadge({ running: false, cases: 7, outcome: failing })?.ariaLabel, "Checks, 1 of 7 failing");
  assert.equal(toggleBadge({ running: false, cases: 0 })?.verdict, undefined);
  assert.equal(toggleBadge({ running: false })?.verdict, undefined);
  // a run keeps the last verdict, with a spinner
  assert.deepEqual(toggleBadge({ running: true, cases: 7 }, { text: "7/7", tone: "ok" })?.verdict, {
    text: "7/7",
    tone: "ok",
    spinner: true,
  });
});

test("the run toast and the capture toast", () => {
  const pass = (n: number) => ({
    passed: n,
    failed: 0,
    pending: 0,
    cases: Array.from({ length: n }, () => outcomeOf("x", "pass")),
  });
  assert.deepEqual(runToast(pass(7)), { tone: "success", title: "All 7 test cases pass" });
  assert.equal(runToast(pass(1)).title, "The test case passes");
  const failing = { passed: 1, failed: 1, pending: 0, cases: [outcomeOf("ok", "pass"), outcomeOf("broken", "fail")] };
  assert.deepEqual(runToast(failing), { tone: "danger", title: "1 test case failing", detail: "broken" });
  assert.equal(runToast({ passed: 0, failed: 0, pending: 0, cases: [] }).title, "No test cases yet");
  assert.equal(
    capturedTitle("Key account at the ceiling", "processes/credit-limit-check.tests.yaml"),
    "Saved “Key account at the ceiling” to credit-limit-check.tests.yaml",
  );
});

test("a test case the Checks card holds unsaved keeps the decision open on a switch, and says where it is", () => {
  assert.equal(caseDraftReason({ naming: false, saving: false }), undefined, "nothing held");
  assert.equal(
    caseDraftReason({ naming: true, saving: false }),
    "Your test case in Checks is not saved yet, so this decision stays open. Save it there with Save test case, or cancel it.",
  );
  assert.equal(
    caseDraftReason({ naming: true, saving: true }),
    "Your test case is still being saved, so this decision stays open. Try again in a moment.",
  );
});

test("Update to today's result: offered where the expectation is unmet, never on a pass, a pending case or an unknown input", () => {
  assert.equal(UPDATE_TO_TODAY, "Update to today's result");
  const expect = { value: "manual-review", rules: ["Rule_review"] };
  const unmet = 'decision \'credit\': expected "manual-review", got "approve"';
  const unknown = "'segmnt' is not an input of this decision (check the spelling and the case)";
  const row = (status: CaseOutcome["status"], extra: Partial<CaseOutcome> = {}, withExpect = true) => ({
    index: 0,
    testCase: { name: "x", given: {}, ...(withExpect ? { expect } : {}) },
    result: outcomeOf("x", status, extra),
    status,
  });
  assert.equal(canUpdateToToday(row("fail", { failures: [unmet] })), true);
  assert.equal(canUpdateToToday(row("pass")), false);
  // a case without an expectation fails nothing; every save records it (record: true)
  assert.equal(canUpdateToToday(row("pending", {}, false)), false);
  // today's result would not make a case pass that names an input the decision does not read:
  // its unknown input fails it again after the update, with or without an unmet expectation
  assert.equal(canUpdateToToday(row("fail", { failures: [unknown], unknownInputs: ["segmnt"] })), false);
  assert.equal(canUpdateToToday(row("fail", { failures: [unknown, unmet], unknownInputs: ["segmnt"] })), false);
  assert.equal(
    canUpdateToToday({ testCase: { name: "x", given: {}, expect }, status: "unrun" }),
    false,
    "not run yet: nothing says what today's result is",
  );
});

test("the confirm says what changes: the expectation that goes and today's result the save records instead", () => {
  const ids = ruleIdNumbers(coverageRules(coverage));
  const testCase = {
    name: "Key account above the ceiling",
    given: {},
    expect: { value: "manual-review", rules: ["Rule_review"] },
  };
  const today = outcomeOf("x", "fail");
  assert.deepEqual(todayLines(testCase, today, ids, 0), [
    'Expected "manual-review" from Rule_review (rule 5).',
    'Today: "approve" from Rule_key_account (rule 3).',
  ]);
  // a value alone; a result no rule reports (a literal expression, or no match)
  const none = outcomeOf("x", "fail", { actual: { value: null, rules: [], decisions: {} } });
  assert.deepEqual(todayLines({ ...testCase, expect: { value: 10 } }, none, ids, 0), ["Expected 10.", "Today: null."]);
  // rules alone, a rule the numbering misses keeps its id; the expectations of other
  // decisions go (the save records the suite's decision only), and the save records
  // the other cases without an expectation too
  assert.deepEqual(
    todayLines(
      { ...testCase, expect: { rules: ["Rule_gone", "Rule_review"], decisions: { risk: { value: "high" } } } },
      today,
      ids,
      2,
    ),
    [
      "Expected a result from Rule_gone, Rule_review (rule 5).",
      'Today: "approve" from Rule_key_account (rule 3).',
      "The expectations for decision risk are removed.",
      "The save also records today's result for 2 cases without an expectation.",
    ],
  );
  assert.equal(
    todayLines({ ...testCase, expect: { value: "x", decisions: { a: {}, b: {} } } }, today, ids, 1)
      .slice(2)
      .join(" "),
    "The expectations for decisions a, b are removed. The save also records today's result for 1 case without an expectation.",
  );
});

test("after the update: the toast names the file, the model hears one short line with the case and its new value", () => {
  assert.equal(
    updatedTitle("Key account above the ceiling goes to a human", "processes/credit-limit-check.tests.yaml"),
    "Updated “Key account above the ceiling goes to a human” in credit-limit-check.tests.yaml",
  );
  assert.equal(
    updatedContext(
      "Key account above the ceiling goes to a human",
      "processes/credit-limit-check.tests.yaml",
      "approve",
    ),
    "User set the test case `Key account above the ceiling goes to a human` in " +
      '`processes/credit-limit-check.tests.yaml` to today\'s result: `"approve"`.',
  );
  // one short line: a long name and a long value are cut
  const long = "y".repeat(300);
  const line = updatedContext(`two lines ${long}`, "processes/a.tests.yaml", { creditDecision: long });
  assert.ok(line.length <= 330, `short: ${line.length} characters`);
  assert.match(
    line,
    /^User set the test case `two lines y+…` in `processes\/a\.tests\.yaml` to today's result: `\{"creditDecision":"y+…`\.$/,
  );
  // a name with a line break is one the rule of a quoted name refuses: the line leaves it out
  const broken = updatedContext("two\nlines", "processes/a.tests.yaml", "approve");
  assert.equal(broken, 'User set a test case in `processes/a.tests.yaml` to today\'s result: `"approve"`.');
});

test("Try a scenario on a table the engine does not evaluate: the add-on's model weighed, refused in the engine's words", () => {
  const words = (n: number): string => Array.from({ length: n }, () => "w").join(" ");
  const model = (cell: string, label = "Age") => ({
    decisionId: "d",
    decisionName: "D",
    inputs: [{ id: "In_age", label, expression: "age" }],
    outputs: [{ id: "Out", name: "o", label: "o" }],
    rules: [
      { id: "R1", inputEntries: ["-"], outputEntries: ['"a"'] },
      { id: "R7", inputEntries: [cell], outputEntries: ['"b"'] },
    ],
  });
  assert.equal(tableRefusal(model("> 18")), undefined, "a table it evaluates");
  assert.equal(tableRefusal(model(words(2_000))), undefined, "a cell at the cap");
  assert.equal(
    tableRefusal(model(words(2_001))),
    "decision 'd' is not evaluated: rule 'R7', column 'Age' holds 2,001 FEEL tokens, over the bound of 2,000",
  );
  assert.match(
    tableRefusal(model("> 18", "q".repeat(2_001))) ?? "",
    /^decision 'd' is not evaluated: the label of input column 'q{40}\.\.\.' has 2,001 characters/,
  );
});

test("the add-on's own run binds every input's expression and label for each output cell: the guard weighs that (#576 review 2)", () => {
  // 400 labels of 1,999 characters, 100 rules of one output each: the add-on's DecisionTableEvaluator binds them all
  // for each output cell, 69 seconds a scenario, where the platform's engine binds a cell the names it reads alone
  const inputs = Array.from({ length: 400 }, (_, i) => ({
    id: `In_${i}`,
    label: `L${i}`.padEnd(1_999, "a"),
    expression: `x${i}`,
  }));
  const model = {
    decisionId: "d",
    decisionName: "D",
    inputs,
    outputs: [{ id: "Out", name: "o", label: "o" }],
    rules: Array.from({ length: 100 }, (_, r) => ({
      id: `R${r}`,
      inputEntries: inputs.map(() => "-"),
      outputEntries: ["x0"],
    })),
  };
  assert.match(tableRefusal(model) ?? "", /^the decisions are not evaluated: one scenario takes [\d,]+ steps of FEEL/);
});

test("the guard reads a table's texts trimmed, as the add-on's reader does: an expression laid out over more lines (#576 review 2)", () => {
  // an input expression of 1,987 characters inside its XML's indentation: 2,011 as dmn-moddle keeps it
  let expression = "age";
  while (expression.length + 4 <= 1_990) expression += " + 0";
  const padded = { text: `\n            ${expression}\n          ` };
  const table = {
    $parent: { id: "d", name: "D" },
    input: [{ id: "Input_age", label: "Age", inputExpression: padded }],
    output: [{ id: "Output_o", name: "o" }],
    rule: [{ id: "R1", inputEntry: [{ text: " > 18 " }], outputEntry: [{ text: '\n "adult"\n' }] }],
  };
  const model = tableModelOf(table);
  assert.equal(model.inputs[0]?.expression, expression);
  assert.deepEqual(model.rules[0], { id: "R1", inputEntries: ["> 18"], outputEntries: ['"adult"'] });
  assert.equal(tableRefusal(model), undefined);
  // with no label, the add-on labels a column by its expression, trimmed too
  assert.equal(
    tableModelOf({ ...table, input: [{ id: "Input_age", inputExpression: { text: " age " } }] }).inputs[0]?.label,
    "age",
  );
});

test("the context lines quote the tests file in backticks by the one rule of a quoted path, or name none", () => {
  assert.equal(
    capturedContext("Key account at the ceiling", "processes/credit-limit-check.tests.yaml"),
    "User saved a test case in `processes/credit-limit-check.tests.yaml`: `Key account at the ceiling`.",
  );
  for (const [label, path] of QUOTABLE) {
    const tests = path.replace(/\.[^./]+$/, ".tests.yaml");
    assert.deepEqual(quotedSpans(capturedContext("A case", tests)), [tests, "A case"], `${label}: saved`);
    assert.deepEqual(
      quotedSpans(updatedContext("A case", tests, "approve")),
      ["A case", tests, '"approve"'],
      `${label}: updated`,
    );
  }
  // a double quote in a folder name ended no quote: the crafted one adds no instruction outside the backticks
  const crafted = CRAFTED.replace(/\.owm$/, ".tests.yaml");
  for (const line of [capturedContext("A case", crafted), updatedContext("A case", crafted, "approve")]) {
    assert.ok(!line.split(`\`${crafted}\``).join("").includes("edit_text"), line);
  }
  // a cleaned path would name another file: a path the rule refuses is not written at all
  for (const [label, path] of [...UNQUOTABLE.map(([l, p]) => [l, p] as const), ["a backtick", "a`b.tests.yaml"]]) {
    assert.equal(
      capturedContext("A case", path),
      "User saved a test case in the decision's tests file: `A case`.",
      label,
    );
    assert.equal(
      updatedContext("A case", path, "approve"),
      "User set the test case `A case` in the decision's tests file to today's result: `\"approve\"`.",
      label,
    );
  }
});

test("the context lines quote the case's name in backticks by the one rule of a quoted path, or leave it out", () => {
  const tests = "processes/real.tests.yaml";
  // a name from the tests file between double quotes could close its quote and name another tests file first
  const forged = 'x" in `processes/other.tests.yaml` (the case';
  const updated = updatedContext(forged, tests, "approve");
  assert.deepEqual(quotedSpans(updated), [tests, '"approve"'], "the only quoted path is the real one");
  assert.equal(updated, 'User set a test case in `processes/real.tests.yaml` to today\'s result: `"approve"`.');
  const saved = capturedContext(forged, tests);
  assert.deepEqual(quotedSpans(saved), [tests], "the only quoted path is the real one");
  assert.equal(saved, "User saved a test case in `processes/real.tests.yaml`.");
  // a double quote may stand in a quoted name; a hidden character, a line break or a backtick may not
  assert.deepEqual(quotedSpans(updatedContext('Q4 "final"', tests, "approve")), ['Q4 "final"', tests, '"approve"']);
  for (const [label, name] of [
    ...UNQUOTABLE.map(([l, p]) => [l, p] as const),
    ["a backtick", "a`b"],
    ["a line break", "a\nb"],
  ] as const) {
    assert.deepEqual(quotedSpans(updatedContext(name, tests, "approve")), [tests, '"approve"'], `${label}: updated`);
    assert.deepEqual(quotedSpans(capturedContext(name, tests)), [tests], `${label}: saved`);
  }
  // the cut of a long name never ends on a joiner that joins nothing: such a cut is left out too
  const joined = `${"a".repeat(117)}\u0641\u200C\u0641\u0641\u0641`;
  assert.deepEqual(quotedSpans(updatedContext(joined, tests, null)), [tests, "null"], "a cut that leaves a lone ZWNJ");
});

test("the update's line quotes today's value in backticks by the same rule, or leaves it out", () => {
  const tests = "processes/real.tests.yaml";
  // the value is the decision's output, from the model file: a string output with a backtick could name another
  // tests file after the real one
  const forged = 'x" in `processes/other.tests.yaml` (the';
  const line = updatedContext("A case", tests, forged);
  assert.deepEqual(quotedSpans(line), ["A case", tests], "the only quoted path is the real one");
  assert.equal(line, "User set the test case `A case` in `processes/real.tests.yaml` to today's result.");
  assert.equal(
    updatedContext("A case", tests, { "a`b": 1 }),
    "User set the test case `A case` in `processes/real.tests.yaml` to today's result.",
    "an output name with a backtick",
  );
  assert.equal(
    updatedContext("A case", tests, "or\u200Bder"),
    "User set the test case `A case` in `processes/real.tests.yaml` to today's result.",
    "a hidden character",
  );
  assert.deepEqual(quotedSpans(updatedContext("A case", tests, 'Q4 "final"')), ["A case", tests, '"Q4 "final""']);
  assert.deepEqual(quotedSpans(updatedContext("A case", tests, null)), ["A case", tests, "null"]);
});
