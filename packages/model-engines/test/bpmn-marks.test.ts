/**
 * The elements a BPMN change marks for whoever has the diagram open (src/bpmn/marks.ts),
 * told through ChangeOptions.onMarks: on the real engine, by the ids the file holds after
 * the call (a saved change's new ones, a dry run's old ones), and by hand for what the
 * engine's reports could be read wrong from.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf, type PutOutcome } from "@designiq/content-core";

import { type MarkedEdit, proposedMarks, savedMarks } from "../src/bpmn/marks.ts";
import type { BpmnEditIo, BpmnEditResult, ChangeOptions } from "../src/index.ts";
import { editProcess, layoutProcess } from "../src/node.ts";

const PATH = "processes/order-to-cash.bpmn";
const EXAMPLE = readFileSync(join(import.meta.dirname, "fixtures", "bpmn-edit", "order-to-cash.bpmn"), "utf8");

function memoryIo(text: string, coEdit?: (text: string) => string): BpmnEditIo & { doc: () => string } {
  let doc = text;
  let first = true;
  return {
    doc: () => doc,
    read: async (path) => ({ path, content: doc, baseVersion: baseVersionOf(doc) }),
    async write(path, body) {
      if (first && coEdit) doc = coEdit(doc);
      first = false;
      const baseVersion = baseVersionOf(doc);
      if (body.baseVersion !== baseVersion) {
        const conflict = { error: "changed", code: "content/conflict", path, currentContent: doc, currentXml: doc };
        return { ok: false, conflict: { ...conflict, baseVersion } } as PutOutcome;
      }
      const previous = doc;
      doc = body.content;
      return { ok: true, result: { path, baseVersion: baseVersionOf(doc), warnings: [] }, previous, next: doc };
    },
    check: async () => ({ ok: true as const, warnings: [] }),
    modelIds: async () => undefined,
  };
}

async function edit(
  ops: unknown,
  options: ChangeOptions = {},
  io = memoryIo(EXAMPLE),
): Promise<{ marks: (readonly string[])[]; out: BpmnEditResult; doc: string }> {
  const marks: (readonly string[])[] = [];
  const out = await editProcess(io, PATH, ops, { ...options, onMarks: (ids) => marks.push(ids) });
  assert.ok(out.ok, "the change goes through");
  return { marks, out, doc: io.doc() };
}

/** the ids of one call that took one attempt */
async function marksOf(ops: unknown, options: ChangeOptions = {}): Promise<readonly string[]> {
  const { marks } = await edit(ops, options);
  assert.equal(marks.length, 1, "told once per attempt");
  return marks[0]!;
}

const ADD = [
  {
    op: "add",
    kind: "userTask",
    id: "Task_pack",
    name: "Pack order",
    after: "Task_fulfill_order",
    before: "CallActivity_invoice_handling",
  },
];
const RENAME = [{ op: "set", id: "Task_fulfill_order", set: { name: "Ship order" } }];
const RENAME_ID = [{ op: "set", id: "Task_check_credit", set: { id: "Task_check_limit" } }];
const REMOVE = [{ op: "remove", ids: ["Task_handle_inquiry"], bridge: "all" }];

test("a new name marks its element, saved and as a dry run", async () => {
  assert.deepEqual(await marksOf(RENAME), ["Task_fulfill_order"]);
  assert.deepEqual(await marksOf(RENAME, { dryRun: true }), ["Task_fulfill_order"]);
});

test("a saved step is marked first; a dry run marks nothing that is not in the file yet", async () => {
  const saved = await marksOf(ADD);
  assert.equal(saved[0], "Task_pack");
  const proposed = await marksOf(ADD, { dryRun: true });
  assert.ok(!proposed.includes("Task_pack"), "not drawn yet");
  assert.ok(
    proposed.every((id) => EXAMPLE.includes(`bpmnElement="${id}"`)),
    "only what the file draws",
  );
});

test("a new id: the new one once saved, the one the file has in a dry run", async () => {
  const saved = await marksOf(RENAME_ID);
  assert.ok(saved.includes("Task_check_limit") && !saved.includes("Task_check_credit"));
  const proposed = await marksOf(RENAME_ID, { dryRun: true });
  assert.ok(proposed.includes("Task_check_credit") && !proposed.includes("Task_check_limit"));
});

test("a removal: the element in a dry run, never its lane; saved, only what is left", async () => {
  const proposed = await marksOf(REMOVE, { dryRun: true });
  assert.ok(proposed.includes("Task_handle_inquiry"));
  assert.ok(!proposed.some((id) => id.startsWith("Lane_")), "its lane only lost a member");
  const { marks, doc } = await edit(REMOVE);
  assert.ok(!marks[0]!.includes("Task_handle_inquiry"));
  assert.ok(marks[0]!.every((id) => doc.includes(`bpmnElement="${id}"`)));
});

const isLarge = (id: string): boolean => /^(?:Lane|Participant)_/.test(id);

test("a change to the drawing only marks what it drew anew, pools and lanes last", async () => {
  const sub = "EventSubProcess_customer_support";
  for (const request of [{ mode: "redraw" as const }, { mode: "redraw" as const, collapse: [sub] }]) {
    for (const dryRun of [false, true]) {
      const marks: (readonly string[])[] = [];
      const onMarks = (ids: readonly string[]): void => void marks.push(ids);
      const out = await layoutProcess(memoryIo(EXAMPLE), PATH, request, { dryRun, onMarks });
      assert.ok(out.ok && !out.unchanged);
      const ids = marks[0]!;
      assert.ok(ids.length > 20, `${ids.length} elements`);
      assert.ok(ids.includes(sub) && ids.includes("Task_check_credit"));
      const large = ids.findIndex(isLarge);
      assert.ok(large > 0 && ids.slice(large).every(isLarge));
    }
  }
  assert.deepEqual(await marksOf([{ op: "set", id: sub, set: { expanded: false } }]), [sub]);
});

test("a batch that changes the model and the drawing marks both, a layout after it only the model's", async () => {
  const color = { op: "color", ids: ["Task_reject_order"], color: "red" };
  assert.deepEqual(await marksOf([...RENAME, color]), ["Task_fulfill_order", "Task_reject_order"]);
  assert.deepEqual(await marksOf([...RENAME, color], { dryRun: true }), ["Task_fulfill_order", "Task_reject_order"]);
  const process = { op: "set", id: "order-to-cash", set: { name: "Order to cash, new" } };
  assert.deepEqual(await marksOf([process, color]), ["Task_reject_order"], "a process has no shape");
  assert.deepEqual(await marksOf([...RENAME, { op: "layout" }]), ["Task_fulfill_order"]);
  const renamed = await marksOf([...RENAME_ID, { ...color, ids: ["Task_check_limit"] }], { dryRun: true });
  assert.ok(renamed.includes("Task_check_credit") && !renamed.includes("Task_check_limit"));
});

test("a dry run in which one element takes the id of another marks both by the ids in the file", async () => {
  const taken = { op: "set", id: "Task_validate_order", set: { id: "Task_handle_inquiry" } };
  const removed = await marksOf([...REMOVE, taken], { dryRun: true });
  assert.ok(removed.includes("Task_validate_order") && removed.includes("Task_handle_inquiry"));
  const free = { op: "set", id: "Task_validate_order", set: { id: "Task_vv" } };
  const chain = { op: "set", id: "Task_check_credit", set: { id: "Task_validate_order" } };
  const chained = await marksOf([free, chain], { dryRun: true });
  assert.ok(chained.includes("Task_validate_order") && chained.includes("Task_check_credit"));
});

test("an attempt repeated on a co-editor's text tells its own marks last", async () => {
  const io = memoryIo(EXAMPLE, (text) => text.replaceAll("Flow_to_invoice", "Flow_to_invoicing"));
  const { marks, out } = await edit(ADD, {}, io);
  assert.equal(out.ok && out.attempts, 2);
  assert.equal(marks.length, 2);
  assert.ok(marks[0]!.includes("Flow_to_invoice") && !marks[0]!.includes("Flow_to_invoicing"));
  assert.ok(marks[1]!.includes("Flow_to_invoicing") && !marks[1]!.includes("Flow_to_invoice"));
});

test("the marks are beside the result, never in it", async () => {
  const plain = await editProcess(memoryIo(EXAMPLE), PATH, RENAME);
  const { out } = await edit(RENAME);
  assert.deepEqual(out, plain);
});

// ── the engine's reports, by hand ──

const NONE: MarkedEdit = { created: [], changed: [], removed: [], renamed: [], format: [] };
const drawing = (...ids: string[]): string =>
  ids.map((id) => `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"/>`).join("");
const change = (id: string, detail?: string, kind = "task"): MarkedEdit["changed"][number] =>
  ({ id, kind, ...(detail === undefined ? {} : { detail }) }) as MarkedEdit["changed"][number];

test("every spelling of the drawing is read, and a plane is no mark", () => {
  const text =
    `<bpmndi:BPMNPlane id="p" bpmnElement="Process_1"><di:BPMNShape id='a' bpmnElement='A'/>` +
    `<BPMNEdge bpmnElement = "B"\n id="b"></BPMNEdge><x:BPMNShape id="c"\n  isHorizontal="true"\n  bpmnElement="C">`;
  const edit = { ...NONE, changed: ["Process_1", "A", "B", "C", "D"].map((id) => change(id)) };
  assert.deepEqual(savedMarks(edit, text), ["A", "B", "C"]);
});

test("one element changed twice is marked once; a lane that also got a new name is marked", () => {
  const lane = [change("L", "member A removed", "lane"), change("L", "name=OM", "lane")];
  const edit = { ...NONE, created: [change("A")], changed: [change("A", "name=x"), ...lane] };
  assert.deepEqual(savedMarks(edit, drawing("A", "L")), ["A", "L"]);
  assert.deepEqual(savedMarks({ ...NONE, changed: lane.slice(0, 1) }, drawing("L")), []);
});

test("a name that reads like a new id's report leads nowhere", () => {
  // the element named so is drawn itself, so it was not renamed
  const named = { ...NONE, changed: [change("A", 'name="(renamed from B)"')] };
  assert.deepEqual(proposedMarks(named, drawing("A", "B")), ["A"]);
  // a new element with such a name is not drawn, nor is what it names
  const unknown = { ...NONE, changed: [change("New", "renamed from Gone")] };
  assert.deepEqual(proposedMarks(unknown, drawing("A", "B")), []);
});

test("a flow the engine renamed with its ends, and an id renamed twice, are marked by the id in the file", () => {
  const flow = change("flow_a_c", "a -> c (was a -> b) (renamed from flow_a_b: its id named its old ends)");
  assert.deepEqual(proposedMarks({ ...NONE, changed: [flow] }, drawing("flow_a_b")), ["flow_a_b"]);
  const twice = [change("Y", "renamed from X"), change("Z", "renamed from Y")];
  assert.deepEqual(proposedMarks({ ...NONE, changed: twice }, drawing("X")), ["X"]);
  const listed = { ...NONE, renamed: [{ from: "X", to: "Y" }] as MarkedEdit["renamed"], changed: [change("Y")] };
  assert.deepEqual(proposedMarks(listed, drawing("X")), ["X"]);
});

test("the drawing is read in linear time, unclosed tags included", () => {
  const text = `<bpmndi:BPMNShape ${'bpmnElement ="'.repeat(200_000)}${"<bpmndi:BPMNShape ".repeat(200_000)}`;
  const started = performance.now();
  savedMarks({ ...NONE, changed: [change("A")] }, text);
  assert.ok(performance.now() - started < 2_000, "no quadratic scan");
});
