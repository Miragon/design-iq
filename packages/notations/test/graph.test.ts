/**
 * The flow analyses (graph.ts) on literal ModelGraphs, no fs and no parser.
 * Pinned exactly, because the read-only MCP server's enumerate_paths and
 * find_cycles and designIQ local answer with these outputs: the two label
 * forms (a path names "name (type)", a cycle "name ?? id"), the entry rule,
 * when a search counts as truncated, the dedupe and the caps.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ModelEdge, ModelGraph, ModelNode } from "../extract.ts";
import { enumeratePaths, findCycles, flowEdgeKinds, flowTargets, MAX_CYCLES, SEARCH_STEPS } from "../graph.ts";

const node = (id: string, type: string, name?: string, extra?: Record<string, unknown>): ModelNode => ({
  id,
  type,
  ...(name === undefined ? {} : { name }),
  ...(extra ? { extra } : {}),
});
let edgeId = 0;
const edge = (from: string, to: string, kind: string): ModelEdge => ({ id: `e${++edgeId}`, from, to, kind });
const graph = (notation: string, nodes: ModelNode[], edges: ModelEdge[]): ModelGraph => ({ notation, nodes, edges });

/** a Wardley map of components (fallback entries: nothing flows into them) */
const wardley = (ids: string[], deps: Array<[string, string]>): ModelGraph =>
  graph(
    "wardley",
    ids.map((id) => node(id, "component", id)),
    deps.map(([from, to]) => edge(from, to, "dependency")),
  );

/** `n` diamonds in a row (a → b, a → c, b → next a, c → next a) after an entry S;
 *  `back`: the last one flows to the first, so no path ever ends (flow-search.test.ts
 *  of packages/mcp drives the same map through the tools) */
function diamonds(n: number, back: boolean): ModelGraph {
  const ids = ["S"];
  const deps: Array<[string, string]> = [["S", "A0"]];
  for (let i = 0; i <= n; i++) ids.push(`A${i}`, `B${i}`, `C${i}`);
  for (let i = 0; i < n; i++)
    deps.push([`A${i}`, `B${i}`], [`A${i}`, `C${i}`], [`B${i}`, `A${i + 1}`], [`C${i}`, `A${i + 1}`]);
  if (back) deps.push([`A${n}`, "A0"]);
  return wardley(ids, deps);
}

/** a chain of `n` components N0 → N1 → … */
function chain(n: number): ModelGraph {
  const ids = Array.from({ length: n }, (_, i) => `N${i}`);
  return wardley(
    ids,
    ids.slice(1).map((id, i) => [`N${i}`, id]),
  );
}

test("the caps are pinned: SEARCH_STEPS 200_000, MAX_CYCLES 100", () => {
  assert.equal(SEARCH_STEPS, 200_000);
  assert.equal(MAX_CYCLES, 100);
});

test("flowEdgeKinds: the descriptor's graphHints, undefined without flow semantics", () => {
  const kinds = (notation: string) => flowEdgeKinds(graph(notation, [], []));
  assert.deepEqual(kinds("bpmn"), ["sequenceFlow"]);
  assert.deepEqual(kinds("dmn"), ["informationRequirement"]);
  assert.deepEqual(kinds("wardley"), ["dependency"]);
  assert.deepEqual(kinds("event-storming"), ["arrow"]);
  assert.deepEqual(kinds("context-map"), [
    "partnership",
    "shared-kernel",
    "customer-supplier",
    "upstream-downstream",
    "separate-ways",
  ]);
  for (const notation of ["team-topology", "value-chain", "markdown", "board", "no-such-notation"])
    assert.equal(kinds(notation), undefined, notation);
});

test("flowTargets: outgoing targets per node in edge order, other edge kinds left out", () => {
  const g = graph(
    "bpmn",
    [node("A", "task"), node("B", "task"), node("C", "task")],
    [edge("A", "B", "sequenceFlow"), edge("A", "C", "messageFlow"), edge("A", "C", "sequenceFlow")],
  );
  assert.deepEqual([...flowTargets(g, ["sequenceFlow"])], [["A", ["B", "C"]]]);
});

test("enumeratePaths(bpmn): top-level startEvents to the ends, labelled 'name (type)' or 'id (type)'", () => {
  const g = graph(
    "bpmn",
    [
      node("Start", "startEvent", "Order received"),
      node("Check", "userTask", "Check order"),
      node("Gw", "exclusiveGateway"),
      node("Ship", "serviceTask", "Ship order"),
      node("Done", "endEvent", "Order fulfilled"),
      node("Rejected", "endEvent", "Order rejected"),
      // a sub-process's own start is no entry of the process
      node("SubStart", "startEvent", "Inner start", { parent: "Sub" }),
      node("SubEnd", "endEvent", "Inner end", { parent: "Sub" }),
    ],
    [
      edge("Start", "Check", "sequenceFlow"),
      edge("Check", "Gw", "sequenceFlow"),
      edge("Gw", "Ship", "sequenceFlow"),
      edge("Gw", "Rejected", "sequenceFlow"),
      edge("Ship", "Done", "sequenceFlow"),
      edge("SubStart", "SubEnd", "sequenceFlow"),
      // not a flow edge of BPMN: ignored
      edge("Check", "SubStart", "messageFlow"),
    ],
  );
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 20), {
    paths: [
      [
        "Order received (startEvent)",
        "Check order (userTask)",
        "Gw (exclusiveGateway)",
        "Ship order (serviceTask)",
        "Order fulfilled (endEvent)",
      ],
      ["Order received (startEvent)", "Check order (userTask)", "Gw (exclusiveGateway)", "Order rejected (endEvent)"],
    ],
    truncated: false,
  });
});

test("enumeratePaths: an entry with no outgoing flow is a path of its own", () => {
  const g = graph("bpmn", [node("S", "startEvent", "Lonely start")], []);
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 20), {
    paths: [["Lonely start (startEvent)"]],
    truncated: false,
  });
});

test("enumeratePaths: an empty name labels by id, and a cycle label keeps it (the two forms differ)", () => {
  const g = graph(
    "bpmn",
    [node("S", "startEvent", ""), node("T", "task", ""), node("E", "endEvent")],
    [edge("S", "T", "sequenceFlow"), edge("T", "E", "sequenceFlow"), edge("T", "S", "sequenceFlow")],
  );
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 20).paths, [["S (startEvent)", "T (task)", "E (endEvent)"]]);
  assert.deepEqual(findCycles(g, ["sequenceFlow"]), [["", "", ""]]);
});

test("enumeratePaths: without entry types, the entries are nodes nothing flows into that have outgoing flow", () => {
  // X has no flow at all (no entry, no path); B is reached twice (two paths)
  const g = wardley(
    ["X", "A", "B", "C", "D"],
    [
      ["A", "B"],
      ["C", "B"],
      ["B", "D"],
    ],
  );
  assert.deepEqual(enumeratePaths(g, ["dependency"], 20), {
    paths: [
      ["A (component)", "B (component)", "D (component)"],
      ["C (component)", "B (component)", "D (component)"],
    ],
    truncated: false,
  });
});

test("enumeratePaths: a purely cyclic graph has no entry, so no path and no truncation", () => {
  const g = wardley(
    ["A", "B"],
    [
      ["A", "B"],
      ["B", "A"],
    ],
  );
  assert.deepEqual(enumeratePaths(g, ["dependency"], 20), { paths: [], truncated: false });
});

test("enumeratePaths: a cycle is cut, a path never revisits a node", () => {
  const g = graph(
    "bpmn",
    [node("S", "startEvent"), node("Work", "task"), node("Review", "task"), node("E", "endEvent")],
    [
      edge("S", "Work", "sequenceFlow"),
      edge("Work", "Review", "sequenceFlow"),
      edge("Review", "Work", "sequenceFlow"),
      edge("Review", "E", "sequenceFlow"),
    ],
  );
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 20), {
    paths: [["S (startEvent)", "Work (task)", "Review (task)", "E (endEvent)"]],
    truncated: false,
  });
});

test("enumeratePaths: the path cap, max equal to the real count is not truncated", () => {
  const g = graph(
    "bpmn",
    [
      node("S1", "startEvent"),
      node("A", "task"),
      node("B", "task"),
      node("E1", "endEvent"),
      node("S2", "startEvent"),
      node("E2", "endEvent"),
    ],
    [
      edge("S1", "A", "sequenceFlow"),
      edge("S1", "B", "sequenceFlow"),
      edge("A", "E1", "sequenceFlow"),
      edge("B", "E1", "sequenceFlow"),
      edge("S2", "E2", "sequenceFlow"),
    ],
  );
  const all = [
    ["S1 (startEvent)", "A (task)", "E1 (endEvent)"],
    ["S1 (startEvent)", "B (task)", "E1 (endEvent)"],
    ["S2 (startEvent)", "E2 (endEvent)"],
  ];
  // max equal to the real count: every path, not truncated
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 3), { paths: all, truncated: false });
  // below it: exactly max paths, truncated (the next branch, or the next entry)
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 2), { paths: all.slice(0, 2), truncated: true });
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 1), { paths: all.slice(0, 1), truncated: true });
});

test("enumeratePaths: truncated is decided at the next node to enter, even one that only leads into a cut cycle", () => {
  // after the one path S → A → E, A still tries B, whose only target A is on the path
  const g = graph(
    "bpmn",
    [node("S", "startEvent"), node("A", "task"), node("B", "task"), node("E", "endEvent")],
    [
      edge("S", "A", "sequenceFlow"),
      edge("A", "E", "sequenceFlow"),
      edge("A", "B", "sequenceFlow"),
      edge("B", "A", "sequenceFlow"),
    ],
  );
  const one = [["S (startEvent)", "A (task)", "E (endEvent)"]];
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 1), { paths: one, truncated: true });
  assert.deepEqual(enumeratePaths(g, ["sequenceFlow"], 2), { paths: one, truncated: false });
});

test("enumeratePaths: the step budget ends a search of exponentially many dead ends", () => {
  const rework = enumeratePaths(diamonds(30, true), ["dependency"], 1);
  assert.deepEqual([rework.paths.length, rework.truncated], [0, true], "the step budget ended the search");
  const wide = enumeratePaths(diamonds(30, false), ["dependency"], 5);
  assert.deepEqual([wide.paths.length, wide.truncated], [5, true], "the path cap");
});

test("enumeratePaths: one step per entered node, SEARCH_STEPS of them; a long chain does not overflow the stack", () => {
  const fits = enumeratePaths(chain(SEARCH_STEPS), ["dependency"], 20);
  assert.equal(fits.truncated, false);
  assert.equal(fits.paths.length, 1);
  assert.equal(fits.paths[0]?.length, SEARCH_STEPS);
  assert.equal(fits.paths[0]?.at(-1), `N${SEARCH_STEPS - 1} (component)`);
  assert.deepEqual(enumeratePaths(chain(SEARCH_STEPS + 1), ["dependency"], 20), { paths: [], truncated: true });
});

test("findCycles: a loop once, labelled name ?? id, the closing node repeated", () => {
  const g = graph(
    "bpmn",
    [node("S", "startEvent", "Start"), node("Work", "task", "Do work"), node("Review", "task"), node("E", "endEvent")],
    [
      edge("S", "Work", "sequenceFlow"),
      edge("Work", "Review", "sequenceFlow"),
      edge("Review", "Work", "sequenceFlow"),
      edge("Review", "E", "sequenceFlow"),
    ],
  );
  assert.deepEqual(findCycles(g, ["sequenceFlow"]), [["Do work", "Review", "Do work"]]);
});

test("findCycles: a self-loop is a cycle of one node", () => {
  const g = wardley(["X"], [["X", "X"]]);
  assert.deepEqual(findCycles(g, ["dependency"]), [["X", "X"]]);
});

test("findCycles: the same node set closed by two edges is listed once", () => {
  // two relationship patterns back from Billing to Orders: two back edges, one loop
  const g = graph(
    "context-map",
    [node("orders", "context", "Orders"), node("billing", "context", "Billing")],
    [
      edge("orders", "billing", "customer-supplier"),
      edge("billing", "orders", "partnership"),
      edge("billing", "orders", "shared-kernel"),
    ],
  );
  assert.deepEqual(findCycles(g, flowEdgeKinds(g)!), [["Orders", "Billing", "Orders"]]);
});

test("findCycles: only the given kinds count, an acyclic flow has none", () => {
  const g = graph(
    "bpmn",
    [node("A", "task"), node("B", "task")],
    [edge("A", "B", "sequenceFlow"), edge("B", "A", "messageFlow")],
  );
  assert.deepEqual(findCycles(g, ["sequenceFlow"]), []);
  assert.deepEqual(findCycles(diamonds(30, false), ["dependency"]), []);
});

test("findCycles: at most MAX_CYCLES, in node order", () => {
  const ids = Array.from({ length: MAX_CYCLES + 50 }, (_, i) => `L${i}`);
  const cycles = findCycles(
    wardley(
      ids,
      ids.map((id) => [id, id]),
    ),
    ["dependency"],
  );
  assert.equal(cycles.length, MAX_CYCLES);
  assert.deepEqual(cycles[0], ["L0", "L0"]);
  assert.deepEqual(cycles.at(-1), [`L${MAX_CYCLES - 1}`, `L${MAX_CYCLES - 1}`]);
});

test("findCycles: 30 diamonds closed into a loop (2^30 ways round) give the one back edge's cycle", () => {
  const cycles = findCycles(diamonds(30, true), ["dependency"]);
  assert.equal(cycles.length, 1);
  // the first way down (always the b branch), then back to A0
  const expected = Array.from({ length: 30 }, (_, i) => [`A${i}`, `B${i}`]).flat();
  assert.deepEqual(cycles[0], [...expected, "A30", "A0"]);
});
