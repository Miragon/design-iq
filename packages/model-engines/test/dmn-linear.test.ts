/**
 * The DMN engine's work stays linear in the file (issue #576, the sweep after it):
 * each test counts the work a step does (the arguments one call gets, the
 * elements sorted, the elements scanned, the cuts made) on an input whose cost
 * on the code before grew with the square of its size, and never times it.
 *
 * - `redraw` hands no call as many arguments as the diagram has shapes (a spread
 *   of 150,000 input data overflowed the stack), and breaks each requirement
 *   cycle without sorting every element left again.
 * - a remove hands no call an argument per cell of a rule or per requirement it
 *   removes (a rule of 200,000 cells overflowed the stack).
 * - an add finds a free variable for its new element without a scan of the
 *   file per name it tries (an add to a file of 20,000 taken names took 16 s).
 * - a rename, connect, disconnect or remove finds the requirements and names it
 *   needs in indexes the batch keeps, and takes requirements and rules out of
 *   their lists once (a rename of each of 20,000 decisions took 275 s).
 * - a cut reads a text only as far as the code points it shows, and the cell
 *   checks and the words of the analysis's findings cut each long id once and
 *   look rules up by id only for a finding without places (4,000 rules without
 *   ids in a decision of a long id took 4.7 s to check).
 * - the cell checks tell a table's problems after a batch from those it had
 *   without keys that join a long id with more (4,000 problems of an output
 *   column whose id has 100,000 letters took 6.8 s to compare), and tell
 *   problems of alike words apart by lookups, not by comparing each with the
 *   others (27,000 rules whose ids share 150 letters took 15 s).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { addedFindings, analysisOf } from "../src/dmn/analysis.ts";
import { DmnBatch } from "../src/dmn/apply.ts";
import { tableProblems } from "../src/dmn/cells.ts";
import { redraw } from "../src/dmn/layout.ts";
import { FORMATS, HINTS, SPECS } from "../src/dmn/ops.ts";
import { type DefinitionsElement, moddle, readDmn } from "../src/dmn/read.ts";
import { type EngineRefusal, isEngineRefusal } from "../src/index.ts";
import { parseOps } from "../src/kit/ops.ts";
import { cut } from "../src/kit/report.ts";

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

/** the DRG element `id` of `root` */
const drg = (root: DefinitionsElement, id: string): Record<string, unknown> =>
  (root.drgElement ?? []).find((el) => el.id === id) as unknown as Record<string, unknown>;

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
  const parsed = parseOps(ops, { specs: SPECS, placement: HINTS, formats: FORMATS }, "edit_model");
  let refusal: EngineRefusal | undefined;
  reads = 0;
  const work = counted(() => {
    try {
      batch.apply(parsed);
    } catch (e) {
      if (!isEngineRefusal(e)) throw e;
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

/** `n` literal decisions l0 to l<n-1> and a literal decision top that requires each of them and reads l0 */
function hub(n: number): string {
  let body = "";
  const leaves = Array.from({ length: n }, (_, i) => `l${i}`);
  for (const leaf of leaves) body += literal(leaf, "1");
  return definitions(body + literal("top", "l0", leaves));
}

/** the lists of requirements top holds */
const topList = (root: DefinitionsElement): [object, string][] => [[drg(root, "top"), "informationRequirement"]];

test("a batch of renames finds clashes and readers without a scan of the file per rename", async () => {
  const n = 2_000;
  const ops = Array.from({ length: n }, (_, i) => ({ op: "set", id: `l${i}`, set: { variable: `v${i}` } }));
  const { root, batch, reads } = await applied(hub(n), ops, (r) => [[r, "drgElement"], ...topList(r)]);
  assert.equal((drg(root, "top").decisionLogic as { text?: string }).text, "v0");
  assert.deepEqual(batch.out.changed.slice(0, 2), [
    "decision l0: variable l0 -> v0, rewritten in 1 cell of top",
    "decision l1: variable l1 -> v1",
  ]);
  // the code before scanned the file for a clash and for readers, and top's 2,000 requirements, per rename: 10,005,000
  assert.ok(reads <= 4 * (n + 1), `the renames read ${reads} elements`);
});

test("a batch of disconnects finds each requirement and takes it out of its holder without a scan of the holder per op", async () => {
  const n = 2_000;
  const ops = Array.from({ length: n }, (_, i) => ({ op: "disconnect", source: `l${i}`, target: "top" }));
  const { root, batch, reads } = await applied(hub(n), ops, topList);
  assert.deepEqual(drg(root, "top").informationRequirement, []);
  assert.equal(batch.out.removed.length, n);
  assert.equal(batch.out.removed[0], "information requirement l0 -> top");
  // top still reads l0 in its literal expression
  assert.equal(batch.out.warnings.length, 1);
  // the code before read top's requirements up to l<i> to find it and all of them to take it out: 4,002,000
  assert.ok(reads <= 4 * n, `the disconnects read ${reads} requirements of top`);
});

test("one remove of many decisions takes their requirements out of the decision that holds them once", async () => {
  const n = 2_000;
  const ids = Array.from({ length: n - 1 }, (_, i) => `l${i + 1}`);
  const { root, batch, reads } = await applied(hub(n), [{ op: "remove", ids }], topList);
  const left = drg(root, "top").informationRequirement as { requiredDecision?: { href?: string } }[];
  assert.deepEqual(
    left.map((r) => r.requiredDecision?.href),
    ["#l0"],
  );
  assert.equal(batch.out.removed.length, n - 1);
  // the code before filtered top's list for each decision removed: 2,002,999
  assert.ok(reads <= 4 * n, `the remove read ${reads} requirements of top`);
});

/**
 * `work` with the elements array searches visit counted: each call find, findIndex, some, every and filter make of
 * their callback, the elements indexOf passes up to its answer, and each element a splice moves
 */
function arrayWork(work: () => void): number {
  type Method = (this: unknown[], ...args: unknown[]) => unknown;
  const proto = Array.prototype as unknown as Record<string, Method>;
  const searches = ["find", "findIndex", "findLast", "findLastIndex", "some", "every", "filter"];
  const saved = new Map<string, Method>([...searches, "indexOf", "splice"].map((m) => [m, proto[m]!]));
  let visits = 0;
  for (const m of searches) {
    const search = saved.get(m)!;
    proto[m] = function (this: unknown[], callback: unknown, ...rest: unknown[]): unknown {
      const each = callback as (this: unknown, ...args: unknown[]) => unknown;
      const counted = function (this: unknown, ...args: unknown[]): unknown {
        visits++;
        return each.apply(this, args);
      };
      return search.call(this, counted, ...rest);
    };
  }
  proto.indexOf = function (this: unknown[], ...args: unknown[]): unknown {
    const at = saved.get("indexOf")!.apply(this, args) as number;
    visits += at === -1 ? this.length : at + 1;
    return at;
  };
  proto.splice = function (this: unknown[], ...args: unknown[]): unknown {
    const start = Number(args[0] ?? 0);
    visits += Math.max(0, this.length - (start < 0 ? this.length + start : start));
    return saved.get("splice")!.apply(this, args);
  };
  try {
    work();
  } finally {
    for (const [m, method] of saved) proto[m] = method;
  }
  return visits;
}

/** an input data a and a literal decision d that holds `n` information requirements on it, ir0 to ir<n-1> */
function twins(n: number): string {
  let requirements = "";
  for (let i = 0; i < n; i++) {
    requirements += `<informationRequirement id="ir${i}"><requiredInput href="#a"/></informationRequirement>`;
  }
  return definitions(
    `<inputData id="a" name="a"/>\n<decision id="d" name="d"><variable id="v_d" name="d"/>${requirements}` +
      `<literalExpression id="le_d"><text>1</text></literalExpression></decision>\n`,
  );
}

test("one remove of an element one decision requires many times takes the twins out without a walk of them per twin", async () => {
  const n = 2_000;
  const { root, batch, reads, work } = await applied(
    twins(n),
    [{ op: "remove", ids: ["a"] }],
    (r) => [[drg(r, "d"), "informationRequirement"]],
    arrayWork,
  );
  assert.deepEqual(drg(root, "d").informationRequirement, []);
  assert.equal(
    batch.out.removed[0],
    `inputData a, with ${n} requirements (a -> d, a -> d, a -> d, a -> d, a -> d and ${n - 5} more)`,
  );
  // the code before looked each twin up in d's list to put them in order, and spliced each out of the batch's index
  assert.ok(reads + work <= 8 * n, `the remove read ${reads} requirements of d and did ${work} array steps`);
});

/** a literal decision d and `n` input data i0 to i<n-1> */
function inputs(n: number): string {
  let body = literal("d", "1");
  for (let i = 0; i < n; i++) body += `<inputData id="i${i}" name="i${i}"/>\n`;
  return definitions(body);
}

test("a batch of connects into one decision checks each for a twin without reading every requirement it holds", async () => {
  const n = 2_000;
  const ops = Array.from({ length: n }, (_, i) => ({ op: "connect", source: `i${i}`, target: "d" }));
  const { root, reads } = await applied(inputs(n), ops, (r) => [[drg(r, "d"), "informationRequirement"]]);
  assert.equal((drg(root, "d").informationRequirement as unknown[]).length, n);
  // the code before read every requirement d held for each connect: 1,999,000
  assert.ok(reads <= 4 * n, `the connects read ${reads} requirements of d`);
});

/** a decision t whose table has `n` rules R_0 to R_<n-1> */
function table(n: number): string {
  let rules = "";
  for (let i = 0; i < n; i++) {
    rules += `<rule id="R_${i}"><inputEntry id="ie_${i}"><text>-</text></inputEntry><outputEntry id="oe_${i}"><text>${i}</text></outputEntry></rule>\n`;
  }
  return definitions(
    `<inputData id="x" name="x"/>\n<decision id="t" name="t"><variable id="v_t" name="t"/>` +
      `<informationRequirement id="ir_t"><requiredInput href="#x"/></informationRequirement>` +
      `<decisionTable id="dt"><input id="in1" label="x"><inputExpression id="ie" typeRef="number"><text>x</text></inputExpression></input>` +
      `<output id="out1" name="r" typeRef="number"/>\n${rules}</decisionTable></decision>\n`,
  );
}

test("one remove of many rules takes them out of their table once", async () => {
  const n = 2_000;
  const ids = Array.from({ length: n - 1 }, (_, i) => `R_${i + 1}`);
  const { root, batch, reads } = await applied(table(n), [{ op: "remove", ids }], (r) => [
    [drg(r, "t").decisionLogic as object, "rule"],
  ]);
  const rules = (drg(root, "t").decisionLogic as { rule?: { id?: string }[] }).rule ?? [];
  assert.deepEqual(
    rules.map((r) => r.id),
    ["R_0"],
  );
  assert.equal(batch.out.removed.length, n - 1);
  // the code before filtered the table's rules for each rule removed: 2,002,999
  assert.ok(reads <= 4 * n, `the remove read ${reads} rules`);
});

test("removes of one rule each take the rules out of their table once", async () => {
  const n = 2_000;
  const ops = Array.from({ length: n - 1 }, (_, i) => ({ op: "remove", ids: [`R_${i + 1}`] }));
  const { root, batch, reads } = await applied(table(n), ops, (r) => [[drg(r, "t").decisionLogic as object, "rule"]]);
  const rules = (drg(root, "t").decisionLogic as { rule?: { id?: string }[] }).rule ?? [];
  assert.deepEqual(
    rules.map((r) => r.id),
    ["R_0"],
  );
  assert.equal(batch.out.removed.length, n - 1);
  // the code before filtered the table's rules at the end of each op: 2,002,999
  assert.ok(reads <= 4 * n, `the removes read ${reads} rules`);
});

test("one remove of rules and input data in turn takes the rules out of their table once", async () => {
  const n = 2_000;
  let inputs = "";
  for (let i = 0; i < n; i++) inputs += `<inputData id="y${i}" name="y${i}"/>\n`;
  const text = table(n).replace("</definitions>", `${inputs}</definitions>`);
  const ids = Array.from({ length: n - 1 }, (_, i) => [`R_${i + 1}`, `y${i}`]).flat();
  const { root, batch, reads } = await applied(text, [{ op: "remove", ids }], (r) => [
    [drg(r, "t").decisionLogic as object, "rule"],
  ]);
  const rules = (drg(root, "t").decisionLogic as { rule?: { id?: string }[] }).rule ?? [];
  assert.deepEqual(
    rules.map((r) => r.id),
    ["R_0"],
  );
  assert.equal(batch.out.removed.length, 2 * (n - 1));
  // the code before filtered the table's rules before each input data the op removed: 2,002,999
  assert.ok(reads <= 4 * n, `the remove read ${reads} rules`);
});

test("a rule an earlier op of the batch removed is gone for every later op", async () => {
  // t reads x in its column and in the result of each rule; R_1's alone reads z as well
  const results = ["x", "x + z", "x + 2", "x + 3"];
  const rules = results
    .map(
      (result, i) =>
        `<rule id="R_${i}"><inputEntry id="ie_${i}"><text>-</text></inputEntry><outputEntry id="oe_${i}"><text>${result}</text></outputEntry></rule>`,
    )
    .join("\n");
  const text = definitions(
    `<inputData id="x" name="x"><variable id="vx" name="x"/></inputData>\n` +
      `<inputData id="z" name="z"><variable id="vz" name="z"/></inputData>\n` +
      `<decision id="t" name="t"><variable id="v_t" name="t"/>` +
      `<informationRequirement id="ir_x"><requiredInput href="#x"/></informationRequirement>` +
      `<informationRequirement id="ir_z"><requiredInput href="#z"/></informationRequirement>` +
      `<decisionTable id="dt" hitPolicy="COLLECT"><input id="in1" label="x"><inputExpression id="ie" typeRef="number"><text>x</text></inputExpression></input>` +
      `<output id="out1" name="r" typeRef="number"/>\n${rules}</decisionTable></decision>\n`,
  );
  const ruleIds = (root: DefinitionsElement): (string | undefined)[] =>
    ((drg(root, "t").decisionLogic as { rule?: { id?: string }[] }).rule ?? []).map((r) => r.id);
  const { root, batch, refusal } = await applied(text, [
    { op: "remove", ids: ["R_1"] },
    // no rule left reads z: it goes, with its requirement
    { op: "remove", ids: ["z"] },
    { op: "add", kind: "rule", decision: "t", after: "R_0", then: { out1: "x + 9" } },
    { op: "move", ids: ["R_3"], at: "first" },
    // the cells that read x: the column's and the results of the four rules there are now
    { op: "set", id: "x", set: { variable: "y" } },
    { op: "add", kind: "input", decision: "t", label: "w", expression: "w" },
  ]);
  assert.equal(refusal, undefined);
  assert.deepEqual(ruleIds(root), ["R_3", "R_0", "Rule_t_1", "R_2"]);
  assert.deepEqual(batch.out.removed, ["rule R_1 of decision t", "inputData z, with 1 requirement (z -> t)"]);
  assert.deepEqual(batch.out.created, [
    "rule Rule_t_1 of decision t, row 2 of 4",
    'input Input_w "w" of decision t, column 2 of 2',
  ]);
  assert.deepEqual(batch.out.changed, [
    "rule R_3 of decision t: row 1 of 4",
    "inputData x: variable x -> y, rewritten in 5 cells of t",
  ]);
  // a disconnect warns of the cells that still read its source: no rule left does
  const disconnected = await applied(text, [
    { op: "remove", ids: ["R_1"] },
    { op: "disconnect", source: "z", target: "t" },
  ]);
  assert.equal(disconnected.refusal, undefined);
  assert.deepEqual(disconnected.batch.out.warnings, []);
});

/** the process's CPU time `work` takes, in milliseconds: the fastest of three runs */
function cpuMs(work: () => void): number {
  let fastest = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run++) {
    const start = process.cpuUsage();
    work();
    const used = process.cpuUsage(start);
    fastest = Math.min(fastest, (used.user + used.system) / 1000);
  }
  return fastest;
}

test("a cut reads a long text only as far as the code points it shows", () => {
  assert.equal(cut("a".repeat(2_000_000)), `${"a".repeat(119)}…`);
  assert.equal(cut(`  a \n\t b${" ".repeat(1_000_000)}`), "a b");
  assert.equal(cut(`${"a".repeat(118)} \u{1F600}\u0007${"b".repeat(1_000)}`), `${"a".repeat(118)} …`);
  assert.equal(cut(`${"a".repeat(119)}\u{1F600}`), `${"a".repeat(119)}\u{1F600}`);
  assert.equal(cut(`\u0007${"a".repeat(120)}`), ` ${"a".repeat(118)}…`);
  const long = "a".repeat(5_000_000);
  const short = "a".repeat(2_000);
  const longMs = cpuMs(() => {
    for (let n = 0; n < 3; n++) cut(long);
  });
  const shortMs = cpuMs(() => {
    for (let n = 0; n < 3; n++) cut(short);
  });
  // the code before folded, trimmed and split the whole text: about 50 ms a cut of 5,000,000 letters
  assert.ok(longMs <= 3 * shortMs + 5, `3 cuts of 5,000,000 letters took ${longMs} ms, of 2,000 letters ${shortMs} ms`);
});

/** `work` with each call of a string method or of Array.from on a text of at least `long` characters counted */
function longReads(long: number, work: () => void): number {
  const methods = [
    "at",
    "charAt",
    "charCodeAt",
    "codePointAt",
    "endsWith",
    "includes",
    "indexOf",
    "match",
    "matchAll",
    "normalize",
    "replace",
    "replaceAll",
    "search",
    "slice",
    "split",
    "startsWith",
    "substring",
    "toLowerCase",
    "toUpperCase",
    "trim",
    "trimEnd",
    "trimStart",
    Symbol.iterator,
  ] as const;
  const proto = String.prototype as unknown as Record<string | symbol, (...args: unknown[]) => unknown>;
  const saved = methods.map((m) => proto[m]!);
  const from = Array.from;
  let reads = 0;
  methods.forEach((m, n) => {
    proto[m] = function (this: string, ...args: unknown[]): unknown {
      if (this.length >= long) reads++;
      return saved[n]!.apply(this, args);
    };
  });
  Array.from = function (this: unknown, items: unknown, ...rest: unknown[]): unknown[] {
    if (typeof items === "string" && items.length >= long) reads++;
    return (from as (...args: unknown[]) => unknown[]).call(this, items, ...rest);
  } as typeof Array.from;
  try {
    work();
  } finally {
    methods.forEach((m, n) => {
      proto[m] = saved[n]!;
    });
    Array.from = from;
  }
  return reads;
}

/**
 * A FIRST table of decision `decision` (the id given), one number input column `input` and one output column
 * `output` (the ids given; its allowed values `allowed` when given), with `n` rules testing 0 to n-1 and returning
 * "b", each with the id `ruleId` gives it or none
 */
function firstTable(
  n: number,
  ids: { decision?: string; input?: string; output?: string; ruleId?: (i: number) => string | undefined },
  allowed?: string,
): string {
  const { decision = "D", input = "In_1", output = "Out_1", ruleId = (i: number) => `R_${i}` } = ids;
  let rules = "";
  for (let i = 0; i < n; i++) {
    const id = ruleId(i);
    rules += `<rule${id === undefined ? "" : ` id="${id}"`}><inputEntry><text>${i}</text></inputEntry><outputEntry><text>"b"</text></outputEntry></rule>\n`;
  }
  const values = allowed === undefined ? "" : `<outputValues><text>${allowed}</text></outputValues>`;
  return definitions(
    `<decision id="${decision}" name="D"><decisionTable id="DT" hitPolicy="FIRST">` +
      `<input id="${input}"><inputExpression typeRef="number"><text>x</text></inputExpression></input>` +
      `<output id="${output}" name="o" typeRef="string">${values}</output>\n${rules}</decisionTable></decision>\n`,
  );
}

test("the cell checks cut a long decision or column id once, not once per rule and cell", async () => {
  const long = (first: string): string => first + "a".repeat(19_999);
  const ids = { decision: long("d"), input: long("c"), output: long("o"), ruleId: () => undefined };
  const doc = await readDmn(firstTable(1_000, ids));
  const decision = (doc.root.drgElement ?? [])[0] as unknown as { decisionLogic: Parameters<typeof tableProblems>[1] };
  let problems: unknown[] = [];
  const reads = longReads(20_000, () => {
    problems = tableProblems(ids.decision, decision.decisionLogic);
  });
  assert.deepEqual(problems, []);
  // the code before cut the decision's id for each rule and a column's for each cell, reading all of it each time:
  // 12,012 reads; now each of the three ids is cut once or twice, a few reads for each code point a cut keeps
  assert.ok(reads <= 2 * 3 * 4 * 121, `the cell checks read a long id ${reads} times`);
});

test("the words of an analysis's findings cut a long column id once, not once per finding", () => {
  const text = firstTable(1_000, { output: `o${"a".repeat(19_999)}` }, '"a"');
  const before = analysisOf(text);
  const after = analysisOf(text);
  assert.equal(after.findings.filter((f) => f.code === "output-value-not-allowed").length, 1_000);
  let added: unknown[] = [""];
  const reads = longReads(20_000, () => {
    added = addedFindings(before, after);
  });
  assert.deepEqual(added, []);
  // the code before cut the column's id for each of the 2,000 findings, reading all of it each time: 8,000 reads
  assert.ok(reads <= 4 * 2 * 121, `the words read the long id ${reads} times`);
});

test("the words of an analysis's findings look rules up by id only for a finding without places", () => {
  // rule ids longer than 16,383 characters, which V8 hashes by their length alone: one Map of them is quadratic
  const text = firstTable(300, { ruleId: (i) => `R${String(i).padStart(4, "0")}${"a".repeat(16_400)}` }, '"a"');
  const before = analysisOf(text);
  const after = analysisOf(text);
  assert.equal(after.findings.length, 300);
  const set = Map.prototype.set;
  let keyed = 0;
  Map.prototype.set = function <K, V>(this: Map<K, V>, key: K, value: V): Map<K, V> {
    if (typeof key === "string" && key.length > 16_383) keyed++;
    return set.call(this, key, value) as Map<K, V>;
  };
  try {
    assert.deepEqual(addedFindings(before, after), []);
  } finally {
    Map.prototype.set = set;
  }
  // the code before indexed every rule of both views by its id for the words of findings that carry their places: 600
  assert.equal(keyed, 0, `the words keyed ${keyed} Map entries by a long rule id`);
});

test("the cell checks compare a table's problems before and after without a key that joins a long id with more", async () => {
  const output = `o${"a".repeat(19_999)}`;
  const text = firstTable(1_000, { output }, '"a"');
  // the allowed values change to ones every rule's result is among: 1,000 problems before, none after
  const { batch, refusal } = await applied(text, [{ op: "set", id: output, set: { allowedValues: '"a","b","c"' } }]);
  assert.equal(refusal, undefined);
  const set = Map.prototype.set;
  const get = Map.prototype.get;
  let keyed = 0;
  // a key longer than any id of the file: one that holds a long id and more
  const long = (key: unknown): boolean => typeof key === "string" && key.length > output.length;
  Map.prototype.set = function <K, V>(this: Map<K, V>, key: K, value: V): Map<K, V> {
    if (long(key)) keyed++;
    return set.call(this, key, value) as Map<K, V>;
  };
  Map.prototype.get = function <K, V>(this: Map<K, V>, key: K): V | undefined {
    if (long(key)) keyed++;
    return get.call(this, key) as V | undefined;
  };
  try {
    batch.checkCells();
  } finally {
    Map.prototype.set = set;
    Map.prototype.get = get;
  }
  // the code before keyed each problem by its words and its ids joined whole: 2,000 lookups of long keys
  assert.equal(keyed, 0, `the cell checks looked ${keyed} Map entries up by a key longer than any id`);
});

test("the cell checks tell problems of the same words apart by their ids without comparing each with the others", async () => {
  const n = 2_000;
  // rule ids of one long prefix: the words cut each id, so every rule's problem has the same words
  const prefix = `R${"x".repeat(150)}`;
  let rules = "";
  for (let i = 0; i < n; i++) {
    rules += `<rule id="${prefix}${i}"><inputEntry><text>"a"</text></inputEntry><outputEntry><text>1</text></outputEntry></rule>\n`;
  }
  const text = definitions(
    `<decision id="D" name="D"><decisionTable id="DT" hitPolicy="COLLECT">` +
      `<input id="c"><inputExpression typeRef="number"><text>x</text></inputExpression></input>` +
      `<output id="o" name="o" typeRef="number"/>\n${rules}</decisionTable></decision>\n`,
  );
  // the column's expression changes: its cells are checked again, each with the problem it had (a text in a number column)
  const { batch, refusal } = await applied(text, [{ op: "set", id: "c", set: { expression: "x + 0" } }]);
  assert.equal(refusal, undefined);
  const work = arrayWork(() => batch.checkCells());
  // the code before compared each problem's ids with those of every problem of its words: 4,000,000 comparisons
  assert.ok(work <= 16 * n, `the cell checks did ${work} array steps`);
});

/** `work` with the most arguments one call of each method `methods` names got: [holder, name] pairs */
function widestArguments(methods: readonly [object, string][], work: () => void): number {
  type Method = (this: unknown, ...args: unknown[]) => unknown;
  const saved = methods.map(([holder, name]) => (holder as Record<string, Method>)[name]!);
  let widest = 0;
  methods.forEach(([holder, name], n) => {
    const method = saved[n]!;
    (holder as Record<string, Method>)[name] = function (this: unknown, ...args: unknown[]): unknown {
      if (args.length > widest) widest = args.length;
      return method.apply(this, args);
    };
  });
  try {
    work();
  } finally {
    methods.forEach(([holder, name], n) => {
      (holder as Record<string, Method>)[name] = saved[n]!;
    });
  }
  return widest;
}

test("removing a rule, its decision or an element of many requirements hands no call an argument per cell or requirement", async () => {
  const n = 2_000;
  // a rule of 2,000 input cells in each of two tables (its table has one input column: the file's arity problem)
  const wide = (d: string): string =>
    `<decision id="${d}" name="${d}"><decisionTable id="dt_${d}"><input id="in_${d}"><inputExpression typeRef="number"><text>1</text></inputExpression></input>` +
    `<output id="out_${d}" name="${d}" typeRef="number"/><rule id="wide_${d}">${"<inputEntry><text>-</text></inputEntry>".repeat(n)}` +
    `<outputEntry><text>1</text></outputEntry></rule></decisionTable></decision>\n`;
  const text = twins(n).replace("</definitions>", `${wide("w1")}${wide("w2")}</definitions>`);
  const methods: [object, string][] = [
    [DmnBatch.prototype, "release"],
    [Array.prototype, "push"],
  ];
  const { batch, refusal, work } = await applied(
    text,
    [
      { op: "remove", ids: ["wide_w1"] },
      { op: "remove", ids: ["w2"] },
      { op: "remove", ids: ["a"] },
    ],
    () => [],
    (run) => widestArguments(methods, run),
  );
  assert.equal(refusal, undefined);
  assert.equal(batch.out.ids.removed.length, 3 + n);
  // the code before spread a rule's cells into one call and a remove's requirements into one push: 2,002 and 2,001
  // arguments, and a rule of about 125,000 cells or a remove of as many requirements overflowed the stack
  assert.ok(work <= 8, `the widest call of release or push got ${work} arguments`);
});
