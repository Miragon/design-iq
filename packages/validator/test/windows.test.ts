/**
 * The published CLI on Windows (review M15), where the skills run it on a
 * developer's machine: models are labelled by their repo-relative,
 * "/"-separated path, a model's id is its file stem, so the one-model filter
 * and every reference find it, and node_modules and dot folders stay out of
 * a models folder at the root. Run through the notations package's Windows
 * simulation (its test/win32.ts): path.win32 over the Linux file system.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { runAsWindows } from "../../notations/test/win32.ts";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const EXAMPLE = resolve(import.meta.dirname, "../../../process-documentation");

test("on Windows the example repo validates as on Linux: labels, ids, references and the decision gate", () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-win-cli-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const linux = spawnSync(process.execPath, [CLI, "--root", root, "--decisions"], { cwd: root, encoding: "utf8" });
  const windows = runAsWindows([CLI, "--root", root, "--decisions"], root);
  assert.equal(windows.status, 0, windows.stdout + windows.stderr);
  // no reference dangles: every call and decides resolves by its stem
  assert.doesNotMatch(windows.stdout, /refs\/dangling|not a process|not a decision|\\/);
  assert.equal(windows.stdout, linux.stdout);
  assert.match(
    windows.stdout,
    /OK \(2 process\(es\), 1 decision\(s\), 1 other model\(s\) checked, 7 decision test case\(s\) run\)/,
  );
});

test("on Windows the one-model filter finds a model by its stem, and findings name its '/' path", () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-win-cli-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const sub = join(root, "processes/subprocesses/invoice-handling.bpmn");
  writeFileSync(
    sub,
    readFileSync(sub, "utf8").replace(
      /<bpmndi:BPMNShape id="[^"]*" bpmnElement="([^"]*)"/,
      '<bpmndi:BPMNShape id="gone" bpmnElement="x$1"',
    ),
  );
  const r = runAsWindows([CLI, "--root", root, "invoice-handling"], root);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^\[ERROR\] processes\/subprocesses\/invoice-handling\.bpmn: \S+ has no BPMNDI shape/m);
  assert.match(r.stdout, /FAIL \(1 process\(es\) checked\)$/m);
});

test("on Windows a models folder at the root leaves node_modules and dot folders out", () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-win-root-"));
  writeFileSync(join(root, "designiq.yml"), "models: .\n");
  cpSync(join(EXAMPLE, "processes/order-to-cash.bpmn"), join(root, "order-to-cash.bpmn"));
  for (const folder of ["node_modules/some-package", ".git", ".github"]) {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "broken.bpmn"), "<not-xml");
    writeFileSync(join(root, folder, "README.md"), "# readme\n");
  }
  const r = runAsWindows([CLI, "--root", root, "--format", "json"], root);
  const report = JSON.parse(r.stdout) as { ok: boolean; checked: unknown; findings: Array<{ file: string }> };
  assert.equal(report.ok, true, r.stdout + r.stderr);
  assert.deepEqual(report.checked, { processes: 1, decisions: 0, others: 0 });
  assert.deepEqual([...new Set(report.findings.map((f) => f.file))], ["order-to-cash.bpmn"]);
});
