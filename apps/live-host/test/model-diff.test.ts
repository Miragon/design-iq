/**
 * changedElementIds (src/domain/model-diff.ts) — which elements a save
 * touched, from two ModelGraphs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { extractModelGraph, type ModelGraph } from "@designiq/notations/extract";

import { changedElementIds, MAX_CHANGED_IDS } from "../src/domain/model-diff.ts";

const base: ModelGraph = {
  notation: "bpmn",
  nodes: [
    { id: "Start", type: "startEvent", name: "Order received" },
    { id: "Task_1", type: "userTask", name: "Check order", extra: { lane: "Sales" } },
    { id: "End", type: "endEvent", name: "Order shipped" },
  ],
  edges: [{ id: "Flow_1", from: "Start", to: "Task_1", kind: "sequenceFlow" }],
};

test("identical graphs → nothing changed", () => {
  assert.deepEqual(changedElementIds(base, structuredClone(base)), []);
});

test("a renamed node, a re-laned node, a re-routed edge and a NEW element are reported; a removed one is not", () => {
  const next: ModelGraph = {
    notation: "bpmn",
    nodes: [
      { id: "Start", type: "startEvent", name: "Order received" },
      { id: "Task_1", type: "userTask", name: "Check order", extra: { lane: "Support" } }, // re-laned
      { id: "Task_2", type: "serviceTask", name: "Bill customer" }, // new
      // End removed
    ],
    edges: [
      { id: "Flow_1", from: "Start", to: "Task_2", kind: "sequenceFlow" }, // re-routed
      { id: "Flow_2", from: "Task_2", to: "Task_1", kind: "sequenceFlow" }, // new
    ],
  };
  assert.deepEqual(changedElementIds(base, next), ["Task_1", "Task_2", "Flow_1", "Flow_2"]);
});

test("key order is not a change; a missing side counts as everything new / nothing", () => {
  const reordered: ModelGraph = {
    ...base,
    nodes: base.nodes.map((n) => ({
      ...(n.name ? { name: n.name } : {}),
      type: n.type,
      id: n.id,
      ...(n.extra ? { extra: n.extra } : {}),
    })),
  };
  assert.deepEqual(changedElementIds(base, reordered), []);
  assert.deepEqual(changedElementIds(undefined, base), ["Start", "Task_1", "End", "Flow_1"]);
  assert.deepEqual(changedElementIds(base, undefined), []);
});

test("capped at MAX_CHANGED_IDS — the client renders no more outlines anyway", () => {
  const big: ModelGraph = {
    notation: "bpmn",
    nodes: Array.from({ length: MAX_CHANGED_IDS + 20 }, (_, i) => ({ id: `N${i}`, type: "task" })),
    edges: [],
  };
  assert.equal(changedElementIds(undefined, big).length, MAX_CHANGED_IDS);
});

/** a DMN whose requirements name no id: the graph names them by their place */
const dmn = (inputs: string[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_1" name="Postage" namespace="http://camunda.org/schema/1.0/dmn">
  <decision id="postage" name="Postage">
${inputs.map((input) => `    <informationRequirement><requiredInput href="#${input}" /></informationRequirement>`).join("\n")}
    <knowledgeRequirement><requiredKnowledge href="#Bkm_rate" /></knowledgeRequirement>
    <decisionTable id="Table_1"><output id="Output_1" name="postage" typeRef="number" /></decisionTable>
  </decision>
${inputs.map((input) => `  <inputData id="${input}" name="${input}" />`).join("\n")}
  <businessKnowledgeModel id="Bkm_rate" name="Rate" />
</definitions>`;

test("an agent's selection names only ids the document names: no req-<n> of a requirement without an id (#608)", () => {
  const before = extractModelGraph("processes/postage.dmn", dmn(["InputData_weight"]));
  const after = extractModelGraph("processes/postage.dmn", dmn(["InputData_zone", "InputData_weight"]));
  assert.ok(before && after);
  // the extractor still names them by their place, marked as such
  assert.ok(after.edges.some((e) => /^req-\d+$/.test(e.id) && e.extra?.placeId === true));
  const changed = changedElementIds(before, after);
  // its requirement has no id to show, but it is part of the decision that
  // requires the input, so the decision is what changed
  assert.deepEqual(changed, ["InputData_zone", "postage"], "the new input and the decision that now requires it");
  assert.ok(!changed.some((id) => id.startsWith("req-")));
  assert.deepEqual(
    changedElementIds(undefined, after).filter((id) => id.startsWith("req-")),
    [],
    "not even on a first save",
  );
  // an element without an id names nothing either
  const idless: ModelGraph = { notation: "dmn", nodes: [{ id: "", type: "decision" }], edges: [] };
  assert.deepEqual(changedElementIds(undefined, idless), []);
});

test("a requirement with an id is an element like any other", () => {
  const named = (text: string): string =>
    text.replace("<informationRequirement>", '<informationRequirement id="Requirement_weight">');
  const before = extractModelGraph("processes/postage.dmn", named(dmn(["InputData_weight"])));
  const after = extractModelGraph(
    "processes/postage.dmn",
    named(dmn(["InputData_weight"])).replace("#InputData_weight", "#Bkm_rate"),
  );
  assert.ok(before && after);
  assert.ok(after.edges.some((e) => e.id === "Requirement_weight" && e.extra?.placeId === undefined));
  assert.ok(changedElementIds(before, after).includes("Requirement_weight"));
});

/** decisions, a knowledge source and a BKM as `[tag, id, requirements]`, no requirement with an id */
const drd = (...elements: Array<[tag: string, id: string, requirements: string[]]>): ModelGraph => {
  const graph = extractModelGraph(
    "processes/drd.dmn",
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_1" name="Drd">
${elements.map(([tag, id, requirements]) => `<${tag} id="${id}" name="${id}">${requirements.join("")}</${tag}>`).join("\n")}
</definitions>`,
  );
  assert.ok(graph);
  return graph;
};
const needs = (input: string): string =>
  `<informationRequirement><requiredInput href="#${input}" /></informationRequirement>`;
const authority = (source: string): string =>
  `<authorityRequirement><requiredAuthority href="#${source}" /></authorityRequirement>`;
const knowledge = (bkm: string): string =>
  `<knowledgeRequirement><requiredKnowledge href="#${bkm}" /></knowledgeRequirement>`;

test("a requirement without an id added, changed or removed is a change of the element that contains it", () => {
  const before = drd(["decision", "A", [needs("x")]], ["decision", "B", [needs("y"), needs("z")]]);
  const added = drd(["decision", "A", [needs("w"), needs("x")]], ["decision", "B", [needs("y"), needs("z")]]);
  // B's requirements only moved from req-1 and req-2 to req-2 and req-3
  assert.notDeepEqual(
    before.edges.filter((e) => e.to === "B").map((e) => e.id),
    added.edges.filter((e) => e.to === "B").map((e) => e.id),
  );
  assert.deepEqual(changedElementIds(before, added), ["A"]);
  assert.deepEqual(changedElementIds(added, before), ["A"], "removed");
  const changed = drd(["decision", "A", [needs("x")]], ["decision", "B", [needs("y"), needs("w")]]);
  assert.deepEqual(changedElementIds(before, changed), ["B"], "requires another input");

  // a knowledge source and a business knowledge model contain requirements too
  const sources = (law: string[], rate: string[]): ModelGraph =>
    drd(["knowledgeSource", "Law", law], ["businessKnowledgeModel", "Rate", rate]);
  assert.deepEqual(changedElementIds(sources([], []), sources([authority("Eu")], [])), ["Law"]);
  assert.deepEqual(changedElementIds(sources([], []), sources([], [knowledge("Base")])), ["Rate"]);
});

test("the order of requirements without an id is no change, one more of the same is", () => {
  const one = drd(["decision", "A", [needs("x"), needs("y")]]);
  assert.deepEqual(changedElementIds(one, drd(["decision", "A", [needs("y"), needs("x")]])), []);
  assert.deepEqual(changedElementIds(one, drd(["decision", "A", [needs("x"), needs("y"), needs("y")]])), ["A"]);
});

test("a decision without an id names nothing, whatever it requires", () => {
  const anonymous = drd(["decision", "", [needs("x")]], ["decision", "B", [needs("y")]]);
  const more = drd(["decision", "", [needs("x"), needs("w")]], ["decision", "B", [needs("y")]]);
  assert.deepEqual(changedElementIds(anonymous, more), []);
});

test("a connection without an id is no part of either end: nothing stands for it", () => {
  const chain = (connections: object[]): ModelGraph | undefined =>
    extractModelGraph(
      "chains/x.vc.json",
      JSON.stringify({ elements: [{ id: "sales" }, { id: "billing" }], connections }),
    );
  const idless = { source: "sales", target: "billing" };
  assert.equal(chain([idless])?.edges[0]?.extra?.placeId, true);
  assert.deepEqual(changedElementIds(chain([]), chain([idless])), []);
  assert.deepEqual(
    changedElementIds(chain([]), chain([idless, { id: "own", ...idless }])),
    ["own"],
    "one with an id is an element",
  );
});

test("a node with a made-up id, or none at all, is not reported either", () => {
  const graph: ModelGraph = {
    notation: "x",
    nodes: [
      { id: "node-0", type: "box", extra: { placeId: true } },
      { id: undefined as unknown as string, type: "team" }, // a .tt team without an id: the parse is untyped
    ],
    edges: [],
  };
  assert.deepEqual(changedElementIds(undefined, graph), []);
});
