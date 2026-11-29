/**
 * Regression: the published bin must actually validate when invoked through a
 * SYMLINK (npx / pnpm bin shims). The old entry guard compared import.meta.url
 * (realpathed by Node) against argv[1] (the symlink path) and silently exited 0
 * without checking anything — a false green on a quality gate.
 */
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const FIXTURE = resolve(import.meta.dirname, "fixtures/content-repo");

test("bin run through a symlink validates for real (exit 0 AND real output)", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-validate-"));
  const link = join(dir, "designiq-validate");
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, "--root", FIXTURE], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // the actual regression guard: the old bug exited 0 with EMPTY output
  assert.match(r.stdout, /\d+ process\(es\)/);
  assert.doesNotMatch(r.stdout, /0 process\(es\)/);
});

test("bin fails loudly on a non-content root", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-validate-empty-"));
  const r = spawnSync(process.execPath, [CLI, "--root", dir], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no designiq\.yml \(or legacy bpmiq\.yml\) at the root/); // legacy-name-ok: pins the legacy wording
});

test("a models folder linked out of the checkout fails the gate, its files unread (review H18)", () => {
  const outside = mkdtempSync(join(tmpdir(), "designiq-outside-"));
  writeFileSync(join(outside, "other.bpmn"), "<definitions/>");
  const root = mkdtempSync(join(tmpdir(), "designiq-linked-"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  symlinkSync(outside, join(root, "processes"));
  const r = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /\[ERROR\] processes: the models folder/);
  assert.match(r.stdout + r.stderr, /leaves the repository through a symlink/);
  assert.doesNotMatch(r.stdout + r.stderr, /other\.bpmn/, "nothing outside is read");
});

// ── what a script and a CI annotation read (review L53) ───────────────────────

const INVALID = resolve(import.meta.dirname, "fixtures/invalid-content-repo");
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("--format json: one object with every finding and its rule id, the exit code as in text", () => {
  const r = run("--root", INVALID, "--format", "json");
  assert.equal(r.status, 1, r.stderr);
  const report = JSON.parse(r.stdout) as {
    ok: boolean;
    errors: number;
    warnings: number;
    checked: { processes: number };
    findings: { severity: string; ruleId: string; file: string; message: string }[];
  };
  assert.equal(report.ok, false);
  assert.equal(report.errors, report.findings.filter((f) => f.severity === "ERROR").length);
  assert.equal(report.checked.processes, 1);
  assert.ok(
    report.findings.some(
      (f) =>
        f.severity === "ERROR" &&
        f.ruleId === "bpmn/di" &&
        f.file === "processes/ship-order.bpmn" &&
        /Task_ship has no BPMNDI shape/.test(f.message),
    ),
    r.stdout,
  );
  const ok = run("--root", FIXTURE, "--format=json");
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal((JSON.parse(ok.stdout) as { ok: boolean }).ok, true);
});

test("--format json: a root that is no content repo still answers with one object", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-validate-json-"));
  const r = run("--root", dir, "--format", "json");
  assert.equal(r.status, 1);
  const report = JSON.parse(r.stdout) as { ok: boolean; findings: { ruleId: string }[] };
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.findings.map((f) => f.ruleId),
    ["content/not-a-content-repo"],
  );
});

test("--version prints the package's version, --help the usage; neither is taken for a model id", () => {
  const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")) as {
    version: string;
  };
  const v = run("--version");
  assert.equal(v.status, 0, v.stderr);
  assert.equal(v.stdout.trim(), version);
  const h = run("--help");
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /^Usage: designiq-validate /);
  assert.match(h.stdout, /--format json/);
  assert.doesNotMatch(h.stdout + h.stderr, /unknown model/);
});

test("an unknown option or format is wrong usage (exit 2), not a model id", () => {
  const r = run("--root", FIXTURE, "--strict");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown option '--strict'/);
  const f = run("--root", FIXTURE, "--format", "xml");
  assert.equal(f.status, 2);
  assert.match(f.stderr, /--format takes text or json, got 'xml'/);
});
