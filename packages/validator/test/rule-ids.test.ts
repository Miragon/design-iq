/**
 * Every finding carries a stable ruleId — the declared hook for per-repo
 * severity config (epic #118). One representative finding per family is
 * pinned here so a typo'd or silently renamed id cannot ship.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  checkBpmnXml,
  checkDmnXml,
  checkModel,
  checkModelBaseline,
  checkSchemaModel,
  type Finding,
} from "../src/validate.ts";

const ruleOf = (findings: Finding[], pattern: RegExp): string | undefined =>
  findings.find((f) => pattern.test(f.message))?.ruleId;

test("bpmn rule families", () => {
  assert.equal(ruleOf(checkBpmnXml("<a").findings, /not well-formed/), "bpmn/xml");
  assert.equal(ruleOf(checkBpmnXml("<definitions/>").findings, /no <bpmn:process>/), "bpmn/structure");

  const tasks = Array.from({ length: 10 }, (_, i) => `<userTask id="T${i}"/>`).join("");
  const many = `<?xml version="1.0"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="p">${tasks}</process></definitions>`;
  const findings = checkBpmnXml(many, { file: "m.bpmn" }).findings;
  assert.equal(ruleOf(findings, /7±2/), "bpmn/complexity");
  assert.equal(ruleOf(findings, /is unreachable/), "bpmn/flow");
  assert.equal(ruleOf(findings, /no BPMNDI/), "bpmn/di");

  const laned = `<?xml version="1.0"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <process id="p">
    <laneSet id="ls"><lane id="L1" name="A"><flowNodeRef>S</flowNodeRef></lane></laneSet>
    <startEvent id="S"/><task id="T"/><endEvent id="E"/>
    <sequenceFlow id="f1" sourceRef="S" targetRef="T"/><sequenceFlow id="f2" sourceRef="T" targetRef="E"/>
  </process>
</definitions>`;
  assert.equal(ruleOf(checkBpmnXml(laned).findings, /not assigned to any lane/), "bpmn/lanes");
  // review H17: one id twice, a shape without bounds
  const twice = laned.replace('<task id="T"/>', '<task id="T"/><task id="T"/>');
  assert.equal(ruleOf(checkBpmnXml(twice).findings, /is used by 2 elements/), "bpmn/ids");
  const unbounded = `<?xml version="1.0"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI">
  <process id="p"><startEvent id="S"/></process>
  <bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="P" bpmnElement="p"><bpmndi:BPMNShape id="S_di" bpmnElement="S"/></bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</definitions>`;
  assert.equal(ruleOf(checkBpmnXml(unbounded).findings, /has no dc:Bounds/), "bpmn/di");
  // review of H17: what the reader under bpmn-js leaves out
  const misplaced = unbounded.replace('<startEvent id="S"/>', '<startEvent id="S"/><definitions/>');
  assert.equal(ruleOf(checkBpmnXml(misplaced).findings, /schema has no such element/), "bpmn/schema");
  const illegal = unbounded.replace('<startEvent id="S"/>', '<startEvent id="S"/><task id="1st"/>');
  assert.equal(ruleOf(checkBpmnXml(illegal).findings, /no id the visual editor reads/), "bpmn/ids");
});

test("dmn rule families", () => {
  assert.equal(ruleOf(checkDmnXml("<a").findings, /not well-formed/), "dmn/xml");
  assert.equal(ruleOf(checkDmnXml("<definitions/>").findings, /no <decision>/), "dmn/structure");

  const dmn = `<?xml version="1.0"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/">
  <decision id="d">
    <decisionTable id="t">
      <input id="i1"><inputExpression id="ie"><text>x</text></inputExpression></input>
      <output id="o1"/>
      <rule id="r1"><inputEntry id="e1"><text>1</text></inputEntry><inputEntry id="e2"><text>2</text></inputEntry><outputEntry id="e3"><text>ok</text></outputEntry></rule>
    </decisionTable>
    <informationRequirement id="req"><requiredInput href="#missing"/></informationRequirement>
  </decision>
</definitions>`;
  const findings = checkDmnXml(dmn, { file: "d.dmn" }).findings;
  assert.equal(ruleOf(findings, /input entries, expected/), "dmn/rules");
  assert.equal(ruleOf(findings, /requires 'missing'/), "dmn/requirements");
  assert.equal(ruleOf(findings, /no DMNDI section/), "dmn/di");
  const twice = dmn.replace('<output id="o1"/>', '<output id="i1"/>');
  assert.equal(ruleOf(checkDmnXml(twice).findings, /is used by 2 elements/), "dmn/ids");
  const misplaced = dmn.replace('<output id="o1"/>', '<output id="o1"/><decision id="nested"/>');
  assert.equal(ruleOf(checkDmnXml(misplaced).findings, /schema has no such element/), "dmn/schema");
});

test("baseline rule family", () => {
  assert.equal(
    ruleOf(checkModelBaseline("{ nope", { file: "t.tt", notation: "team-topology" }), /not parseable as JSON/),
    "baseline/parse",
  );
});

test("dsl rule families", () => {
  assert.equal(
    ruleOf(checkModel("component Tea [0.5, 0.5]\nTea -> Water\n", { path: "m.owm" }) ?? [], /^line 2: /),
    "wardley/parse",
  );
  assert.equal(
    ruleOf(checkModel("event Placed [0, 0]\nPlaced -> Shipped\n", { path: "b.storm" }) ?? [], /^line 2: /),
    "event-storming/parse",
  );
});

test("board rule families", () => {
  const header = `{"format":"structured-model","meta":{},"version":1}`;
  assert.equal(
    ruleOf(checkModelBaseline(`${header}\n{`, { file: "a.board", notation: "board" }), /is no JSON/),
    "board/parse",
  );
  const nested = `${header}\n{"file":"b.board","id":"n","kind":"node","type":"model"}\n`;
  assert.equal(
    ruleOf(checkModel(nested, { path: "a.board" }) ?? [], /cannot be shown on a board/),
    "board/nested-board",
  );
  const shown = `${header}\n{"file":"old/m.bpmn","id":"n","kind":"node","type":"model"}\n`;
  const models = [{ path: "new/m.bpmn", notation: "bpmn", id: "m" }];
  assert.equal(ruleOf(checkModel(shown, { path: "a.board", models }) ?? [], /moved to/), "refs/stale-path");
  assert.equal(ruleOf(checkModel(shown, { path: "a.board", models: [] }) ?? [], /deleted or renamed/), "refs/dangling");
});

test("schema-model rule families", () => {
  const ids = (raw: string, notation: string): string[] => checkSchemaModel(raw, { notation }).map((f) => f.ruleId);
  assert.deepEqual(ids('{"nodes": [{"id": "tt-root"}]}', "team-topology").slice(0, 1), ["team-topology/schema"]);
  assert.deepEqual(ids("[]", "context-map"), ["context-map/schema"]);
  assert.deepEqual(
    ids('{"relationships": [{"id": "r", "from": "a", "to": "b", "pattern": "partnership"}]}', "context-map"),
    ["context-map/semantics", "context-map/semantics"],
  );
  assert.deepEqual(ids("[]", "value-chain"), ["value-chain/schema"]);
});

test("team topology interaction rule families", () => {
  const box = (x: number, y: number, width: number, height: number) => ({
    position: { x, y },
    size: { width, height },
  });
  const team = (id: string, type: string, x: number, y: number) => ({ id, type, label: id, ...box(x, y, 100, 50) });
  const doc = JSON.stringify({
    version: 3,
    title: "T",
    nodes: [team("app", "platform", 0, 0), team("base", "stream-aligned", 0, 100)],
    interactions: [
      { id: "svc", mode: "x-as-a-service", ...box(40, 40, 20, 70) },
      { id: "again", mode: "collaboration", ...box(10, 40, 20, 70) },
      { id: "loose", mode: "collaboration", ...box(500, 500, 20, 20) },
    ],
    flows: [],
    annotations: [],
  });
  const findings = checkSchemaModel(doc, { notation: "team-topology" });
  assert.equal(ruleOf(findings, /is not seated on two teams/), "team-topology/interaction-ends");
  assert.equal(ruleOf(findings, /connects already/), "team-topology/interaction-duplicate");
  assert.equal(ruleOf(findings, /the provider sits below/), "team-topology/interaction-direction");
  assert.ok(findings.every((f) => f.severity === "WARN"));
});
