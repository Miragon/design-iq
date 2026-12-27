/**
 * The DMN graph beyond the tables: knowledge sources and business knowledge
 * models are nodes of their own, an authority and a knowledge requirement
 * are edge kinds of their own next to the information requirement, each
 * element and requirement says whether the diagram (DMNDI) draws it, and a
 * typeRef the file declares is kept apart from the "string" a decision
 * variable, an input column and an output column default to. The decision
 * view (deriveDecision) reads information requirements only, so none of this
 * changes it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { deriveDecision } from "../derive.ts";
import { extractModelGraph, type ModelGraph } from "../extract.ts";

const DMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" id="Definitions_credit" name="Credit" namespace="http://example.com/credit">
  <inputData id="InputData_amount" name="Amount">
    <variable id="Variable_amount" name="amount" typeRef="number" />
  </inputData>
  <inputData id="InputData_region" name="Region">
    <variable id="Variable_region" name="region" />
  </inputData>
  <knowledgeSource id="Source_policy" name="Credit policy">
    <authorityRequirement id="AuthorityRequirement_region_policy">
      <requiredInput href="#InputData_region" />
    </authorityRequirement>
    <type>Handbook</type>
  </knowledgeSource>
  <businessKnowledgeModel id="Bkm_score" name="Risk score">
    <variable id="Variable_score" name="riskScore" />
    <authorityRequirement id="AuthorityRequirement_policy_score">
      <requiredAuthority href="#Source_policy" />
    </authorityRequirement>
  </businessKnowledgeModel>
  <decision id="limit" name="Credit limit">
    <variable id="Variable_limit" name="limit" />
    <informationRequirement id="InformationRequirement_amount">
      <requiredInput href="#InputData_amount" />
    </informationRequirement>
    <knowledgeRequirement id="KnowledgeRequirement_score">
      <requiredKnowledge href="#Bkm_score" />
    </knowledgeRequirement>
    <authorityRequirement id="AuthorityRequirement_policy_limit">
      <requiredAuthority href="#Source_policy" />
    </authorityRequirement>
    <decisionTable id="DecisionTable_limit" hitPolicy="FIRST">
      <input id="Input_amount" label="Amount">
        <inputExpression id="InputExpression_amount"><text>amount</text></inputExpression>
      </input>
      <output id="Output_limit" name="limit" typeRef="number" />
      <rule id="Rule_small">
        <inputEntry id="UnaryTests_small"><text>&lt; 1000</text></inputEntry>
        <outputEntry id="LiteralExpression_small"><text>1000</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_credit">
      <dmndi:DMNShape id="DMNShape_limit" dmnElementRef="limit"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_amount" dmnElementRef="InputData_amount"><dc:Bounds height="45" width="125" x="100" y="300" /></dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_policy" dmnElementRef="Source_policy"><dc:Bounds height="63" width="100" x="400" y="100" /></dmndi:DMNShape>
      <dmndi:DMNEdge id="DMNEdge_amount" dmnElementRef="InformationRequirement_amount"><di:waypoint x="160" y="300" /><di:waypoint x="250" y="200" /><di:waypoint x="250" y="180" /></dmndi:DMNEdge>
      <dmndi:DMNEdge id="DMNEdge_policy_limit" dmnElementRef="AuthorityRequirement_policy_limit"><di:waypoint x="400" y="130" /><di:waypoint x="340" y="140" /></dmndi:DMNEdge>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>`;

/** the same model without what the decision view does not read: knowledge sources, BKMs, their requirements */
const TABLES_ONLY = DMN.replace(/\s*<knowledgeSource[\s\S]*?<\/knowledgeSource>/, "")
  .replace(/\s*<businessKnowledgeModel[\s\S]*?<\/businessKnowledgeModel>/, "")
  .replace(/\s*<knowledgeRequirement[\s\S]*?<\/knowledgeRequirement>/, "")
  .replace(/\s*<authorityRequirement id="AuthorityRequirement_policy_limit">[\s\S]*?<\/authorityRequirement>/, "")
  .replace(/\s*<dmndi:DMNShape id="DMNShape_policy"[\s\S]*?<\/dmndi:DMNShape>/, "")
  .replace(/\s*<dmndi:DMNEdge id="DMNEdge_policy_limit"[\s\S]*?<\/dmndi:DMNEdge>/, "");

const graph = (text: string): ModelGraph => {
  const read = extractModelGraph("dmn", text);
  assert.ok(read, "the DMN reads");
  return read;
};

test("knowledge sources and business knowledge models are nodes of their own", () => {
  const nodes = graph(DMN).nodes.map((n) => [n.id, n.type, n.name]);
  assert.deepEqual(nodes, [
    ["InputData_amount", "inputData", "Amount"],
    ["InputData_region", "inputData", "Region"],
    ["limit", "decision", "Credit limit"],
    ["Source_policy", "knowledgeSource", "Credit policy"],
    ["Bkm_score", "businessKnowledgeModel", "Risk score"],
  ]);
});

test("authority and knowledge requirements are edge kinds of their own, from what is required to what requires it", () => {
  const edges = graph(DMN).edges.map((e) => [e.id, e.kind, e.from, e.to]);
  assert.deepEqual(edges, [
    ["InformationRequirement_amount", "informationRequirement", "InputData_amount", "limit"],
    ["KnowledgeRequirement_score", "knowledgeRequirement", "Bkm_score", "limit"],
    ["AuthorityRequirement_policy_limit", "authorityRequirement", "Source_policy", "limit"],
    ["AuthorityRequirement_region_policy", "authorityRequirement", "InputData_region", "Source_policy"],
    ["AuthorityRequirement_policy_score", "authorityRequirement", "Source_policy", "Bkm_score"],
  ]);
});

test("each element and requirement says whether the diagram draws it", () => {
  const read = graph(DMN);
  assert.equal(read.meta?.diagram, true);
  assert.deepEqual(
    read.nodes.map((n) => [n.id, n.extra?.drawn]),
    [
      ["InputData_amount", true],
      ["InputData_region", false],
      ["limit", true],
      ["Source_policy", true],
      ["Bkm_score", false],
    ],
  );
  assert.deepEqual(
    read.edges.map((e) => [e.id, e.extra?.drawn]),
    [
      ["InformationRequirement_amount", true],
      ["KnowledgeRequirement_score", false],
      ["AuthorityRequirement_policy_limit", true],
      ["AuthorityRequirement_region_policy", false],
      ["AuthorityRequirement_policy_score", false],
    ],
  );
});

test("a requirement without an id is named by its place, marked so with the element that contains it", () => {
  const idless = graph(DMN.replace(/<(\w+Requirement) id="[^"]*">/g, "<$1>"));
  assert.deepEqual(
    idless.edges.map((e) => [e.id, e.extra]),
    [
      ["req-0", { drawn: false, placeId: true, parent: "limit" }],
      ["req-1", { drawn: false, placeId: true, parent: "limit" }],
      ["req-2", { drawn: false, placeId: true, parent: "limit" }],
      ["req-3", { drawn: false, placeId: true, parent: "Source_policy" }],
      ["req-4", { drawn: false, placeId: true, parent: "Bkm_score" }],
    ],
  );
  // one with an id carries neither key
  assert.ok(graph(DMN).edges.every((e) => Object.keys(e.extra ?? {}).join() === "drawn"));
});

test("a file without DMNDI has no diagram, and nothing in it is drawn", () => {
  const read = graph(DMN.replace(/\s*<dmndi:DMNDI>[\s\S]*<\/dmndi:DMNDI>/, ""));
  assert.equal(read.meta?.diagram, false);
  assert.ok(read.nodes.every((n) => n.extra?.drawn === false));
  assert.ok(read.edges.every((e) => e.extra?.drawn === false));
});

test("a typeRef the file declares is kept apart from the string default", () => {
  const limit = graph(DMN).nodes.find((n) => n.id === "limit")!;
  const extra = limit.extra as {
    typeRef: string;
    typeRefDeclared: boolean;
    inputs: Array<{ typeRef: string; typeRefDeclared: boolean }>;
    outputs: Array<{ typeRef: string; typeRefDeclared: boolean }>;
  };
  // the defaults the simulation reads stay as they were
  assert.equal(extra.typeRef, "string");
  assert.equal(extra.typeRefDeclared, false, "the decision variable declares none");
  assert.deepEqual(
    extra.inputs.map((i) => [i.typeRef, i.typeRefDeclared]),
    [["string", false]],
  );
  assert.deepEqual(
    extra.outputs.map((o) => [o.typeRef, o.typeRefDeclared]),
    [["number", true]],
  );
  const typed = graph(
    DMN.replace(
      '<variable id="Variable_limit" name="limit" />',
      '<variable id="Variable_limit" name="limit" typeRef="string" />',
    ),
  ).nodes.find((n) => n.id === "limit")!;
  assert.deepEqual([typed.extra?.typeRef, typed.extra?.typeRefDeclared], ["string", true], "a declared string");
});

test("deriveDecision reads information requirements only: knowledge sources, BKMs and their requirements change nothing", () => {
  assert.deepEqual(deriveDecision(graph(DMN)), deriveDecision(graph(TABLES_ONLY)));
  const view = deriveDecision(graph(DMN));
  assert.deepEqual(view.decisions[0]!.requires, { inputData: ["InputData_amount"], decisions: [] });
  assert.deepEqual(view.stats, { decisions: 1, inputData: 2, rules: 1 });
  // the decision view's columns carry what they always carried, no more
  assert.deepEqual(Object.keys(view.decisions[0]!.inputs[0]!), ["id", "label", "expression", "typeRef", "inputValues"]);
  assert.deepEqual(Object.keys(view.decisions[0]!.outputs[0]!), ["id", "name", "label", "typeRef", "outputValues"]);
});
