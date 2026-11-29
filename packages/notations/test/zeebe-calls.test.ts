/**
 * A Camunda 8 call activity names the process it calls in its extension
 * elements, `<zeebe:calledElement processId="x"/>`, not in the calledElement
 * attribute of BPMN 2.0 and Camunda 7 (review M12). Every reader of a call
 * follows it, as every reader of a decision follows `<zeebe:calledDecision>`:
 * the process view (get_process, which_processes_use), the references
 * (validator, impact, repo index) and a rename's retarget.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { deriveProcess } from "../derive.ts";
import { calledElementOf, extractModelGraph, type ModelGraph, ZEEBE_CALLED_ELEMENT } from "../extract.ts";
import { refsOf } from "../refs.ts";
import { retargetRefs } from "../retarget.ts";

const C8 = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:zeebe="http://camunda.org/schema/zeebe/1.0">
  <bpmn:process id="order" isExecutable="true">
    <bpmn:callActivity id="Call_invoice" name="Handle invoice">
      <bpmn:extensionElements>
        <zeebe:calledElement processId="invoice-handling" propagateAllChildVariables="false" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:callActivity id="Call_c7" calledElement="shipping" />
    <bpmn:callActivity id="Call_none" />
    <bpmn:businessRuleTask id="Rule_credit">
      <bpmn:extensionElements><zeebe:calledDecision decisionId="credit-check" resultVariable="r" /></bpmn:extensionElements>
    </bpmn:businessRuleTask>
  </bpmn:process>
</bpmn:definitions>`;

const graph = (xml: string): ModelGraph => extractModelGraph("bpmn", xml) as ModelGraph;

test("a Camunda 8 call is a call: the graph, the process view and the references carry it", () => {
  const nodes = new Map(graph(C8).nodes.map((n) => [n.id, n]));
  assert.deepEqual(nodes.get("Call_invoice")?.extra, {
    calledElement: "invoice-handling",
    calledVia: ZEEBE_CALLED_ELEMENT,
  });
  assert.deepEqual(nodes.get("Call_c7")?.extra, { calledElement: "shipping" }, "the attribute names no spelling");
  assert.deepEqual(nodes.get("Call_none")?.extra, {});

  const view = deriveProcess(graph(C8));
  assert.deepEqual(
    view.calls.map((c) => [c.id, c.calledElement]),
    [
      ["Call_invoice", "invoice-handling"],
      ["Call_c7", "shipping"],
    ],
  );
  assert.equal(view.steps.find((s) => s.id === "Call_invoice")?.calls, "invoice-handling");

  assert.deepEqual(
    refsOf(graph(C8)).map((r) => [r.fromElement, r.rel, r.to.id, r.via]),
    [
      ["Call_invoice", "calls", "invoice-handling", ZEEBE_CALLED_ELEMENT],
      ["Call_c7", "calls", "shipping", undefined],
      ["Rule_credit", "decides", "credit-check", undefined],
    ],
  );
});

test("calledElementOf: the attribute wins, blanks name nothing, the processId is trimmed", () => {
  assert.deepEqual(calledElementOf({ "@_calledElement": "a" }), { ref: "a" });
  assert.deepEqual(calledElementOf({ extensionElements: { calledElement: { "@_processId": " b " } } }), {
    ref: "b",
    via: ZEEBE_CALLED_ELEMENT,
  });
  assert.deepEqual(
    calledElementOf({ "@_calledElement": "a", extensionElements: { calledElement: { "@_processId": "b" } } }),
    { ref: "a" },
  );
  assert.equal(calledElementOf({ "@_calledElement": "  " }), undefined);
  assert.equal(calledElementOf({ extensionElements: { calledElement: { "@_processId": "" } } }), undefined);
  assert.equal(calledElementOf({}), undefined);
});

test("retargetRefs: a renamed process follows into a Camunda 8 call's processId, the rest stays byte for byte", () => {
  const out = retargetRefs("bpmn", C8, { notation: "bpmn", from: "invoice-handling", to: "billing" });
  assert.equal(
    out,
    C8.replace(
      '<zeebe:calledElement processId="invoice-handling" propagateAllChildVariables="false" />',
      '<zeebe:calledElement processId="billing" propagateAllChildVariables="false" />',
    ),
  );
  assert.deepEqual(
    refsOf(graph(out))
      .filter((r) => r.rel === "calls")
      .map((r) => r.to.id),
    ["billing", "shipping"],
  );
  // a DECISION of that name is no call: its processId stays
  assert.equal(retargetRefs("bpmn", C8, { notation: "dmn", from: "invoice-handling", to: "billing" }), C8);
});
