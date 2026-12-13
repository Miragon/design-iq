/**
 * What the structure checks write: an id that several findings name is
 * written whole only where it is at most 40 characters, a longer one cut (issue
 * #576, 6). A DMN decision whose id took 1,000,000 characters and whose 600
 * rules each had an input entry too many made 600 MB of messages from a file of
 * 1.1 MB: the validator's JSON report threw, and designIQ local's server died
 * on `validate`. The same held for a BPMN process whose id every unreachable
 * node's finding named.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkBpmnXml, checkDmnXml } from "../src/validate.ts";

const LONG = 100_000;
const N = 300;

/** the characters of every finding's message, against the file's */
function written(findings: readonly { message: string }[]): number {
  return findings.reduce((sum, f) => sum + f.message.length, 0);
}

test("a decision's long id is cut in each rule's finding and each requirement's: the messages stay linear in the file", () => {
  const id = `D${"x".repeat(LONG)}`;
  const rules = Array.from(
    { length: N },
    (_, i) =>
      `<rule id="Rule_${i}"><inputEntry id="a${i}"><text>-</text></inputEntry>` +
      `<inputEntry id="b${i}"><text>-</text></inputEntry><outputEntry id="o${i}"><text>1</text></outputEntry></rule>`,
  ).join("\n");
  const requirements = Array.from(
    { length: N },
    (_, i) => `<informationRequirement id="IR_${i}"><requiredInput href="#Missing_${i}" /></informationRequirement>`,
  ).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="D" namespace="http://designiq.dev/dmn/d">
  <decision id="${id}" name="D">
${requirements}
    <decisionTable id="DT" hitPolicy="FIRST">
      <input id="Input_1" label="x"><inputExpression id="IE_1" typeRef="number"><text>x</text></inputExpression></input>
      <output id="Output_1" name="r" typeRef="number" />
${rules}
    </decisionTable>
  </decision>
</definitions>`;
  const { findings } = checkDmnXml(xml);
  const rows = findings.filter((f) => f.ruleId === "dmn/rules");
  const missing = findings.filter((f) => f.ruleId === "dmn/requirements");
  assert.equal(rows.length, N);
  assert.equal(missing.length, N);
  assert.equal(
    rows[0]?.message,
    `rule Rule_0 of decision D${"x".repeat(39)}... has 2 input entries, expected 1`,
    "the id cut after 40 characters",
  );
  assert.equal(
    missing[0]?.message,
    `decision D${"x".repeat(39)}... requires 'Missing_0', which does not exist in this file`,
  );
  assert.ok(written(findings) <= 2 * xml.length, `${written(findings)} characters of messages from ${xml.length}`);
});

test("a process's long id is cut in each node's finding: the messages stay linear in the file", () => {
  const id = `P${"x".repeat(LONG)}`;
  const tasks = Array.from({ length: N }, (_, i) => `<bpmn:task id="Task_${i}" name="Do ${i}" />`).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs">
  <bpmn:process id="${id}" isExecutable="false">
    <bpmn:startEvent id="Start" />
${tasks}
  </bpmn:process>
</bpmn:definitions>`;
  const { findings } = checkBpmnXml(xml);
  const unreachable = findings.filter((f) => f.message.startsWith("Task_0 is unreachable"));
  assert.deepEqual(
    unreachable.map((f) => f.message),
    [`Task_0 is unreachable (no incoming flow, process P${"x".repeat(39)}...)`],
  );
  assert.ok(findings.filter((f) => f.ruleId === "bpmn/flow").length >= 2 * N, "every task unreachable and a dead end");
  assert.ok(written(findings) <= 2 * xml.length, `${written(findings)} characters of messages from ${xml.length}`);
});

test("an id of at most 40 characters is written as it is", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs">
  <bpmn:process id="${"p".repeat(40)}" isExecutable="false"><bpmn:startEvent id="Start" /><bpmn:task id="T" /></bpmn:process>
</bpmn:definitions>`;
  const messages = checkBpmnXml(xml).findings.map((f) => f.message);
  assert.ok(messages.includes(`T is unreachable (no incoming flow, process ${"p".repeat(40)})`), messages.join("\n"));
});
