/**
 * The DMN widget's scenario outcome, from an evaluation as the simulation
 * add-on's store reports it, and why the widget does not ask the add-on to
 * evaluate a table at all (tableRefusal). Kept apart from engines/dmn.ts,
 * which mounts dmn-js, so a test reads it without a DOM.
 */
import { messageText } from "@designiq/decisions";
import { feelPlan, planRefusal } from "@designiq/decisions/feel-size";
import type { DecisionView } from "@designiq/notations/derive";
import type { EvaluationResult } from "@emaarco/dmn-js-simulation";

import type { ScenarioOutcome } from "../core/engine.ts";

export const scenarioOutcome = (r: EvaluationResult | null | undefined): ScenarioOutcome | undefined =>
  r
    ? {
        matched: [...r.matchedRuleIndices],
        reported: [...r.reportedRuleIndices],
        outputs: r.outputs,
        ...(r.aggregation ? { aggregation: r.aggregation } : {}),
        ...(r.violation ? { violation: messageText(r.violation) } : {}),
      }
    : undefined;

/** the slice of the add-on's model of the active table (its store's getModel()) a refusal reads */
export interface TableModelLike {
  decisionId: string;
  decisionName?: string;
  inputs: ReadonlyArray<{ id: string; label: string; expression: string }>;
  outputs: ReadonlyArray<{ id: string; name: string; label?: string }>;
  rules: ReadonlyArray<{ id: string; inputEntries: readonly string[]; outputEntries: readonly string[] }>;
}

/**
 * Why the engine does not evaluate the active table, in its words (@designiq/decisions/feel-size: a FEEL text of
 * more than 2,000 tokens, a column's expression or label of more than 2,000 characters, or a table that costs one
 * scenario more FEEL than it evaluates), or undefined where it does. The add-on parses every text it evaluates, on
 * the page's thread: Try a scenario asks this before it runs the table, and shows the sentence instead.
 */
export function tableRefusal(model: TableModelLike): string | undefined {
  const decision: DecisionView = {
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
  const view = { name: null, decisions: [decision], inputData: [], stats: { decisions: 1, inputData: 0, rules: 0 } };
  return planRefusal(feelPlan(view))?.message;
}
