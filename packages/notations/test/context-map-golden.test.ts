/**
 * Context Map's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped
 * conference map and the lenient inputs of extract-characterization-nonbpmn.test.ts (a document
 * without its containers, a context without an id, a relationship without one, and parseable
 * JSON that is no object). extract-characterization and derive-view pin parts of these; the
 * goldens hold the whole output, so a release of the reading's package
 * (@miragon/context-maps-operations) cannot change a byte unnoticed. The package's own tests hold
 * the reading's answers to these inputs; they differ from the goldens here in the notation id
 * alone, the suite's there and designIQ's here (ADR 0011, decision 7), which the second test holds
 * on the package itself. The third holds what the package brings along: designIQ's web client
 * loads derive.ts in its first chunk.
 *
 * One golden per case and output in test/fixtures/dispatch-out/context-map/,
 * `<case>.graph.json` and `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line
 * break: DESIGNIQ_READING_OUT=write rewrites them. They carry no notation extension, so the
 * outline sweeps of apps/local (outline-leak, outline-ids) pass them by, and prettier leaves
 * them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ContextMapSource, ContextMapView } from "@miragon/context-maps-operations/reading";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";

/** the inputs, by case name */
const CASES: Readonly<Record<string, string>> = {
  conference: readFileSync(new URL("fixtures/conference.cm.json", import.meta.url), "utf8"),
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

/** what designIQ's dispatch answers */
const GOLDEN_DIR = fileURLToPath(new URL("fixtures/dispatch-out/context-map/", import.meta.url));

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
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const name of readdirSync(GOLDEN_DIR)) rmSync(join(GOLDEN_DIR, name));
    for (const [name, text] of expected) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...expected.keys()].sort(), "one golden per case and output");
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

test("the dispatch changes the notation id of the reading's answer and nothing else", () => {
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = new ContextMapSource(raw).graph();
    for (const [file, direct] of [
      [`${name}.graph.json`, json(graph)],
      [`${name}.view.json`, json(new ContextMapView(graph).derived())],
    ] as const) {
      const ours = direct.replace('"notation": "context-maps"', '"notation": "context-map"');
      assert.notEqual(ours, direct, `${file}: the reading answers with the suite's id`);
      assert.equal(readFileSync(join(GOLDEN_DIR, file), "utf8"), ours, file);
    }
  }
});

/** what importing a module of this package in a fresh process loads, as file URLs */
function loadedBy(module: string): string[] {
  const code = `
    import { registerHooks } from "node:module";
    const seen = new Set();
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        seen.add(resolved.url);
        return resolved;
      },
    });
    await import(${JSON.stringify(new URL(module, import.meta.url).href)});
    process.stdout.write(JSON.stringify([...seen]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval", code], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as string[];
}

test("reading a Context Map loads neither its schema model nor its engine, and derive.ts no zod", () => {
  // derive.ts is in the web client's first chunk (rule notations-index-and-derive-stay-browser-safe), extract.ts in
  // its editors' and in the MCP server's dist; extract.ts loads other notations' schema models, with their zod
  const reading = /\/@miragon\/context-maps-operations\/dist\/reading\.js$/;
  const engine = /\/@miragon\/(context-maps-operations\/dist\/index\.js$|context-maps-schema-model\/)/;
  for (const module of ["../derive.ts", "../extract.ts"]) {
    const loaded = loadedBy(module);
    assert.ok(
      loaded.some((url) => reading.test(url)),
      `${module} reads with the package's ./reading`,
    );
    assert.deepEqual(
      loaded.filter((url) => engine.test(url)),
      [],
      module,
    );
  }
  const heavy = /\/node_modules\/(zod|@miragon\/[^/]+-schema-model)\//;
  assert.deepEqual(
    loadedBy("../derive.ts").filter((url) => heavy.test(url)),
    [],
    "../derive.ts",
  );
});
