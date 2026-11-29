import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkBpmnXml } from "../src/validate.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (p: string): string => readFileSync(join(HERE, "fixtures", "content-repo", "processes", p), "utf8");

test("checkBpmnXml: a valid fixture has no ERROR findings", () => {
  const { findings } = checkBpmnXml(fixture("order-to-cash/order-to-cash.bpmn"), { file: "order-to-cash.bpmn" });
  const errors = findings.filter((f) => f.severity === "ERROR");
  assert.deepEqual(errors, [], `unexpected errors: ${JSON.stringify(errors)}`);
});

test("checkBpmnXml: non-BPMN xml → 'no <bpmn:process>' error", () => {
  const { findings } = checkBpmnXml("<not-bpmn/>");
  assert.ok(findings.some((f) => f.severity === "ERROR" && f.message.includes("no <bpmn:process>")));
});

test("checkBpmnXml: malformed xml → 'not well-formed' error", () => {
  const { findings } = checkBpmnXml("<a><b></a>");
  assert.ok(findings.some((f) => f.severity === "ERROR" && f.message.includes("not well-formed")));
});

test("checkBpmnXml: callActivity link integrity is checked against processIds", () => {
  const xml = fixture("order-to-cash/order-to-cash.bpmn");
  const { called } = checkBpmnXml(xml, { file: "x" });
  if (called.length === 0) return; // fixture has no callActivity — nothing to assert
  const missing = checkBpmnXml(xml, { file: "x", processIds: new Set() });
  assert.ok(
    missing.findings.some((f) => f.severity === "WARN" && f.message.includes("not a process in this repo")),
    "an unknown calledElement should warn",
  );
  const present = checkBpmnXml(xml, { file: "x", processIds: new Set(called) });
  assert.ok(
    !present.findings.some((f) => f.message.includes("not a process in this repo")),
    "a known calledElement should not warn",
  );
});

// #190: a group as bpmn-js writes it — the bpmn:Category root element, the
// group itself (here on the collaboration, where a group drawn over a pool
// lands) and the categoryValueRef bpmn-js stamps on every flow element the
// group encloses. None of it is flow structure; only the group's shape counts
const withGroup = (groupDi: boolean): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Defs" targetNamespace="http://example.com">
  <bpmn:collaboration id="Collab">
    <bpmn:participant id="Pool" name="Team" processRef="p" />
    <bpmn:group id="Group_story" categoryValueRef="CategoryValue_story" />
  </bpmn:collaboration>
  <bpmn:process id="p" isExecutable="false">
    <bpmn:group id="Group_inner" categoryValueRef="CategoryValue_story" />
    <bpmn:startEvent id="Start"><bpmn:outgoing>F1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="Task_submit" name="Submit application">
      <bpmn:categoryValueRef>CategoryValue_story</bpmn:categoryValueRef>
      <bpmn:incoming>F1</bpmn:incoming><bpmn:outgoing>F2</bpmn:outgoing>
    </bpmn:task>
    <bpmn:endEvent id="End"><bpmn:incoming>F2</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_submit" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_submit" targetRef="End">
      <bpmn:categoryValueRef>CategoryValue_story</bpmn:categoryValueRef>
    </bpmn:sequenceFlow>
  </bpmn:process>
  <bpmn:category id="Category_story">
    <bpmn:categoryValue id="CategoryValue_story" value="Apply" />
  </bpmn:category>
  <bpmndi:BPMNDiagram id="D">
    <bpmndi:BPMNPlane id="Plane" bpmnElement="Collab">
      <bpmndi:BPMNShape id="Pool_di" bpmnElement="Pool" isHorizontal="true"><dc:Bounds x="0" y="0" width="600" height="250" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Start_di" bpmnElement="Start"><dc:Bounds x="80" y="100" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_submit_di" bpmnElement="Task_submit"><dc:Bounds x="170" y="78" width="100" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_di" bpmnElement="End"><dc:Bounds x="330" y="100" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="F1_di" bpmnElement="F1"><di:waypoint x="116" y="118" /><di:waypoint x="170" y="118" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="F2_di" bpmnElement="F2"><di:waypoint x="270" y="118" /><di:waypoint x="330" y="118" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNShape id="Group_story_di" bpmnElement="Group_story"><dc:Bounds x="150" y="40" width="250" height="150" /></bpmndi:BPMNShape>
      ${groupDi ? '<bpmndi:BPMNShape id="Group_inner_di" bpmnElement="Group_inner"><dc:Bounds x="160" y="60" width="120" height="110" /></bpmndi:BPMNShape>' : ""}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

test("checkBpmnXml: groups with their category and categoryValueRefs validate clean (#190)", () => {
  const { findings } = checkBpmnXml(withGroup(true), { file: "grouped.bpmn" });
  assert.deepEqual(findings, [], `unexpected findings: ${JSON.stringify(findings)}`);
});

test("checkBpmnXml: a group without its BPMNDI shape is a DI error (#190)", () => {
  const { findings } = checkBpmnXml(withGroup(false), { file: "grouped.bpmn" });
  assert.deepEqual(
    findings.map((f) => `${f.severity} ${f.ruleId} ${f.message}`),
    ["ERROR bpmn/di Group_inner has no BPMNDI shape/edge (breaks the visual editor)"],
  );
});

// #189: element colours as bpmn-js' setColor writes them — BPMN in Color
// (color:*) plus the legacy bioc:* pair on shapes, border-only on edges, the
// label colour on its BPMNLabel. Layout attributes only: nothing to report
test("checkBpmnXml: coloured shapes, edges and labels validate clean (#189)", () => {
  const coloured = withGroup(true)
    .replace(
      'xmlns:di="http://www.omg.org/spec/DD/20100524/DI"',
      'xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:bioc="http://bpmn.io/schema/bpmn/biocolor/1.0" xmlns:color="http://www.omg.org/spec/BPMN/non-normative/color/1.0"',
    )
    .replace(
      '<bpmndi:BPMNShape id="Task_submit_di" bpmnElement="Task_submit">',
      '<bpmndi:BPMNShape id="Task_submit_di" bpmnElement="Task_submit" bioc:stroke="#831311" bioc:fill="#ffcdd2" color:background-color="#ffcdd2" color:border-color="#831311">',
    )
    .replace(
      '<bpmndi:BPMNEdge id="F2_di" bpmnElement="F2">',
      '<bpmndi:BPMNEdge id="F2_di" bpmnElement="F2" bioc:stroke="#205022" color:border-color="#205022">',
    )
    .replace(
      '<bpmndi:BPMNShape id="End_di" bpmnElement="End"><dc:Bounds x="330" y="100" width="36" height="36" /></bpmndi:BPMNShape>',
      '<bpmndi:BPMNShape id="End_di" bpmnElement="End" bioc:stroke="#205022" bioc:fill="#c8e6c9" color:background-color="#c8e6c9" color:border-color="#205022"><dc:Bounds x="330" y="100" width="36" height="36" /><bpmndi:BPMNLabel color:color="#205022"><dc:Bounds x="320" y="143" width="56" height="14" /></bpmndi:BPMNLabel></bpmndi:BPMNShape>',
    );
  assert.equal((coloured.match(/color:border-color=/g) ?? []).length, 3, "the fixture carries the colours");
  const { findings } = checkBpmnXml(coloured, { file: "coloured.bpmn" });
  assert.deepEqual(findings, [], `unexpected findings: ${JSON.stringify(findings)}`);
});

// #183: a new model starts as one unnamed none start event. Every element of
// these models is drawn, so only the flow rules can speak
const drawn = (
  body: string,
  {
    shapes,
    edges = [],
    collaboration = "",
    otherProcesses = "",
  }: { shapes: string[]; edges?: string[]; collaboration?: string; otherProcesses?: string },
): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Defs" targetNamespace="http://example.com">
  ${collaboration ? `<bpmn:collaboration id="Collab">${collaboration}</bpmn:collaboration>` : ""}
  <bpmn:process id="P" isExecutable="false">${body}</bpmn:process>
  ${otherProcesses}
  <bpmndi:BPMNDiagram id="Diagram">
    <bpmndi:BPMNPlane id="Plane" bpmnElement="${collaboration ? "Collab" : "P"}">
      ${shapes.map((id) => `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="0" y="0" width="36" height="36" /></bpmndi:BPMNShape>`).join("")}
      ${edges.map((id) => `<bpmndi:BPMNEdge id="${id}_di" bpmnElement="${id}"><di:waypoint x="0" y="0" /><di:waypoint x="9" y="9" /></bpmndi:BPMNEdge>`).join("")}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
const flowFindings = (xml: string): string[] =>
  checkBpmnXml(xml, { file: "draft.bpmn" }).findings.map((f) => `${f.severity} ${f.ruleId} ${f.message}`);

test("checkBpmnXml: a model holding only one none start event is a fresh draft, no dead end (#183)", () => {
  assert.deepEqual(flowFindings(drawn('<bpmn:startEvent id="S" />', { shapes: ["S"] })), []);
  // the modeller wrapped the draft in a pool: still a draft
  const pooled = drawn('<bpmn:startEvent id="S" />', {
    shapes: ["Pool", "S"],
    collaboration: '<bpmn:participant id="Pool" name="Sales" processRef="P" />',
  });
  assert.deepEqual(flowFindings(pooled), []);
});

test("checkBpmnXml: a second flow node, a trigger or any flow ends the fresh draft, every rule applies (#183)", () => {
  const deadEnd = (id: string, process = "P"): string =>
    `ERROR bpmn/flow ${id} is a dead end (no outgoing flow, process ${process})`;
  assert.deepEqual(flowFindings(drawn('<bpmn:startEvent id="S" /><bpmn:task id="T" />', { shapes: ["S", "T"] })), [
    deadEnd("S"),
    "ERROR bpmn/flow T is unreachable (no incoming flow, process P)",
    deadEnd("T"),
  ]);
  assert.deepEqual(
    flowFindings(drawn('<bpmn:startEvent id="S1" /><bpmn:startEvent id="S2" />', { shapes: ["S1", "S2"] })),
    ["ERROR bpmn/flow expected exactly one start event in process P, found 2", deadEnd("S1"), deadEnd("S2")],
  );
  const timer = '<bpmn:startEvent id="S"><bpmn:timerEventDefinition id="Timer" /></bpmn:startEvent>';
  assert.deepEqual(flowFindings(drawn(timer, { shapes: ["S"] })), [deadEnd("S")]);
  const flowIn = '<bpmn:startEvent id="S" /><bpmn:sequenceFlow id="F" sourceRef="Gone" targetRef="S" />';
  assert.deepEqual(flowFindings(drawn(flowIn, { shapes: ["S"], edges: ["F"] })), [
    "ERROR bpmn/flow sequenceFlow F references missing node 'Gone' (process P)",
    "ERROR bpmn/flow start event S has incoming flows",
    deadEnd("S"),
  ]);
  const messaged = drawn('<bpmn:startEvent id="S" />', {
    shapes: ["Pool", "Customer", "S"],
    edges: ["M"],
    collaboration:
      '<bpmn:participant id="Pool" name="Sales" processRef="P" /><bpmn:participant id="Customer" name="Customer" />' +
      '<bpmn:messageFlow id="M" sourceRef="Customer" targetRef="S" />',
  });
  assert.deepEqual(flowFindings(messaged), [deadEnd("S")]);
  const poolsMessaged = drawn('<bpmn:startEvent id="S" />', {
    shapes: ["Pool", "Customer", "S"],
    edges: ["M"],
    collaboration:
      '<bpmn:participant id="Pool" name="Sales" processRef="P" /><bpmn:participant id="Customer" name="Customer" />' +
      '<bpmn:messageFlow id="M" sourceRef="Customer" targetRef="Pool" />',
  });
  assert.deepEqual(flowFindings(poolsMessaged), [deadEnd("S")], "a message flow between the pools is a flow too");
  // the draft is the whole model: a lone start event in each of two processes, or
  // one next to a complete process, is no new model
  const lonely = '<bpmn:process id="Q" isExecutable="false"><bpmn:startEvent id="S2" /></bpmn:process>';
  const twoPools = drawn('<bpmn:startEvent id="S1" />', {
    shapes: ["Pool", "Customer", "S1", "S2"],
    collaboration:
      '<bpmn:participant id="Pool" name="Sales" processRef="P" />' +
      '<bpmn:participant id="Customer" name="Customer" processRef="Q" />',
    otherProcesses: lonely,
  });
  assert.deepEqual(flowFindings(twoPools), [deadEnd("S1"), deadEnd("S2", "Q")]);
  // without pools the plane shows P alone: S2's shape is one bpmn-js drops (review of H17)
  assert.deepEqual(
    flowFindings(drawn('<bpmn:startEvent id="S1" />', { shapes: ["S1", "S2"], otherProcesses: lonely })),
    [
      deadEnd("S1"),
      deadEnd("S2", "Q"),
      "WARN bpmn/di the diagram shows process P, not Q: the visual editor draws none of Q's elements (S2) and " +
        "drops their 1 shape or edge with its next save. Move the elements into P, or give each process a pool",
    ],
  );
  const complete =
    '<bpmn:startEvent id="S1" /><bpmn:task id="T" /><bpmn:endEvent id="E" />' +
    '<bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="T" /><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />';
  const nextToComplete = drawn(complete, {
    shapes: ["Pool", "Customer", "S1", "T", "E", "S2"],
    edges: ["F1", "F2"],
    collaboration:
      '<bpmn:participant id="Pool" name="Sales" processRef="P" />' +
      '<bpmn:participant id="Customer" name="Customer" processRef="Q" />',
    otherProcesses: lonely,
  });
  assert.deepEqual(flowFindings(nextToComplete), [deadEnd("S2", "Q")]);
  // an embedded sub-process is no new model: its lone start event stays a dead end
  const embedded =
    '<bpmn:startEvent id="S" /><bpmn:subProcess id="Sub"><bpmn:startEvent id="Inner" /></bpmn:subProcess>' +
    '<bpmn:endEvent id="E" /><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />' +
    '<bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />';
  assert.deepEqual(flowFindings(drawn(embedded, { shapes: ["S", "Sub", "Inner", "E"], edges: ["F1", "F2"] })), [
    "ERROR bpmn/flow Inner is a dead end (no outgoing flow, subProcess Sub)",
  ]);
});
