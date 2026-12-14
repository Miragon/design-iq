/**
 * The simulation add-on as both dmn-js hosts mount it (lib/dmn-simulation.ts:
 * the SPA's editor and the decision widget construct their modeler with the
 * same views), on a table and a DRD the engine does not evaluate
 * (@designiq/decisions/feel-size). The add-on hands feelin the cells of a
 * number column as it builds its model of a table (its form's min and max),
 * when the table renders and on each edit: a cell of 16,000 words took 2.7
 * seconds on the page's thread, before Try a scenario could refuse. The
 * guards weigh the table first. What the add-on computed is what a test sees:
 * an over-cap cell that counts a list of ones gives a min where the add-on
 * reads it, none where it does not.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import * as Y from "yjs";

import type { EditorContext } from "../src/notations/registry.ts";
import { closeDom, host } from "./renderer-dom.ts";

after(closeDom);

(HTMLCanvasElement.prototype as unknown as { getContext(): null }).getContext = () => null;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `> count([1, 1, ...])`: `ones` ones, 2 * ones + 5 FEEL tokens, a number where feelin reads it */
const count = (ones: number): string => `&gt; count([${Array.from({ length: ones }, () => "1").join(", ")}])`;

/** an InputData `age`, a table `d` whose number column reads it (its one rule's cell `cell`), a literal `e` on `d` */
const dmn = (cell: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="defs" name="guard" namespace="http://x">
  <inputData id="InputData_age" name="Age"><variable id="v_age" name="age" typeRef="number" /></inputData>
  <decision id="d" name="D">
    <variable id="v_d" name="d" typeRef="string" />
    <informationRequirement id="ir_age"><requiredInput href="#InputData_age" /></informationRequirement>
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="Input_age" label="Age"><inputExpression id="e_age" typeRef="number"><text>age</text></inputExpression></input>
      <output id="Output_o" name="o" typeRef="string" />
      <rule id="R1"><inputEntry id="c1"><text>${cell}</text></inputEntry><outputEntry id="o1"><text>"a"</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="e" name="E">
    <variable id="v_e" name="e" typeRef="string" />
    <informationRequirement id="ir_d"><requiredDecision href="#d" /></informationRequirement>
    <literalExpression id="l_e"><text>d</text></literalExpression>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="drd">
      <dmndi:DMNShape id="s_age" dmnElementRef="InputData_age"><dc:Bounds height="45" width="125" x="100" y="300" /></dmndi:DMNShape>
      <dmndi:DMNShape id="s_d" dmnElementRef="d"><dc:Bounds height="80" width="180" x="80" y="150" /></dmndi:DMNShape>
      <dmndi:DMNShape id="s_e" dmnElementRef="e"><dc:Bounds height="80" width="180" x="80" y="20" /></dmndi:DMNShape>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>`;

interface Store {
  getModel(): { inputs: { min?: string; max?: string; typeRef: string }[] } | null;
  setValue(index: number, value: unknown): void;
  run(): unknown;
  getResult(): unknown;
}
interface Viewer {
  get(name: string, strict?: boolean): unknown;
}

/** the SPA's DMN editor on `xml`, and its modeler */
async function mount(xml: string) {
  const { default: DmnModeler } = await import("dmn-js/lib/Modeler");
  const { mountDmnEditor } = await import("../src/notations/dmn-editor.ts");
  type Modeler = InstanceType<typeof DmnModeler>;
  const modelers: Modeler[] = [];
  const importXML = DmnModeler.prototype.importXML;
  DmnModeler.prototype.importXML = function (this: Modeler, text: string) {
    modelers.push(this);
    return importXML.call(this, text);
  };
  try {
    const doc = new Y.Doc();
    doc.getText("content").insert(0, xml);
    const container = host("dmn-canvas");
    const context = {
      ytext: doc.getText("content"),
      doc,
      docPath: "processes/guard.dmn",
      onSyncError: assert.fail,
      onImportFailed: assert.fail,
      onBadgeClick: () => {},
      onSelectionChanged: () => {},
    } as unknown as EditorContext;
    const editor = await mountDmnEditor(container, context);
    await wait(300);
    const modeler = modelers[0]!;
    /** the table view of `d`, opened: its viewer, once the add-on read it */
    const table = async (): Promise<Viewer> => {
      const view = modeler.getViews().find((v) => v.type === "decisionTable" && v.element?.id === "d");
      assert.ok(view, "the table's view");
      await modeler.open(view);
      await wait(100);
      return modeler.getActiveViewer() as unknown as Viewer;
    };
    return { editor, container, modeler, table };
  } finally {
    DmnModeler.prototype.importXML = importXML;
  }
}

const REFUSED =
  "decision 'd' is not evaluated: rule 'R1', column 'Age' holds 2,005 FEEL tokens, over the bound of 2,000";

test("a table the engine evaluates: the add-on reads its number cells for the form's hints and runs it", async () => {
  const { editor, container, modeler, table } = await mount(dmn(count(990)));
  assert.equal(modeler.getActiveView()?.type, "drd", "the editor opens on the DRD");
  assert.ok(container.querySelector(".dmn-sim-decision-requirements-diagram-panel"), "the Simulate DRD card");
  const viewer = await table();
  const store = viewer.get("simulationStore") as Store;
  assert.equal(store.getModel()?.inputs[0]?.min, "990", "the add-on read the cell: > 990");
  assert.equal((viewer.get("dmnSimulationGuard", false) as { refusal?: string } | null)?.refusal, undefined);
  store.setValue(0, "1000");
  assert.ok(store.run(), "it runs");
  assert.equal(container.querySelector<HTMLElement>(".designiq-sim-refused")?.hidden, true, "no line above the table");
  editor.destroy();
});

test("a table the engine does not evaluate: the add-on never reads its cells, and its Run evaluates nothing", async () => {
  const { editor, container, table } = await mount(dmn(count(1_000)));
  const viewer = await table();
  const store = viewer.get("simulationStore") as Store;
  const model = store.getModel();
  assert.ok(model, "the form keeps its model: its inputs, their type");
  assert.equal(model.inputs[0]?.typeRef, "number");
  assert.equal(model.inputs[0]?.min, undefined, "no hint: the add-on did not read the cell (it would say 1000)");
  assert.equal((viewer.get("dmnSimulationGuard", false) as { refusal?: string } | null)?.refusal, REFUSED);
  store.setValue(0, "2000");
  assert.equal(store.run(), null, "Run evaluates nothing");
  assert.equal(store.getResult(), null);
  // the add-on's form shows above the table in the SPA: a line there says why its Simulate runs nothing (#576 review 2)
  const line = container.querySelector<HTMLElement>(".designiq-sim-refused");
  assert.ok(line && !line.hidden, "the line above the table");
  assert.equal(line.getAttribute("role"), "status");
  assert.equal(line.textContent, REFUSED);
  editor.destroy();
});

test("a guard whose add-on renamed its reader still keeps Run from a table the engine does not evaluate, and warns once (#576 review 2)", async () => {
  const { dmnSimulationViews } = await import("../src/lib/dmn-simulation.ts");
  const [, guardModule] = dmnSimulationViews.decisionTable.additionalModules as unknown as [
    unknown,
    { dmnSimulationGuard: [string, new (simulation: object, store: object, renderer: object, bus: object) => object] },
  ];
  const Guard = guardModule.dmnSimulationGuard[1];
  const words = Array.from({ length: 2_001 }, () => "w").join(" ");
  const model = {
    decisionId: "d",
    decisionName: "D",
    inputs: [{ id: "In", label: "Age", expression: "age" }],
    outputs: [{ id: "Out", name: "o", label: "o" }],
    rules: [{ id: "R1", inputEntries: [words], outputEntries: ['"a"'] }],
  };
  const runs: unknown[] = [];
  const store = { getModel: () => model, run: () => runs.push(1) };
  const warned: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void warned.push(args);
  try {
    const renderer = { getContainer: () => document.createElement("div") };
    const eventBus = { on: () => {} };
    new Guard({}, store, renderer, eventBus);
    new Guard({ reader: {} }, { ...store }, renderer, eventBus);
  } finally {
    console.warn = warn;
  }
  assert.equal(store.run(), null, "Run evaluates nothing");
  assert.deepEqual(runs, []);
  assert.equal(warned.length, 1, "one warning for the page");
});

test("a DRD the engine does not evaluate: the add-on builds no model of it, and its Simulate DRD card says why", async () => {
  const { editor, container, modeler } = await mount(dmn(count(1_000)));
  assert.equal(modeler.getActiveView()?.type, "drd");
  // the add-on's card, whose Run evaluates every decision of the file, is not there: the guard's says why instead
  const cards = container.querySelectorAll(".dmn-sim-decision-requirements-diagram-panel");
  assert.equal(cards.length, 1, "one card");
  assert.equal(cards[0]!.querySelector("input, button"), null, "no field, no Simulate (#576 review 2)");
  assert.equal(cards[0]!.querySelector("[role=status]")?.textContent, REFUSED);
  const drd = modeler.getActiveViewer() as unknown as Viewer;
  assert.equal((drd.get("dmnSimulationGuard", false) as { refusal?: string } | null)?.refusal, REFUSED);
  editor.destroy();
});
