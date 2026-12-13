/**
 * The DMN engine's work stays linear in the file (issue #576, the sweep after it):
 * each test counts the work a step does (the arguments one call gets, the
 * elements sorted, the elements scanned, the cuts made) on an input whose cost
 * on the code before grew with the square of its size, and never times it.
 *
 * - `redraw` hands no call as many arguments as the diagram has shapes (a spread
 *   of 150,000 input data overflowed the stack), and breaks each requirement
 *   cycle without sorting every element left again.
 * - an add finds a free variable for its new element without a scan of the
 *   file per name it tries (an add to a file of 20,000 taken names took 16 s).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DmnBatch } from "../src/dmn/apply.ts";
import { redraw } from "../src/dmn/layout.ts";
import { FORMATS, HINTS, SPECS } from "../src/dmn/ops.ts";
import { type DefinitionsElement, moddle, readDmn } from "../src/dmn/read.ts";
import { EngineRefusal } from "../src/index.ts";
import { parseOps } from "../src/kit/ops.ts";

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

/**
 * `ops` applied to the read `text` as the engine applies them (DmnBatch), with every element read from the lists
 * `watched` names counted (a proxy on each list, set again where an op replaces it): by default the file's list of DRG
 * elements. `counted` runs around the batch alone and gives `work` what it counts.
 */
async function applied(
  text: string,
  ops: readonly Record<string, unknown>[],
  watched: (root: DefinitionsElement) => [object, string][] = (root) => [[root, "drgElement"]],
  counted: (work: () => void) => number = (work) => {
    work();
    return 0;
  },
): Promise<{ root: DefinitionsElement; batch: DmnBatch; reads: number; work: number; refusal?: EngineRefusal }> {
  const doc = await readDmn(text);
  let reads = 0;
  const proxied = (list: unknown[] | undefined): unknown[] | undefined =>
    list &&
    new Proxy(list, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
  for (const [holder, key] of watched(doc.root)) {
    let list = proxied((holder as Record<string, unknown[] | undefined>)[key]);
    Object.defineProperty(holder, key, {
      get: () => list,
      set: (next: unknown[] | undefined) => {
        list = proxied(next);
      },
      configurable: true,
      enumerable: true,
    });
  }
  const batch = new DmnBatch(doc.root, doc.ids, moddle());
  const parsed = parseOps(ops, SPECS, HINTS, "edit_model", FORMATS);
  let refusal: EngineRefusal | undefined;
  reads = 0;
  const work = counted(() => {
    try {
      batch.apply(parsed);
    } catch (e) {
      if (!(e instanceof EngineRefusal)) throw e;
      refusal = e;
    }
  });
  return { root: doc.root, batch, reads, work, ...(refusal !== undefined ? { refusal } : {}) };
}

/** `work` with each Map lookup (Map.prototype.get) counted */
function mapLookups(work: () => void): number {
  const get = Map.prototype.get;
  let lookups = 0;
  Map.prototype.get = function <K, V>(this: Map<K, V>, key: K): V | undefined {
    lookups++;
    return get.call(this, key) as V | undefined;
  };
  try {
    work();
  } finally {
    Map.prototype.get = get;
  }
  return lookups;
}

/** one literal decision and `n` input data whose variables are country, country2, ..., country<n> */
function taken(n: number): string {
  let body = literal("d", "1");
  for (let i = 1; i <= n; i++) {
    body += `<inputData id="i${i}" name="Country ${i}"><variable id="vi${i}" name="${i === 1 ? "country" : `country${i}`}"/></inputData>\n`;
  }
  return definitions(body);
}

/** the variables of the file's input data, in its order */
const inputVariables = (root: DefinitionsElement): string[] =>
  (root.drgElement ?? [])
    .filter((el) => el.$type === "dmn:InputData")
    .map((el) => (el as { variable?: { name?: string } }).variable?.name ?? "");

test("an add numbers its new element's variable after the taken ones without a scan of the file per name it tries", async () => {
  const { root, reads } = await applied(taken(3_000), [{ op: "add", kind: "inputData", name: "Country" }]);
  assert.equal(inputVariables(root).at(-1), "country3001");
  // the code before read the elements up to a holder for each of the 3,001 names it tried: 4,507,501 reads
  assert.ok(reads <= 4 * 3_001, `the add read ${reads} elements of the file`);
});

test("a batch of adds of one name numbers each variable after the last without trying every name again", async () => {
  const ops = Array.from({ length: 300 }, () => ({ op: "add", kind: "inputData", name: "Country" }));
  const { root, reads } = await applied(definitions(literal("d", "1")), ops);
  assert.deepEqual(
    inputVariables(root),
    Array.from({ length: 300 }, (_, i) => (i === 0 ? "country" : `country${i + 1}`)),
  );
  // the code before tried every name again for each add, reading the elements up to a holder for each: 4,589,950 reads
  assert.ok(reads <= 4 * 300, `the adds read ${reads} elements of the file`);
});

test("a variable an add gives that another element holds is refused, naming the first element that holds it", async () => {
  const { refusal } = await applied(taken(5), [{ op: "add", kind: "inputData", name: "X", variable: "country3" }]);
  assert.equal(refusal?.code, "exists");
  assert.equal(
    refusal?.message,
    "op 0 (add): country3 is the variable or name of i3; give the variable a name no other element of the file has",
  );
});

/** `n` input data i0 to i<n-1>, named n<i>, their variables v<i> */
function named(n: number): string {
  let body = "";
  for (let i = 0; i < n; i++)
    body += `<inputData id="i${i}" name="n${i}"><variable id="vi${i}" name="v${i}"/></inputData>\n`;
  return definitions(body);
}

test("renames onto one name, the last element of the file first, file each element without a walk of the others", async () => {
  const n = 2_000;
  // the add makes the batch's index of names; then each input data, from the last to the first, takes the name Same
  const ops: Record<string, unknown>[] = [{ op: "add", kind: "inputData", name: "Zed" }];
  for (let i = n - 1; i >= 0; i--) ops.push({ op: "set", id: `i${i}`, set: { name: "Same" } });
  ops.push({ op: "add", kind: "inputData", name: "Y", variable: "Same" });
  const { refusal, work } = await applied(named(n), ops, () => [], mapLookups);
  // the first element of the file that holds the name, whatever the order the ops gave it in
  assert.equal(
    refusal?.message,
    `op ${n + 1} (add): Same is the variable or name of i0; give the variable a name no other element of the file has`,
  );
  // the code before walked each element in past the ones filed after it in the file: 2,017,007 lookups
  assert.ok(work <= 32 * n, `the renames looked ${work} Map entries up`);
});

test("adds of one name, each after a rename elsewhere, number each variable after the last without trying every name again", async () => {
  const k = 1_000;
  const ops: Record<string, unknown>[] = [];
  for (let i = 0; i < k; i++) {
    ops.push({ op: "add", kind: "inputData", name: "Customer" });
    ops.push({ op: "set", id: `i${i}`, set: { name: `m${i}` } });
  }
  const { root, refusal, work } = await applied(named(k), ops, () => [], mapLookups);
  assert.equal(refusal, undefined);
  assert.deepEqual(
    inputVariables(root).slice(k),
    Array.from({ length: k }, (_, i) => (i === 0 ? "customer" : `customer${i + 1}`)),
  );
  // a rename frees only its own names: the code before tried every name of the base again after each, 501,500 names
  assert.ok(work <= 32 * k, `the adds and renames looked ${work} Map entries up`);
});
