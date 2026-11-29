/**
 * What the visual editors lose or refuse and the validator used to pass:
 *
 *  - review H17: a second element with an id the file already has (a
 *    copied block, an agent's edit), in the model or its DI, and a shape
 *    without dc:Bounds. bpmn-js and dmn-js keep the first element of an id
 *    and drop the shape they cannot draw, so the next canvas edit saves the
 *    model without them. Each is an ERROR now (bpmn/ids, dmn/ids, bpmn/di,
 *    dmn/di). An edge without waypoints is no finding: bpmn-js exports it as
 *    it is (a run of the real modeler, see the commit)
 *  - review M13: the namespace check read the raw text, so a payload example
 *    in a documentation, a commented-out element or an escaped tag in a text
 *    was an undeclared prefix. It reads the parsed names now
 *  - review M11: a second model file with the notation and stem of another
 *    is in no listing, and the validator passed it unchecked with a line on
 *    stdout. It is an ERROR naming both paths, and the file is checked
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { checkBpmnXml, checkDmnXml, checkModel, type Finding } from "../src/validate.ts";

const EXAMPLE = resolve(import.meta.dirname, "../../../process-documentation/processes");
const ORDER = readFileSync(join(EXAMPLE, "order-to-cash.bpmn"), "utf8");
const CREDIT = readFileSync(join(EXAMPLE, "credit-limit-check.dmn"), "utf8");
const CLI = resolve(import.meta.dirname, "../src/cli.ts");

const errorsOf = (findings: Finding[], ruleId?: string): Finding[] =>
  findings.filter((f) => f.severity === "ERROR" && (ruleId === undefined || f.ruleId === ruleId));
const bpmnErrors = (xml: string, ruleId?: string): Finding[] =>
  errorsOf(checkBpmnXml(xml, { file: "order-to-cash.bpmn" }).findings, ruleId);
const dmnErrors = (xml: string, ruleId?: string): Finding[] =>
  errorsOf(checkDmnXml(xml, { file: "credit-limit-check.dmn" }).findings, ruleId);

/** `xml` with `insert` placed before the first `before` */
const inserted = (xml: string, before: string, insert: string): string => {
  const at = xml.indexOf(before);
  assert.ok(at > 0, before);
  return xml.slice(0, at) + insert + xml.slice(at);
};

test("the example models carry no id twice and no shape without bounds", () => {
  assert.deepEqual(bpmnErrors(ORDER), []);
  assert.deepEqual(dmnErrors(CREDIT), []);
});

test("H17: a second task with a task's id is an ERROR, as is a flow that takes an event's id", () => {
  const copied = inserted(
    ORDER,
    '<bpmn:subProcess id="EventSubProcess_customer_support"',
    '<bpmn:task id="Task_validate_order" name="Ship order"><bpmn:documentation>ships it</bpmn:documentation></bpmn:task>\n    ',
  );
  assert.deepEqual(
    bpmnErrors(copied, "bpmn/ids").map((f) => f.message),
    [
      "id 'Task_validate_order' is used by 2 elements (userTask, task): an id must be unique in the file, " +
        "or the visual editor keeps the first and drops the others with its next save",
    ],
  );
  const collide = ORDER.replace(
    '<bpmn:sequenceFlow id="Flow_to_rejected"',
    '<bpmn:sequenceFlow id="EndEvent_order_rejected"',
  );
  assert.match(
    bpmnErrors(collide, "bpmn/ids")[0]?.message ?? "",
    /'EndEvent_order_rejected' is used by 2 elements \(endEvent, sequenceFlow\)/,
  );
});

test("H17: the DI counts in the same id space: a shape, an edge, a plane, a diagram", () => {
  const twice = (xml: string, from: string, to: string): string => {
    assert.ok(xml.includes(from), from);
    return xml.replace(from, to);
  };
  // a shape that takes the id of another shape, an edge that takes a task's id
  const shape = /<bpmndi:BPMNShape id="([^"]+)" bpmnElement="Task_check_credit"/.exec(ORDER)?.[1];
  const other = /<bpmndi:BPMNShape id="([^"]+)" bpmnElement="Task_validate_order"/.exec(ORDER)?.[1];
  assert.ok(shape && other);
  const shapes = twice(ORDER, `id="${other}"`, `id="${shape}"`);
  assert.match(
    bpmnErrors(shapes, "bpmn/ids")[0]?.message ?? "",
    new RegExp(`'${shape}' is used by 2 elements \\(BPMNShape, BPMNShape\\)`),
  );
  const plane = /<bpmndi:BPMNPlane id="([^"]+)"/.exec(ORDER)?.[1];
  const diagram = /<bpmndi:BPMNDiagram id="([^"]+)"/.exec(ORDER)?.[1];
  assert.ok(plane && diagram);
  const planes = twice(ORDER, `<bpmndi:BPMNPlane id="${plane}"`, `<bpmndi:BPMNPlane id="${diagram}"`);
  assert.match(bpmnErrors(planes, "bpmn/ids")[0]?.message ?? "", /\(BPMNDiagram, BPMNPlane\)/);
});

test("H17: an extension's own id is no id of the model (Camunda form fields repeat per task)", () => {
  const forms = ORDER.replace(
    '<bpmn:userTask id="Task_validate_order" name="Validate order">',
    '<bpmn:userTask id="Task_validate_order" name="Validate order"><bpmn:extensionElements><camunda:formData>' +
      '<camunda:formField id="amount" type="long" /><camunda:formField id="amount" type="long" />' +
      "</camunda:formData></bpmn:extensionElements>",
  );
  assert.deepEqual(bpmnErrors(forms), []);
});

test("H17: a BPMNShape without dc:Bounds is a bpmn/di ERROR; an edge without waypoints is kept by bpmn-js and passes", () => {
  const shape = /(<bpmndi:BPMNShape id="([^"]+)" bpmnElement="Task_validate_order"[^>]*>)\s*<dc:Bounds[^>]*\/>/.exec(
    ORDER,
  );
  assert.ok(shape);
  const unbounded = ORDER.replace(shape[0], shape[1]!);
  assert.deepEqual(
    bpmnErrors(unbounded).map((f) => [f.ruleId, f.message]),
    [
      [
        "bpmn/di",
        `bpmndi:BPMNShape ${shape[2]} of Task_validate_order has no dc:Bounds: the visual editor cannot draw ` +
          "Task_validate_order, and drops the shape with its next save",
      ],
    ],
  );
  const edge = /(<bpmndi:BPMNEdge id="[^"]+" bpmnElement="Flow_validate"[^>]*>)([\s\S]*?)(<\/bpmndi:BPMNEdge>)/.exec(
    ORDER,
  );
  assert.ok(edge);
  const bare = ORDER.replace(edge[0], edge[1]! + edge[2]!.replace(/\s*<di:waypoint[^>]*\/>/g, "") + edge[3]!);
  assert.notEqual(bare, ORDER);
  assert.deepEqual(bpmnErrors(bare), []);
});

test("H17: DMN rules, entries, columns and DMNDI share one id space; a DMNShape without bounds is a dmn/di ERROR", () => {
  const rule = /\s*<rule id="Rule_blocked_customer">[\s\S]*?<\/rule>/.exec(CREDIT);
  assert.ok(rule);
  const copied = CREDIT.replace(rule[0], rule[0] + rule[0]);
  const ids = dmnErrors(copied, "dmn/ids").map((f) => f.message);
  assert.match(ids[0] ?? "", /^id 'Rule_blocked_customer' is used by 2 elements \(rule, rule\)/);
  assert.ok(ids.some((m) => /\(inputEntry, inputEntry\)/.test(m)));
  assert.ok(ids.some((m) => /\(outputEntry, outputEntry\)/.test(m)));
  const input = /<input id="([^"]+)"/.exec(CREDIT)?.[1];
  const output = /<output id="([^"]+)"/.exec(CREDIT)?.[1];
  assert.ok(input && output);
  const columns = CREDIT.replace(`<output id="${output}"`, `<output id="${input}"`);
  assert.match(dmnErrors(columns, "dmn/ids")[0]?.message ?? "", /\(input, output\)/);
  const shape = /(<dmndi:DMNShape id="([^"]+)" dmnElementRef="([^"]+)"[^>]*>)\s*<dc:Bounds[^>]*\/>/.exec(CREDIT);
  assert.ok(shape);
  assert.deepEqual(
    dmnErrors(CREDIT.replace(shape[0], shape[1]!)).map((f) => [f.ruleId, f.message]),
    [["dmn/di", `dmndi:DMNShape ${shape[2]} of ${shape[3]} has no dc:Bounds: the DRD cannot draw ${shape[3]}`]],
  );
});

test("M13: a prefix in a CDATA section, a comment or a documentation's text is no namespace use", () => {
  const documented = (documentation: string): string =>
    ORDER.replace(
      '<bpmn:userTask id="Task_validate_order" name="Validate order">',
      `<bpmn:userTask id="Task_validate_order" name="Validate order"><bpmn:documentation>${documentation}</bpmn:documentation>`,
    );
  for (const [what, xml] of [
    ["CDATA", documented('<![CDATA[Example payload: <inv:Invoice inv:id="1"/>]]>')],
    ["escaped text, as bpmn-js writes it", documented('Example payload: &lt;inv:Invoice inv:id="1"/&gt;')],
    ['text with x:y="', documented('set ext:mode="fast" on the order')],
    [
      "a comment",
      ORDER.replace(
        "<bpmn:process ",
        '<!-- old: <camunda:properties camunda:x="1"/> <legacy:task/> -->\n  <bpmn:process ',
      ),
    ],
  ] as const) {
    assert.deepEqual(bpmnErrors(xml), [], what);
    assert.deepEqual(
      checkModel(xml, { path: "order-to-cash.bpmn" })?.filter((f) => f.severity === "ERROR"),
      [],
      what,
    );
  }
  const dmn = CREDIT.replace(/<description>/, '<description><![CDATA[<x:y x:z="1"/>]]>');
  assert.deepEqual(dmnErrors(dmn), []);
});

test("M13: a prefix a tag or an attribute uses without a declaration in scope is still an ERROR", () => {
  const tag = ORDER.replace("<bpmn:process ", "<legacy:note/>\n  <bpmn:process ");
  assert.deepEqual(
    bpmnErrors(tag).map((f) => f.message),
    [
      "namespace prefix 'legacy:' is used but never declared (missing xmlns:legacy=...) — strict XML parsers reject this",
    ],
  );
  const attribute = ORDER.replace('name="Validate order"', 'name="Validate order" zeebe:modelerTemplate="x"');
  assert.match(bpmnErrors(attribute)[0]?.message ?? "", /prefix 'zeebe:'/);
  // declared on a sibling, not on an ancestor: out of scope where it is used
  const scoped = ORDER.replace(
    '<bpmn:userTask id="Task_validate_order" name="Validate order">',
    '<bpmn:userTask id="Task_validate_order" name="Validate order"><bpmn:extensionElements>' +
      '<ext:a xmlns:ext="urn:ext"/><ext:b/></bpmn:extensionElements>',
  );
  assert.match(bpmnErrors(scoped)[0]?.message ?? "", /prefix 'ext:'/);
});

/** a content repo under tmp with `files` (repo-relative path → text) */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "designiq-validate-dup-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("M11: a second file with a model's notation and stem fails the gate, both paths named, and is checked itself", () => {
  const root = repo({
    "designiq.yml": "models: processes\n",
    "processes/hr/onboarding.bpmn": ORDER,
    // listed second by path: the duplicate, and broken
    "processes/sales/onboarding.bpmn": "<not xml",
    // another notation may share the stem: its own id space
    "processes/hr/onboarding.dmn": CREDIT,
  });
  const r = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /\[ERROR\] processes\/sales\/onboarding\.bpmn: has the same bpmn id 'onboarding' as processes\/hr\/onboarding\.bpmn \(a model's id is its file name\): designIQ lists, opens and links only processes\/hr\/onboarding\.bpmn\. Rename or remove one of them/,
  );
  assert.match(
    r.stdout,
    /\[ERROR\] processes\/sales\/onboarding\.bpmn: not well-formed XML/,
    "the duplicate is checked too",
  );
  assert.doesNotMatch(r.stdout, /^content: duplicate/m, "no library line on stdout");
  assert.doesNotMatch(r.stdout, /onboarding\.dmn: has the same/);
});
