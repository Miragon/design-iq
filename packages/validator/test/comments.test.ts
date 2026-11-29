/**
 * The comments of a BPMN or DMN file (review L25): bpmn-js and dmn-js keep
 * none, so the first edit on the canvas writes the file back without them.
 * They are no part of the model, so they lock no canvas (live-client's
 * xmlLosses leaves them out); a WARN says where they are before the canvas
 * drops them, in the editor's Problems and in a save's warnings. A `<!--` in a
 * CDATA section or a processing instruction is no comment.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { checkModel } from "../src/validate.ts";

const EXAMPLE = resolve(import.meta.dirname, "../../../process-documentation/processes");
const BPMN = readFileSync(join(EXAMPLE, "order-to-cash.bpmn"), "utf8");
const DMN = readFileSync(join(EXAMPLE, "credit-limit-check.dmn"), "utf8");

const comments = (raw: string, path: string) =>
  (checkModel(raw, { path }) ?? [])
    .filter((f) => f.ruleId.endsWith("/comment"))
    .map((f) => [f.severity, f.ruleId, f.message]);

test("a comment in a BPMN model is a WARN that names its line", () => {
  const raw = BPMN.replace("<bpmn:process ", "<!-- owner: finance -->\n<bpmn:process ");
  const line = raw.split("\n").findIndex((l) => l.includes("owner: finance")) + 1;
  assert.deepEqual(comments(raw, "a.bpmn"), [
    [
      "WARN",
      "bpmn/comment",
      `an XML comment (line ${line}): the visual editor keeps no comment and drops it with its next save. ` +
        "Keep a note in a documentation or a text annotation instead",
    ],
  ]);
});

test("comments in a DMN model are counted, the first three lines named", () => {
  const raw = DMN.replace("</definitions>", "<!-- a --><!-- b -->\n<!-- c -->\n<!-- d -->\n</definitions>");
  const [finding] = comments(raw, "d.dmn");
  assert.equal(finding?.[1], "dmn/comment");
  assert.match(
    String(finding?.[2]),
    /^4 XML comments \(lines (\d+), \1, (\d+), …\): .+ drops them .+ a description or a text annotation instead$/,
  );
});

test("a <!-- in CDATA or a processing instruction is no comment, nor is a model without one", () => {
  assert.deepEqual(comments(BPMN, "a.bpmn"), []);
  assert.deepEqual(comments(DMN, "d.dmn"), []);
  const cdata = BPMN.replace(
    /(<bpmn:process [^>]*>)/,
    "$1<bpmn:documentation><![CDATA[ <!-- not a comment --> ]]></bpmn:documentation><?designer <!-- nor this ?>",
  );
  assert.deepEqual(comments(cdata, "a.bpmn"), []);
});
