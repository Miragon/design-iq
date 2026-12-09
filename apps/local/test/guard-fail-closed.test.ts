/**
 * The guard fails closed (docs/local-designiq-design.md#guard-hook): Claude Code runs the
 * tool anyway when a hook crashes or exits with any code but 2, so an internal error
 * inside a content repository must deny with exit 2, and outside one it allows. CI
 * forces the error with DESIGNIQ_GUARD_FORCE_ERROR.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { contentRepo, fixture, type GuardRun, hookInput, runGuard } from "./guard-harness.ts";

const repo = contentRepo("designiq-guard-fail-");
const model = join(repo.root, "processes", "order.bpmn");
const outside = fixture("designiq-guard-fail-outside-", { "notes.txt": "plain\n" });
const FORCE = { DESIGNIQ_GUARD_FORCE_ERROR: "1" };

function deniedByExit(r: GuardRun, what: string): void {
  assert.ok(r.code === 2, `${what}: exit 2`);
  assert.ok(r.stderr.includes("designIQ"), `${what}: the reason on stderr names designIQ`);
  assert.ok(r.stderr.includes("Use the Miragon Design tools"), `${what}: the server by the name the user sees`);
  assert.ok(r.stdout.trim() === "", `${what}: nothing on stdout`);
  assert.ok(!repo.canaries.some((c) => r.stderr.includes(c)), `${what}: no file text on stderr`);
}

function allowed(r: GuardRun, what: string): void {
  assert.ok(r.code === 0 && r.stdout.trim() === "" && r.stderr.trim() === "", `${what}: exit 0, no decision`);
}

test("a forced internal error still denies a Read of a model file", () => {
  deniedByExit(runGuard(hookInput("Read", { file_path: model }, repo.root), { env: FORCE }), "forced: Read order.bpmn");
});

test("a forced internal error denies any call made in a content repository or on a path in one", () => {
  const readme = join(repo.root, "README.md");
  deniedByExit(runGuard(hookInput("Read", { file_path: readme }, repo.root), { env: FORCE }), "forced: Read README");
  deniedByExit(
    runGuard(hookInput("Bash", { command: "ls" }, repo.root), { env: FORCE }),
    "forced: Bash ls in the repo",
  );
  deniedByExit(
    runGuard(hookInput("Read", { file_path: model }, outside.root), { env: FORCE }),
    "forced: Read order.bpmn from outside",
  );
  deniedByExit(
    runGuard(hookInput("Bash", { command: "ls" }, outside.root), { env: { ...FORCE, CLAUDE_PROJECT_DIR: repo.root } }),
    "forced: the project folder is a content repository",
  );
});

test("a forced internal error in a folder above a content repository denies", () => {
  const above = join(repo.root, "..");
  deniedByExit(runGuard(hookInput("Bash", { command: "ls" }, above), { env: FORCE }), "forced: Bash ls above the repo");
});

test("a forced internal error outside any content repository allows", () => {
  const notes = join(outside.root, "notes.txt");
  allowed(runGuard(hookInput("Read", { file_path: notes }, outside.root), { env: FORCE }), "forced: Read notes.txt");
  allowed(runGuard(hookInput("Bash", { command: "ls" }, outside.root), { env: FORCE }), "forced: Bash ls");
});

test("input the guard cannot read denies inside a content repository and allows outside", () => {
  deniedByExit(runGuard("{not json", { cwd: repo.root }), "malformed input in the repo");
  deniedByExit(runGuard("", { cwd: repo.root }), "empty input in the repo");
  deniedByExit(runGuard("[1, 2]", { cwd: join(repo.root, "src") }), "an array from a subfolder of the repo");
  allowed(runGuard("{not json", { cwd: outside.root }), "malformed input outside");
  allowed(runGuard("", { cwd: outside.root }), "empty input outside");
});
