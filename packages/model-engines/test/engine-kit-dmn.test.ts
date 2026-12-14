/**
 * The engine kit (engine-kit.ts) on the DMN engine's decision tables and its
 * requirements diagram (src/dmn/, docs/local-designiq-phase-2.md 4.5, PR 9b and
 * PR 11; the diagram's own tests are dmn-drd.test.ts): K1 to K16 over the template,
 * credit-limit-check.dmn, apps/web's postage.dmn, the validator's
 * credit-check.dmn, the inline fixtures of @designiq/decisions, a file with
 * camunda attributes and extension elements, a file without DMNDI, the
 * outline-leak test's DMN file and a file of long ids with canaries; the kit
 * adds a CRLF copy of the first canonical one. Beside the kit: the example of
 * 4.5, the ids-in-results rule, refusals attributed to their op, `last-output`,
 * `still-tested`, a variable rename that leaves context keys and path segments
 * alone, a DMN 1.2 file, an xmlLosses result reported as a count, an analyzer
 * finding reworded with its cell cut at 120, the fixed point of dmn-moddle's
 * write (K-DMN), K13's timings by step, and a stdout that stays empty. And the
 * loop's behaviour step (PR 10) on a host's behaviour diff: a stored test case
 * the change turns red refuses the edit and its dry run unless an `accept` op
 * names exactly those cases, by name or, for a name two cases share, by number.
 * The catalog's DRD examples and the layout modes `tidy`, `redraw` and `repair`
 * run through the kit like the table ops; its provocations include `still-read`
 * and `no-room`.
 *
 * ./engines registers the engine (PR 10). A failing assertion names the fixture,
 * the op or the rule, never a canary.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { analyzeDecision, type DecisionFinding } from "@designiq/decisions/analyze";
import { AppError } from "@designiq/http-kit";
import { type DecisionView, type DerivedDecision, deriveDecision, type HitPolicy } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";
import { DmnModdle } from "dmn-moddle";
import { evaluate } from "feelin";

import * as decisionFixtures from "../../decisions/test/fixtures.ts";
import { addedFindings, analysisOf, findingWords } from "../src/dmn/analysis.ts";
import { dmnEngine, runBatch } from "../src/dmn/engine.ts";
import { readBack, readDmn, writeDmn } from "../src/dmn/read.ts";
import { type Applied, type BehaviourDiff, editModel, EngineRefusal, type GateTask } from "../src/index.ts";
import { cut, NAME_CAP } from "../src/kit/report.ts";
import {
  type Box,
  gate,
  KIT,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  type KitBehaviour,
  kitBoundOn,
  kitEdit,
  type KitFixture,
  type KitSubject,
  memoryIo,
  type Ops,
} from "./engine-kit.ts";

const PATH = "kit/decision.dmn";
const TEMPLATE = templateFor("dmn", "kit", "Kit")!;
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const canary = (): string => `Q${randomBytes(12).toString("hex")}`;

/** dmn-moddle as dmn-js builds it: the reader and writer K-DMN compares the engine with */
interface Moddle {
  fromXML(xml: string, type: string): Promise<{ rootElement: object; warnings: unknown[] }>;
  toXML(element: object, options: { format: boolean }): Promise<{ xml: string }>;
}
const moddle = (): Moddle => DmnModdle() as unknown as Moddle;

/** what dmn-js's saveXML writes of a text: dmn-moddle's read, then its formatted write */
async function canonicalOf(text: string): Promise<string> {
  const m = moddle();
  const { rootElement } = await m.fromXML(text, "dmn:Definitions");
  return (await m.toXML(rootElement, { format: true })).xml;
}

// ── the fixtures ────────────────────────────────────────────────────────────

/** the example content repo's decision: hand-formatted, so not in dmn-moddle's canonical form (F35) */
const CREDIT = read("../../../process-documentation/processes/credit-limit-check.dmn");
const CREDIT_CANON = await canonicalOf(CREDIT);
/** two decisions in a chain, both FIRST, written by hand in dmn-js's style */
const POSTAGE = read("../../../apps/web/test/browser/fixtures/dmn/postage.dmn");
/** the validator's decision: already in canonical form */
const CREDIT_CHECK = read(
  "../../validator/test/fixtures/content-repo/processes/order-to-cash/decisions/credit-check.dmn",
);

/** the decisions package's inline fixtures; VERSAND holds a rule id twice, which dmn-moddle drops (the lossy case) */
const { VERSAND, ...INLINE } = decisionFixtures;
const INLINE_FIXTURES: KitFixture[] = Object.entries(INLINE as Record<string, unknown>).flatMap(([name, text]) =>
  typeof text === "string" ? [{ name: `decisions ${name}`, text, canonical: false }] : [],
);

/** camunda attributes, an extension element and a camunda namespace: what dmn-moddle keeps (K11) */
const FOREIGN = CREDIT.replace(
  'xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/"',
  'xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" xmlns:camunda="http://camunda.org/schema/1.0/dmn"',
)
  .replace(
    '<decision id="credit-limit-check" name="Credit limit check">',
    '<decision id="credit-limit-check" name="Credit limit check" camunda:versionTag="7">\n    <extensionElements><camunda:property name="owner" value="credit team" /></extensionElements>',
  )
  .replace(
    '<input id="Input_segment" label="Customer segment">',
    '<input id="Input_segment" label="Customer segment" camunda:inputVariable="segment">',
  );

/** the example decision without its diagram */
const NO_DI = CREDIT.replace(/\s*<dmndi:DMNDI>[\s\S]*<\/dmndi:DMNDI>/, "");

/** postage.dmn with InputData_country drawn as wide as no sideways search gets past: an input data for zone has no room */
const WALLED = POSTAGE.replace(
  /(<dmndi:DMNShape id="Shape_country" dmnElementRef="InputData_country">\s*<dc:Bounds height="45") width="125" x="187"/,
  '$1 width="40000" x="-20000"',
);

/** the outline-leak test's DMN file (apps/local/test/outline-leak.test.ts dmnWithCanaries): canaries where the outline shows nothing */
const LEAK_K = Array.from({ length: 27 }, canary);
// the knowledge source's name is one the outline shows: no canary there
LEAK_K[8] = "Pricing policy";
const LEAK_CANARIES = LEAK_K.filter((_, i) => i !== 8);
const LEAK = `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${LEAK_K[0]} -->
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" xmlns:camunda="http://camunda.org/schema/1.0/dmn" id="Definitions_discount" name="Discount" namespace="http://example.com/${LEAK_K[1]}" exporter="${LEAK_K[2]}" exporterVersion="${LEAK_K[3]}">
  <extensionElements><camunda:meta value="${LEAK_K[4]}">${LEAK_K[5]}</camunda:meta></extensionElements>
  <inputData id="InputData_amount" name="Amount" camunda:note="${LEAK_K[6]}">
    <variable id="Variable_${LEAK_K[7]}" name="amount" typeRef="number" />
  </inputData>
  <knowledgeSource id="Source_1" name="${LEAK_K[8]}"><type>${LEAK_K[25]}</type></knowledgeSource>
  <textAnnotation id="Annotation_1"><text>${LEAK_K[9]}</text></textAnnotation>
  <decision id="discount" name="Discount" camunda:versionTag="${LEAK_K[10]}">
    <extensionElements><camunda:property name="x" value="${LEAK_K[11]}" /></extensionElements>
    <variable id="Variable_discount" name="discount" typeRef="number" />
    <informationRequirement id="IR_${LEAK_K[12]}"><requiredInput href="#InputData_amount" /></informationRequirement>
    <authorityRequirement id="AR_${LEAK_K[26]}"><requiredAuthority href="#Source_1" /></authorityRequirement>
    <!-- ${LEAK_K[13]} -->
    <decisionTable id="Table_${LEAK_K[14]}" hitPolicy="FIRST" outputLabel="${LEAK_K[15]}">
      <input id="Input_amount" label="Amount" camunda:inputVariable="${LEAK_K[16]}">
        <inputExpression id="InputExpression_${LEAK_K[17]}" typeRef="number"><text>amount</text></inputExpression>
      </input>
      <output id="Output_discount" name="discount" label="Discount" typeRef="number" />
      <rule id="Rule_big">
        <description>Big orders get ten percent</description>
        <inputEntry id="UnaryTests_${LEAK_K[18]}"><text>&gt;= 100</text></inputEntry>
        <outputEntry id="LiteralExpression_${LEAK_K[19]}"><text>0.1</text></outputEntry>
        <annotationEntry><text>${LEAK_K[20]}</text></annotationEntry>
      </rule>
      <rule id="Rule_rest">
        <inputEntry id="UnaryTests_rest"><text>-</text></inputEntry>
        <outputEntry id="LiteralExpression_rest"><text>0</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="Diagram_${LEAK_K[21]}" name="${LEAK_K[22]}">
      <dmndi:DMNShape id="Shape_${LEAK_K[23]}" dmnElementRef="discount"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape>
      <dmndi:DMNEdge id="Edge_${LEAK_K[24]}" dmnElementRef="IR_${LEAK_K[12]}"><di:waypoint x="1" y="2" /><di:waypoint x="3" y="4" /></dmndi:DMNEdge>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>
`;

/** the batches the outline-leak file gets besides the kit's own: every op on the elements next to its canaries */
const LEAK_BATCHES: Ops[] = [
  [{ op: "set", id: "Rule_big", set: { when: { Input_amount: ">= 200" }, then: { Output_discount: "0.2" } } }],
  [{ op: "set", id: "Rule_big", set: { annotation: "Bigger orders" }, unset: [] }],
  [{ op: "add", kind: "rule", decision: "discount", when: { Input_amount: "< 5" }, then: { Output_discount: "0" } }],
  [{ op: "add", kind: "input", decision: "discount", label: "Twice", expression: "amount * 2", typeRef: "number" }],
  [{ op: "add", kind: "output", decision: "discount", name: "reason", typeRef: "string", fill: '"none"' }],
  [{ op: "set", id: "Input_amount", set: { expression: "amount + 1", allowedValues: "> 0" } }],
  [{ op: "set", id: "Output_discount", set: { label: "Rebate", allowedValues: "0, 0.1, 0.2" } }],
  [{ op: "move", ids: ["Rule_rest"], at: "first" }],
  [{ op: "remove", ids: ["Rule_rest"] }],
  [{ op: "remove", ids: ["Input_amount"] }],
  [{ op: "remove", ids: ["Input_amount"], dropConditions: true }],
  [{ op: "remove", ids: ["Output_discount"] }],
  [{ op: "set", id: "InputData_amount", set: { variable: "total", name: "Total" } }],
  [{ op: "set", id: "discount", set: { variable: "rebate", hitPolicy: "PRIORITY" } }],
  [{ op: "set", id: "discount", set: { hitPolicy: "COLLECT", aggregation: "SUM" } }],
  [{ op: "set", id: "Source_1", set: { name: "Pricing" } }],
  [{ op: "set", id: "Rule_big", set: { when: { Input_amount: "<= ((" } } }],
  [{ op: "set", id: "Amount", set: { name: "x" } }],
  [{ op: "set", id: "Rule_bi", set: { annotation: "x" } }],
  [{ op: "title", name: "Rebates" }],
  // the requirements diagram's ops (PR 11): the knowledge source and its authority requirement next to their canaries
  [{ op: "remove", ids: ["Source_1"] }],
  [{ op: "remove", ids: ["InputData_amount"] }],
  [{ op: "disconnect", source: "Source_1", target: "discount" }],
  [{ op: "disconnect", source: "InputData_amount", target: "discount" }],
  [{ op: "connect", source: "Source_1", target: "discount" }],
  [{ op: "connect", source: "InputData_amount", target: "Source_1" }],
  [{ op: "set", id: "Source_1", set: { sourceType: "policy" } }],
  [
    { op: "add", kind: "inputData", name: "Customer", near: "discount", as: "$c" },
    { op: "connect", source: "$c", target: "discount" },
    { op: "add", kind: "decision", name: "Rebate cap", expression: "100", as: "$cap" },
    { op: "connect", source: "Source_1", target: "$cap" },
  ],
  [{ op: "remove", ids: ["discount"] }],
];

/** ids longer than the outline shows, a canary past the cut: no result may show a tail */
const TAIL = Array.from({ length: 5 }, canary);
const long = (prefix: string, i: number): string => `${prefix}${"x".repeat(130)}${TAIL[i]}`;
const LONG = {
  decision: long("Decision_", 0),
  input: long("Input_", 1),
  output: long("Output_", 2),
  rule: long("Rule_", 3),
  data: long("InputData_", 4),
};
const LONG_IDS = await canonicalOf(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_long" name="Long" namespace="http://designiq.dev/dmn/long">
  <inputData id="${LONG.data}" name="Score"><variable id="Variable_score" name="score" typeRef="number" /></inputData>
  <decision id="${LONG.decision}" name="Grade">
    <variable id="Variable_grade" name="grade" typeRef="string" />
    <informationRequirement id="InformationRequirement_score"><requiredInput href="#${LONG.data}" /></informationRequirement>
    <decisionTable id="DecisionTable_grade" hitPolicy="FIRST">
      <input id="${LONG.input}" label="Score"><inputExpression id="InputExpression_score" typeRef="number"><text>score</text></inputExpression></input>
      <output id="${LONG.output}" name="grade" typeRef="string" />
      <rule id="${LONG.rule}"><inputEntry id="UnaryTests_a"><text>&gt;= 90</text></inputEntry><outputEntry id="LiteralExpression_a"><text>"A"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`);
const LONG_BATCHES: Ops[] = [
  [{ op: "set", id: LONG.rule, set: { when: { [LONG.input]: ">= 95" }, then: { [LONG.output]: '"A+"' } } }],
  [{ op: "add", kind: "rule", decision: LONG.decision, after: LONG.rule, when: { [LONG.input]: "< 90" } }],
  [{ op: "add", kind: "input", decision: LONG.decision, before: LONG.input, label: "Bonus", expression: "score" }],
  [{ op: "add", kind: "output", decision: LONG.decision, name: "note", fill: '"x"' }],
  [{ op: "move", ids: [LONG.rule], at: "last" }],
  [{ op: "remove", ids: [LONG.input] }],
  [{ op: "remove", ids: [LONG.output] }],
  [{ op: "remove", ids: [LONG.rule] }],
  [{ op: "set", id: LONG.data, set: { variable: "points" } }],
  [{ op: "set", id: LONG.decision, set: { hitPolicy: "PRIORITY" } }],
  [{ op: "set", id: LONG.rule, set: { when: { [LONG.input]: '"high"' } } }],
  [{ op: "set", id: `${LONG.rule.slice(0, 125)}`, set: { annotation: "x" } }],
  [{ op: "add", kind: "rule", decision: LONG.decision, id: LONG.rule }],
];

/** a DMN 1.2 file: dmn-js migrates it on import, dmn-moddle 12 reads DMN 1.3 only */
const DMN12 = CREDIT.replace(
  "https://www.omg.org/spec/DMN/20191111/MODEL/",
  "http://www.omg.org/spec/DMN/20180521/MODEL/",
).replace("https://www.omg.org/spec/DMN/20191111/DMNDI/", "http://www.omg.org/spec/DMN/20180521/DMNDI/");

/** unreadable texts, each with a canary where the parser fails */
const UNREADABLE = Array.from({ length: 3 }, canary);
const BROKEN_ATTR = CREDIT.replace(
  '<decision id="credit-limit-check" name="Credit limit check">',
  `<decision id="credit-limit-check" name="Credit limit check" owner=${UNREADABLE[0]}>`,
);
const TRUNCATED = `${CREDIT.slice(0, CREDIT.indexOf("<rule"))}<rule id="${UNREADABLE[1]}`;
const NOT_XML = `just text ${UNREADABLE[2]}`;

/** a rule with one input cell fewer than its table's columns: a file the engine does not write into */
const SHORT_RULE = CREDIT_CANON.replace(
  /(<rule id="Rule_small_order">[\s\S]*?)<inputEntry id="UnaryTests_small_overdue">[\s\S]*?<\/inputEntry>/,
  "$1",
);

const FIXTURES: KitFixture[] = [
  { name: "credit-limit-check", text: CREDIT, canonical: false },
  { name: "credit-limit-check (canonical)", text: CREDIT_CANON, canonical: true },
  { name: "postage", text: POSTAGE, canonical: false },
  { name: "postage (canonical)", text: await canonicalOf(POSTAGE), canonical: true },
  { name: "credit-check", text: CREDIT_CHECK, canonical: true },
  ...INLINE_FIXTURES,
  { name: "foreign", text: FOREIGN, canonical: false, foreign: true },
  { name: "no DMNDI", text: NO_DI, canonical: false },
  // section 7's table: the outline-leak file is a fixture too, not only K9's canaried text
  { name: "outline-leak", text: LEAK, canonical: false, foreign: true },
];

// ── the hooks only DMN answers ─────────────────────────────────────────────

interface DecisionNode {
  id: string;
  name: string;
  table: boolean;
}

/** the decisions of a text, in document order */
function decisionsOf(text: string): DecisionNode[] {
  const graph = extractModelGraph("dmn", text.replaceAll("\r\n", "\n"));
  assert.ok(graph, "the kit's own text reads as DMN");
  return graph.nodes
    .filter((n) => n.type === "decision")
    .map((n) => ({ id: n.id, name: n.name ?? "", table: n.extra?.kind === "decisionTable" }));
}

/** the shapes of a text's diagram, by the element each draws */
function boxes(text: string): Box[] {
  const out: Box[] = [];
  for (const m of text.matchAll(/<dmndi:DMNShape\b([^>]*)>\s*<dc:Bounds\b([^>]*)\/>/g)) {
    const attr = (attrs: string, name: string): string | undefined =>
      new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];
    const [shape, bounds] = [m[1] ?? "", m[2] ?? ""];
    out.push({
      id: attr(shape, "dmnElementRef") ?? attr(shape, "id") ?? "",
      layer: "shape",
      x: Number(attr(bounds, "x")),
      y: Number(attr(bounds, "y")),
      width: Number(attr(bounds, "width")),
      height: Number(attr(bounds, "height")),
    });
  }
  return out;
}

// ── K13: a decision table near the size cap ────────────────────────────────

const SEGMENTS = ['"gold"', '"silver"', '"bronze"', '"gold","silver"'];
/** the large table's text with `n` rules, as written by hand; canonicalOf gives the form K13 runs on */
function largeRaw(n: number): string {
  const rules: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = String(i).padStart(8, "0");
    rules.push(
      `<rule id="Rule_${id}"><description>Rule ${i} of the large table.</description>` +
        `<inputEntry id="UnaryTests_${id}_segment"><text>${SEGMENTS[i % SEGMENTS.length]}</text></inputEntry>` +
        `<inputEntry id="UnaryTests_${id}_amount"><text>[${i}..${i + 10}]</text></inputEntry>` +
        `<inputEntry id="UnaryTests_${id}_count"><text>${i % 3 === 0 ? "-" : `&lt; ${i % 7}`}</text></inputEntry>` +
        `<outputEntry id="LiteralExpression_${id}"><text>${i % 2 === 0 ? '"approve"' : '"reject"'}</text></outputEntry></rule>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="Definitions_large" name="Large" namespace="http://designiq.dev/dmn/large">
  <inputData id="InputData_segment" name="Segment"><variable id="Variable_segment" name="segment" typeRef="string" /></inputData>
  <decision id="large" name="Large">
    <variable id="Variable_large" name="result" typeRef="string" />
    <informationRequirement id="InformationRequirement_segment"><requiredInput href="#InputData_segment" /></informationRequirement>
    <decisionTable id="DecisionTable_large" hitPolicy="FIRST">
      <input id="Input_segment" label="Segment"><inputExpression id="InputExpression_segment" typeRef="string"><text>segment</text></inputExpression><inputValues id="InputValues_segment"><text>"gold","silver","bronze"</text></inputValues></input>
      <input id="Input_amount" label="Amount"><inputExpression id="InputExpression_amount" typeRef="number"><text>amount</text></inputExpression></input>
      <input id="Input_count" label="Count"><inputExpression id="InputExpression_count" typeRef="number"><text>count</text></inputExpression></input>
      <output id="Output_result" name="result" typeRef="string"><outputValues id="OutputValues_result"><text>"approve","reject"</text></outputValues></output>
      ${rules.join("\n")}
    </decisionTable>
  </decision>
  <dmndi:DMNDI><dmndi:DMNDiagram id="DMNDiagram_large">
    <dmndi:DMNShape id="DMNShape_large" dmnElementRef="large"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape>
    <dmndi:DMNShape id="DMNShape_segment" dmnElementRef="InputData_segment"><dc:Bounds height="45" width="125" x="187" y="260" /></dmndi:DMNShape>
  </dmndi:DMNDiagram></dmndi:DMNDI>
</definitions>`;
}

/** the large table in canonical form, about 95 % of the size cap */
async function large(): Promise<string> {
  const bytes = async (n: number): Promise<number> => Buffer.byteLength(await canonicalOf(largeRaw(n)), "utf8");
  const one = await bytes(1);
  const unit = (await bytes(101)) - one;
  const n = Math.floor(((KIT_MAX_DOC_BYTES * 0.95 - one) / unit) * 100) + 1;
  return canonicalOf(largeRaw(n));
}
const LARGE = await large();

/**
 * K13's file of many small tables: 60 UNIQUE decision tables of one number column, each a first rule that lists the
 * numbers 0 to 999 and 650 rules of one number each from 1 on, which each overlap the first, as written by hand
 */
function manyTablesRaw(): string {
  const first = Array.from({ length: 1_000 }, (_, n) => `${n}`).join(",");
  const decisions = Array.from({ length: 60 }, (_, k) => {
    const rules = [first, ...Array.from({ length: 650 }, (_, i) => `${i + 1}`)].map(
      (cell, i) =>
        `<rule id="Rule_${k}_${i}"><inputEntry id="UnaryTests_${k}_${i}"><text>${cell}</text></inputEntry>` +
        `<outputEntry id="LiteralExpression_${k}_${i}"><text>"r${i}"</text></outputEntry></rule>`,
    );
    return (
      `<decision id="table_${k}" name="Table ${k}"><variable id="Variable_${k}" name="table_${k}" typeRef="string" />` +
      `<decisionTable id="DecisionTable_${k}" hitPolicy="UNIQUE">` +
      `<input id="Input_${k}" label="X"><inputExpression id="InputExpression_${k}" typeRef="number"><text>x</text>` +
      `</inputExpression></input><output id="Output_${k}" name="result" typeRef="string" />\n` +
      `${rules.join("\n")}\n</decisionTable></decision>`
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_many" name="Many" namespace="http://designiq.dev/dmn/many">
${decisions.join("\n")}
</definitions>`;
}

/** K13's batch: a rule added at the top of the table, a cell of the first rule set */
const LARGE_OPS: Ops = [
  {
    op: "add",
    kind: "rule",
    decision: "large",
    at: "first",
    when: { Input_segment: '"gold"', Input_amount: "< 0" },
    then: { Output_result: '"reject"' },
    annotation: "Negative amounts are rejected",
  },
  { op: "set", id: "Rule_00000000", set: { when: { Input_amount: "[0..5]" } } },
];

// ── the stored test cases, as a host reads them (ModelEditIo.behaviour) ─────

/** credit-limit-check.tests.yaml's case names, in their order */
const CREDIT_CASES = [
  "A blocked customer is rejected even for a tiny, clean order",
  "Three overdue invoices reject a key account too",
  "Two overdue invoices are still tolerated (boundary below the limit)",
  "Key account exactly at the 50,000 EUR ceiling is approved",
  "Key account above the ceiling goes to a human",
  "Small order from a standard customer who pays on time is approved",
  "The same small order with one overdue invoice needs a human",
];
/** the case the example of 4.5 turns red (F42) */
const RAISED = CREDIT_CASES[4]!;
/** the example of 4.5: a key account's ceiling moves to 60,000 */
const RAISE: Ops = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];

/** a host's behaviour diff, recorded: the texts it was asked about */
type RecordedBehaviour = KitBehaviour & { readonly calls: [path: string, before: string, after: string][] };

/**
 * What designIQ local's behaviour diff says of the example (inferred from the table, as 4.5 says):
 * case `red` turns red once a change raises the ceiling to 60,000; every other change moves no verdict
 */
function behaviourOf(cases: readonly string[] = CREDIT_CASES, red = 5): RecordedBehaviour {
  const calls: [string, string, string][] = [];
  const diff = async (path: string, before: string, after: string): Promise<BehaviourDiff> => {
    calls.push([path, before, after]);
    const raised = !before.includes("60000") && after.includes("60000");
    return {
      lines: [
        `${cases.length} stored test cases, run on the decision before and after the change: ` +
          (raised ? "1 turns red" : "every verdict stays"),
        // a host cuts a name in its lines as the outline cuts it
        ...(raised ? [`case ${red} "${cut(cases[red - 1]!)}": passes before the change, fails after it`] : []),
      ],
      cases,
      newlyFailing: raised ? [red] : [],
    };
  };
  return Object.assign(diff, { calls });
}

/**
 * K17: every rule of credit-limit-check.dmn and every input column moved to each
 * end and next to each other one: a move that leaves the order as it was among them
 */
const ORDER_MOVES = [
  ["Rule_blocked_customer", "Rule_too_many_overdue", "Rule_key_account", "Rule_small_order", "Rule_manual_review"],
  ["Input_segment", "Input_order_value", "Input_overdue"],
].flatMap((ids): Ops[] =>
  ids.flatMap((id) => [
    [{ op: "move", ids: [id], at: "first" }],
    [{ op: "move", ids: [id], at: "last" }],
    ...ids
      .filter((other) => other !== id)
      .flatMap((other) => [[{ op: "move", ids: [id], before: other }], [{ op: "move", ids: [id], after: other }]]),
  ]),
);

const SUBJECT: KitSubject = {
  engine: dmnEngine,
  path: PATH,
  fixtures: FIXTURES,
  // dmn-moddle drops the template's default hit policy and its unused DI namespace
  templateCanonical: false,
  noop: (text) => {
    const d = decisionsOf(text)[0];
    return d ? [{ op: "set", id: d.id, set: { name: d.name } }] : undefined;
  },
  rename: (text) => {
    const d = decisionsOf(text)[0];
    return d ? [{ op: "set", id: d.id, set: { name: `${d.name} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    { name: "outline-leak", text: LEAK, canaries: LEAK_CANARIES, batches: LEAK_BATCHES },
    { name: "long ids", text: LONG_IDS, canaries: TAIL, batches: LONG_BATCHES },
  ],
  batch: (text, n): Ops => {
    const all = decisionsOf(text);
    const table = all.find((d) => d.table);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && all[0]
        ? { op: "set", id: all[0].id, set: { name: `Kit ${i}` } }
        : { op: "add", kind: "rule", decision: table?.id ?? "", annotation: `Kit ${i}` },
    );
  },
  unreadable: [
    { name: "an attribute without quotes", text: BROKEN_ATTR, canary: UNREADABLE[0]! },
    { name: "a text that ends inside a tag", text: TRUNCATED, canary: UNREADABLE[1]! },
    { name: "no XML", text: NOT_XML, canary: UNREADABLE[2]! },
  ],
  inapplicable: {
    on: CREDIT_CANON,
    ops: [{ op: "set", id: "Rule_key_account", set: { annotation: "Key accounts first" } }],
    coEdit: (text) => text.replace(/\n\s*<rule id="Rule_key_account">[\s\S]*?<\/rule>/, ""),
  },
  // K13 (docs/local-designiq-phase-2.md G9): one gated attempt on a table near the cap, a rule added at the top
  // and a cell set. The test "K13 timings" below prints each step. G9's 2 s does not hold for DMN: dmn-moddle
  // reads the text, the engine writes and reads back what it writes and analyses the decision before and
  // after, and the gate validates both texts (each validation reads them with dmn-moddle again). On this
  // branch's development VM, which runs the Context Map's K13 about as fast as ubuntu-latest, one attempt took
  // the time the K13 timings print; the bound below leaves room for a loaded run, and the kit gives
  // windows-latest its factor. designIQ local runs the attempt in its change worker, off the server's thread
  // (apps/local/test/engine-stall.test.ts holds G9 there).
  large: { text: () => LARGE, ops: LARGE_OPS, boundMs: 40_000 },
  provoke: {
    usage: { on: CREDIT_CANON, ops: [{ op: "add", kind: "rule", decision: "credit-limit-check", x: 10 }] },
    "not-found": { on: CREDIT_CANON, ops: [{ op: "set", id: "Rule_nowhere", set: { annotation: "x" } }] },
    // an input data and an input column share the name "Customer segment"
    ambiguous: { on: CREDIT_CANON, ops: [{ op: "set", id: "Customer segment", set: { name: "Segment" } }] },
    exists: {
      on: CREDIT_CANON,
      ops: [{ op: "add", kind: "rule", decision: "credit-limit-check", id: "Rule_key_account" }],
    },
    parse: { on: BROKEN_ATTR, ops: [{ op: "title", name: "x" }] },
    unsupported: { on: DMN12, ops: [{ op: "title", name: "x" }] },
    lossy: { on: VERSAND, ops: [{ op: "title", name: "x" }] },
    "feel-syntax": {
      on: CREDIT_CANON,
      ops: [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= ((" } } }],
    },
    // a cell of 2,001 FEEL tokens, one over the cap (@designiq/decisions/feel-size)
    "feel-too-long": {
      on: CREDIT_CANON,
      ops: [
        {
          op: "set",
          id: "Rule_key_account",
          set: { when: { Input_order_value: Array.from({ length: 1_001 }, (_, i) => String(i)).join(", ") } },
        },
      ],
    },
    "cell-type": {
      on: CREDIT_CANON,
      ops: [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: '"abc"' } } }],
    },
    "value-not-allowed": {
      on: CREDIT_CANON,
      ops: [{ op: "set", id: "Rule_key_account", set: { when: { Input_segment: '"gold"' } } }],
    },
    arity: {
      on: SHORT_RULE,
      ops: [{ op: "set", id: "Rule_small_order", set: { when: { Input_overdue: "0" } } }],
    },
    "hit-policy": { on: POSTAGE, ops: [{ op: "set", id: "postage", set: { hitPolicy: "PRIORITY" } }] },
    "still-tested": { on: CREDIT_CANON, ops: [{ op: "remove", ids: ["Input_segment"] }] },
    "last-output": { on: CREDIT_CANON, ops: [{ op: "remove", ids: ["Output_credit_decision"] }] },
    // postage reads zone in its first column (PR 11)
    "still-read": { on: POSTAGE, ops: [{ op: "remove", ids: ["zone"] }] },
    "no-room": {
      on: WALLED,
      ops: [
        { op: "add", kind: "inputData", name: "Region", as: "$r" },
        { op: "connect", source: "$r", target: "zone" },
      ],
    },
    // the template's output column has no name: a second one leaves the results unaddressable (output-unnamed)
    rule: { on: TEMPLATE, ops: [{ op: "add", kind: "output", decision: "kit", name: "second" }] },
    // the loop's behaviour step, on the host's behaviour diff
    "tests-would-fail": { on: CREDIT_CANON, ops: RAISE, behaviour: behaviourOf() },
    "not-failing": {
      on: CREDIT_CANON,
      ops: [
        { op: "set", id: "Rule_key_account", set: { annotation: "Key accounts first" } },
        { op: "accept", failing: [2] },
      ],
      behaviour: behaviourOf(),
    },
    // a host whose budget the stored cases' runs exceed
    "tests-too-large": {
      on: CREDIT_CANON,
      ops: RAISE,
      behaviour: async () => ({
        lines: ["the stored cases are more than one change may run"],
        cases: CREDIT_CASES,
        newlyFailing: [],
        unrun: "budget",
      }),
    },
  },
  moves: [{ name: "credit-limit-check", text: CREDIT_CANON, batches: ORDER_MOVES }],
};

for (const [name, check] of Object.entries(KIT)) {
  test(`${name} holds for the DMN engine`, () => check(SUBJECT));
}

// ── what the engine answers ─────────────────────────────────────────────────

/** the AppError a gated call throws */
async function refusal(text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<AppError> {
  try {
    await gate(SUBJECT, text, { kind: "apply", ops }, lint);
  } catch (e) {
    assert.ok(e instanceof AppError, "a refusal is the house AppError");
    return e;
  }
  assert.fail("the batch is refused");
}

const applied = (text: string, ops: Ops, lint: "block" | "warn" = "block"): Promise<Applied> =>
  gate(SUBJECT, text, { kind: "apply", ops }, lint);

/** a rule's cells as the decision view reads them */
function cellsOf(text: string, rule: string): { when: string[]; then: string[]; description?: string } {
  const graph = extractModelGraph("dmn", text);
  for (const node of graph?.nodes ?? []) {
    const rules = (node.extra?.rules ?? []) as {
      id: string;
      inputEntries: string[];
      outputEntries: string[];
      description?: string;
    }[];
    const found = rules.find((r) => r.id === rule);
    if (found)
      return {
        when: found.inputEntries,
        then: found.outputEntries,
        ...(found.description ? { description: found.description } : {}),
      };
  }
  assert.fail(`the text has the rule ${rule}`);
}

test("the example of 4.5: a key account's ceiling moves to 60,000, reported by its rule, column and cell", async () => {
  const out = await applied(CREDIT, [
    { op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } },
  ]);
  assert.deepEqual(out.report.created, []);
  assert.deepEqual(out.report.changed, ["rule Rule_key_account: Input_order_value <= 60000"]);
  assert.deepEqual(out.report.removed, []);
  assert.deepEqual(out.report.notes, ["the file was not in the DMN format's canonical form; this write normalizes it"]);
  assert.deepEqual(cellsOf(out.text, "Rule_key_account").when, ['"key-account"', "<= 60000", "-"]);
  assert.deepEqual(out.ids.changed, ["Rule_key_account"]);
});

test("a rule is added where the op places it, with an id from its annotation and a cell for every column", async () => {
  const out = await applied(CREDIT_CANON, [
    {
      op: "add",
      kind: "rule",
      decision: "credit-limit-check",
      before: "Rule_manual_review",
      when: { Input_segment: '"standard"', "Overdue invoices": "0" },
      then: { Output_credit_decision: '"approve"' },
      annotation: "Standard customers without overdue invoices are approved",
      as: "$standard",
    },
    { op: "set", id: "$standard", set: { when: { Input_order_value: "<= 5000" } } },
  ]);
  assert.deepEqual(out.report.created, [
    "rule Rule_standard_customers_without_overdue of decision credit-limit-check, row 5 of 6",
  ]);
  assert.deepEqual(out.report.aliases, { $standard: "Rule_standard_customers_without_overdue" });
  assert.deepEqual(out.report.changed, ["rule Rule_standard_customers_without_overdue: Input_order_value <= 5000"]);
  assert.ok(out.report.notes.includes('"Overdue invoices" resolved to Input_overdue'), "a column named by its label");
  assert.deepEqual(cellsOf(out.text, "Rule_standard_customers_without_overdue"), {
    when: ['"standard"', "<= 5000", "0"],
    then: ['"approve"'],
    description: "Standard customers without overdue invoices are approved",
  });
  // the entries' ids follow the rule's and the columns' suffixes; no result names them
  assert.match(out.text, /<inputEntry id="UnaryTests_standard_customers_without_overdue_segment">/);
  assert.match(out.text, /<outputEntry id="LiteralExpression_standard_customers_without_overdue_credit_decision">/);
  const shown = JSON.stringify(out.report);
  assert.ok(
    !/UnaryTests_|LiteralExpression_|InputExpression_|DecisionTable_|DMNShape_|InformationRequirement_/.test(shown),
  );

  const plain = await applied(CREDIT_CANON, [{ op: "add", kind: "rule", decision: "credit-limit-check" }]);
  assert.deepEqual(plain.report.created, ["rule Rule_credit_limit_check_1 of decision credit-limit-check, row 6 of 6"]);
  assert.deepEqual(cellsOf(plain.text, "Rule_credit_limit_check_1"), { when: ["-", "-", "-"], then: [""] });
});

test("columns: an input gets a '-' cell in every rule, an output its fill; both move and go with their cells", async () => {
  const out = await applied(
    POSTAGE,
    [
      {
        op: "add",
        kind: "input",
        decision: "postage",
        label: "Insured",
        expression: "insured",
        typeRef: "boolean",
        after: "Input_weight",
      },
      {
        op: "add",
        kind: "output",
        decision: "postage",
        name: "carrier",
        label: "Carrier",
        typeRef: "string",
        fill: '"post"',
      },
      { op: "move", ids: ["Input_express"], at: "first" },
    ],
    "warn",
  );
  assert.deepEqual(out.report.created, [
    'input Input_insured "Insured" of decision postage, column 3 of 4',
    'output Output_carrier "carrier" of decision postage, column 2 of 2',
  ]);
  assert.deepEqual(out.report.changed, ["input Input_express of decision postage: column 1 of 4"]);
  assert.deepEqual(cellsOf(out.text, "Rule_letter"), { when: ["-", '"domestic"', "1", "-"], then: ["4.9", '"post"'] });
  // a remove gives the columns' cells back
  const back = await applied(out.text, [
    { op: "remove", ids: ["Input_insured", "Output_carrier"] },
    { op: "move", ids: ["Input_express"], at: "last" },
  ]);
  assert.equal(back.text, await canonicalOf(POSTAGE));
});

test("a move that leaves the rows or the columns in their order changes nothing and says only that", async () => {
  const d = "of decision credit-limit-check";
  const cases: [Ops, string][] = [
    [
      [{ op: "move", ids: ["Rule_blocked_customer"], at: "first" }],
      `op 0 (move): rule Rule_blocked_customer ${d} is row 1 of 5 already; nothing moved`,
    ],
    [
      [{ op: "move", ids: ["Rule_blocked_customer"], before: "Rule_too_many_overdue" }],
      `op 0 (move): rule Rule_blocked_customer ${d} is row 1 of 5 already; nothing moved`,
    ],
    [
      [{ op: "move", ids: ["Rule_too_many_overdue"], after: "Rule_blocked_customer" }],
      `op 0 (move): rule Rule_too_many_overdue ${d} is row 2 of 5 already; nothing moved`,
    ],
    [
      [{ op: "move", ids: ["Rule_small_order", "Rule_manual_review"], at: "last" }],
      `op 0 (move): rules Rule_small_order and Rule_manual_review ${d} are rows 4 and 5 of 5 already; nothing moved`,
    ],
    [
      [{ op: "move", ids: ["Input_overdue"], after: "Input_order_value" }],
      `op 0 (move): input Input_overdue ${d} is column 3 of 3 already; nothing moved`,
    ],
  ];
  for (const [ops, note] of cases) {
    const out = await applied(CREDIT_CANON, ops);
    assert.equal(out.unchanged, true, `${JSON.stringify(ops[0])}: nothing changed`);
    assert.deepEqual(out.report.changed, [], `${JSON.stringify(ops[0])}: no changed line`);
    assert.deepEqual(out.report.notes, [note], `${JSON.stringify(ops[0])}: a note says so`);
    // through the loop, dry run or not: the answer says only that nothing changed
    for (const dryRun of [false, true]) {
      const { out: looped, io } = await kitEdit(SUBJECT, CREDIT_CANON, ops, { dryRun });
      assert.ok(looped.ok && looped.unchanged, `${dryRun ? "a dry run" : "an edit"}: nothing would change`);
      assert.deepEqual(looped.change.changed ?? [], [], `${dryRun ? "a dry run" : "an edit"}: no changed line`);
      assert.deepEqual(looped.change.notes, [note], `${dryRun ? "a dry run" : "an edit"}: the note`);
      assert.equal(io.writes, 0, "nothing written");
    }
  }
  // a move of two of which one keeps its row names only the one that moved
  const one = await applied(CREDIT_CANON, [
    { op: "move", ids: ["Rule_blocked_customer", "Rule_key_account"], at: "first" },
  ]);
  assert.deepEqual(one.report.changed, [`rule Rule_key_account ${d}: row 2 of 5`]);
});

test("set: a column, a decision, an input data and a rule's annotation; name never touches a variable", async () => {
  const out = await applied(CREDIT_CANON, [
    { op: "set", id: "Input_order_value", set: { label: "Order value", typeRef: "number", allowedValues: ">= 0" } },
    { op: "set", id: "Output_credit_decision", set: { label: "Decision" }, unset: ["allowedValues"] },
    { op: "set", id: "credit-limit-check", set: { name: "Credit limit" } },
    { op: "set", id: "InputData_segment", set: { name: "Segment" } },
    { op: "set", id: "Rule_manual_review", unset: ["annotation"] },
    { op: "title", name: "Credit limits" },
  ]);
  assert.deepEqual(out.report.changed, [
    'input Input_order_value: label "Order value"',
    "input Input_order_value: allowed values >= 0",
    'output Output_credit_decision: label "Decision"',
    "output Output_credit_decision: allowed values removed",
    'decision credit-limit-check: name "Credit limit"',
    'inputData InputData_segment: name "Segment"',
    "rule Rule_manual_review: annotation removed",
    'title "Credit limits"',
  ]);
  const graph = extractModelGraph("dmn", out.text)!;
  const segment = graph.nodes.find((n) => n.id === "InputData_segment")!;
  assert.equal(segment.extra?.variable, "customerSegment", "the variable stays");
  assert.equal(graph.meta?.name, "Credit limits");
  assert.deepEqual(
    new Set(out.ids.changed),
    new Set([
      "Input_order_value",
      "Output_credit_decision",
      "credit-limit-check",
      "InputData_segment",
      "Rule_manual_review",
    ]),
  );
});

test("set: a business knowledge model's name, a knowledge source's name and type, nothing else of them", async () => {
  const text = await canonicalOf(
    CREDIT.replace(
      '<decision id="credit-limit-check"',
      '<businessKnowledgeModel id="Bkm_fee" name="Fee rules" />\n  <knowledgeSource id="Source_policy" name="Credit policy" />\n  <decision id="credit-limit-check"',
    ),
  );
  const out = await applied(text, [
    { op: "set", id: "Bkm_fee", set: { name: "Fees" } },
    { op: "set", id: "Source_policy", set: { name: "Policy" } },
  ]);
  assert.deepEqual(out.report.changed, [
    'businessKnowledgeModel Bkm_fee: name "Fees"',
    'knowledgeSource Source_policy: name "Policy"',
  ]);
  const graph = extractModelGraph("dmn", out.text)!;
  assert.equal(graph.nodes.find((n) => n.id === "Bkm_fee")?.name, "Fees");
  for (const [id, takes] of [
    ["Bkm_fee", "a business knowledge model takes name, not variable"],
    ["Source_policy", "a knowledge source takes name and sourceType; unset sourceType, not variable"],
  ] as const) {
    const e = await refusal(text, [{ op: "set", id, set: { variable: "x" } }]);
    assert.equal(e.code, "dmn-edit/usage", id);
    assert.equal(e.message, `op 0 (set): ${takes}`, id);
  }
});

test("last-output: the last output column stays; the last input column may go", async () => {
  const e = await refusal(CREDIT_CANON, [
    { op: "remove", ids: ["Rule_blocked_customer"] },
    { op: "remove", ids: ["Output_credit_decision"] },
  ]);
  assert.equal(e.code, "dmn-edit/last-output");
  assert.match(e.message, /^op 1 \(remove\): /);
  assert.match(e.message, /Output_credit_decision/);

  const inputs = await applied(
    CREDIT_CANON,
    [{ op: "remove", ids: ["Input_segment", "Input_order_value", "Input_overdue"], dropConditions: true }],
    "warn",
  );
  assert.deepEqual(cellsOf(inputs.text, "Rule_key_account"), {
    when: [],
    then: ['"approve"'],
    description: "Key accounts are approved up to 50,000 EUR without a human look.",
  });
});

test("arity: no op writes a cell of a kind into a rule whose cells of that kind do not match the columns", async () => {
  // Rule_small_order lacks an input cell: a new input column would put its cell in the wrong place
  for (const ops of [
    [{ op: "add", kind: "input", decision: "credit-limit-check", label: "Region", expression: "region", at: "first" }],
    [{ op: "set", id: "Rule_small_order", set: { when: { Input_overdue: "0" } } }],
    [{ op: "remove", ids: ["Input_overdue"], dropConditions: true }],
  ] as Ops[]) {
    const e = await refusal(SHORT_RULE, ops);
    assert.equal(e.code, "dmn-edit/arity", JSON.stringify(ops));
    assert.match(e.message, /^op 0 \((add|set|remove)\): rule Rule_small_order has 2 input cells, but the table/);
  }
  // its output cells match their columns: an output column goes in
  const out = await applied(
    SHORT_RULE,
    [{ op: "add", kind: "output", decision: "credit-limit-check", name: "reason", fill: '"x"' }],
    "warn",
  );
  assert.deepEqual(out.report.created, ['output Output_reason "reason" of decision credit-limit-check, column 2 of 2']);
});

test("still-tested: an input column a rule still tests goes only with dropConditions, which the report counts", async () => {
  const e = await refusal(CREDIT_CANON, [{ op: "remove", ids: ["Input_overdue"] }]);
  assert.equal(e.code, "dmn-edit/still-tested");
  assert.match(
    e.message,
    /^op 0 \(remove\): Input_overdue is tested by 2 rules \(Rule_too_many_overdue, Rule_small_order\)/,
  );
  assert.match(e.message, /dropConditions/);
  const out = await applied(CREDIT_CANON, [{ op: "remove", ids: ["Input_overdue"], dropConditions: true }], "warn");
  assert.deepEqual(out.report.removed, [
    "input Input_overdue of decision credit-limit-check, with the 2 conditions it held",
  ]);
  // the rule that tested only the overdue invoices now tests nothing, and the requirement on them is read by no
  // column: the analysis says so in the engine's words
  assert.deepEqual(out.report.warnings, [
    "rule Rule_key_account of decision credit-limit-check can never fire: the earlier Rule_too_many_overdue matches whenever it does (rule-shadowed)",
    "rule Rule_small_order of decision credit-limit-check can never fire: the earlier Rule_too_many_overdue matches whenever it does (rule-shadowed)",
    "rule Rule_manual_review of decision credit-limit-check tests exactly the same inputs as the earlier Rule_too_many_overdue (duplicate-rule)",
    "decision credit-limit-check requires InputData_overdue, whose variable no column reads (requirement-unused)",
  ]);
});

test("a hit policy set to UNIQUE on rules that match together: each overlap in the engine's words, with an input by column", async () => {
  const unique = [{ op: "set", id: "credit-limit-check", set: { hitPolicy: "UNIQUE" } }];
  const out = await applied(CREDIT_CANON, unique, "warn");
  assert.deepEqual(out.report.changed, ["decision credit-limit-check: hit policy UNIQUE"]);
  assert.deepEqual(out.report.warnings, [
    "rule Rule_too_many_overdue of decision credit-limit-check and the earlier Rule_blocked_customer both match one " +
      'input (Input_segment "blocked", Input_overdue 3), so it breaks UNIQUE (rules-overlap)',
    "rule Rule_key_account of decision credit-limit-check and the earlier Rule_too_many_overdue both match one input " +
      '(Input_segment "key-account", Input_order_value 50000, Input_overdue 3), so it breaks UNIQUE (rules-overlap)',
    "rule Rule_small_order of decision credit-limit-check and the earlier Rule_blocked_customer both match one input " +
      '(Input_segment "blocked", Input_order_value 1000, Input_overdue 0), so it breaks UNIQUE (rules-overlap)',
    "rule Rule_manual_review of decision credit-limit-check and the earlier Rule_blocked_customer both match one " +
      'input (Input_segment "blocked"), so it breaks UNIQUE (rules-overlap)',
  ]);

  // an overlap the text had is no warning the change added, though the input that shows it changes with a cell
  const raised = await applied(
    out.text,
    [{ op: "set", id: "Rule_small_order", set: { when: { Input_order_value: "<= 2000" } } }],
    "warn",
  );
  assert.deepEqual(raised.report.warnings, []);
});

test("an overlap, a shadowed rule and a duplicate name the earlier rule the analysis found, whatever quotes the ids and the example hold", () => {
  // the earlier rule was read from the quotes of the analysis's message: an apostrophe in an id, or a rule id quoted
  // in an example's value, named another rule
  const withIds = (policy: HitPolicy, typeRef: string, rules: [string, string][]): DerivedDecision => {
    const derived = tableView(
      policy,
      [{ expression: "x", typeRef }],
      rules.map(([, when]) => ({ when: [when], then: ['"r"'] })),
    );
    const decision = derived.decisions[0]!;
    const named = decision.rules.map((r, n) => ({ ...r, id: rules[n]![0] }));
    return { ...derived, decisions: [{ ...decision, rules: named }] };
  };
  for (const [what, view, code, earlier] of [
    [
      "an apostrophe in the earlier id",
      withIds("UNIQUE", "number", [
        ["A", "< 0"],
        ["A'B", "[1..5]"],
        ["C", "> 3"],
      ]),
      "rules-overlap",
      "A'B",
    ],
    [
      "a rule id quoted in the example",
      withIds("UNIQUE", "string", [
        ["R0", '"zz"'],
        ["X'Y", '"it\'s \'R0\'","b"'],
        ["C", "\"it's 'R0'\""],
      ]),
      "rules-overlap",
      "X'Y",
    ],
    [
      "an apostrophe in the later id",
      withIds("FIRST", "number", [
        ["C", "5"],
        ["E", "1"],
        ["C'D", "1"],
      ]),
      "duplicate-rule",
      "E",
    ],
    [
      "an empty later id",
      withIds("FIRST", "number", [
        ["C", "5"],
        ["E", "1"],
        ["", "1"],
      ]),
      "duplicate-rule",
      "E",
    ],
    [
      "an apostrophe in the later id of a shadowed rule",
      withIds("FIRST", "number", [
        ["C", "5"],
        ["E", "-"],
        ["C'D", "1"],
      ]),
      "rule-shadowed",
      "E",
    ],
  ] as const) {
    const findings = analyzeDecision(view).findings.filter((f) => f.code === code);
    assert.equal(findings.length, 1, `${what}: ${JSON.stringify(findings)}`);
    const { line } = findingWords(findings[0]!, view);
    assert.ok(line.includes(`the earlier ${earlier} `), `${what}: ${line}`);
  }
});

test("a finding's words name its decision, rule, column and earlier rule by the finding's places: a long id whole in the place, cut in the line, and rules of one id each in its own cell", () => {
  // the analysis names an id longer than 40 characters by its place alone (issue #576, 6): written whole into each
  // finding, a rule id of 1,000,000 letters shadowing 300 rules made its JSON 301 MB
  const longRule = `R${"x".repeat(5_000)}`;
  const longDecision = `D${"y".repeat(5_000)}`;
  // a label of 2,000 characters: a longer one is over the bound for a name the engine binds, a feel-too-long of its own
  const longLabel = `L${"z".repeat(1_999)}`;
  const base = tableView(
    "FIRST",
    [{ expression: "x", typeRef: "number" }],
    [
      { when: ["-"], then: [""] },
      { when: ["<= (("], then: ['"a"'] },
      { when: ["1"], then: ['"b"'] },
    ],
  );
  const decision = base.decisions[0]!;
  const view: DerivedDecision = {
    ...base,
    decisions: [
      {
        ...decision,
        id: longDecision,
        inputs: [{ ...decision.inputs[0]!, label: longLabel }],
        // two rules share an id: each finding is about its own rule's cell
        rules: decision.rules.map((r, n) => ({ ...r, id: n === 0 ? longRule : "Rule_twin" })),
      },
    ],
  };
  const after = { view, findings: analyzeDecision(view).findings };
  const lines = addedFindings({ view, findings: [] }, after).map(({ line, place }) => ({ line, place }));
  const shown = (id: string): string => `${id.slice(0, NAME_CAP - 1)}…`;
  assert.deepEqual(lines, [
    {
      line: `the cell of ${shown(longRule)} in Output_x is empty, so the rule yields null there when it fires (output-empty)`,
      place: { decision: longDecision, rule: longRule, column: "Output_x" },
    },
    {
      line: "the cell of Rule_twin in Input_0 is no FEEL unary test: <= (( (feel-syntax)",
      place: { decision: longDecision, rule: "Rule_twin", column: "Input_0" },
    },
    // both later rules: one id, two rules
    ...[0, 1].map(() => ({
      line: `rule Rule_twin of decision ${shown(longDecision)} can never fire: the earlier ${shown(longRule)} matches whenever it does (rule-shadowed)`,
      place: { decision: longDecision, rule: "Rule_twin" },
    })),
  ]);
});

test("an earlier rule without an id reads as an earlier rule, as before its place named it", () => {
  // earlierOf returned the view's rule `{ id: "" }` (an object, so taken as found), and the line read "the earlier  "
  for (const [policy, code, words] of [
    [
      "FIRST",
      "rule-shadowed",
      "rule Rule_1 of decision Decision_d can never fire: an earlier rule matches whenever it does",
    ],
    ["FIRST", "duplicate-rule", "rule Rule_1 of decision Decision_d tests exactly the same inputs as an earlier rule"],
    [
      "UNIQUE",
      "rules-overlap",
      "rule Rule_1 of decision Decision_d and an earlier rule both match one input (Input_0 1), so it breaks UNIQUE",
    ],
  ] as const) {
    const when = code === "duplicate-rule" ? ["1", "1"] : code === "rule-shadowed" ? ["-", "1"] : ["<= 5", ">= 1"];
    const base = tableView(
      policy,
      [{ expression: "x", typeRef: "number" }],
      when.map((w, n) => ({ when: [w], then: [String(n)] })),
    );
    const decision = base.decisions[0]!;
    const view: DerivedDecision = {
      ...base,
      decisions: [
        { ...decision, id: "Decision_d", rules: decision.rules.map((r, n) => ({ ...r, id: n === 0 ? "" : "Rule_1" })) },
      ],
    };
    const finding = analyzeDecision(view).findings.find((f) => f.code === code);
    assert.ok(finding, `${code}: ${JSON.stringify(analyzeDecision(view).findings)}`);
    const line = findingWords(finding, view).line;
    assert.ok(line.startsWith(words), `${code}: ${line}`);
    assert.doesNotMatch(line, /the earlier {2}/, code);
  }
});

test("an overlap's words show a column only where the engine reads the example's variable there: never one the analysis reports as no valid FEEL", () => {
  // the words matched a column by its expression trimmed by JavaScript, which takes a form feed away; FEEL does not,
  // so a column `amount\f` was shown with amount's value though the engine reads null there
  for (let code = 0; code <= 0xffff; code++) {
    const space = String.fromCharCode(code);
    if (space.trim() !== "") continue;
    const view = tableView(
      "UNIQUE",
      [
        { expression: "amount", typeRef: "number" },
        { expression: `${space}amount${space}`, typeRef: "number" },
      ],
      [
        { when: ["> 3", "-"], then: ['"a"'] },
        { when: ["< 5", "-"], then: ['"b"'] },
      ],
    );
    const d = view.decisions[0]!.id;
    const unparsed = analyzeDecision(view).findings.some((f) => f.code === "feel-syntax" && f.rule === undefined);
    const { line } = findingWords(
      {
        severity: "WARN",
        code: "rules-overlap",
        message: "rules 'Rule_0' and 'Rule_1' both match one input",
        decision: d,
        rule: "Rule_1",
        earlier: "Rule_0",
        example: { amount: 4 },
      },
      view,
    );
    const what = `U+${code.toString(16).padStart(4, "0")}`;
    assert.ok(line.includes("(Input_0 4"), `${what}: ${line}`);
    assert.equal(line.includes("Input_1 4"), !unparsed, `${what}: ${line}`);
  }
});

test("an overlap's words show a string as the input the example is, to JSON and to FEEL: a run of spaces, other whitespace and control characters escaped, not folded", () => {
  // the words cut each value as a name, which folds a run of whitespace to one space and turns C1 controls into
  // spaces: "A  B" was shown as "A B", an input neither rule matches
  const view = tableView(
    "UNIQUE",
    [{ expression: "kind", typeRef: "string" }],
    [
      { when: ['"x"'], then: ['"a"'] },
      { when: ['"y"'], then: ['"b"'] },
    ],
  );
  const d = view.decisions[0]!.id;
  for (const value of [
    "A  B",
    "A   B",
    " lead",
    "trail  ",
    "A\u00a0B",
    "A\u2028B",
    "A\u2029B",
    "A\u3000B",
    "A\u0085B",
    "A\u007fB",
    "A\u009fB",
    "A\u000bB",
    "tab\tB",
    "new\nline",
    'q"uote',
    "back\\slash",
    "A\ufeffB",
    "plain words",
    // FEEL reads \u and up to six hex digits as one code point, and knows no \b or \f: a hex digit after an escape
    // is escaped too, and every control as \u
    "Item  1",
    "a\u3000b",
    "Kunde\u00a0A",
    "\u009fA",
    "b ab   ",
    "Aab\f",
    "x\by",
    "\u0001f",
    "\ud800abc",
    "\udc00",
    "\ud83d\ude00 ok",
  ]) {
    const { line } = findingWords(
      {
        severity: "WARN",
        code: "rules-overlap",
        message: "rules 'Rule_0' and 'Rule_1' both match one input",
        decision: d,
        rule: "Rule_1",
        earlier: "Rule_0",
        example: { kind: value },
      },
      view,
    );
    const literal = /\(Input_0 (.*)\), so it breaks/.exec(line)?.[1];
    assert.ok(literal !== undefined, line);
    assert.equal(JSON.parse(literal), value, `${JSON.stringify(value)}: ${line}`);
    assert.equal(evaluate(literal).value, value, `FEEL ${JSON.stringify(value)}: ${line}`);
  }
});

test("an overlap's words read no more of a long string than they show: 200 findings of six columns of a value of 16,382 no-break spaces in well under a second", () => {
  // the words escaped and cut the whole value, up to 16,383 code units, once for each of up to six columns that read
  // the variable, though they show 40 characters: an edit took 4.4 seconds on Node 20 where main took 1.7
  const view = tableView(
    "UNIQUE",
    Array.from({ length: 6 }, () => ({ expression: "s", typeRef: "string" })),
    [
      { when: Array<string>(6).fill('"x"'), then: ['"a"'] },
      { when: Array<string>(6).fill('"y"'), then: ['"b"'] },
    ],
  );
  const d = view.decisions[0]!.id;
  const value = `${"\u00a0".repeat(16_382)}x`;
  const finding: DecisionFinding = {
    severity: "WARN",
    code: "rules-overlap",
    message: "rules 'Rule_0' and 'Rule_1' both match one input",
    decision: d,
    rule: "Rule_1",
    earlier: "Rule_0",
    example: { s: value },
  };
  const started = performance.now();
  for (let k = 0; k < 200; k++) findingWords(finding, view);
  const ms = Math.round(performance.now() - started);
  assert.ok(ms < 1_000, `${ms} ms`);
  const { line } = findingWords(finding, view);
  assert.ok(line.includes(`(Input_0 "${"\\u00a0".repeat(6)}`) && line.includes("…"), line.slice(0, 200));
});

test("a refusal names the op that caused it, not the last op that touched its table", async () => {
  const e = await refusal(CREDIT_CANON, [
    { op: "set", id: "Rule_small_order", set: { annotation: "Small orders" } },
    { op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= ((" } } },
    { op: "set", id: "Rule_manual_review", set: { annotation: "The rest" } },
  ]);
  assert.equal(e.code, "dmn-edit/feel-syntax");
  assert.equal(e.message, "op 1 (set): the cell of Rule_key_account in Input_order_value is no FEEL unary test: <= ((");
  assert.deepEqual(e.details, { op: 1, ids: ["credit-limit-check", "Rule_key_account", "Input_order_value"] });

  // a hit policy that needs allowed values, completed by a later op of the same batch, passes
  const out = await applied(POSTAGE, [
    { op: "set", id: "postage", set: { hitPolicy: "PRIORITY" } },
    { op: "set", id: "Output_postage", set: { allowedValues: "19.9, 7.9, 4.9" } },
  ]);
  assert.deepEqual(out.report.changed, [
    "decision postage: hit policy PRIORITY",
    "output Output_postage: allowed values 19.9, 7.9, 4.9",
  ]);

  // a problem the table had before stays the file's: a set beside it in the same rule passes
  const broken = CREDIT_CANON.replace("<text>&gt;= 3</text>", "<text>&gt;= ((</text>");
  const beside = await applied(
    broken,
    [{ op: "set", id: "Rule_too_many_overdue", set: { then: { Output_credit_decision: '"manual-review"' } } }],
    "warn",
  );
  assert.equal(beside.unchanged, false);

  // a column's new type checks the cells it already has
  const typed = await refusal(CREDIT_CANON, [
    { op: "set", id: "Rule_blocked_customer", set: { annotation: "Blocked" } },
    { op: "set", id: "Input_segment", set: { typeRef: "number" } },
  ]);
  assert.equal(typed.code, "dmn-edit/cell-type");
  assert.match(
    typed.message,
    /^op 1 \(set\): the cell of Rule_blocked_customer in Input_segment tests a string, but Input_segment is of type number/,
  );
});

test("a refusal names the op whose kind of change caused it, though a later op touches the same rule, column or decision", async () => {
  const cases: [string, string, Ops, string, RegExp][] = [
    [
      "a broken cell, then the column's allowed values",
      CREDIT_CANON,
      [
        { op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= ((" } } },
        { op: "set", id: "Input_order_value", set: { allowedValues: ">= 0" } },
      ],
      "dmn-edit/feel-syntax",
      /^op 0 \(set\): the cell of Rule_key_account in Input_order_value is no FEEL unary test/,
    ],
    [
      "a column's new type, then its label and its allowed values",
      CREDIT_CANON,
      [
        { op: "set", id: "Input_segment", set: { typeRef: "number" } },
        { op: "set", id: "Input_segment", set: { label: "Segment" } },
        { op: "set", id: "Input_segment", set: { allowedValues: '"blocked","key-account","standard","gold"' } },
      ],
      "dmn-edit/cell-type",
      /^op 0 \(set\): the cell of Rule_blocked_customer in Input_segment tests a string/,
    ],
    [
      "a hit policy that needs allowed values, then an input column",
      POSTAGE,
      [
        { op: "set", id: "postage", set: { hitPolicy: "PRIORITY" } },
        { op: "add", kind: "input", decision: "postage", label: "Insured", expression: "insured" },
      ],
      "dmn-edit/hit-policy",
      /^op 0 \(set\): decision postage: hit policy PRIORITY ranks the rules/,
    ],
    [
      "a second output beside an unnamed one, then the input's expression",
      TEMPLATE,
      [
        { op: "add", kind: "output", decision: "kit", name: "second" },
        { op: "set", id: "Input_1", set: { expression: "amount" } },
      ],
      "dmn-edit/rule",
      /^op 0 \(add\): decision kit has several output columns and not all of them are named/,
    ],
    [
      "a second output beside an unnamed one, then a rule",
      TEMPLATE,
      [
        { op: "add", kind: "output", decision: "kit", name: "second" },
        { op: "add", kind: "rule", decision: "kit", annotation: "Gold" },
      ],
      "dmn-edit/rule",
      /^op 0 \(add\): decision kit has several output columns and not all of them are named/,
    ],
  ];
  for (const [name, text, ops, code, message] of cases) {
    const e = await refusal(text, ops);
    assert.equal(e.code, code, name);
    assert.match(e.message, message, name);
    assert.equal((e.details as { op?: number }).op, 0, name);
  }
});

test("the analysis before and after: an added ERROR is refused as rule with the analysis's code, an added WARN reported in the engine's words with its cell cut at 120", async () => {
  const e = await refusal(TEMPLATE, [{ op: "add", kind: "output", decision: "kit", name: "second" }]);
  assert.equal(e.code, "dmn-edit/rule");
  assert.equal(e.status, 422);
  assert.equal(
    e.message,
    "op 0 (add): decision kit has several output columns and not all of them are named, so its results cannot be told apart (output-unnamed)",
  );
  assert.deepEqual(e.details, { op: 0, rule: "output-unnamed", ids: ["kit"] });

  const tail = "q".repeat(150);
  const cell = `if orderValue > 0 then "manual-review" else "${"x".repeat(150)}${tail}"`;
  const out = await applied(CREDIT_CANON, [
    { op: "set", id: "Rule_manual_review", set: { then: { Output_credit_decision: cell } } },
  ]);
  const shown = `${cell.slice(0, 119)}…`;
  assert.deepEqual(out.report.warnings, [
    `the cell of Rule_manual_review in Output_credit_decision returns ${shown}, which is not one of the column's allowed values (output-value-not-allowed)`,
  ]);
  assert.ok(!JSON.stringify(out.report).includes("qqqqqqqq"), "the cell's tail stays out");

  // a duplicate and a shadowed rule name the earlier rule, an id the outline shows
  const dup = await applied(CREDIT_CANON, [
    {
      op: "add",
      kind: "rule",
      decision: "credit-limit-check",
      when: { Input_segment: '"blocked"' },
      then: { Output_credit_decision: '"reject"' },
    },
    {
      op: "add",
      kind: "rule",
      decision: "credit-limit-check",
      when: { Input_segment: '"blocked"', Input_overdue: "0" },
      then: { Output_credit_decision: '"reject"' },
    },
  ]);
  assert.deepEqual(dup.report.warnings, [
    "rule Rule_credit_limit_check_1 of decision credit-limit-check tests exactly the same inputs as the earlier Rule_blocked_customer (duplicate-rule)",
    "rule Rule_credit_limit_check_2 of decision credit-limit-check can never fire: the earlier Rule_blocked_customer matches whenever it does (rule-shadowed)",
  ]);
});

/** one decision table, its output unnamed as the template ships it, a cell of Rule_a already broken; `columns` replaces the columns */
const tableWith = (columns: string, rules: string): Promise<string> =>
  canonicalOf(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_kit" name="Kit" namespace="http://designiq.dev/dmn/kit">
  <decision id="kit" name="Kit">
    <decisionTable id="DecisionTable_kit" hitPolicy="FIRST">
      ${columns}
      ${rules}
    </decisionTable>
  </decision>
</definitions>`);

test("a problem the file had stays the file's when the analysis names its column by an output's name or place, or by a label two inputs share", async () => {
  const input = (n: number, label: string): string =>
    `<input id="Input_${n}" label="${label}"><inputExpression id="InputExpression_${n}" typeRef="number"><text>amount${n}</text></inputExpression></input>`;
  // the analysis names the unnamed output's broken cell "#1" and the named output's by its name, as an input is labelled
  for (const output of [
    '<output id="Output_1" typeRef="string" />',
    '<output id="Output_1" name="Amount" typeRef="string" />',
  ]) {
    const text = await tableWith(
      `${input(1, "Amount")}${output}`,
      `<rule id="Rule_a"><inputEntry id="UnaryTests_a"><text>1</text></inputEntry><outputEntry id="LiteralExpression_a"><text>"x" +</text></outputEntry></rule>
      <rule id="Rule_b"><inputEntry id="UnaryTests_b"><text>2</text></inputEntry><outputEntry id="LiteralExpression_b"><text>"y"</text></outputEntry></rule>`,
    );
    for (const ops of [
      [{ op: "set", id: "Rule_a", set: { when: { Input_1: "3" } } }],
      [
        {
          op: "add",
          kind: "input",
          decision: "kit",
          label: "Count",
          expression: "count",
          typeRef: "number",
          at: "first",
        },
      ],
    ] as Ops[]) {
      const out = await applied(text, ops);
      assert.equal(out.unchanged, false, `${output}: ${JSON.stringify(ops)}`);
    }
  }

  // two input columns of one label, the second's cell broken: a set of the first's is no new problem
  const twins = await tableWith(
    `${input(1, "Amount")}${input(2, "Amount")}<output id="Output_1" name="result" typeRef="string" />`,
    `<rule id="Rule_a"><inputEntry id="UnaryTests_a1"><text>1</text></inputEntry><inputEntry id="UnaryTests_a2"><text>&lt;= ((</text></inputEntry><outputEntry id="LiteralExpression_a"><text>"x"</text></outputEntry></rule>`,
  );
  const twin = await applied(twins, [{ op: "set", id: "Rule_a", set: { when: { Input_1: "3" } } }]);
  assert.deepEqual(twin.report.changed, ["rule Rule_a: Input_1 3"]);

  // an input labelled as the unnamed output's place ("#1"): each finding names its own column and cell, and fixing
  // the input's cell leaves the output's problem the file's
  const rule = (when: string, then: string): string =>
    `<rule id="Rule_a"><inputEntry id="UnaryTests_a"><text>${when}</text></inputEntry><outputEntry id="LiteralExpression_a"><text>${then}</text></outputEntry></rule>`;
  const placed = `${input(1, "#1")}<output id="Output_1" typeRef="string" />`;
  const both = await tableWith(placed, rule("&lt;= ((", '"x" +'));
  assert.deepEqual(
    addedFindings(analysisOf(await tableWith(placed, rule("1", '"x"'))), analysisOf(both)).map((f) => f.line),
    [
      "the cell of Rule_a in Input_1 is no FEEL unary test: <= (( (feel-syntax)",
      'the cell of Rule_a in Output_1 is no FEEL expression: "x" + (feel-syntax)',
    ],
  );
  const fixed = await applied(both, [{ op: "set", id: "Rule_a", set: { when: { Input_1: "3" } } }]);
  assert.deepEqual(fixed.report.changed, ["rule Rule_a: Input_1 3"]);
});

test("every cell finding of the analysis is placed in the cell its message quotes: random tables whose labels, names and places collide", () => {
  // labels and names from one small set, "#1" and "#2" among them, so that an input's label is another column's
  // name or place; cells broken, with an exponent, empty, outside the allowed values or fine
  const names = ["", "A", "#1", "#2"];
  const whens = ["-", "", "1", "<= ((", "1e3", '"a"', "> 2e1"];
  const thens = ["", '"a"', '"z"', '"x" +', "2e2", "1"];
  let seed = 7;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  const pick = <T>(list: readonly T[]): T => list[next(list.length)]!;
  let placed = 0;
  for (let i = 0; i < 2_000; i++) {
    const inputs = Array.from({ length: 1 + next(3) }, (_, n) => ({
      id: `Input_${n}`,
      label: pick(names),
      expression: pick(["x", "", "x +", "1e2"]),
      typeRef: "number",
      inputValues: [],
    }));
    const outputs = Array.from({ length: 1 + next(2) }, (_, n) => ({
      id: `Output_${n}`,
      name: pick(names),
      label: "",
      typeRef: "string",
      outputValues: next(2) === 0 ? ['"a"'] : [],
    }));
    const rules = Array.from({ length: 1 + next(3) }, (_, n) => ({
      id: `Rule_${n}`,
      when: inputs.map(() => pick(whens)),
      then: outputs.map(() => pick(thens)),
    }));
    const decision = {
      id: "d",
      name: "D",
      variable: "d",
      typeRef: "string",
      kind: "decisionTable" as const,
      hitPolicy: "COLLECT" as const,
      inputs,
      outputs,
      rules,
      requires: { inputData: [], decisions: [] },
    };
    const view = {
      name: null,
      decisions: [decision],
      inputData: [],
      stats: { decisions: 1, inputData: 0, rules: rules.length },
    };
    const after = { view, findings: analyzeDecision(view).findings };
    const seen = new Set<string>();
    for (const { finding: f, place } of addedFindings({ view, findings: [] }, after)) {
      if (
        f.rule === undefined ||
        !["feel-syntax", "feel-exponent", "output-empty", "output-value-not-allowed"].includes(f.code)
      )
        continue;
      const where = `table ${i}: ${f.code} of ${f.rule}`;
      assert.ok(place.column !== undefined, `${where} is placed in a column`);
      const output = place.column.startsWith("Output_");
      // the analysis's message says whether the cell is an input's or an output's, and quotes the cell
      const saysOutput = f.message.startsWith(`rule '${f.rule}', output '`) || f.code.startsWith("output-");
      assert.equal(output, saysOutput, `${where}: ${place.column}`);
      const rule = rules.find((r) => r.id === f.rule)!;
      const n = Number(place.column.split("_")[1]);
      const cell = (output ? rule.then : rule.when)[n]!;
      if (f.code === "feel-syntax") assert.ok(f.message.includes(`'${cell}'`), `${where}: the cell it quotes`);
      if (f.code === "feel-exponent") assert.ok(f.message.includes("'") && /e/i.test(cell), `${where}: an exponent`);
      if (f.code === "output-empty") assert.equal(cell.trim(), "", where);
      const key = `${f.code} ${f.rule} ${place.column}`;
      assert.ok(!seen.has(key), `${where}: one finding a cell`);
      seen.add(key);
      placed++;
    }
  }
  assert.ok(placed > 2_000, `${placed} findings placed`);
});

test("a variable rename rewrites the FEEL names that read it, never a context key or a path segment", async () => {
  const text = await canonicalOf(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_rename" name="Rename" namespace="http://designiq.dev/dmn/rename">
  <inputData id="InputData_order_value" name="Order value"><variable id="Variable_order_value" name="orderValue" typeRef="number" /></inputData>
  <inputData id="InputData_other" name="Other"><variable id="Variable_other" name="other" typeRef="number" /></inputData>
  <decision id="fee" name="Fee">
    <variable id="Variable_fee" name="fee" typeRef="number" />
    <informationRequirement id="InformationRequirement_fee"><requiredInput href="#InputData_order_value" /></informationRequirement>
    <literalExpression id="LiteralExpression_fee"><text>{orderValue: orderValue * 2}.orderValue + orderValue + other.orderValue</text></literalExpression>
  </decision>
  <decision id="band" name="Band">
    <variable id="Variable_band" name="band" typeRef="string" />
    <informationRequirement id="InformationRequirement_band"><requiredInput href="#InputData_order_value" /></informationRequirement>
    <decisionTable id="DecisionTable_band" hitPolicy="FIRST">
      <input id="Input_value" label="Value"><inputExpression id="InputExpression_value" typeRef="number"><text>orderValue</text></inputExpression></input>
      <output id="Output_band" name="band" typeRef="string" />
      <rule id="Rule_high"><inputEntry id="UnaryTests_high"><text>&gt; orderValue / 2</text></inputEntry><outputEntry id="LiteralExpression_high"><text>"high " + string(orderValue)</text></outputEntry></rule>
      <rule id="Rule_rest"><inputEntry id="UnaryTests_rest"><text>-</text></inputEntry><outputEntry id="LiteralExpression_rest"><text>"low"</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="unrelated" name="Unrelated">
    <variable id="Variable_unrelated" name="unrelated" typeRef="number" />
    <literalExpression id="LiteralExpression_unrelated"><text>orderValue</text></literalExpression>
  </decision>
</definitions>`);
  const out = await applied(text, [{ op: "set", id: "InputData_order_value", set: { variable: "amount" } }], "warn");
  assert.deepEqual(out.report.changed, [
    "inputData InputData_order_value: variable orderValue -> amount, rewritten in 4 cells of fee and band",
  ]);
  const graph = extractModelGraph("dmn", out.text)!;
  const fee = graph.nodes.find((n) => n.id === "fee")!;
  assert.equal(fee.extra?.expression, "{orderValue: amount * 2}.orderValue + amount + other.orderValue");
  const band = graph.nodes.find((n) => n.id === "band")!;
  const table = band.extra as {
    inputs: { expression: string }[];
    rules: { inputEntries: string[]; outputEntries: string[] }[];
  };
  assert.equal(table.inputs[0]!.expression, "amount");
  assert.deepEqual(table.rules[0]!.inputEntries, ["> amount / 2"]);
  assert.deepEqual(table.rules[0]!.outputEntries, ['"high " + string(amount)']);
  // a decision that does not require the input data reads a name of its own
  assert.equal(graph.nodes.find((n) => n.id === "unrelated")!.extra?.expression, "orderValue");
  assert.equal(graph.nodes.find((n) => n.id === "InputData_order_value")!.extra?.variable, "amount");
  assert.equal(graph.nodes.find((n) => n.id === "InputData_order_value")!.name, "Order value", "the name stays");

  const bad = await refusal(text, [{ op: "set", id: "InputData_order_value", set: { variable: "order value" } }]);
  assert.equal(bad.code, "dmn-edit/usage");
});

test("a variable rename leaves a cell that binds the old name itself as it is, and counts such cells in a note", async () => {
  const fileWith = (then: string): Promise<string> =>
    canonicalOf(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_binds" name="Binds" namespace="http://designiq.dev/dmn/binds">
  <inputData id="InputData_order_value" name="Order value"><variable id="Variable_order_value" name="orderValue" typeRef="number" /></inputData>
  <decision id="fee" name="Fee">
    <variable id="Variable_fee" name="fee" typeRef="number" />
    <informationRequirement id="InformationRequirement_fee"><requiredInput href="#InputData_order_value" /></informationRequirement>
    <literalExpression id="LiteralExpression_fee"><text>for orderValue in [1, 2] return orderValue * 2</text></literalExpression>
  </decision>
  <decision id="band" name="Band">
    <variable id="Variable_band" name="band" typeRef="string" />
    <informationRequirement id="InformationRequirement_band"><requiredInput href="#InputData_order_value" /></informationRequirement>
    <decisionTable id="DecisionTable_band" hitPolicy="FIRST">
      <input id="Input_value" label="Value"><inputExpression id="InputExpression_value" typeRef="number"><text>orderValue</text></inputExpression></input>
      <output id="Output_band" name="band" />
      <rule id="Rule_high"><inputEntry id="UnaryTests_high"><text>&gt; 2</text></inputEntry><outputEntry id="LiteralExpression_high"><text>${then}</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`);
  const one = await applied(await fileWith('"high"'), [
    { op: "set", id: "InputData_order_value", set: { variable: "amount" } },
  ]);
  assert.deepEqual(one.report.changed, [
    "inputData InputData_order_value: variable orderValue -> amount, rewritten in 1 cell of band",
  ]);
  assert.deepEqual(one.report.notes, [
    "op 0 (set): 1 cell binds the name orderValue itself (for, some, every, a function's parameter) and stays as it is",
  ]);
  const graph = extractModelGraph("dmn", one.text)!;
  assert.equal(
    graph.nodes.find((n) => n.id === "fee")!.extra?.expression,
    "for orderValue in [1, 2] return orderValue * 2",
  );

  const two = await applied(await fileWith("some orderValue in [1] satisfies orderValue &gt; 0"), [
    { op: "set", id: "InputData_order_value", set: { variable: "amount" } },
  ]);
  assert.deepEqual(two.report.notes, [
    "op 0 (set): 2 cells bind the name orderValue themselves (for, some, every, a function's parameter) and stay as they are",
  ]);
  assert.deepEqual(cellsOf(two.text, "Rule_high").then, ["some orderValue in [1] satisfies orderValue > 0"]);
});

test("a variable rename onto a name another element of the file has is refused (exists): a rename, never a merge", async () => {
  for (const [to, other] of [
    ["customerSegment", "InputData_segment"],
    ["creditDecision", "credit-limit-check"],
  ] as const) {
    const e = await refusal(CREDIT_CANON, [{ op: "set", id: "InputData_order_value", set: { variable: to } }]);
    assert.equal(e.code, "dmn-edit/exists", to);
    assert.equal(e.status, 400, to);
    assert.equal(
      e.message,
      `op 0 (set): ${to} is the variable of ${other}; give the variable a name no other element of the file has`,
    );
    assert.deepEqual(e.details, { op: 0, ids: ["InputData_order_value", other] });
  }
  // its own name again is no rename at all
  const same = await applied(CREDIT_CANON, [
    { op: "set", id: "InputData_order_value", set: { variable: "orderValue" } },
  ]);
  assert.equal(same.unchanged, true);
});

test("ids the outline does not show name nothing: an entry, a requirement, a table and a variable are not found, and no candidate is one", async () => {
  for (const hidden of [
    "UnaryTests_key_value",
    "LiteralExpression_key",
    "InformationRequirement_segment",
    "DecisionTable_credit_limit_check",
    "Variable_order_value",
    "InputExpression_segment",
    "DMNShape_credit_limit_check",
  ]) {
    const e = await refusal(CREDIT_CANON, [{ op: "set", id: hidden, set: { name: "x" } }]);
    assert.equal(e.code, "dmn-edit/not-found", hidden);
    const candidates = e.message.split("; candidates: ")[1] ?? "";
    assert.ok(
      !/UnaryTests_|LiteralExpression_|InformationRequirement_|DecisionTable_|Variable_|InputExpression_|DMNShape_/.test(
        candidates,
      ),
      hidden,
    );
  }
});

test("a file the engine cannot keep whole is refused: DMN 1.2 as unsupported, lost parts as a count, never their ids", async () => {
  const old = await refusal(DMN12, [{ op: "title", name: "x" }]);
  assert.equal(old.code, "dmn-edit/unsupported");
  assert.match(old.message, /DMN 1\.3/);

  const lossy = await refusal(VERSAND, [{ op: "title", name: "x" }]);
  assert.equal(lossy.code, "dmn-edit/lossy");
  assert.equal(
    lossy.message,
    "the file holds 5 parts the decision modeler does not keep (validate names them), so a write would lose them; nothing was changed",
  );
  for (const id of ["Rule_eu", "p7", "p8", "p9"]) assert.ok(!lossy.message.includes(`'${id}'`), id);

  for (const [name, text] of [
    ["an attribute without quotes", BROKEN_ATTR],
    ["truncated", TRUNCATED],
    ["no XML", NOT_XML],
  ] as const) {
    const e = await refusal(text, [{ op: "title", name: "x" }]);
    assert.equal(e.code, "dmn-edit/parse", name);
    assert.equal(e.message, "the file does not read as DMN (validate names the problem); nothing was changed", name);
  }
});

test("comments and the outline-leak file: a write drops its XML comments with a note that counts them", async () => {
  const out = await applied(LEAK, [{ op: "title", name: "Rebates" }], "warn");
  assert.ok(
    out.report.notes.includes("the write drops 2 XML comments, which the decision modeler keeps none of"),
    out.report.notes.join("\n"),
  );
  assert.ok(!out.text.includes("<!--"));
});

test("a reference to an element the file does not have: the write drops it with a note that counts it, never its id", async () => {
  const gone = canary();
  const text = CREDIT.replace(
    '      <dmndi:DMNShape id="DMNShape_segment"',
    `      <dmndi:DMNShape id="DMNShape_gone" dmnElementRef="${gone}"><dc:Bounds height="45" width="125" x="900" y="900" /></dmndi:DMNShape>\n      <dmndi:DMNShape id="DMNShape_segment"`,
  );
  assert.notEqual(text, CREDIT, "the fixture plants the reference");
  const out = await applied(text, [{ op: "title", name: "Credit limits" }]);
  assert.deepEqual(out.report.notes, [
    "the file was not in the DMN format's canonical form; this write normalizes it",
    "the write drops 1 reference to an element the file does not have, as every save of the decision modeler does",
  ]);
  assert.ok(!out.text.includes(gone));
  assert.ok(!JSON.stringify(out.report).includes(gone));
});

test("a file without DMNDI gets no diagram from a table edit", async () => {
  const out = await applied(
    NO_DI,
    [{ op: "add", kind: "rule", decision: "credit-limit-check", annotation: "Another" }],
    "warn",
  );
  assert.ok(!out.text.includes("DMNDI"));
});

test("an op that names one rule or column twice, by id, alias or name, is a usage refusal, never a second move, remove or cell", async () => {
  const cases: [Ops, string][] = [
    [
      [{ op: "move", ids: ["Rule_key_account", "Rule_key_account"], at: "first" }],
      "op 0 (move): Rule_key_account is named twice in ids",
    ],
    [
      [{ op: "move", ids: ["Input_segment", "Input_segment"], at: "last" }],
      "op 0 (move): Input_segment is named twice in ids",
    ],
    [
      [
        { op: "add", kind: "rule", decision: "credit-limit-check", as: "$new" },
        { op: "move", ids: ["$new", "Rule_credit_limit_check_1"], at: "first" },
      ],
      "op 1 (move): Rule_credit_limit_check_1 is named twice in ids",
    ],
    [
      [{ op: "remove", ids: ["Rule_key_account", "Rule_key_account"] }],
      "op 0 (remove): Rule_key_account is named twice in ids",
    ],
    [
      [{ op: "remove", ids: ["Rule_key_account", "Rule_key_account"], ifExists: true }],
      "op 0 (remove): Rule_key_account is named twice in ids",
    ],
    [
      [{ op: "remove", ids: ["Output_credit_decision", "Credit decision"] }],
      "op 0 (remove): Output_credit_decision is named twice in ids",
    ],
    [
      [
        {
          op: "add",
          kind: "rule",
          decision: "credit-limit-check",
          when: { Input_segment: '"standard"', "Customer segment": '"blocked"' },
        },
      ],
      "op 0 (add): Input_segment is named twice in when",
    ],
    [
      [
        {
          op: "set",
          id: "Rule_key_account",
          set: { then: { Output_credit_decision: '"approve"', "Credit decision": '"reject"' } },
        },
      ],
      "op 0 (set): Output_credit_decision is named twice in then",
    ],
  ];
  for (const [ops, message] of cases) {
    const e = await refusal(CREDIT_CANON, ops);
    assert.equal(e.code, "dmn-edit/usage", JSON.stringify(ops));
    assert.equal(e.message, message);
  }
});

test("the ops' usage refusals: a key another kind takes, a decision without a table, ends no requirement joins", async () => {
  const cases: [Ops, RegExp][] = [
    [[{ op: "add", kind: "rule", decision: "credit-limit-check", label: "x" }], /^op 0 \(add\): a rule takes /],
    [
      [{ op: "add", kind: "input", decision: "credit-limit-check", label: "x" }],
      /^op 0 \(add\): an input column needs label and expression/,
    ],
    [[{ op: "set", id: "Rule_key_account", set: { hitPolicy: "FIRST" } }], /^op 0 \(set\): a rule takes /],
    [
      [{ op: "connect", source: "credit-limit-check", target: "InputData_segment" }],
      /^op 0 \(connect\): no requirement goes from a decision to an input data/,
    ],
    [[{ op: "add", kind: "inputData", name: "x", when: {} }], /^op 0 \(add\): an input data takes /],
    [[{ op: "move", ids: ["Rule_key_account"], before: "Input_segment" }], /^op 0 \(move\): /],
    [[{ op: "add", kind: "rule", decision: "credit-limit-check", id: "1 bad" }], /^op 0 \(add\): id is /],
  ];
  for (const [ops, message] of cases) {
    const e = await refusal(CREDIT_CANON, ops);
    assert.equal(e.code, "dmn-edit/usage", JSON.stringify(ops));
    assert.match(e.message, message);
  }
  const literal = await refusal(decisionFixtures.PROVISION, [{ op: "add", kind: "rule", decision: "provision" }]);
  assert.equal(literal.code, "dmn-edit/usage");
  assert.match(literal.message, /^op 0 \(add\): decision provision has no decision table/);
});

test("K11: camunda attributes and extension elements survive an edit (xmlLosses empty)", async () => {
  const { xmlLosses } = await import("@designiq/notations/xml-losses");
  const out = await applied(FOREIGN, [{ op: "add", kind: "rule", decision: "credit-limit-check", annotation: "Kept" }]);
  assert.deepEqual(xmlLosses(await canonicalOf(FOREIGN), out.text), []);
  for (const kept of ['camunda:versionTag="7"', 'camunda:inputVariable="segment"', "<camunda:property"]) {
    assert.ok(out.text.includes(kept), kept);
  }
});

test("K-DMN: dmn-moddle's write of every example's output is the output itself (a fixed point after one write)", async () => {
  const targets: Record<string, string> = { template: TEMPLATE };
  for (const f of FIXTURES) targets[f.name] = f.text;
  for (const [i, ex] of dmnEngine.catalog.examples.entries()) {
    const out = await applied(targets[ex.on]!, ex.ops, "warn");
    assert.equal(await canonicalOf(out.text), out.text, `example ${i}`);
  }
  for (const f of FIXTURES) {
    const out = await applied(f.text, [{ op: "title", name: "Fixed point" }], "warn");
    assert.equal(await canonicalOf(out.text), out.text, f.name);
  }
});

test("the engine reads back what it writes: a text dmn-moddle reads with warnings is never answered", async () => {
  const { rootElement } = await moddle().fromXML(CREDIT_CANON, "dmn:Definitions");
  const doc = await readDmn(CREDIT_CANON);
  assert.equal(await writeDmn(doc.root), CREDIT_CANON);
  assert.ok(rootElement);
  await readBack(CREDIT_CANON);
  // an id twice, an element the schema has no place for, no DMN at all: an engine bug, refused whatever lint says
  for (const [name, text] of [
    ["an id twice", CREDIT_CANON.replace('<rule id="Rule_small_order">', '<rule id="Rule_key_account">')],
    ["an unknown element", CREDIT_CANON.replace("<decisionTable ", "<decisionTabel />\n    <decisionTable ")],
    ["no XML", "just text"],
  ] as const) {
    assert.notEqual(text, CREDIT_CANON, name);
    await assert.rejects(
      readBack(text),
      (e: unknown) =>
        e instanceof EngineRefusal &&
        e.code === "unexpected-change" &&
        e.category === "internal" &&
        e.message === "the engine wrote a DMN text the decision modeler would not read whole; nothing was written",
      name,
    );
  }
});

test("an output column's removal checks what the hit policy needs of the columns left", async () => {
  // PRIORITY ranks by the output columns' allowed values; Output_b is the one column that has any
  const text = await tableWith(
    `<input id="Input_1" label="A"><inputExpression id="InputExpression_1" typeRef="number"><text>a</text></inputExpression></input>
      <output id="Output_a" name="a" typeRef="string" />
      <output id="Output_b" name="b" typeRef="string"><outputValues id="OutputValues_b"><text>"x","y"</text></outputValues></output>`,
    `<rule id="Rule_1"><inputEntry id="UnaryTests_1"><text>1</text></inputEntry><outputEntry id="LiteralExpression_1a"><text>"p"</text></outputEntry><outputEntry id="LiteralExpression_1b"><text>"x"</text></outputEntry></rule>`,
  );
  const priority = text.replace('hitPolicy="FIRST"', 'hitPolicy="PRIORITY"');
  assert.notEqual(priority, text);
  const e = await refusal(priority, [{ op: "remove", ids: ["Output_b"] }]);
  assert.equal(e.code, "dmn-edit/hit-policy");
  assert.equal(
    e.message,
    "op 0 (remove): decision kit: hit policy PRIORITY ranks the rules by the allowed values of the output columns, and no output column has any",
  );
  // under FIRST nothing ranks by them: the column goes
  const out = await applied(text, [{ op: "remove", ids: ["Output_b"] }]);
  assert.deepEqual(out.report.removed, ["output Output_b of decision kit"]);
});

test("a finding names a second element only by an id of the decision view, whatever else its message quotes", () => {
  const view = tableView("FIRST", 1, [
    { when: ['"a"'], then: ['"x"'] },
    { when: ['"a"'], then: ['"y"'] },
  ]);
  const stray = canary();
  for (const [code, message, line] of [
    [
      "duplicate-rule",
      `rule 'Rule_1' tests exactly the same inputs as '${stray}' and as 'Rule_0'`,
      "rule Rule_1 of decision d tests exactly the same inputs as the earlier Rule_0 (duplicate-rule)",
    ],
    [
      "rule-shadowed",
      `rule 'Rule_1' is unreachable: '${stray}', the earlier 'Rule_0', matches whenever it does`,
      "rule Rule_1 of decision d can never fire: the earlier Rule_0 matches whenever it does (rule-shadowed)",
    ],
    [
      "duplicate-rule",
      `rule 'Rule_1' tests exactly the same inputs as '${stray}'`,
      "rule Rule_1 of decision d tests exactly the same inputs as an earlier rule (duplicate-rule)",
    ],
    [
      "rules-overlap",
      `rules '${stray}' and 'Rule_1' both match one input (c0 "a"): it violates FIRST`,
      'rule Rule_1 of decision d and an earlier rule both match one input (Input_0 "a"), so it breaks FIRST ' +
        "(rules-overlap)",
    ],
  ] as const) {
    const example = code === "rules-overlap" ? { example: { c0: "a", [stray]: 1 } } : {};
    const words = findingWords({ severity: "WARN", code, message, decision: "d", rule: "Rule_1", ...example }, view);
    assert.equal(words.line, line, message);
  }
  // an example names a column only by its id, its value as a FEEL literal cut at 40 characters
  const long = findingWords(
    {
      severity: "WARN",
      code: "rules-overlap",
      message: "rules 'Rule_0' and 'Rule_1' both match one input",
      decision: "d",
      rule: "Rule_1",
      example: { c0: `${"x".repeat(60)}\n${stray}` },
    },
    view,
  );
  assert.equal(
    long.line,
    `rule Rule_1 of decision d and the earlier Rule_0 both match one input (Input_0 "${"x".repeat(38)}…), so it ` +
      "breaks FIRST (rules-overlap)",
  );
  // a number as a cell writes it, without an exponent
  const large = findingWords(
    {
      severity: "WARN",
      code: "rules-overlap",
      message: "rules 'Rule_0' and 'Rule_1' both match one input",
      decision: "d",
      rule: "Rule_1",
      example: { c0: 1e21 },
    },
    view,
  );
  assert.equal(
    large.line,
    "rule Rule_1 of decision d and the earlier Rule_0 both match one input (Input_0 1000000000000000000000), so it " +
      "breaks FIRST (rules-overlap)",
  );
  // a number of more than 100 fraction digits too, cut: FEEL reads "1e-121" as 1, an input the example is not
  for (const [value, digits] of [
    [1e-121, "0.".padEnd(39, "0")],
    [-5e-324, "-0.".padEnd(39, "0")],
  ] as const) {
    const tiny = findingWords(
      {
        severity: "WARN",
        code: "rules-overlap",
        message: "rules 'Rule_0' and 'Rule_1' both match one input",
        decision: "d",
        rule: "Rule_1",
        example: { c0: value },
      },
      view,
    );
    assert.equal(
      tiny.line,
      `rule Rule_1 of decision d and the earlier Rule_0 both match one input (Input_0 ${digits}…), so it ` +
        "breaks FIRST (rules-overlap)",
    );
  }
});

/** an input column of tableView: its expression, type and allowed values */
interface ColumnOf {
  readonly expression: string;
  readonly typeRef: string;
  readonly inputValues?: string[];
}

/**
 * a decision view of one table: `inputs` input columns (string columns `c0`, `c1`, ... or the columns given), one
 * output, the rules given
 */
function tableView(
  hitPolicy: HitPolicy,
  inputs: number | readonly ColumnOf[],
  rules: { when: string[]; then: string[] }[],
): DerivedDecision {
  const columns: readonly ColumnOf[] =
    typeof inputs === "number"
      ? Array.from({ length: inputs }, (_, n) => ({ expression: `c${n}`, typeRef: "string" }))
      : inputs;
  const decision: DecisionView = {
    id: "d",
    name: "D",
    variable: "d",
    typeRef: "string",
    kind: "decisionTable",
    hitPolicy,
    inputs: columns.map((column, n) => ({
      id: `Input_${n}`,
      label: `c${n}`,
      expression: column.expression,
      typeRef: column.typeRef,
      inputValues: column.inputValues ?? [],
    })),
    outputs: [{ id: "Output_x", name: "x", label: "", typeRef: "string", outputValues: [] }],
    rules: rules.map((r, n) => ({ id: `Rule_${n}`, ...r })),
    requires: { inputData: [], decisions: [] },
  };
  return {
    name: null,
    decisions: [decision],
    inputData: [],
    stats: { decisions: 1, inputData: 0, rules: rules.length },
  };
}

test("K13: the analysis of a table whose first rules are general, of an ANY table whose overlapping rules agree, and of UNIQUE tables the overlap check compares up to its bound (the engine's work included), stays within its bound", (t) => {
  // the engine analyses a decision before and after each edit; its shadow check once walked every earlier rule
  // that subsumes a later one (FIRST: the first half general, the second half specific; ANY: every overlap agrees)
  let seed = 7;
  const next = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const generalFirst = Array.from({ length: 6_000 }, (_, n) => ({
    when: Array.from({ length: 20 }, () => (n < 3_000 ? (next() < 0.5 ? "-" : '"v"') : '"v"')),
    then: ['"x"'],
  }));
  const agreeing = Array.from({ length: 14_000 }, (_, n) => ({
    when: [n < 7_000 ? "-" : '"b"', '"a"'],
    then: ['"same"'],
  }));
  // UNIQUE (the columns read strings): rules no two of which match together, and rules of which each matches one
  // value together with the rule before it, compared pair by pair until the check's bound stops it, each overlap
  // named with an input the engine is asked about
  const disjoint = Array.from({ length: 20_000 }, (_, n) => ({ when: [`"s${n}"`, "-", "-"], then: ['"x"'] }));
  const neighbours = Array.from({ length: 20_000 }, (_, n) => ({
    when: ['"v"', `"a${n}","a${n + 1}"`, n % 3 === 0 ? "-" : `not("w${n % 7}")`],
    then: [n % 2 === 0 ? '"approve"' : '"reject"'],
  }));
  // the steps the overlap check is bounded by include what it asks the engine, and a pair one variable rules out
  // costs no engine call: a variable read in two columns (an age band from, to), a variable no two rules share a
  // value of after one they all share, a long list of allowed values, and every rule overlapping the first
  const age = { expression: "age", typeRef: "number" };
  const bands = Array.from({ length: 1_500 }, (_, n) => ({
    when: [`"s${n % 3}"`, `>= ${10 * n}`, `< ${10 * (n + 1)}`],
    then: [`"b${n}"`],
  }));
  const ruledOut = Array.from({ length: 1_500 }, (_, n) => ({ when: [`>= ${n}`, "< 5", "> 10"], then: ['"x"'] }));
  // the items extract splits a list of allowed values into
  const allowedValues = Array.from({ length: 5_000 }, (_, n) => `"v${n}"`);
  const listed = Array.from({ length: 1_000 }, (_, n) => ({ when: [`"v${n}","v${n + 1}"`], then: ['"x"'] }));
  const first = Array.from({ length: 20_000 }, (_, n) => ({ when: [n === 0 ? ">= 0" : `${n}`], then: ['"x"'] }));
  // a cell that lists many values is read in one pass: the list once took a pass per item (feelin parses one of
  // 10,000 values in about half a second, and one of 20,000 in seconds)
  const long = (from: number): string => Array.from({ length: 10_000 }, (_, n) => `"w${from + n}"`).join(",");
  const lists = [0, 10_000].map((from) => ({ when: [long(from)], then: ['"x"'] }));
  // a cell that excludes values stays an exclusion within allowed values: it once became the list of the rest
  const excluding = Array.from({ length: 20_000 }, (_, n) => ({ when: [`not("v${n}")`, `"t${n}"`], then: ['"x"'] }));
  // working out an example counts one step per range it looks at, so a range must cost about that whatever it holds:
  // one with no number between its ends (one ulp wide), or with decimals there but no whole number in an integer
  // column (two ulps wide), once took 16 rounds of digits before it gave up. These rules meet in 20 such ranges (and
  // differ in a number of their own), so each pair looks at all 20, up to the bound
  const ulp = (x: number): number => Number.EPSILON * 2 ** Math.floor(Math.log2(x));
  const tight = (width: (k: number) => number): { when: string[]; then: string[] }[] => {
    const ranges = Array.from({ length: 20 }, (_, k) => `(${k + 0.5}..${k + 0.5 + width(k) * ulp(k + 0.5)})`);
    return Array.from({ length: 1_200 }, (_, n) => ({
      when: [[`-${10 * (n + 1)}`, ...ranges].join(", ")],
      then: ['"x"'],
    }));
  };
  const oneUlp = tight(() => 1);
  const noWhole = tight((k) => 1 + (k % 2));
  // under ANY a pair's results are compared by every output of the table, so a pair costs a step per output: rules
  // without output entries (an entry-arity ERROR, still analysed) once cost one step a pair, however many outputs
  const unwritten = tableView(
    "ANY",
    1,
    Array.from({ length: 3_000 }, (_, n) => ({ when: [`"s${n}"`], then: [] })),
  );
  const outputs = Array.from({ length: 2_000 }, (_, n) => ({
    id: `Output_${n}`,
    name: `o${n}`,
    label: "",
    typeRef: "string",
    outputValues: [],
  }));
  const manyOutputs: DerivedDecision = { ...unwritten, decisions: [{ ...unwritten.decisions[0]!, outputs }] };
  // the shadow check compares an ANY table's rules by their results as well, by a key that follows what a rule writes:
  // one over every output of the table once made these tables (some 6 MB of XML each) take a minute or run out of heap
  const unwrittenOf = (when: (n: number) => string): DerivedDecision => {
    const view = tableView(
      "ANY",
      1,
      Array.from({ length: 60_000 }, (_, n) => ({ when: [when(n)], then: [] })),
    );
    const outputs = Array.from({ length: 20_000 }, (_, n) => ({
      id: `Output_${n}`,
      name: `o${n}`,
      label: "",
      typeRef: "string",
      outputValues: [],
    }));
    return { ...view, decisions: [{ ...view.decisions[0]!, outputs }] };
  };
  // the rounds of digits that make an example's decimal short run once the example is complete, not for each pair:
  // these rules meet in 100 ranges that hold no shorter decimal (16 rounds each) and share no whole number of the
  // integer column, so no example is complete, and once each pair worked out the 100 short decimals it threw away
  const shortless = [
    ...Array.from({ length: 100 }, (_, c) => ({ expression: `x${c}`, typeRef: "number" })),
    { expression: "y", typeRef: "integer" },
  ];
  const noExample = Array.from({ length: 950 }, (_, n) => ({
    when: [...Array.from({ length: 100 }, () => "(0.5..0.5000000000000004)"), `${10 * (n + 1)}, (0.5..0.6)`],
    then: ['"x"'],
  }));
  // under ANY the shadow check compares two rules' results at each node of a rule's path through the earlier rules'
  // entries, one node per input column: it once compared their keys, which hold the text a result computes (escaped
  // twice), in full at every node, so two such rules of 23,000 columns (about 8 MB of XML) took 15 seconds
  const quotes = `"" + "${'\\"'.repeat(990_000)}"`;
  const computing = Array.from({ length: 2 }, () => ({
    when: Array.from({ length: 23_000 }, () => "-"),
    then: [quotes],
  }));
  // under ANY a later rule's results are compared with those of the earlier rule that subsumes it, whose entries are
  // read once: each later rule once trimmed them again, so an entry of 4 MB of spaces before a text that computes
  // (a CDATA section keeps them) took a minute under the 29,800 rules after it (about 7.4 MB of XML)
  const padded = [
    { when: ["-"], then: [`${" ".repeat(3_990_000)}"" + "x"`] },
    ...Array.from({ length: 29_800 }, (_, n) => ({ when: [`"s${n}"`], then: ['"y"'] })),
  ];
  // a rule an earlier one subsumes is a duplicate where it is identical to it: each one once compared its entries with
  // the earlier rule's, trimmed again, so an entry of 4 MB of spaces around its test took a minute under the 29,800
  // rules of that test after it (about 7.4 MB of XML)
  const spaced = [
    { when: [`${" ".repeat(1_995_000)}"a"${" ".repeat(1_995_000)}`], then: ['"x"'] },
    ...Array.from({ length: 29_800 }, () => ({ when: ['"a"'], then: ['"x"'] })),
  ];
  // the overlap check asks the engine about the cells of two rules once their example is complete, and a cell of "-"
  // accepts the example without it: it once told so from the cell's text, trimmed again for each rule the earlier one
  // overlaps, so a "-" within 4 MB of spaces took 13 seconds over the 3,353 rules it overlapped up to the bound
  // (about 4.5 MB of XML)
  const spacedAny = [
    { when: [`${" ".repeat(1_995_000)}-${" ".repeat(1_995_000)}`, "> 0"], then: ['"x"'] },
    ...Array.from({ length: 3_400 }, (_, n) => ({ when: [`${n}`, "-"], then: ['"y"'] })),
  ];
  // the shadow check's search for a rule no earlier rule subsumes takes every node of the earlier rules' entries that
  // its own entries match from its stack: rules over every mix of "-" and "v" in 13 columns that close with "q", then
  // 4,300 of "v" throughout that close with a value of their own, each search taking some 16,000 nodes, once took 6
  // to 7 seconds (about 7.9 MB of XML) before the steps of the search were bounded
  const mixed = [
    ...Array.from({ length: 2 ** 13 }, (_, i) => ({
      when: [...Array.from({ length: 13 }, (_, k) => ((i >> k) & 1 ? '"v"' : "-")), '"q"'],
      then: ['"x"'],
    })),
    ...Array.from({ length: 4_300 }, (_, j) => ({
      when: [...Array.from({ length: 13 }, () => '"v"'), `"r${j}"`],
      then: ['"x"'],
    })),
  ];
  // the shadow check's search goes one level down per input column: it once did so by recursion, and a table of
  // some 8,000 input columns overflowed the stack (a RangeError out of the analysis and the gate)
  const deep = (policy: HitPolicy): DerivedDecision =>
    tableView(policy, 20_000, [
      { when: Array.from({ length: 20_000 }, () => "-"), then: ['"a"'] },
      { when: Array.from({ length: 20_000 }, (_, n) => (n === 19_999 ? '"v"' : "-")), then: ['"b"'] },
    ]);
  // the overlap check's steps are the file's, not each table's, as the analysis checks every table of a file: 60
  // small tables that each reach the bound alone (each rule after the first overlaps it, which asks the engine about
  // the first rule's list of 1,000 numbers with a value of its own; about 7 MB of XML) took 12 seconds while each
  // table had a bound of its own
  const manyText = manyTablesRaw();
  const manyBytes = Buffer.byteLength(manyText, "utf8");
  assert.ok(manyBytes > 6_500_000 && manyBytes < KIT_MAX_DOC_BYTES, `the file of many tables: ${manyBytes} bytes`);
  const many = deriveDecision(extractModelGraph("dmn", manyText)!);
  assert.equal(many.decisions.length, 60);
  assert.ok(
    analyzeDecision({ ...many, decisions: [many.decisions[0]!] }).findings.some(
      (f) => f.code === "rules-overlap-unchecked",
    ),
    "a table of the file alone reaches the overlap check's bound",
  );
  // the overlap check reads a column's allowed values where an example needs them, within its steps: it once read
  // those of every column of every UNIQUE and ANY table first, each list whole with the engine's parser, which takes
  // a time that grows with the square of the list's values (a column of 40,000 ran out of heap). 800 tables of a pair
  // that overlaps in 1,000 allowed values (about 6.2 MB of XML) took 6 seconds, one rule over 6,000 columns of 80
  // allowed ranges each (about 5 MB) seconds without a pair to compare, one column of 20,000 allowed ranges (0.3 MB)
  // 14 seconds and a pair that overlaps in 200 columns of 4,000 allowed values (about 6.3 MB) 16 seconds
  const allowedOf = (n: number, item: (i: number) => string): string[] => Array.from({ length: n }, (_, i) => item(i));
  const pairIn = (columns: number): { when: string[]; then: string[] }[] => [
    { when: Array.from({ length: columns }, () => '"v0","v1"'), then: ['"a"'] },
    { when: Array.from({ length: columns }, () => '"v1","v2"'), then: ['"b"'] },
  ];
  const listed1k = allowedOf(1_000, (i) => `"v${i}"`);
  const allowedTable = tableView("UNIQUE", [{ expression: "x", typeRef: "string", inputValues: listed1k }], pairIn(1));
  const allowedTables: DerivedDecision = {
    ...allowedTable,
    decisions: Array.from({ length: 800 }, (_, k) => ({
      ...allowedTable.decisions[0]!,
      id: `t${k}`,
      variable: `t${k}`,
    })),
    stats: { decisions: 800, inputData: 0, rules: 1_600 },
  };
  const ranges80 = allowedOf(80, (i) => `[${i}..${i + 1}]`);
  const oneRuleWide = tableView(
    "UNIQUE",
    Array.from({ length: 6_000 }, (_, c) => ({ expression: `x${c}`, typeRef: "number", inputValues: ranges80 })),
    [{ when: Array.from({ length: 6_000 }, () => "[0..1]"), then: ['"a"'] }],
  );
  const longRanges = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "number", inputValues: allowedOf(20_000, (i) => `[${i}..${i + 1}]`) }],
    [
      { when: ["[0..2]"], then: ['"a"'] },
      { when: ["[1..3]"], then: ['"b"'] },
    ],
  );
  const listed4k = allowedOf(4_000, (i) => `"v${i}"`);
  const wideListed = tableView(
    "UNIQUE",
    Array.from({ length: 200 }, (_, c) => ({ expression: `x${c}`, typeRef: "string", inputValues: listed4k })),
    pairIn(200),
  );
  // allowed values of a shape the overlap check does not read never reach the engine's parser, which takes a time
  // that grows faster than its text for many tokens without a comma: a single item of 20,000 words "x" (about 40 KB)
  // took 5 seconds, one of 25,000 items "1." (about 76 KB) ran out of heap and ended the process
  const words = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "string", inputValues: [Array.from({ length: 20_000 }, () => "x").join(" ")] }],
    pairIn(1),
  );
  const dotted = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "number", inputValues: [Array.from({ length: 25_000 }, () => "1.").join(" ")] }],
    [
      { when: ["[0..2]"], then: ['"a"'] },
      { when: ["[1..3]"], then: ['"b"'] },
    ],
  );
  // nor does a text with a run of space longer than the check reads: the engine's parser takes a time that grows with
  // the square of a run of some of its space, though such a text was charged as a short one. 79,000 U+1680 in a range
  // (about 238 KB) took 34 seconds, 60,000 U+2028 after not (about 180 KB) 40, and 4 tables of 19,000 16
  const spacedAllowed = (text: string): DerivedDecision =>
    tableView(
      "UNIQUE",
      [{ expression: "x", typeRef: "number", inputValues: [text] }],
      [
        { when: ["[0..2]"], then: ['"a"'] },
        { when: ["[1..3]"], then: ['"b"'] },
      ],
    );
  const oghamRange = spacedAllowed(`[1${"\u1680".repeat(79_000)}..2]`);
  const lineSeparatedNot = spacedAllowed(`not${"\u2028".repeat(60_000)}(1)`);
  const lineSeparatedTable = spacedAllowed(`not${"\u2028".repeat(19_000)}(1)`);
  const lineSeparatedTables: DerivedDecision = {
    ...lineSeparatedTable,
    decisions: Array.from({ length: 4 }, (_, k) => ({
      ...lineSeparatedTable.decisions[0]!,
      id: `t${k}`,
      variable: `t${k}`,
    })),
    stats: { decisions: 4, inputData: 0, rules: 8 },
  };
  // a text with runs no longer than that reaches the parser and takes what it is charged: 600 ranges with a run of
  // 100 U+1680 each (about 64 KB) and 1,300 ranges with one U+1680 the parser takes for a name (about 10 KB), the
  // most of either within the bound, took 0.3 and 0.6 seconds
  const oghamRuns = spacedAllowed(Array.from({ length: 600 }, () => `[1${"\u1680".repeat(100)}..2]`).join(","));
  const oghamNames = spacedAllowed(Array.from({ length: 1_300 }, () => "[1\u1680..2]").join(","));
  // nor does a rule cell with such a run: the check asks the engine about a cell once per value it tries, and the
  // engine parses the cell each time (not, 10,000 U+2028 and (0), overlapped by 30 later rules, about 30 KB, took 8.8
  // seconds, and not(0 with 8,000 U+1680 and ) 7.3)
  const spacedRule = (cell: string): DerivedDecision =>
    tableView(
      "UNIQUE",
      [{ expression: "x", typeRef: "number" }],
      [
        { when: [cell], then: ['"a"'] },
        ...Array.from({ length: 30 }, (_, k) => ({ when: [`${k}`], then: [`"r${k}"`] })),
      ],
    );
  const lineSeparatedRule = spacedRule(`not${"\u2028".repeat(10_000)}(0)`);
  const oghamRule = spacedRule(`not(0${"\u1680".repeat(8_000)})`);
  // what a finding holds counts against the bound, a step per character of it: 6 names of 100,000 letters that
  // 10,000 rules overlap with ran out of heap, and a listed value of 1,000,000 letters that 4,000 rules overlap with
  // took 24 seconds, and the engine's words for those findings as long again
  const longNames = Array.from({ length: 6 }, (_, k) => `${"n".repeat(100_000)}${k}`);
  // (each later rule tells itself apart by 4 digits, so the engine is asked about each of their cells once)
  const digits = (k: number): string[] => Array.from({ length: 4 }, (_, i) => `"${Math.floor(k / 10 ** i) % 10}"`);
  const longNamed = tableView(
    "UNIQUE",
    [
      ...longNames.map((expression) => ({ expression, typeRef: "string" })),
      ...Array.from({ length: 4 }, (_, i) => ({ expression: `y${i}`, typeRef: "string" })),
    ],
    [
      { when: [...longNames.map(() => '"v"'), "-", "-", "-", "-"], then: ['"a"'] },
      ...Array.from({ length: 10_000 }, (_, k) => ({
        when: [...longNames.map(() => "-"), ...digits(k)],
        then: ['"b"'],
      })),
    ],
  );
  const longValued = tableView(
    "UNIQUE",
    [
      { expression: "x", typeRef: "string", inputValues: [`"${"v".repeat(1_000_000)}"`] },
      { expression: "y", typeRef: "string" },
    ],
    [
      { when: ['!= "a"', "-"], then: ['"a"'] },
      ...Array.from({ length: 4_000 }, (_, k) => ({ when: ['!= "b"', `"k${k}"`], then: ['"b"'] })),
    ],
  );
  // the engine's words name an input column by its id, which no step counts: 3,000 findings that each cut 7 ids of
  // 200,000 letters again would take minutes, so each id is cut once per decision
  const shortNamed = tableView(
    "UNIQUE",
    [
      ...Array.from({ length: 6 }, (_, k) => ({ expression: `v${k}`, typeRef: "string" })),
      { expression: "y", typeRef: "string" },
    ],
    [
      { when: [...Array.from({ length: 6 }, () => '"v"'), "-"], then: ['"a"'] },
      ...Array.from({ length: 3_000 }, (_, k) => ({
        when: [...Array.from({ length: 6 }, () => "-"), `"k${k}"`],
        then: ['"b"'],
      })),
    ],
  );
  const longIds: DerivedDecision = {
    ...shortNamed,
    decisions: [
      {
        ...shortNamed.decisions[0]!,
        inputs: shortNamed.decisions[0]!.inputs.map((input, n) => ({ ...input, id: `${"i".repeat(200_000)}${n}` })),
      },
    ],
  };
  // a list the engine is asked about costs what its parser takes, the square of its commas too: 4,400 numbers each
  // followed by U+1680, asked about by 6 later rules (about 24 KB), took 5.6 seconds
  const oghamList = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "number" }],
    [
      { when: [Array.from({ length: 4_400 }, (_, i) => `${(i % 9) + 1}\u1680`).join(",")], then: ['"a"'] },
      ...Array.from({ length: 6 }, (_, k) => ({ when: [`${k + 1}`], then: [`"r${k}"`] })),
    ],
  );
  // a string with an escape costs the steps of asking the engine, which says its value: 3,000 rules of 100 strings
  // "\n" each took 5 seconds (main, which parses each cell twice and reads none of them, 3.5)
  const escaped = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "string" }],
    Array.from({ length: 3_000 }, (_, k) => ({
      when: [Array.from({ length: 100 }, () => '"\\n"').join(",")],
      then: [`"r${k}"`],
    })),
  );
  // a table's columns meet the file's variables, and a variable's type is read, once per file, not once per table:
  // 10,000 tables that each read a variable of their own took 12 seconds (main 0.7), and 1,000 tables that read one
  // variable whose type is 4,000,000 characters long 14 (main 0.2)
  const lean = (k: number, expression: string, when: string[]): DecisionView => ({
    ...tableView(
      "UNIQUE",
      [{ expression, typeRef: "string" }],
      when.map((w) => ({ when: [w], then: ['"x"'] })),
    ).decisions[0]!,
    id: `t${k}`,
    variable: `t${k}`,
  });
  const fileOf = (decisions: DecisionView[], inputData: DerivedDecision["inputData"] = []): DerivedDecision => ({
    name: null,
    decisions,
    inputData,
    stats: {
      decisions: decisions.length,
      inputData: inputData.length,
      rules: decisions.reduce((n, d) => n + d.rules.length, 0),
    },
  });
  const ownVariables = fileOf(Array.from({ length: 10_000 }, (_, k) => lean(k, `x${k}`, ['"a0"'])));
  const longType = fileOf(
    Array.from({ length: 1_000 }, (_, k) => lean(k, "x", ['"a"', '"b"'])),
    [{ id: "ix", name: "x", variable: "x", typeRef: "N".repeat(4_000_000) }],
  );
  // the engine's words read each column's expression once per decision too: one that ends in 6,000,000 spaces, which
  // a CDATA section keeps, trimmed again for each of 2,949 findings took 8 seconds
  const spacedExpression = tableView(
    "UNIQUE",
    [
      { expression: `x${" ".repeat(6_000_000)}`, typeRef: "string" },
      { expression: "y", typeRef: "string" },
    ],
    [
      { when: ['"a","b"', "-"], then: ['"a"'] },
      ...Array.from({ length: 3_000 }, (_, k) => ({ when: ['"a"', `"k${k}"`], then: ['"b"'] })),
    ],
  );
  // under ANY each result is compared by a number the table gives it, never by its text: keys of 16,400 two-byte code
  // units that differ at their end were one hash chain (V8 hashes a longer string by its length alone), 1,430 rules
  // took 11 seconds (main 0.48), and 2,000 rules of one result of 3,885 tabs compared it for every pair, 3.5 (main 0.5)
  const tabbed = (tabs: number, tail: string): string => `"\u3042${"\t".repeat(tabs)}${tail}"`;
  const longResults = tableView(
    "ANY",
    [{ expression: "x", typeRef: "string" }],
    Array.from({ length: 1_430 }, (_, k) => ({ when: [`"${k}"`], then: [tabbed(5_460, String(k).padStart(4, "0"))] })),
  );
  const sameLongResults = tableView(
    "ANY",
    [{ expression: "x", typeRef: "string" }],
    Array.from({ length: 2_000 }, (_, k) => ({ when: [`"${k}"`], then: [tabbed(3_885, "")] })),
  );
  // a string the check reads is held once per analysis, so two cells or lists that hold it compare it as one: 240
  // blank allowed values of 16,383 two-byte code units, which a rule lists too, were compared whole with the rule's
  // for each pair of 400 rules that exclude a value, 9 to 14 seconds (main 0.22)
  const blankAllowed = Array.from({ length: 240 }, (_, i) => `"${" ".repeat(i)}\u3000${" ".repeat(16_382 - i)}"`);
  const blankLists = tableView(
    "UNIQUE",
    [{ expression: "x", typeRef: "string", inputValues: blankAllowed }],
    [
      { when: [blankAllowed.join(",")], then: ['"a"'] },
      ...Array.from({ length: 400 }, (_, k) => ({ when: [`not("z${k}")`], then: [`"${k}"`] })),
    ],
  );
  // each meet of a variable's columns costs what its own two cells hold: the second was counted by the two rules'
  // cells, not by the value the earlier columns carried, so 50 columns of one variable that carried an exclusion of
  // 10,000 strings past an open cell took 5.7 seconds for 150 rules at 45,770 steps (main 1.5)
  const carried = tableView(
    "UNIQUE",
    [
      { expression: "y1", typeRef: "number" },
      { expression: "x", typeRef: "string", inputValues: ['"y"'] },
      ...Array.from({ length: 49 }, () => ({ expression: "x", typeRef: "string" })),
    ],
    [
      {
        when: [
          "-",
          `not("y",${Array.from({ length: 10_000 }, (_, i) => `"a${i}"`).join(",")})`,
          ...Array(49).fill("-"),
        ],
        then: ['"a"'],
      },
      ...Array.from({ length: 150 }, (_, i) => ({
        when: [`= ${i + 1}`, "-", ...Array(49).fill('not("z")')],
        then: [`"${i}"`],
      })),
    ],
  );
  for (const [what, view, boundMs] of [
    ["FIRST, 20 inputs, 6,000 rules, the first half general", tableView("FIRST", 20, generalFirst), 4_000],
    ["ANY, 2 inputs, 14,000 rules, every overlap agreeing", tableView("ANY", 2, agreeing), 2_500],
    ["UNIQUE, 3 inputs, 20,000 rules, none overlapping", tableView("UNIQUE", 3, disjoint), 4_000],
    ["UNIQUE, 3 inputs, 20,000 rules, each overlapping the one before", tableView("UNIQUE", 3, neighbours), 4_000],
    [
      "UNIQUE, 3 inputs, 1,500 rules in age bands, the age read in two columns",
      tableView("UNIQUE", [{ expression: "segment", typeRef: "string" }, age, age], bands),
      4_000,
    ],
    [
      "UNIQUE, 3 inputs, 1,500 rules no two of which share a value of the variable read in two columns",
      tableView("UNIQUE", [{ expression: "x", typeRef: "number" }, age, age], ruledOut),
      4_000,
    ],
    [
      "UNIQUE, 1 input with 5,000 allowed values, 1,000 rules each overlapping the one before",
      tableView("UNIQUE", [{ expression: "code", typeRef: "string", inputValues: allowedValues }], listed),
      4_000,
    ],
    [
      "UNIQUE, 2 inputs, one with 5,000 allowed values, 20,000 rules that each exclude one of them",
      tableView(
        "UNIQUE",
        [
          { expression: "code", typeRef: "string", inputValues: allowedValues },
          { expression: "tag", typeRef: "string" },
        ],
        excluding,
      ),
      4_000,
    ],
    [
      "UNIQUE, 1 input, 2 rules each listing 10,000 values",
      tableView("UNIQUE", [{ expression: "code", typeRef: "string" }], lists),
      4_000,
    ],
    [
      "UNIQUE, 1 input, 20,000 rules each overlapping the first",
      tableView("UNIQUE", [{ expression: "x", typeRef: "number" }], first),
      4_000,
    ],
    [
      "UNIQUE, 1 input, 1,200 rules that meet in 20 ranges one ulp wide",
      tableView("UNIQUE", [{ expression: "x", typeRef: "number" }], oneUlp),
      4_000,
    ],
    [
      "UNIQUE, 1 integer input, 1,200 rules that meet in 20 ranges one or two ulps wide",
      tableView("UNIQUE", [{ expression: "x", typeRef: "integer" }], noWhole),
      4_000,
    ],
    ["ANY, 1 input, 2,000 outputs, 3,000 rules without output entries", manyOutputs, 4_000],
    ["ANY, 1 input, 20,000 outputs, 60,000 rules without output entries", unwrittenOf((n) => `"s${n}"`), 4_000],
    [
      "ANY, 1 input, 20,000 outputs, 60,000 rules without output entries, all with one input entry",
      unwrittenOf(() => '"s"'),
      4_000,
    ],
    [
      "UNIQUE, 101 inputs, 950 rules that meet in 100 ranges without a short decimal but share no whole number",
      tableView("UNIQUE", shortless, noExample),
      4_000,
    ],
    [
      "ANY, 23,000 inputs, 2 rules whose one output computes a text of 2 MB of escaped quotes",
      tableView("ANY", 23_000, computing),
      4_000,
    ],
    [
      "ANY, 1 input, a first rule whose output computes after 4 MB of spaces, then 29,800 rules",
      tableView("ANY", 1, padded),
      4_000,
    ],
    [
      "FIRST, 1 input, a first rule whose input entry tests within 4 MB of spaces, then 29,800 rules of that test",
      tableView("FIRST", 1, spaced),
      4_000,
    ],
    [
      'UNIQUE, 2 inputs, a first rule with a "-" within 4 MB of spaces, then 3,400 rules that overlap it',
      tableView(
        "UNIQUE",
        [
          { expression: "x", typeRef: "number" },
          { expression: "y", typeRef: "number" },
        ],
        spacedAny,
      ),
      4_000,
    ],
    [
      'FIRST, 14 inputs, 8,192 rules over every mix of "-" and a test, then 4,300 that none of them subsumes',
      tableView("FIRST", 14, mixed),
      4_000,
    ],
    [
      'UNIQUE, 14 inputs, 8,192 rules over every mix of "-" and a test, then 4,300 that none of them subsumes',
      tableView("UNIQUE", 14, mixed),
      4_000,
    ],
    ["UNIQUE, 20,000 inputs, 2 rules, the first one more general", deep("UNIQUE"), 4_000],
    ["FIRST, 20,000 inputs, 2 rules, the first one more general", deep("FIRST"), 4_000],
    ["ANY, 20,000 inputs, 2 rules, the first one more general", deep("ANY"), 4_000],
    ["UNIQUE, 60 tables of 1 input, each a rule listing 1,000 numbers and 650 rules that overlap it", many, 4_000],
    ["UNIQUE, 800 tables of 1 input with 1,000 allowed values, each 2 rules that overlap", allowedTables, 4_000],
    ["UNIQUE, 6,000 inputs with 80 allowed ranges each, 1 rule", oneRuleWide, 4_000],
    ["UNIQUE, 1 input with 20,000 allowed ranges, 2 rules that overlap", longRanges, 4_000],
    ["UNIQUE, 200 inputs with 4,000 allowed values each, 2 rules that overlap", wideListed, 4_000],
    ["UNIQUE, 1 input whose allowed values are 20,000 words, 2 rules that overlap", words, 4_000],
    ['UNIQUE, 1 input whose allowed values are 25,000 items "1.", 2 rules that overlap', dotted, 4_000],
    ["UNIQUE, 1 input whose allowed values are a range with 79,000 U+1680, 2 rules that overlap", oghamRange, 4_000],
    ["UNIQUE, 1 input whose allowed values are not with 60,000 U+2028, 2 rules that overlap", lineSeparatedNot, 4_000],
    [
      "UNIQUE, 4 tables of 1 input whose allowed values are not with 19,000 U+2028, each 2 rules that overlap",
      lineSeparatedTables,
      4_000,
    ],
    [
      "UNIQUE, 1 input whose allowed values are 600 ranges with 100 U+1680 each, 2 rules that overlap",
      oghamRuns,
      4_000,
    ],
    [
      "UNIQUE, 1 input whose allowed values are 1,300 ranges with one U+1680 each, 2 rules that overlap",
      oghamNames,
      4_000,
    ],
    ["UNIQUE, 1 input, a rule cell not with 10,000 U+2028, 30 later rules that overlap it", lineSeparatedRule, 4_000],
    ["UNIQUE, 1 input, a rule cell not(0 with 8,000 U+1680, 30 later rules that overlap it", oghamRule, 4_000],
    ["UNIQUE, 6 inputs with names of 100,000 letters, 10,000 rules that overlap the first", longNamed, 4_000],
    ["UNIQUE, 1 input whose allowed value is 1,000,000 letters, 4,000 rules that overlap the first", longValued, 4_000],
    ["UNIQUE, 7 inputs with ids of 200,000 letters, 3,000 rules that overlap the first", longIds, 4_000],
    [
      "UNIQUE, 1 input, a rule listing 4,400 numbers each followed by U+1680, 6 later rules that overlap it",
      oghamList,
      4_000,
    ],
    ['UNIQUE, 1 input, 3,000 rules of 100 strings "\\n" each', escaped, 4_000],
    ["UNIQUE, 10,000 tables of 1 input, each reading a variable of its own", ownVariables, 4_000],
    ["UNIQUE, 1,000 tables of 1 input, each reading a variable whose type is 4,000,000 characters", longType, 4_000],
    [
      "UNIQUE, an input whose expression ends in 6,000,000 spaces, 3,000 rules that overlap the first",
      spacedExpression,
      4_000,
    ],
    ["ANY, 1,430 rules whose results of 5,460 tabs differ at their end", longResults, 4_000],
    ["ANY, 2,000 rules of one result of 3,885 tabs", sameLongResults, 4_000],
    [
      "UNIQUE, 240 blank allowed values of 16,383 code units a rule lists too, 400 rules that exclude one",
      blankLists,
      4_000,
    ],
    ["UNIQUE, 50 columns of one variable that carry an exclusion of 10,000 strings, 150 rules", carried, 4_000],
  ] as const) {
    const bound = kitBoundOn(boundMs);
    const { ms, wall, runs, findings } = analysisTime(view, bound);
    const of = runs > 1 ? `, the fastest of ${runs} runs` : "";
    t.diagnostic(
      `K13 ${process.platform}: the analysis of ${what}: ${ms} ms (${wall} ms on the clock${of}), ${findings} findings`,
    );
    assert.ok(ms < bound, `${what}: ${ms} ms, the bound is ${bound} ms`);
  }
});

/** the time the calling thread ran, in ms, which what other processes on the runner take does not count; none where
 *  the Node (threadCpuUsage came with 22.19) or the system cannot say */
const threadMs = ((): (() => number) | undefined => {
  if (typeof process.threadCpuUsage !== "function") return undefined;
  const read = (): number => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  try {
    read();
    return read;
  } catch {
    return undefined;
  }
})();

/** a timer of the time the calling thread ran, of the clock where there is none */
function startTimer(): () => number {
  const read = threadMs ?? ((): number => performance.now());
  const started = read();
  return () => read() - started;
}

/**
 * K13's time of one analysis with the engine's words for each finding, as the engine works them out before an edit
 * and after it. A CI runner shares its cores with the other test files, which once doubled this file's times on the
 * clock (2,019 ms, then 4,667, of one table at one commit), so the bound holds the time the analysis's thread ran.
 * A run over it is timed again, up to three runs, each but the first on a copy of the view (no index or words
 * worked out before), and the fastest counts: a busy runner slows one run, a slow analysis every run.
 */
function analysisTime(
  view: DerivedDecision,
  bound: number,
): { ms: number; wall: number; runs: number; findings: number } {
  let ms = Infinity;
  let wall = Infinity;
  let runs = 0;
  let findings = 0;
  while (runs < 3 && ms >= bound) {
    const fresh = runs === 0 ? view : structuredClone(view);
    runs++;
    const clock = performance.now();
    const ran = startTimer();
    const result = analyzeDecision(fresh);
    for (const f of result.findings) findingWords(f, fresh);
    ms = Math.min(ms, Math.round(ran()));
    wall = Math.min(wall, Math.round(performance.now() - clock));
    findings = result.findings.length;
  }
  return { ms, wall, runs, findings };
}

test("K13 timings: one gated attempt on a table near the cap, by step", async (t) => {
  const bytes = Buffer.byteLength(LARGE, "utf8");
  const timings = new Map<string, number>();
  let started = performance.now();
  const out = await runBatch(LARGE.replaceAll("\r\n", "\n"), LARGE_OPS, { path: PATH, words: KIT_WORDS }, timings);
  const engine = Math.round(performance.now() - started);
  assert.equal(out.unchanged, false);
  const steps = [...timings].map(([step, ms]) => `${step} ${Math.round(ms)} ms`).join(", ");
  t.diagnostic(`K13 ${process.platform}: ${bytes} bytes; the engine: ${engine} ms (${steps})`);

  started = performance.now();
  checkModel(LARGE, { path: PATH, notation: "dmn" });
  t.diagnostic(`K13 ${process.platform}: the validator on one text: ${Math.round(performance.now() - started)} ms`);
  started = performance.now();
  extractModelGraph("dmn", LARGE);
  t.diagnostic(`K13 ${process.platform}: the model graph of one text: ${Math.round(performance.now() - started)} ms`);
  started = performance.now();
  analysisOf(LARGE);
  t.diagnostic(`K13 ${process.platform}: the analysis of one text: ${Math.round(performance.now() - started)} ms`);

  const tasks: [string, GateTask][] = [
    ["a title (no table touched)", { kind: "apply", ops: [{ op: "title", name: "Large table" }] }],
    ["a rule added and a cell set", { kind: "apply", ops: LARGE_OPS }],
    [
      "an input column added (a cell in every rule)",
      { kind: "apply", ops: [{ op: "add", kind: "input", decision: "large", label: "Extra", expression: "extra" }] },
    ],
    [
      "a cell refused (nothing written)",
      { kind: "apply", ops: [{ op: "set", id: "Rule_00000001", set: { when: { Input_amount: "<= ((" } } }] },
    ],
  ];
  for (const [what, task] of tasks) {
    started = performance.now();
    try {
      await gate(SUBJECT, LARGE, task, "warn");
    } catch (e) {
      assert.ok(e instanceof AppError && e.status < 500, `${what}: answered or refused, never an engine bug`);
    }
    const ms = Math.round(performance.now() - started);
    t.diagnostic(`K13 ${process.platform}: ${what}: ${ms} ms`);
    const bound = kitBoundOn(SUBJECT.large.boundMs!);
    assert.ok(ms < bound, `${what}: ${ms} ms, the bound is ${bound} ms`);
  }
});

// ── the behaviour step and accept (PR 10) ───────────────────────────────────

/** an edit through the whole loop on an in-memory document, with the host's behaviour diff when given */
function loop(
  text: string,
  ops: Ops,
  behaviour?: KitBehaviour,
  options: { dryRun?: boolean; conflicts?: number; coEdit?: (t: string) => string } = {},
) {
  const io = memoryIo(text, {
    ...(options.conflicts !== undefined ? { conflicts: options.conflicts } : {}),
    ...(options.coEdit ? { coEdit: options.coEdit } : {}),
  });
  const run = editModel({ ...io, ...(behaviour ? { behaviour } : {}) }, PATH, ops, {
    ...(options.dryRun ? { dryRun: true } : {}),
    registry: { dmn: dmnEngine },
    words: KIT_WORDS,
  });
  return { io, run };
}

/** the AppError a call throws */
async function refusedWith(run: Promise<unknown>): Promise<AppError> {
  try {
    await run;
  } catch (e) {
    assert.ok(e instanceof AppError, "a refusal is the house AppError");
    return e;
  }
  assert.fail("the call is refused");
}

/** the refusal an engine call throws */
async function engineRefusal(text: string, ops: Ops): Promise<EngineRefusal> {
  try {
    await dmnEngine.apply(text, ops, { path: PATH, words: KIT_WORDS });
  } catch (e) {
    assert.ok(e instanceof EngineRefusal, "an engine refusal");
    return e;
  }
  assert.fail("the batch is refused");
}

test("accept: the op takes case names and numbers, checked before the text is read; it declares cases and changes nothing", async () => {
  const alone = await dmnEngine.apply(CREDIT_CANON, [{ op: "accept", failing: [` ${RAISED} `, 5] }], {
    path: PATH,
    words: KIT_WORDS,
  });
  assert.equal(alone.unchanged, true, "accept alone changes nothing");
  assert.deepEqual(alone.report.changed, [], "and reports no change");
  assert.deepEqual(alone.accepted, [
    { op: 0, case: RAISED },
    { op: 0, case: 5 },
  ]);
  const withChange = await dmnEngine.apply(CREDIT_CANON, [...RAISE, { op: "accept", failing: [RAISED] }], {
    path: PATH,
    words: KIT_WORDS,
  });
  assert.deepEqual(withChange.accepted, [{ op: 1, case: RAISED }], "by the accept op's index");
  const plain = await dmnEngine.apply(CREDIT_CANON, RAISE, { path: PATH, words: KIT_WORDS });
  assert.equal(plain.accepted, undefined, "a batch without accept declares none");

  for (const [failing, words] of [
    [undefined, /^op 0 \(accept\): failing is required$/],
    [[], /^op 0 \(accept\): failing names at least 1$/],
    ["Key account", /^op 0 \(accept\): failing is a list$/],
    [[0], /^op 0 \(accept\): failing\[0\] is too small$/],
    [[1.5], /^op 0 \(accept\): failing\[0\] is not valid here$/],
    [[""], /^op 0 \(accept\): failing\[0\] is not empty$/],
  ] as const) {
    const op = failing === undefined ? { op: "accept" } : { op: "accept", failing };
    const e = await engineRefusal(NOT_XML, [op]);
    assert.equal(e.code, "usage", `${JSON.stringify(failing)}: usage, before the text is read`);
    assert.match(e.message, words, `${JSON.stringify(failing)}: in words`);
  }
});

test("the example of 4.5 through the loop: a case it turns red refuses the edit and its dry run alike, naming the case and the accept to send", async () => {
  const behaviour = behaviourOf();
  const edit = loop(CREDIT, RAISE, behaviour);
  const e = await refusedWith(edit.run);
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.equal(e.status, 422);
  assert.equal(e.expose, true);
  assert.equal(
    e.message,
    [
      `the change would turn 1 stored test case red that the batch does not accept: case 5 "${RAISED}"; nothing ` +
        "was written. The decision's tests:",
      "- 7 stored test cases, run on the decision before and after the change: 1 turns red",
      `- case 5 "${RAISED}": passes before the change, fails after it`,
      "Show the user these lines. Only if they say yes, send the same operations again with " +
        `{"op":"accept","failing":["${RAISED}"]}: the case stays red until a person updates it in the decision ` +
        "modeler. Never change a case's expected value yourself.",
    ].join("\n"),
  );
  assert.deepEqual(e.details, { send: { op: "accept", failing: [RAISED] } });
  assert.equal(edit.io.writes, 0, "nothing written");
  assert.equal(edit.io.doc(), CREDIT, "the file as it was");
  // the host is asked about the text as read (LF) and the engine's output
  const [path, before, after] = behaviour.calls[0]!;
  assert.equal(path, PATH);
  assert.equal(before, CREDIT);
  assert.match(after, /&lt;= 60000/);

  const dry = loop(CREDIT, RAISE, behaviourOf(), { dryRun: true });
  const dried = await refusedWith(dry.run);
  assert.equal(dried.code, e.code, "the dry run is refused the same way");
  assert.equal(dried.message, e.message, "in the same words");
  assert.equal(dry.io.checks, 0, "before the save gate is asked");
  assert.equal(dry.io.writes, 0);

  // a CRLF file: the host still gets the text with LF line endings
  const crlf = behaviourOf();
  await refusedWith(loop(CREDIT.replaceAll("\n", "\r\n"), RAISE, crlf).run);
  assert.equal(crlf.calls[0]![1], CREDIT, "the text before, LF");
});

test("accept by name saves the change: the tests lines carry the host's lines and say the accepted case stays red", async () => {
  const ops: Ops = [...RAISE, { op: "accept", failing: [RAISED] }];
  const edit = loop(CREDIT, ops, behaviourOf());
  const out = await edit.run;
  assert.ok(out.ok && out.written, "saved");
  assert.deepEqual(out.change.changed, ["rule Rule_key_account: Input_order_value <= 60000"]);
  assert.deepEqual(out.change.tests, [
    "7 stored test cases, run on the decision before and after the change: 1 turns red",
    `case 5 "${RAISED}": passes before the change, fails after it`,
    `case 5 "${RAISED}" stays red, as accepted: the decision gate reports it as decision/test-failed until a ` +
      "person updates the case in the decision modeler",
  ]);
  assert.match(edit.io.doc(), /&lt;= 60000/, "on disk");

  const dry = loop(CREDIT, ops, behaviourOf(), { dryRun: true });
  const dried = await dry.run;
  assert.ok(dried.ok && dried.dryRun && dried.wouldSave, "the dry run would save it");
  assert.deepEqual(dried.change, out.change, "and reports what the edit does");
  assert.equal(dry.io.writes, 0);

  // the same case named twice, by name and by number: one case accepted
  const twice = await loop(CREDIT, [...RAISE, { op: "accept", failing: [RAISED, 5] }], behaviourOf()).run;
  assert.ok(twice.ok && twice.written);
  assert.equal(twice.change.tests?.filter((l) => l.includes("stays red")).length, 1);
});

test("accept by number: the index form names a case whose name another case shares", async () => {
  // case 7 is called like case 5: a name two cases share is ambiguous, a number never
  const shared = [...CREDIT_CASES.slice(0, 6), RAISED];
  const byName = await refusedWith(
    loop(CREDIT, [...RAISE, { op: "accept", failing: [RAISED] }], behaviourOf(shared)).run,
  );
  assert.equal(byName.code, "dmn-edit/ambiguous");
  assert.equal(byName.status, 400);
  assert.equal(
    byName.message,
    `op 1 (accept): 2 stored test cases are named "${RAISED}" (case 5 and 7); name each by its number (1 is the ` +
      "test file's first case)",
  );
  assert.deepEqual(byName.details, { op: 1 });

  const byNumber = await loop(CREDIT, [...RAISE, { op: "accept", failing: [5] }], behaviourOf(shared)).run;
  assert.ok(byNumber.ok && byNumber.written, "accepted by its number");
  assert.match(
    byNumber.change.tests?.at(-1) ?? "",
    /^case 5 "Key account above the ceiling goes to a human" stays red/,
  );

  // without accept, the op to send names a shared name's case by its number, and so a name the line cuts
  const refused = await refusedWith(loop(CREDIT, RAISE, behaviourOf(shared)).run);
  assert.deepEqual(refused.details, { send: { op: "accept", failing: [5] } });
  assert.match(refused.message, /send the same operations again with \{"op":"accept","failing":\[5\]\}/);
  const long = [...CREDIT_CASES.slice(0, 4), `${"A case named at length ".repeat(8)}Q`, ...CREDIT_CASES.slice(5)];
  const cut = await refusedWith(loop(CREDIT, RAISE, behaviourOf(long)).run);
  assert.deepEqual(cut.details, { send: { op: "accept", failing: [5] } });
  assert.ok(!cut.message.includes(long[4]!), "a long name is cut");
  assert.ok(cut.message.includes("…"), "where the line cuts it");
});

test("accept names exactly the cases the change turns red: another case is not-failing, a name or number no case has is not-found", async () => {
  const extra = await refusedWith(
    loop(CREDIT, [...RAISE, { op: "accept", failing: [RAISED, CREDIT_CASES[2]!] }], behaviourOf()).run,
  );
  assert.equal(extra.code, "dmn-edit/not-failing");
  assert.equal(extra.status, 400);
  assert.equal(
    extra.message,
    `op 1 (accept): case 3 "${CREDIT_CASES[2]}" does not turn red with this change; accept names exactly the ` +
      "cases the change turns red (case 5)",
  );
  const none = await refusedWith(
    loop(
      CREDIT,
      [
        { op: "set", id: "Rule_key_account", set: { annotation: "x" } },
        { op: "accept", failing: [5] },
      ],
      behaviourOf(),
    ).run,
  );
  assert.equal(none.code, "dmn-edit/not-failing");
  assert.match(none.message, /accept names exactly the cases the change turns red \(none\)$/);
  const alone = await refusedWith(loop(CREDIT_CANON, [{ op: "accept", failing: [5] }], behaviourOf()).run);
  assert.equal(alone.code, "dmn-edit/not-failing", "accept alone turns nothing red");

  const missing = await refusedWith(loop(CREDIT, [...RAISE, { op: "accept", failing: [9] }], behaviourOf()).run);
  assert.equal(missing.code, "dmn-edit/not-found");
  assert.equal(missing.message, "op 1 (accept): no stored test case has the number 9; the decision has 7");
  const unnamed = await refusedWith(loop(CREDIT, [...RAISE, { op: "accept", failing: ["Nobody"] }], behaviourOf()).run);
  assert.equal(unnamed.code, "dmn-edit/not-found");
  assert.equal(unnamed.message, 'op 1 (accept): no stored test case is named "Nobody"');
  // a host that keeps no test cases, or a decision without them
  for (const behaviour of [undefined, async () => undefined]) {
    const e = await refusedWith(loop(CREDIT, [...RAISE, { op: "accept", failing: [RAISED] }], behaviour).run);
    assert.equal(e.code, "dmn-edit/not-found");
    assert.equal(e.message, "op 1 (accept): the decision has no stored test cases");
  }
});

test("a change that turns no case red saves without accept, with the host's lines; an unchanged batch asks the host nothing", async () => {
  const behaviour = behaviourOf();
  const out = await loop(CREDIT, [{ op: "set", id: "Rule_key_account", set: { annotation: "x" } }], behaviour).run;
  assert.ok(out.ok && out.written);
  assert.deepEqual(out.change.tests, [
    "7 stored test cases, run on the decision before and after the change: every verdict stays",
  ]);
  const none = await loop(CREDIT, RAISE, async () => undefined).run;
  assert.ok(none.ok && none.written, "no stored cases: saved");
  assert.equal(none.change.tests, undefined, "and no tests lines");
  const without = await loop(CREDIT, RAISE).run;
  assert.ok(without.ok && without.written, "a host that keeps no test cases: saved");

  const asked = behaviourOf();
  const same = await loop(CREDIT_CANON, [{ op: "title", name: "Credit limit check" }], asked).run;
  assert.ok(same.ok && same.unchanged, "unchanged");
  assert.equal(asked.calls.length, 0, "the host is not asked");
});

test("a case a co-editor's change turns red on a re-applied attempt is a conflict, not a refusal", async () => {
  // the co-editor raises the ceiling; the batch then adds a rule on top of it
  const coEdit = (t: string): string => t.replace("&lt;= 50000", "&lt;= 60000");
  const reds = behaviourOf();
  const red: KitBehaviour = async (path, before, after) =>
    before.includes("60000")
      ? { lines: ["case 5 turns red"], cases: CREDIT_CASES, newlyFailing: [5] }
      : reds(path, before, after);
  const edit = loop(CREDIT_CANON, [{ op: "set", id: "Rule_small_order", set: { annotation: "Small" } }], red, {
    conflicts: 1,
    coEdit,
  });
  const out = await edit.run;
  assert.ok(!out.ok && out.conflict, "a conflict");
  assert.equal(out.attempts, 2);
  assert.match(out.message, /read it again \(get_outline\)/);
  assert.match(out.message, /tests-would-fail|stored test case red/);
});

test("K15 through the loop: kitEdit runs a provocation with the host's behaviour", async () => {
  const { out, io } = await kitEdit(SUBJECT, CREDIT_CANON, [...RAISE, { op: "accept", failing: [5] }], {
    behaviour: behaviourOf(),
  });
  assert.ok(out.ok && out.written);
  assert.equal(io.writes, 1);
});

/**
 * A host's behaviour diff that turns the cases `red` (by number) red on any change, with a summary
 * line, the `extra` lines and a line per red case, as designIQ local words them
 */
function turning(cases: readonly string[], red: readonly number[], extra: readonly string[] = []): KitBehaviour {
  return async (_path, before, after) => {
    const reds = before === after ? [] : red;
    return {
      lines: [
        `${cases.length} stored test cases, run on the decision before and after the change: ${reds.length} turn red`,
        ...extra,
        ...reds.map(
          (n) =>
            `case ${n} "${cut(cases[n - 1]!)}" turns red: decision 'credit-limit-check': expected "manual-review", ` +
            `got "approve"; decision 'credit-limit-check': expected rule(s) Rule_manual_review, got Rule_key_account`,
        ),
      ],
      cases,
      newlyFailing: reds,
    };
  };
}

/** `count` case names: "Case 1", ...; or, with `length`, names of that many characters */
const caseNames = (count: number, length?: number): string[] =>
  Array.from({ length: count }, (_, i) =>
    length === undefined ? `Case ${i + 1}` : `Case ${i + 1} `.padEnd(length, "x").slice(0, length),
  );
const range = (from: number, to: number, step = 1): number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const utf8 = (text: string): number => Buffer.byteLength(text, "utf8");

test("tests-would-fail names every case it refuses by number, and offers the accept op by numbers once names do not fit", async () => {
  // 120 cases, the 60 even ones turn red
  const cases = caseNames(120);
  const evens = range(2, 120, 2);
  const numbers = `case ${evens.slice(0, -1).join(", ")} and 120`;
  const dry = await refusedWith(loop(CREDIT, RAISE, turning(cases, evens), { dryRun: true }).run);
  assert.equal(dry.code, "dmn-edit/tests-would-fail");
  assert.equal(
    dry.message.split("\n")[0],
    `the change would turn 60 stored test cases red that the batch does not accept: ${numbers}; nothing was ` +
      "written. The decision's tests:",
    "the first line gives every number",
  );
  const byName = { op: "accept", failing: evens.map((n) => `Case ${n}`) };
  assert.deepEqual(dry.details, { send: byName }, "short unique names: the op names them");
  assert.ok(dry.message.includes(JSON.stringify(byName)), "and the message offers it");
  const saved = await loop(CREDIT, [...RAISE, byName], turning(cases, evens)).run;
  assert.ok(saved.ok && saved.written, "the offered op saves");

  // names of 60 characters: 60 of them do not fit the op a refusal offers, so it names every case by number
  const long = caseNames(120, 60);
  const numbered = await refusedWith(loop(CREDIT, RAISE, turning(long, evens)).run);
  assert.deepEqual(numbered.details, { send: { op: "accept", failing: evens } });
  assert.ok(numbered.message.includes(`{"op":"accept","failing":[${evens.join(",")}]}`));
  const accepted = await loop(CREDIT, [...RAISE, { op: "accept", failing: evens }], turning(long, evens)).run;
  assert.ok(accepted.ok && accepted.written, "the numbers save");

  // not-failing names every case that turns red too
  const all = await refusedWith(
    loop(CREDIT, [...RAISE, { op: "accept", failing: range(1, 120) }], turning(cases, evens)).run,
  );
  assert.equal(all.code, "dmn-edit/not-failing");
  assert.equal(
    all.message,
    `op 1 (accept): case 1 "Case 1" does not turn red with this change; accept names exactly the cases the change ` +
      `turns red (${numbers})`,
  );
  // runs of numbers in a row read as ranges
  const runs = await refusedWith(loop(CREDIT, RAISE, turning(cases, [...range(3, 40), 45, 46, 99])).run);
  assert.match(runs.message, /^the change would turn 41 stored test cases red .*: case 3 to 40, 45, 46 and 99; /);
});

test("tests-would-fail: a batch that accepts some of the red cases is refused naming exactly the others, and the op offered names them all", async () => {
  const cases = caseNames(7);
  const io = loop(CREDIT, [...RAISE, { op: "accept", failing: [3] }], turning(cases, [3, 4, 6]));
  const e = await refusedWith(io.run);
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.match(
    e.message,
    /^the change would turn 2 stored test cases red that the batch does not accept: case 4 "Case 4" and case 6 "Case 6"; /,
  );
  assert.deepEqual(e.details, { send: { op: "accept", failing: ["Case 3", "Case 4", "Case 6"] } });
  assert.match(
    e.message,
    /send the same operations again with their accept ops replaced by \{"op":"accept","failing":\["Case 3","Case 4","Case 6"\]\}: the cases stay red/,
  );
  assert.equal(io.io.writes, 0, "nothing written");
});

test("tests-would-fail: a change that turns more cases red than one batch accepts offers no op; a person makes it", async () => {
  const cases = caseNames(200);
  const red = range(1, 150);
  const e = await refusedWith(loop(CREDIT, RAISE, turning(cases, red)).run);
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.deepEqual(e.details, {}, "no op to send");
  assert.match(
    e.message,
    /^the change would turn 150 stored test cases red, more than one batch accepts \(100\); nothing was written\. /,
  );
  assert.ok(!e.message.includes('"op":"accept"'), "no accept op offered");
  assert.match(e.message, /a person makes a change that turns this many cases red, in the decision modeler/);
  const accepting = await refusedWith(
    loop(CREDIT, [...RAISE, { op: "accept", failing: red }], turning(cases, red)).run,
  );
  assert.equal(accepting.code, "dmn-edit/tests-would-fail", "an accept of all of them is refused alike");
});

test("tests-would-fail stays within its bytes: 50 red cases with names of 119 characters, every number kept", async () => {
  const cases = caseNames(50, 119);
  const red = range(1, 50);
  const e = await refusedWith(loop(CREDIT, RAISE, turning(cases, red, ["a shape line ".repeat(20)])).run);
  assert.equal(e.code, "dmn-edit/tests-would-fail");
  assert.ok(utf8(e.message) <= 3_200, `the message has ${utf8(e.message)} bytes`);
  const lines = e.message.split("\n");
  assert.match(lines[0]!, /: case 1 to 50; nothing was written/, "every number");
  assert.equal(lines[1], "- 50 stored test cases, run on the decision before and after the change: 50 turn red");
  assert.ok(lines[2]!.startsWith("- a shape line"), "the host's lines in their order");
  assert.match(lines.at(-2)!, /^- and \d+ more lines$/, "then how many lines did not fit");
  assert.match(lines.at(-1)!, /^Show the user these lines\. .*\{"op":"accept","failing":\[1,2,3,/, "and the op");
  for (const line of lines) assert.ok(Array.from(line).length <= 1_000, "no line runs on");
});

test("an accept when the decision's test file does not read says so", async () => {
  const unreadable: KitBehaviour = async () => ({
    lines: ["the decision's test file does not read (validate names its line), so no stored case ran"],
    cases: [],
    newlyFailing: [],
    unrun: "unreadable",
  });
  const e = await refusedWith(loop(CREDIT, [...RAISE, { op: "accept", failing: [1] }], unreadable).run);
  assert.equal(e.code, "dmn-edit/not-found");
  assert.equal(
    e.message,
    "op 1 (accept): the decision's test file does not read, so no stored test case can be accepted (validate " +
      "names its line)",
  );
  const plain = await loop(CREDIT, RAISE, unreadable).run;
  assert.ok(plain.ok && plain.written, "without accept the change saves, as no case ran");
});

test("tests-too-large: a host that cannot run the stored cases within its budget refuses the edit and its dry run, never saves unchecked", async () => {
  const over: KitBehaviour = async () => ({
    lines: ["7 stored test cases on this decision, before and after the change, are more than one change may run"],
    cases: CREDIT_CASES,
    newlyFailing: [],
    unrun: "budget",
  });
  for (const [dryRun, ops] of [
    [false, RAISE],
    [true, RAISE],
    [false, [...RAISE, { op: "accept", failing: [5] }]],
  ] as const) {
    const edit = loop(CREDIT, ops, over, { dryRun });
    const e = await refusedWith(edit.run);
    assert.equal(e.code, "dmn-edit/tests-too-large", `dry run ${dryRun}: refused`);
    assert.equal(e.status, 422);
    assert.equal(
      e.message,
      "the change was not checked against the decision's stored test cases, so nothing was written: 7 stored " +
        "test cases on this decision, before and after the change, are more than one change may run. A person " +
        "makes this change in the decision modeler, whose checks run the cases.",
    );
    assert.equal(edit.io.writes, 0);
    assert.equal(edit.io.checks, 0);
  }
});

test("the DMN engine loads no inferno and prints nothing on stdout, also through an edit", () => {
  const script = `
    import { registerHooks } from "node:module";
    const urls = [];
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        urls.push(resolved.url);
        return resolved;
      },
    });
    const { dmnEngine } = await import("./src/dmn/engine.ts");
    const { templateFor } = await import("@designiq/notations/templates");
    const out = await dmnEngine.apply(templateFor("dmn", "kit", "Kit"), [{ op: "add", kind: "rule", decision: "kit" }], {
      path: "kit/decision.dmn",
      words: { outline: "o", edit: "e", operations: "d", layout: "l" },
    });
    process.stderr.write("\\n" + JSON.stringify({ urls, created: out.report.created }) + "\\n");
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  assert.equal(child.status, 0, `the engine ran: ${child.stderr}`);
  const report = JSON.parse(child.stderr.trim().split("\n").at(-1)!) as { urls: string[]; created: string[] };
  assert.equal(child.stdout, "", "stdout stays empty");
  assert.deepEqual(
    report.urls.filter((url) => /\/node_modules\/inferno(?:-[a-z-]+)?\//.test(url)),
    [],
    "no inferno module is loaded",
  );
  assert.equal(report.created.length, 1);
});
