/**
 * Diagnostics without quoted source (src/domain/sanitize.ts,
 * docs/local-designiq-design.md#server-guarantees): parsers quote their input, so
 * a finding reaches the model with its rule id, a line and column, the outline's
 * element ids and a fixed message only. The leak checks put a random canary where
 * each parser quotes it, check that the raw message carries it (the precondition,
 * so the fixture really tests something), and then that no model-visible result
 * holds even its first characters. A failure names the fixture, the tool and the
 * view, never the canary.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extractModelGraph } from "@designiq/notations/extract";
import { templateFor } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";

import { runDecisionTests } from "../src/application/decisions.ts";
import { modelEditIo } from "../src/application/model-io.ts";
import { listModels, saveModelText } from "../src/application/models.ts";
import { validateModels } from "../src/application/validate.ts";
import { Refusal } from "../src/domain/refusal.ts";
import {
  diagnosticLine,
  diagnosticLines,
  outlineIds,
  positionOf,
  sanitizeFinding,
  sanitizeFindings,
} from "../src/domain/sanitize.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";

/** whether `out` holds the canary or its first nine characters (a parser's snippet cuts it short) */
function leaks(out: unknown, c: string): boolean {
  const text = typeof out === "string" ? out : JSON.stringify(out);
  return text.includes(c.slice(0, 9));
}

/** the message of what `fn` throws */
async function thrown(fn: () => Promise<unknown>): Promise<Error> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof Error) return e;
    throw e;
  }
  assert.fail("expected a refusal");
}

/** broken model texts, each with the canary where its parser quotes it */
function fixtures(c: string): Record<string, string> {
  const board = templateFor("board", "wall", "Wall") ?? "";
  const note = (text: string): string => `{"kind":"note","id":"${c}","x":1,"y":2,"text":"${text}"}\n`;
  return {
    "processes/teams.tt": `{"version": 3, "title": "Teams", "nodes": [ ${c} ]}`,
    "processes/order.bpmn": `<?xml version="1.0"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">\n<bpmn:process id="p"><${c}></bpmn:process></bpmn:definitions>\n`,
    "processes/rules.dmn": `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"><decision id="d"><${c}></definitions>\n`,
    "processes/wall.board": `${board}${note("a")}${note("b")}`,
    "processes/notes.md": `# Notes\n\n\`\`\`mermaid\n${c}\n  A --> B\n\`\`\`\n`,
  };
}

test("a finding keeps its rule id, line and column, known ids and a fixed message", () => {
  const c = canary();
  const d = sanitizeFinding(
    {
      severity: "ERROR",
      ruleId: "bpmn/flow",
      file: "processes/order.bpmn",
      message: `Task_1 "${c}" is a dead end (no outgoing flow) at line 12, column 4`,
    },
    { ids: new Set(["Task_1", "Task_2"]) },
  );
  assert.deepEqual(d, {
    severity: "ERROR",
    ruleId: "bpmn/flow",
    file: "processes/order.bpmn",
    line: 12,
    column: 4,
    elements: ["Task_1"],
    message: "an element has no outgoing flow",
  });
  assert.equal(diagnosticLine(d), "bpmn/flow line 12 column 4: an element has no outgoing flow (Task_1)");
  assert.ok(!leaks(d, c), "sanitizeFinding: the message survived");
});

test("an id is kept only whole and only from the caller's set; an odd rule id becomes unknown/rule", () => {
  const c = canary();
  const ids = new Set(["Task_1", "Task_10"]);
  const d = sanitizeFinding(
    { severity: "WARN", ruleId: "bpmn/flow", file: "f.bpmn", message: `Task_10 ${c}` },
    { ids },
  );
  assert.deepEqual(d.elements, ["Task_10"]);
  const odd = sanitizeFinding({ severity: "WARN", ruleId: `x/${c} y`, file: "f.bpmn", message: c });
  assert.equal(odd.ruleId, "unknown/rule");
  assert.ok(!leaks(odd, c), "an odd rule id: survived");
  const family = sanitizeFinding({ severity: "ERROR", ruleId: "team-topology/schema", file: "t.tt", message: c });
  assert.equal(family.message, "the file does not match the Team Topology schema");
});

test("a map or board that reads, with a line the reader skipped, names that problem, not 'does not parse'", () => {
  const lines = (path: string, text: string): string[] => diagnosticLines(checkModel(text, { path }) ?? []);
  assert.deepEqual(
    lines("processes/tea.owm", "component Tea [0.5, 0.5]\nTea->Water\ncomponent Tea [0.2, 0.2]\nfoo bar baz\n"),
    [
      "wardley/parse line 2: a line names an element that is not on the map, so the modeler does not draw it",
      "wardley/parse line 3: an element repeats a name used earlier: the reader renamed it, and links bind to the first one",
      "wardley/parse line 4: a line is not read as a statement, so the modeler does not draw it",
    ],
  );
  assert.deepEqual(lines("processes/flow.storm", "command Place [1, 1]\nPlace -> Nothing\n"), [
    "event-storming/parse line 2: a line names an element that is not on the board, so the modeler does not draw it",
  ]);
  // a parse finding of no known shape keeps the family's sentence
  const unknown = sanitizeFinding({ severity: "ERROR", ruleId: "wardley/parse", file: "m.owm", message: "boom" });
  assert.equal(unknown.message, "the file does not parse as Wardley Map");
});

test("a Team Topology's interaction findings keep their rule id and the outline's ids, not their words", () => {
  const corridor = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "packages/notations/test/fixtures/team-topology.corridor.tt"),
    "utf8",
  );
  const path = "processes/teams.tt";
  const ids = outlineIds(extractModelGraph(path, corridor));
  assert.deepEqual(diagnosticLines(checkModel(corridor, { path }) ?? [], { ids }), [
    "team-topology/interaction-ends: an interaction sits in the gap between two teams without overlapping either (int-payments-om, team-order-management, team-payments-platform)",
    "team-topology/interaction-ends: an interaction sits in the gap between two teams without overlapping either (int-payments-cx, team-customer-experience, team-payments-platform)",
    "team-topology/interaction-ends: an interaction sits in the gap between two teams without overlapping either (int-pe-om, team-process-excellence, team-order-management)",
  ]);
  const message = (ruleId: string, text: string): string =>
    sanitizeFinding({ severity: "WARN", ruleId, file: path, message: text }).message;
  assert.equal(
    message("team-topology/interaction-ends", 'interaction "i" is not seated on two teams (it overlaps only "a")'),
    "an interaction is not seated on two teams, so the teams it connects are unknown",
  );
  assert.equal(
    message("team-topology/interaction-duplicate", 'interaction "b" connects "x" and "y"'),
    "two interactions connect the same two teams",
  );
  assert.equal(
    message("team-topology/interaction-direction", 'x-as-a-service interaction "s" has the platform team "p" above'),
    "an x-as-a-service interaction has a platform team above the team it serves; the provider sits below",
  );
});

test("a JSON position becomes a line and column counted in the text", () => {
  const text = '{\n  "a": 1,\n  "b": x\n}';
  assert.deepEqual(positionOf("Unexpected token 'x' at position 19", text), { line: 3, column: 8 });
  assert.deepEqual(positionOf("Unexpected token at position 20"), {});
  assert.deepEqual(positionOf("Sequence item without - indicator at line 4, column 1:"), { line: 4, column: 1 });
  assert.deepEqual(positionOf("Line: 7, Column: 2"), { line: 7, column: 2 });
});

test("a decision's finding from its analysis or its tests names no place in the file: words of a variable, a cell or a case that read as a line are none", () => {
  // an overlap's example writes a variable's name before its value: validate named "line 10" for a variable
  // "Number of lines" of 10, where line 10 of the file is an informationRequirement and the rules sit at 16 to 23
  const text = "<definitions>\n".repeat(30);
  for (const [ruleId, message] of [
    [
      "decision/rules-overlap",
      "rules 'Rule_small' and 'Rule_large' both match one input (Number of lines 10): it violates UNIQUE",
    ],
    ["decision/feel-syntax", "rule 'R1', column 'x': 'line 5' is not a valid FEEL unary test"],
    ["decision/feel-syntax", "rule 'R1', column 'x': 'position 12' is not a valid FEEL unary test"],
    ["decision/test-failed", "case 'Line: 3 of the order' expects 'a', the decision answers 'b'"],
    ["decision/uncovered-rule", "rule 'lines 7' is decided by no test case"],
  ] as const) {
    const d = sanitizeFinding({ severity: "WARN", ruleId, file: "processes/o.dmn", message }, { text });
    assert.deepEqual([d.line, d.column], [undefined, undefined], `${ruleId}: ${message}`);
  }
  // a test file's own words name a case, a key or the path, never a place in it: "line 10" of a three-line file
  for (const message of [
    "processes/o.tests.yaml: case #1 ('Number of lines 10'): 'given' must be a mapping of variable → value",
    "processes/o.tests.yaml: case #2 ('a'): given.line 7 must be a string, number, boolean or null",
    "processes/o.tests.yaml: expected a mapping with a 'cases' list",
    // a case named with the YAML reader's words, which read as its place
    "processes/o.tests.yaml: case #1 ('x: not valid YAML \u2014 y at line 9, column 2:\nmore'): 'given' must be a " +
      "mapping of variable → value",
  ]) {
    const d = sanitizeFinding({
      severity: "ERROR",
      ruleId: "decision/tests-invalid",
      file: "processes/o.tests.yaml",
      message,
    });
    assert.deepEqual([d.line, d.column], [undefined, undefined], message);
  }
  // the YAML reader's place ends the first line of its words, which may quote the file before it and after it
  for (const [message, place] of [
    [
      "processes/o.tests.yaml: not valid YAML \u2014 Flow sequence in block collection must be sufficiently indented and " +
        "end with a ] at line 2, column 30:\n\n line 9 at line 7, column 2: \n                             ^\n",
      [2, 30],
    ],
    [
      "processes/order lines 2.tests.yaml: not valid YAML \u2014 All mapping items must start at the same column at line " +
        "5, column 1:\n\n      x: 1\n  bad: line 9\n^\n",
      [5, 1],
    ],
    ["processes/o.tests.yaml: not valid YAML \u2014 Not a YAML token: line 9 at line 1, column 4", [1, 4]],
  ] as const) {
    const d = sanitizeFinding({
      severity: "ERROR",
      ruleId: "decision/tests-invalid",
      file: message.slice(0, message.indexOf(": not valid YAML")),
      message,
    });
    assert.deepEqual([d.line, d.column], place, message);
  }
  const xml = sanitizeFinding({
    severity: "ERROR",
    ruleId: "decision/unreadable",
    file: "processes/o.dmn",
    message: "could not be read as DMN: unclosed tag at line 3",
  });
  assert.equal(xml.line, 3);
});

test("ERRORs come first, and the list is capped with a +N more line", () => {
  const findings = Array.from({ length: 25 }, (_, i) => ({
    severity: i % 2 === 0 ? ("WARN" as const) : ("ERROR" as const),
    ruleId: "bpmn/lanes",
    file: "f.bpmn",
    message: String(i),
  }));
  const { diagnostics, more } = sanitizeFindings(findings);
  assert.equal(diagnostics.length, 20);
  assert.equal(more, 5);
  assert.deepEqual(
    diagnostics.slice(0, 12).map((d) => d.severity),
    Array<string>(12).fill("ERROR"),
  );
  const lines = diagnosticLines(findings, {}, 3);
  assert.equal(lines.length, 4);
  assert.equal(lines[3], "+22 more");
});

test("validate: no canary of a broken model reaches the result", async () => {
  const c = canary();
  const files = fixtures(c);
  for (const [path, text] of Object.entries(files)) {
    const raw = checkModel(text, { path }) ?? [];
    assert.ok(
      raw.some((f) => leaks(f.message, c)),
      `${path}: precondition, the validator's raw message quotes the file`,
    );
  }
  const ctx = contextFor(makeRepo(files));
  const all = await validateModels(ctx);
  assert.ok(all.errors + all.warnings >= Object.keys(files).length, "every fixture has a finding");
  assert.ok(!leaks(all, c), "fixtures: validate, the whole result");
  for (const path of Object.keys(files)) {
    const one = await validateModels(ctx, { path });
    assert.ok(one.diagnostics.length > 0, `${path}: validate with path, no finding`);
    assert.ok(!leaks(one, c), `${path}: validate with path`);
  }
});

test("validate: a DMN requirement is named by its ends, never by its own id, even in a finding about that id", async () => {
  // one canary per requirement kind, each id used twice: dmn/ids quotes the id in its raw message
  const [information, knowledge, authority] = [canary(), canary(), canary()];
  const twice = (xml: string): string => `${xml}\n    ${xml}`;
  const path = "processes/limit.dmn";
  const dmn = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_limit" name="Limit" namespace="http://example.com/limit">
  <inputData id="InputData_amount" name="Amount" />
  <knowledgeSource id="Source_policy" name="Credit policy" />
  <businessKnowledgeModel id="Bkm_score" name="Risk score" />
  <decision id="limit" name="Credit limit">
    ${twice(`<informationRequirement id="IR_${information}"><requiredInput href="#InputData_amount" /></informationRequirement>`)}
    <informationRequirement id="IR_gone"><requiredInput href="#InputData_gone" /></informationRequirement>
    ${twice(`<knowledgeRequirement id="KR_${knowledge}"><requiredKnowledge href="#Bkm_score" /></knowledgeRequirement>`)}
    ${twice(`<authorityRequirement id="AR_${authority}"><requiredAuthority href="#Source_policy" /></authorityRequirement>`)}
    <literalExpression id="LiteralExpression_limit"><text>1000</text></literalExpression>
  </decision>
</definitions>
`;
  const raw = checkModel(dmn, { path }) ?? [];
  for (const c of [information, knowledge, authority]) {
    assert.ok(
      raw.some((f) => f.ruleId === "dmn/ids" && leaks(f.message, c)),
      "precondition: dmn/ids quotes a repeated requirement id",
    );
  }
  const ctx = contextFor(makeRepo({ [path]: dmn }));
  for (const result of [await validateModels(ctx), await validateModels(ctx, { path })]) {
    const ids = result.diagnostics.filter((d) => d.ruleId === "dmn/ids");
    assert.ok(ids.length >= 3, "validate: the repeated ids are found");
    for (const d of ids) assert.deepEqual(d.elements, [], "dmn/ids: no requirement's own id");
    for (const c of [information, knowledge, authority]) assert.ok(!leaks(result, c), "validate: a requirement id");
    // the ids the outline shows still survive: the decision whose requirement names nothing
    const dangling = result.diagnostics.find((d) => d.ruleId === "dmn/requirements");
    assert.deepEqual(dangling?.elements, ["limit"], "dmn/requirements: the decision, by its id");
  }
});

test("list_models: a broken model is counted, never quoted", async () => {
  const c = canary();
  const ctx = contextFor(makeRepo(fixtures(c)));
  const listed = await listModels(ctx);
  assert.equal(listed.models.length, 5);
  assert.ok(!leaks(listed, c), "fixtures: list_models");
});

test("the text lane's save and the op lane's write and check refuse without quoting the text", async () => {
  const root = makeRepo({
    "processes/order.bpmn": bpmnProcess(),
    "processes/teams.tt": templateFor("team-topology", "t", "T") ?? "",
  });
  const ctx = contextFor(root);
  const c = canary();
  const cases: Array<[string, string]> = [
    ["processes/order.bpmn", fixtures(c)["processes/order.bpmn"] ?? ""],
    ["processes/teams.tt", fixtures(c)["processes/teams.tt"] ?? ""],
  ];
  for (const [path, broken] of cases) {
    const base = (await ctx.store.read(ctx.repo, path)).baseVersion;
    const refusal = await thrown(() => saveModelText(ctx, { path, content: broken, baseVersion: base }));
    assert.ok(refusal instanceof Refusal && refusal.code === "content/invalid-model", `${path}: edit_text refusal`);
    assert.ok(!leaks(refusal.message, c), `${path}: edit_text, the refusal`);
    assert.ok(leaks(refusal.widgetMessage, c), `${path}: precondition, the raw message quotes the file`);
  }
  const io = modelEditIo(ctx);
  const path = "processes/order.bpmn";
  const broken = fixtures(c)[path] ?? "";
  const base = (await ctx.store.read(ctx.repo, path)).baseVersion;
  const err = await thrown(() => io.write(path, { content: broken, baseVersion: base }));
  assert.equal((err as { code?: string }).code, "content/invalid-model");
  assert.equal((err as { status?: number }).status, 422);
  assert.ok(!leaks(err.message, c), "order.bpmn: edit_model write, the AppError");
  const check = await io.check(path, { content: broken });
  assert.ok(!check.ok);
  assert.ok(!leaks(check, c), "order.bpmn: edit_model dry run, the refusal");
});

test("a board its strict reader refuses: the refusal names the line, not the text", async () => {
  const board = templateFor("board", "wall", "Wall") ?? "";
  const ctx = contextFor(makeRepo({ "processes/wall.board": board }));
  const c = canary();
  const base = (await ctx.store.read(ctx.repo, "processes/wall.board")).baseVersion;
  const broken = fixtures(c)["processes/wall.board"] ?? "";
  for (const lint of ["block", "warn"] as const) {
    const refusal = await thrown(() =>
      saveModelText(ctx, { path: "processes/wall.board", content: broken, baseVersion: base, lint }),
    );
    assert.ok(refusal instanceof Refusal, `wall.board, lint ${lint}: edit_text refusal`);
    assert.ok(!leaks(refusal.message, c), `wall.board, lint ${lint}: edit_text, the refusal`);
    assert.match(refusal.message, /board\/parse line 3/);
  }
});

test("run_decision_tests: a test file that does not read is refused with its rule id and line only", async () => {
  const c = canary();
  const tests = `cases:\n  - name: a\n    inputs: {x: 1}\n   ${c}: [\n`;
  const ctx = contextFor(
    makeRepo({
      "processes/rules.dmn": templateFor("dmn", "rules", "Rules") ?? "",
      "processes/rules.tests.yaml": tests,
    }),
  );
  const refusal = await thrown(() => runDecisionTests(ctx, "processes/rules.dmn"));
  assert.ok(refusal instanceof Refusal && refusal.code === "decision/tests-invalid", "rules.tests.yaml: refusal");
  assert.ok(!leaks(refusal.message, c), "rules.tests.yaml: run_decision_tests, the refusal");
  assert.match(refusal.message, /line 4 column 1/);
  const validated = await validateModels(ctx);
  assert.ok(validated.errors > 0, "rules.tests.yaml: validate finds it");
  assert.ok(!leaks(validated, c), "rules.tests.yaml: validate");
});
