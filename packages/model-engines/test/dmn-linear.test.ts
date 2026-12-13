/**
 * The DMN engine's work stays linear in the file (issue #576, the sweep after it):
 * each test counts the work a step does (the arguments one call gets, the
 * elements sorted, the elements scanned, the cuts made) on an input whose cost
 * on the code before grew with the square of its size, and never times it.
 *
 * - `redraw` hands no call as many arguments as the diagram has shapes (a spread
 *   of 150,000 input data overflowed the stack), and breaks each requirement
 *   cycle without sorting every element left again.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { redraw } from "../src/dmn/layout.ts";
import { moddle, readDmn } from "../src/dmn/read.ts";

const NS = `xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"`;

/** a definitions element around `body` */
const definitions = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<definitions ${NS} id="Defs" name="Linear" namespace="http://linear">\n${body}</definitions>\n`;

/** a literal decision `id`, requiring the decisions `requires` */
const literal = (id: string, expression: string, requires: readonly string[] = []): string =>
  `<decision id="${id}" name="${id}"><variable id="v_${id}" name="${id}"/>` +
  requires
    .map(
      (r, n) => `<informationRequirement id="ir_${id}_${n}"><requiredDecision href="#${r}"/></informationRequirement>`,
    )
    .join("") +
  `<literalExpression id="le_${id}"><text>${expression}</text></literalExpression></decision>\n`;

/** one literal decision and `n` input data: a diagram of one wide row, none of it drawn */
function flat(n: number): string {
  let body = literal("d", "1");
  for (let i = 0; i < n; i++) body += `<inputData id="i${i}" name="i${i}"/>\n`;
  return definitions(body);
}

/** `n` pairs of literal decisions that require each other: `n` cycles of two */
function pairs(n: number): string {
  let body = "";
  for (let i = 0; i < n; i++) body += literal(`a${i}`, `b${i}`, [`b${i}`]) + literal(`b${i}`, `a${i}`, [`a${i}`]);
  return definitions(body);
}

/** `work` with Math.max and Math.min recording the most arguments one call got */
function widestCall(work: () => void): number {
  const { max, min } = Math;
  let widest = 0;
  Math.max = (...values: number[]): number => {
    widest = max(widest, values.length);
    return max(...values);
  };
  Math.min = (...values: number[]): number => {
    widest = max(widest, values.length);
    return min(...values);
  };
  try {
    work();
  } finally {
    Math.max = max;
    Math.min = min;
  }
  return widest;
}

/** `work` with Array.prototype.sort recording how many elements it sorted in all */
function sortedElements(work: () => void): number {
  const sort = Array.prototype.sort;
  let sorted = 0;
  Array.prototype.sort = function <T>(this: T[], compare?: (a: T, b: T) => number): T[] {
    sorted += this.length;
    return sort.call(this, compare) as T[];
  };
  try {
    work();
  } finally {
    Array.prototype.sort = sort;
  }
  return sorted;
}

test("redraw hands no Math.max or Math.min call a spread of every shape: a wide diagram no longer overflows the stack", async () => {
  const doc = await readDmn(flat(4_000));
  const widest = widestCall(() => redraw(doc.root, moddle(), doc.ids));
  // the code before spread the row's 4,001 heights into one Math.max, and 150,000 input data threw a RangeError
  assert.ok(widest <= 3, `the widest Math.max or Math.min call got ${widest} arguments`);
});

test("redraw breaks each requirement cycle at the smallest id left without sorting every element left again", async () => {
  const doc = await readDmn(pairs(1_000));
  let rows: string[] = [];
  const sorted = sortedElements(() => {
    rows = redraw(doc.root, moddle(), doc.ids).format;
  });
  // 2,000 decisions: the code before sorted what was left for each of the 1,000 cycles, about 1,000,000 elements
  assert.ok(sorted <= 4 * 2_000, `redraw sorted ${sorted} elements`);
  // each cycle broken at its smallest id: a<i> in the top row, b<i> below it
  const placed = (id: string): string | undefined => rows.find((line) => line.startsWith(`drew ${id} in `));
  for (const i of [0, 1, 10, 999]) {
    assert.equal(placed(`a${i}`), `drew a${i} in row 1`);
    assert.equal(placed(`b${i}`), `drew b${i} in row 2`);
  }
});
