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
import { cut } from "../src/domain/outline/budget.ts";
import { ITEM_TEXT_CAP } from "../src/domain/outline/types.ts";
import { canary, canaryFragments } from "./fixtures.ts";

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
    withoutVendorValues(text, seen).text,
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
  assert.equal(withoutVendorValues(text, seen).text, "  task Task_1 [x:long]");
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
  assert.equal(
    withoutVendorValues(text, seen).text,
    '  task Task_1 "Check" [x:note, x:prop, zeebe:input x2, io, x:tree]',
  );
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
    withoutVendorValues(text, seen).text,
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
    withoutVendorValues(text, seen).text,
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
    withoutVendorValues(text, seen).text,
    ['process v "V"', VENDOR_LINE_LEFT_OUT, '  endEvent End "Done"'].join("\n"),
  );
});

test("a vendor attribute's name and an extension element's type are cut at ITEM_TEXT_CAP in every view", () => {
  // a file can name an attribute or an extension element with any text: 130 characters, then a canary
  const k: string[] = [];
  const long = (prefix: string): string => {
    k.push(canary());
    return `x:${prefix}${prefix.repeat(130)}${k[k.length - 1]}`;
  };
  const [attr, ext, only, group, key, child] = ["a", "e", "o", "g", "k", "c"].map(long) as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const short = (name: string): string => cut(name, ITEM_TEXT_CAP);
  const results = [
    // overview: an attribute and an extension element on one node, an extension element alone on another
    withoutVendorValues(
      [
        'process v "V" non-executable',
        `  startEvent Start [ext: ${only}] -> Task_1 (Flow_1)`,
        `  task Task_1 "Check" [${attr}=v, ext: ${ext} x2, x:prop] -> End (Flow_2)`,
      ].join("\n"),
      model([
        node({ id: "Start", extensionElements: [only] }),
        node({ attrs: { [attr]: "v" }, extensionElements: [ext, ext, "x:prop"] }),
      ]),
    ),
    // around: the implementation's attribute, an extension item with its values, a grouped one
    withoutVendorValues(
      `  task Task_1 "Check" [${attr}=v, ${ext} value=P, ${group} x2]`,
      model([node({ impl: { attrs: { [attr]: "v" }, ext: [`${ext} value=P`, `${group} x2`] } })]),
    ),
    // element: the attributes line and an extension line with an attribute and a child
    withoutVendorValues(
      [
        'task Task_1 "Check"',
        `attrs: isExecutable=false ${attr}=v`,
        `ext 0: ${ext} ${key}=1`,
        "state: 0 errors, 0 warnings",
      ].join("\n"),
      {
        view: {
          kind: "element",
          attrs: { isExecutable: false, [attr]: "v" },
          extensions: [{ type: ext, attrs: { [key]: "1" }, children: [{ type: child, attrs: {} }], index: 0 }],
        },
      },
    ),
    // find: a hit on a vendor value, a hit on an extension element's attribute
    withoutVendorValues(`task A (in v) [${attr}=v]\ntask B (in v) [${ext} value=P]`, {
      hits: [{ match: `${attr}=v` }, { match: `${ext} value=P` }],
    }),
  ];
  const expected = [
    [
      'process v "V" non-executable',
      `  startEvent Start [ext: ${short(only)}] -> Task_1 (Flow_1)`,
      `  task Task_1 "Check" [${short(attr)}, ext: ${short(ext)} x2, x:prop] -> End (Flow_2)`,
    ].join("\n"),
    `  task Task_1 "Check" [${short(attr)}, ${short(ext)}, ${short(group)} x2]`,
    [
      'task Task_1 "Check"',
      `attrs: isExecutable=false ${short(attr)}`,
      `ext 0: ${short(ext)} (attributes ${short(key)}; children ${short(child)})`,
      "state: 0 errors, 0 warnings",
    ].join("\n"),
    `task A (in v) [${short(attr)}]\ntask B (in v) [${short(ext)}]`,
  ];
  for (const [i, result] of results.entries()) {
    // compared without a diff, which would print the canaries
    assert.ok(result.text === expected[i], `view ${i}: every vendor name cut`);
    assert.equal(result.cut, true, `view ${i}: says it cut`);
    for (const [n, c] of k.entries()) {
      assert.ok(!canaryFragments(c).some((f) => result.text.includes(f)), `view ${i}: canary #${n} past the cut`);
    }
  }
  // a short name is no cut
  assert.equal(withoutVendorValues("  task Task_1 [x:long]", model([node({ attrs: { "x:long": "v" } })])).cut, false);
});

test("without what the engine saw, the text passes as it is", () => {
  assert.deepEqual(withoutVendorValues("process v", undefined), { text: "process v", cut: false });
});
