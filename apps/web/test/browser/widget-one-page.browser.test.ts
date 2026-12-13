/**
 * designIQ local's one widget in Chromium: the local template (mcp-app-local.html), its sheet
 * (local-styles.css) and the kit's real specs (local-kit.ts), each engine mounted the way the
 * composition mounts it (core/widget.ts: the chrome follows the notation, the engine goes into a
 * host of its own inside #canvas, the extras after it; destroyed extras first, then the engine).
 * One page shows a model of every notation a designIQ modeler opens, one after another: BPMN,
 * Wardley, DMN (its DRD, then its table), Team Topology, Value Chain, Event Storming, Context Map,
 * and BPMN again.
 *
 * After each swap #canvas holds one engine host, #app[data-kind] names the engine on screen, the
 * Checks toggle shows only on DMN and the Workshop chip only on BPMN. The sheets keep out of each
 * other as in the SPA (the build's vendorCssScoping, the bpmn.io theme on #bpmn-io-canvas): a
 * renderer inside #canvas computes the --bio-* tokens and the context pad's z-index it computes
 * outside it, bpmn-js keeps its context pad at the canvas level (z-index 5) and its own
 * --lasso-fill-color and --canvas-fill-color once every renderer's sheet is in the page. Nothing
 * throws, and no document or window listener stays behind after the first round.
 */
import "../../src/mcp-app/local-styles.css";

import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import skeleton from "../../mcp-app-local.html?raw";
import type { ChromeActions, WidgetChrome } from "../../src/mcp-app/chrome/contracts.ts";
import type { DecisionViews, WidgetEngine } from "../../src/mcp-app/core/engine.ts";
import type { WidgetExtras } from "../../src/mcp-app/core/lifecycle.ts";
import type { WidgetSpec } from "../../src/mcp-app/core/widget.ts";
import { inHost } from "../../src/mcp-app/engines/host.ts";
import { localSpecs } from "../../src/mcp-app/local-kit.ts";
import { mountChrome } from "../../src/mcp-app/shell.ts";

const CASE_MS = 120_000;
const REPO = "models@1a2b3c4d";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="defs" targetNamespace="http://designiq.test">
  <bpmn:process id="order" name="Order to Cash" isExecutable="false">
    <bpmn:startEvent id="start" name="Order received"><bpmn:outgoing>f1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="check" name="Check order"><bpmn:incoming>f1</bpmn:incoming><bpmn:outgoing>f2</bpmn:outgoing></bpmn:task>
    <bpmn:endEvent id="end" name="Order checked"><bpmn:incoming>f2</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="f1" sourceRef="start" targetRef="check" />
    <bpmn:sequenceFlow id="f2" sourceRef="check" targetRef="end" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="dia"><bpmndi:BPMNPlane id="plane" bpmnElement="order">
    <bpmndi:BPMNShape id="start_di" bpmnElement="start"><dc:Bounds x="160" y="182" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="check_di" bpmnElement="check"><dc:Bounds x="250" y="160" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="end_di" bpmnElement="end"><dc:Bounds x="412" y="182" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNEdge id="f1_di" bpmnElement="f1"><di:waypoint x="196" y="200" /><di:waypoint x="250" y="200" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f2_di" bpmnElement="f2"><di:waypoint x="350" y="200" /><di:waypoint x="412" y="200" /></bpmndi:BPMNEdge>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;

const DMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="credit" name="Credit" namespace="http://designiq.test">
  <decision id="limit" name="Credit limit">
    <decisionTable id="table" hitPolicy="FIRST">
      <input id="in1" label="Segment"><inputExpression id="ie1" typeRef="string"><text>segment</text></inputExpression></input>
      <output id="out1" name="limit" typeRef="number" />
      <rule id="r1"><inputEntry id="e1"><text>"gold"</text></inputEntry><outputEntry id="o1"><text>5000</text></outputEntry></rule>
      <rule id="r2"><inputEntry id="e2"><text>-</text></inputEntry><outputEntry id="o2"><text>1000</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI><dmndi:DMNDiagram id="dd"><dmndi:DMNShape id="limit_di" dmnElementRef="limit"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape></dmndi:DMNDiagram></dmndi:DMNDI>
</definitions>
`;

interface Model {
  notation: string;
  path: string;
  text: string;
  kind: "bpmn" | "dmn" | "miragon";
}

const MODELS: Record<string, Model> = {
  bpmn: { notation: "bpmn", path: "models/order.bpmn", text: BPMN, kind: "bpmn" },
  dmn: { notation: "dmn", path: "models/credit.dmn", text: DMN, kind: "dmn" },
  wardley: {
    notation: "wardley",
    path: "models/tea.wmap",
    text: "title Tea Shop\ncomponent Kettle [0.40, 0.60]\ncomponent Water [0.70, 0.30]\nKettle->Water\n",
    kind: "miragon",
  },
  "event-storming": {
    notation: "event-storming",
    path: "models/box-office.storm",
    text: "title Box Office\ncommand Sell ticket [240, 300]\nevent Ticket sold [620, 300]\n",
    kind: "miragon",
  },
  "context-map": {
    notation: "context-map",
    path: "models/airport.cm.json",
    text: json({
      version: 1,
      title: "Airport",
      contexts: [
        { label: "Check-in", id: "ctx_gate", position: { x: 40, y: 40 }, size: { width: 320, height: 110 } },
        { label: "Desk", id: "ctx_desk", position: { x: 40, y: 220 }, size: { width: 320, height: 110 } },
      ],
      relationships: [],
    }),
    kind: "miragon",
  },
  "team-topology": {
    notation: "team-topology",
    path: "models/squads.ttm.json",
    text: json({
      version: 3,
      title: "Squads",
      nodes: [
        {
          id: "team_payments",
          type: "stream-aligned",
          label: "Payments",
          position: { x: 40, y: 40 },
          size: { width: 280, height: 96 },
        },
        {
          id: "team_platform",
          type: "platform",
          label: "Platform",
          position: { x: 40, y: 220 },
          size: { width: 280, height: 96 },
        },
      ],
      interactions: [],
      flows: [],
    }),
    kind: "miragon",
  },
  "value-chain": {
    notation: "value-chain",
    path: "models/harbour.vc.json",
    text: json({
      connections: [],
      elements: [
        { bounds: { height: 80, width: 320, x: 40, y: 40 }, elementType: "step", id: "step_berth", name: "Unloading" },
        { bounds: { height: 80, width: 320, x: 40, y: 220 }, elementType: "step", id: "step_desk", name: "Customs" },
      ],
      meta: { name: "Harbour" },
      schemaVersion: 1,
    }),
    kind: "miragon",
  },
};

/** the order of the round: every notation once, then BPMN again after every renderer's sheet came in */
const ROUND = ["bpmn", "wardley", "dmn", "team-topology", "value-chain", "event-storming", "context-map", "bpmn"];

const idle: ChromeActions = {
  save() {},
  reload() {},
  flushNow: async () => {},
  openInDesignIQ() {},
  deepLink: () => false,
  retry() {},
  askAssistant() {},
  state: () => ({ dirty: false, live: false, saving: false, paused: false, inactive: false, editable: true }),
  displayName: () => undefined,
  modelerMenu: () => undefined,
  models: { open() {}, openAt() {}, create() {}, back() {}, previous: () => undefined },
};

const text = (value: string) => ({ content: [{ type: "text", text: value }] });

/** a host whose decision has no test file yet: the Checks card is available with no case; no other tool */
const fakeApp = {
  addEventListener() {},
  getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
  getHostCapabilities: () => ({}),
  requestDisplayMode: async () => ({ mode: "inline" }),
  sendSizeChanged: async () => ({}),
  openLink: async () => ({ isError: false }),
  callServerTool: async ({ name, arguments: a }: { name: string; arguments: { path?: string } }) =>
    name === "get_decision_tests"
      ? text(JSON.stringify({ exists: false, path: a.path?.replace(/\.dmn$/, ".tests.yaml") }))
      : { isError: true, ...text(`Tool ${name} not found`) },
  updateModelContext: async () => ({}),
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0).reverse()) c();
});

const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** the local template's #app in the page, the real chrome mounted on it as designIQ local's composition mounts it */
function page(): { app: HTMLElement; canvas: HTMLElement; chrome: WidgetChrome } {
  const host = document.createElement("div");
  host.style.cssText = "position: fixed; inset: 0";
  const app = new DOMParser().parseFromString(skeleton, "text/html").getElementById("app")!;
  host.append(document.adoptNode(app));
  document.body.append(host);
  cleanups.push(() => host.remove());
  const chrome = mountChrome({ app: fakeApp as never, noun: "model", readonly: false, local: true, actions: idle });
  return { app, canvas: app.querySelector<HTMLElement>("#canvas")!, chrome };
}

const insets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });

/** an engine with views (DMN): the composition's test before it mounts the view switch */
const hasViews = (engine: WidgetEngine): engine is WidgetEngine & DecisionViews =>
  typeof (engine as Partial<DecisionViews>).views === "function";

/** what the composition holds of the engine on screen */
interface Mounted {
  spec: WidgetSpec;
  engine: WidgetEngine;
  extras: WidgetExtras | undefined;
}

/** the composition's mountEngine and extras for `notation`: the chrome follows it, the engine goes into its host */
async function mount(chrome: WidgetChrome, canvas: HTMLElement, spec: WidgetSpec, model: Model): Promise<Mounted> {
  chrome.setNotation(model.notation);
  document.title = spec.title;
  const engine = inHost(canvas, spec.host, (el) => spec.engine(el, false, { insets }));
  const extras = spec.extras?.({ app: fakeApp as never, engine, readonly: false, chrome, withTodos: false });
  const doc = { repo: REPO, path: model.path, baseVersion: "v1" } as never;
  const input = { repo: REPO, path: model.path };
  chrome.setDocument(doc);
  // as the lifecycle runs them: the read's discovery, the import, the document landed
  extras?.onRead?.(doc, input);
  await engine.importText(model.text);
  extras?.onDocument(doc, input);
  // the composition's onMount: the zoom group, and the DRD | Table switch of an engine with views (DMN)
  chrome.setZoom(engine.view);
  if (hasViews(engine)) chrome.setViewSwitch(engine);
  chrome.refresh();
  await frame();
  return { spec, engine, extras };
}

/** the lifecycle's unmount: the old extras, the composition's reset, the old engine (which removes its host) */
function unmount(chrome: WidgetChrome, m: Mounted): void {
  m.extras?.destroy();
  chrome.setViewSwitch(undefined);
  chrome.setZoom(undefined);
  chrome.setModeChip(undefined);
  m.engine.destroy();
}

/** a context pad probe inside `container`: what z-index the sheets give it there */
function contextPadZ(container: Element): string {
  const probe = document.createElement("div");
  probe.className = "djs-context-pad";
  container.append(probe);
  const z = getComputedStyle(probe).zIndex;
  probe.remove();
  return z;
}

/** the --bio-* tokens a diagram-js container computes */
function bioTokens(container: Element): Record<string, string> {
  const style = getComputedStyle(container);
  const out: Record<string, string> = {};
  for (const name of [
    "--bio-surface",
    "--bio-surface-overlay",
    "--bio-surface-inverted",
    "--bio-text",
    "--bio-border",
    "--bio-primary",
    "--bio-selected-surface",
  ]) {
    out[name] = style.getPropertyValue(name).trim();
  }
  return out;
}

/** the same renderer mounted outside #canvas, in a host carrying its scope class as the SPA's editor host does */
async function outside(spec: WidgetSpec, model: Model): Promise<{ container: Element; destroy(): void }> {
  const host = document.createElement("div");
  host.className = spec.host?.className ?? "";
  host.style.cssText = "position: fixed; left: 0; top: 0; width: 800px; height: 600px";
  document.body.append(host);
  const engine = spec.engine(host, false, { insets });
  await engine.importText(model.text);
  await frame();
  return {
    container: host.querySelector(".djs-container")!,
    destroy: () => {
      engine.destroy();
      host.remove();
    },
  };
}

/** the listeners added to `document` and `window` and not removed since, as "document keydown" */
function listenerCensus() {
  const live = new Map<string, string>();
  const ids = new WeakMap<object, number>();
  let next = 0;
  const idOf = (fn: unknown): number => {
    if (typeof fn !== "function" && (typeof fn !== "object" || fn === null)) return -1;
    let id = ids.get(fn as object);
    if (id === undefined) ids.set(fn as object, (id = next++));
    return id;
  };
  const captureOf = (opts: unknown): boolean =>
    typeof opts === "boolean" ? opts : (opts as { capture?: boolean } | undefined)?.capture === true;
  for (const [name, target] of [
    ["document", document],
    ["window", window],
  ] as const) {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    target.addEventListener = function (this: EventTarget, type: string, fn: unknown, opts?: unknown) {
      live.set(`${name} ${type} ${idOf(fn)} ${captureOf(opts)}`, `${name} ${type}`);
      return add.call(this, type, fn as EventListener, opts as AddEventListenerOptions);
    } as typeof add;
    target.removeEventListener = function (this: EventTarget, type: string, fn: unknown, opts?: unknown) {
      live.delete(`${name} ${type} ${idOf(fn)} ${captureOf(opts)}`);
      return remove.call(this, type, fn as EventListener, opts as EventListenerOptions);
    } as typeof remove;
    cleanups.push(() => {
      delete (target as { addEventListener?: unknown }).addEventListener;
      delete (target as { removeEventListener?: unknown }).removeEventListener;
    });
  }
  return { live: (): string[] => [...live.values()].sort() };
}

test(
  "one page shows a model of every notation in turn: one engine host, the chrome of the engine on screen, no sheet reaching another engine",
  { timeout: CASE_MS },
  async () => {
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => void errors.push(e.message);
    const onRejection = (e: PromiseRejectionEvent) => void errors.push(String(e.reason));
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    cleanups.push(() => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    });
    const { app, canvas, chrome } = page();
    const specs = localSpecs();
    const checksToggle = app.querySelector<HTMLElement>("#checks-toggle")!;
    const modeSlot = app.querySelector<HTMLElement>("#mode-slot")!;
    let bpmnTokens: { lasso: string; fill: string } | undefined;
    let shown: Mounted | undefined;

    for (const [step, notation] of ROUND.entries()) {
      const model = MODELS[notation]!;
      const spec = await specs(notation);
      expect(spec.notation).toBe(notation);
      if (shown) unmount(chrome, shown);
      expect(canvas.children.length, `${notation}: the old engine's host went with it`).toBe(0);
      shown = await mount(chrome, canvas, spec, model);

      const hosts = [...canvas.children];
      expect(hosts.length, `${notation}: one engine host in #canvas`).toBe(1);
      expect(hosts[0]!.classList.contains("engine-host"), notation).toBe(true);
      expect(app.dataset.kind, `${notation}: #app[data-kind] names the engine on screen`).toBe(model.kind);
      expect(document.title, notation).toBe(spec.title);
      // the DMN modeler's Checks card shows its toggle once the decision's tests answered
      if (notation === "dmn") await expect.poll(() => checksToggle.hidden, { timeout: CASE_MS }).toBe(false);
      else expect(checksToggle.hidden, `${notation}: the Checks toggle shows on DMN only`).toBe(true);
      expect(modeSlot.querySelector('[role="switch"]') !== null, `${notation}: the Workshop chip on BPMN only`).toBe(
        notation === "bpmn",
      );
      expect(modeSlot.querySelector('[role="group"]') !== null, `${notation}: the DRD | Table switch on DMN only`).toBe(
        notation === "dmn",
      );
      if (model.kind === "miragon") expect(modeSlot.childElementCount, `${notation}: #mode-slot empty`).toBe(0);
      // diagram-js's canvas (bpmn-js' own container around it carries bio-theme-parent too); the DMN
      // modeler opens on the table, its DRD comes below
      const container = canvas.querySelector(".djs-container");
      if (model.kind !== "dmn") expect(container, `${notation}: a diagram-js canvas`).not.toBeNull();

      if (model.kind === "bpmn") {
        expect(hosts[0]!.id).toBe("bpmn-io-canvas");
        expect(contextPadZ(container!), "bpmn-js's context pad stays at the canvas level").toBe("5");
        const style = getComputedStyle(container!);
        const now = {
          lasso: style.getPropertyValue("--lasso-fill-color").trim(),
          fill: style.getPropertyValue("--canvas-fill-color").trim(),
        };
        expect(now.fill, "bpmn-js's canvas fill is its --bio-surface").toBe(
          style.getPropertyValue("--bio-surface").trim(),
        );
        // the first BPMN mount before any renderer's sheet came in, the last after all five
        if (step === 0) bpmnTokens = now;
        else
          expect(now, "bpmn-js keeps its own lasso and canvas fill with every renderer's sheet in the page").toEqual(
            bpmnTokens,
          );
      }

      if (model.kind === "dmn") {
        expect(hosts[0]!.id).toBe("bpmn-io-canvas");
        // a one-decision file is its table: the extras open it once the document landed
        await expect.poll(() => canvas.querySelector(".tjs-table"), { timeout: CASE_MS }).not.toBeNull();
        expect(await (shown.engine as unknown as DecisionViews).openView("drd"), "the DRD opens").toBe(true);
        await expect.poll(() => canvas.querySelector(".djs-container"), { timeout: CASE_MS }).not.toBeNull();
        expect(contextPadZ(canvas.querySelector(".djs-container")!), "the DRD's context pad at the canvas level").toBe(
          "5",
        );
        expect(canvas.children.length, "the table and the DRD open in the same host").toBe(1);
      }

      if (model.kind === "miragon") {
        expect(hosts[0]!.id).toBe("");
        expect(hosts[0]!.classList.contains(spec.host!.className!), notation).toBe(true);
        const beside = await outside(spec, model);
        try {
          expect(bioTokens(container!), `${notation}: the --bio-* tokens it computes outside #canvas`).toEqual(
            bioTokens(beside.container),
          );
          expect(contextPadZ(container!), `${notation}: the context pad's z-index it computes outside #canvas`).toBe(
            contextPadZ(beside.container),
          );
        } finally {
          beside.destroy();
        }
      }

      for (const id of ["checks", "checks-toggle", "legend", "legend-toggle"]) {
        expect(document.querySelectorAll(`#${id}`).length, `${notation}: #${id} at most once`).toBeLessThanOrEqual(1);
      }
    }
    unmount(chrome, shown!);
    expect(canvas.children.length).toBe(0);
    expect(errors).toEqual([]);
  },
);

/** what an engine draws while the user works on it, and could leave outside its canvas: diagram-js's overlays,
 *  context pad and popup menu, the decision table, its context menu and the simulation add-on's panels, the modeler
 *  shell's dialogs and tooltips */
const LEFTOVER = '[class*="djs-"], [class*="tjs-"], [class*="dmn-sim"], .context-menu, [class*="cd-shell-"]';

/**
 * The user's first clicks on the model on screen, so its engine goes with what a click opens: on a diagram the
 * first shape is selected (diagram-js marks it; bpmn-js opens its context pad), on a decision table a rule's cell
 * takes the caret and its context menu opens
 */
async function touch(canvas: HTMLElement, notation: string): Promise<void> {
  if (notation === "dmn") {
    const cell = canvas.querySelector<HTMLElement>(".tjs-table tbody td.input-cell")!;
    await userEvent.click(cell);
    await userEvent.click(cell, { button: "right" });
    await expect.poll(() => canvas.querySelector(".context-menu"), { timeout: CASE_MS }).not.toBeNull();
    return;
  }
  const shape = canvas.querySelector<SVGGElement>(".djs-shape")!;
  await userEvent.click(shape);
  await expect
    .poll(() => canvas.querySelector(".djs-element.selected"), { timeout: CASE_MS, message: `${notation}: selected` })
    .not.toBeNull();
  if (notation === "bpmn")
    expect(canvas.querySelector(".djs-context-pad.open"), "the context pad opens").not.toBeNull();
}

test(
  "every engine leaves nothing behind when it goes, and after the first round more rounds add no document or window listener",
  { timeout: CASE_MS },
  async () => {
    const census = listenerCensus();
    const { canvas, chrome } = page();
    const specs = localSpecs();
    const round = async (): Promise<void> => {
      for (const notation of ROUND.slice(0, -1)) {
        const m = await mount(chrome, canvas, await specs(notation), MODELS[notation]!);
        if (notation === "dmn") {
          await (m.engine as unknown as { openDecisionTable(): Promise<boolean> }).openDecisionTable();
          await expect.poll(() => canvas.querySelector(".tjs-table"), { timeout: CASE_MS }).not.toBeNull();
        }
        await touch(canvas, notation);
        unmount(chrome, m);
        expect(canvas.children.length, `${notation}: #canvas empty`).toBe(0);
        // nothing of the engine outlives it elsewhere in the page: no overlay, popup, context menu or shell dialog
        expect(
          [...document.querySelectorAll(LEFTOVER)].map((el) => String(el.className)),
          `${notation}: nothing of diagram-js, the decision table or the modeler shell left in the page`,
        ).toEqual([]);
        for (const id of ["checks", "checks-toggle", "legend", "legend-toggle"]) {
          expect(document.querySelectorAll(`#${id}`).length, `${notation}: #${id} at most once`).toBeLessThanOrEqual(1);
        }
      }
    };
    await round();
    const afterFirst = census.live();
    await round();
    await round();
    expect(census.live(), "the same listeners after three rounds as after one").toEqual(afterFirst);
  },
);
