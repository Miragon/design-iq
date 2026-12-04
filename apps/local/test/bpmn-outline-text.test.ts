/**
 * Free text in a BPMN outline (src/domain/bpmn-names.ts,
 * docs/local-designiq-design.md#outline-budget): every view but element cuts a
 * name or a text annotation's text to ITEM_TEXT_CAP characters and ends in a line
 * that points to view element; view element shows it whole. Over stdio, through
 * the real engine.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { cutLongNames } from "../src/domain/bpmn-names.ts";
import type { EngineSeen } from "../src/domain/bpmn-vendor.ts";
import { CUT_NOTE } from "../src/domain/outline/budget.ts";
import { ITEM_TEXT_CAP } from "../src/domain/outline/types.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";
import { Session } from "./mcp-session.ts";

const PATH = "processes/long.bpmn";
const words = (n: number, from = 0): string => Array.from({ length: n }, (_, i) => `word${from + i}`).join(" ");
/** a task name and a two-line annotation text, each far over the cap */
const NAME = `Check ${words(60)}`;
const NOTE = `${words(40, 100)}\n${words(40, 200)}`;

let session: Session;

before(async () => {
  const xml = bpmnProcess("long", "Long")
    .replace('name="Check order"', `name="${NAME}"`)
    .replace(
      "</bpmn:process>",
      `  <bpmn:textAnnotation id="Note_1"><bpmn:text>${NOTE}</bpmn:text></bpmn:textAnnotation>\n  </bpmn:process>`,
    );
  const root = makeRepo({ [PATH]: xml });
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
    assert.ok(text.endsWith(CUT_NOTE), `${label}: the last line points to view element`);
  }
  const find = await outline({ kind: "find", text: "word120" });
  assert.match(find, /^textAnnotation Note_1 "word100 word101 [^"\n]*…" \(in long\)$/m, "the hit stays one line");
});

test("view element shows the name whole", async () => {
  const text = await outline({ kind: "element", id: "Task_1" });
  assert.ok(text.includes(NAME), "the whole name");
  assert.ok(!text.includes(CUT_NOTE));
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
