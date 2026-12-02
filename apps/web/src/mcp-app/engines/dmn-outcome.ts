/**
 * The DMN widget's scenario outcome, from an evaluation as the simulation
 * add-on's store reports it. Kept apart from engines/dmn.ts, which mounts
 * dmn-js, so a test reads it without a DOM.
 */
import { messageText } from "@designiq/decisions";
import type { Message } from "@emaarco/dmn-js-simulation";

import type { ScenarioOutcome } from "../core/engine.ts";

/** an evaluation as the add-on's store reports it (EvaluationResult) */
export interface EvaluationLike {
  matchedRuleIndices: number[];
  reportedRuleIndices: number[];
  outputs: Array<Record<string, unknown>>;
  aggregation?: { fn: string; output: string; value: number | null };
  violation?: Message;
}

export const scenarioOutcome = (r: EvaluationLike | null | undefined): ScenarioOutcome | undefined =>
  r
    ? {
        matched: [...r.matchedRuleIndices],
        reported: [...r.reportedRuleIndices],
        outputs: r.outputs,
        ...(r.aggregation ? { aggregation: r.aggregation } : {}),
        ...(r.violation ? { violation: messageText(r.violation) } : {}),
      }
    : undefined;
