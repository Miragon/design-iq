/**
 * Why the engine does not evaluate a decision table, or a whole DRD, read
 * from dmn-moddle's business objects before the simulation add-on
 * (@emaarco/dmn-js-simulation) builds its model of them
 * (@designiq/decisions/feel-size: a FEEL text too large for feelin, a
 * column's expression or label of more than 2,000 characters, or more FEEL
 * than one scenario may take). The add-on hands feelin the cells of a number
 * or date column as it builds its model of a table (the min and max hints of
 * its form), on the page's thread, when the table renders and on each edit of
 * it, and its Run evaluates every text: a cell of 16,000 words took 2.7
 * seconds to build, of 64,000 words 49 seconds. So the guards of
 * lib/dmn-simulation.ts weigh the business object first. DOM-free and
 * add-on-free: a test reads it without either.
 */
import { feelPlan, planRefusal } from "@designiq/decisions/feel-size";
import type { DecisionInputData, DecisionView, DerivedDecision } from "@designiq/notations/derive";

/** the slice of the add-on's model of a table a refusal reads: its store's getModel(), or tableModelOf */
export interface TableModelLike {
  decisionId: string;
  decisionName?: string;
  inputs: ReadonlyArray<{ id: string; label: string; expression: string }>;
  outputs: ReadonlyArray<{ id: string; name: string; label?: string }>;
  rules: ReadonlyArray<{ id: string; inputEntries: readonly string[]; outputEntries: readonly string[] }>;
}

/** a FEEL text's element as dmn-moddle reads it */
interface ModdleText {
  text?: string;
}

/** a dmn:DecisionTable as dmn-moddle reads it: the fields a refusal reads */
export interface ModdleTable {
  $type?: string;
  $parent?: { id?: string; name?: string };
  input?: ReadonlyArray<{ id?: string; label?: string; inputExpression?: ModdleText }>;
  output?: ReadonlyArray<{ id?: string; name?: string; label?: string }>;
  rule?: ReadonlyArray<{ id?: string; inputEntry?: readonly ModdleText[]; outputEntry?: readonly ModdleText[] }>;
}

/** a dmn:Definitions as dmn-moddle reads it: its decisions and its InputData */
export interface ModdleDefinitions {
  $type?: string;
  drgElement?: ReadonlyArray<{
    $type?: string;
    id?: string;
    name?: string;
    variable?: { name?: string };
    decisionLogic?: ModdleTable | (ModdleText & { $type?: string });
  }>;
}

/** a text as the add-on's reader reads it (entryText), trimmed: dmn-moddle keeps the XML's indentation around it */
const textOf = (element: ModdleText | undefined): string => (element?.text ?? "").trim();

/**
 * A table's model as the add-on's reader builds it (DmnModdleReader, 0.5.1), its strings alone: the same ids, labels
 * and names, with the same defaults (a label is the expression where it has none), and no FEEL read
 */
export function tableModelOf(table: ModdleTable): TableModelLike {
  const rules = (table.rule ?? []).map((rule, r) => ({
    id: rule.id || `rule_${r}`,
    inputEntries: (rule.inputEntry ?? []).map(textOf),
    outputEntries: (rule.outputEntry ?? []).map(textOf),
  }));
  return {
    decisionId: table.$parent?.id ?? "",
    decisionName: table.$parent?.name ?? "",
    inputs: (table.input ?? []).map((input, n) => {
      const expression = textOf(input.inputExpression);
      return { id: input.id || `input_${n}`, label: input.label || expression || `Input ${n + 1}`, expression };
    }),
    outputs: (table.output ?? []).map((output, n) => {
      const name = output.name || output.label || `Output ${n + 1}`;
      return { id: output.id || `output_${n}`, name, label: output.label || name };
    }),
    rules,
  };
}

/** a table's model as a decision of @designiq/notations/derive, as much of it as the engine's plan reads */
function decisionOf(model: TableModelLike): DecisionView {
  return {
    id: model.decisionId,
    name: model.decisionName || null,
    variable: model.decisionId,
    typeRef: "",
    kind: "decisionTable",
    inputs: model.inputs.map((input) => ({ ...input, typeRef: "", inputValues: [] })),
    outputs: model.outputs.map((output) => ({ ...output, label: output.label ?? "", typeRef: "", outputValues: [] })),
    rules: model.rules.map((rule) => ({ id: rule.id, when: [...rule.inputEntries], then: [...rule.outputEntries] })),
    requires: { inputData: [], decisions: [] },
  };
}

/**
 * the add-on runs the engine's own DecisionTableEvaluator, which binds every input column's expression and label for
 * each output cell it evaluates (the platform's walk binds a cell the names it reads alone)
 */
const ADD_ON = { outputNames: "every" } as const;

const viewOf = (decisions: DecisionView[], inputData: DecisionInputData[] = []): DerivedDecision => ({
  name: null,
  decisions,
  inputData,
  stats: { decisions: decisions.length, inputData: inputData.length, rules: 0 },
});

/**
 * Why the engine does not evaluate a table alone, in its words, or undefined where it does: what the add-on's table
 * form runs (its store's run), and what Try a scenario of the widget runs
 */
export function tableRefusal(model: TableModelLike): string | undefined {
  return planRefusal(feelPlan(viewOf([decisionOf(model)]), ADD_ON))?.message;
}

/**
 * Why the engine does not evaluate a DRD, in its words, or undefined where it does: every decision table and literal
 * expression of the file, with the names of its InputData and decisions as the add-on's DRD reader names them (a
 * variable's name, else the element's name, else its id), which is what the add-on's "Simulate DRD" runs
 */
export function drdRefusal(definitions: ModdleDefinitions): string | undefined {
  const decisions: DecisionView[] = [];
  const inputData: DecisionInputData[] = [];
  for (const element of definitions.drgElement ?? []) {
    const id = element.id ?? "";
    const variable = element.variable?.name || element.name || id;
    if (element.$type === "dmn:InputData") inputData.push({ id, name: element.name ?? null, variable, typeRef: "" });
    if (element.$type !== "dmn:Decision") continue;
    const logic = element.decisionLogic;
    if (logic?.$type === "dmn:DecisionTable") {
      const table = decisionOf(tableModelOf({ ...(logic as ModdleTable), $parent: { id, name: element.name ?? "" } }));
      decisions.push({ ...table, variable });
    } else if (logic?.$type === "dmn:LiteralExpression") {
      decisions.push({
        ...decisionOf({ decisionId: id, inputs: [], outputs: [], rules: [] }),
        variable,
        kind: "literalExpression",
        expression: (logic as ModdleText).text ?? "",
      });
    }
  }
  return planRefusal(feelPlan(viewOf(decisions, inputData), ADD_ON))?.message;
}
