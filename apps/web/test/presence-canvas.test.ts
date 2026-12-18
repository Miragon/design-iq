/**
 * The canvas presence controller on a diagram-js stand-in (#608): every peer
 * without a cursor is named at its first outline, not only an agent (a VS
 * Code editor shares its selection only); agents stay dashed. The cursor
 * speaks in the root view's coordinates, so on a bpmn-js drill-down plane
 * none is published and no peer's cursor is drawn; outlines and names are
 * drawn only for the elements of the plane on screen. What is published
 * keeps the caps every publisher keeps.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { type CanvasPresence, PRESENCE_MAX_CANVAS_BYTES, PRESENCE_MAX_SELECTION } from "@designiq/contracts/live";

import {
  attachPresenceCanvas,
  isDrillDownRoot,
  PRESENCE_LAYER,
  type RemotePresence,
} from "../src/lib/presence-canvas.ts";
import { closeDom, host } from "./renderer-dom.ts";

after(closeDom);

const SVG_NS = "http://www.w3.org/2000/svg";
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Handler = (event?: unknown) => void;

type StandInBox = { x: number; y: number; width: number; height: number; parent?: object };

/** just what attachPresenceCanvas reads of a diagram-js modeler: a canvas
 *  with named layers and a viewbox, the registry, the event bus. A box with a
 *  parent sits on that root's plane, as diagram-js chains a shape to its root */
function standIn(boxes: Record<string, StandInBox>) {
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

  // attached after the import: no root.set heard, the root view is on screen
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

test("isDrillDownRoot: a root whose business object is a sub-process; a process, a collaboration or a bare root is not", () => {
  assert.equal(isDrillDownRoot({ businessObject: { $instanceOf: (t: string) => t === "bpmn:SubProcess" } }), true);
  assert.equal(isDrillDownRoot({ businessObject: { $type: "bpmn:SubProcess" } }), true);
  assert.equal(isDrillDownRoot({ businessObject: { $instanceOf: (t: string) => t === "bpmn:Collaboration" } }), false);
  assert.equal(isDrillDownRoot({ businessObject: { $type: "bpmn:Process" } }), false);
  assert.equal(isDrillDownRoot({ id: "__implicitroot" }), false);
  assert.equal(isDrillDownRoot(undefined), false);
});
