/**
 * The DMN simulation add-on (@emaarco/dmn-js-simulation), mounted the way a
 * decision table actually works — used by BOTH dmn-js hosts: the live editor
 * (notations/dmn-editor.ts) and the MCP-App decision widget
 * (mcp-app/engines/dmn.ts).
 *
 * A rule with `-` in a column reads nothing there, so for
 * `Rule 1: jahreszeit = "winter"` the season alone IS the whole scenario — the
 * other columns are not inputs the user owes the table. Since 0.3 the add-on
 * agrees natively: an empty input runs as FEEL `null` (matching `-` cells and
 * nothing else) in both the decision-table form and the DRD panel, the same way
 * @designiq/decisions reports what a scenario left unset rather than refusing to
 * run it (`simulateDecision`, `missingInputs`). That covers an agent-supplied
 * partial scenario (`open_decision_modeler` with a `scenario`) too — no store
 * override needed any more.
 *
 * Each view also mounts a guard after the add-on, which weighs a table or a
 * DRD before the add-on reads it (TableSimulationGuard, DrdSimulationGuard):
 * the add-on hands feelin the texts of a table as it builds its model and
 * evaluates every text on Run, on the page's thread.
 */
import DmnSimulationModule from "@emaarco/dmn-js-simulation";
import type { DmnOptions } from "dmn-js/lib/Modeler";

import {
  drdRefusal,
  type ModdleDefinitions,
  type ModdleTable,
  type TableModelLike,
  tableModelOf,
  tableRefusal,
} from "./dmn-simulation-guard.ts";

/**
 * The add-on's services the guards wrap, read by the names its 0.5.1 bundle
 * gives them (private in its declarations, like the engine steps
 * @designiq/decisions/engine.ts reads): the table view's TableSimulation
 * (`dmnSimulationTable`) reads its model with `reader`, whose `builder`
 * builds each input; the DRD view's DecisionRequirementsDiagramSimulation
 * (`dmnSimulationDecisionRequirementsDiagram`) reads its model with `reader`.
 * A release that renames them leaves a guard without its hooks (it warns
 * once on the console, and a table's Run still weighs the model the add-on
 * built), and test/dmn-simulation-guard-dom.test.ts fails.
 */
interface TableSimulationLike {
  reader?: {
    readDecisionTable(table: ModdleTable): unknown;
    builder?: { buildInput(input: { typeRef?: string }, n: number, rules: unknown): object };
  };
}
interface DrdSimulationLike {
  reader?: { readDecisionRequirementsDiagram(definitions: ModdleDefinitions): unknown };
}
interface TableStoreLike {
  getModel(): TableModelLike | null;
  run(): unknown;
}
interface ContainerLike {
  getContainer(): HTMLElement;
}
interface EventBusLike {
  on(event: string, priority: number, callback: () => void): void;
}

let warned = false;
/** the add-on no longer has a service a guard wraps: said once on the console, as nothing else shows it */
function warnUnhooked(what: string): void {
  if (warned) return;
  warned = true;
  console.warn(`designIQ: the DMN simulation add-on has no ${what}, so a decision too large is weighed on Run only`);
}

/** a status line of the guard's, outside the add-on's own rendering: why the engine does not evaluate */
function refusalLine(): { element: HTMLElement; show(refusal: string | undefined): void } {
  const element = document.createElement("p");
  element.className = "designiq-sim-refused";
  element.setAttribute("role", "status");
  element.hidden = true;
  return {
    element,
    show(refusal) {
      element.hidden = refusal === undefined;
      // written when it changes only: a screen reader speaks a status line again on each write
      if (element.textContent !== (refusal ?? "")) element.textContent = refusal ?? "";
    },
  };
}

/**
 * The table view's guard (lib/dmn-simulation-guard.ts): before the add-on
 * builds its model of the table on screen, the table is weighed. One the
 * engine does not evaluate gets its model without the min and max hints of
 * its form, which the add-on reads with feelin, and its store's Run evaluates
 * nothing; a line above the add-on's form says why (the widget hides both and
 * says it in its Try a scenario). `refusal` holds the reason, as of the last
 * build.
 */
class TableSimulationGuard {
  static $inject = ["dmnSimulationTable", "simulationStore", "renderer", "eventBus"];
  refusal: string | undefined;

  constructor(simulation: TableSimulationLike, store: TableStoreLike, renderer: ContainerLike, eventBus: EventBusLike) {
    // the line goes above the add-on's form, in the container table-js renders the table into: Inferno hydrates a
    // container that holds a node when it renders into it afresh, so the line leaves it while the table is rendered
    const line = refusalLine();
    const container = renderer.getContainer();
    eventBus.on("root.added", 1500, () => line.element.remove());
    eventBus.on("root.added", 500, () => container.prepend(line.element));
    // Run weighs the model the add-on built (its strings, trimmed as the guard reads them), hooks or none
    let weighed: { model: object; refusal: string | undefined } | undefined;
    const run = store.run.bind(store);
    store.run = () => {
      const model = store.getModel();
      if (model && weighed?.model !== model) weighed = { model, refusal: tableRefusal(model) };
      const refusal = model ? weighed?.refusal : undefined;
      line.show(refusal);
      return refusal === undefined ? run() : null;
    };
    const reader = simulation.reader;
    const builder = reader?.builder;
    if (!reader || !builder) {
      warnUnhooked("table reader");
      return;
    }
    const read = reader.readDecisionTable.bind(reader);
    const buildInput = builder.buildInput.bind(builder);
    let refused = false;
    // as a string column, which the add-on gives no hints and so reads no cell of, then with its own type again
    builder.buildInput = (input, n, rules) =>
      refused
        ? { ...buildInput({ ...input, typeRef: "string" }, n, rules), typeRef: input.typeRef || "string" }
        : buildInput(input, n, rules);
    reader.readDecisionTable = (table) => {
      this.refusal = table?.$type === "dmn:DecisionTable" ? tableRefusal(tableModelOf(table)) : undefined;
      refused = this.refusal !== undefined;
      line.show(this.refusal);
      try {
        return read(table);
      } finally {
        refused = false;
      }
    };
  }
}

/**
 * The DRD view's guard: a DRD the engine does not evaluate gets no model, so
 * the add-on builds none of its tables and shows no "Simulate DRD" card, whose
 * Run would evaluate every decision of the file. Where the add-on would show
 * that card (two decisions or more, an InputData), the guard's card says why,
 * in the same place
 */
class DrdSimulationGuard {
  static $inject = ["dmnSimulationDecisionRequirementsDiagram", "canvas"];
  refusal: string | undefined;

  constructor(simulation: DrdSimulationLike, canvas: ContainerLike) {
    const reader = simulation.reader;
    if (!reader) {
      warnUnhooked("DRD reader");
      return;
    }
    const line = refusalLine();
    const card = document.createElement("div");
    card.className = "dmn-sim-decision-requirements-diagram-panel";
    card.hidden = true;
    const title = document.createElement("div");
    title.className = "dmn-sim-decision-requirements-diagram-title";
    title.textContent = "Simulate DRD";
    card.append(title, line.element);
    const read = reader.readDecisionRequirementsDiagram.bind(reader);
    reader.readDecisionRequirementsDiagram = (definitions) => {
      this.refusal = definitions?.$type === "dmn:Definitions" ? drdRefusal(definitions) : undefined;
      const elements = definitions?.drgElement ?? [];
      const simulatable =
        elements.filter((e) => e.$type === "dmn:Decision").length > 1 &&
        elements.some((e) => e.$type === "dmn:InputData");
      line.show(this.refusal);
      card.hidden = this.refusal === undefined || !simulatable;
      if (!card.hidden && !card.isConnected) canvas.getContainer().append(card);
      return this.refusal === undefined ? read(definitions) : null;
    };
  }
}

/** the per-view dmn-js options both hosts construct their modeler with: the add-on, then its guard */
export const dmnSimulationViews = {
  drd: {
    additionalModules: [
      DmnSimulationModule.decisionRequirementsDiagram,
      { __init__: ["dmnSimulationGuard"], dmnSimulationGuard: ["type", DrdSimulationGuard] },
    ],
  },
  decisionTable: {
    additionalModules: [
      DmnSimulationModule.decisionTable,
      { __init__: ["dmnSimulationGuard"], dmnSimulationGuard: ["type", TableSimulationGuard] },
    ],
  },
} satisfies Pick<DmnOptions, "drd" | "decisionTable">;
