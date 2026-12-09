/**
 * The guard embeds what it cannot import (it has no dependencies, docs/local-designiq-design.md#guard-hook):
 * the notation registry's extensions and labels, the modeler tools' names, the
 * notations edit_model changes and the validator's sanitizing flag. This test holds
 * them to @designiq/notations, @designiq/mcp-kit/widgets,
 * @designiq/model-engines/engines and the validator's CLI, the name its reasons give the
 * server to src/domain/names.ts, and the guard to node: builtins and the syntax of Node 20.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { test } from "node:test";

import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { EDIT_NOTATIONS } from "@designiq/model-engines/engines";
import { NOTATIONS } from "@designiq/notations";
import { CLI_USAGE } from "@miragon/design-iq-validator";

import { SERVER_TITLE } from "../src/domain/names.ts";
import { GUARD, GUARD_NODE } from "./guard-harness.ts";

interface Tables {
  notations: Record<string, { label: string; extensions: string[]; openTool?: string }>;
  decisionTests: string;
  keyFile: string;
  validatorFlag: string;
  editNotations: string[];
  hints: Record<string, string>;
  serverTitle: string;
}

const tables = JSON.parse(execFileSync(GUARD_NODE, [GUARD, "--tables"], { encoding: "utf8" })) as Tables;
const source = readFileSync(GUARD, "utf8");

test("the guard knows every registered notation with the registry's extensions and label", () => {
  assert.deepEqual(Object.keys(tables.notations).sort(), NOTATIONS.map((n) => n.id).sort());
  for (const n of NOTATIONS) {
    const embedded = tables.notations[n.id]!;
    assert.deepEqual(embedded.extensions, n.extensions, `${n.id}: extensions`);
    assert.equal(embedded.label, n.label, `${n.id}: label`);
  }
});

test("the validator flag the guard lets through is one the validator's CLI takes", () => {
  assert.match(tables.validatorFlag, /^--[a-z-]+$/);
  assert.ok(CLI_USAGE.includes(`[${tables.validatorFlag}]`), `the validator's usage names ${tables.validatorFlag}`);
});

test("the guard names the open_* tool of every modeler widget, and none for a notation without one", () => {
  const tools = new Map(MCP_APP_WIDGETS.map((w) => [w.notation, w.tool]));
  for (const n of NOTATIONS) assert.equal(tables.notations[n.id]!.openTool, tools.get(n.id), `${n.id}: open tool`);
});

test("the guard's EDIT_NOTATIONS is the registry's, and its deny hint sends exactly those to edit_model", () => {
  assert.deepEqual(tables.editNotations, [...EDIT_NOTATIONS]);
  for (const n of NOTATIONS) {
    const hint = tables.hints[n.id] ?? "";
    assert.ok(hint.startsWith("Use "), `${n.id}: a hint`);
    assert.equal(hint.includes("change it with edit_model"), EDIT_NOTATIONS.includes(n.id), `${n.id}: edit_model`);
  }
  assert.ok(tables.hints["decision-tests"]?.includes("run_decision_tests"), "decision tests: their own hint");
});

test("the guard's reasons name the server as the user sees it, the server's title", () => {
  assert.equal(tables.serverTitle, SERVER_TITLE);
  assert.ok(tables.hints.bpmn?.startsWith(`Use the ${SERVER_TITLE} tools: `), "a deny hint names it");
});

test("a decision's tests are the <stem>.tests.yaml the decisions package reads", () => {
  assert.equal(tables.decisionTests, ".tests.yaml");
});

test("the guard loads node: builtins only", () => {
  const specifiers = [
    ...source.matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g),
  ].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
  assert.ok(specifiers.length > 0, "the guard loads something");
  for (const s of specifiers) {
    assert.ok(s.startsWith("node:") && builtinModules.includes(s.slice(5)), `${s} is a node: builtin`);
  }
  // a require of a computed name could load anything
  assert.equal(
    [...source.matchAll(/\brequire\s*\(/g)].length,
    [...source.matchAll(/\brequire\s*\(\s*["']node:[^"']+["']\s*\)/g)].length,
    "every require names its builtin",
  );
});

test("the guard requires its builtins: an import of one builds the module's facade at every start", () => {
  // the facades of node:process, node:fs and node:path took about 6 ms of every guard run, and
  // Claude Code starts the guard before every matching tool call (guard-latency.test.ts)
  const imports = [...source.matchAll(/^import\b[^;]*?\bfrom\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["node:module"], "createRequire is the guard's one import");
  assert.match(source, /^const require = createRequire\(import\.meta\.url\);$/m);
});

test("the guard uses nothing newer than Node 20", () => {
  // the APIs a later Node added that are easy to reach for; a run on Node 20
  // itself (DESIGNIQ_GUARD_NODE) is the full check
  for (const api of [
    "RegExp.escape",
    "Array.fromAsync",
    "Promise.withResolvers",
    "Object.groupBy",
    "Map.groupBy",
    "import.meta.dirname",
    "import.meta.filename",
    "process.getBuiltinModule",
    "URL.parse",
  ]) {
    assert.ok(!source.includes(api), `${api} needs a later Node than 20`);
  }
});
