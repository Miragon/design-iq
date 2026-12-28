/**
 * Team Topology's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it, for the shipped topologies,
 * a new one, files of older versions, interactions on, beside and between teams, teams drawn around
 * others, and files that are wrong in every field, type and id. The reading itself
 * (reading/team-topology/) has goldens of its own under the suite's notation id
 * (reading-team-topology.test.ts, whose cases these are); the dispatch gives designIQ's id back and
 * changes nothing else. These goldens are the answers from before the reading moved into classes, so
 * neither that step nor the one to the suite can change a byte unnoticed. extract-characterization
 * and derive-view pin parts of them, team-topology.test.ts the rule of the ends on its own, and the
 * validator's team-topology-findings.test.ts the findings. The view names neither `between` nor
 * `provider`, so what the ends are shows in the graphs alone. A text without a graph throws through
 * the dispatch. The last tests hold what the reading brings along: designIQ's web client (in lazy
 * chunks) and the published MCP server load both modules.
 *
 * One golden per case and output in test/fixtures/dispatch-out/team-topology/, `<case>.graph.json`
 * and `<case>.view.json`, written as JSON.stringify(x, null, 2) and a line break:
 * DESIGNIQ_READING_OUT=write rewrites them. They carry no notation extension, and prettier leaves
 * them alone (.prettierignore).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { TeamTopologySource, TeamTopologyView } from "../reading/team-topology/index.ts";
import { loadedBy } from "./loaded-by.ts";
import { CASES as READING_CASES, WITHOUT_GRAPH } from "./reading-team-topology-inputs.ts";

const shipped = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** the topologies, by case name: the reading's own, and one of the validator's */
const CASES: Readonly<Record<string, string>> = {
  ...READING_CASES,
  // the reading's corridor, its three interactions seated
  "content-repo": shipped("../../validator/test/fixtures/content-repo/landscape/team-topology.tt"),
};

/** what designIQ's dispatch answers; a path, not the URL's pathname: on Windows that is "/D:/..." */
const GOLDEN_DIR = fileURLToPath(new URL("fixtures/dispatch-out/team-topology/", import.meta.url));

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Team Topology's graph and view are their goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const expected = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("teams/x.tt", raw);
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
    const graph = new TeamTopologySource(raw).graph();
    for (const [file, direct] of [
      [`${name}.graph.json`, json(graph)],
      [`${name}.view.json`, json(new TeamTopologyView(graph).derived())],
    ] as const) {
      const ours = direct.replace('"notation": "team-topologies"', '"notation": "team-topology"');
      assert.notEqual(ours, direct, `${file}: the reading answers with the suite's id`);
      assert.equal(readFileSync(join(GOLDEN_DIR, file), "utf8"), ours, file);
    }
  }
});

test("the notation's id and its second extension read as the first does", () => {
  const golden = readFileSync(join(GOLDEN_DIR, "sample.graph.json"), "utf8");
  for (const notationOrPath of ["team-topology", "teams/x.ttm.json"])
    assert.equal(json(extractModelGraph(notationOrPath, CASES["sample"]!)), golden, notationOrPath);
});

test("a text without a graph throws through designIQ's dispatch too", () => {
  for (const [name, [raw, expected]] of Object.entries(WITHOUT_GRAPH)) {
    assert.throws(() => extractModelGraph("teams/x.tt", raw), expected, name);
  }
});

test("a graph without a title, or with one that is no text, has the name null; a node without extras has no text for them", () => {
  const graph = { notation: "team-topology", nodes: [], edges: [] };
  assert.equal(deriveView(graph)?.name, null, "no meta");
  assert.equal(deriveView({ ...graph, meta: { title: 7 } })?.name, null, "a number");
  const nodes = ["annotation", "flow", "interaction", "platform"].map((type) => ({ id: type, type }));
  assert.deepEqual(deriveView({ ...graph, nodes })?.detail, {
    teams: [{ id: "platform", label: null, type: "platform", description: null }],
    interactions: [{ id: "interaction", label: null, mode: null }],
    flows: [{ id: "flow", label: null }],
    annotations: [{ id: "annotation", text: null, attachedTo: null }],
  });
});

test("extract.ts and derive.ts read a Team Topology without its schema model", () => {
  // extract.ts loads zod with other notations' schema models, derive.ts none (context-map-golden.test.ts). The
  // package's two entries of today, not the package: the rule of the ends moves into it (ADR 0011, decision 6)
  const heavy = /\/@miragon\/team-topologies-schema-model\/dist\/(notation\/)?index\.js$/;
  for (const entry of ["", "/notation"])
    assert.match(import.meta.resolve(`@miragon/team-topologies-schema-model${entry}`), heavy, "what is looked for");
  for (const module of ["../derive.ts", "../extract.ts"]) {
    assert.deepEqual(
      loadedBy(new URL(module, import.meta.url)).filter((url) => heavy.test(url)),
      [],
      module,
    );
  }
});

test("extract.ts and derive.ts read a Team Topology with its reading, whose findings alone load the schema model", () => {
  const reading = /\/packages\/notations\/reading\/team-topology\/index\.ts$/;
  for (const module of ["../derive.ts", "../extract.ts"]) {
    assert.ok(
      loadedBy(new URL(module, import.meta.url)).some((url) => reading.test(url)),
      `${module} reads with the reading's index`,
    );
  }
  assert.ok(
    loadedBy(new URL("../reading/team-topology/findings.ts", import.meta.url)).some((url) =>
      url.includes("/@miragon/team-topologies-schema-model/"),
    ),
    "findings.ts",
  );
});
