/**
 * What crosses the thread boundary of the BPMN engine (engine.ts and its worker,
 * engine-worker.ts), as plain data, and the one method the use-cases (edit.ts)
 * call on an engine. No Node import: the '.' entry imports this, and the engine
 * that runs the tasks is handed in (BpmnEngineRunner), never started here.
 */
import {
  BpmnError,
  type EditResult,
  type FindResult,
  type Operation,
  type ShowOptions,
  type ShowResult,
  type ValidationReport,
} from "@miragon/bpmn-cli";

/** what design-iq's validator needs inside the engine (validator.ts designIqValidator) */
export interface ValidatorContext {
  path: string;
  modelIds: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  lint: "block" | "warn";
}

export type EngineTask =
  | { kind: "validate"; xml: string }
  | { kind: "show"; xml: string; options: ShowOptions }
  | { kind: "find"; xml: string; text: string }
  | { kind: "apply"; xml: string; ops: Operation[]; validator: ValidatorContext };

export interface EngineResults {
  validate: ValidationReport;
  show: ShowResult;
  find: FindResult;
  apply: EditResult;
}

/** a worker's answer to one call, or that it loaded the engine and takes calls */
export type EngineReply =
  | { ready: true }
  | { id: number; result: unknown }
  | {
      id: number;
      error: { bpmn?: { code: string; message: string; category: string; details: unknown }; message: string };
    };

export interface EngineLimits {
  /** how long one call may take */
  timeoutMs: number;
  /** calls waiting behind the running one */
  queue: number;
  /** calls one caller may have queued or running: one person's heavy models must not
   *  hold the engine for everyone (review of M59) */
  perOwner: number;
}

/** runs one task on the engine; `owner` (a login) is the caller whose share it counts
 *  against, undefined: the host itself (BpmnEngine of ./node) */
export interface BpmnEngineRunner {
  run<K extends EngineTask["kind"]>(task: Extract<EngineTask, { kind: K }>, owner?: string): Promise<EngineResults[K]>;
}

export function errorOf(error: Extract<EngineReply, { error: unknown }>["error"]): Error {
  if (error.bpmn) {
    const { code, message, category, details } = error.bpmn;
    return new BpmnError(code, message, category as BpmnError["category"], details as BpmnError["details"]);
  }
  return new Error(error.message);
}
