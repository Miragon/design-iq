/**
 * The leak test and the canary sweep for the outline (docs/local-designiq-design.md#ci-tests):
 * every view of every model in process-documentation/processes, of every
 * notation's template and of the repository's other fixtures stays within its
 * budget and carries no file syntax ("<dmn:", "\"position\"", "\"waypoints\"",
 * "\"bounds\"", "{\"kind\":\"node\"") and no coordinate brackets, except on
 * the requested element's own DSL lines in view element (Wardley, Event
 * Storming) and in the requested Markdown section's page. Canaries are random
 * strings planted where nothing is meant to be shown (comments, DI, extension
 * elements, unused attributes) and in files broken on the canary's line; a
 * failure names the fixture and the view, never a canary.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { byExtension, byId } from "@designiq/notations";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { markdownSections } from "@designiq/notations/markdown";
import { templateFor } from "@designiq/notations/templates";

import { type EditEngines, editModel, layoutModel } from "../src/application/edit-model.ts";
import { utf8Bytes } from "../src/domain/outline/budget.ts";
import { outline } from "../src/domain/outline/index.ts";
import { OUTLINE_BUDGET, type OutlineResult, type OutlineView, SECTION_PAGE } from "../src/domain/outline/types.ts";
import { contextFor, makeRepo } from "./fixtures.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");

interface Case {
  readonly name: string;
  readonly notation: string;
  readonly path: string;
  readonly text: string;
}

const SYNTAX = [
  "<dmn:",
  "<bpmn:",
  "<?xml",
  "<definitions",
  "dmndi:",
  "dc:Bounds",
  "di:waypoint",
  '"position"',
  '"waypoints"',
  '"bounds"',
  '{"kind":"node"',
  '"kind":"edge"',
  '"format":"structured-model"',
];
const COORDINATES = /\[\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?/;
const DSL_LINE = /^ {2}L(\d+)(?: \(its first \d+ characters\))?: (.*)$/;
const DSL_NOTATIONS = new Set(["wardley", "event-storming"]);

const label = (c: Case, view: OutlineView): string => `${c.name} get_outline ${JSON.stringify(view)}`;

/** what the outline may not carry, as a message naming the fixture and view; undefined when clean */
function problems(c: Case, view: OutlineView, result: OutlineResult, budget = OUTLINE_BUDGET): string[] {
  const where = label(c, view);
  if (!result.ok) {
    const found: string[] = [];
    if (utf8Bytes(result.message) > 1024) found.push(`${where}: refusal message over 1 KB`);
    if (SYNTAX.some((s) => result.message.includes(s))) found.push(`${where}: refusal message carries file syntax`);
    return found;
  }
  const found: string[] = [];
  const limit = view.kind === "section" ? SECTION_PAGE : budget;
  if (utf8Bytes(result.text) > limit) found.push(`${where}: over its budget`);
  const lines = result.text.split("\n");
  const notationLabel = byId(c.notation)!.label;
  if (!lines[0]!.startsWith(`${c.path} · ${notationLabel} · `))
    found.push(`${where}: header is not "<path> · <label> · <counts>"`);
  if (result.truncated && !/^\+\d+ more .*\(use /.test(lines[lines.length - 1]!)) {
    found.push(`${where}: truncated without a last "+N more … (use …)" line`);
  }
  // a section's page is the file's text by design: only its two header lines are checked
  const checked = view.kind === "section" ? lines.slice(0, 2) : lines;
  const fileLines = c.text.split(/\r?\n/);
  for (const [index, line] of checked.entries()) {
    const dsl = view.kind === "element" && DSL_NOTATIONS.has(c.notation) ? DSL_LINE.exec(line) : null;
    if (dsl) {
      if (!c.text.includes(dsl[2]!)) found.push(`${where}: DSL line ${index} is not an exact part of the file`);
      if (!fileLines[Number(dsl[1]) - 1]?.includes(dsl[2]!))
        found.push(`${where}: DSL line ${index} is not on the line it names`);
      continue;
    }
    if (SYNTAX.some((s) => line.includes(s))) found.push(`${where}: line ${index} carries file syntax`);
    if (COORDINATES.test(line)) found.push(`${where}: line ${index} carries coordinates`);
  }
  return found;
}

/** the element ids a case's views are run on: from the overview (unbounded) and the graph */
function idsOf(c: Case): string[] {
  const ids = new Set<string>();
  const full = outline({
    notation: c.notation,
    path: c.path,
    text: c.text,
    view: { kind: "overview" },
    budget: 10_000_000,
  });
  if (full.ok) {
    for (const line of full.text.split("\n").slice(1)) {
      const link = /^\s+(\S+): \S+ -> /.exec(line);
      if (link) ids.add(link[1]!);
      else if (/^\s+\S+ \S+/.test(line) && !line.includes(" -> ")) ids.add(line.trim().split(" ")[1]!);
      const section = /^\s*(s\d+) /.exec(line);
      if (section) ids.add(section[1]!);
    }
  }
  if (c.notation === "markdown") for (const s of markdownSections(c.text)) ids.add(s.id);
  try {
    const graph = extractModelGraph(c.notation, c.text);
    for (const node of graph?.nodes ?? []) if (typeof node.id === "string") ids.add(node.id);
    if (graph && c.notation === "dmn")
      for (const d of deriveDecision(graph).decisions) for (const r of d.rules) ids.add(r.id);
  } catch {
    /* an unreadable file has no ids */
  }
  ids.delete("");
  return [...ids].slice(0, 40);
}

/** every view of a case, over its ids */
function views(c: Case): OutlineView[] {
  const ids = idsOf(c);
  const all: OutlineView[] = [
    { kind: "overview" },
    { kind: "find", text: "a" },
    { kind: "find", text: ids[0] ?? "x" },
    { kind: "find", text: "zz-no-such-thing" },
    { kind: "element", id: "zz-no-such-thing" },
    { kind: "rules" },
    { kind: "rules", from: 2, to: 3 },
    { kind: "rules", from: 99_999 },
    { kind: "section", id: "s1" },
  ];
  for (const id of ids) {
    all.push({ kind: "element", id }, { kind: "around", id }, { kind: "around", id, depth: 3 }, { kind: "scope", id });
    if (c.notation === "markdown") all.push({ kind: "section", id }, { kind: "section", id, page: 2 });
  }
  return all;
}

function sweep(c: Case, extra?: (view: OutlineView, result: OutlineResult) => string[]): string[] {
  const found: string[] = [];
  for (const view of views(c)) {
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view });
    found.push(...problems(c, view, result), ...(extra?.(view, result) ?? []));
  }
  return found;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function filesUnder(...dirs: string[]): Case[] {
  return dirs
    .flatMap((dir) => walk(join(REPO, dir)))
    .flatMap((file) => {
      const notation = byExtension(file);
      if (!notation) return [];
      const path = relative(REPO, file).split("\\").join("/");
      return [{ name: path, notation: notation.id, path, text: readFileSync(file, "utf8") }];
    });
}

test("every model in process-documentation/processes: BPMN goes to the engine, every other view is clean", () => {
  const cases = filesUnder("process-documentation/processes");
  assert.ok(cases.some((c) => c.notation === "dmn") && cases.some((c) => c.notation === "event-storming"));
  const found: string[] = [];
  for (const c of cases) {
    if (c.notation === "bpmn") {
      const result = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
      assert.equal(result.ok, false, c.name);
      assert.equal(!result.ok && result.code, "outline/not-supported", c.name);
      continue;
    }
    const overview = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    assert.ok(overview.ok, `${c.name}: the overview reads`);
    found.push(...sweep(c));
  }
  assert.deepEqual(found, []);
});

test("every notation's template outlines cleanly (BPMN's is the engine's)", () => {
  const found: string[] = [];
  for (const notation of [
    "bpmn",
    "dmn",
    "wardley",
    "team-topology",
    "event-storming",
    "context-map",
    "value-chain",
    "markdown",
    "board",
  ]) {
    const text = templateFor(notation, "new-model", "New model");
    assert.ok(text !== undefined, notation);
    const descriptor = byId(notation)!;
    const c: Case = {
      name: `template ${notation}`,
      notation,
      path: `models/new-model${descriptor.extensions[0]}`,
      text,
    };
    const result = outline({ notation, path: c.path, text, view: { kind: "overview" } });
    if (notation === "bpmn") {
      assert.equal(!result.ok && result.code, "outline/not-supported");
      continue;
    }
    assert.ok(result.ok, `${c.name}: the overview reads`);
    assert.ok(result.ok && result.text.includes("New model"), `${c.name}: the title shows`);
    found.push(...sweep(c));
  }
  assert.deepEqual(found, []);
});

test("the repository's other fixtures of every notation outline cleanly", () => {
  const cases = filesUnder(
    "packages/notations/test/fixtures",
    "apps/web/test/browser/fixtures",
    "packages/validator/test/fixtures/content-repo",
  ).filter((c) => c.notation !== "bpmn");
  for (const notation of [
    "dmn",
    "wardley",
    "team-topology",
    "event-storming",
    "context-map",
    "value-chain",
    "markdown",
  ]) {
    assert.ok(
      cases.some((c) => c.notation === notation),
      `a ${notation} fixture`,
    );
  }
  const found: string[] = [];
  for (const c of cases) found.push(...sweep(c));
  assert.deepEqual(found, []);
});

// ── canaries ────────────────────────────────────────────────────────────────

/** `n` random canaries, never printed */
const canaries = (n: number): string[] => Array.from({ length: n }, () => `cnry${randomBytes(8).toString("hex")}`);

function noCanary(c: Case, planted: readonly string[], exempt?: (view: OutlineView, canary: string) => boolean) {
  return (view: OutlineView, result: OutlineResult): string[] => {
    const text = result.ok ? result.text : result.message;
    return planted.flatMap((canary, index) =>
      text.includes(canary) && !exempt?.(view, canary) ? [`${label(c, view)}: canary #${index} leaked`] : [],
    );
  };
}

function dmnWithCanaries(k: string[]): string {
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

function wardleyWithCanaries(k: string[]): string {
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

function stormWithCanaries(k: string[]): string {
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

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function teamTopologyWithCanaries(k: string[]): string {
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
function teamTopologyForEngine(k: string[]): string {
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

function contextMapWithCanaries(k: string[]): string {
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
function valueChainWithCanaries(k: string[]): string {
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

function boardWithCanaries(k: string[]): string {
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

function markdownWithCanaries(k: string[]): { text: string; sectionOf: Map<string, string> } {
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

test("canaries in comments, DI, extension elements and unused attributes never reach an outline", () => {
  const found: string[] = [];
  const planted: Array<{ c: Case; k: string[]; shown: Set<string> }> = [];
  /** `shown`: the canaries planted in a slot the outline shows on purpose (a name), held to the budget instead */
  const make = (
    notation: string,
    path: string,
    build: (k: string[]) => string,
    n: number,
    shown: readonly number[] = [],
  ): void => {
    const k = canaries(n);
    planted.push({
      c: { name: `canary ${notation}`, notation, path, text: build(k) },
      k,
      shown: new Set(shown.map((i) => k[i]!)),
    });
  };
  // k[8] names the knowledge source, which the outline shows by its name
  make("dmn", "processes/discount.dmn", dmnWithCanaries, 27, [8]);
  make("wardley", "maps/canary.owm", wardleyWithCanaries, 18);
  make("event-storming", "boards/canary.storm", stormWithCanaries, 11);
  make("team-topology", "teams/canary.tt", teamTopologyWithCanaries, 10);
  make("context-map", "maps/canary.cm.json", contextMapWithCanaries, 6);
  make("value-chain", "chains/canary.vc.json", valueChainWithCanaries, 6);
  make("board", "boards/canary.board", boardWithCanaries, 8);
  for (const { c, k, shown } of planted) {
    const overview = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    assert.ok(overview.ok, `${c.name}: the overview reads`);
    for (const canary of shown) assert.ok(overview.text.includes(canary), `${c.name}: a name the outline shows`);
    found.push(
      ...sweep(
        c,
        noCanary(c, k, (_view, canary) => shown.has(canary)),
      ),
    );
  }
  assert.deepEqual(found, []);
});

test("a Team Topology interaction's mode shows only as one of the notation's three, never as the file's text", () => {
  // a file the schema model refuses can carry any string as a mode: one seated on two teams (so it
  // reaches the overview, the team's neighbours and view around) and one on no team
  const k = canaries(2);
  const team = (id: string, type: string, y: number) => ({
    id,
    type,
    label: id,
    position: { x: 0, y },
    size: { width: 100, height: 50 },
  });
  const text = json({
    version: 3,
    title: "Modes",
    nodes: [team("a", "stream-aligned", 0), team("b", "platform", 100)],
    interactions: [
      { id: "i", mode: `${k[0]}${"x".repeat(600)}`, position: { x: 40, y: 40 }, size: { width: 20, height: 70 } },
      { id: "j", mode: k[1], position: { x: 900, y: 900 }, size: { width: 20, height: 20 } },
      { id: "s", mode: "x-as-a-service", position: { x: 70, y: 40 }, size: { width: 20, height: 70 } },
    ],
    flows: [],
    annotations: [],
  });
  const c: Case = { name: "team-topology modes", notation: "team-topology", path: "teams/modes.tt", text };
  const long = (view: OutlineView, result: OutlineResult): string[] => {
    const shown = result.ok ? result.text : result.message;
    return /x{120}/.test(shown) ? [`${label(c, view)}: a run of the mode's text reached the outline`] : [];
  };
  const found = sweep(c, (view, result) => [...noCanary(c, k)(view, result), ...long(view, result)]);
  assert.deepEqual(found, []);
  // a mode the notation knows still shows, in the overview and among the team's neighbours
  const overview = outline({ notation: c.notation, path: c.path, text, view: { kind: "overview" } });
  assert.ok(overview.ok && overview.text.includes("x-as-a-service: b provides to a"));
  const element = outline({ notation: c.notation, path: c.path, text, view: { kind: "element", id: "a" } });
  assert.ok(element.ok && element.text.includes("uses x-as-a-service from b (s)"));
});

/**
 * G2 of docs/local-designiq-phase-2.md: one edit_model per engine notation on its
 * canary document, here the operations that rename one of its elements (on the
 * board also the removal of the nodes whose keys of another type a removed line
 * must not name), and every layout mode its engine has
 */
const ENGINE_EDITS: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  "context-map": [{ op: "set", id: "ctx_a", set: { name: "Orders renamed" } }],
  "value-chain": [
    { op: "set", id: "step-a", set: { name: "Order renamed" } },
    { op: "add", kind: "step", name: "Ship", after: "step-a" },
  ],
  board: [
    { op: "set", id: "n_note", set: { text: "A renamed note" } },
    { op: "remove", ids: ["n_note_file", "n_model_text", "n_image_text"] },
  ],
  "team-topology": [
    { op: "set", id: "team_a", set: { name: "Checkout renamed" } },
    { op: "add", kind: "annotation", text: "A new note", on: "int_ab" },
  ],
  dmn: [
    { op: "set", id: "discount", set: { name: "Discount renamed" } },
    {
      op: "add",
      kind: "rule",
      decision: "discount",
      when: { Input_amount: ">= 50" },
      then: { Output_discount: "0.05" },
      after: "Rule_big",
    },
  ],
};

test("an edit and every layout of an engine notation's canary document answer without a canary, and outline cleanly", async () => {
  assert.deepEqual(Object.keys(ENGINE_EDITS).sort(), Object.keys(ENGINES).sort(), "an edit for every engine notation");
  /**
   * `shown`: the canaries in a slot the outline shows on purpose (the DMN knowledge source's name); `lint`: the
   * DMN document's DI lacks shapes (dmn/di ERRORs it had before), so its edit saves with lint "warn"
   */
  const documents: Record<
    string,
    { path: string; build: (k: string[]) => string; n: number; shown?: readonly number[]; lint?: "warn" }
  > = {
    "context-map": { path: "maps/canary.cm.json", build: contextMapWithCanaries, n: 6 },
    "value-chain": { path: "chains/canary.vc.json", build: valueChainWithCanaries, n: 6 },
    board: { path: "boards/canary.board", build: boardWithCanaries, n: 8 },
    "team-topology": { path: "teams/canary.tt", build: teamTopologyForEngine, n: 10 },
    dmn: { path: "processes/discount.dmn", build: dmnWithCanaries, n: 27, shown: [8], lint: "warn" },
  };
  const engines: EditEngines = {
    bpmn: { run: () => Promise.reject(new Error("no BPMN here")) } as unknown as EditEngines["bpmn"],
    runner: new InlineRunner(ENGINES),
    registry: ENGINES,
  };
  const found: string[] = [];
  for (const [notation, ops] of Object.entries(ENGINE_EDITS)) {
    const doc = documents[notation];
    assert.ok(doc, `${notation}: a canary document`);
    const k = canaries(doc.n);
    const root = makeRepo({ [doc.path]: doc.build(k) }, { models: doc.path.split("/")[0]! });
    const ctx = contextFor(root);
    const answers = [
      await editModel(ctx, engines, { path: doc.path, ops: [...ops], ...(doc.lint ? { lint: doc.lint } : {}) }),
    ];
    for (const mode of ENGINES[notation]!.layoutModes) {
      answers.push(await layoutModel(ctx, engines, { path: doc.path, mode }));
    }
    const named = new Set((doc.shown ?? []).map((i) => k[i]!));
    for (const [i, answer] of answers.entries()) {
      assert.ok(answer.ok, `${notation}: answer ${i} answered`);
      const shown = JSON.stringify(answer);
      for (const [index, canary] of k.entries()) {
        if (shown.includes(canary)) found.push(`${notation} answer ${i}: canary #${index} leaked`);
      }
    }
    const c: Case = {
      name: `canary ${notation} after an edit and a layout`,
      notation,
      path: doc.path,
      text: readFileSync(join(root, doc.path), "utf8"),
    };
    found.push(
      ...sweep(
        c,
        noCanary(c, k, (_view, canary) => named.has(canary)),
      ),
    );
  }
  assert.deepEqual(found, []);
});

test("a Markdown canary shows only in the page of the section that holds it", () => {
  const k = canaries(3);
  const { text, sectionOf } = markdownWithCanaries(k);
  const c: Case = { name: "canary markdown", notation: "markdown", path: "docs/guide.md", text };
  const exempt = (view: OutlineView, canary: string): boolean =>
    view.kind === "section" && sectionOf.get(canary) === view.id;
  assert.deepEqual(sweep(c, noCanary(c, k, exempt)), []);
  for (const [canary, section] of sectionOf) {
    const page = outline({ notation: "markdown", path: c.path, text, view: { kind: "section", id: section } });
    assert.ok(page.ok && page.text.includes(canary), `${c.name}: view section ${section} shows its own text`);
  }
});

test("a file broken on the canary's line is refused with a rule and a line, never the parser's words", () => {
  const found: string[] = [];
  const broken: Array<{ c: Case; k: string[]; unreadable: boolean }> = [];
  const make = (notation: string, path: string, build: (k: string[]) => string, n: number, unreadable = true): void => {
    const k = canaries(n);
    broken.push({ c: { name: `broken ${notation}`, notation, path, text: build(k) }, k, unreadable });
  };
  make("team-topology", "teams/broken.tt", (k) => `{\n  "version": 3,\n  "title": ${k[0]}\n}\n`, 1);
  make(
    "context-map",
    "maps/broken.cm.json",
    (k) => `{"version": 1, "contexts": [{"id": "a", "label": "${k[0]}" ${k[1]}]}`,
    2,
  );
  make("value-chain", "chains/broken.vc.json", (k) => `{"elements": [{"id": "${k[0]}"}], ${k[1]}`, 2);
  make("value-chain", "chains/truncated.vc.json", (k) => `{"elements": [{"id": "${k[0]}"`, 1);
  make(
    "dmn",
    "processes/broken.dmn",
    (k) =>
      `<?xml version="1.0"?>\n<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/">\n  <decision id="d" ${k[0]}>\n</definitions>\n`,
    1,
  );
  make("dmn", "processes/mismatch.dmn", (k) => `<definitions><decision id="d"></${k[0]}></definitions>`, 1);
  make("dmn", "processes/not-dmn.dmn", (k) => `<other name="${k[0]}" />`, 1);
  make("team-topology", "teams/array.tt", (k) => `["${k[0]}"]`, 1);
  // lenient readers: such a line is skipped, the rest outlines
  make(
    "board",
    "boards/broken.board",
    (k) =>
      `{"format":"structured-model","meta":{"title":"B","version":1},"version":1}\n{"id": ${k[0]}}\n{"id":"n_a","kind":"node","type":"text","text":"ok","x":0,"y":0,"width":1,"height":1,"z":"a"}\n`,
    1,
    false,
  );
  make(
    "wardley",
    "maps/broken.owm",
    (k) => `title Broken\ncomponent ${k[0]} [0.5\ncomponent Fine [0.4, 0.4]\n`,
    1,
    false,
  );
  make(
    "event-storming",
    "boards/broken.storm",
    (k) => `title Broken\nevent ${k[0]} [12, oops\nevent Fine [1, 2]\n`,
    1,
    false,
  );
  for (const { c, k, unreadable } of broken) {
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view: { kind: "overview" } });
    if (unreadable) {
      assert.ok(!result.ok && result.code === "outline/unreadable", `${c.name}: refused as unreadable`);
      assert.ok(
        !result.ok && /: [a-z-]+\/[\w-]+( line \d+)?\. Run validate/.test(result.message),
        `${c.name}: a rule id and a line`,
      );
    }
    found.push(...noCanary(c, k)({ kind: "overview" }, result));
    found.push(...sweep(c, noCanary(c, k)));
  }
  assert.deepEqual(found, []);
});

// ── large models ────────────────────────────────────────────────────────────

const words = (i: number): string => `Element number ${i} with a reasonably long name`;
const longText = (i: number): string => `Description ${i}: ${"lorem ipsum dolor sit amet ".repeat(30)}`;

function largeCases(): Case[] {
  const n = 400;
  const range = Array.from({ length: n }, (_, i) => i);
  const wardley = [
    "title Large map",
    ...range.map(
      (i) => `component ${words(i)} [${(0.1 + (i % 80) / 100).toFixed(2)}, ${(0.05 + (i % 90) / 100).toFixed(2)}]`,
    ),
    ...range.slice(1).map((i) => `${words(i - 1)} -> ${words(i)}`),
    ...range.slice(0, 60).map((i) => `annotation ${i + 1} [0.5, 0.5] ${longText(i)}`),
  ].join("\n");
  const storm = [
    "title Large board",
    ...range.map(
      (i) => `${["event", "command", "policy", "aggregate"][i % 4]} ${words(i)} [${i * 10}, ${(i % 7) * 50}]`,
    ),
    ...range.slice(1).map((i) => `${words(i - 1)} -> ${words(i)}`),
  ].join("\n");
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
  const markdown = range.map((i) => `${"#".repeat((i % 3) + 1)} ${words(i)}\n\n${longText(i)}\n`).join("\n");
  return [
    { name: "large wardley", notation: "wardley", path: "maps/large.owm", text: wardley },
    { name: "large event-storming", notation: "event-storming", path: "boards/large.storm", text: storm },
    { name: "large dmn", notation: "dmn", path: "processes/large.dmn", text: dmn },
    { name: "large team-topology", notation: "team-topology", path: "teams/large.tt", text: tt },
    { name: "large context-map", notation: "context-map", path: "maps/large.cm.json", text: cm },
    { name: "large value-chain", notation: "value-chain", path: "chains/large.vc.json", text: vc },
    { name: "large board", notation: "board", path: "boards/large.board", text: board },
    { name: "large markdown", notation: "markdown", path: "docs/large.md", text: markdown },
  ];
}

test("one large model per notation: its overview is cut to the budget and says what more there is", () => {
  const found: string[] = [];
  for (const c of largeCases()) {
    const view: OutlineView = { kind: "overview" };
    const result = outline({ notation: c.notation, path: c.path, text: c.text, view });
    assert.ok(result.ok, `${c.name}: the overview reads`);
    assert.ok(result.ok && result.truncated, `${c.name}: the overview is cut`);
    found.push(...problems(c, view, result));
    for (const budget of [1024, 2500]) {
      const small = outline({ notation: c.notation, path: c.path, text: c.text, view, budget });
      found.push(...problems(c, view, small, budget));
    }
    for (const wide of [
      { kind: "find", text: "e" },
      { kind: "rules", from: 100 },
    ] satisfies OutlineView[]) {
      found.push(...problems(c, wide, outline({ notation: c.notation, path: c.path, text: c.text, view: wide })));
    }
  }
  assert.deepEqual(found, []);
});

test("the views of a large model stay within the budget too", () => {
  const found: string[] = [];
  for (const c of largeCases()) {
    const ids = idsOf(c).slice(0, 6);
    for (const id of ids) {
      for (const view of [
        { kind: "element", id },
        { kind: "around", id, depth: 3 },
        { kind: "scope", id },
        { kind: "section", id },
      ] satisfies OutlineView[]) {
        found.push(...problems(c, view, outline({ notation: c.notation, path: c.path, text: c.text, view })));
      }
    }
  }
  assert.deepEqual(found, []);
});
