/**
 * Context Map's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped
 * conference map and the lenient inputs of extract-characterization-nonbpmn.test.ts (a document
 * without its containers, a context without an id, a relationship without one, and parseable
 * JSON that is no object). extract-characterization and derive-view pin parts of these; the
 * goldens hold the whole output, so a move of the reading cannot change a byte unnoticed. The
 * inputs and the goldens are the ones reading-context-map.test.ts holds the reading to when it
 * calls it directly (reading-context-map-inputs.ts).
 *
 * One golden per case and output in test/fixtures/reading-out/context-map/,
 * `<case>.graph.json` and `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line
 * break: DESIGNIQ_READING_OUT=write rewrites them. They carry no notation extension, so the
 * outline sweeps of apps/local (outline-leak, outline-ids) pass them by, and prettier leaves
 * them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { CASES, GOLDEN_DIR } from "./reading-context-map-inputs.ts";

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Context Map's graph and view are their goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("maps/x.cm.json", raw);
    assert.ok(graph, `${name}: a graph`);
    expected.set(`${name}.graph.json`, json(graph));
    expected.set(`${name}.view.json`, json(deriveView(graph)));
  }
  // the folder holds the reading-level tests' outline goldens too (reading-context-map.test.ts)
  const own = (name: string): boolean => name.endsWith(".graph.json") || name.endsWith(".view.json");
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const name of readdirSync(GOLDEN_DIR).filter(own)) rmSync(join(GOLDEN_DIR, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(
    readdirSync(GOLDEN_DIR).filter(own).sort(),
    [...expected.keys()].sort(),
    "one golden per case and output",
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});
