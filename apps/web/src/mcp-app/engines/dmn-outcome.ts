/**
 * The DMN widget's scenario outcome, from an evaluation as the simulation
 * add-on's store reports it, and why the widget does not ask the add-on to
 * evaluate a table at all (tableRefusal). Kept apart from engines/dmn.ts,
 * which mounts dmn-js, so a test reads it without a DOM.
 */
import { messageText } from "@designiq/decisions";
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

/**
 * Why the engine does not evaluate the active table, in its words (lib/dmn-simulation-guard.ts), or undefined where
 * it does: Try a scenario asks it of the add-on's model before it runs the table, and shows the sentence instead
 */
export { type TableModelLike, tableRefusal } from "../../lib/dmn-simulation-guard.ts";
