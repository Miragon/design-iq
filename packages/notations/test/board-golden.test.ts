/**
 * The Board's reading through designIQ's dispatch, byte for byte (ADR 0011, S1): the ModelGraph
 * extractModelGraph reads and the DerivedView deriveView builds from it are the goldens of the reading
 * itself (test/fixtures/reading-out/board/, written by reading-board.test.ts), for the shipped
 * overview board, a new one, one of every kind, type and field a file can get wrong, and texts the
 * strict reader refuses. The reading speaks designIQ's notation id, "board", so nothing in them
 * differs. board-refs and derive-view pin parts of these.
 *
 * The goldens are read with a rule for a model's file of the test's own (FILES); the second test
 * holds it to designIQ's (MODEL_FILES), so that they stand for what designIQ answers.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { deriveView } from "../derive.ts";
import { extractModelGraph } from "../extract.ts";
import { NOTATIONS } from "../index.ts";
import { MODEL_FILES } from "../model-files.ts";
import { CASES, FILES, GOLDEN_DIR } from "./reading-board-inputs.ts";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("the Board's graph and view through designIQ's dispatch are the reading's goldens", () => {
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = extractModelGraph("boards/x.board", raw);
    assert.ok(graph, `${name}: a graph`);
    assert.equal(json(graph), readFileSync(join(GOLDEN_DIR, `${name}.graph.json`), "utf8"), `${name}: graph`);
    assert.equal(json(deriveView(graph)), readFileSync(join(GOLDEN_DIR, `${name}.view.json`), "utf8"), `${name}: view`);
  }
});

test("the reading-level tests' rule for a model's file is designIQ's, on every registered extension", () => {
  const registered = NOTATIONS.flatMap((n) => n.extensions.map((extension) => [extension, n.id] as const));
  // the case has a model node of every extension of the rule's table
  const inTable = [...CASES.notations!.matchAll(/"file":"models\/a\.b(\.[^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(inTable.sort(), registered.map(([extension]) => extension).sort());
  const paths = registered.flatMap(([extension]) => [
    `order${extension}`,
    `processes/sub/order.to-cash${extension}`,
    `processes/${extension}`,
    `processes/order${extension.toUpperCase()}`,
    `processes/order${extension}/readme.txt`,
    `processes/order${extension}.txt`,
    `processes/order${extension.slice(1)}`,
  ]);
  for (const path of [...paths, "", "/", "readme", "docs/", "x.json", "x.mmd", "x.png"]) {
    assert.deepEqual(MODEL_FILES.modelAt(path), FILES.modelAt(path), path);
  }
  // the one model a board cannot show that is no board
  assert.deepEqual(MODEL_FILES.modelAt("docs/guide.md"), {
    notation: "markdown",
    id: "guide",
    unshown: "a Markdown document",
  });
});
