/**
 * design-iq's save gate inside the BPMN engine's transaction: the platform
 * validator as a bpmn-cli Validator. The engine's worker (engine-worker.ts)
 * builds it per call; it is a module of its own so that the worker loads the
 * validator and nothing of the use-cases (edit.ts).
 */
import type { Validator, ValidatorFinding } from "@miragon/bpmn-cli";
import { checkModel } from "@miragon/design-iq-validator";

import { countedKey, sameProblem } from "../core/findings.ts";
import type { Lint } from "../core/host-types.ts";

// ── the platform validator inside the engine's transaction ───────────────────

/**
 * design-iq's checkModel as a bpmn-cli validator: the engine runs it on the
 * document before and after the change, and refuses errors the change ADDS
 * (lint "block"; with "warn" its errors are only reported, like the save does).
 * A design-iq finding names no element, so the engine tells an old finding from
 * a new one by its message — and a counted message ("found 3" start events)
 * keeps its identity while its count does not grow: improving 3 to 2 adds no
 * error, 3 to 4 does.
 */
export function designIqValidator(
  path: string,
  modelIds: ReadonlyMap<string, ReadonlySet<string>> | undefined,
  lint: Lint = "block",
): Validator {
  const before = new Map<string, number>();
  return {
    name: "design-iq",
    detail: "the save gate of designIQ",
    validate: (xml, ctx): ValidatorFinding[] => {
      if (ctx.phase === "before") before.clear();
      return (checkModel(xml, { path, notation: "bpmn", ...(modelIds ? { modelIds } : {}) }) ?? []).map((f) => {
        const finding: ValidatorFinding = {
          severity: lint === "warn" ? "WARN" : f.severity,
          ruleId: f.ruleId,
          message: f.message,
        };
        // a counted message keeps its identity while its count is the same problem (core/findings.ts)
        const counted = countedKey(f.ruleId, f.message);
        if (counted && ctx.phase === "before") {
          before.set(counted.key, counted.count);
          finding.key = counted.key;
        } else if (counted && sameProblem(counted.count, before.get(counted.key))) {
          finding.key = counted.key;
        }
        return finding;
      });
    },
  };
}
