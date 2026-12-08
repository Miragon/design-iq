/**
 * The models the leak tests plant canaries in and the large models they cut to
 * the budget (outline-leak.test.ts), shared with outline-ids.test.ts, which holds
 * the ids a sanitized finding keeps to the old code over the same documents.
 * Canaries are random strings made at runtime and never printed.
 */
import { randomBytes } from "node:crypto";

export interface Case {
  readonly name: string;
  readonly notation: string;
  readonly path: string;
  readonly text: string;
}

/** `n` random canaries, never printed */
export const canaries = (n: number): string[] =>
  Array.from({ length: n }, () => `cnry${randomBytes(8).toString("hex")}`);

export function dmnWithCanaries(k: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${k[0]} -->
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" xmlns:camunda="http://camunda.org/schema/1.0/dmn" id="Definitions_discount" name="Discount" namespace="http://example.com/${k[1]}" exporter="${k[2]}" exporterVersion="${k[3]}">
  <extensionElements><camunda:meta value="${k[4]}">${k[5]}</camunda:meta></extensionElements>
  <inputData id="InputData_amount" name="Amount" camunda:note="${k[6]}">
    <variable id="Variable_${k[7]}" name="amount" typeRef="number" />
  </inputData>
  <knowledgeSource id="Source_1" name="${k[8]}"><type>${k[25]}</type></knowledgeSource>
  <textAnnotation id="Annotation_1"><text>${k[9]}</text></textAnnotation>
  <decision id="discount" name="Discount" camunda:versionTag="${k[10]}">
    <extensionElements><camunda:property name="x" value="${k[11]}" /></extensionElements>
    <variable id="Variable_discount" name="discount" typeRef="number" />
    <informationRequirement id="IR_${k[12]}"><requiredInput href="#InputData_amount" /></informationRequirement>
    <authorityRequirement id="AR_${k[26]}"><requiredAuthority href="#Source_1" /></authorityRequirement>
    <!-- ${k[13]} -->
    <decisionTable id="Table_${k[14]}" hitPolicy="FIRST" outputLabel="${k[15]}">
      <input id="Input_amount" label="Amount" camunda:inputVariable="${k[16]}">
        <inputExpression id="InputExpression_${k[17]}" typeRef="number"><text>amount</text></inputExpression>
      </input>
      <output id="Output_discount" name="discount" label="Discount" typeRef="number" />
      <rule id="Rule_big">
        <description>Big orders get ten percent</description>
        <inputEntry id="UnaryTests_${k[18]}"><text>&gt;= 100</text></inputEntry>
        <outputEntry id="LiteralExpression_${k[19]}"><text>0.1</text></outputEntry>
        <annotationEntry><text>${k[20]}</text></annotationEntry>
      </rule>
      <rule id="Rule_rest">
        <inputEntry id="UnaryTests_rest"><text>-</text></inputEntry>
        <outputEntry id="LiteralExpression_rest"><text>0</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="Diagram_${k[21]}" name="${k[22]}">
      <dmndi:DMNShape id="Shape_${k[23]}" dmnElementRef="discount"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape>
      <dmndi:DMNEdge id="Edge_${k[24]}" dmnElementRef="IR_${k[12]}"><di:waypoint x="1" y="2" /><di:waypoint x="3" y="4" /></dmndi:DMNEdge>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;
}

export function wardleyWithCanaries(k: string[]): string {
  return `// ${k[0]}
title Canary Map
/* ${k[1]}
   ${k[2]} */
evolution ${k[3]}->Custom->Product->Commodity
y-axis ${k[4]}->Hidden->Visible
url Docs [https://example.com/${k[5]}]
anchor User [0.95, 0.6] // ${k[6]}
component Tea [0.63, 0.81] (build) /* ${k[7]} */
component Kettle [0.43, 0.35] label [10, 20] // ${k[8]}
component Docs Site [0.5, 0.5] url(Docs)
pipeline Kettle [0.3, 0.65]
evolve Kettle 0.62 // ${k[9]}
note Standards matter [0.2, 0.3] // ${k[10]}
annotation 1 [[0.4, 0.3], [0.5, 0.6]] Watch the kettle // ${k[11]}
annotations [0.97, 0.7]
pioneers [0.98, 0.05, 0.75, 0.3]
line [[0.2, 0.2], [0.3, 0.35]] (dashed) // ${k[12]}
size [1440, 900]
style ${k[13]}
${k[14]} is no statement at all
User -> Tea // ${k[15]}
Tea -> Kettle; boils /* ${k[16]} */
Tea -> ${k[17]}
`;
}

export function stormWithCanaries(k: string[]): string {
  return `// ${k[0]}
title Canary Board
style ${k[1]}
level process
/* ${k[2]} */
event Order Placed [620, 300] // ${k[3]}
command Place Order [240, 300] (color #ffcc00) /* ${k[4]} */
actor Customer [80, 300] (on Place Order)
note Remember this [80, 80] (size 200x100) // ${k[5]}
line [[0, 0], [10, 10]] // ${k[6]}
${k[7]} unknown words
Customer -> Place Order // ${k[8]}
Place Order -> Order Placed; places
Place Order -> ${k[9]}
/* a comment
${k[10]}
over lines */
hotspot Late payment? [700, 500]
`;
}

export const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export function teamTopologyWithCanaries(k: string[]): string {
  return json({
    version: 3,
    title: "Canary topology",
    $comment: k[0],
    nodes: [
      {
        id: "team_a",
        type: "stream-aligned",
        label: "Checkout",
        position: { x: 1, y: 2, [k[1]!]: 3 },
        size: { width: 10, height: 10 },
        fill: k[2],
        stroke: k[3],
        description: "Owns checkout.",
      },
      {
        id: "team_b",
        type: "platform",
        label: "Platform",
        position: { x: 5, y: 6 },
        size: { width: 10, height: 10 },
        "x-foreign": k[4],
      },
    ],
    interactions: [
      { id: "int_ab", mode: "x-as-a-service", position: { x: 3, y: 3 }, size: { width: 5, height: 5 }, fill: k[5] },
    ],
    flows: [
      {
        id: "flow_1",
        label: "Flow of change",
        position: { x: 0, y: 0 },
        size: { width: 1, height: 1 },
        extra: { note: k[6] },
      },
    ],
    annotations: [
      { id: "ann_1", text: "Visible note", position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, attachedTo: k[7] },
      { id: "ann_2", text: "On a team", position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, attachedTo: "team_a" },
    ],
    [k[8]!]: { nested: k[9] },
  });
}

/**
 * teamTopologyWithCanaries as the Team Topology engine reads it (G2): the same slots, a canary as
 * a key inside a position among them, but its fill and stroke canaries in foreign fields (no canary
 * is a hex colour, and the schema model refuses any other) and its geometry a topology every layout
 * mode lays out: a stream-aligned team over a platform, an x-as-a-service seated on the two, a flow
 * above and two notes beside them
 */
export function teamTopologyForEngine(k: string[]): string {
  return json({
    version: 3,
    title: "Canary topology",
    $comment: k[0],
    nodes: [
      {
        id: "team_a",
        type: "stream-aligned",
        label: "Checkout",
        position: { x: 240, y: 200, [k[1]!]: 3 },
        size: { width: 240, height: 96 },
        "x-fill": k[2],
        "x-stroke": k[3],
        description: "Owns checkout.",
      },
      {
        id: "team_b",
        type: "platform",
        label: "Platform",
        position: { x: 240, y: 350 },
        size: { width: 380, height: 130 },
        "x-foreign": k[4],
      },
    ],
    interactions: [
      {
        id: "int_ab",
        mode: "x-as-a-service",
        position: { x: 316, y: 284 },
        size: { width: 88, height: 78 },
        "x-fill": k[5],
      },
    ],
    flows: [
      {
        id: "flow_1",
        label: "Flow of change",
        position: { x: 240, y: 82 },
        size: { width: 520, height: 64 },
        extra: { note: k[6] },
      },
    ],
    annotations: [
      {
        id: "ann_1",
        text: "Visible note",
        position: { x: 660, y: 200 },
        size: { width: 200, height: 64 },
        attachedTo: k[7],
      },
      {
        id: "ann_2",
        text: "On a team",
        position: { x: 660, y: 290 },
        size: { width: 200, height: 64 },
        attachedTo: "team_a",
      },
    ],
    [k[8]!]: { nested: k[9] },
  });
}

export function contextMapWithCanaries(k: string[]): string {
  return json({
    version: 1,
    title: "Canary map",
    author: k[0],
    contexts: [
      {
        id: "ctx_a",
        label: "Orders",
        position: { x: 1, y: 2, note: k[1] },
        size: { width: 3, height: 4 },
        subdomainType: "core",
        color: k[2],
      },
      {
        id: "ctx_b",
        label: "Billing",
        position: { x: 5, y: 6 },
        size: { width: 3, height: 4 },
        subdomainType: "generic",
        [k[3]!]: true,
      },
    ],
    relationships: [
      {
        id: "rel_ab",
        from: "ctx_a",
        to: "ctx_b",
        pattern: "customer-supplier",
        upstreamRoles: ["OHS"],
        waypoints: [{ x: 1, y: 2, tag: k[4] }],
        routing: k[5],
      },
    ],
  });
}

/**
 * a value chain the schema model reads (an edit and the layouts answer on it), canaries in a
 * connection's, an element's and the document's foreign keys, the document's meta and a step's
 * link, which no outline shows
 */
export function valueChainWithCanaries(k: string[]): string {
  return json({
    connections: [
      {
        connectionType: "sequence",
        id: "seq-1",
        source: "step-a",
        target: "step-b",
        waypoints: [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
        style: k[0],
      },
    ],
    elements: [
      {
        bounds: { height: 60, width: 130, x: 615, y: 200 },
        elementType: "step",
        id: "step-a",
        name: "Order",
        link: k[1],
      },
      {
        bounds: { height: 60, width: 130, x: 15, y: 20 },
        elementType: "step",
        id: "step-b",
        name: "Deliver",
        fill: k[2],
      },
    ],
    meta: { name: "Canary chain", author: k[3] },
    schemaVersion: 1,
    [k[4]!]: k[5],
  });
}

export function boardWithCanaries(k: string[]): string {
  const lines = [
    { format: "structured-model", meta: { title: "Canary board", version: 1, owner: k[0] }, version: 1 },
    {
      id: "e_1",
      kind: "edge",
      label: "shows",
      source: "n_model",
      sourceHandle: "right",
      target: "n_note",
      color: k[1],
    },
    { id: "g_1", kind: "node", text: "Discovery", type: "group", x: 0, y: 0, width: 800, height: 600, z: k[2] },
    {
      id: "n_model",
      kind: "node",
      type: "model",
      file: "processes/order.bpmn",
      parent: "g_1",
      x: 10,
      y: 20,
      width: 300,
      height: 200,
      z: "a",
    },
    {
      id: "n_note",
      kind: "node",
      type: "text",
      text: "A visible note",
      x: 400,
      y: 20,
      width: 200,
      height: 100,
      z: "b",
      [k[3]!]: "x",
    },
    { id: "n_odd", kind: "comment", text: k[4] },
    // keys the outline does not show for the node's type: it names a note by its text, a model node and an image by their file
    {
      id: "n_note_file",
      kind: "node",
      type: "text",
      text: "Filed",
      file: k[5],
      x: 0,
      y: 700,
      width: 200,
      height: 100,
      z: "c",
    },
    { id: "n_model_text", kind: "node", type: "model", text: k[6], x: 300, y: 700, width: 200, height: 100, z: "d" },
    { id: "n_image_text", kind: "node", type: "image", text: k[7], x: 600, y: 700, width: 200, height: 100, z: "e" },
  ];
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

export function markdownWithCanaries(k: string[]): { text: string; sectionOf: Map<string, string> } {
  const text = `# Canary guide
<!-- ${k[0]} -->
Intro text.

## Install
Run the thing. ${k[1]}

## Diagram
\`\`\`mermaid
flowchart LR
  A --> ${k[2]}
\`\`\`
`;
  return {
    text,
    sectionOf: new Map([
      [k[0]!, "s1"],
      [k[1]!, "s2"],
      [k[2]!, "s3"],
    ]),
  };
}

/** a document of `notation` at `path`, `build` of `n` canaries */
export interface CanaryDocument {
  readonly notation: string;
  readonly path: string;
  readonly build: (k: string[]) => string;
  readonly n: number;
}

/**
 * The canary documents of every notation but Markdown (markdownWithCanaries): canaries in comments, DI, extension
 * elements and unused attributes; `shown`, the indexes of those in a slot the outline shows on purpose (a name)
 */
export const CANARY_DOCUMENTS: readonly (CanaryDocument & { readonly shown?: readonly number[] })[] = [
  // k[8] names the knowledge source, which the outline shows by its name
  { notation: "dmn", path: "processes/discount.dmn", build: dmnWithCanaries, n: 27, shown: [8] },
  { notation: "wardley", path: "maps/canary.owm", build: wardleyWithCanaries, n: 18 },
  { notation: "event-storming", path: "boards/canary.storm", build: stormWithCanaries, n: 11 },
  { notation: "team-topology", path: "teams/canary.tt", build: teamTopologyWithCanaries, n: 10 },
  { notation: "context-map", path: "maps/canary.cm.json", build: contextMapWithCanaries, n: 6 },
  { notation: "value-chain", path: "chains/canary.vc.json", build: valueChainWithCanaries, n: 6 },
  { notation: "board", path: "boards/canary.board", build: boardWithCanaries, n: 8 },
];

/** a broken document, `unreadable` unless its notation's reader is lenient (it skips such a line) */
const doc = (
  notation: string,
  path: string,
  build: (k: string[]) => string,
  n: number,
  unreadable = true,
): CanaryDocument & { readonly unreadable: boolean } => ({ notation, path, build, n, unreadable });

/** files broken on the canary's line */
export const BROKEN_DOCUMENTS: readonly (CanaryDocument & { readonly unreadable: boolean })[] = [
  doc("team-topology", "teams/broken.tt", (k) => `{\n  "version": 3,\n  "title": ${k[0]}\n}\n`, 1),
  doc(
    "context-map",
    "maps/broken.cm.json",
    (k) => `{"version": 1, "contexts": [{"id": "a", "label": "${k[0]}" ${k[1]}]}`,
    2,
  ),
  doc("value-chain", "chains/broken.vc.json", (k) => `{"elements": [{"id": "${k[0]}"}], ${k[1]}`, 2),
  doc("value-chain", "chains/truncated.vc.json", (k) => `{"elements": [{"id": "${k[0]}"`, 1),
  doc(
    "dmn",
    "processes/broken.dmn",
    (k) =>
      `<?xml version="1.0"?>\n<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/">\n  <decision id="d" ${k[0]}>\n</definitions>\n`,
    1,
  ),
  doc("dmn", "processes/mismatch.dmn", (k) => `<definitions><decision id="d"></${k[0]}></definitions>`, 1),
  doc("dmn", "processes/not-dmn.dmn", (k) => `<other name="${k[0]}" />`, 1),
  doc("team-topology", "teams/array.tt", (k) => `["${k[0]}"]`, 1),
  // lenient readers: such a line is skipped, the rest outlines
  doc(
    "board",
    "boards/broken.board",
    (k) =>
      `{"format":"structured-model","meta":{"title":"B","version":1},"version":1}\n{"id": ${k[0]}}\n{"id":"n_a","kind":"node","type":"text","text":"ok","x":0,"y":0,"width":1,"height":1,"z":"a"}\n`,
    1,
    false,
  ),
  doc(
    "wardley",
    "maps/broken.owm",
    (k) => `title Broken\ncomponent ${k[0]} [0.5\ncomponent Fine [0.4, 0.4]\n`,
    1,
    false,
  ),
  doc(
    "event-storming",
    "boards/broken.storm",
    (k) => `title Broken\nevent ${k[0]} [12, oops\nevent Fine [1, 2]\n`,
    1,
    false,
  ),
];

// ── large models ────────────────────────────────────────────────────────────

export const words = (i: number): string => `Element number ${i} with a reasonably long name`;
export const longText = (i: number): string => `Description ${i}: ${"lorem ipsum dolor sit amet ".repeat(30)}`;

/** one large model per notation (Markdown and BPMN aside, which have their own), of `n` elements */
export const LARGE: Readonly<Record<string, (n: number) => Case>> = {
  wardley: (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const wardley = [
      "title Large map",
      ...range.map(
        (i) => `component ${words(i)} [${(0.1 + (i % 80) / 100).toFixed(2)}, ${(0.05 + (i % 90) / 100).toFixed(2)}]`,
      ),
      ...range.slice(1).map((i) => `${words(i - 1)} -> ${words(i)}`),
      ...range.slice(0, 60).map((i) => `annotation ${i + 1} [0.5, 0.5] ${longText(i)}`),
    ].join("\n");
    return { name: "large wardley", notation: "wardley", path: "maps/large.owm", text: wardley };
  },
  "event-storming": (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const storm = [
      "title Large board",
      ...range.map(
        (i) => `${["event", "command", "policy", "aggregate"][i % 4]} ${words(i)} [${i * 10}, ${(i % 7) * 50}]`,
      ),
      ...range.slice(1).map((i) => `${words(i - 1)} -> ${words(i)}`),
    ].join("\n");
    return { name: "large event-storming", notation: "event-storming", path: "boards/large.storm", text: storm };
  },
  dmn: (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const rules = range
      .map(
        (i) => `      <rule id="Rule_${i}">
        <description>${longText(i)}</description>
        <inputEntry id="In_${i}_a"><text>&gt;= ${i}</text></inputEntry>
        <inputEntry id="In_${i}_b"><text>"segment-${i}"</text></inputEntry>
        <outputEntry id="Out_${i}"><text>${i / 1000}</text></outputEntry>
      </rule>`,
      )
      .join("\n");
    const dmn = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_large" name="Large" namespace="http://example.com/large">
  <decision id="large" name="Large">
    <decisionTable id="Table_large" hitPolicy="FIRST">
      <input id="Input_amount" label="Amount"><inputExpression id="IE_a" typeRef="number"><text>amount</text></inputExpression></input>
      <input id="Input_segment" label="Segment"><inputExpression id="IE_b" typeRef="string"><text>segment</text></inputExpression></input>
      <output id="Output_rate" name="rate" label="Rate" typeRef="number" />
${rules}
    </decisionTable>
  </decision>
</definitions>
`;
    return { name: "large dmn", notation: "dmn", path: "processes/large.dmn", text: dmn };
  },
  "team-topology": (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const tt = json({
      version: 3,
      title: "Large topology",
      nodes: range.map((i) => ({
        id: `team_${i}`,
        type: "stream-aligned",
        label: words(i),
        position: { x: i, y: i },
        size: { width: 1, height: 1 },
        description: longText(i),
      })),
      interactions: range.slice(0, 100).map((i) => ({
        id: `int_${i}`,
        mode: "collaboration",
        label: `talks ${i}`,
        position: { x: i, y: i },
        size: { width: 1, height: 1 },
      })),
      flows: [],
    });
    return { name: "large team-topology", notation: "team-topology", path: "teams/large.tt", text: tt };
  },
  "context-map": (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const cm = json({
      version: 1,
      title: "Large context map",
      contexts: range.map((i) => ({
        id: `ctx_${i}`,
        label: words(i),
        position: { x: i, y: i },
        size: { width: 1, height: 1 },
        subdomainType: "core",
        description: longText(i),
      })),
      relationships: range.slice(1).map((i) => ({
        id: `rel_${i}`,
        from: `ctx_${i - 1}`,
        to: `ctx_${i}`,
        pattern: "upstream-downstream",
        label: `feeds ${i}`,
      })),
    });
    return { name: "large context-map", notation: "context-map", path: "maps/large.cm.json", text: cm };
  },
  "value-chain": (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const vc = json({
      connections: range.slice(1).map((i) => ({
        connectionType: i % 2 ? "hierarchy" : "sequence",
        id: `c-${i}`,
        source: `el-${Math.floor(i / 2)}`,
        target: `el-${i}`,
      })),
      elements: range.map((i) => ({
        bounds: { height: 1, width: 1, x: i, y: i },
        elementType: "step",
        id: `el-${i}`,
        name: words(i),
      })),
      meta: { name: "Large chain" },
      schemaVersion: 1,
    });
    return { name: "large value-chain", notation: "value-chain", path: "chains/large.vc.json", text: vc };
  },
  board: (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const board = [
      JSON.stringify({ format: "structured-model", meta: { title: "Large board", version: 1 }, version: 1 }),
      ...range.map((i) =>
        JSON.stringify(
          i % 3 === 0
            ? {
                id: `n_${String(i).padStart(4, "0")}`,
                kind: "node",
                type: "text",
                text: longText(i),
                x: i,
                y: i,
                width: 1,
                height: 1,
                z: "a",
              }
            : {
                id: `n_${String(i).padStart(4, "0")}`,
                kind: "node",
                type: "model",
                file: `processes/model-${i}.bpmn`,
                x: i,
                y: i,
                width: 1,
                height: 1,
                z: "a",
              },
        ),
      ),
      ...range.slice(1).map((i) =>
        JSON.stringify({
          id: `e_${i}`,
          kind: "edge",
          source: `n_${String(i - 1).padStart(4, "0")}`,
          target: `n_${String(i).padStart(4, "0")}`,
        }),
      ),
    ].join("\n");
    return { name: "large board", notation: "board", path: "boards/large.board", text: board };
  },
  markdown: (n) => {
    const range = Array.from({ length: n }, (_, i) => i);
    const markdown = range.map((i) => `${"#".repeat((i % 3) + 1)} ${words(i)}\n\n${longText(i)}\n`).join("\n");
    return { name: "large markdown", notation: "markdown", path: "docs/large.md", text: markdown };
  },
};

/** one large model per notation, of `n` elements (400: what the outline's budgets cut) */
export const largeCases = (n = 400): Case[] => Object.values(LARGE).map((build) => build(n));
