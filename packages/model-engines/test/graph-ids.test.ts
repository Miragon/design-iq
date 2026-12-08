/**
 * The ids of a text's model graph (src/core/graph-ids.ts graphIdsOf): its nodes'
 * and its edges' ids in the graph's order and its notation, the ids a host keeps
 * in a finding it sanitizes (designIQ local's outline ids are made of them), or
 * undefined for a text its notation's extractor does not read and a path of no
 * notation with one. The change worker reads them off the host's thread
 * (WorkerRunner.graphIds of ./node): near the size cap reading a model's graph is
 * a host's longest step on its own thread (docs/local-designiq-phase-2.md, G9),
 * and the worker answers as graphIdsOf does here. The engine kit's K16 holds the
 * same over every engine's texts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { byId } from "@designiq/notations";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";

import { graphIdsOf } from "../src/index.ts";
import { WorkerRunner } from "../src/node.ts";

const NOTATIONS = [
  "bpmn",
  "dmn",
  "wardley",
  "team-topology",
  "event-storming",
  "context-map",
  "value-chain",
  "markdown",
  "board",
];

/** every notation's template at a path of its own, a CRLF copy of each, texts that do not read and a path of no notation */
function texts(): { name: string; path: string; text: string }[] {
  const out: { name: string; path: string; text: string }[] = [];
  for (const notation of NOTATIONS) {
    const text = templateFor(notation, "kit", "Kit")!;
    const path = `models/kit${byId(notation)!.extensions[0]}`;
    out.push({ name: `${notation} template`, path, text });
    out.push({ name: `${notation} template, CRLF`, path, text: text.replaceAll("\n", "\r\n") });
    out.push({ name: `${notation}: not its notation`, path, text: "{ this is { no model <x" });
  }
  out.push({ name: "a path of no notation", path: "models/kit.txt", text: "kit" });
  return out;
}

test("graphIdsOf: the graph's notation and its nodes' and edges' ids in its order; undefined where it reads none", () => {
  for (const t of texts()) {
    let graph;
    try {
      graph = extractModelGraph(t.path, t.text);
    } catch {
      graph = undefined;
    }
    const expected = graph && {
      notation: graph.notation,
      nodes: graph.nodes.map((n) => n.id),
      edges: graph.edges.map((e) => e.id),
    };
    assert.deepStrictEqual(graphIdsOf(t.path, t.text), expected, t.name);
  }
  const bpmn = graphIdsOf("models/kit.bpmn", templateFor("bpmn", "kit", "Kit")!);
  assert.ok(bpmn && bpmn.notation === "bpmn" && bpmn.nodes.length > 0, "a template's graph has nodes");
});

test("WorkerRunner.graphIds: the worker reads a text's graph ids as graphIdsOf does here", async () => {
  const runner = new WorkerRunner();
  try {
    for (const t of texts()) {
      assert.deepStrictEqual(await runner.graphIds(t.path, t.text), graphIdsOf(t.path, t.text), t.name);
    }
  } finally {
    await runner.close();
  }
});
