/**
 * Value Chain's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it are the goldens of the reading
 * itself (test/fixtures/reading-out/value-chain/, written by reading-value-chain.test.ts), for the
 * shipped porter chain, a new one, and files that are wrong in every field, type, id and end. The
 * reading speaks designIQ's notation id, "value-chain", so nothing in them differs. A text without a
 * graph throws through the dispatch as it does in the reading. extract-characterization and
 * derive-view pin parts of these. The last test holds what the reading brings along: designIQ's web
 * client (in lazy chunks) and the published MCP server load both modules.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { loadedBy } from "./loaded-by.ts";
import { CASES, GOLDEN_DIR, WITHOUT_GRAPH } from "./reading-value-chain-inputs.ts";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("Value Chain's graph and view through designIQ's dispatch are the reading's goldens", () => {
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("chains/x.vc.json", raw);
    assert.ok(graph, `${name}: a graph`);
    assert.equal(json(graph), readFileSync(join(GOLDEN_DIR, `${name}.graph.json`), "utf8"), `${name}: graph`);
    assert.equal(json(deriveView(graph)), readFileSync(join(GOLDEN_DIR, `${name}.view.json`), "utf8"), `${name}: view`);
  }
});

test("a text without a graph throws through designIQ's dispatch too", () => {
  for (const [name, raw] of Object.entries(WITHOUT_GRAPH)) {
    assert.throws(() => extractModelGraph("chains/x.vc.json", raw), Error, name);
  }
});

test("extract.ts and derive.ts read a Value Chain without its schema model, which its findings alone load", () => {
  const reading = /\/packages\/notations\/reading\/value-chain\/index\.ts$/;
  const schemaModel = /\/@miragon\/value-chain-schema-model\//;
  for (const module of ["../derive.ts", "../extract.ts"]) {
    const loaded = loadedBy(new URL(module, import.meta.url));
    assert.ok(
      loaded.some((url) => reading.test(url)),
      `${module} reads with the reading's index`,
    );
    assert.deepEqual(
      loaded.filter((url) => schemaModel.test(url)),
      [],
      module,
    );
  }
  const findings = loadedBy(new URL("../reading/value-chain/findings.ts", import.meta.url));
  assert.ok(
    findings.some((url) => schemaModel.test(url)),
    "findings.ts",
  );
});
