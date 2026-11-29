/**
 * A text the modeler cannot hold whole (review H17): bpmn-js and dmn-js keep
 * the first element of an id and drop a shape they cannot draw, so the export
 * after a canvas edit used to write the text back without them, silently.
 *
 * Pinned on the engine with a modeler that reads like moddle (the second
 * element of an id is not in its model): the binding names what an export
 * would drop, writes nothing while the canvas shows that text and undoes a
 * canvas edit, and edits write again once the text is fixed. xmlLosses is
 * pinned on its own: what it calls a loss, and what it lets pass (a dangling
 * reference read as moddle reads it, a second shape of a drawn element, a
 * comment, an element in its xsi:type form, the shapes of a process no pool
 * shows).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as Y from "yjs";

import { bindBpmn } from "../src/bpmn-sync.ts";
import { lossyMessage } from "../src/model-sync.ts";
import { updateText } from "../src/text-diff.ts";
import { xmlLosses } from "../src/xml-losses.ts";

// the XML gate (looksWellFormedXml) asks DOMParser: every text here is well-formed
(globalThis as Record<string, unknown>).DOMParser = class {
  parseFromString() {
    return { getElementsByTagName: () => [] };
  }
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** one task per line, `<task id=".." x=".."/>`: the modeler keeps the first of an id, as moddle does */
function moddleLikeModeler() {
  let tasks = new Map<string, number>();
  const listeners = new Set<() => void>();
  const log = { imports: 0 };
  const xml = (): string =>
    `<definitions>\n${[...tasks].map(([id, x]) => `  <task id="${id}" x="${x}"/>\n`).join("")}</definitions>\n`;
  return {
    log,
    get: () => ({ viewbox: () => ({ x: 0, y: 0, width: 100, height: 100 }), zoom: () => undefined }),
    on: (_event: string, cb: () => void) => void listeners.add(cb),
    off: (_event: string, cb: () => void) => void listeners.delete(cb),
    async importXML(text: string) {
      log.imports++;
      tasks = new Map();
      for (const [, id, x] of text.matchAll(/<task id="([^"]+)" x="(\d+)"\/>/g)) {
        if (!tasks.has(id!)) tasks.set(id!, Number(x));
      }
    },
    async saveXML() {
      return { xml: xml() };
    },
    move(id: string, dx: number): void {
      tasks = new Map(tasks).set(id, (tasks.get(id) ?? 0) + dx);
      for (const listener of [...listeners]) listener();
    },
    canvas: xml,
  };
}

const TWICE = `<definitions>\n  <task id="A" x="1"/>\n  <task id="B" x="2"/>\n  <task id="A" x="3"/>\n</definitions>\n`;
const FIXED = `<definitions>\n  <task id="A" x="1"/>\n  <task id="B" x="2"/>\n  <task id="C" x="3"/>\n</definitions>\n`;

test("a text with an id twice: the canvas names the loss, writes nothing, undoes an edit; once fixed, edits write again", async () => {
  const doc = new Y.Doc();
  const ytext = doc.getText("content");
  ytext.insert(0, TWICE);
  const modeler = moddleLikeModeler();
  const notices: Array<string | null> = [];
  const failures: string[] = [];
  const unbind = bindBpmn(modeler as never, ytext, doc, undefined, (m) => failures.push(m), {
    onLossy: (message) => notices.push(message),
  });
  await wait(100);
  assert.deepEqual(notices, [lossyMessage(["'A'"])]);
  assert.match(
    notices[0] ?? "",
    /saving from it would drop 'A'\. Edits on the diagram are not saved until the source is fixed\./,
  );
  assert.deepEqual(failures, [], "the import itself went through: no import failure");

  const imports = modeler.log.imports;
  modeler.move("B", 40);
  await wait(800);
  assert.equal(ytext.toString(), TWICE, "the edit is not written: it would have dropped the second A");
  assert.ok(modeler.log.imports > imports, "the canvas draws the text again");
  assert.match(modeler.canvas(), /<task id="B" x="2"\/>/, "the move is undone on the canvas");
  assert.equal(notices.length, 1, "said once, not per edit");

  // someone fixes the source: the canvas holds it whole, the notice goes, edits write
  doc.transact(() => updateText(ytext, FIXED), "source view");
  await wait(800);
  assert.deepEqual(notices, [lossyMessage(["'A'"]), null]);
  modeler.move("B", 40);
  await wait(800);
  assert.match(ytext.toString(), /<task id="B" x="42"\/>/, "a canvas edit of a whole text is written");
  assert.match(ytext.toString(), /<task id="C" x="3"\/>/);
  unbind();
});

test("a text the modeler holds whole is never called lossy", async () => {
  const doc = new Y.Doc();
  const ytext = doc.getText("content");
  ytext.insert(0, FIXED);
  const modeler = moddleLikeModeler();
  const notices: Array<string | null> = [];
  const unbind = bindBpmn(modeler as never, ytext, doc, undefined, undefined, {
    onLossy: (message) => notices.push(message),
  });
  await wait(100);
  modeler.move("A", 1);
  await wait(800);
  assert.deepEqual(notices, []);
  assert.match(ytext.toString(), /<task id="A" x="2"\/>/);
  unbind();
});

test("lossyMessage names the first five losses and counts the rest", () => {
  assert.match(
    lossyMessage(["'a'", "'b'", "'c'", "'d'", "'e'", "'f'", "'g'"]),
    /drop 'a', 'b', 'c', 'd', 'e' and 2 more\./,
  );
});

const BPMN = (body: string, di: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D">
  <bpmn:process id="P">${body}</bpmn:process>
  <bpmndi:BPMNDiagram id="Dia"><bpmndi:BPMNPlane id="Pl" bpmnElement="P">${di}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
const shape = (id: string, of: string, bounds = true): string =>
  `<bpmndi:BPMNShape id="${id}" bpmnElement="${of}">${bounds ? '<dc:Bounds x="1" y="2" width="3" height="4"/>' : ""}</bpmndi:BPMNShape>`;

test("xmlLosses: an id fewer times, an element without an id, an element no longer drawn", () => {
  const twice = BPMN(
    '<bpmn:task id="T"/><bpmn:task id="T"><bpmn:documentation>x</bpmn:documentation></bpmn:task>',
    shape("T_di", "T"),
  );
  const once = BPMN('<bpmn:task id="T"/>', shape("T_di", "T"));
  assert.deepEqual(xmlLosses(twice, once), ["'T'", "a bpmn:documentation"]);
  const drawn = BPMN('<bpmn:task id="T"/><bpmn:task id="U"/>', shape("T_di", "T") + shape("U_di", "U", false));
  const undrawn = BPMN('<bpmn:task id="T"/><bpmn:task id="U"/>', shape("T_di", "T"));
  assert.deepEqual(xmlLosses(drawn, undrawn), ["the shape of 'U'"]);
});

test("xmlLosses: a crafted text of many '<' takes linear time, not a frozen editor (CodeQL js/polynomial-redos)", () => {
  // before: a tag name ran on over the next `<`, so each failed match rescanned the rest (60 KB took ~10 s)
  for (const text of ["<" + '<"'.repeat(30_000), '<"' + ' <=""'.repeat(15_000)]) {
    const started = performance.now();
    assert.deepEqual(xmlLosses(text, text), []);
    assert.ok(
      performance.now() - started < 1000,
      `${text.slice(0, 12)}…: ${Math.round(performance.now() - started)} ms`,
    );
  }
});

test("xmlLosses: what moddle drops without a loss passes, and so does another prefix, order or a comment", () => {
  // a reference to an id the text does not hold pointed at nothing
  const dangling = BPMN('<bpmn:task id="T"><bpmn:incoming>Flow_gone</bpmn:incoming></bpmn:task>', shape("T_di", "T"));
  assert.deepEqual(xmlLosses(dangling, BPMN('<bpmn:task id="T"/>', shape("T_di", "T"))), []);
  // ... while one to an element of the text is a loss
  const resolved = BPMN(
    '<bpmn:task id="T"><bpmn:incoming>F</bpmn:incoming></bpmn:task><bpmn:sequenceFlow id="F"/>',
    shape("T_di", "T"),
  );
  assert.deepEqual(xmlLosses(resolved, BPMN('<bpmn:task id="T"/><bpmn:sequenceFlow id="F"/>', shape("T_di", "T"))), [
    "a bpmn:incoming",
  ]);
  // a second shape of a drawn element, and one that names nothing, draw nothing more
  const extra = BPMN('<bpmn:task id="T"/>', shape("T_di", "T") + shape("T_di2", "T") + shape("ghost_di", "Ghost"));
  assert.deepEqual(xmlLosses(extra, BPMN('<bpmn:task id="T"/>', shape("T_di", "T"))), []);
  // the export's own prefix and order, and a comment or CDATA it drops
  const commented = `<?xml version="1.0"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D"><!-- <task id="Old"/> -->
  <process id="P"><task id="B"/><task id="A"><documentation><![CDATA[<task id="X"/>]]></documentation></task></process>
</definitions>`;
  const exported = `<?xml version="1.0"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D">
  <bpmn:process id="P"><bpmn:task id="A"><bpmn:documentation>&lt;task id="X"/&gt;</bpmn:documentation></bpmn:task><bpmn:task id="B"/></bpmn:process>
</bpmn:definitions>`;
  assert.deepEqual(xmlLosses(commented, exported), []);
  // an id spelled with an entity is the same id
  assert.deepEqual(xmlLosses('<a><b id="x&amp;y"/></a>', "<a><b id='x&#38;y'/></a>"), []);
});

test("xmlLosses: a reference is read as moddle reads it, its text exactly: one with spaces or a prefix points at nothing (review of H17)", () => {
  const exported = BPMN('<bpmn:task id="T"/><bpmn:sequenceFlow id="F"/>', shape("T_di", "T"));
  for (const text of ["\n        F\n      ", " F", "ns:F", "<![CDATA[ F]]>"]) {
    const spaced = BPMN(
      `<bpmn:task id="T"><bpmn:incoming>${text}</bpmn:incoming></bpmn:task><bpmn:sequenceFlow id="F"/>`,
      shape("T_di", "T"),
    );
    assert.deepEqual(xmlLosses(spaced, exported), [], JSON.stringify(text));
  }
  // an entity spells the id itself: it resolves, and its drop is a loss
  const spelled = BPMN(
    '<bpmn:task id="T"><bpmn:incoming>&#70;</bpmn:incoming></bpmn:task><bpmn:sequenceFlow id="F"/>',
    shape("T_di", "T"),
  );
  assert.deepEqual(xmlLosses(spelled, exported), ["a bpmn:incoming"]);
});

test("xmlLosses: an element and its xsi:type form are one element, as moddle writes either (review of H17)", () => {
  // MIWG C.8.1: a substitute is written as its property with the type
  const owner = (expression: string): string =>
    BPMN(
      `<bpmn:userTask id="T"><bpmn:potentialOwner id="O"><bpmn:resourceAssignmentExpression id="R">${expression}` +
        "</bpmn:resourceAssignmentExpression></bpmn:potentialOwner></bpmn:userTask>",
      shape("T_di", "T"),
    );
  assert.deepEqual(
    xmlLosses(
      owner("<bpmn:formalExpression>manager</bpmn:formalExpression>"),
      owner('<bpmn:expression xsi:type="bpmn:tFormalExpression">manager</bpmn:expression>'),
    ),
    [],
  );
  // the property's own type is written without one
  const lanes = (child: string): string =>
    BPMN(
      `<bpmn:laneSet><bpmn:lane id="L">${child}<bpmn:lane id="L2"/></bpmn:childLaneSet></bpmn:lane></bpmn:laneSet>`,
      "",
    );
  assert.deepEqual(xmlLosses(lanes('<bpmn:childLaneSet xsi:type="bpmn:tLaneSet">'), lanes("<bpmn:childLaneSet>")), []);
  // and an element of neither name is still missed
  assert.deepEqual(xmlLosses(owner("<bpmn:formalExpression>manager</bpmn:formalExpression>"), owner("")), [
    "a bpmn:formalExpression",
  ]);
});

/** a collaboration whose pool shows process P; process Q beside it is in no pool */
const POOLED = (q: string, di: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" processRef="P"/></bpmn:collaboration>
  <bpmn:process id="P"><bpmn:task id="T"/></bpmn:process>
  <bpmn:process id="Q">${q}</bpmn:process>
  <bpmndi:BPMNDiagram id="Dia"><bpmndi:BPMNPlane id="Pl" bpmnElement="C">${shape("Pool_di", "Pool")}${shape("T_di", "T")}${di}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

test("xmlLosses: the shapes of a process no pool shows are dropped by every bpmn-js save: no loss to lock on (review of H17)", () => {
  // elements outside the pools (Signavio, Trisotech): bpmn-js draws none of them
  const outside = POOLED('<bpmn:textAnnotation id="Note"/>', shape("Note_di", "Note"));
  assert.deepEqual(xmlLosses(outside, POOLED('<bpmn:textAnnotation id="Note"/>', "")), []);
  // a shape the canvas cannot draw in a process it does draw is still one
  const pooled = POOLED("", "").replace('<bpmn:task id="T"/>', '<bpmn:task id="T"/><bpmn:task id="U"/>');
  const unbounded = pooled.replace("</bpmndi:BPMNPlane>", `${shape("U_di", "U", false)}</bpmndi:BPMNPlane>`);
  assert.deepEqual(xmlLosses(unbounded, pooled), ["the shape of 'U'"]);
  // and so is one of a process a pool names, though the canvas drew none of it
  const named = outside.replace(
    '<bpmn:participant id="Pool" processRef="P"/>',
    '<bpmn:participant id="Pool" processRef="P"/><bpmn:participant id="Other" processRef="Q"/>',
  );
  assert.deepEqual(xmlLosses(named, named.replace(shape("Note_di", "Note"), "")), ["the shape of 'Note'"]);
});
