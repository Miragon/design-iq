/**
 * designIQ local's empty card on the real engines, in Chromium: each of the
 * seven widget engines (bpmn-js, dmn-js, the five Miragon renderers) as the
 * widget mounts it, its isEmpty() on create_model's starter text
 * (@designiq/notations/templates templateFor) and on that text with one
 * element the user added. engines/empty.ts's rules are node-tested over the
 * shapes bpmn-js and dmn-js hand out (widget-empty.test.ts); this pins that
 * the real libraries hand out those shapes, that a Miragon renderer's
 * element surface lists nothing for its starter, and that what the surface
 * leaves out (a note, an attitude, a drawing) still counts.
 */
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "dmn-js/dist/assets/dmn-js-shared.css";
import "dmn-js/dist/assets/dmn-js-drd.css";
import "dmn-js/dist/assets/dmn-js-decision-table.css";

import { templateFor } from "@designiq/notations/templates";
import { afterEach, expect, test } from "vitest";

import type { WidgetEngine } from "../../src/mcp-app/core/engine.ts";
import { mountBpmnEngine } from "../../src/mcp-app/engines/bpmn.ts";
import { mountDmnEngine } from "../../src/mcp-app/engines/dmn.ts";
import { mountMiragonEngine } from "../../src/mcp-app/engines/miragon.ts";
import { MIRAGON_RENDERERS } from "../../src/notations/miragon/index.ts";

const CASE_MS = 60_000;
const INSETS = { top: 56, right: 16, bottom: 56, left: 16 };

const mounted: Array<{ engine: WidgetEngine; container: HTMLElement }> = [];
afterEach(() => {
  for (const { engine, container } of mounted.splice(0)) {
    engine.destroy();
    container.remove();
  }
});

function host(className?: string): HTMLElement {
  const container = document.createElement("div");
  if (className) container.className = className;
  container.style.cssText = "position: relative; width: 960px; height: 600px";
  document.body.append(container);
  return container;
}

const starter = (notation: string): string => templateFor(notation, "new-model", "New model")!;

/** the starter with one element of the user's in it */
const ONE_ELEMENT: Record<string, (text: string) => string> = {
  bpmn: (text) =>
    text
      .replace(
        '<bpmn:startEvent id="startEvent_start" />',
        '<bpmn:startEvent id="startEvent_start" />\n    <bpmn:task id="Task_check" name="Check order" />',
      )
      .replace(
        "    </bpmndi:BPMNPlane>",
        '      <bpmndi:BPMNShape id="Task_check_di" bpmnElement="Task_check">\n        <dc:Bounds x="320" y="140" width="100" height="80" />\n      </bpmndi:BPMNShape>\n    </bpmndi:BPMNPlane>',
      ),
  dmn: (text) =>
    text.replace(
      '<output id="Output_1" typeRef="string" />',
      '<output id="Output_1" typeRef="string" />\n      <rule id="Rule_1">\n        <inputEntry id="InputEntry_1"><text>-</text></inputEntry>\n        <outputEntry id="OutputEntry_1"><text>"ok"</text></outputEntry>\n      </rule>',
    ),
  wardley: (text) => `${text}component Tea [0.5, 0.5]\n`,
  "event-storming": (text) => `${text}event Order Placed [300, 320]\n`,
  "team-topology": (text) => {
    const doc = JSON.parse(text) as { nodes: unknown[] };
    doc.nodes.push({
      id: "team_checkout",
      type: "stream-aligned",
      label: "Checkout",
      position: { x: 220, y: 276 },
      size: { width: 600, height: 96 },
    });
    return `${JSON.stringify(doc, null, 2)}\n`;
  },
  "context-map": (text) => {
    const doc = JSON.parse(text) as { contexts: unknown[] };
    doc.contexts.push({
      id: "ctx_auth",
      label: "User Access",
      position: { x: 40, y: 300 },
      size: { width: 200, height: 110 },
    });
    return `${JSON.stringify(doc, null, 2)}\n`;
  },
  "value-chain": (text) => {
    const doc = JSON.parse(text) as { elements: unknown[] };
    doc.elements.push({
      bounds: { height: 60, width: 130, x: 395, y: 424 },
      elementType: "orgUnit",
      id: "org-development",
      name: "Development",
    });
    return `${JSON.stringify(doc, null, 2)}\n`;
  },
};

async function check(notation: string, mount: (container: HTMLElement) => WidgetEngine, className?: string) {
  for (const [text, empty] of [
    [starter(notation), true],
    [ONE_ELEMENT[notation]!(starter(notation)), false],
  ] as const) {
    const container = host(className);
    const engine = mount(container);
    mounted.push({ engine, container });
    await engine.importText(text);
    expect(engine.isEmpty?.(), `${notation}: ${empty ? "the starter" : "one element"}`).toBe(empty);
  }
}

test("bpmn-js: the starter's one start event is empty, a task beside it is not", { timeout: CASE_MS }, async () => {
  await check("bpmn", (c) => mountBpmnEngine(c, false, { insets: () => INSETS }));
});

test("dmn-js: the starter's empty table is empty, a rule in it is not", { timeout: CASE_MS }, async () => {
  await check("dmn", (c) => mountDmnEngine(c, false, { insets: () => INSETS }));
});

/**
 * What the Miragon renderers' element surfaces leave out, as the only thing the user placed:
 * Wardley's notes and attitudes, Event Storming's notes and drawings, a Team Topology's
 * annotation. Each import keeps it (the export holds it) and the model is not empty.
 */
const NO_ELEMENT: Array<[string, string, (text: string) => string, string]> = [
  ["wardley", "a note", (text) => `${text}note Ask finance first [0.5, 0.5]\n`, "Ask finance first"],
  ["wardley", "an attitude", (text) => `${text}pioneers [0.9, 0.1, 0.7, 0.3]\n`, "pioneers"],
  ["event-storming", "a note", (text) => `${text}note Design-level session [300, 320]\n`, "Design-level session"],
  ["event-storming", "a line", (text) => `${text}line [[100,100],[200,150],[180,240]] (dashed)\n`, "line"],
  [
    "team-topology",
    "an annotation",
    (text) => {
      const doc = JSON.parse(text) as Record<string, unknown>;
      doc.annotations = [
        {
          id: "note_platform",
          text: "Ask the platform team",
          position: { x: 200, y: 200 },
          size: { width: 200, height: 64 },
        },
      ];
      return `${JSON.stringify(doc, null, 2)}\n`;
    },
    "Ask the platform team",
  ],
];

for (const [notation, what, add, kept] of NO_ELEMENT) {
  test(`${notation}: a model whose only content is ${what} is not empty`, { timeout: CASE_MS }, async () => {
    const spec = MIRAGON_RENDERERS.find((s) => s.id === notation)!;
    const renderer = await spec.load();
    const container = host(spec.canvasClassName);
    const engine = mountMiragonEngine(spec, renderer, container, false, { insets: () => INSETS });
    mounted.push({ engine, container });
    await engine.importText(add(starter(notation)));
    expect(await engine.exportText(), `${notation}: the import kept ${what}`).toContain(kept);
    expect(engine.isEmpty?.(), `${notation}: ${what}`).toBe(false);
  });
}

for (const spec of MIRAGON_RENDERERS) {
  test(`${spec.id}: the starter lists no element, one element is not empty`, { timeout: CASE_MS }, async () => {
    const renderer = await spec.load();
    await check(
      spec.id,
      (c) => mountMiragonEngine(spec, renderer, c, false, { insets: () => INSETS }),
      spec.canvasClassName,
    );
  });
}
