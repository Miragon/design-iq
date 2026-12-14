/**
 * The BPMN engine in its worker thread (src/bpmn/engine.ts): a long
 * call no longer holds the host's event loop, a call past its time limit is
 * stopped with a 503 and the next one runs, the queue has an end, and an engine
 * refusal comes back as the engine's error (review M59).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type AppError } from "@designiq/http-kit";
import { newBpmnXml } from "@designiq/notations/templates";
import { BpmnError } from "@miragon/bpmn-cli";

import { BpmnEngine } from "../src/node.ts";
import { kitTimed, kitTook } from "./engine-kit.ts";

/** a process of `n` tasks in a row, with its drawing: what took validate_bpmn 26 s at 4000 */
function chain(n: number): string {
  const nodes: string[] = ['<bpmn:startEvent id="S" />'];
  const flows: string[] = [];
  const shapes: string[] = [
    '<bpmndi:BPMNShape id="S_di" bpmnElement="S"><dc:Bounds x="0" y="0" width="36" height="36" /></bpmndi:BPMNShape>',
  ];
  const edges: string[] = [];
  let previous = "S";
  for (let i = 0; i < n; i++) {
    nodes.push(`<bpmn:task id="T${i}" name="Task ${i}" />`);
    flows.push(`<bpmn:sequenceFlow id="F${i}" sourceRef="${previous}" targetRef="T${i}" />`);
    shapes.push(
      `<bpmndi:BPMNShape id="T${i}_di" bpmnElement="T${i}"><dc:Bounds x="${100 + i * 150}" y="0" width="100" height="80" /></bpmndi:BPMNShape>`,
    );
    edges.push(
      `<bpmndi:BPMNEdge id="F${i}_di" bpmnElement="F${i}"><di:waypoint x="${i * 150}" y="40" /><di:waypoint x="${100 + i * 150}" y="40" /></bpmndi:BPMNEdge>`,
    );
    previous = `T${i}`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="D" targetNamespace="http://bpmn.io/schema/bpmn">
<bpmn:process id="P" isExecutable="false">${nodes.join("")}${flows.join("")}</bpmn:process>
<bpmndi:BPMNDiagram id="Dg"><bpmndi:BPMNPlane id="Pl" bpmnElement="P">${shapes.join("")}${edges.join("")}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

test("a call past its time limit is stopped with a 503, the event loop answered all along, the next call runs", async () => {
  const engine = new BpmnEngine({ timeoutMs: 300 });
  try {
    // a limit is a time on the clock and the engine runs in a worker thread, so the clock it is: a call over the
    // bound runs again (the timeout ended its worker, so the next call starts a fresh one), the fastest of up to
    // three counting, as a runner that shares its cores with the other test files can be slow to start a worker
    const xml = chain(3000);
    const timing = await kitTimed(
      2000,
      async () => {
        let ticks = 0;
        const tick = setInterval(() => ticks++, 20);
        await assert.rejects(engine.run({ kind: "validate", xml }), (e: AppError) => {
          assert.equal(e.code, "bpmn-engine/timeout");
          assert.equal(e.status, 503);
          return true;
        });
        clearInterval(tick);
        return ticks;
      },
      { clock: "wall" },
    );
    assert.ok(timing.ms < 2000, `stopped at its limit: ${kitTook(timing)}`);
    const ticks = timing.out;
    assert.ok(ticks >= 5, `the event loop ran meanwhile (${ticks} ticks)`);
    const report = await engine.run({ kind: "validate", xml: newBpmnXml("order", "Order") });
    assert.ok(Array.isArray(report.findings), "a new worker took the next call");
  } finally {
    await engine.close();
  }
});

test("the queue has an end; an engine refusal crosses the thread as a BpmnError", async () => {
  const engine = new BpmnEngine({ timeoutMs: 20_000, queue: 1 });
  try {
    const xml = newBpmnXml("order", "Order");
    await engine.run({ kind: "validate", xml }); // the worker is up
    const first = engine.run({ kind: "validate", xml });
    const second = engine.run({ kind: "validate", xml });
    await assert.rejects(
      engine.run({ kind: "validate", xml }),
      (e: AppError) => e.code === "bpmn-engine/busy" && e.status === 503,
    );
    await Promise.all([first, second]);
    await assert.rejects(
      engine.run({
        kind: "apply",
        xml,
        ops: [{ op: "remove", ids: ["Nope"] }],
        validator: { path: "processes/order.bpmn", modelIds: undefined, lint: "block" },
      }),
      (e: unknown) => e instanceof BpmnError && e.code.startsWith("E_") && /Nope/.test(e.message),
    );
  } finally {
    await engine.close();
  }
});
