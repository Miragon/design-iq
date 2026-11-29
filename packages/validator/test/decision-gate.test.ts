/**
 * `designiq-validate --decisions` (review M35): the published validator runs
 * the decision gate of a content repo's CI, the FEEL analysis of every .dmn
 * and the test cases next to it (@designiq/decisions/gate), which only the
 * monorepo's own `pnpm validate` ran before. Without the flag a run checks
 * the models as it always did: within a major, no check fails content an
 * earlier release passed (README, Versions).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { CLI_USAGE, type CliReport } from "../src/validate.ts";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const EXAMPLE = resolve(import.meta.dirname, "../../../process-documentation");
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

/** the example content repo, with `edit` applied to its decision's tests */
function example(edit: (tests: string) => string = (tests) => tests): string {
  const root = mkdtempSync(join(tmpdir(), "designiq-gate-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const tests = join(root, "processes/credit-limit-check.tests.yaml");
  writeFileSync(tests, edit(readFileSync(tests, "utf8")));
  return root;
}

test("--decisions runs the example's decision cases: all pass", () => {
  const r = run("--root", EXAMPLE, "--decisions");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /^0 error\(s\), \d+ warning\(s\) — OK \(.*1 decision\(s\).* checked, 7 decision test case\(s\) run\)$/m,
  );
});

test("a failing case fails the run with --decisions, and only with it", () => {
  const root = example((tests) => tests.replace("value: reject", "value: approve"));
  const gate = run("--root", root, "--decisions");
  assert.equal(gate.status, 1, gate.stdout + gate.stderr);
  assert.match(
    gate.stdout,
    /^\[ERROR\] processes\/credit-limit-check\.tests\.yaml: A blocked customer is rejected even for a tiny, clean order: decision 'credit-limit-check': expected "approve", got "reject"$/m,
  );
  assert.match(gate.stdout, /FAIL \(.* 7 decision test case\(s\) run, 1 failed\)$/m);
  const plain = run("--root", root);
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  assert.doesNotMatch(plain.stdout, /decision test case/);
});

test("invalid FEEL is an ERROR with --decisions, the one model filter included", () => {
  const root = example();
  const dmn = join(root, "processes/credit-limit-check.dmn");
  writeFileSync(
    dmn,
    readFileSync(dmn, "utf8").replace(/<text>&gt;= 3<\/text>|<text>>= 3<\/text>/, "<text>&gt;= </text>"),
  );
  const r = run("--root", root, "--decisions", "credit-limit-check");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /^\[ERROR\] processes\/credit-limit-check\.dmn: \(credit-limit-check\/Rule_too_many_overdue\/.*is not a valid FEEL unary test/m,
  );
  assert.match(r.stdout, /\(0 process\(es\), 1 decision\(s\) checked, 7 decision test case\(s\) run, 1 failed\)$/m);
});

test("--format json carries the cases and the decision rule ids, and stays one JSON object", () => {
  const root = example((tests) => tests.replace("value: reject", "value: approve"));
  const r = run("--root", root, "--decisions", "--format", "json");
  assert.equal(r.status, 1, r.stderr);
  const report = JSON.parse(r.stdout) as CliReport;
  assert.deepEqual(report.decisionCases, { run: 7, failed: 1 });
  assert.deepEqual(
    report.findings.filter((f) => f.ruleId.startsWith("decision/")).map((f) => [f.severity, f.ruleId, f.file]),
    [["ERROR", "decision/test-failed", "processes/credit-limit-check.tests.yaml"]],
  );
  assert.equal(JSON.parse(run("--root", EXAMPLE, "--format", "json").stdout).decisionCases, undefined);
});

test("a test file that is a link is not read: no file outside the checkout is printed", () => {
  const root = example();
  const outside = mkdtempSync(join(tmpdir(), "designiq-gate-outside-"));
  writeFileSync(join(outside, "secrets.yaml"), "password: hunter2: oops\n");
  const tests = join(root, "processes/credit-limit-check.tests.yaml");
  rmSync(tests);
  symlinkSync(join(outside, "secrets.yaml"), tests);
  const r = run("--root", root, "--decisions");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /^\[ERROR\] processes\/credit-limit-check\.tests\.yaml: is no regular file \(a symlink\?\): the test cases are not read through it$/m,
  );
  assert.doesNotMatch(r.stdout + r.stderr, /hunter2/);
  // a dangling link is no test file either: it says so rather than "no test cases"
  rmSync(join(outside, "secrets.yaml"));
  const dangling = run("--root", root, "--decisions", "--format", "json");
  assert.deepEqual(
    (JSON.parse(dangling.stdout) as CliReport).findings
      .filter((f) => f.ruleId.startsWith("decision/"))
      .map((f) => [f.severity, f.ruleId, f.file]),
    [["ERROR", "decision/tests-invalid", "processes/credit-limit-check.tests.yaml"]],
  );
  rmSync(outside, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

test("the usage names the flag", () => {
  assert.match(CLI_USAGE, /--decisions +also run the decision gate on every \.dmn/);
  assert.match(run("--help").stdout, /--decisions/);
});
