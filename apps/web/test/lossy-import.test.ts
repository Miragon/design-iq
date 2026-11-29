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
 * The bpmn-js and dmn-js projects' own test fixtures (379 BPMN, 126 DMN) and
 * the MIWG reference models were run the same way: each one that locks loses
 * an element or a shape on export and fails the validator with an ERROR, and
 * none of the benign warnings (an unresolved reference, a second DI of an
 * element, a DI without an element, an unknown attribute) locks.
 *
 * The review of the change: what locked without a loss locks no more (a
 * padded reference, a formalExpression bpmn-js writes in its xsi:type form,
 * the shapes of a process no pool shows, which every bpmn-js save drops), and
 * the MCP widget's dmn engine, which has no live binding, judges each text it
 * imports as the binding does: a lossy one saves nothing.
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

test("bpmn-js: valid models the canvas reads whole stay editable (review of H17): a padded reference, a formalExpression, elements outside the pools", async () => {
  // a reference with spaces around its id, as hand edits leave it: moddle resolves nothing, nothing is lost
  const padded = ORDER.replace(
    "<bpmn:incoming>Flow_validate</bpmn:incoming>",
    "<bpmn:incoming>\n        Flow_validate\n      </bpmn:incoming>",
  );
  // MIWG C.8.1: bpmn-js writes a formalExpression back as an expression with its xsi:type
  const owned = ORDER.replace(
    '<bpmn:userTask id="Task_validate_order" name="Validate order">',
    '<bpmn:userTask id="Task_validate_order" name="Validate order"><bpmn:potentialOwner id="Owner_1">' +
      '<bpmn:resourceAssignmentExpression id="Assignment_1"><bpmn:formalExpression>manager</bpmn:formalExpression>' +
      "</bpmn:resourceAssignmentExpression></bpmn:potentialOwner>",
  );
  // bpmn-js's message-marker fixture, MIWG B.1.0: a process no pool shows, its elements drawn on the plane
  const outside = ORDER.replace(
    "<bpmn:process ",
    '<bpmn:process id="Process_outside"><bpmn:textAnnotation id="Note_outside"><bpmn:text>outside</bpmn:text>' +
      "</bpmn:textAnnotation></bpmn:process>\n  <bpmn:process ",
  ).replace(
    "</bpmndi:BPMNPlane>",
    '<bpmndi:BPMNShape id="Note_outside_di" bpmnElement="Note_outside"><dc:Bounds x="10" y="10" width="100" height="30" />' +
      "</bpmndi:BPMNShape></bpmndi:BPMNPlane>",
  );
  for (const [what, text] of [
    ["a padded reference", padded],
    ["a formalExpression", owned],
    ["elements outside the pools", outside],
  ] as const) {
    assert.notEqual(text, ORDER, what);
    const peer = await bpmnOn(text);
    assert.deepEqual([peer.notices, peer.failures], [[], []], what);
    move(peer.modeler, "Task_check_credit");
    await wait(1200);
    assert.notEqual(peer.ytext.toString(), text, `${what}: a canvas edit is written`);
    peer.unbind();
  }
});

test("the MCP widget's dmn engine (review of H17): a rule's id twice, one edit in the DRD: nothing saved, the notice up", async () => {
  const { default: DmnModeler } = await import("dmn-js/lib/Modeler");
  const { mountDmnEngine } = await import("../src/mcp-app/engines/dmn.ts");
  const { createWidgetLifecycle, LOSSY_TOAST } = await import("../src/mcp-app/core/lifecycle.ts");
  const { fakeBridge, fakeChrome, fakeClaim, TIMING } = await import("./fakes.ts");
  // the engine keeps its dmn-js instance to itself: the test edits through it
  const modelers: Array<{ getActiveViewer(): Diagram; getActiveView(): { type: string } }> = [];
  const prototype = DmnModeler.prototype as unknown as { importXML(...args: unknown[]): Promise<unknown> };
  const importXML = prototype.importXML;
  prototype.importXML = function (this: never, ...args: unknown[]) {
    if (!modelers.includes(this)) modelers.push(this);
    return importXML.apply(this, args);
  };
  try {
    const rule = /\s*<rule id="Rule_blocked_customer">[\s\S]*?<\/rule>/.exec(CREDIT);
    assert.ok(rule);
    // the copy is edited: the only place its new output lives
    const copied = CREDIT.replace(rule[0], rule[0] + rule[0].replace(/"blocked"/, '"blocked, call the customer"'));
    assert.notEqual(copied, CREDIT.replace(rule[0], rule[0] + rule[0]));
    const bridge = fakeBridge();
    bridge.onLoad(async () => ({ path: "processes/credit-limit-check.dmn", content: copied, baseVersion: "b1" }));
    const chrome = fakeChrome();
    const lc = createWidgetLifecycle({
      readonly: false,
      noun: "decision",
      mountEngine: (readonly) => mountDmnEngine(host("dmn-canvas"), readonly),
      bridge: bridge.bridge,
      claim: fakeClaim().claim,
      chrome: chrome.port,
      timing: { ...TIMING, autosaveMs: 50 },
    });
    await lc.load({ repo: "acme/models", id: "credit-limit-check" });
    const notice = chrome.toasts.find((t) => t.key === LOSSY_TOAST);
    assert.match(notice?.title ?? "", /saving from it would drop 'Rule_blocked_customer'/);
    const modeler = modelers.at(-1);
    assert.ok(modeler);
    assert.equal(modeler.getActiveView().type, "drd");
    move(modeler.getActiveViewer(), "credit-limit-check");
    await wait(600);
    await lc.save();
    await lc.flushNow();
    assert.deepEqual(bridge.saves, [], "the widget saved nothing that would drop the edited copy");
    assert.equal(lc.state().dirty, false);
  } finally {
    prototype.importXML = importXML;
  }
});
