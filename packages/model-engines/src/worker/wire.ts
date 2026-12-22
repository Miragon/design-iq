/**
 * What crosses the thread boundary of the change worker (runner.ts and its
 * thread, change-worker.ts), as plain data: a task (the engine's alone, the
 * whole gated attempt, a store's save gate, a text's graph ids, or a stored
 * decision read for a host's decision tools), the worker's answers, and an error as data that becomes
 * the same error again on the host's side. An AppError (a gate refusal, an
 * engine refusal the gate turned into one) and an EngineRefusal keep their class
 * and every field; any other error keeps its class name and message, which the
 * hosts never show (designIQ local logs an unexpected error's class and code
 * only). No Node import, no thread: both sides import this.
 */
import type { RefContext } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import { EngineRefusal, isEngineRefusal, type RefusalCategory, type RefusalDetails } from "@miragon/modeler-operations";

import type { ChangeTask, GatedTask } from "../core/runner.ts";

/**
 * A store's save gate (content-core's contentGate) on `text` at `path`, with the
 * refs the host read for it, or the mark that reading them failed: the worker
 * then throws REFS_FAILED where the gate asks for them.
 */
export interface ContentGateTask {
  readonly text: string;
  readonly path: string;
  readonly lint?: "block" | "warn";
  readonly refs?: RefContext;
  readonly refsFailed?: true;
}

/** a text's graph ids (core/graph-ids.ts graphIdsOf) at `path` */
export interface GraphIdsTask {
  readonly path: string;
  readonly text: string;
}

/**
 * A stored decision, read in the worker for a host's decision tools: the DMN text
 * at `path` as its decision view (`read: "view"`, the tools that run it) or as the
 * view's analysis (`read: "analysis"`, @designiq/decisions/analyze). The answer is
 * null when the text does not read as a decision.
 */
export interface DecisionTask {
  readonly path: string;
  readonly text: string;
  readonly read: "view" | "analysis";
}

/** the code of what the worker throws where the save gate asks for refs the host could not read */
export const REFS_FAILED = "model-engine/refs-failed";

/** one task for the worker: the engine's alone (ChangeRunner.run), the gated attempt (ChangeRunner.gated), a
 *  store's save gate (WorkerRunner.contentGate), a text's graph ids (WorkerRunner.graphIds) or a stored
 *  decision (WorkerRunner.decisionView, decisionAnalysis) */
export type WorkerTask =
  | { kind: "run"; task: ChangeTask }
  | { kind: "gated"; task: GatedTask }
  | { kind: "content-gate"; task: ContentGateTask }
  | { kind: "graph-ids"; task: GraphIdsTask }
  | { kind: "decision"; task: DecisionTask };

/** an error, as data */
export type ErrorData =
  | {
      kind: "app";
      code: string;
      message: string;
      status: number;
      expose: boolean;
      details?: Readonly<Record<string, unknown>>;
    }
  | { kind: "refusal"; code: string; message: string; category: RefusalCategory; details: RefusalDetails }
  | { kind: "error"; name: string; message: string; code?: string };

/** the worker's answer to one task, or that it loaded the engines and takes tasks */
export type WorkerReply = { ready: true } | { id: number; result: unknown } | { id: number; error: ErrorData };

/** the built-in error classes an error keeps across the thread; any other is an Error of its name */
const BUILT_IN: Readonly<Record<string, new (message: string) => Error>> = {
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};

/** `e` as data: what the host's side needs to throw the same error again */
export function errorData(e: unknown): ErrorData {
  if (e instanceof AppError) {
    return {
      kind: "app",
      code: e.code,
      message: e.message,
      status: e.status,
      expose: e.expose,
      ...(e.details !== undefined ? { details: e.details } : {}),
    };
  }
  if (isEngineRefusal(e)) {
    return { kind: "refusal", code: e.code, message: e.message, category: e.category, details: e.details };
  }
  const err = e instanceof Error ? e : undefined;
  const code = (e as { code?: unknown } | null)?.code;
  return {
    kind: "error",
    name: err?.name ?? "Error",
    message: err?.message ?? String(e),
    ...(typeof code === "string" ? { code } : {}),
  };
}

/** the error `data` describes, of its class again */
export function errorOf(data: ErrorData): Error {
  switch (data.kind) {
    case "app":
      return new AppError(data.code, data.message, {
        status: data.status,
        expose: data.expose,
        ...(data.details !== undefined ? { details: data.details } : {}),
      });
    case "refusal":
      return new EngineRefusal(data.code, data.message, data.category, data.details);
    case "error": {
      const Class = Object.hasOwn(BUILT_IN, data.name) ? BUILT_IN[data.name]! : Error;
      const e = new Class(data.message);
      if (Class === Error && data.name !== "Error") e.name = data.name;
      if (data.code !== undefined) Object.assign(e, { code: data.code });
      return e;
    }
  }
}

/**
 * What the worker sends in place of an answer postMessage cannot copy (a function or a symbol in a result, or in an
 * error's details): a fixed refusal, never an altered copy (JSON would drop the value and the host would get another
 * answer than the inline run's), never the copy error's own message, which names the value.
 */
export const UNCOPYABLE: ErrorData = {
  kind: "app",
  code: "model-engine/failed",
  message: "the model engine's answer could not cross its thread; nothing was written",
  status: 500,
  expose: true,
};

/** send `reply` through `send` (the port's postMessage); an answer it cannot copy goes as UNCOPYABLE, and when even
 *  that cannot be sent, the throw ends the thread and the runner fails the task */
export function sendReply(send: (reply: WorkerReply) => void, reply: WorkerReply): void {
  if ("ready" in reply) return send(reply);
  try {
    send(reply);
  } catch {
    send({ id: reply.id, error: UNCOPYABLE });
  }
}
