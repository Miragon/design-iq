/**
 * @designiq/decisions — what the platform can say about a DMN decision beyond
 * "here is the XML":
 *
 *   simulateDecision — run a scenario through the whole DRD, in dependency
 *                      order, reporting matched rules BY ID
 *   analyzeDecision  — the static checks that need no test cases (broken FEEL,
 *                      unreachable rules, wiring that does nothing) plus the
 *                      value candidates a test case draws from
 *   runDecisionTests — the sidecar test suite (./tests)
 *
 * ISOMORPHIC BY DESIGN. The evaluation engine is @emaarco/dmn-js-simulation —
 * the add-on the dmn-js modeler runs in the BROWSER — driven through the
 * platform's own DMN parse (@designiq/notations, itself pure). So the same module
 * answers on every side:
 *
 *   Node    apps/live-host (the /mcp decision tools, the release PR's decision
 *           impact) and the validator's `--decisions` (./gate, a content
 *           repo's CI and `pnpm validate`)
 *   Browser apps/web — the SPA's live DMN editor and the MCP-App widget
 *
 * That is the whole point: a scenario a human clicks, one an agent simulates
 * and one CI runs are the SAME computation, not three implementations that
 * agree until they don't. The one loop of designIQ's own is the walk over a
 * DRD (engine.ts), which hands each decision the names its FEEL could read
 * instead of every result so far, and is tested against the engine's own walk
 * on every run of the suite. Nothing here may import a Node builtin: `pnpm arch`
 * enforces it (rule: decisions-lib-stays-isomorphic); the validator reads the
 * files the gate checks.
 */
export {
  analyzeDecision,
  type DecisionAnalysis,
  type DecisionFinding,
  runId,
  type Severity,
  shortId,
  type VariableProfile,
} from "./analyze.ts";
export { type EngineMessage, messageText } from "./engine.ts";
export { DecisionTooLarge, type DecisionTooLargeReason } from "./feel-size.ts";
export {
  type DecisionVariable,
  decisionVariables,
  FREE_INPUT_PREFIX,
  freeVariablesOf,
  isUntyped,
  type RawValue,
  toDecisionModel,
  toDrdModel,
  valueOfText,
  variableOf,
} from "./model.ts";
export { type DecisionOutcome, type Scenario, simulateDecision, type SimulationResult } from "./simulate.ts";
