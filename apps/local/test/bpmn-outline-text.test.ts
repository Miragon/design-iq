/**
 * Free text in a BPMN outline (src/domain/bpmn-names.ts,
 * docs/local-designiq-design.md#outline-budget): every view but element cuts a
 * name, a text annotation's text or a property the engine shows (a Zeebe job
 * type, a script) to ITEM_TEXT_CAP characters and ends in a line that points to
 * view element; view element shows it on lines of up to 1000 characters, and a
 * longer line ends in a note that no view shows more. Over stdio, through the
 * real engine.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { cutLongNames, cutLongProps } from "../src/domain/bpmn-names.ts";
import type { EngineSeen } from "../src/domain/bpmn-vendor.ts";
import { cut } from "../src/domain/outline/budget.ts";
import { ITEM_TEXT_CAP } from "../src/domain/outline/types.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";
import { Session } from "./mcp-session.ts";

const PATH = "processes/long.bpmn";
/** a task with a vendor attribute whose name is far over the cap: cut in every view */
const VENDOR = "processes/vendor.bpmn";
const ATTRIBUTE = `x:${"a".repeat(150)}`;
/** a task whose name and job type are longer than view element's line cap */
const HUGE = "processes/huge.bpmn";
/** the cut notes: what view element shows further, or that no view does */
const CUT_NOTE =
  "… marks a cut text; view element shows an element's name, text or property on lines up to 1000 characters.";
const NO_MORE = "… marks a cut text; no view shows more.";
const words = (n: number, from = 0): string => Array.from({ length: n }, (_, i) => `word${from + i}`).join(" ");
/** a task name and a two-line annotation text, each far over the cap */
const NAME = `Check ${words(60)}`;
const NOTE = `${words(40, 100)}\n${words(40, 200)}`;
/** a Zeebe job type far over the cap: a file can write any text there */
const JOB = `job-${words(40, 300)}`;
/** a name and a job type over view element's 1000 characters per line */
const HUGE_NAME = `Check ${words(400)}`;
const HUGE_JOB = `job-${words(400, 1000)}`;

let session: Session;

before(async () => {
  const xml = bpmnProcess("long", "Long")
    .replace("xmlns:bpmn=", 'xmlns:zeebe="http://camunda.org/schema/zeebe/1.0" xmlns:bpmn=')
    .replace(
      'name="Check order">',
      `name="${NAME}"><bpmn:extensionElements><zeebe:taskDefinition type="${JOB}" /></bpmn:extensionElements>`,
    )
    .replace(
      "</bpmn:process>",
      `  <bpmn:textAnnotation id="Note_1"><bpmn:text>${NOTE}</bpmn:text></bpmn:textAnnotation>\n  </bpmn:process>`,
    );
  const vendor = bpmnProcess("vendor", "Vendor")
    .replace("xmlns:bpmn=", 'xmlns:x="http://example.com/x" xmlns:bpmn=')
    .replace('name="Check order">', `name="Check order" ${ATTRIBUTE}="v">`);
  const huge = bpmnProcess("huge", "Huge")
    .replace("xmlns:bpmn=", 'xmlns:zeebe="http://camunda.org/schema/zeebe/1.0" xmlns:bpmn=')
    .replace(
      'name="Check order">',
      `name="${HUGE_NAME}"><bpmn:extensionElements><zeebe:taskDefinition type="${HUGE_JOB}" /></bpmn:extensionElements>`,
    );
  const root = makeRepo({ [PATH]: xml, [VENDOR]: vendor, [HUGE]: huge });
  session = await Session.open("long texts", [], { kind: "plugin", env: { DESIGNIQ_ROOT: root } });
});

after(async () => {
  await session.close();
});

const outline = async (view?: Record<string, unknown>): Promise<string> => {
  const answer = await session.call("get_outline", view ? { path: PATH, view } : { path: PATH });
  assert.equal(answer.isError, false, `get_outline ${JSON.stringify(view)}: answered`);
  return answer.text;
};

/** the longest quoted text on any line */
const longestQuoted = (text: string): number =>
  Math.max(0, ...[...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => Array.from(m[1]!).length));

test("find, overview, around and scope cut a long name or annotation text and point to view element", async () => {
  for (const view of [
    { kind: "find", text: "word5" },
    { kind: "find", text: "word120" },
    undefined,
    { kind: "around", id: "Task_1" },
    { kind: "scope", id: "long" },
  ]) {
    const text = await outline(view);
    const label = JSON.stringify(view);
    assert.ok(longestQuoted(text) <= ITEM_TEXT_CAP, `${label}: every quoted text within ${ITEM_TEXT_CAP} characters`);
    assert.ok(!text.includes(words(60)), `${label}: not the whole name`);
    assert.ok(!text.includes(words(40, 300)), `${label}: not the whole job type`);
    assert.ok(text.endsWith(`\n${CUT_NOTE}`), `${label}: the last line points to view element`);
  }
  for (const view of [undefined, { kind: "scope", id: "long" }]) {
    assert.ok((await outline(view)).includes(`job=${cut(JOB)}`), `${JSON.stringify(view)}: the job type, cut`);
  }
  const find = await outline({ kind: "find", text: "word120" });
  assert.match(find, /^textAnnotation Note_1 "word100 word101 [^"\n]*…" \(in long\)$/m, "the hit stays one line");
});

test("view element shows the name and the job type whole", async () => {
  const text = await outline({ kind: "element", id: "Task_1" });
  assert.ok(text.includes(NAME), "the whole name");
  // quoted, as the element view quotes an attribute with a space
  assert.ok(text.includes(`job="${JOB}"`), "the whole job type");
  assert.ok(!text.includes("… marks"));
});

test("view element cuts a line over 1000 characters and says that no view shows more", async () => {
  const overview = await session.call("get_outline", { path: HUGE });
  assert.ok(overview.text.endsWith(`\n${CUT_NOTE}`), "the overview's note names the bound of view element");
  const answer = await session.call("get_outline", { path: HUGE, view: { kind: "element", id: "Task_1" } });
  assert.equal(answer.isError, false, "answered");
  assert.ok(!answer.text.includes(HUGE_NAME) && !answer.text.includes(HUGE_JOB), "neither whole");
  const lines = answer.text.split("\n");
  assert.ok(lines.some((l) => l.startsWith("task Task_1 ") && Array.from(l).length === 1000 && l.endsWith("…")));
  assert.ok(answer.text.endsWith(`\n${NO_MORE}`), "the note sends to no view");
});

test("a vendor attribute's name cut in every view ends in a note that sends to no view", async () => {
  for (const view of [undefined, { kind: "element", id: "Task_1" }, { kind: "around", id: "Task_1" }]) {
    const answer = await session.call("get_outline", view ? { path: VENDOR, view } : { path: VENDOR });
    assert.equal(answer.isError, false, `${JSON.stringify(view)}: answered`);
    assert.ok(answer.text.includes(cut(ATTRIBUTE)), `${JSON.stringify(view)}: the attribute's name, cut`);
    assert.ok(!answer.text.includes(ATTRIBUTE), `${JSON.stringify(view)}: never whole`);
    assert.ok(answer.text.endsWith(`\n${NO_MORE}`), `${JSON.stringify(view)}: the note sends to no view`);
  }
});

/** show's view of a process named `name` */
const processNamed = (name: string): EngineSeen =>
  ({ view: { kind: "model", processes: [{ name, nodes: [] }] } }) as EngineSeen;

test("a short name passes as it is, without the pointer; a long one is cut where the engine quotes it", () => {
  assert.deepEqual(cutLongNames('process p "Short"', processNamed("Short")), { text: 'process p "Short"', cut: false });
  const long = `a "quoted" ${"x".repeat(200)}`;
  const cut = cutLongNames(`process p "a \\"quoted\\" ${"x".repeat(200)}" executable`, processNamed(long));
  assert.ok(cut.cut);
  assert.match(cut.text, /^process p "a \\"quoted\\" x+…" executable$/);
});

/** show's view of one node with the engine's `props` */
const nodeWith = (props: Record<string, unknown>): EngineSeen =>
  ({ view: { kind: "model", processes: [{ nodes: [{ id: "Task_1", props }] }] } }) as EngineSeen;

test("a property the engine shows longer than the cap is cut where the engine writes it; a short one stays", () => {
  const script = `= ${"a + ".repeat(60)}b`;
  const groups = ["sales", "x".repeat(200)];
  const seen = nodeWith({ job: "pay", script, candidateGroups: groups, isForCompensation: true });
  const line = `  task Task_1 "T" [job=pay, script=${script}, candidateGroups=${groups.join(", ")}, isForCompensation=true]`;
  const result = cutLongProps(line, seen);
  assert.equal(result.cut, true);
  assert.equal(
    result.text,
    `  task Task_1 "T" [job=pay, script=${cut(script)}, candidateGroups=${cut(groups.join(", "))}, isForCompensation=true]`,
  );
  assert.deepEqual(cutLongProps(line, nodeWith({ job: "pay" })), { text: line, cut: false }, "no long property");
  // view element shows a property whole
  const element = { view: { kind: "element", attrs: { job: script }, extensions: [] } } as EngineSeen;
  assert.deepEqual(cutLongProps(`attrs: job=${script}`, element), { text: `attrs: job=${script}`, cut: false });
});
