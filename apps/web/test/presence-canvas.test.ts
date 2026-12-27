/**
 * The canvas presence controller on a diagram-js stand-in (#608): every peer
 * without a cursor is named at its first outline, not only an agent (a VS
 * Code editor shares its selection only); agents stay dashed. The cursor
 * speaks in the root view's coordinates, so on a bpmn-js drill-down plane
 * none is published and no peer's cursor is drawn; outlines and names are
 * drawn only for the elements of the plane on screen, the one on screen at the
 * attach included. A connection is traced along its waypoints. What is
 * published keeps the caps every publisher keeps, on a clock no change of the
 * system's time moves. The BPMN widget's own engine (bpmn-js under jsdom)
 * stands for a viewer that goes live while drilled down.
 */
import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { type CanvasPresence, PRESENCE_MAX_CANVAS_BYTES, PRESENCE_MAX_SELECTION } from "@designiq/contracts/live";
import * as Y from "yjs";

import {
  attachPresenceCanvas,
  isDrillDownRoot,
  PRESENCE_LAYER,
  type RemotePresence,
} from "../src/lib/presence-canvas.ts";
import { closeDom, host } from "./renderer-dom.ts";

after(closeDom);

// bpmn-js asks a 2D canvas for nothing it needs here; jsdom has none and logs each call
(HTMLCanvasElement.prototype as unknown as { getContext(): null }).getContext = () => null;

const SVG_NS = "http://www.w3.org/2000/svg";
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Handler = (event?: unknown) => void;

type StandInElement =
  { x: number; y: number; width: number; height: number; parent?: object } | { waypoints: unknown; parent?: object };

/** just what attachPresenceCanvas reads of a diagram-js modeler: a canvas
 *  with named layers and a viewbox, the registry, the event bus. An element
 *  with a parent sits on that root's plane, as diagram-js chains it to its
 *  root. The canvas names no root of its own; `roots` adds what a canvas has */
function standIn(boxes: Record<string, StandInElement>, roots: object = {}) {
  const container = host();
  const root = document.createElementNS(SVG_NS, "svg");
  container.append(root);
  const layers = new Map<string, SVGGElement>();
  const canvas = {
    getContainer: () => container,
    getLayer(name: string): SVGGElement {
      let layer = layers.get(name);
      if (!layer) {
        layer = document.createElementNS(SVG_NS, "g");
        root.append(layer);
        layers.set(name, layer);
      }
      return layer;
    },
    viewbox: () => ({ x: 0, y: 0, scale: 1 }),
    ...roots,
  };
  const registry = { get: (id: string) => (boxes[id] ? { id, ...boxes[id] } : undefined) };
  const handlers = new Map<string, Set<Handler>>();
  return {
    container,
    layer: () => canvas.getLayer(PRESENCE_LAYER),
    modeler: {
      get: (service: string): unknown =>
        service === "canvas" ? canvas : service === "elementRegistry" ? registry : undefined,
      on(event: string, handler: Handler): void {
        handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      },
      off(event: string, handler: Handler): void {
        handlers.get(event)?.delete(handler);
      },
    },
    fire(event: string, payload?: unknown): void {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
}

/** a presence surface that records what is published and hands peers in */
function surface() {
  const published: Array<CanvasPresence | null> = [];
  let deliver: (peers: RemotePresence[]) => void = () => {};
  return {
    published,
    deliver: (peers: RemotePresence[]) => deliver(peers),
    presence: {
      setLocal: (local: CanvasPresence | null) => void published.push(local),
      onRemote(callback: (peers: RemotePresence[]) => void): () => void {
        deliver = callback;
        callback([]);
        return () => {};
      },
    },
  };
}

const raf = globalThis.requestAnimationFrame;
globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(0), 0) as unknown as number;
after(() => {
  globalThis.requestAnimationFrame = raf;
});

const BOXES = { Task_a: { x: 100, y: 50, width: 80, height: 40 }, Task_b: { x: 300, y: 50, width: 80, height: 40 } };

/** the name pills on the layer: their text and where their group sits */
const pills = (layer: SVGGElement): Array<[string, string | null]> =>
  [...layer.querySelectorAll("text")].map((text) => [
    text.textContent ?? "",
    text.closest("g[transform]")?.getAttribute("transform") ?? null,
  ]);

test("a human peer without a cursor is named at its first outline; an agent too, and only the agent is dashed", async () => {
  const diagram = standIn(BOXES);
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  shell.deliver([
    {
      clientId: 4,
      user: { name: "Grace", color: "#0e7490", kind: "human" },
      canvas: { cursor: null, selection: ["Task_b", "Task_a"] },
    },
    {
      clientId: 5,
      user: { name: "AI · Grace", color: "#92610a", kind: "agent" },
      canvas: { cursor: null, selection: ["Task_a"] },
    },
  ]);
  await wait(10);
  const layer = diagram.layer();
  assert.deepEqual(pills(layer), [
    ["Grace", "translate(297, 47) scale(1)"],
    ["AI · Grace", "translate(97, 47) scale(1)"],
  ]);
  const outlines = [...layer.querySelectorAll("rect[stroke='#0e7490']")];
  assert.equal(outlines.length, 2);
  assert.ok(
    outlines.every((rect) => !rect.hasAttribute("stroke-dasharray")),
    "a person's outline is solid",
  );
  const agent = [...layer.querySelectorAll("rect[stroke='#92610a']")];
  assert.equal(agent.length, 1);
  assert.equal(agent[0]?.getAttribute("stroke-dasharray"), "5 3", "an agent's is dashed");
  // a peer with nothing selected and no cursor has nothing to hang a name on
  shell.deliver([
    { clientId: 4, user: { name: "Grace", color: "#0e7490", kind: "human" }, canvas: { cursor: null, selection: [] } },
  ]);
  await wait(10);
  assert.deepEqual(pills(layer), []);
  controller.destroy();
});

test("a peer with a cursor is named at the cursor, not at its outline", async () => {
  const diagram = standIn(BOXES);
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  shell.deliver([
    {
      clientId: 4,
      user: { name: "Grace", color: "#0e7490", kind: "human" },
      canvas: { cursor: { x: 10, y: 20 }, selection: ["Task_a"] },
    },
  ]);
  await wait(10);
  assert.deepEqual(pills(diagram.layer()), [["Grace", "translate(10, 20) scale(1)"]]);
  assert.equal(diagram.layer().querySelectorAll("path").length, 1, "the cursor glyph");
  controller.destroy();
});

test("on a drill-down plane no cursor is published and no peer's cursor drawn; back on the root view both return", async () => {
  const diagram = standIn(BOXES);
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  const move = (x: number, y: number): void =>
    void diagram.container.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
  const peers: RemotePresence[] = [
    {
      clientId: 4,
      user: { name: "Grace", color: "#0e7490", kind: "human" },
      canvas: { cursor: { x: 10, y: 20 }, selection: ["Task_a"] },
    },
  ];

  move(5, 6);
  assert.deepEqual(shell.published.at(-1), { cursor: { x: 5, y: 6 }, selection: [] }, "the root view publishes it");

  // a collapsed sub-process opened: bpmn-js shows its plane, whose root is the sub-process
  const subProcess = { $instanceOf: (type: string) => type === "bpmn:SubProcess" || type === "bpmn:Activity" };
  diagram.fire("root.set", { element: { id: "Sub_1_plane", businessObject: subProcess } });
  assert.deepEqual(shell.published.at(-1), { cursor: null, selection: [] }, "leaving the root view takes it back");
  const count = shell.published.length;
  await wait(40);
  move(7, 8);
  await wait(40);
  assert.equal(shell.published.length, count, "no cursor from the plane");

  shell.deliver(peers);
  await wait(10);
  assert.equal(diagram.layer().querySelectorAll("path").length, 0, "no peer cursor on the plane");
  assert.deepEqual(
    pills(diagram.layer()),
    [["Grace", "translate(97, 47) scale(1)"]],
    "the peer is still named, at its outline (the stand-in's element names no plane)",
  );

  const process = { $instanceOf: (type: string) => type === "bpmn:Process" };
  diagram.fire("root.set", { element: { id: "Process_1", businessObject: process } });
  await wait(10);
  assert.equal(diagram.layer().querySelectorAll("path").length, 1, "the peer's cursor is back");
  move(9, 10);
  assert.deepEqual(shell.published.at(-1), { cursor: { x: 9, y: 10 }, selection: [] });
  controller.destroy();
});

test("outlines and names draw only for the elements of the plane on screen", async () => {
  const processRoot = { id: "Process_1", businessObject: { $type: "bpmn:Process" } };
  const planeRoot = { id: "Sub_1_plane", businessObject: { $type: "bpmn:SubProcess" } };
  // the registry holds both planes' elements, each at its own plane's DI coordinates
  const diagram = standIn({
    Task_a: { x: 100, y: 50, width: 80, height: 40, parent: processRoot },
    Task_inner: { x: 150, y: 80, width: 80, height: 40, parent: { id: "Lane_x", parent: planeRoot } },
  });
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  const grace = (selection: string[]): RemotePresence[] => [
    { clientId: 4, user: { name: "Grace", color: "#0e7490", kind: "human" }, canvas: { cursor: null, selection } },
  ];
  const outlines = (): number => diagram.layer().querySelectorAll("rect[stroke='#0e7490']").length;

  // the canvas named no root yet: the root view counts as on screen
  shell.deliver(grace(["Task_inner"]));
  await wait(10);
  assert.equal(outlines(), 0, "an element of a drill-down plane is not drawn on the root view");
  assert.deepEqual(pills(diagram.layer()), []);

  diagram.fire("root.set", { element: planeRoot });
  await wait(10);
  assert.equal(outlines(), 1, "on its own plane it is");
  assert.deepEqual(pills(diagram.layer()), [["Grace", "translate(147, 77) scale(1)"]]);

  shell.deliver(grace(["Task_a", "Task_inner"]));
  await wait(10);
  assert.equal(outlines(), 1, "the root view's element is not drawn on the plane");
  assert.deepEqual(pills(diagram.layer()), [["Grace", "translate(147, 77) scale(1)"]]);

  diagram.fire("root.set", { element: processRoot });
  await wait(10);
  assert.equal(outlines(), 1);
  assert.deepEqual(pills(diagram.layer()), [["Grace", "translate(97, 47) scale(1)"]], "back on the root view");
  controller.destroy();
});

test("a selection is published within the caps every publisher keeps: deduped, at most 50 ids and 16,000 bytes", async () => {
  const diagram = standIn(BOXES);
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  const select = (ids: string[]): void =>
    diagram.fire("selection.changed", { newSelection: ids.map((id) => ({ id })) });

  select(["Task_a", "", "Task_a", "Task_b"]);
  assert.deepEqual(shell.published.at(-1)?.selection, ["Task_a", "Task_b"]);

  select(Array.from({ length: 80 }, (_, i) => `Task_${i}`));
  assert.equal(shell.published.at(-1)?.selection.length, PRESENCE_MAX_SELECTION);

  // 50 ids of 400 characters: about 20 KB, over the byte cap
  select(Array.from({ length: 50 }, (_, i) => `${i}`.padStart(400, "x")));
  const published = shell.published.at(-1);
  assert.ok(published);
  assert.ok(new TextEncoder().encode(JSON.stringify(published)).length <= PRESENCE_MAX_CANVAS_BYTES);
  assert.ok(published.selection.length < 50, "trailing ids dropped");
  await wait(10); // the first render runs before the teardown
  controller.destroy();
});

test("a system clock set back holds no publish up, and the first pointer move of a fresh page goes out at once", async () => {
  // performance.now() starts near 0 with the page
  let sincePageStart = 5;
  const monotonic = mock.method(performance, "now", () => sincePageStart);
  const diagram = standIn(BOXES);
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  const move = (x: number): void =>
    void diagram.container.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: 1 }));
  const cursors = (): Array<number | undefined> => shell.published.map((local) => local?.cursor?.x);
  move(1);
  assert.deepEqual(cursors(), [1], "the first one waits for nothing");

  // an hour back, as a time sync or the user sets it, a moment later
  const wall = Date.now();
  const system = mock.method(Date, "now", () => wall - 3_600_000);
  sincePageStart = 10;
  move(2);
  assert.deepEqual(cursors(), [1], "throttled");
  await wait(100);
  assert.deepEqual(cursors(), [1, 2], "and published when its turn comes");
  system.mock.restore();
  monotonic.mock.restore();
  controller.destroy();
});

test("the root on screen at the attach counts: a canvas already drilled down shares no cursor; one without a root is not asked", async () => {
  const planeRoot = { id: "Sub_1_plane", businessObject: { $type: "bpmn:SubProcess" } };
  const processRoot = { id: "Process_1", businessObject: { $type: "bpmn:Process" } };
  const elements = {
    Task_a: { ...BOXES.Task_a, parent: processRoot },
    Task_inner: { x: 150, y: 80, width: 80, height: 40, parent: planeRoot },
  };
  const grace: RemotePresence[] = [
    {
      clientId: 4,
      user: { name: "Grace", color: "#0e7490", kind: "human" },
      canvas: { cursor: { x: 10, y: 20 }, selection: ["Task_a", "Task_inner"] },
    },
  ];
  const drilled = standIn(elements, {
    getRootElements: () => [processRoot, planeRoot],
    getRootElement: () => planeRoot,
  });
  const shell = surface();
  const controller = attachPresenceCanvas(drilled.modeler, shell.presence);
  drilled.container.dispatchEvent(new MouseEvent("pointermove", { clientX: 5, clientY: 6 }));
  assert.deepEqual(shell.published, [], "no cursor from the plane");
  shell.deliver(grace);
  await wait(10);
  assert.equal(drilled.layer().querySelectorAll("path").length, 0, "no peer cursor on the plane");
  assert.deepEqual(
    pills(drilled.layer()),
    [["Grace", "translate(147, 77) scale(1)"]],
    "named at the plane's own element, the root view's is not drawn",
  );
  controller.destroy();

  // diagram-js: getRootElement() on a canvas without a root adds an implicit one
  let asked = 0;
  const empty = standIn(elements, { getRootElements: () => [], getRootElement: () => void asked++ });
  const late = surface();
  const early = attachPresenceCanvas(empty.modeler, late.presence);
  late.deliver(grace);
  await wait(10);
  assert.equal(asked, 0);
  assert.equal(empty.layer().querySelectorAll("path").length, 1, "the root view counts as on screen");
  early.destroy();
});

test("a selected connection is traced along its waypoints and carries the name, on its own plane only", async () => {
  const processRoot = { id: "Process_1", businessObject: { $type: "bpmn:Process" } };
  const planeRoot = { id: "Sub_1_plane", businessObject: { $type: "bpmn:SubProcess" } };
  const bent = [
    { x: 180, y: 70 },
    { x: 240, y: 70 },
    { x: 240, y: 170 },
    { x: 300, y: 170 },
  ];
  const diagram = standIn({
    ...BOXES,
    Flow_bent: { waypoints: bent, parent: processRoot },
    Flow_inner: { waypoints: bent, parent: planeRoot },
    Flow_partly: { waypoints: [{ x: Number.NaN, y: 1 }, null, { x: 1, y: 2 }, { x: 11, y: 2 }] },
    Flow_broken: {
      waypoints: [
        { x: 1, y: 2 },
        { x: Infinity, y: 2 },
      ],
    },
    Flow_none: { waypoints: "none" },
    Flow_dot: {
      waypoints: [
        { x: 7, y: 8 },
        { x: 7, y: 8 },
      ],
    },
  });
  const shell = surface();
  const controller = attachPresenceCanvas(diagram.modeler, shell.presence);
  const show = async (selection: string[], kind: "human" | "agent" = "human"): Promise<SVGGElement> => {
    shell.deliver([
      { clientId: 4, user: { name: "Grace", color: "#0e7490", kind }, canvas: { cursor: null, selection } },
    ]);
    await wait(10);
    return diagram.layer();
  };
  const lines = (): Array<string | null> =>
    [...diagram.layer().querySelectorAll("polyline")].map((line) => line.getAttribute("points"));

  let layer = await show(["Flow_bent"]);
  assert.deepEqual(lines(), ["180,70 240,70 240,170 300,170"]);
  assert.equal(layer.querySelectorAll("rect[stroke]").length, 0, "no box around it");
  assert.deepEqual(pills(layer), [["Grace", "translate(240, 120) scale(1)"]], "named halfway along it");
  const line = layer.querySelector("polyline")!;
  assert.equal(line.getAttribute("fill"), "none");
  assert.equal(line.getAttribute("stroke"), "#0e7490");
  assert.equal(line.getAttribute("vector-effect"), "non-scaling-stroke");
  assert.match(line.getAttribute("style") ?? "", /pointer-events: none/);
  assert.equal(line.hasAttribute("stroke-dasharray"), false);

  layer = await show(["Flow_bent"], "agent");
  assert.equal(layer.querySelector("polyline")?.getAttribute("stroke-dasharray"), "5 3", "an agent's is dashed");

  layer = await show(["Task_a", "Flow_bent"]);
  assert.equal(lines().length, 1);
  assert.deepEqual(pills(layer), [["Grace", "translate(97, 47) scale(1)"]], "the first selected element is named");

  // another plane's, then waypoints that are no points: nothing of them reaches an attribute
  layer = await show(["Flow_inner", "Flow_broken", "Flow_none"]);
  assert.deepEqual(lines(), []);
  assert.deepEqual(pills(layer), []);
  layer = await show(["Flow_partly"]);
  assert.deepEqual(lines(), ["1,2 11,2"]);
  assert.deepEqual(pills(layer), [["Grace", "translate(6, 2) scale(1)"]]);
  layer = await show(["Flow_dot"]);
  assert.deepEqual(pills(layer), [["Grace", "translate(7, 8) scale(1)"]], "a line without a length");

  // connections count toward the outline cap
  layer = await show([...Array.from({ length: PRESENCE_MAX_SELECTION }, () => "Flow_bent"), "Task_a"]);
  assert.equal(lines().length, PRESENCE_MAX_SELECTION);
  assert.equal(layer.querySelectorAll("rect[stroke]").length, 0);

  diagram.fire("root.set", { element: planeRoot });
  await show(["Flow_inner"]);
  assert.equal(lines().length, 1, "on its own plane it is drawn");
  controller.destroy();
});

/** a process whose collapsed sub-process has a plane of its own */
const DRILL_DOWN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Defs" targetNamespace="http://example.org">
  <bpmn:process id="Process_1">
    <bpmn:startEvent id="Start_1"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:subProcess id="Sub_1"><bpmn:incoming>Flow_1</bpmn:incoming><bpmn:task id="Task_inner" /></bpmn:subProcess>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Sub_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">
    <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1"><dc:Bounds x="100" y="100" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Sub_1_di" bpmnElement="Sub_1" isExpanded="false"><dc:Bounds x="236" y="78" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1"><di:waypoint x="136" y="118" /><di:waypoint x="236" y="118" /></bpmndi:BPMNEdge>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="Diagram_2"><bpmndi:BPMNPlane id="Plane_2" bpmnElement="Sub_1">
    <bpmndi:BPMNShape id="Task_inner_di" bpmnElement="Task_inner"><dc:Bounds x="150" y="80" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

test("the BPMN widget goes live drilled down, on a text that does not render: the plane on screen counts, no import corrects it", async () => {
  const { mountBpmnEngine } = await import("../src/mcp-app/engines/bpmn.ts");
  const container = host();
  const engine = await mountBpmnEngine(container, false);
  const canvas = engine.raw.get("canvas") as {
    findRoot(id: string): object;
    setRootElement(root: object): void;
    getRootElements(): unknown[];
    getLayer(name: string): SVGGElement;
  };
  const shell = surface();
  const doc = new Y.Doc();
  doc.getText("content").insert(0, DRILL_DOWN.slice(0, -5)); // cut off, as while someone types in the source
  const bind = (): (() => void) =>
    engine.bindLive!(doc.getText("content"), doc, {
      onConflict: assert.fail,
      onImportError: () => {},
      presence: shell.presence,
    });

  // before any import: attaching leaves the canvas without a root
  const early = bind();
  await wait(10);
  assert.deepEqual(canvas.getRootElements(), []);
  early();
  shell.published.length = 0;

  await engine.importText(DRILL_DOWN);
  canvas.setRootElement(canvas.findRoot("Sub_1_plane"));
  const unbind = bind();
  const canvasHost = container.querySelector(".djs-container")!;
  const move = (): void =>
    void canvasHost.dispatchEvent(new MouseEvent("pointermove", { clientX: 5, clientY: 6, bubbles: true }));
  move();
  assert.equal(shell.published.length, 0, "no cursor from the plane");
  shell.deliver([
    {
      clientId: 4,
      user: { name: "Grace", color: "#0e7490", kind: "human" },
      canvas: { cursor: null, selection: ["Flow_1", "Task_inner"] },
    },
  ]);
  await wait(10);
  const layer = canvas.getLayer(PRESENCE_LAYER);
  assert.equal(layer.querySelectorAll("polyline").length, 0, "the root view's flow is not drawn over the plane");
  assert.equal(layer.querySelectorAll("rect[stroke]").length, 1, "the plane's task is");

  canvas.setRootElement(canvas.findRoot("Process_1"));
  await wait(10);
  assert.equal(layer.querySelector("polyline")?.getAttribute("points"), "136,118 236,118");
  assert.equal(pills(layer)[0]?.[0], "Grace");
  assert.match(pills(layer)[0]?.[1] ?? "", /^translate\(186, 118\) /);
  move();
  await wait(50); // the drill-up cleared the selection just before: the move waits its turn
  assert.ok(
    shell.published.some((local) => local?.cursor),
    "the root view shares the cursor",
  );
  unbind();
  engine.destroy();
  doc.destroy();
});

test("isDrillDownRoot: a root whose business object is a sub-process; a process, a collaboration or a bare root is not", () => {
  assert.equal(isDrillDownRoot({ businessObject: { $instanceOf: (t: string) => t === "bpmn:SubProcess" } }), true);
  assert.equal(isDrillDownRoot({ businessObject: { $type: "bpmn:SubProcess" } }), true);
  assert.equal(isDrillDownRoot({ businessObject: { $instanceOf: (t: string) => t === "bpmn:Collaboration" } }), false);
  assert.equal(isDrillDownRoot({ businessObject: { $type: "bpmn:Process" } }), false);
  assert.equal(isDrillDownRoot({ id: "__implicitroot" }), false);
  assert.equal(isDrillDownRoot(undefined), false);
});
