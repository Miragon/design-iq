/**
 * The host's types around an engine: the gate's mode (Lint), its answer
 * (Applied: the engine's output with the findings the change added) and what
 * the change loop's behaviour step reads (BehaviourDiff). They are the host's,
 * not the engine contract's (core/contract.ts of the kit,
 * @miragon/modeler-operations), so the contract that Miragon/modeler-suite took
 * in S1 of ADR 0011 carries none of them; they go with the gate, the change
 * loop and the runner to the server core in S2.
 */
import type { ChangeReport, EngineOutput } from "@miragon/modeler-operations";

/** the save gate's mode: "block" refuses errors, "warn" reports them */
export type Lint = "block" | "warn";

/** an engine's output after the gate: the report with the findings the change added */
export interface Applied extends EngineOutput {
  readonly report: ChangeReport;
  /** the errors the document had before the change, `[rule] message`: a save gate refusal lists them */
  readonly preexisting: readonly string[];
}

/**
 * What a change does to a decision's stored test cases (DMN): the host runs them
 * on the text before and after the change (designIQ local: the decision's
 * `<stem>.tests.yaml`) and answers in words; undefined when the decision has no
 * stored cases. The change loop's behaviour step (core/behaviour.ts) refuses a
 * case the change turns red unless the batch accepts it.
 */
export interface BehaviourDiff {
  /** what the change moves, in words: a summary, then a line per case whose verdict moves and what else changed */
  readonly lines: readonly string[];
  /** every stored case's name in the test file's order: `cases[0]` is case 1 */
  readonly cases: readonly string[];
  /** the cases, by number, that pass before the change and fail after it */
  readonly newlyFailing: readonly number[];
  /**
   * Why the host ran no case, when it ran none (`lines` say it in its words): "unreadable", the test
   * file does not read, so no case can turn red or be accepted (validate names its line); "budget", the
   * cases' runs on the decision before and after the change exceed what the host runs for one change,
   * so the change is refused `tests-too-large`, never saved unchecked
   */
  readonly unrun?: "unreadable" | "budget";
}
