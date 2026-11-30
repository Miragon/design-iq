/**
 * A BPMN or DMN file that XMLValidator passes and the parser then refuses
 * (review L24, L13): a DOCTYPE declaring an external entity, a comment left
 * open at the end. Each is an ERROR of its own file, the `<notation>/xml` rule,
 * never an exception: checkModel (the Live Host's save gate, which answers
 * 422 for it) returns it, and a CLI run reports it beside the findings of
 * every other file. No external entity is resolved by any reader here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { checkBpmnXml, checkDmnXml, checkModel } from "../src/validate.ts";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const EXAMPLE = resolve(import.meta.dirname, "../../../process-documentation/processes");
const BPMN = readFileSync(join(EXAMPLE, "order-to-cash.bpmn"), "utf8");
const DMN = readFileSync(join(EXAMPLE, "credit-limit-check.dmn"), "utf8");

/** a secret the external entity names: never read into any finding */
const SECRET = mkdtempSync(join(tmpdir(), "designiq-xxe-"));
writeFileSync(join(SECRET, "secret.txt"), "the-secret-value");

const doctype = (xml: string): string =>
  xml.replace(
    /^(<\?xml[^>]*\?>\s*)?/,
    `$1<!DOCTYPE definitions [ <!ENTITY leak SYSTEM "file://${join(SECRET, "secret.txt")}"> ]>\n`,
  );
const unclosed = (xml: string): string => `${xml}\n<!-- left open`;

test("an external entity is an ERROR <notation>/xml, nothing of it is read", () => {
  const bpmn = checkModel(doctype(BPMN).replace('name="', 'name="&leak; '), { path: "processes/a.bpmn" });
  assert.deepEqual(
    bpmn?.map((f) => [f.severity, f.ruleId, f.message]),
    [
      [
        "ERROR",
        "bpmn/xml",
        "the XML cannot be read: External entities are not supported (a BPMN model needs no DOCTYPE)",
      ],
    ],
  );
  const dmn = checkModel(doctype(DMN), { path: "processes/d.dmn" });
  assert.deepEqual(
    dmn?.map((f) => [f.ruleId, f.message]),
    [["dmn/xml", "the XML cannot be read: External entities are not supported (a DMN model needs no DOCTYPE)"]],
  );
  assert.doesNotMatch(JSON.stringify([bpmn, dmn]), /the-secret-value/);
});

test("a comment left open is an ERROR <notation>/xml, from the checkers and the dispatch alike", () => {
  for (const [findings, rule] of [
    [checkBpmnXml(unclosed(BPMN)).findings, "bpmn/xml"],
    [checkDmnXml(unclosed(DMN)).findings, "dmn/xml"],
    [checkModel(unclosed(BPMN), { path: "a.bpmn", modelIds: new Map() }) ?? [], "bpmn/xml"],
  ] as const) {
    assert.deepEqual(
      findings.map((f) => [f.severity, f.ruleId, f.message]),
      [["ERROR", rule, "the XML cannot be read: Comment is not closed."]],
    );
  }
});

test("the CLI reports such a file and every other file's findings, without a stack trace", () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-unreadable-"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "processes/a-doctype.bpmn"), doctype(BPMN));
  writeFileSync(join(root, "processes/b-comment.bpmn"), unclosed(BPMN.replaceAll("order-to-cash", "b")));
  writeFileSync(join(root, "processes/c-doctype.dmn"), doctype(DMN));
  // a file after them with an error of its own: it must still be reported
  writeFileSync(
    join(root, "processes/d-twice.bpmn"),
    BPMN.replace('<bpmn:endEvent id="', '<bpmn:task id="Task_check_credit"/><bpmn:endEvent id="'),
  );
  for (const extra of [[], ["--decisions"]]) {
    const run = spawnSync(process.execPath, [CLI, "--root", root, ...extra], { encoding: "utf8" });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.doesNotMatch(run.stderr, /\bat \S+:\d+:\d+/, "no stack trace");
    assert.match(run.stdout, /^\[ERROR\] processes\/a-doctype\.bpmn: the XML cannot be read: External entities/m);
    assert.match(run.stdout, /^\[ERROR\] processes\/b-comment\.bpmn: the XML cannot be read: Comment is not closed\./m);
    assert.match(run.stdout, /^\[ERROR\] processes\/c-doctype\.dmn: the XML cannot be read: External entities/m);
    assert.match(run.stdout, /^\[ERROR\] processes\/d-twice\.bpmn: id 'Task_check_credit' is used by 2 elements/m);
    assert.match(run.stdout, /^\d+ error\(s\), \d+ warning\(s\) — FAIL \(3 process\(es\), 1 decision\(s\) checked/m);
  }
});
