/**
 * Synthetic models near the size cap (MAX_DOC_BYTES, 8,000,000 bytes), as the
 * engine kit's K13 builds them: a board, a value chain, a decision table and a
 * requirements diagram, each the largest of its shape whose text stays within
 * `share` of the cap. The engine-stall test runs attempts on them; the
 * modeler-near-cap test loads and saves the first three through the modeler's
 * app-only tools. Two more whose answers grow
 * past the file: a process whose findings take about three times its bytes, and
 * a decision table whose long rule ids its analysis and its test runs list.
 */
import assert from "node:assert/strict";

import { docCodecForPath } from "@designiq/notations/codecs";

import { KIT_MAX_DOC_BYTES } from "../../../packages/model-engines/test/engine-kit.ts";

type Attrs = Record<string, unknown>;

/** `build(n)` for the largest n whose text stays within `share` of the size cap, by the bytes of one more element */
export function nearCap(build: (n: number) => string, share: number, sample: number): string {
  const per = (Buffer.byteLength(build(sample * 2)) - Buffer.byteLength(build(sample))) / sample;
  const base = Buffer.byteLength(build(0));
  return build(Math.floor((KIT_MAX_DOC_BYTES * share - base) / per));
}

/**
 * A board of notes in rows of 200, by default about 95 % of the size cap, every
 * second note over half of the one before it: tidy moves half the notes (the
 * engine kit's costliest tidy near the cap, engine-kit-board.test.ts "K13 timings").
 */
export function largeBoard(share = 0.95): string {
  const codec = docCodecForPath("large.board");
  assert.ok(codec, "a board has its codec");
  return nearCap(
    (n) => {
      const elements: Record<string, Attrs> = {};
      for (let i = 0; i < n; i++) {
        const c = i % 200;
        const id = `n_${String(i).padStart(8, "0")}`;
        elements[id] = {
          kind: "node",
          type: "text",
          text: `Note ${id} of the large board.`,
          x: 100_000 + Math.floor(c / 2) * 720 + (c % 2) * 200,
          y: 100_000 + Math.floor(i / 200) * 240,
          width: 280,
          height: 160,
          z: "a",
        };
      }
      return codec.encode({ elements, meta: { title: "Large", version: 1 } });
    },
    share,
    1_000,
  );
}

export const stepId = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(6, "0")}`;

/** a large chain's step name: a sentence */
const plainName = (i: number): string => `Step ${i} of the large chain`;

/**
 * A step name that quotes: its quotes and backslashes are escaped in the chain's
 * JSON and once more in a request that carries the text, which then takes about
 * 1.4 times the text's bytes, past 10 MiB near the cap
 */
export const quotingName = (i: number): string => `"Step ${i}" said ${'"\\"'.repeat(64)}`;

/**
 * Rows of 40 steps in sequence, every third with a sub-step and its org unit, by
 * default about 93 % of the size cap (engine-kit-value-chain.test.ts's large
 * chain): a splice after the first step pushes nearly every element and routes
 * its connections, a redraw lays the whole chain out anew. `name` names each step.
 */
export function largeChain(share = 0.93, name: (i: number) => string = plainName): string {
  const box = (x: number, y: number, width: number) => ({ x, y, width, height: 60 });
  const route = (x1: number, y1: number, x2: number, y2: number) => [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
  return nearCap(
    (n) => {
      const elements: Attrs[] = [];
      const connections: Attrs[] = [];
      for (let i = 0; i < n; i++) {
        const x = 40 + (i % 40) * 220;
        const y = 40 + Math.floor(i / 40) * 400;
        const step = stepId("step", i);
        elements.push({ id: step, elementType: "step", name: name(i), bounds: box(x, y, 160) });
        if (i % 40 > 0) {
          connections.push({
            id: `seq-${i}`,
            connectionType: "sequence",
            source: stepId("step", i - 1),
            target: step,
            waypoints: route(x - 60, y + 30, x + 30, y + 30),
          });
        }
        if (i % 3 !== 0) continue;
        const sub = stepId("sub", i);
        const org = stepId("org", i);
        elements.push({ id: sub, elementType: "step", name: sub, bounds: box(x, y + 120, 160) });
        elements.push({ id: org, elementType: "orgUnit", name: org, bounds: box(x + 15, y + 240, 130) });
        connections.push(
          {
            id: `hier-${i}`,
            connectionType: "hierarchy",
            source: step,
            target: sub,
            waypoints: route(x + 80, y + 60, x + 80, y + 120),
          },
          {
            id: `assign-${i}`,
            connectionType: "assignment",
            source: sub,
            target: org,
            waypoints: route(x + 80, y + 180, x + 80, y + 240),
          },
        );
      }
      return `${JSON.stringify({ schemaVersion: 1, meta: { name: "Large" }, elements, connections }, null, 2)}\n`;
    },
    share,
    600,
  );
}

const SEGMENTS = ['"gold"', '"silver"', '"bronze"', '"gold","silver"'];

/**
 * A decision table of rules on three inputs, by default about 92 % of the size
 * cap, written as dmn-moddle formats it (engine-kit-dmn.test.ts's large table): a
 * rule added at its top and a cell set run dmn-moddle's read and write, the cell
 * checks, the analysis before and after and the gate's validation of both texts.
 */
export function largeDecision(share = 0.92): string {
  return nearCap(
    (n) => {
      const rules: string[] = [];
      for (let i = 0; i < n; i++) {
        const id = String(i).padStart(8, "0");
        const entry = (tag: string, entryId: string, text: string): string =>
          `        <${tag} id="${entryId}">\n          <text>${text}</text>\n        </${tag}>`;
        rules.push(
          [
            `      <rule id="Rule_${id}">`,
            `        <description>Rule ${i} of the large table.</description>`,
            entry("inputEntry", `UnaryTests_${id}_segment`, SEGMENTS[i % SEGMENTS.length]!),
            entry("inputEntry", `UnaryTests_${id}_amount`, `[${i}..${i + 10}]`),
            entry("inputEntry", `UnaryTests_${id}_count`, i % 3 === 0 ? "-" : `&lt; ${i % 7}`),
            entry("outputEntry", `LiteralExpression_${id}`, i % 2 === 0 ? '"approve"' : '"reject"'),
            "      </rule>",
          ].join("\n"),
        );
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
  <inputData id="InputData_segment" name="Segment">
    <variable id="Variable_segment" name="segment" typeRef="string" />
  </inputData>
  <decision id="large" name="Large">
    <variable id="Variable_large" name="result" typeRef="string" />
    <informationRequirement id="InformationRequirement_segment">
      <requiredInput href="#InputData_segment" />
    </informationRequirement>
    <decisionTable id="DecisionTable_large" hitPolicy="FIRST">
      <input id="Input_segment" label="Segment">
        <inputExpression id="InputExpression_segment" typeRef="string">
          <text>segment</text>
        </inputExpression>
        <inputValues id="InputValues_segment">
          <text>"gold","silver","bronze"</text>
        </inputValues>
      </input>
      <input id="Input_amount" label="Amount">
        <inputExpression id="InputExpression_amount" typeRef="number">
          <text>amount</text>
        </inputExpression>
      </input>
      <input id="Input_count" label="Count">
        <inputExpression id="InputExpression_count" typeRef="number">
          <text>count</text>
        </inputExpression>
      </input>
      <output id="Output_result" name="result" typeRef="string">
        <outputValues id="OutputValues_result">
          <text>"approve","reject"</text>
        </outputValues>
      </output>
${rules.join("\n")}
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_large">
      <dmndi:DMNShape id="DMNShape_large" dmnElementRef="large">
        <dc:Bounds height="80" width="180" x="160" y="100" />
      </dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_segment" dmnElementRef="InputData_segment">
        <dc:Bounds height="45" width="125" x="187" y="260" />
      </dmndi:DMNShape>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
    },
    share,
    1_000,
  );
}

/**
 * A requirements diagram of decisions, each reading an input data of its own,
 * drawn in rows of 100, about 92 % of the size cap, written as dmn-moddle formats
 * it (dmn-drd.test.ts's K13 diagram): a redraw lays out every shape and routes
 * every requirement anew, the costliest of the DMN layout modes near the cap.
 */
export function largeDiagram(share = 0.92): string {
  return nearCap(
    (n) => {
      const drg: string[] = [];
      const di: string[] = [];
      for (let i = 0; i < n; i++) {
        const x = 160 + (i % 100) * 240;
        const y = 80 + Math.floor(i / 100) * 300;
        drg.push(
          [
            `  <inputData id="InputData_${i}" name="Input ${i}">`,
            `    <variable id="Variable_in_${i}" name="in${i}" typeRef="number" />`,
            "  </inputData>",
            `  <decision id="Decision_${i}" name="Decision ${i}">`,
            `    <variable id="Variable_d_${i}" name="d${i}" typeRef="number" />`,
            `    <informationRequirement id="InformationRequirement_${i}">`,
            `      <requiredInput href="#InputData_${i}" />`,
            "    </informationRequirement>",
            `    <literalExpression id="LiteralExpression_${i}">`,
            `      <text>in${i} * 2</text>`,
            "    </literalExpression>",
            "  </decision>",
          ].join("\n"),
        );
        di.push(
          [
            `      <dmndi:DMNShape id="DMNShape_d_${i}" dmnElementRef="Decision_${i}">`,
            `        <dc:Bounds height="80" width="180" x="${x}" y="${y}" />`,
            "      </dmndi:DMNShape>",
            `      <dmndi:DMNShape id="DMNShape_in_${i}" dmnElementRef="InputData_${i}">`,
            `        <dc:Bounds height="45" width="125" x="${x + 27}" y="${y + 160}" />`,
            "      </dmndi:DMNShape>",
            `      <dmndi:DMNEdge id="DMNEdge_${i}" dmnElementRef="InformationRequirement_${i}">`,
            `        <di:waypoint x="${x + 90}" y="${y + 160}" />`,
            `        <di:waypoint x="${x + 90}" y="${y + 100}" />`,
            `        <di:waypoint x="${x + 90}" y="${y + 80}" />`,
            "      </dmndi:DMNEdge>",
          ].join("\n"),
        );
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
${drg.join("\n")}
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_large">
${di.join("\n")}
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
    },
    share,
    1_000,
  );
}

/** an id of `length` characters, distinct by `i` */
const longId = (prefix: string, i: number, length: number): string => {
  const head = `${prefix}${String(i).padStart(6, "0")}_`;
  return `${head}${"x".repeat(Math.max(0, length - head.length))}`;
};

/**
 * A process of tasks without DI or flows, whose ids take `idLength` characters,
 * by default about 40 % of the size cap: every task is a validator finding or
 * more, each naming its id, so the findings a save reports take more than the
 * file itself (about 3 times its bytes on the wire).
 */
export function manyFindingsProcess(share = 0.4, idLength = 300): string {
  return nearCap(
    (n) => {
      const tasks: string[] = [];
      for (let i = 0; i < n; i++)
        tasks.push(`    <bpmn:task id="${longId("Task_", i, idLength)}" name="Check order" />`);
      return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_many" targetNamespace="http://designiq.dev/bpmn/many">
  <bpmn:process id="many" name="Many" isExecutable="false">
${tasks.join("\n")}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_many">
    <bpmndi:BPMNPlane id="BPMNPlane_many" bpmnElement="many" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
    },
    share,
    1_000,
  );
}

/**
 * A decision table of rules on one input whose rule ids take `idLength`
 * characters, by default about 97 % of the size cap: its analysis lists every
 * rule id, and a run of its tests every rule twice (coverage, uncoveredRules),
 * so either answer takes more than 10 MiB on the wire.
 */
export function longIdDecision(share = 0.97, idLength = 600): string {
  return nearCap(
    (n) => {
      const rules: string[] = [];
      for (let i = 0; i < n; i++) {
        const id = String(i).padStart(6, "0");
        rules.push(
          [
            `      <rule id="${longId("Rule_", i, idLength)}">`,
            `        <inputEntry id="UnaryTests_${id}">`,
            `          <text>"v${i}"</text>`,
            "        </inputEntry>",
            `        <outputEntry id="LiteralExpression_${id}">`,
            `          <text>"ok"</text>`,
            "        </outputEntry>",
            "      </rule>",
          ].join("\n"),
        );
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="Definitions_ids" name="Ids" namespace="http://designiq.dev/dmn/ids">
  <decision id="ids" name="Ids">
    <decisionTable id="DecisionTable_ids" hitPolicy="FIRST">
      <input id="Input_code" label="Code">
        <inputExpression id="InputExpression_code" typeRef="string">
          <text>code</text>
        </inputExpression>
      </input>
      <output id="Output_result" name="result" typeRef="string" />
${rules.join("\n")}
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_ids">
      <dmndi:DMNShape id="DMNShape_ids" dmnElementRef="ids">
        <dc:Bounds height="80" width="180" x="160" y="100" />
      </dmndi:DMNShape>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
    },
    share,
    1_000,
  );
}

/**
 * A UNIQUE table of `rules` rules on one number column that all overlap the first, whose id is `firstId`: a small file
 * whose overlap findings each name that id twice.
 */
export function overlappingLongIdDecision(firstId: string, rules = 70): string {
  const rows = Array.from({ length: rules }, (_, i) =>
    [
      `      <rule id="${i === 0 ? firstId : `Rule_${i}`}">`,
      `        <inputEntry id="UnaryTests_${i}">`,
      `          <text>&gt;= ${i}</text>`,
      "        </inputEntry>",
      `        <outputEntry id="LiteralExpression_${i}">`,
      `          <text>"r${i}"</text>`,
      "        </outputEntry>",
      "      </rule>",
    ].join("\n"),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="Definitions_overlaps" name="Overlaps" namespace="http://designiq.dev/dmn/overlaps">
  <decision id="overlaps" name="Overlaps">
    <decisionTable id="DecisionTable_overlaps" hitPolicy="UNIQUE">
      <input id="Input_x" label="X">
        <inputExpression id="InputExpression_x" typeRef="number">
          <text>x</text>
        </inputExpression>
      </input>
      <output id="Output_result" name="result" typeRef="string" />
${rows.join("\n")}
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_overlaps">
      <dmndi:DMNShape id="DMNShape_overlaps" dmnElementRef="overlaps">
        <dc:Bounds height="80" width="180" x="160" y="100" />
      </dmndi:DMNShape>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
}
