/**
 * designIQ local's empty card (docs/local-designiq-design.md "Widget changes"
 * 9): what counts as empty per engine (engines/empty.ts over the shapes
 * bpmn-js and dmn-js hand out; the Miragon renderers' element list is in
 * widget-engines.test.ts, the real engines on create_model's starter texts in
 * test/browser/widget-empty.browser.test.ts), the card's copy, and when the
 * lifecycle shows it and takes it away.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { templateFor } from "@designiq/notations/templates";

import { emptyCopy } from "../src/mcp-app/core/feedback.ts";
import { createWidgetLifecycle, type LifecycleDeps } from "../src/mcp-app/core/lifecycle.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import { bpmnIsEmpty, dmnIsEmpty, miragonTextIsEmpty } from "../src/mcp-app/engines/empty.ts";
import { fakeApp, fakeChrome, fakeClaim, type FakeEngine, fakeEngine, fakeMounts, TIMING } from "./fakes.ts";

// ── BPMN: the element registry ──────────────────────────────────────────────

const root = { id: "Process_1", type: "bpmn:Process", businessObject: {} };
const start = (
  o: { name?: string; eventDefinitions?: unknown[]; incoming?: unknown[]; outgoing?: unknown[] } = {},
) => ({
  id: "startEvent_start",
  type: "bpmn:StartEvent",
  parent: root,
  incoming: o.incoming ?? [],
  outgoing: o.outgoing ?? [],
  businessObject: { ...(o.name !== undefined ? { name: o.name } : {}), eventDefinitions: o.eventDefinitions ?? [] },
});

test("BPMN: create_model's starter (one unnamed none start event) is empty; any element the user added is not", () => {
  assert.equal(bpmnIsEmpty([root, start()]), true, "the starter");
  assert.equal(bpmnIsEmpty([root, start({ name: "  " })]), true, "a blank name is no name");
  assert.equal(bpmnIsEmpty([root, start({ name: "Order received" })]), false, "a named start event");
  assert.equal(bpmnIsEmpty([root, start({ eventDefinitions: [{ $type: "bpmn:TimerEventDefinition" }] })]), false);
  const task = { id: "Task_1", type: "bpmn:Task", parent: root, incoming: [], outgoing: [], businessObject: {} };
  assert.equal(bpmnIsEmpty([root, start(), task]), false, "a second element");
  assert.equal(bpmnIsEmpty([root, start({ outgoing: [{}] })]), false, "a flow");
  const sticky = { id: "Sticky_1", type: "sticky:Note", parent: root, businessObject: {} };
  assert.equal(bpmnIsEmpty([root, start(), sticky]), false, "a sticky note");
  const pool = { id: "Participant_1", type: "bpmn:Participant", parent: root, businessObject: {} };
  assert.equal(bpmnIsEmpty([root, pool]), false, "a pool instead of the start event");
  // an external label is its event's, never an element of its own
  const label = { id: "startEvent_start_label", type: "label", parent: root, labelTarget: start(), businessObject: {} };
  assert.equal(bpmnIsEmpty([root, start(), label]), true);
  // nothing at all is not what create_model writes: its hint names the start event
  assert.equal(bpmnIsEmpty([root]), false);
});

// ── DMN: the definitions ────────────────────────────────────────────────────

const table = (
  o: { rules?: number; inputText?: string; inputLabel?: string; outputName?: string; inputs?: number } = {},
) => ({
  $type: "dmn:DecisionTable",
  input: Array.from({ length: o.inputs ?? 1 }, () => ({
    ...(o.inputLabel !== undefined ? { label: o.inputLabel } : {}),
    inputExpression: { text: o.inputText ?? "" },
  })),
  output: [{ ...(o.outputName !== undefined ? { name: o.outputName } : {}) }],
  rule: Array.from({ length: o.rules ?? 0 }, () => ({})),
});
const defs = (logic: { $type: string }, more: { drg?: Array<{ $type: string }>; artifact?: object[] } = {}) => ({
  drgElement: [{ $type: "dmn:Decision", name: "Credit limit", decisionLogic: logic }, ...(more.drg ?? [])],
  ...(more.artifact ? { artifact: more.artifact } : {}),
});

test("DMN: create_model's starter (one decision, an empty table, no rules) is empty; a rule, a column, a name, an element is not", () => {
  assert.equal(dmnIsEmpty(defs(table())), true, "the starter");
  assert.equal(dmnIsEmpty(defs(table({ rules: 1 }))), false, "a rule");
  assert.equal(dmnIsEmpty(defs(table({ inputText: "amount" }))), false, "an input expression");
  assert.equal(dmnIsEmpty(defs(table({ inputLabel: "Amount" }))), false, "an input label");
  assert.equal(dmnIsEmpty(defs(table({ outputName: "limit" }))), false, "an output name");
  assert.equal(dmnIsEmpty(defs(table({ inputs: 2 }))), false, "a second input column");
  assert.equal(dmnIsEmpty(defs(table(), { drg: [{ $type: "dmn:InputData" }] })), false, "an input data element");
  assert.equal(dmnIsEmpty(defs(table(), { artifact: [{ $type: "dmn:TextAnnotation" }] })), false, "an annotation");
  assert.equal(dmnIsEmpty(defs({ $type: "dmn:LiteralExpression" })), false, "a literal expression");
  assert.equal(dmnIsEmpty(undefined), false, "nothing imported");
});

// ── the five Miragon notations: the text the renderer exports ─────────────────

test("Miragon: a text that holds only its title is empty; a note, an attitude, a drawing, any entry is not", () => {
  for (const notation of ["wardley", "event-storming", "team-topology", "context-map", "value-chain"]) {
    assert.equal(
      miragonTextIsEmpty(templateFor(notation, "new-model", "New model")!),
      true,
      `${notation}: the starter`,
    );
  }
  assert.equal(miragonTextIsEmpty("title Tea shop\r\n\r\n"), true, "CRLF and blank lines");
  // what the renderers' element surfaces leave out: Wardley's notes and attitudes, Event Storming's notes and lines
  for (const line of [
    "note Ask finance first [0.5, 0.5]",
    "pioneers [0.9, 0.1, 0.7, 0.3]",
    "line [[100,100],[200,150],[180,240]] (dashed)",
    "component Tea [0.5, 0.5]",
    "size [1200, 800]",
  ]) {
    assert.equal(miragonTextIsEmpty(`title New model\n${line}\n`), false, line);
  }
  assert.equal(miragonTextIsEmpty("note Ask finance first [0.5, 0.5]\n"), false, "no title, one note");
  const tt = JSON.parse(templateFor("team-topology", "t", "Teams")!) as Record<string, unknown[]>;
  assert.equal(miragonTextIsEmpty(JSON.stringify({ ...tt, annotations: [] })), true, "an empty list is still empty");
  assert.equal(
    miragonTextIsEmpty(JSON.stringify({ ...tt, annotations: [{ id: "a1", text: "Ask platform" }] })),
    false,
    "an annotation",
  );
  assert.equal(miragonTextIsEmpty(JSON.stringify({ ...tt, nodes: [{ id: "team" }] })), false, "a team");
  for (const odd of ["", "   ", "{ not json", "[]", "null"])
    assert.equal(miragonTextIsEmpty(odd), false, JSON.stringify(odd));
});

// ── the copy ────────────────────────────────────────────────────────────────

test("the empty card's copy: the noun, and how this engine adds the first element", () => {
  assert.deepEqual(emptyCopy("process", "bpmn"), {
    title: "This process is empty",
    hint: "Click the start event to add the next step, or pick a shape from the palette.",
  });
  assert.deepEqual(emptyCopy("decision", "dmn"), {
    title: "This decision is empty",
    hint: "Name the input and the output in the table head, then click the + at the left of the table to add the first rule.",
  });
  assert.deepEqual(emptyCopy("Wardley Map", "miragon"), {
    title: "This Wardley Map is empty",
    hint: "Pick a tool from the palette to start.",
  });
});

// ── the lifecycle ───────────────────────────────────────────────────────────

function setup(o: { emptyCard?: boolean; empty?: () => boolean; readonly?: boolean } = {}) {
  const f = fakeApp();
  const engine: FakeEngine = fakeEngine({ editable: !o.readonly });
  if (o.empty) engine.isEmpty = o.empty;
  const chrome = fakeChrome();
  f.reply("get_model_content", (args) => ({ repo: "r", path: args.path, content: "text", baseVersion: "b1" }));
  f.reply("save_model_content", (args) => ({ ok: true, path: args.path, baseVersion: "b2", warnings: [] }));
  const ports = widgetPorts(f.app, { readonly: false, local: true }, { notation: () => "wardley" });
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: o.readonly ?? false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    bridge: ports.bridge,
    claim: fakeClaim().claim,
    chrome: chrome.port,
    timing: { ...TIMING, autosaveMs: 10_000 },
    ...(o.emptyCard !== undefined ? { emptyCard: o.emptyCard } : {}),
  };
  return { lc: createWidgetLifecycle(deps), engine, chrome };
}

test("the empty card shows once an empty model landed, and goes away with the first edit", async () => {
  const { lc, engine, chrome } = setup({ emptyCard: true, empty: () => true });
  await lc.load({ path: "maps/new.owm" });
  assert.deepEqual(chrome.empties, [true]);
  engine.fire.dirty();
  assert.deepEqual(chrome.empties, [true, false], "the first edit takes it away");
  engine.fire.dirty();
  assert.deepEqual(chrome.empties, [true, false], "once");
  // the widget's teardown saves the edits: the autosave timer would keep the file's process alive
  await lc.flushNow();
});

test("no empty card: a model with elements, an engine that cannot tell, the Live Host, a viewer", async () => {
  for (const o of [
    { emptyCard: true, empty: () => false },
    { emptyCard: true },
    { emptyCard: true, empty: () => assert.fail("never asked") as boolean, readonly: true },
    { empty: () => true },
    { emptyCard: false, empty: () => true },
  ]) {
    const { lc, chrome } = setup(o);
    await lc.load({ path: "maps/one.owm" });
    assert.deepEqual(chrome.empties, [], JSON.stringify(o));
  }
  const throws = setup({ emptyCard: true, empty: () => assert.fail("the engine cannot tell") as boolean });
  await throws.lc.load({ path: "maps/one.owm" });
  assert.deepEqual(throws.chrome.empties, [], "an engine that throws counts as not empty");
});

test("the next load takes the card away before it reads; the model it lands decides again", async () => {
  let empty = true;
  const { lc, chrome } = setup({ emptyCard: true, empty: () => empty });
  await lc.load({ path: "maps/new.owm" });
  empty = false;
  await lc.load({ path: "maps/one.owm" });
  assert.deepEqual(chrome.empties, [true, false]);
  empty = true;
  await lc.load({ path: "maps/new.owm" });
  assert.deepEqual(chrome.empties, [true, false, true]);
});
