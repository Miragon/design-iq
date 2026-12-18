/**
 * Every finding carries a stable ruleId — the declared hook for per-repo
 * severity config (epic #118). One representative finding per family is
 * pinned here so a typo'd or silently renamed id cannot ship.
 *
 * Below them, the whole set: the rule ids the code can write, read from the
 * code itself (the validator's sources and the decision gate it runs), are
 * the pinned RULE_IDS, and every one of them is in a golden report of the
 * CLI (cli-report.test.ts) unless NOT_IN_A_GOLDEN says why not. A rule that
 * appears, disappears or is renamed fails here (ADR 0011, S0).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import ts from "typescript";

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

// ── the whole set, from the code (ADR 0011, S0) ─────────────────────────────────

const SRC = resolve(import.meta.dirname, "../src");
const DECISIONS = resolve(import.meta.dirname, "../../decisions");
const GOLDEN = resolve(import.meta.dirname, "fixtures/cli-report");

/** a rule id's shape, `<name>` standing for the part of it the code computes: the family or the rule, not both
 *  (`${decision}/${rule}` is no rule id) */
const RULE_SHAPE = /^(?:[a-z0-9-]+\/(?:[a-z0-9-]+|<\w+>)|<\w+>\/[a-z0-9-]+)$/;

const parsed = (file: string): ts.SourceFile =>
  ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

/** every node of a source, depth first */
function* nodesOf(node: ts.Node): Generator<ts.Node> {
  yield node;
  for (const child of node.getChildren()) yield* nodesOf(child);
}

/** what an expression in a template stands for: its last name (`opts.notation` is `notation`) */
function placeholder(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) return `<${expression.text}>`;
  if (ts.isPropertyAccessExpression(expression)) return `<${expression.name.text}>`;
  return "<expression>";
}

/**
 * The rule ids a source can write: its string literals of a rule id's shape, and its template
 * literals that have that shape with a placeholder for each expression (`${family}/xml` is
 * `<family>/xml`, `decision/${finding.code}` is `decision/<code>`). Comments are no part of it:
 * the source is parsed, never searched as text.
 */
function ruleIdsIn(file: string): Set<string> {
  const ids = new Set<string>();
  for (const node of nodesOf(parsed(file))) {
    let text: string | undefined;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) {
      text = node.head.text + node.templateSpans.map((s) => placeholder(s.expression) + s.literal.text).join("");
    }
    if (text !== undefined && RULE_SHAPE.test(text)) ids.add(text);
  }
  return ids;
}

/** the string literals of a union type a parameter named `name` is declared with (`family: "bpmn" | "dmn"`) */
function literalUnion(files: readonly string[], name: string): Set<string> {
  const values = new Set<string>();
  for (const file of files) {
    for (const node of nodesOf(parsed(file))) {
      if (!ts.isParameter(node) || !ts.isIdentifier(node.name) || node.name.text !== name) continue;
      if (!node.type || !ts.isUnionTypeNode(node.type)) continue;
      for (const member of node.type.types) {
        if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) values.add(member.literal.text);
      }
    }
  }
  return values;
}

/** each `code: "…"` of the decision analysis: the gate writes a finding of one as decision/<code> (its INFOs, which
 *  the gate leaves out, take their code as an argument) */
function analysisCodes(): Set<string> {
  const codes = new Set<string>();
  for (const node of nodesOf(parsed(join(DECISIONS, "analyze.ts")))) {
    if (!ts.isPropertyAssignment(node) || !ts.isIdentifier(node.name) || node.name.text !== "code") continue;
    if (ts.isStringLiteral(node.initializer)) codes.add(node.initializer.text);
  }
  return codes;
}

/**
 * The rule ids the CLI can write: those of the validator's sources and of the decision gate it
 * runs (@designiq/decisions/gate). A placeholder the code names its values for is written out:
 * `<family>` by the union type of the `family` parameters, `<code>` by the analysis's codes. One
 * it does not, `<notation>`, stays: a notation's own reader names its rule after it
 * (wardley/parse, board/parse), and so does the dispatch's last line of defence for a reader that
 * throws (`<notation>/xml` for an XML notation, else `<notation>/parse`).
 */
function ruleIdsInTheCode(): string[] {
  const validator = (readdirSync(SRC, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".ts"))
    .map((file) => join(SRC, file));
  const forms = new Set([...validator, join(DECISIONS, "gate.ts")].flatMap((file) => [...ruleIdsIn(file)]));
  const domains = new Map<string, Set<string>>([
    ["<family>", literalUnion(validator, "family")],
    ["<code>", analysisCodes()],
  ]);
  const ids = new Set<string>();
  for (const form of forms) {
    let written = [form];
    for (const [name, values] of domains) {
      if (!form.includes(name)) continue;
      assert.ok(values.size > 0, `${form}: the code names no value of ${name}`);
      written = written.flatMap((id) => [...values].map((value) => id.replaceAll(name, value)));
    }
    for (const id of written) ids.add(id);
  }
  return [...ids].sort();
}

/** the rule ids of the validator and its decision gate (ruleIdsInTheCode): a change here is a change of the CLI */
const RULE_IDS = [
  "<notation>/parse",
  "<notation>/xml",
  "baseline/parse",
  "board/nested-board",
  "bpmn/comment",
  "bpmn/complexity",
  "bpmn/di",
  "bpmn/flow",
  "bpmn/ids",
  "bpmn/lanes",
  "bpmn/schema",
  "bpmn/structure",
  "bpmn/workshop-residue",
  "bpmn/xml",
  "content/config-conflict",
  "content/duplicate-id",
  "content/legacy-config-name",
  "content/models-folder-link",
  "content/not-a-content-repo",
  "content/unknown-model",
  "content/unreadable",
  "context-map/schema",
  "context-map/semantics",
  "decision/aggregation-without-collect",
  "decision/decision-without-logic",
  "decision/duplicate-rule",
  "decision/entry-arity",
  "decision/feel-exponent",
  "decision/feel-syntax",
  "decision/feel-too-long",
  "decision/feel-unchecked",
  "decision/hit-policy-unknown",
  "decision/input-expression-missing",
  "decision/no-decisions",
  "decision/no-outputs",
  "decision/no-rules",
  "decision/no-tests",
  "decision/output-empty",
  "decision/output-unnamed",
  "decision/output-value-not-allowed",
  "decision/requirement-cycle",
  "decision/requirement-dangling",
  "decision/requirement-unused",
  "decision/rule-shadowed",
  "decision/rules-overlap",
  "decision/test-failed",
  "decision/test-pending",
  "decision/tests-invalid",
  "decision/tests-not-run",
  "decision/uncovered-rule",
  "decision/unreadable",
  "dmn/comment",
  "dmn/di",
  "dmn/feel-size",
  "dmn/ids",
  "dmn/requirements",
  "dmn/rules",
  "dmn/schema",
  "dmn/structure",
  "dmn/xml",
  "mermaid/diagram-type",
  "refs/dangling",
  "refs/stale-path",
  "report/too-large",
  "team-topology/interaction-direction",
  "team-topology/interaction-duplicate",
  "team-topology/interaction-ends",
  "team-topology/schema",
  "unknown/rule",
  "value-chain/schema",
];

/** the rule ids no golden report has, and why */
const NOT_IN_A_GOLDEN = new Map([
  [
    "decision/feel-unchecked",
    "the texts of one file past 1,500,000 steps of FEEL, some 19 cells of 2,000 tokens: " +
      "packages/decisions/test/analyze-feel-size.test.ts holds it",
  ],
  [
    "decision/unreadable",
    "a DMN the model checks read and the gate cannot (dmn/xml keeps a text the parser refuses from the gate), " +
      "which no file is known to give since the analysis reads a decision without an id: " +
      "packages/decisions/test/gate.test.ts holds it",
  ],
  ["unknown/rule", "--sanitize's word for a rule id of another shape, which no rule of the code has (cli.test.ts)"],
]);

test("the rule ids the code can write are the pinned set", () => {
  assert.deepEqual(ruleIdsInTheCode(), RULE_IDS);
});

test("every rule id is in a golden report of the CLI, and every rule id there is one of the code", () => {
  const seen = new Set<string>();
  for (const name of readdirSync(GOLDEN)) {
    for (const [, id] of readFileSync(join(GOLDEN, name), "utf8").matchAll(/"ruleId": "([^"]+)"/g)) seen.add(id!);
  }
  const matches = (rule: string, id: string): boolean =>
    rule === id || new RegExp(`^${rule.replace(/<\w+>/g, "[a-z0-9-]+")}$`).test(id);
  assert.deepEqual(
    [...seen].filter((id) => !RULE_IDS.some((rule) => matches(rule, id))),
    [],
    "a golden's rule id the code does not write",
  );
  assert.deepEqual(
    RULE_IDS.filter((rule) => !NOT_IN_A_GOLDEN.has(rule) && ![...seen].some((id) => matches(rule, id))),
    [],
    "a rule id of the code in no golden report",
  );
  for (const rule of NOT_IN_A_GOLDEN.keys()) {
    assert.ok(RULE_IDS.includes(rule), `${rule} is no rule id of the code`);
    assert.ok(![...seen].some((id) => matches(rule, id)), `${rule} is in a golden now: drop it from NOT_IN_A_GOLDEN`);
  }
});
