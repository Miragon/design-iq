/**
 * The DMN engine's requirements diagram (docs/local-designiq-phase-2.md, 3.5,
 * 4.5 and PR 11): decisions, input data and knowledge sources added, connected,
 * disconnected and removed, the DMNDI an edit draws for them (a shape in the row
 * below the first reader, an edge for every requirement, dmn-js's route) and the
 * layout modes `tidy`, `redraw` and `repair`. The kit (engine-kit-dmn.test.ts)
 * runs K1 to K16 on the catalog's DRD examples and on every layout mode of every
 * fixture; these tests hold what the kit does not.
 *
 * - no DRD example adds a `dmn/di` finding, and every requirement it leaves has
 *   a DMNEdge (dmn-js draws none without one, F41);
 * - a file without DMNDI, or with a diagram that draws nothing, gets no shapes
 *   from an edit, with a note, and a whole diagram from `repair` (and from
 *   `redraw`);
 * - an element a batch adds and removes again is not drawn, and the read-back
 *   refuses a reference to an element the written text does not have;
 * - `repair` routes the edges and associations of an element it draws again,
 *   and `redraw` and `repair` give a requirement without an id one, to draw it;
 * - `remove` names the associations of a text annotation it takes along;
 * - `remove` of an element a column still reads is `still-read` (postage.dmn:
 *   zone, which postage requires and reads);
 * - a disconnect of a requirement a column reads saves with a warning, and the
 *   change loop's behaviour step runs on it as on a table edit;
 * - K13: each costly DRD op and each layout mode on a requirements diagram near
 *   the size cap, the times printed, and the decision view and the analysis of
 *   such a diagram (both once looked at every decision for each decision);
 *   `repair` of such a diagram with most of it, or half of it, to draw, and one
 *   `remove` of every input data in it (both once quadratic);
 * - the outputs apps/web's engine-output.browser.test.ts opens in dmn-js's DRD
 *   view (test/fixtures/engine-out/dmn/), current.
 *
 * A failing assertion names the fixture, the op or the mode, never a canary.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeDecision } from "@designiq/decisions/analyze";
import { AppError } from "@designiq/http-kit";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { checkModel } from "@miragon/design-iq-validator";
import { DmnModdle } from "dmn-moddle";

import * as decisionFixtures from "../../decisions/test/fixtures.ts";
import { dmnEngine } from "../src/dmn/engine.ts";
import { CATALOG } from "../src/dmn/ops.ts";
import { readBack } from "../src/dmn/read.ts";
import {
  type Applied,
  type BehaviourDiff,
  editModel,
  EngineRefusal,
  gatedApply,
  type GateTask,
  InlineRunner,
  type Lint,
  type ModelLayoutMode,
} from "../src/index.ts";
import { KIT_MAX_DOC_BYTES, KIT_WORDS, kitBoundOn, kitTimed, kitTook, memoryIo, type Ops } from "./engine-kit.ts";

const PATH = "kit/decision.dmn";
const REGISTRY = { dmn: dmnEngine };
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

interface Moddle {
  fromXML(xml: string, type: string): Promise<{ rootElement: object }>;
  toXML(element: object, options: { format: boolean }): Promise<{ xml: string }>;
}
async function canonicalOf(text: string): Promise<string> {
  const m = DmnModdle() as unknown as Moddle;
  const { rootElement } = await m.fromXML(text, "dmn:Definitions");
  return (await m.toXML(rootElement, { format: true })).xml;
}

// ── the fixtures ────────────────────────────────────────────────────────────

const CREDIT = await canonicalOf(read("../../../process-documentation/processes/credit-limit-check.dmn"));
const POSTAGE = await canonicalOf(read("../../../apps/web/test/browser/fixtures/dmn/postage.dmn"));
/** the example decision without its diagram */
const NO_DI = CREDIT.replace(/\s*<dmndi:DMNDI>[\s\S]*<\/dmndi:DMNDI>/, "");
/** postage.dmn without the shape of InputData_express and the edge of its requirement */
const PARTIAL = POSTAGE.replace(/\s*<dmndi:DMNShape id="Shape_express"[\s\S]*?<\/dmndi:DMNShape>/, "").replace(
  /\s*<dmndi:DMNEdge id="Edge_express"[\s\S]*?<\/dmndi:DMNEdge>/,
  "",
);
/** postage.dmn with zone drawn on top of postage */
const OVERLAPPING = POSTAGE.replace(
  /(<dmndi:DMNShape id="Shape_zone" dmnElementRef="zone">\s*<dc:Bounds height="80" width="180") x="160" y="240"/,
  '$1 x="320" y="100"',
);
/** postage.dmn with InputData_country drawn as wide as no sideways search gets past */
const WALLED = POSTAGE.replace(
  /(<dmndi:DMNShape id="Shape_country" dmnElementRef="InputData_country">\s*<dc:Bounds height="45") width="125" x="187"/,
  '$1 width="40000" x="-20000"',
);
/** a decision service: a drawing this version does not lay out */
const SERVICE = POSTAGE.replace(
  '<inputData id="InputData_country"',
  '<decisionService id="Service_postage" name="Postage service"><outputDecision href="#postage" /></decisionService>\n  <inputData id="InputData_country"',
);

/** postage.dmn with zone requiring postage too: a requirement cycle, which a layout still draws */
const CYCLE = POSTAGE.replace(
  /(<decision id="zone" name="Zone">\s*<variable [^>]*\/>)/,
  '$1\n    <informationRequirement id="Requirement_back"><requiredDecision href="#postage" /></informationRequirement>',
);
/** postage.dmn with a business knowledge model */
const WITH_BKM = POSTAGE.replace(
  '<inputData id="InputData_country"',
  '<businessKnowledgeModel id="BKM_rates" name="Rates" />\n  <inputData id="InputData_country"',
);

/** postage.dmn without the shape of InputData_express, the edge of its requirement kept: repair routes that edge again */
const DETACHED = POSTAGE.replace(/\s*<dmndi:DMNShape id="Shape_express"[\s\S]*?<\/dmndi:DMNShape>/, "");
/** postage.dmn with a text annotation on zone: its association, the annotation's shape and the association's edge */
const ANNOTATED = await canonicalOf(
  POSTAGE.replace(
    "<dmndi:DMNDI>",
    '<textAnnotation id="Annotation_zone"><text>Zones by country</text></textAnnotation>\n' +
      '<association id="Association_zone"><sourceRef href="#Annotation_zone" /><targetRef href="#zone" /></association>\n' +
      "<dmndi:DMNDI>",
  ).replace(
    "</dmndi:DMNDiagram>",
    '<dmndi:DMNShape id="Shape_annotation" dmnElementRef="Annotation_zone"><dc:Bounds height="45" width="100" x="0" y="257" /></dmndi:DMNShape>\n' +
      '<dmndi:DMNEdge id="Edge_association" dmnElementRef="Association_zone"><di:waypoint x="100" y="280" /><di:waypoint x="160" y="280" /></dmndi:DMNEdge>\n' +
      "</dmndi:DMNDiagram>",
  ),
);

/** the example decision with a DMNDiagram that draws nothing: the validator reads it as a file without DMNDI */
const EMPTY_DIAGRAM = await canonicalOf(
  CREDIT.replace(/(<dmndi:DMNDiagram id="DMNDiagram_credit_limit_check">)[\s\S]*?(<\/dmndi:DMNDiagram>)/, "$1$2"),
);
/** postage.dmn whose requirement of InputData_express has no id, so no edge draws it (dmn-js gives none on import) */
const IDLESS = POSTAGE.replace('<informationRequirement id="Requirement_express">', "<informationRequirement>").replace(
  /\s*<dmndi:DMNEdge id="Edge_express"[\s\S]*?<\/dmndi:DMNEdge>/,
  "",
);
/** the decisions package's inline fixtures, none of them with a diagram; VERSAND is the lossy one */
const { VERSAND: _lossy, ...INLINE } = decisionFixtures;
const INLINE_TEXTS = Object.entries(INLINE as Record<string, unknown>).flatMap(([name, text]) =>
  typeof text === "string" ? [{ name, text }] : [],
);

// ── helpers ─────────────────────────────────────────────────────────────────

const apply = (text: string, ops: Ops, lint: Lint = "block"): Promise<Applied> =>
  gatedApply(text, {
    notation: "dmn",
    engine: dmnEngine,
    runner: new InlineRunner(REGISTRY),
    task: { kind: "apply", ops },
    path: PATH,
    lint,
    words: KIT_WORDS,
  });

const layout = (text: string, mode: ModelLayoutMode, lint: Lint = "block"): Promise<Applied> =>
  gatedApply(text, {
    notation: "dmn",
    engine: dmnEngine,
    runner: new InlineRunner(REGISTRY),
    task: { kind: "layout", mode },
    path: PATH,
    lint,
    words: KIT_WORDS,
  });

/** the AppError a gated call throws */
async function refusal(text: string, task: GateTask, lint: Lint = "block"): Promise<AppError> {
  try {
    await gatedApply(text, {
      notation: "dmn",
      engine: dmnEngine,
      runner: new InlineRunner(REGISTRY),
      task,
      path: PATH,
      lint,
      words: KIT_WORDS,
    });
  } catch (e) {
    assert.ok(e instanceof AppError, "a refusal is the house AppError");
    return e;
  }
  assert.fail("the call is refused");
}

/** the validator's dmn/di findings of a text */
const diFindings = (text: string): string[] =>
  (checkModel(text, { path: PATH, notation: "dmn" }) ?? [])
    .filter((f) => f.ruleId === "dmn/di")
    .map((f) => `${f.severity} ${f.message}`);

/** the validator's errors of a text */
const errors = (text: string): string[] =>
  (checkModel(text, { path: PATH, notation: "dmn" }) ?? [])
    .filter((f) => f.severity === "ERROR")
    .map((f) => `${f.ruleId} ${f.message}`);

/** the requirements of a text that its diagram draws no edge for, by their ends */
function undrawnRequirements(text: string): string[] {
  const graph = extractModelGraph("dmn", text);
  assert.ok(graph);
  return graph.edges.filter((e) => e.extra?.drawn !== true).map((e) => `${e.from} -> ${e.to}`);
}

/** the DRG elements of a text that its diagram draws no shape for */
function undrawnElements(text: string): string[] {
  const graph = extractModelGraph("dmn", text);
  assert.ok(graph);
  return graph.nodes.filter((n) => n.extra?.drawn !== true).map((n) => n.id);
}

interface Shape {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** the shapes of a text's diagram, by the element each draws */
function shapesOf(text: string): Map<string, Shape> {
  const out = new Map<string, Shape>();
  for (const m of text.matchAll(/<dmndi:DMNShape\b[^>]*dmnElementRef="([^"]*)"[^>]*>\s*<dc:Bounds\b([^>]*)\/>/g)) {
    const attr = (name: string): number => Number(new RegExp(`\\b${name}="([^"]*)"`).exec(m[2] ?? "")?.[1]);
    out.set(m[1] ?? "", { x: attr("x"), y: attr("y"), width: attr("width"), height: attr("height") });
  }
  return out;
}

/** the waypoints of the edge that draws the requirement `id` */
function waypointsOf(text: string, id: string): { x: number; y: number }[] {
  const edge = new RegExp(`<dmndi:DMNEdge\\b[^>]*dmnElementRef="${id}"[^>]*>([\\s\\S]*?)</dmndi:DMNEdge>`).exec(text);
  assert.ok(edge, `the diagram draws the requirement ${id}`);
  return [...(edge[1] ?? "").matchAll(/<di:waypoint x="([^"]*)" y="([^"]*)"/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
}

/** the pairs of shapes that overlap */
function overlapping(text: string): string[] {
  const shapes = [...shapesOf(text)];
  const out: string[] = [];
  for (const [i, [a, ra]] of shapes.entries()) {
    for (const [b, rb] of shapes.slice(i + 1)) {
      const apart =
        ra.x + ra.width <= rb.x || rb.x + rb.width <= ra.x || ra.y + ra.height <= rb.y || rb.y + rb.height <= ra.y;
      if (!apart) out.push(`${a} ${b}`);
    }
  }
  return out;
}

/** every line a result shows */
const shown = (out: Applied): string[] => [
  ...out.report.created,
  ...out.report.changed,
  ...out.report.removed,
  ...(out.report.warnings ?? []),
  ...out.report.notes,
  ...(out.report.format ?? []),
];

// ── the catalog's DRD examples ──────────────────────────────────────────────

const TARGETS: Record<string, string> = { "credit-limit-check": CREDIT, postage: POSTAGE };

/** the catalog's examples that change the requirements diagram */
const DRD_EXAMPLES = CATALOG.examples.flatMap((ex, i) =>
  ex.ops.some(
    (op) =>
      op.op === "connect" ||
      op.op === "disconnect" ||
      ["decision", "inputData", "knowledgeSource"].includes(String(op.kind)),
  )
    ? [{ i, ...ex }]
    : [],
);

test("the catalog has DRD examples, and none adds a dmn/di finding or leaves a requirement without its edge", async () => {
  assert.ok(DRD_EXAMPLES.length >= 2, "two examples at least change the requirements diagram");
  for (const ex of DRD_EXAMPLES) {
    const text = TARGETS[ex.on];
    assert.ok(text, `example ${ex.i} runs on a fixture of this test`);
    const out = await apply(text, ex.ops);
    assert.deepEqual(diFindings(out.text), diFindings(text), `example ${ex.i}: no dmn/di finding added`);
    assert.deepEqual(undrawnRequirements(out.text), [], `example ${ex.i}: every requirement has its DMNEdge`);
    assert.deepEqual(undrawnElements(out.text), [], `example ${ex.i}: every element has its DMNShape`);
    assert.deepEqual(overlapping(out.text), [], `example ${ex.i}: no shape overlaps another`);
  }
});

// ── the ops ─────────────────────────────────────────────────────────────────

test("N6: an input data added and connected to its decision is drawn in the row of its siblings, with dmn-js's route", async () => {
  const out = await apply(CREDIT, [
    { op: "add", kind: "inputData", name: "Country", as: "$country" },
    { op: "connect", source: "$country", target: "credit-limit-check" },
  ]);
  assert.deepEqual(out.report.created, [
    'inputData InputData_country "Country"',
    "information requirement InputData_country -> credit-limit-check",
  ]);
  assert.deepEqual(out.report.aliases, { $country: "InputData_country" });
  assert.deepEqual(out.ids.created, ["InputData_country", "InformationRequirement_country_credit_limit_check"]);
  assert.deepEqual(out.ids.changed, ["credit-limit-check"]);
  // the variable is the lowerCamel of the name
  assert.match(
    out.text,
    /<inputData id="InputData_country" name="Country">\s*<variable id="Variable_country" name="country" \/>/,
  );
  // the row of the decision's other input data, the first free slot of the sideways search from under the decision
  const shapes = shapesOf(out.text);
  const decision = shapes.get("credit-limit-check")!;
  const country = shapes.get("InputData_country")!;
  assert.deepEqual({ y: country.y, width: country.width, height: country.height }, { y: 247, width: 125, height: 45 });
  assert.ok(country.y >= decision.y + decision.height, "below its decision");
  assert.deepEqual(overlapping(out.text), []);
  // dmn-js's route: from the top of the input data to the decision's bottom, a point 20 below it first; the four
  // requirements into the decision end at a fifth of its width apart, sorted by where they come from
  assert.deepEqual(waypointsOf(out.text, "InformationRequirement_country_credit_limit_check"), [
    { x: country.x + 63, y: 247 },
    { x: 414, y: 180 },
    { x: 414, y: 160 },
  ]);
  assert.deepEqual(waypointsOf(out.text, "InformationRequirement_segment"), [
    { x: 220, y: 247 },
    { x: 306, y: 180 },
    { x: 306, y: 160 },
  ]);
  assert.ok(
    out.report.format?.includes("drew InputData_country below credit-limit-check, further along where it was free"),
  );
  assert.ok(out.report.format?.includes("re-routed requirement InputData_segment -> credit-limit-check"));
  assert.deepEqual(diFindings(out.text), []);
  assert.deepEqual(undrawnRequirements(out.text), []);
});

test("connect infers the requirement from its ends, as dmn-js's rules do; ends no requirement joins are usage", async () => {
  const cases: [Ops, string][] = [
    [
      [{ op: "connect", source: "InputData_country", target: "postage" }],
      "information requirement InputData_country -> postage",
    ],
    [
      [
        { op: "add", kind: "knowledgeSource", name: "Tariffs", as: "$k" },
        { op: "connect", source: "$k", target: "postage" },
      ],
      "authority requirement KnowledgeSource_tariffs -> postage",
    ],
    [
      [
        { op: "add", kind: "knowledgeSource", name: "Tariffs", as: "$k" },
        { op: "connect", source: "zone", target: "$k" },
      ],
      "authority requirement zone -> KnowledgeSource_tariffs",
    ],
    [
      [
        { op: "add", kind: "knowledgeSource", name: "Tariffs", as: "$k" },
        { op: "connect", source: "InputData_weight", target: "$k" },
      ],
      "authority requirement InputData_weight -> KnowledgeSource_tariffs",
    ],
  ];
  for (const [ops, line] of cases) {
    const out = await apply(POSTAGE, ops, "warn");
    assert.ok(out.report.created.includes(line), `${JSON.stringify(ops)}: ${line}`);
    assert.deepEqual(undrawnRequirements(out.text), [], JSON.stringify(ops));
  }
  const usage: [Ops, RegExp][] = [
    [[{ op: "connect", source: "postage", target: "InputData_weight" }], /^op 0 \(connect\): .*no requirement/],
    [[{ op: "connect", source: "zone", target: "zone" }], /^op 0 \(connect\): .*itself/],
    [[{ op: "connect", source: "Rule_express", target: "postage" }], /^op 0 \(connect\): /],
  ];
  for (const [ops, message] of usage) {
    const e = await refusal(POSTAGE, { kind: "apply", ops });
    assert.equal(e.code, "dmn-edit/usage", JSON.stringify(ops));
    assert.match(e.message, message);
  }
  const twice = await refusal(POSTAGE, {
    kind: "apply",
    ops: [{ op: "connect", source: "zone", target: "postage" }],
  });
  assert.equal(twice.code, "dmn-edit/exists");
  assert.match(twice.message, /zone -> postage/);
  assert.ok(!/Requirement_zone/.test(twice.message), "a requirement is named by its ends, never its id");
});

test("a requirement cycle is refused by the analysis (rule)", async () => {
  const e = await refusal(POSTAGE, { kind: "apply", ops: [{ op: "connect", source: "postage", target: "zone" }] });
  assert.equal(e.code, "dmn-edit/rule");
  assert.equal((e.details as { rule?: string } | undefined)?.rule, "requirement-cycle");
});

test("a decision is added with a table, a literal expression or no logic; its variable is the lowerCamel of its name", async () => {
  const out = await apply(
    POSTAGE,
    [
      {
        op: "add",
        kind: "decision",
        name: "Delivery time",
        typeRef: "number",
        expression: "if express then 1 else 3",
        as: "$d",
      },
      { op: "connect", source: "InputData_express", target: "$d" },
      { op: "add", kind: "decision", name: "Carrier", hitPolicy: "FIRST", as: "$c" },
      { op: "connect", source: "zone", target: "$c" },
      { op: "add", kind: "decision", name: "Review later", logic: "none" },
    ],
    "warn",
  );
  assert.deepEqual(out.ids.created.slice(0, 2), [
    "Decision_delivery_time",
    "InformationRequirement_express_delivery_time",
  ]);
  assert.match(
    out.text,
    /<decision id="Decision_delivery_time" name="Delivery time">\s*<variable id="Variable_delivery_time" name="deliveryTime" typeRef="number" \/>/,
  );
  assert.match(
    out.text,
    /<literalExpression id="LiteralExpression_delivery_time">\s*<text>if express then 1 else 3<\/text>/,
  );
  assert.match(
    out.text,
    /<decisionTable id="DecisionTable_carrier" hitPolicy="FIRST">\s*<output id="Output_carrier" name="carrier" \/>/,
  );
  assert.match(
    out.text,
    /<decision id="Decision_review_later" name="Review later">\s*<variable id="Variable_review_later" name="reviewLater" \/>\s*<\/decision>/,
  );
  // a decision nobody reads goes into the top row, right of what is there
  const shapes = shapesOf(out.text);
  assert.equal(shapes.get("Decision_review_later")?.y, shapes.get("postage")?.y);
  assert.deepEqual(overlapping(out.text), []);
  assert.deepEqual(undrawnRequirements(out.text), []);
  assert.deepEqual(diFindings(out.text), []);
  // a decision that reads another is drawn above what it reads
  assert.ok(shapes.get("Decision_delivery_time")!.y + 80 <= shapes.get("InputData_express")!.y);
  // the new ids carry the name; a variable that another element has is numbered
  const again = await apply(POSTAGE, [{ op: "add", kind: "inputData", name: "Zone" }], "warn");
  assert.match(
    again.text,
    /<inputData id="InputData_zone" name="Zone">\s*<variable id="Variable_zone_2" name="zone2" \/>/,
  );
  const explicit = await refusal(POSTAGE, {
    kind: "apply",
    ops: [{ op: "add", kind: "inputData", name: "Other", variable: "weight" }],
  });
  assert.equal(explicit.code, "dmn-edit/exists");
  const usage = await refusal(POSTAGE, {
    kind: "apply",
    ops: [{ op: "add", kind: "decision", name: "X", logic: "none", hitPolicy: "FIRST" }],
  });
  assert.equal(usage.code, "dmn-edit/usage");
  const unnamed = await refusal(POSTAGE, { kind: "apply", ops: [{ op: "add", kind: "inputData" }] });
  assert.equal(unnamed.code, "dmn-edit/usage");
  assert.match(unnamed.message, /needs a name/);
});

test("near anchors the new element: it is drawn beside the element named, not under its first reader", async () => {
  const out = await apply(
    POSTAGE,
    [
      {
        op: "add",
        kind: "knowledgeSource",
        name: "Tariffs",
        sourceType: "regulation",
        near: "InputData_express",
        as: "$k",
      },
      { op: "connect", source: "$k", target: "postage" },
    ],
    "warn",
  );
  const shapes = shapesOf(out.text);
  const k = shapes.get("KnowledgeSource_tariffs")!;
  const express = shapes.get("InputData_express")!;
  assert.deepEqual({ width: k.width, height: k.height }, { width: 100, height: 63 });
  assert.ok(k.y >= express.y + express.height, "below the element near names");
  assert.match(out.text, /<knowledgeSource id="KnowledgeSource_tariffs" name="Tariffs">\s*<type>regulation<\/type>/);
  assert.deepEqual(overlapping(out.text), []);
  // an authority requirement is a straight line between the two shapes
  assert.equal(waypointsOf(out.text, "AuthorityRequirement_tariffs_postage").length, 2);
});

test("no-room: a row no sideways search gets past refuses the add, naming it and the element it is drawn by", async () => {
  const e = await refusal(WALLED, {
    kind: "apply",
    ops: [
      { op: "add", kind: "inputData", name: "Region", as: "$r" },
      { op: "connect", source: "$r", target: "zone" },
    ],
  });
  assert.equal(e.code, "dmn-edit/no-room");
  assert.match(e.message, /^op 0 \(add\): .*InputData_region.*zone/);
  assert.match(e.message, /near/);
});

test("still-read: an element a column still reads is not removed; the cells that read it go first, in the same batch", async () => {
  const e = await refusal(POSTAGE, { kind: "apply", ops: [{ op: "remove", ids: ["zone"] }] });
  assert.equal(e.code, "dmn-edit/still-read");
  assert.match(e.message, /^op 0 \(remove\): zone is still read by decision postage/);
  assert.deepEqual((e.details as { ids?: string[] } | undefined)?.ids, ["zone", "postage"]);
  const country = await refusal(POSTAGE, { kind: "apply", ops: [{ op: "remove", ids: ["InputData_country"] }] });
  assert.equal(country.code, "dmn-edit/still-read");
  assert.match(country.message, /still read by decision zone/);
  // the column that reads zone goes first, then zone with its requirement, its shape and its edges
  const out = await apply(
    POSTAGE,
    [
      { op: "remove", ids: ["Input_zone"], dropConditions: true },
      { op: "remove", ids: ["zone"] },
    ],
    "warn",
  );
  assert.deepEqual(out.report.removed, [
    "input Input_zone of decision postage, with the 2 conditions it held",
    "decision zone, with 2 requirements (InputData_country -> zone, zone -> postage)",
  ]);
  assert.deepEqual(out.ids.removed, ["Input_zone", "zone", "Requirement_country", "Requirement_zone"]);
  assert.ok(!out.text.includes('dmnElementRef="zone"'), "the shape of zone is gone");
  assert.ok(
    !out.text.includes("Edge_country") && !out.text.includes("Edge_zone"),
    "the edges of its requirements are gone",
  );
  assert.deepEqual(undrawnRequirements(out.text), []);
  assert.deepEqual(errors(out.text), []);
});

test("remove: a decision nobody reads goes with its requirements; a business knowledge model is usage", async () => {
  const out = await apply(POSTAGE, [{ op: "remove", ids: ["postage"] }], "warn");
  assert.deepEqual(out.report.removed, [
    "decision postage, with 3 requirements (zone -> postage, InputData_weight -> postage, InputData_express -> postage)",
  ]);
  assert.deepEqual(out.ids.removed, ["postage", "Requirement_zone", "Requirement_weight", "Requirement_express"]);
  assert.ok(!/Shape_postage|Edge_zone|Edge_weight|Edge_express/.test(out.text));
  // an add then its removal gives the file back
  const added = await apply(
    POSTAGE,
    [{ op: "add", kind: "knowledgeSource", name: "Tariffs", near: "postage" }],
    "warn",
  );
  const removed = await apply(added.text, [{ op: "remove", ids: ["KnowledgeSource_tariffs"] }], "warn");
  assert.equal(removed.text, POSTAGE);
  const bkm = await refusal(WITH_BKM, { kind: "apply", ops: [{ op: "remove", ids: ["BKM_rates"] }] }, "warn");
  assert.equal(bkm.code, "dmn-edit/usage");
});

test("disconnect: a requirement goes with its edge; one a column still reads is warned of, and dmn-js's routes follow", async () => {
  const out = await apply(POSTAGE, [{ op: "disconnect", source: "InputData_express", target: "postage" }], "warn");
  assert.deepEqual(out.report.removed, ["information requirement InputData_express -> postage"]);
  assert.deepEqual(out.ids.removed, ["Requirement_express"]);
  assert.deepEqual(out.ids.changed, ["postage"]);
  assert.ok(!out.text.includes("Edge_express"));
  assert.ok(
    (out.report.warnings ?? []).some((w) => /postage still reads InputData_express/.test(w)),
    "a column still reads it: warned",
  );
  // the two requirements left into postage end at a third of its width apart (dmn-js re-routes them)
  assert.deepEqual(waypointsOf(out.text, "Requirement_zone").at(-1), { x: 360, y: 160 });
  assert.deepEqual(waypointsOf(out.text, "Requirement_weight").at(-1), { x: 420, y: 160 });
  assert.ok(out.report.format?.includes("re-routed requirement zone -> postage"));
  const gone = await refusal(POSTAGE, {
    kind: "apply",
    ops: [{ op: "disconnect", source: "InputData_country", target: "postage" }],
  });
  assert.equal(gone.code, "dmn-edit/not-found");
  const quiet = await apply(
    POSTAGE,
    [{ op: "disconnect", source: "InputData_country", target: "postage", ifExists: true }],
    "warn",
  );
  assert.equal(quiet.unchanged, true);
});

test("set: a DRD element's typeRef and a knowledge source's type", async () => {
  const out = await apply(
    POSTAGE,
    [
      { op: "set", id: "InputData_weight", set: { typeRef: "number" } },
      { op: "add", kind: "knowledgeSource", name: "Tariffs" },
      { op: "set", id: "KnowledgeSource_tariffs", set: { sourceType: "regulation" } },
    ],
    "warn",
  );
  assert.ok(out.report.changed.includes("inputData InputData_weight: typeRef number"));
  assert.match(out.text, /<variable id="Variable_weight" name="weight" typeRef="number" \/>/);
  assert.match(out.text, /<type>regulation<\/type>/);
});

test("a file without DMNDI gets no shapes from a DRD edit, with a note; repair and redraw draw it whole", async () => {
  const out = await apply(
    NO_DI,
    [
      { op: "add", kind: "inputData", name: "Country", as: "$c" },
      { op: "connect", source: "$c", target: "credit-limit-check" },
    ],
    "warn",
  );
  assert.ok(!out.text.includes("DMNDI"), "no diagram");
  assert.ok(
    out.report.notes.some((n) => n.includes("layout_model repair draws a diagram")),
    "the note says how a diagram comes",
  );
  for (const mode of ["repair", "redraw"] as const) {
    const laid = await layout(out.text, mode, "warn");
    assert.deepEqual(diFindings(laid.text), [], `${mode}: no dmn/di finding left`);
    assert.deepEqual(undrawnElements(laid.text), [], `${mode}: every element drawn`);
    assert.deepEqual(undrawnRequirements(laid.text), [], `${mode}: every requirement drawn`);
    assert.deepEqual(overlapping(laid.text), [], `${mode}: no overlap`);
    assert.ok(
      laid.report.format?.includes("drew credit-limit-check in row 1"),
      `${mode}: the format names each element`,
    );
  }
  const tidy = await layout(NO_DI, "tidy", "warn");
  assert.ok(!tidy.text.includes("DMNDI") && tidy.report.format === undefined, "tidy draws no diagram");
  assert.ok(tidy.report.notes.some((n) => n.includes("layout_model repair draws a diagram")));
});

test("repair draws what has no shape and no edge, below its first reader, and moves nothing that has a place", async () => {
  const out = await layout(PARTIAL, "repair");
  const before = shapesOf(PARTIAL);
  const after = shapesOf(out.text);
  for (const [id, shape] of before) assert.deepEqual(after.get(id), shape, `${id} stays where it is`);
  const express = after.get("InputData_express")!;
  const postage = after.get("postage")!;
  assert.ok(express.y >= postage.y + postage.height, "the input data is drawn below its reader");
  assert.ok(out.report.format?.some((l) => l.startsWith("drew InputData_express below postage")));
  assert.deepEqual(undrawnRequirements(out.text), []);
  assert.deepEqual(overlapping(out.text), []);
  // a file drawn whole: repair keeps its bytes
  const whole = await layout(CREDIT, "repair");
  assert.equal(whole.unchanged, true);
});

test("tidy removes the overlaps and re-routes the requirements of what moved; redraw lays out by requirement depth", async () => {
  const tidy = await layout(OVERLAPPING, "tidy");
  assert.deepEqual(overlapping(tidy.text), []);
  assert.ok(
    tidy.report.format?.some((l) => /^moved zone /.test(l)),
    "the format names what moved",
  );
  assert.ok(tidy.report.format?.includes("re-routed requirement zone -> postage"));
  const redraw = await layout(POSTAGE, "redraw");
  const s = shapesOf(redraw.text);
  // postage is read by nobody: the top row; zone, weight and express are read by it: the row below; country under zone
  assert.ok(s.get("postage")!.y < s.get("zone")!.y);
  const middle = (id: string): number => s.get(id)!.y + s.get(id)!.height / 2;
  assert.ok(Math.abs(middle("InputData_weight") - middle("zone")) <= 1, "a row's shapes share its middle");
  assert.ok(s.get("zone")!.y < s.get("InputData_country")!.y);
  assert.deepEqual(overlapping(redraw.text), []);
  assert.deepEqual(undrawnRequirements(redraw.text), []);
  assert.ok(redraw.report.format?.includes("redrew postage in row 1"));
  // a cycle is laid out too, and every inline fixture of the decisions package, none of which has a diagram
  for (const { name, text } of [{ name: "cycle", text: CYCLE }, ...INLINE_TEXTS]) {
    for (const mode of ["redraw", "repair"] as const) {
      const laid = await layout(text, mode, "warn");
      assert.deepEqual(diFindings(laid.text), [], `${mode} ${name}: no dmn/di finding`);
      assert.deepEqual(undrawnRequirements(laid.text), [], `${mode} ${name}: every requirement drawn`);
      assert.deepEqual(overlapping(laid.text), [], `${mode} ${name}: no overlap`);
    }
  }
});

test("a decision service: the layout modes refuse what this version does not draw", async () => {
  for (const mode of ["tidy", "redraw", "repair"] as const) {
    const e = await refusal(SERVICE, { kind: "layout", mode }, "warn");
    assert.equal(e.code, "dmn-edit/unsupported", mode);
  }
});

test("no DRD result names a requirement's, a shape's or an edge's id", async () => {
  const results = [
    await apply(POSTAGE, [{ op: "remove", ids: ["postage"] }], "warn"),
    await apply(POSTAGE, [{ op: "disconnect", source: "zone", target: "postage" }], "warn"),
    await layout(OVERLAPPING, "tidy"),
    await layout(POSTAGE, "redraw"),
    await layout(PARTIAL, "repair"),
  ];
  for (const out of results) {
    for (const line of shown(out)) {
      assert.ok(!/Requirement_|Shape_|Edge_|Diagram_/.test(line), `no hidden id in: ${line}`);
    }
  }
});

test("an element a batch adds and removes again is not drawn: the batch gives the file back (K6 within one batch)", async () => {
  const batches: Ops[] = [
    [
      { op: "add", kind: "inputData", name: "Foo", as: "$f" },
      { op: "remove", ids: ["$f"] },
    ],
    [
      { op: "add", kind: "inputData", name: "Foo", as: "$f" },
      { op: "connect", source: "$f", target: "postage" },
      { op: "remove", ids: ["$f"] },
    ],
    [
      { op: "add", kind: "decision", name: "Foo", expression: "1", as: "$f" },
      { op: "connect", source: "zone", target: "$f" },
      { op: "remove", ids: ["$f"] },
    ],
    [
      { op: "add", kind: "knowledgeSource", name: "Foo", near: "postage", as: "$f" },
      { op: "connect", source: "$f", target: "postage" },
      { op: "remove", ids: ["$f"] },
    ],
    // one drawn near an element the batch removes again: neither is drawn
    [
      { op: "add", kind: "inputData", name: "Foo", as: "$f" },
      { op: "add", kind: "inputData", name: "Bar", near: "$f", as: "$b" },
      { op: "remove", ids: ["$f", "$b"] },
    ],
  ];
  for (const [i, ops] of batches.entries()) {
    const out = await apply(POSTAGE, ops);
    assert.equal(out.text, POSTAGE, `batch ${i}: the file comes back as it was`);
    assert.equal(out.unchanged, true, `batch ${i}: unchanged`);
    assert.ok(!(out.report.format ?? []).some((l) => l.startsWith("drew ")), `batch ${i}: nothing drawn`);
  }
});

test("the read-back refuses a reference to an element the written text does not have", async () => {
  await readBack(POSTAGE);
  const dangling = POSTAGE.replace('dmnElementRef="InputData_express"', 'dmnElementRef="InputData_gone"');
  await assert.rejects(
    readBack(dangling),
    (e: unknown) => e instanceof EngineRefusal && e.code === "unexpected-change" && e.category === "internal",
  );
});

test("repair routes again the edge of a requirement whose element it draws: the edge reaches the new shape", async () => {
  const out = await layout(DETACHED, "repair");
  const before = shapesOf(DETACHED);
  const after = shapesOf(out.text);
  for (const [id, shape] of before) assert.deepEqual(after.get(id), shape, `${id} stays where it is`);
  const express = after.get("InputData_express")!;
  const start = waypointsOf(out.text, "Requirement_express")[0]!;
  assert.ok(
    start.x >= express.x &&
      start.x <= express.x + express.width &&
      start.y >= express.y &&
      start.y <= express.y + express.height,
    `the edge starts on the shape it now has (${JSON.stringify(start)} on ${JSON.stringify(express)})`,
  );
  assert.ok(out.report.format?.some((l) => l.startsWith("drew InputData_express below postage")));
  assert.ok(out.report.format?.includes("re-routed requirement InputData_express -> postage"));
  assert.deepEqual(undrawnRequirements(out.text), []);
  // the text annotation's association, too, follows an element repair draws
  const annotated = ANNOTATED.replace(/\s*<dmndi:DMNShape id="Shape_zone"[\s\S]*?<\/dmndi:DMNShape>/, "");
  const drawn = await layout(annotated, "repair");
  assert.ok(drawn.report.format?.includes("re-routed 1 association of a text annotation"));
});

test("an edit on a file whose diagram draws nothing draws nothing either, with the note; repair draws it whole", async () => {
  const none = diFindings(EMPTY_DIAGRAM);
  assert.ok(
    none.length === 1 && /^WARN no DMNDI section/.test(none[0]!),
    "the validator reads it as one without DMNDI",
  );
  const out = await apply(EMPTY_DIAGRAM, [
    { op: "add", kind: "inputData", name: "Country", as: "$c" },
    { op: "connect", source: "$c", target: "credit-limit-check" },
  ]);
  assert.equal(shapesOf(out.text).size, 0, "no shape drawn");
  assert.deepEqual(diFindings(out.text), diFindings(EMPTY_DIAGRAM), "no dmn/di ERROR for the older elements");
  assert.ok(
    out.report.notes.some((n) => n.includes("layout_model repair draws a diagram")),
    "the note says how a diagram comes",
  );
  const laid = await layout(out.text, "repair");
  assert.deepEqual(diFindings(laid.text), []);
  assert.deepEqual(undrawnElements(laid.text), []);
  assert.deepEqual(undrawnRequirements(laid.text), []);
});

test("a requirement without an id: every op keeps the safety net's place ids, and repair and redraw give it one and draw it", async () => {
  assert.deepEqual(undrawnRequirements(IDLESS), ["InputData_express -> postage"]);
  // the model graph names it by its place (req-<n>), which a requirement added or removed before it shifts
  const batches: Ops[] = [
    [{ op: "connect", source: "InputData_weight", target: "zone" }],
    [{ op: "disconnect", source: "zone", target: "postage" }],
    [{ op: "disconnect", source: "InputData_express", target: "postage" }],
    [
      { op: "remove", ids: ["Input_zone"], dropConditions: true },
      { op: "remove", ids: ["zone"] },
    ],
  ];
  for (const ops of batches) {
    const out = await apply(IDLESS, ops, "warn");
    assert.equal(out.unchanged, false, JSON.stringify(ops));
  }
  const tidy = await layout(IDLESS, "tidy", "warn");
  assert.equal(tidy.unchanged, true, "tidy: nothing overlaps");
  for (const mode of ["redraw", "repair"] as const) {
    const out = await layout(IDLESS, mode, "warn");
    assert.deepEqual(undrawnRequirements(out.text), [], `${mode}: the requirement is drawn`);
    assert.match(
      out.text,
      /<informationRequirement id="InformationRequirement_express_postage">/,
      `${mode}: it has an id now`,
    );
    assert.ok(out.report.format?.includes("drew requirement InputData_express -> postage"), mode);
    assert.ok(
      out.report.notes.some((n) => n === "gave 1 requirement an id, so the diagram can draw it"),
      `${mode}: the note says why the file changed beside the diagram`,
    );
    for (const line of shown(out)) assert.ok(!/Requirement_/.test(line), `${mode}: no hidden id in: ${line}`);
    assert.deepEqual(diFindings(out.text), [], mode);
  }
});

test("remove takes the associations of a text annotation with the element; tidy and redraw route them again", async () => {
  const out = await apply(
    ANNOTATED,
    [
      { op: "remove", ids: ["Input_zone"], dropConditions: true },
      { op: "remove", ids: ["zone"] },
    ],
    "warn",
  );
  assert.equal(
    out.report.removed[1],
    "decision zone, with 2 requirements (InputData_country -> zone, zone -> postage) and 1 association of a text annotation",
  );
  assert.ok(!out.text.includes("Association_zone") && !out.text.includes("Edge_association"), "association gone");
  assert.ok(out.text.includes('dmnElementRef="Annotation_zone"'), "the annotation stays, with its shape");
  assert.deepEqual(errors(out.text), []);
  const tidy = await layout(
    ANNOTATED.replace(
      /(<dmndi:DMNShape id="Shape_zone" dmnElementRef="zone">\s*<dc:Bounds height="80" width="180") x="160" y="240"/,
      '$1 x="320" y="100"',
    ),
    "tidy",
  );
  assert.ok(tidy.report.format?.includes("re-routed 1 association of a text annotation"), "tidy");
  const redraw = await layout(ANNOTATED, "redraw");
  assert.ok(redraw.report.format?.includes("redrew a text annotation below the diagram"), "redraw: the annotation");
  assert.ok(redraw.report.format?.includes("re-routed 1 association of a text annotation"), "redraw: its association");
  const zone = shapesOf(redraw.text).get("zone")!;
  const end = /<dmndi:DMNEdge id="Edge_association"[\s\S]*?<\/dmndi:DMNEdge>/.exec(redraw.text)?.[0] ?? "";
  const last = [...end.matchAll(/<di:waypoint x="([^"]*)" y="([^"]*)"/g)].at(-1)!;
  const p = { x: Number(last[1]), y: Number(last[2]) };
  assert.ok(
    p.x >= zone.x && p.x <= zone.x + zone.width && p.y >= zone.y && p.y <= zone.y + zone.height,
    "the association ends on zone where redraw put it",
  );
});

// ── the behaviour step on a DRD op (PR 10) ──────────────────────────────────

test("the change loop's behaviour step runs on a DRD op that changes what a decision reads", async () => {
  const calls: string[][] = [];
  const behaviour = async (path: string, before: string, after: string): Promise<BehaviourDiff> => {
    calls.push([path, before, after]);
    return { lines: ["2 stored test cases: every verdict stays"], cases: ["a", "b"], newlyFailing: [] };
  };
  const io = memoryIo(POSTAGE);
  const out = await editModel({ ...io, behaviour }, PATH, [{ op: "disconnect", source: "zone", target: "postage" }], {
    registry: REGISTRY,
    words: KIT_WORDS,
  });
  assert.equal(calls.length, 1, "the host's behaviour diff ran once");
  assert.ok(!io.doc().includes("Requirement_zone"));
  assert.ok(JSON.stringify(out).includes("every verdict stays"));
  const red = async (): Promise<BehaviourDiff> => ({
    lines: ["case 1 turns red"],
    cases: ["a"],
    newlyFailing: [1],
  });
  try {
    await editModel(
      { ...memoryIo(POSTAGE), behaviour: red },
      PATH,
      [{ op: "set", id: "InputData_weight", set: { variable: "mass" } }],
      {
        registry: REGISTRY,
        words: KIT_WORDS,
      },
    );
    assert.fail("refused");
  } catch (e) {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "dmn-edit/tests-would-fail");
  }
});

// ── K13: a requirements diagram near the size cap ───────────────────────────

/**
 * A requirements diagram of `n` decisions, each requiring an input data of its own, drawn in rows of 100: the
 * pairs `drawn` names (every one by default), each decision reading its input data unless `reads` is false
 */
function largeDrd(n: number, opts: { drawn?: (i: number) => boolean; reads?: boolean } = {}): string {
  const drg: string[] = [];
  const di: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = 160 + (i % 100) * 240;
    const y = 80 + Math.floor(i / 100) * 300;
    drg.push(
      `<inputData id="InputData_${i}" name="Input ${i}"><variable id="Variable_in_${i}" name="in${i}" typeRef="number" /></inputData>`,
      `<decision id="Decision_${i}" name="Decision ${i}"><variable id="Variable_d_${i}" name="d${i}" typeRef="number" />` +
        `<informationRequirement id="InformationRequirement_${i}"><requiredInput href="#InputData_${i}" /></informationRequirement>` +
        `<literalExpression id="LiteralExpression_${i}"><text>${opts.reads === false ? "2" : `in${i} * 2`}</text></literalExpression></decision>`,
    );
    if (opts.drawn?.(i) === false) continue;
    di.push(
      `<dmndi:DMNShape id="DMNShape_d_${i}" dmnElementRef="Decision_${i}"><dc:Bounds height="80" width="180" x="${x}" y="${y}" /></dmndi:DMNShape>`,
      `<dmndi:DMNShape id="DMNShape_in_${i}" dmnElementRef="InputData_${i}"><dc:Bounds height="45" width="125" x="${x + 27}" y="${y + 160}" /></dmndi:DMNShape>`,
      `<dmndi:DMNEdge id="DMNEdge_${i}" dmnElementRef="InformationRequirement_${i}"><di:waypoint x="${x + 90}" y="${y + 160}" /><di:waypoint x="${x + 90}" y="${y + 100}" /><di:waypoint x="${x + 90}" y="${y + 80}" /></dmndi:DMNEdge>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
${drg.join("\n")}
<dmndi:DMNDI><dmndi:DMNDiagram id="DMNDiagram_large">
${di.join("\n")}
</dmndi:DMNDiagram></dmndi:DMNDI>
</definitions>`;
}

/** the largest diagram of `build` within 95 % of the cap, in canonical form, with its pairs and bytes */
async function nearCap(build: (n: number) => string): Promise<{ n: number; text: string; bytes: number }> {
  const one = Buffer.byteLength(await canonicalOf(build(1)), "utf8");
  const unit = (Buffer.byteLength(await canonicalOf(build(101)), "utf8") - one) / 100;
  let n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - one) / unit);
  let text = await canonicalOf(build(n));
  let bytes = Buffer.byteLength(text, "utf8");
  if (bytes > KIT_MAX_DOC_BYTES) {
    // the ids grow by a digit on the way: a guess past the cap is scaled down to 95 % of it
    n = Math.floor((n * KIT_MAX_DOC_BYTES * 0.95) / bytes);
    text = await canonicalOf(build(n));
    bytes = Buffer.byteLength(text, "utf8");
  }
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `near the cap: ${bytes} bytes`);
  return { n, text, bytes };
}

test("K13: each costly DRD op and each layout mode on a requirements diagram near the cap, the times printed", async (t) => {
  const { n, text, bytes } = await nearCap((n) => largeDrd(n));
  /** each task, and the refusal it gets (none: it is answered) */
  const tasks: [string, GateTask, string?][] = [
    [
      "an input data added and connected (a sideways search along a full row)",
      {
        kind: "apply",
        ops: [
          { op: "add", kind: "inputData", name: "Extra", as: "$x" },
          // the last decision of the first row: the slot right of its input data is free
          { op: "connect", source: "$x", target: "Decision_99" },
        ],
      },
    ],
    [
      "a decision added near another",
      { kind: "apply", ops: [{ op: "add", kind: "decision", name: "Extra", near: "Decision_99" }] },
    ],
    [
      "a decision added where its row is full (refused no-room)",
      { kind: "apply", ops: [{ op: "add", kind: "decision", name: "Extra", near: "Decision_50" }] },
      "dmn-edit/no-room",
    ],
    [
      "a disconnect (re-routes the target's requirements)",
      { kind: "apply", ops: [{ op: "disconnect", source: "InputData_7", target: "Decision_7" }] },
    ],
    [
      "a remove refused still-read (every decision's FEEL looked at)",
      { kind: "apply", ops: [{ op: "remove", ids: ["InputData_9"] }] },
      "dmn-edit/still-read",
    ],
    ["a decision removed with its requirement", { kind: "apply", ops: [{ op: "remove", ids: [`Decision_${n - 1}`] }] }],
    ["tidy", { kind: "layout", mode: "tidy" }],
    ["redraw", { kind: "layout", mode: "redraw" }],
    ["repair", { kind: "layout", mode: "repair" }],
  ];
  const bound = kitBoundOn(40_000);
  for (const [what, task, refused] of tasks) {
    // the inline runner runs the engine on this thread, and each run reads the text anew
    const timing = await kitTimed(bound, async (): Promise<string | undefined> => {
      try {
        await gatedApply(text, {
          notation: "dmn",
          engine: dmnEngine,
          runner: new InlineRunner(REGISTRY),
          task,
          path: PATH,
          lint: "warn",
          words: KIT_WORDS,
        });
        return undefined;
      } catch (e) {
        assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
        return e.code;
      }
    });
    t.diagnostic(`K13 ${process.platform}: ${n} decisions and input data, ${bytes} bytes: ${what}: ${kitTook(timing)}`);
    assert.equal(timing.out, refused, `${what}: ${refused ?? "answered"}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

test("K13: repair draws most of a requirements diagram near the cap, the times printed", async (t) => {
  // repair draws each waiting element once its anchor is drawn; it once looked at every waiting element again for
  // each one it drew
  const cases: [string, (n: number) => string][] = [
    ["one decision and its input data drawn", (n) => largeDrd(n, { drawn: (i) => i === 0 })],
    ["every second pair drawn", (n) => largeDrd(n, { drawn: (i) => i % 2 === 0 })],
  ];
  const bound = kitBoundOn(40_000);
  for (const [what, build] of cases) {
    const { n, text, bytes } = await nearCap(build);
    const timing = await kitTimed(bound, () =>
      gatedApply(text, {
        notation: "dmn",
        engine: dmnEngine,
        runner: new InlineRunner(REGISTRY),
        task: { kind: "layout", mode: "repair" },
        path: PATH,
        lint: "warn",
        words: KIT_WORDS,
      }),
    );
    const out = timing.out;
    t.diagnostic(
      `K13 ${process.platform}: ${n} decisions and input data, ${bytes} bytes: repair, ${what}: ${kitTook(timing)}`,
    );
    assert.deepEqual(undrawnElements(out.text), [], `${what}: every element drawn`);
    assert.deepEqual(undrawnRequirements(out.text), [], `${what}: every requirement drawn`);
    assert.ok(timing.ms < bound, `repair, ${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

test("K13: one remove takes every input data of a requirements diagram near the cap, the times printed", async (t) => {
  // a remove reads the requirements and the readers of a variable through indexes made once a batch; it once read
  // every requirement and every decision's FEEL for each element it took, and the diagram once for each shape
  const { n, text, bytes } = await nearCap((n) => largeDrd(n, { reads: false }));
  const ids = Array.from({ length: n }, (_, i) => `InputData_${i}`);
  const bound = kitBoundOn(40_000);
  const timing = await kitTimed(bound, () =>
    gatedApply(text, {
      notation: "dmn",
      engine: dmnEngine,
      runner: new InlineRunner(REGISTRY),
      task: { kind: "apply", ops: [{ op: "remove", ids }] },
      path: PATH,
      lint: "warn",
      words: KIT_WORDS,
    }),
  );
  const out = timing.out;
  t.diagnostic(
    `K13 ${process.platform}: ${n} decisions and input data, ${bytes} bytes: one remove of ${n} input data: ${kitTook(timing)}`,
  );
  assert.equal(out.ids.removed.length, n * 2, "each input data with its requirement");
  assert.ok(!out.text.includes("<inputData"), "every input data gone");
  assert.deepEqual(undrawnRequirements(out.text), []);
  assert.ok(timing.ms < bound, `one remove of ${n} input data: ${kitTook(timing)}, the bound is ${bound} ms`);
});

test("K13: the decision view and the analysis of a requirements diagram of 7,000 decisions stay within their bound", async (t) => {
  // the engine reads both before and after every edit; they once looked, for every decision, at every
  // requirement (the view) and every variable (the wiring), and for every variable at every decision (the profiles)
  const graph = extractModelGraph("dmn", largeDrd(7_000))!;
  const bound = kitBoundOn(4_000);
  // each step on this thread, the fastest of up to three runs (kitTimed), the analysis's bound what the view left
  // of it; each run but the first gets a copy of the view, so no run reads what an earlier one left on it
  const derived = await kitTimed(bound, () => deriveDecision(graph));
  const view = derived.out;
  const analysed = await kitTimed(bound - derived.ms, (fresh) => analyzeDecision(fresh), {
    input: view,
    fresh: structuredClone,
  });
  t.diagnostic(
    `K13 ${process.platform}: 7,000 decisions and input data: the decision view ${kitTook(derived)}, the analysis ${kitTook(analysed)}`,
  );
  assert.equal(view.decisions.length, 7_000);
  assert.deepEqual(analysed.out.findings, []);
  const ms = derived.ms + analysed.ms;
  assert.ok(ms < bound, `${ms} ms (${derived.wall + analysed.wall} ms on the clock), the bound is ${bound} ms`);
});

// ── the outputs dmn-js opens in the browser ─────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/dmn/", import.meta.url);

test("the engine's DRD outputs for the browser check are in engine-out, current", async () => {
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const ex of DRD_EXAMPLES) expected.set(`example-${ex.i}.dmn`, (await apply(TARGETS[ex.on]!, ex.ops)).text);
  const layouts: [string, ModelLayoutMode, string][] = [
    ["postage-overlapping", "tidy", OVERLAPPING],
    ["postage", "redraw", POSTAGE],
    ["credit-limit-check-no-di", "repair", NO_DI],
    ["postage-partial", "repair", PARTIAL],
    ["uebertrag", "redraw", decisionFixtures.UEBERTRAG],
  ];
  for (const [name, mode, text] of layouts)
    expected.set(`${mode}-${name}.dmn`, (await layout(text, mode, "warn")).text);
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (name.endsWith(".dmn")) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => name.endsWith(".dmn"))
      .sort(),
    [...expected.keys()].sort(),
    "one file per output, no other",
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
});
