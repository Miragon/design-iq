/**
 * Regression: the published bin must actually validate when invoked through a
 * SYMLINK (npx / pnpm bin shims). The old entry guard compared import.meta.url
 * (realpathed by Node) against argv[1] (the symlink path) and silently exited 0
 * without checking anything — a false green on a quality gate.
 */
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { sanitizedFinding } from "../src/validate.ts";
import { tempDir } from "./temp-dir.ts";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const FIXTURE = resolve(import.meta.dirname, "fixtures/content-repo");

test("bin run through a symlink validates for real (exit 0 AND real output)", () => {
  const dir = tempDir("designiq-validate-");
  const link = join(dir, "designiq-validate");
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, "--root", FIXTURE], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // the actual regression guard: the old bug exited 0 with EMPTY output
  assert.match(r.stdout, /\d+ process\(es\)/);
  assert.doesNotMatch(r.stdout, /0 process\(es\)/);
});

test("bin fails loudly on a non-content root", () => {
  const dir = tempDir("designiq-validate-empty-");
  const r = spawnSync(process.execPath, [CLI, "--root", dir], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no designiq\.yml \(or legacy bpmiq\.yml\) at the root/); // legacy-name-ok: pins the legacy wording
});

test("a models folder linked out of the checkout fails the gate, its files unread (review H18)", () => {
  const outside = tempDir("designiq-outside-");
  writeFileSync(join(outside, "other.bpmn"), "<definitions/>");
  const root = tempDir("designiq-linked-");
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
  const dir = tempDir("designiq-validate-json-");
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

// ── --sanitize: what an AI assistant's tools may print (apps/local's guard allows the flag) ──

/** a content repo whose broken files make parsers quote them: the canary is in their text */
function quotingRepo(canary: string): string {
  const root = tempDir("designiq-validate-sanitize-");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  writeFileSync(join(root, "processes/domains.cm.json"), `{"contexts": [${canary}\n`);
  writeFileSync(join(root, "processes/teams.tt"), `{\n  "teams": ["${canary}",\n`);
  return root;
}

test("--sanitize prints severity, file, line and rule id, never a message; the summary and exit code stay", () => {
  // short: Node quotes about ten characters around the token it cannot read
  const canary = `Dq${randomBytes(3).toString("hex")}`;
  const root = quotingRepo(canary);
  const plain = run("--root", root);
  const sanitized = run("--root", root, "--sanitize");
  assert.ok((plain.stdout + plain.stderr).includes(canary), "without the flag a parser quotes the file");
  assert.ok(!(sanitized.stdout + sanitized.stderr).includes(canary), "with it, nothing of the file is printed");
  assert.equal(sanitized.status, plain.status);
  const lines = sanitized.stdout.trim().split("\n");
  const summary = (out: string) => out.trim().split("\n").at(-1);
  assert.equal(summary(sanitized.stdout), summary(plain.stdout), "the summary is unchanged");
  const findings = lines.filter((l) => l.startsWith("["));
  assert.equal(findings.length, plain.stdout.split("\n").filter((l) => l.startsWith("[")).length);
  for (const line of findings) {
    assert.match(line, /^\[(ERROR|WARN)\] processes\/\S+( line \d+)?: [a-z0-9-]+\/[a-z0-9-]+$/, line);
  }

  const invalid = run("--root", INVALID, "--sanitize");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^\[ERROR\] processes\/ship-order\.bpmn: bpmn\/di$/m);
  assert.doesNotMatch(invalid.stdout, /Task_ship/, "not even an element id of the message");
  const ok = run("--root", FIXTURE, "--sanitize");
  assert.equal(ok.status, 0, ok.stderr);
});

test("--sanitize with --format json: findings without a message key", () => {
  const canary = `Dq${randomBytes(3).toString("hex")}`;
  const r = run("--root", quotingRepo(canary), "--format", "json", "--sanitize");
  assert.ok(!r.stdout.includes(canary));
  const report = JSON.parse(r.stdout) as { ok: boolean; errors: number; findings: Record<string, unknown>[] };
  assert.ok(report.findings.length > 0);
  for (const f of report.findings) {
    assert.deepEqual(
      Object.keys(f).filter((k) => !["severity", "ruleId", "file", "line"].includes(k)),
      [],
    );
  }
  assert.equal(report.errors, report.findings.filter((f) => f.severity === "ERROR").length);
});

test("sanitizedFinding keeps a line number its message names and nothing else of it", () => {
  const f = (message: string, ruleId = "wardley/parse") =>
    sanitizedFinding({ severity: "WARN", ruleId, file: "processes/map.owm", message });
  assert.deepEqual(f("line 2: names an element that is not on the map"), {
    severity: "WARN",
    ruleId: "wardley/parse",
    file: "processes/map.owm",
    line: 2,
  });
  assert.equal(f("XML comments (lines 3, 7): x").line, 3);
  assert.equal(f("Unexpected token, Line: 9").line, 9);
  assert.equal(f("no number here").line, undefined);
  assert.equal(f("x", "not a rule id: quoted text").ruleId, "unknown/rule");
});
