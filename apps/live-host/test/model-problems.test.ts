/**
 * The validator's verdict outside the save gate (src/application/model-problems.ts,
 * review M20): live edits are never gated, so the release PR says what the
 * validator finds in the models it ships, in a section of bounded size whose
 * free text (a model's names) neither renders as Markdown nor mentions anyone.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { MODEL_PROBLEMS_SHOWN } from "@designiq/contracts/live-host";

import {
  decisionTestsOf,
  problemsOf,
  validationSection,
  workspaceFindings,
} from "../src/application/model-problems.ts";
import { tempDir } from "./temp-dir.ts";

test("problemsOf: counted, ERRORs first, the first MODEL_PROBLEMS_SHOWN, long messages clipped", () => {
  const finding = (severity: "ERROR" | "WARN", i: number) => ({ severity, ruleId: "r", file: "f", message: `m${i}` });
  const problems = problemsOf([
    finding("WARN", 0),
    ...Array.from({ length: 30 }, (_, i) => finding("ERROR", i + 1)),
    { severity: "WARN" as const, ruleId: "r", file: "f", message: "x".repeat(2000) },
  ]);
  assert.equal(problems.errors, 30);
  assert.equal(problems.warnings, 2);
  assert.equal(problems.findings.length, MODEL_PROBLEMS_SHOWN);
  assert.ok(problems.findings.every((f) => f.severity === "ERROR"));
  assert.ok(!("file" in (problems.findings[0] ?? {})), "the wire carries no file: the row names it");
  assert.equal(
    problemsOf([{ severity: "WARN", ruleId: "r", file: "f", message: "x".repeat(2000) }]).findings[0]?.message.length,
    501,
  );
});

const example = (name: string): string =>
  readFileSync(new URL(`../../../process-documentation/processes/${name}`, import.meta.url), "utf8");
const ORDER = example("order-to-cash.bpmn");
const CREDIT = example("credit-limit-check.dmn");
const INVOICE = example("subprocesses/invoice-handling.bpmn");
const CREDIT_TESTS = example("credit-limit-check.tests.yaml");
/** the suite with its first case expecting what the decision does not decide */
const CREDIT_TESTS_FAILING = CREDIT_TESTS.replace(
  "expect:\n      value: reject\n      rules: [Rule_blocked_customer]",
  "expect:\n      value: approve\n      rules: [Rule_blocked_customer]",
);

function workspace(files: Record<string, string>): string {
  const ws = tempDir("designiq-problems-");
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(ws, path)), { recursive: true });
    writeFileSync(join(ws, path), text);
  }
  return ws;
}

/** order-to-cash with a second element under a task's id, and a call whose free text would mention and link */
const COPIED = ORDER.replace(
  '<bpmn:subProcess id="EventSubProcess_customer_support"',
  '<bpmn:task id="Task_validate_order" />\n    <bpmn:subProcess id="EventSubProcess_customer_support"',
).replace('calledElement="invoice-handling"', 'calledElement="@octocat [x](http://e.test) `tick`"');

test("validationSection: the shipped models' ERRORs and WARNs per file, in text blocks; a clean or deleted file and a non-model add nothing", async () => {
  const ws = workspace({
    "processes/order-to-cash.bpmn": COPIED,
    "processes/credit-limit-check.dmn": CREDIT,
    "processes/subprocesses/invoice-handling.bpmn": INVOICE,
    "processes/credit-limit-check.tests.yaml": "cases: []\n",
  });
  const section = await validationSection(ws, [
    "processes/subprocesses/invoice-handling.bpmn",
    "processes/order-to-cash.bpmn",
    "processes/credit-limit-check.dmn",
    "processes/credit-limit-check.tests.yaml",
    "processes/gone.bpmn",
  ]);
  assert.match(
    section,
    /^\n\n### Validation\n\nThe platform validator on the 3 models this release ships: 1 error in 1 file\./,
  );
  assert.match(section, /`processes\/order-to-cash\.bpmn`: 1 error, 1 warning/);
  assert.match(section, /WARN refs\/dangling: callActivity calls '@octocat \[x\]\(http:\/\/e\.test\) `tick`'/);
  assert.match(
    section,
    /`processes\/order-to-cash\.bpmn`: 1 error, 1 warning\n\n```text\nERROR bpmn\/ids: id 'Task_validate_order' is used by 2 elements \(userTask, task\)/,
  );
  assert.doesNotMatch(section, /credit-limit-check|invoice-handling/, "a file without findings is not listed");
  // a message carries a model's free text: only ever inside the text block
  const outside = section.replace(/```text\n[\s\S]*?\n```/g, "");
  assert.doesNotMatch(outside, /@octocat|\]\(http/);
});

test("validationSection: one line when nothing is found, nothing without a model, and bounded with many findings", async () => {
  const clean = workspace({ "processes/credit-limit-check.dmn": CREDIT });
  assert.equal(
    await validationSection(clean, ["processes/credit-limit-check.dmn"]),
    "\n\n### Validation\n\nThe platform validator finds no problems in the 1 model this release ships.",
  );
  assert.equal(await validationSection(clean, ["processes/credit-limit-check.tests.yaml", "README.md"]), "");

  // 300 files of 30 findings each: the section stays far below GitHub's 65,536 characters
  const tasks = Array.from({ length: 30 }, (_, i) => `<userTask id="T${i}"/>`).join("");
  const broken = `<?xml version="1.0"?>\n<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="p">${tasks}</process></definitions>`;
  const files: Record<string, string> = {};
  for (let i = 0; i < 300; i++) files[`processes/m${String(i).padStart(3, "0")}.bpmn`] = broken;
  const many = workspace(files);
  const section = await validationSection(many, Object.keys(files));
  assert.ok(section.length < 25_000, `${section.length} characters`);
  assert.match(section, /… and \d+ more files with findings: run the validator for all of them\.$/);
  // each file lists its first MODEL_PROBLEMS_SHOWN findings and counts the rest
  const listed = section.split("```text\n")[1]?.split("\n```")[0]?.split("\n") ?? [];
  assert.equal(listed.length, MODEL_PROBLEMS_SHOWN + 1);
  assert.match(listed.at(-1) ?? "", /^… and \d+ more$/);
});

test("workspaceFindings: the reference checks see the repository's models", async () => {
  const ws = workspace({ "processes/order-to-cash.bpmn": ORDER });
  const found = await workspaceFindings(ws, ["processes/order-to-cash.bpmn"]);
  // the call activity and the business rule task name models this workspace lacks
  assert.deepEqual(
    found.get("processes/order-to-cash.bpmn")?.map((f) => [f.severity, f.ruleId]),
    [
      ["WARN", "refs/dangling"],
      ["WARN", "refs/dangling"],
    ],
  );
});

test("workspaceFindings: a changed path that is a link is not read, whatever it points at", async () => {
  const outside = tempDir("designiq-outside-");
  writeFileSync(join(outside, "secret.bpmn"), "<not-a-model>secret text</not-a-model>");
  const ws = workspace({ "processes/order-to-cash.bpmn": ORDER });
  symlinkSync(join(outside, "secret.bpmn"), join(ws, "processes", "linked.bpmn"));
  const found = await workspaceFindings(ws, ["processes/linked.bpmn", "processes/order-to-cash.bpmn"]);
  assert.deepEqual([...found.keys()], ["processes/order-to-cash.bpmn"]);
  assert.equal(await validationSection(ws, ["processes/linked.bpmn"]), "");
});

test("decisionTestsOf: the decision's cases on its .dmn row and its tests' row; nothing for a decision without tests or a model of another notation", async () => {
  assert.notEqual(CREDIT_TESTS_FAILING, CREDIT_TESTS, "the fixture breaks one case");
  const ws = workspace({
    "processes/credit-limit-check.dmn": CREDIT,
    "processes/credit-limit-check.tests.yaml": CREDIT_TESTS_FAILING,
    "processes/untested.dmn": CREDIT.replaceAll("credit-limit-check", "untested"),
    "processes/order-to-cash.bpmn": ORDER,
  });
  const tests = await decisionTestsOf(ws, [
    "processes/credit-limit-check.dmn",
    "processes/credit-limit-check.tests.yaml",
    "processes/untested.dmn",
    "processes/order-to-cash.bpmn",
  ]);
  assert.deepEqual(Object.fromEntries(tests), {
    "processes/credit-limit-check.dmn": { cases: 7, failed: 1 },
    "processes/credit-limit-check.tests.yaml": { cases: 7, failed: 1 },
  });
  const passing = workspace({
    "processes/credit-limit-check.dmn": CREDIT,
    "processes/credit-limit-check.tests.yaml": CREDIT_TESTS,
  });
  assert.deepEqual(Object.fromEntries(await decisionTestsOf(passing, ["processes/credit-limit-check.tests.yaml"])), {
    "processes/credit-limit-check.tests.yaml": { cases: 7, failed: 0 },
  });
});

test("validationSection: a failing decision test case is named, never under 'no problems' (acceptance: the MR said both)", async () => {
  const ws = workspace({
    "processes/credit-limit-check.dmn": CREDIT,
    "processes/credit-limit-check.tests.yaml": CREDIT_TESTS_FAILING,
  });
  const section = await validationSection(ws, ["processes/credit-limit-check.dmn"]);
  assert.equal(
    section,
    "\n\n### Validation\n\nThe platform validator finds no problems in the structure of the 1 model this release " +
      "ships, but 1 decision test case fails in `processes/credit-limit-check.dmn`: see Decision impact below.",
  );
  // the tests alone shipped: the section says so too
  assert.match(
    await validationSection(ws, ["processes/credit-limit-check.tests.yaml"]),
    /^\n\n### Validation\n\n1 decision test case fails in `processes\/credit-limit-check\.dmn`/,
  );
  // with findings of the validator besides
  const both = workspace({
    "processes/credit-limit-check.dmn": CREDIT,
    "processes/credit-limit-check.tests.yaml": CREDIT_TESTS_FAILING,
    "processes/order-to-cash.bpmn": COPIED,
  });
  const mixed = await validationSection(both, ["processes/credit-limit-check.dmn", "processes/order-to-cash.bpmn"]);
  assert.match(mixed, /1 error in 1 file/);
  assert.match(
    mixed,
    /1 decision test case fails in `processes\/credit-limit-check\.dmn`: see Decision impact below\.$/,
  );
});

test("decisionTestsOf and validationSection: cases the engine does not run are counted and named, never as passing", async () => {
  // a cell of 2,001 FEEL tokens, over the bound the engine evaluates (@designiq/decisions/feel-size)
  const words = Array.from({ length: 2_001 }, () => "w").join(" ");
  const over = CREDIT.replace("<text>&gt;= 3</text>", `<text>${words}</text>`);
  assert.notEqual(over, CREDIT, "the fixture holds the cell");
  const ws = workspace({
    "processes/credit-limit-check.dmn": over,
    "processes/credit-limit-check.tests.yaml": CREDIT_TESTS,
  });
  assert.deepEqual(Object.fromEntries(await decisionTestsOf(ws, ["processes/credit-limit-check.dmn"])), {
    "processes/credit-limit-check.dmn": { cases: 0, failed: 0, notRun: 7 },
  });
  assert.match(
    await validationSection(ws, ["processes/credit-limit-check.tests.yaml"]),
    /^\n\n### Validation\n\n7 decision test cases do not run in `processes\/credit-limit-check\.dmn`: see Decision impact below\.$/,
  );
});
