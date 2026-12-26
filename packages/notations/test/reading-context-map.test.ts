/**
 * Context Map's reading on its own (ADR 0011, S1): ContextMapSource, ContextMapView,
 * ContextMapOutline and ContextMapFindings called directly, as @miragon/context-maps-operations will
 * call them, in the suite's notation id. Their output is held to goldens (designIQ's dispatch to the
 * same ones in designIQ's id, context-map-golden.test.ts) and to the NotationOutline designIQ local drew before the outline
 * moved here (apps/local/test/fixtures/outline-out/context-map/<map>.model.json, copied byte for
 * byte as <map>.outline.json); the findings to exact objects. The test imports the reading set and
 * node:* only (rule reading-level-tests-import-nothing-of-designiq) and reads the files
 * reading-context-map-inputs.ts declares, so the suite copies the two with the reading.
 * DESIGNIQ_READING_OUT=write rewrites the goldens.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ContextMapView } from "../reading/context-map/derive.ts";
import { ContextMapSource } from "../reading/context-map/extract.ts";
import {
  CONTEXT_MAP_FINDING_CODES,
  type ContextMapFinding,
  ContextMapFindings,
} from "../reading/context-map/findings.ts";
import { ContextMapOutline } from "../reading/context-map/outline.ts";
import { CASES, GOLDEN_DIR, GOLDENS, OUTLINE_CASES } from "./reading-context-map-inputs.ts";

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Context Map's reading, called directly, is its goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const outputs = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = new ContextMapSource(raw).graph();
    outputs.set(`${name}.graph.json`, json(graph));
    outputs.set(`${name}.view.json`, json(new ContextMapView(graph).derived()));
  }
  for (const [name, raw] of Object.entries(OUTLINE_CASES)) {
    outputs.set(`${name}.outline.json`, json(new ContextMapOutline(new ContextMapSource(raw).graph()).model()));
  }
  assert.deepEqual([...outputs.keys()].sort(), [...GOLDENS].sort(), "an output per declared golden");
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const [name, text] of outputs) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...GOLDENS].sort(), "the declared goldens, no other");
  for (const [name, text] of outputs) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

/** a context of the size and place the canvas draws it at */
const context = (id: string, x: number, extra: object = {}): object => ({
  id,
  label: id.toUpperCase(),
  position: { x, y: 0 },
  size: { width: 200, height: 110 },
  ...extra,
});

test("a refusal of the schema model is an ERROR document-unreadable per issue, its own message and its path", () => {
  const twoIssues = JSON.stringify({
    version: 1,
    contexts: [{ ...context("a", 0), label: 3, position: { x: "0", y: 0 } }],
    relationships: [],
  });
  assert.deepEqual(new ContextMapFindings(twoIssues).all(), [
    {
      severity: "ERROR",
      code: "document-unreadable",
      message: "Invalid input: expected string, received number",
      path: ["contexts", 0, "label"],
    },
    {
      severity: "ERROR",
      code: "document-unreadable",
      message: "Invalid input: expected number, received string",
      path: ["contexts", 0, "position", "x"],
    },
  ]);
  // a repeated id: the canvas cannot draw it, so the schema model refuses it
  const repeated = JSON.stringify({ version: 1, contexts: [context("a", 0), context("a", 300)], relationships: [] });
  assert.deepEqual(new ContextMapFindings(repeated).all(), [
    {
      severity: "ERROR",
      code: "document-unreadable",
      message: 'duplicate id "a"; ids must be unique across contexts and relationships',
      path: ["contexts", 1, "id"],
    },
  ]);
  // the document itself: its path is empty
  assert.deepEqual(new ContextMapFindings("[]").all(), [
    { severity: "ERROR", code: "document-unreadable", message: "expected an object, got a list", path: [] },
  ]);
  // a text that is no JSON is refused as a whole; the parser's words differ between Node versions
  const [notJson, ...more] = new ContextMapFindings('{ "contexts": [ { "id": } ] }').all();
  assert.deepEqual(more, []);
  const { message, ...rest } = notJson!;
  assert.deepEqual(rest, { severity: "ERROR", code: "document-unreadable", path: [] });
  assert.match(message, /JSON/);
});

test("the strategic-DDD rules are WARNs whose code is the schema model's rule name, the rule errors first", () => {
  const map = JSON.stringify({
    version: 1,
    contexts: [context("a", 0), context("b", 300)],
    relationships: [
      { id: "r1", from: "a", to: "b", pattern: "customer-supplier", downstreamRoles: ["ACL"] },
      { id: "r2", from: "a", to: "ghost", pattern: "partnership" },
    ],
  });
  const expected: ContextMapFinding[] = [
    // one of the rules' errors: the canvas opens the map all the same
    {
      severity: "WARN",
      code: "endpoints-on-map",
      message: 'References unknown context "ghost".',
      relationshipId: "r2",
    },
    // one of the rules' warnings
    {
      severity: "WARN",
      code: "protect-or-cooperate",
      message:
        "An ACL in a customer-supplier relationship may be unnecessary; the supplier should align with the customer.",
      relationshipId: "r1",
    },
  ];
  assert.deepEqual(new ContextMapFindings(map).all(), expected);
  // the shipped example keeps every rule
  assert.deepEqual(new ContextMapFindings(CASES.conference!).all(), []);
});

test("the codes the reading gives a finding itself follow the suite's grammar <subject>-<problem>", () => {
  assert.deepEqual(CONTEXT_MAP_FINDING_CODES, ["document-unreadable"]);
  for (const code of CONTEXT_MAP_FINDING_CODES) assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
