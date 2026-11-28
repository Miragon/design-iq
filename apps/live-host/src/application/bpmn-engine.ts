/**
 * The BPMN engine (@miragon/bpmn-cli) off the host's event loop. Its checks and
 * edits are synchronous work that grows faster than the model: 1 MB of BPMN held
 * validate_bpmn for 26 s, and every room, REST call and health check of the host
 * waited (review M59). Here each call runs in one worker thread, one after the
 * other, with a time limit: a call past it ends the worker (a new one starts with
 * the next call) and answers 503, and a queue past its length refuses at once.
 *
 * The worker (bpmn-engine-worker.ts) holds no state between calls. What crosses
 * the boundary is plain data: the XML, the operations, the path and model ids the
 * design-iq validator needs (it is built in the worker), and the engine's results.
 * An engine refusal (BpmnError) comes back as one again.
 */
import { Worker } from "node:worker_threads";

import { AppError } from "@designiq/http-kit";
import {
  BpmnError,
  type EditResult,
  type FindResult,
  type Operation,
  type ShowOptions,
  type ShowResult,
  type ValidationReport,
} from "@miragon/bpmn-cli";

/** what design-iq's validator needs inside the engine (bpmn-edit.ts designIqValidator) */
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

interface Results {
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
}

const DEFAULT_LIMITS: EngineLimits = { timeoutMs: 20_000, queue: 16 };

interface Pending {
  task: EngineTask;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

export class BpmnEngine {
  private worker: Worker | undefined;
  /** the worker loaded the engine: a call's time runs from here, not from the thread's start */
  private ready = false;
  private readonly waiting: Pending[] = [];
  private running: (Pending & { id: number; timer: ReturnType<typeof setTimeout> }) | undefined;
  private next = 0;
  private readonly limits: EngineLimits;

  constructor(limits: Partial<EngineLimits> = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  run<K extends EngineTask["kind"]>(task: Extract<EngineTask, { kind: K }>): Promise<Results[K]> {
    if (this.waiting.length >= this.limits.queue) {
      return Promise.reject(
        new AppError("bpmn-engine/busy", "the BPMN engine is busy with other calls: try again in a moment", {
          status: 503,
          expose: true,
        }),
      );
    }
    return new Promise<Results[K]>((resolve, reject) => {
      this.waiting.push({ task, resolve: resolve as (value: unknown) => void, reject });
      this.pump();
    });
  }

  /** end the worker (tests, shutdown); calls still waiting are refused */
  async close(): Promise<void> {
    for (const p of this.waiting.splice(0)) p.reject(new Error("the BPMN engine closed"));
    const worker = this.worker;
    this.worker = undefined;
    if (this.running) {
      clearTimeout(this.running.timer);
      this.running.reject(new Error("the BPMN engine closed"));
      this.running = undefined;
    }
    await worker?.terminate();
  }

  private spawn(): Worker {
    const worker = new Worker(new URL("./bpmn-engine-worker.ts", import.meta.url), {
      // the engine recurses along the flow: a long chain needs more stack than a
      // thread's default, and a model gets a heap of its own, not the host's
      resourceLimits: { stackSizeMb: 16, maxOldGenerationSizeMb: 512 },
    });
    worker.on("message", (reply: EngineReply) => {
      if (!("ready" in reply)) return this.settle(reply);
      if (this.worker !== worker) return;
      this.ready = true;
      this.pump();
    });
    worker.on("error", (error: unknown) =>
      this.fail(worker, error instanceof Error ? error : new Error(String(error))),
    );
    worker.on("exit", (code) => this.fail(worker, new Error(`the BPMN engine stopped (exit ${code})`)));
    // after the listeners: a "message" listener refs the worker again; an idle engine
    // must not keep the process (a test, a tool) alive
    worker.unref();
    return worker;
  }

  private pump(): void {
    if (this.running || this.waiting.length === 0) return;
    if (!this.worker) {
      this.ready = false;
      this.worker = this.spawn();
    }
    if (!this.ready) return;
    const worker = this.worker;
    const pending = this.waiting.shift()!;
    const id = ++this.next;
    const timer = setTimeout(() => {
      if (this.running?.id !== id) return;
      this.running = undefined;
      this.worker = undefined;
      void worker.terminate();
      pending.reject(
        new AppError(
          "bpmn-engine/timeout",
          `the BPMN engine took longer than ${Math.round(this.limits.timeoutMs / 1000)} s on this model and was stopped`,
          { status: 503, expose: true },
        ),
      );
      this.pump();
    }, this.limits.timeoutMs);
    this.running = { ...pending, id, timer };
    worker.postMessage({ id, task: pending.task });
  }

  private settle(reply: Exclude<EngineReply, { ready: true }>): void {
    const running = this.running;
    if (!running || running.id !== reply.id) return;
    clearTimeout(running.timer);
    this.running = undefined;
    if ("result" in reply) running.resolve(reply.result);
    else running.reject(errorOf(reply.error));
    this.pump();
  }

  /** the worker died (out of memory, a crash): the call it ran fails, the next starts a new one */
  private fail(worker: Worker, error: Error): void {
    if (this.worker !== worker) return;
    this.worker = undefined;
    if (!this.ready) {
      // it never loaded the engine: the waiting calls fail, and the next call tries again
      for (const p of this.waiting.splice(0)) {
        p.reject(
          new AppError("bpmn-engine/failed", `the BPMN engine did not start: ${error.message}`, {
            status: 503,
            expose: true,
          }),
        );
      }
      return;
    }
    const running = this.running;
    if (running) {
      clearTimeout(running.timer);
      this.running = undefined;
      running.reject(
        new AppError("bpmn-engine/failed", `the BPMN engine failed on this model: ${error.message}`, {
          status: 503,
          expose: true,
        }),
      );
    }
    this.pump();
  }
}

function errorOf(error: Extract<EngineReply, { error: unknown }>["error"]): Error {
  if (error.bpmn) {
    const { code, message, category, details } = error.bpmn;
    return new BpmnError(code, message, category as BpmnError["category"], details as BpmnError["details"]);
  }
  return new Error(error.message);
}
