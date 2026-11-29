/**
 * A model the visual editor cannot hold whole (review H17), with the real
 * bpmn-js and dmn-js apps/web mounts, under jsdom (test/renderer-dom.ts).
 * bpmn-js keeps the first element of an id and drops a shape it cannot draw
 * (no dc:Bounds) along with the edges at it; dmn-js keeps the first rule of
 * an id. A canvas edit then saved the model without them, silently.
 *
 * Pinned: the binding names what an export would drop (onLossy), the canvas
 * writes nothing while it shows such a text and an edit on it is undone, and
 * every example model and validator fixture imports without the notice: the
 * benign warnings of bpmn-js (an attribute it does not know) lock nothing.
 * The bpmn-js and dmn-js projects' own test fixtures (378 BPMN, 126 DMN) were
 * run the same way for the change: each one that locks loses an element or a
 * shape on export, and none of the benign warnings (an unresolved reference,
 * a second DI of an element, a DI without an element, an unknown attribute)
 * locks.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as Y from "yjs";

import { closeDom, host } from "./renderer-dom.ts";

after(closeDom);

// bpmn-js asks a 2D canvas for nothing it needs here; jsdom has none and logs each call
(HTMLCanvasElement.prototype as unknown as { getContext(): null }).getContext = () => null;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const example = (name: string): string => readFileSync(join(ROOT, "process-documentation/processes", name), "utf8");
const ORDER = example("order-to-cash.bpmn");
const CREDIT = example("credit-limit-check.dmn");

interface Diagram {
  get(name: "elementRegistry"): { get(id: string): unknown };
  get(name: "modeling"): { moveElements(elements: unknown[], delta: { x: number; y: number }): void };
}

function room(text: string) {
  const doc = new Y.Doc();
  doc.getText("content").insert(0, text);
  return { doc, ytext: doc.getText("content") };
}

const move = (diagram: Diagram, id: string): void => {
  const element = diagram.get("elementRegistry").get(id);
  assert.ok(element, id);
  diagram.get("modeling").moveElements([element], { x: 40, y: 30 });
};

/** bpmn-js bound to `text`: the notices it gave, its modeler */
async function bpmnOn(text: string) {
  const { default: BpmnModeler } = await import("bpmn-js/lib/Modeler.js");
  const { bindBpmn } = await import("@designiq/live-client/bpmn-sync");
  const { doc, ytext } = room(text);
  const modeler = new BpmnModeler({ container: host("bpmn-canvas") }) as unknown as Diagram;
  const notices: Array<string | null> = [];
  const failures: string[] = [];
  const unbind = bindBpmn(modeler as never, ytext, doc, undefined, (m: string) => failures.push(m), {
    onLossy: (message: string | null) => notices.push(message),
  });
  await wait(400);
  return { doc, ytext, modeler, notices, failures, unbind };
}

test("bpmn-js: a second task under a task's id: the notice names it, a move on the canvas writes nothing", async () => {
  const copied = ORDER.replace(
    '<bpmn:subProcess id="EventSubProcess_customer_support"',
    '<bpmn:task id="Task_validate_order" name="Ship order"><bpmn:documentation>ships it</bpmn:documentation></bpmn:task>\n    <bpmn:subProcess id="EventSubProcess_customer_support"',
  );
  const peer = await bpmnOn(copied);
  assert.deepEqual(peer.failures, []);
  assert.equal(peer.notices.length, 1);
  assert.match(peer.notices[0] ?? "", /saving from it would drop 'Task_validate_order', a bpmn:documentation\./);
  move(peer.modeler, "Task_check_credit");
  await wait(1200);
  assert.equal(peer.ytext.toString(), copied, "the second task and its documentation stay in the text");
  // the source is fixed: the canvas holds the text whole again, and its edits write
  peer.doc.transact(() => {
    peer.ytext.delete(0, peer.ytext.length);
    peer.ytext.insert(0, ORDER);
  }, "source view");
  await wait(1200);
  assert.deepEqual(peer.notices.at(-1), null);
  move(peer.modeler, "Task_check_credit");
  await wait(1200);
  assert.notEqual(peer.ytext.toString(), ORDER, "a canvas edit of a whole text is written");
  peer.unbind();
});

test("bpmn-js: a BPMNShape without dc:Bounds: the shape and the edges at it would go; the canvas writes nothing", async () => {
  const shape = /(<bpmndi:BPMNShape id="[^"]+" bpmnElement="Task_validate_order"[^>]*>)\s*<dc:Bounds[^>]*\/>/.exec(
    ORDER,
  );
  assert.ok(shape);
  const unbounded = ORDER.replace(shape[0], shape[1]!);
  const peer = await bpmnOn(unbounded);
  assert.match(
    peer.notices[0] ?? "",
    /drop the shape of 'Task_validate_order', the edge of 'Flow_validate', the edge of 'Flow_to_credit'\./,
  );
  move(peer.modeler, "Task_check_credit");
  await wait(1200);
  assert.equal(peer.ytext.toString(), unbounded);
  peer.unbind();
});

test("dmn-js: a second rule under a rule's id: the notice names it, a move in the DRD writes nothing", async () => {
  const { default: DmnModeler } = await import("dmn-js/lib/Modeler");
  const { bindDmn } = await import("@designiq/live-client/dmn-sync");
  const rule = /\s*<rule id="Rule_blocked_customer">[\s\S]*?<\/rule>/.exec(CREDIT);
  assert.ok(rule);
  const copied = CREDIT.replace(rule[0], rule[0] + rule[0]);
  const { doc, ytext } = room(copied);
  const modeler = new DmnModeler({ container: host("dmn-canvas") }) as unknown as {
    getActiveViewer(): Diagram;
    getActiveView(): { type: string };
  };
  const notices: Array<string | null> = [];
  const unbind = bindDmn(modeler as never, ytext, doc, undefined, undefined, {
    onLossy: (message: string | null) => notices.push(message),
  });
  await wait(600);
  assert.equal(notices.length, 1);
  assert.match(notices[0] ?? "", /saving from it would drop 'Rule_blocked_customer'/);
  assert.equal(modeler.getActiveView().type, "drd");
  move(modeler.getActiveViewer(), "credit-limit-check");
  await wait(1200);
  assert.equal(ytext.toString(), copied, "the second rule stays in the text");
  unbind();
});

/** every .bpmn and .dmn below `dir` */
function modelsIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return modelsIn(path);
    return /\.(bpmn|dmn)$/.test(name) ? [path] : [];
  });
}

test("every example model and valid fixture imports whole: no notice, whatever warnings bpmn-js gives", async () => {
  const { default: BpmnModeler } = await import("bpmn-js/lib/Modeler.js");
  const { default: DmnModeler } = await import("dmn-js/lib/Modeler");
  const { bindBpmn } = await import("@designiq/live-client/bpmn-sync");
  const { bindDmn } = await import("@designiq/live-client/dmn-sync");
  const files = [
    ...modelsIn(join(ROOT, "process-documentation")),
    ...modelsIn(join(ROOT, "packages/validator/test/fixtures/content-repo")),
    ...modelsIn(join(ROOT, "apps/live-host/test/fixtures")),
  ];
  assert.ok(files.length >= 8, `${files.length} models`);
  for (const file of files) {
    const { doc, ytext } = room(readFileSync(file, "utf8"));
    const dmn = file.endsWith(".dmn");
    const modeler = dmn
      ? new DmnModeler({ container: host("dmn-canvas") })
      : new BpmnModeler({ container: host("bpmn-canvas") });
    const notices: Array<string | null> = [];
    const failures: string[] = [];
    const unbind = (dmn ? bindDmn : bindBpmn)(
      modeler as never,
      ytext,
      doc,
      undefined,
      (m: string) => failures.push(m),
      {
        onLossy: (message: string | null) => notices.push(message),
      },
    );
    await wait(300);
    assert.deepEqual([notices, failures], [[], []], file.slice(ROOT.length));
    unbind();
  }
});
