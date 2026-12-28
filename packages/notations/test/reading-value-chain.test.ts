/**
 * Value Chain's reading on its own (ADR 0011, S1): ValueChainSource, ValueChainView,
 * ValueChainOutline and ValueChainFindings called directly, as @miragon/value-chain-operations will
 * call them. Their output is held to goldens, which designIQ's dispatch gives too
 * (value-chain-golden.test.ts), for files the schema refuses as well: a reading shows what is there.
 * The refusals are held to exact objects besides. The test imports the reading set and node:* only
 * (rule reading-level-tests-import-nothing-of-designiq) and reads the files
 * reading-value-chain-inputs.ts declares, so the suite copies the two with the reading.
 * DESIGNIQ_READING_OUT=write rewrites the goldens.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ValueChainView } from "../reading/value-chain/derive.ts";
import { ValueChainSource } from "../reading/value-chain/extract.ts";
import {
  VALUE_CHAIN_FINDING_CODES,
  type ValueChainFinding,
  ValueChainFindings,
} from "../reading/value-chain/findings.ts";
import { ValueChainOutline } from "../reading/value-chain/outline.ts";
import { CASES, GOLDEN_DIR, GOLDENS, WITHOUT_GRAPH } from "./reading-value-chain-inputs.ts";

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

/** a Map (an outline's `holds`) as its entries: JSON would drop them */
const json = (value: unknown): string =>
  `${JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v), 2)}\n`;

test("Value Chain's reading, called directly, is its goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const outputs = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = new ValueChainSource(raw).graph();
    outputs.set(`${name}.graph.json`, json(graph));
    outputs.set(`${name}.view.json`, json(new ValueChainView(graph).derived()));
    outputs.set(`${name}.outline.json`, json(new ValueChainOutline(graph).model()));
    outputs.set(`${name}.findings.json`, json(new ValueChainFindings(raw).all()));
  }
  for (const [name, raw] of Object.entries(WITHOUT_GRAPH)) {
    outputs.set(`${name}.findings.json`, json(new ValueChainFindings(raw).all()));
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

test("a text that is no JSON, no lists or a list with null in it has no graph: reading it throws", () => {
  for (const [name, raw] of Object.entries(WITHOUT_GRAPH)) {
    const expected = name === "blank" || name === "no-json" ? SyntaxError : TypeError;
    assert.throws(() => new ValueChainSource(raw).graph(), expected, name);
  }
});

test("a graph without a name of its own, or with one that is no text, has the name null", () => {
  const graph = { notation: "value-chain", nodes: [], edges: [] };
  assert.equal(new ValueChainView(graph).derived().name, null, "no meta");
  assert.equal(new ValueChainView({ ...graph, meta: { name: 7 } }).derived().name, null, "a number");
});

/** a refusal of the schema model as a finding */
const refused = (message: string, path: ValueChainFinding["path"]): ValueChainFinding => ({
  severity: "ERROR",
  code: "document-unreadable",
  message,
  path,
});

test("a refusal of the schema model is an ERROR document-unreadable per issue, its own message and its path", () => {
  const bounds = { x: 0, y: 0, width: 160, height: 60 };
  const step = { id: "s_order", elementType: "step", name: "Order", bounds };
  const chain = (elements: readonly object[], connections: readonly object[] = []): string =>
    JSON.stringify({ schemaVersion: 1, meta: { name: "Chain" }, elements, connections });
  const findings = (raw: string): ValueChainFinding[] => new ValueChainFindings(raw).all();

  assert.deepEqual(findings(chain([step])), []);
  // the shape: every issue, in the order the schema finds them
  assert.deepEqual(findings(chain([{ ...step, name: 3, bounds: { ...bounds, x: "0" } }])), [
    refused("Invalid input: expected string, received number", ["elements", 0, "name"]),
    refused("Invalid input: expected number, received string", ["elements", 0, "bounds", "x"]),
  ]);
  // what the notation does not allow, once the shape is right
  const waypoints = [
    { x: 0, y: 0 },
    { x: 9, y: 0 },
  ];
  const lost = { id: "c_1", connectionType: "sequence", source: "s_order", target: "s_gone", waypoints };
  assert.deepEqual(findings(chain([step, step], [lost])), [
    refused('Duplicate id "s_order" in document.', ["elements", 1, "id"]),
    refused('Connection "c_1" references unknown element "s_gone".', ["connections", 0, "target"]),
  ]);
  // a version of the file this build does not know
  assert.deepEqual(findings('{"schemaVersion":2}'), [
    refused("Unsupported schemaVersion 2 (current: 1). Please update the tool.", ["schemaVersion"]),
  ]);
  // the document itself: its path is empty
  assert.deepEqual(findings("[]"), [refused("Invalid input: expected object, received array", [])]);
});

test("a text that is no JSON is one finding about the whole document, and nothing of the text is in it", () => {
  for (const raw of [WITHOUT_GRAPH.blank!, WITHOUT_GRAPH["no-json"]!, "s_secret", '{"name":"s_secret"']) {
    assert.deepEqual(new ValueChainFindings(raw).all(), [refused("not valid JSON", [])], raw);
  }
});

test("the finding codes follow the suite's grammar <subject>-<problem>", () => {
  assert.deepEqual(VALUE_CHAIN_FINDING_CODES, ["document-unreadable"]);
  for (const code of VALUE_CHAIN_FINDING_CODES) assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
