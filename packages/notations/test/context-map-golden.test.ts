/**
 * Context Map's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped
 * conference map and the lenient inputs of extract-characterization-nonbpmn.test.ts (a document
 * without its containers, a context without an id, a relationship without one, and parseable
 * JSON that is no object). extract-characterization and derive-view pin parts of these; the
 * goldens hold the whole output, so a move of the reading cannot change a byte unnoticed.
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
import { fileURLToPath } from "node:url";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

/** the inputs, by case name */
const CASES: Readonly<Record<string, string>> = {
  conference: fixture("conference.cm.json"),
  lenient: JSON.stringify({
    title: 7,
    contexts: [
      { id: "a", label: "A" },
      { label: "no id" },
      null,
      { id: "b", label: "B", subdomainType: "weird", team: "", position: { x: "1" } },
    ],
    relationships: [
      { from: "a", to: "b", pattern: "partnership", upstreamRoles: ["OHS", 3] },
      { id: "r2", from: "a", to: "ghost", pattern: "separate-ways", implementationTechnology: "gRPC" },
      "junk",
    ],
  }),
  array: "[]",
  string: '"text"',
  null: "null",
  number: "42",
};

// a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
const GOLDEN = fileURLToPath(new URL("./fixtures/reading-out/context-map/", import.meta.url));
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
  if (WRITE) {
    mkdirSync(GOLDEN, { recursive: true });
    for (const name of readdirSync(GOLDEN)) rmSync(join(GOLDEN, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN).sort(), [...expected.keys()].sort(), "one golden per case and output");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});
