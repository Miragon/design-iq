/**
 * Simulate a DMN: concrete input values in, matched rules and results out.
 *
 * Always evaluates the WHOLE DRD (in dependency order), because a decision
 * that feeds another is the interesting case; a single-table file is just the
 * degenerate one. Results are reported by RULE ID, never by row index — ids
 * survive re-ordering a table, indices don't, and a test case that pins
 * "Rule_stamm" still means something after an edit.
 *
 * The engine is @emaarco/dmn-js-simulation (feelin under the hood) — the same
 * one the dmn-js widget runs in the browser, so a scenario simulated by an
 * agent and one clicked by a human cannot drift apart. The loop over the DRD
 * is engine.ts's own, which hands each decision only the names its FEEL could
 * read; the widget's DRD panel runs the engine's loop, and
 * test/engine-drd.test.ts holds the two to the same results.
 *
 * Bounded (feel-size.ts): feelin's parse of a long FEEL text grows faster than
 * the text, and the engine parses every text it evaluates, each time. A file
 * that holds a text the engine would evaluate of more than MAX_FEEL_TOKENS, a
 * name it would bind of more than MAX_KEY_UNITS characters, or texts that make
 * one scenario cost more than FEEL_BUDGET steps is not evaluated:
 * simulateDecision throws DecisionTooLarge, which says why in words, before it
 * builds an evaluator.
 */
import type { DerivedDecision } from "@designiq/notations/derive";

import { drdEvaluator, plainValue, type RawValue } from "./engine.ts";
import { feelPlan, inputRefusal, planRefusal } from "./feel-size.ts";
import { type DecisionVariable, decisionVariables, drdModelFor, ruleKeyOf } from "./model.ts";

/** input values keyed by variable name (InputData name or a free variable) */
export type Scenario = Record<string, RawValue>;

export interface DecisionOutcome {
  id: string;
  name: string | null;
  /** the name downstream decisions see this result under */
  variable: string;
  /** the decision's value: scalar, list or object (null = no rule matched) */
  value: unknown;
  /** rule ids that matched, in table order; a rule without an id by its place, `(rule 3)` (ruleKeyOf) */
  matchedRules: string[];
  /** the subset the hit policy actually reports (FIRST: one; COLLECT: all) */
  reportedRules: string[];
  /** the reported rules' outputs, one object per rule */
  outputs: Array<Record<string, unknown>>;
  /** COLLECT with an aggregator */
  aggregation?: { fn: string; output: string; value: unknown };
  /** hit-policy violation (e.g. two rules matched under UNIQUE) */
  violation?: string;
  /** what the table columns actually saw, keyed by column label */
  inputs?: Record<string, RawValue>;
  /** true when a dependency could not be resolved (cycle / missing upstream) */
  skipped?: boolean;
}

export interface SimulationResult {
  /** decision ids in evaluation (topological) order */
  order: string[];
  decisions: DecisionOutcome[];
  /** scenario keys that match no variable — the usual cause of "nothing matched" */
  unknownInputs: string[];
  /** variables the model reads but the scenario left unset */
  missingInputs: string[];
}

/**
 * Evaluate `scenario` against the decision view. Unknown/missing keys are
 * REPORTED, not rejected: a partially filled scenario is a legitimate probe
 * ("what happens if I only know the customer type?"), and a typo must be
 * visible rather than silently behave like an unmatched rule. A file the engine
 * does not evaluate throws DecisionTooLarge (see the header).
 */
export function simulateDecision(view: DerivedDecision, scenario: Scenario): SimulationResult {
  return decisionSimulator(view).simulate(scenario);
}

/**
 * simulateDecision for many scenarios of one view, a suite's cases: what the
 * view alone decides (its variables, the engine's model of its decisions, the
 * walk's order and the names each decision could read (drdEvaluator), each
 * decision by its id and its rule ids) is derived once, and each scenario only
 * evaluates. Derived again for each case, the variables evaluated every
 * expression that is no plain name with feelin twice per case (a literal of
 * 1 MB took 4.3 of 6.5 seconds for 100 cases).
 *
 * Throws DecisionTooLarge for a file the engine does not evaluate: weighed
 * (feelPlan) before its variables are read, and a variable no InputData binds,
 * which the engine binds as one, before an evaluator is built.
 */
export function decisionSimulator(view: DerivedDecision): {
  variables: DecisionVariable[];
  simulate: (scenario: Scenario) => SimulationResult;
} {
  const refusal = planRefusal(feelPlan(view));
  if (refusal) throw refusal;
  const variables = decisionVariables(view);
  const at = new Map<string, number>();
  view.decisions.forEach((d, n) => at.has(d.id) || at.set(d.id, n));
  const free = inputRefusal(
    variables
      .filter((v) => v.source === "free")
      .map((v) => ({ name: v.name, decision: v.usedBy[0] ?? "", decisionAt: at.get(v.usedBy[0] ?? "") ?? 0 })),
  );
  if (free) throw free;
  return { variables, simulate: simulator(view, variables) };
}

/** decisionSimulator's scenarios, on a file the engine evaluates */
function simulator(view: DerivedDecision, variables: DecisionVariable[]): (scenario: Scenario) => SimulationResult {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const modelFor = drdModelFor(view, variables);
  const evaluate = drdEvaluator(modelFor());
  // each decision by its id, the first of an id where two share it, as a search of the list finds it: a search for
  // each result cost the square of the decisions. Its rules as a result names them (ruleKeyOf: one without an id by
  // its place)
  const byId = new Map<string, { source: DerivedDecision["decisions"][number]; ruleIds: string[] }>();
  for (const decision of view.decisions) {
    if (!byId.has(decision.id)) byId.set(decision.id, { source: decision, ruleIds: decision.rules.map(ruleKeyOf) });
  }

  return (scenario) => {
    const values: Record<string, RawValue> = {};
    const unknownInputs: string[] = [];
    for (const [key, value] of Object.entries(scenario)) {
      const variable = byName.get(key);
      if (!variable) {
        unknownInputs.push(key);
        continue;
      }
      values[variable.id] = value;
    }
    const missingInputs = variables.filter((v) => values[v.id] === undefined).map((v) => v.name);

    const result = evaluate(values, modelFor(values));

    const decisions: DecisionOutcome[] = [];
    for (const id of result.order) {
      const evaluation = result.results[id];
      const known = byId.get(id);
      if (!evaluation || !known) continue;
      const { source, ruleIds } = known;
      const table = evaluation.table;
      // every value as plain data (plainValue): a date as its ISO text, which
      // is what JSON, a recorded test and its next run all see
      decisions.push({
        id,
        name: source.name,
        variable: source.variable,
        value: plainValue(evaluation.value),
        matchedRules: (table?.matchedRuleIndices ?? []).map((i) => ruleIds[i] ?? `#${i}`),
        reportedRules: (table?.reportedRuleIndices ?? []).map((i) => ruleIds[i] ?? `#${i}`),
        outputs: (table?.outputs ?? []).map((output) => plainValue(output) as Record<string, unknown>),
        ...(table?.aggregation
          ? { aggregation: { ...table.aggregation, value: plainValue(table.aggregation.value) } }
          : {}),
        ...(table?.violation ? { violation: table.violation } : {}),
        ...(evaluation.inputs
          ? {
              inputs: Object.fromEntries(
                evaluation.inputs.map((value, n) => [
                  source.inputs[n]?.label || source.inputs[n]?.expression || `#${n}`,
                  plainValue(value) as RawValue,
                ]),
              ),
            }
          : {}),
        ...(evaluation.skipped ? { skipped: true } : {}),
      });
    }

    return { order: [...result.order], decisions, unknownInputs, missingInputs };
  };
}
