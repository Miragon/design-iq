/**
 * design-iq's save gate inside the BPMN engine's transaction: the platform
 * validator as a bpmn-cli Validator. The engine's worker (engine-worker.ts)
 * builds it per call; it is a module of its own so that the worker loads the
 * validator and nothing of the use-cases (edit.ts).
 */
import type { Validator, ValidatorFinding } from "@miragon/bpmn-cli";
import { checkModel } from "@miragon/design-iq-validator";

import type { Lint } from "./edit.ts";

// ── the platform validator inside the engine's transaction ───────────────────

/**
 * A counted finding after the change is the one before when its count stayed,
 * or shrank without reaching the expected one: 3 start events to 2 is the same
 * problem, to 0 (no start at all) or to 4 a new one.
 */
const sameProblem = (count: number, before: number | undefined): boolean =>
  before !== undefined && (count === before || (count > 1 && count < before));

/** design-iq messages that carry a count: the count changes while the problem stays the same one */
const COUNTED = [
  /^(expected exactly one start event in .+, found )(\d+)$/,
  /^(.+ has )(\d+)( start events)$/,
  /^()(\d+)( activities — .*)$/,
];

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
        for (const re of COUNTED) {
          const m = re.exec(f.message);
          if (!m) continue;
          const key = `${f.ruleId}:${m[1]}#${m[3] ?? ""}`;
          const count = Number(m[2]);
          if (ctx.phase === "before") {
            before.set(key, count);
            finding.key = key;
          } else if (sameProblem(count, before.get(key))) {
            finding.key = key;
          }
          break;
        }
        return finding;
      });
    },
  };
}
