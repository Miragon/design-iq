/**
 * A BPMN element's vendor attributes and extension elements in get_outline
 * (src/domain/bpmn-vendor.ts): by name, never their values or bodies, in every view
 * of the engine's outline, and a line that would still show a value is left out.
 * The engine's text here is as bpmn-cli words it; the canary sweep runs the same
 * through the real engine.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type EngineSeen, VENDOR_LINE_LEFT_OUT, withoutVendorValues } from "../src/domain/bpmn-vendor.ts";

const node = (extra: object = {}): object => ({ id: "Task_1", outgoing: [], ...extra });
/** show's view of one process holding `nodes` */
const model = (nodes: object[], process: object = {}): EngineSeen =>
  ({ view: { kind: "model", processes: [{ nodes, ...process }] } }) as EngineSeen;

test("overview: a vendor value with spaces or commas, a slot's attribute, a flow's and the process's, by name", () => {
  const seen = model(
    [
      node({
        attrs: { "x:note": "a, b [c]", "condition.x:res": "R1" },
        extensionElements: ["x:prop", "x:prop", "x:flag"],
        outgoing: [{ id: "Flow_2", attrs: { "x:f": "FV" } }],
      }),
    ],
    { attrs: { "x:proc": "PV" } },
  );
  const text = [
    'process v "V" non-executable [x:proc=PV]',
    '  task Task_1 "Check" [lane=Lane_1, job=pay, x:note="a, b [c]", condition.x:res=R1, ext: x:prop x2, x:flag, doc: "Checks"] -> End (Flow_2 [x:f=FV])',
  ].join("\n");
  assert.equal(
    withoutVendorValues(text, seen),
    [
      'process v "V" non-executable [x:proc]',
      '  task Task_1 "Check" [lane=Lane_1, job=pay, x:note, condition.x:res, ext: x:prop x2, x:flag, doc: "Checks"] -> End (Flow_2 [x:f])',
    ].join("\n"),
  );
});

test("overview: a long value is cut and quoted as the engine does, and still matched", () => {
  const long = "v".repeat(70);
  const seen = model([node({ attrs: { "x:long": long } })]);
  const text = `  task Task_1 [x:long="${"v".repeat(57)}..."]`;
  assert.equal(withoutVendorValues(text, seen), "  task Task_1 [x:long]");
});

test("around: the implementation's attributes and extension items by name, grouped ones as they are", () => {
  const seen = model([
    node({
      impl: {
        attrs: { "x:note": "NV" },
        ext: ["x:prop value=P1 body=B1", "zeebe:input x2", "io: in a, b; out c", "x:tree: k1, k2"],
      },
    }),
  ]);
  const text =
    '  task Task_1 "Check" [x:note=NV, x:prop value=P1 body=B1, zeebe:input x2, io: in a, b; out c, x:tree: k1, k2]';
  assert.equal(withoutVendorValues(text, seen), '  task Task_1 "Check" [x:note, x:prop, zeebe:input x2, io, x:tree]');
});

test("element: vendor attributes by name, BPMN's own with their values, extension lines by type", () => {
  const seen: EngineSeen = {
    view: {
      kind: "element" as const,
      attrs: { isExecutable: false, calledElement: "sub process", "x:note": "NV", "definition.x:t": "TV" },
      extensions: [
        { type: "x:prop", attrs: { value: "P" }, body: "line one\nline two", index: 0 },
        { type: "zeebe:ioMapping", attrs: {}, children: [{ type: "zeebe:input", attrs: { source: "=s" } }], index: 1 },
        { type: "x:flag", attrs: {}, index: 0, slot: "definition" },
      ],
    },
  };
  const text = [
    'task Task_1 "Check"',
    "in: v",
    'attrs: isExecutable=false calledElement="sub process" x:note=NV definition.x:t=TV',
    'ext 0: x:prop value="P" body:',
    "         | line one",
    "         | line two",
    "ext 1: zeebe:ioMapping  in a==s",
    "ext definition.0: x:flag",
    "state: 0 errors, 0 warnings",
  ].join("\n");
  assert.equal(
    withoutVendorValues(text, seen),
    [
      'task Task_1 "Check"',
      "in: v",
      'attrs: isExecutable=false calledElement="sub process" x:note definition.x:t',
      "ext 0: x:prop (attributes value; a body)",
      "ext 1: zeebe:ioMapping (children zeebe:input)",
      "ext definition.0: x:flag",
      "state: 0 errors, 0 warnings",
    ].join("\n"),
  );
});

test("find: a hit on a vendor value names the attribute or the extension element, a decision link stays", () => {
  const seen = {
    hits: [
      { match: "x:note=NV" },
      { match: "x:prop value=P" },
      { match: "x:prop B=ody text" },
      { match: "calledDecision=d" },
    ],
  };
  const text = [
    "task A (in v) [x:note=NV]",
    "task B (in v) [x:prop value=P]",
    "task C (in v) [x:prop B=ody text]",
    "businessRuleTask D (in v) [calledDecision=d]",
  ].join("\n");
  assert.equal(
    withoutVendorValues(text, seen),
    [
      "task A (in v) [x:note]",
      "task B (in v) [x:prop]",
      "task C (in v) [x:prop]",
      "businessRuleTask D (in v) [calledDecision=d]",
    ].join("\n"),
  );
});

test("a line that still gives a vendor attribute a value (an engine that words it otherwise) is left out whole", () => {
  const seen = model([node({ attrs: { "x:note": "a b" } })]);
  const text = ['process v "V"', `  task Task_1 "Check" [x:note='a b']`, '  endEvent End "Done"'].join("\n");
  assert.equal(
    withoutVendorValues(text, seen),
    ['process v "V"', VENDOR_LINE_LEFT_OUT, '  endEvent End "Done"'].join("\n"),
  );
});

test("without what the engine saw, the text passes as it is", () => {
  assert.equal(withoutVendorValues("process v", undefined), "process v");
});
