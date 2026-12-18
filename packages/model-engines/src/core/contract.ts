/**
 * The contract every model engine of designIQ keeps (ADR 0010, phase 2): what an
 * engine is handed, what it answers, how it refuses. An engine is pure: text and
 * operations in, the new text and a report out. The host runs the gate around it
 * (core/gate.ts), the compare-and-set loop (core/change.ts) and the content I/O.
 *
 * Nothing an engine reports is file text: the new text goes to the save gate and
 * the write, nowhere else, and every line of a report or a refusal is built from
 * op indexes, verbs, ids, kind words, names and key names (the hard rule of ADR
 * 0010). BPMN is no ModelEngine: its gate runs inside bpmn-cli, in a worker thread
 * (bpmn/edit.ts); it shares the loop and the report's shape.
 *
 * Types, one error class and its check: no I/O, no thread, no engine. Like the
 * kit and the Miragon engines (Context Map, Board, Value Chain, Team Topology),
 * it imports nothing of designIQ, so that Miragon/modeler-suite can take it as it
 * is (ADR 0011, S0; pnpm arch: suite-set-imports-nothing-of-designiq).
 */

/** the save gate's mode: "block" refuses errors, "warn" reports them */
export type Lint = "block" | "warn";

/** the layout modes of the registered engines; BPMN keeps its own LayoutMode, tidy and redraw */
export type ModelLayoutMode = "tidy" | "redraw" | "repair";

/** the host's tool names, so that an engine's words need no second translation */
export interface ToolWords {
  /** the tool that reads a model's outline (the Live Host: get_process_outline) */
  readonly outline: string;
  /** the tool that edits a model with operations (edit_process) */
  readonly edit: string;
  /** where the operations are listed (edit_process's description) */
  readonly operations: string;
  /** the tool that lays a model out (layout_process) */
  readonly layout: string;
  /** the tool that names what is wrong with a file, which a refusal of an unreadable file points to (validate) */
  readonly validate: string;
}

/**
 * The repository's models as the host lists them, and the folder they lie in
 * (designIQ: content-core's RefContext, which checkModel takes): what a model a
 * board shows is checked against. Structural, so the host passes its own.
 */
export interface ModelRefs {
  /** every listed model: its repository-relative path, its notation's id and its id */
  readonly models?: ReadonlyArray<{ readonly path: string; readonly notation: string; readonly id: string }>;
  /** the folder the models lie in, as the host names it ("." for the root) */
  readonly modelsFolder?: string;
}

/** what an engine is handed besides the text: plain data, structured-clone safe, so a worker needs no change */
export interface EngineContext {
  readonly path: string;
  /** the listed models and the models folder: the board checks its model nodes against them */
  readonly refs?: ModelRefs;
  readonly words: ToolWords;
}

/** what a change did, in lines a host can cut (fitLists): never file text */
export interface ChangeReport {
  /** `userTask userTask_packGoods "Pack goods" - after Task_fulfill_order`, in the order of creation */
  created: string[];
  /** batch aliases ("as": "$name") to the final id */
  aliases?: Record<string, string>;
  /** `sequenceFlow Flow_to_invoice - Task_fulfill_order -> userTask_packGoods (was -> CallActivity_x)` */
  changed: string[];
  /** ids the change renamed, old to new: BPMN only (a flow whose id named its old ends); no other engine changes an id */
  renamed?: Record<string, string>;
  removed: string[];
  /** findings the change ADDED; those the document already had are not repeated */
  warnings: string[];
  /** what the engine noted: where a node was spliced in, a re-application, a field the write drops */
  notes: string[];
  /** placement, routing and layout, in words: what each format op did to the drawing */
  format?: string[];
  /** DMN: what the change does to the decision's stored test cases */
  tests?: string[];
  /** BPMN only: the layout score after the change, and before it (it counts layout problems, lower is better) */
  layout?: { score: number; before?: number };
}

/** the BPMN change on the wire, unchanged: a ChangeReport with its layout score */
export type BpmnChangeWire = ChangeReport & { layout: { score: number; before?: number } };

/**
 * An engine's report: a ChangeReport without the lines the host adds (tests,
 * layout). `warnings` are the findings of the engine's own rules the change
 * added, in its own words; the host's gate puts its checks' other added findings
 * after them (designIQ: the validator's, but those of the rules its registry
 * names as the engine's own, core/registry.ts RegisteredEngine.ownRules).
 */
export type EngineReport = Omit<ChangeReport, "warnings" | "tests" | "layout"> & { warnings?: string[] };

/** an engine's answer to one batch or layout request */
export interface EngineOutput {
  /** the new text: to the save gate and the write only */
  readonly text: string;
  /** the engine's own verdict; the gate decides from the text after LF normalization (core/gate.ts) */
  readonly unchanged: boolean;
  readonly report: EngineReport;
  /** the ids the operations declare: the safety net allows a change to exactly these */
  readonly ids: { created: string[]; changed: string[]; removed: string[] };
  /** DMN `accept`: the stored test cases the caller lets the change turn red, by the accept op's index */
  readonly accepted?: readonly AcceptedCase[];
}

/**
 * One case an `accept` op names: by its name (trimmed, as the test file's reader
 * trims it) or by its number, 1 for the test file's first case. A name two cases
 * share names neither (the behaviour step refuses it `ambiguous`); a number always
 * names one.
 */
export interface AcceptedCase {
  /** the accept op's index in the batch */
  readonly op: number;
  readonly case: string | number;
}

/** an engine's output after the gate: the report with the findings the change added */
export interface Applied extends EngineOutput {
  readonly report: ChangeReport;
  /** the errors the document had before the change, `[rule] message`: a save gate refusal lists them */
  readonly preexisting: readonly string[];
}

/** a refusal's kind, and the status the host answers it with: 400, 422, 500 */
export type RefusalCategory = "usage" | "model" | "internal";

export interface RefusalDetails {
  op?: number;
  ids?: string[];
  rule?: string;
  send?: Record<string, unknown>;
}

/**
 * The mark every EngineRefusal carries, by a key of the global symbol registry:
 * the same in every copy of this module, so that a host whose engines come from
 * two copies of the kit (designIQ's and Miragon/modeler-suite's, while one
 * replaces the other) still tells a refusal of either by isEngineRefusal.
 */
const REFUSAL_BRAND = Symbol.for("miragon.modeler-operations.EngineRefusal");

/**
 * An engine's refusal. The host answers it as AppError `<notation>-edit/<code>`
 * with the category's status (core/gate.ts). The message names op indexes, verbs,
 * ids, kinds, names and key names only. Tell one by isEngineRefusal, never by
 * `instanceof` alone, which knows this copy's class only.
 */
export class EngineRefusal extends Error {
  /** kebab: "not-found", "not-facing", ... */
  readonly code: string;
  readonly category: RefusalCategory;
  /** the op's index, the ids it names, a schema model's rule id, an op skeleton to send instead */
  readonly details: RefusalDetails;

  constructor(code: string, message: string, category: RefusalCategory, details: RefusalDetails = {}) {
    super(message);
    this.name = "EngineRefusal";
    this.code = code;
    this.category = category;
    this.details = details;
  }

  /** the brand, on the prototype: an instance's own keys and fields stay its four */
  get [REFUSAL_BRAND](): true {
    return true;
  }
}

/** whether `e` is an EngineRefusal of this copy of the class or of another one (REFUSAL_BRAND) */
export function isEngineRefusal(e: unknown): e is EngineRefusal {
  return (
    e instanceof EngineRefusal ||
    (e instanceof Error && (e as Error & { readonly [REFUSAL_BRAND]?: unknown })[REFUSAL_BRAND] === true)
  );
}

/**
 * An op's closed key schema. The engines declare it with zod (closed objects);
 * the contract needs only its keys, so this package takes no zod until an engine
 * pins it in lockstep with the schema models.
 */
export interface OpSchema {
  readonly shape: Readonly<Record<string, unknown>>;
}

/** what an engine offers: its ops, kinds, placement hints, id schemes, examples and refusals */
export interface OpCatalog {
  readonly ops: readonly { op: string; schema: OpSchema; doc: string }[];
  readonly kinds: Readonly<Record<string, readonly string[]>>;
  readonly placement: readonly string[];
  readonly ids: readonly string[];
  /** each applies to templateFor(notation) or to a named fixture; the engine kit runs every one */
  readonly examples: readonly { on: "template" | string; ops: readonly Record<string, unknown>[] }[];
  readonly refusals: readonly string[];
}

/** one notation's engine; `notation` is its notation's id (designIQ: the @designiq/notations descriptor's) */
export interface ModelEngine {
  readonly notation: string;
  readonly catalog: OpCatalog;
  readonly layoutModes: readonly ModelLayoutMode[];
  apply(text: string, ops: readonly unknown[], ctx: EngineContext): Promise<EngineOutput>;
  layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): Promise<EngineOutput>;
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
