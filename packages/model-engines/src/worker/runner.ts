/**
 * The registered engines off the host's event loop: a ChangeRunner (core/runner.ts)
 * that runs every task in one worker thread (change-worker.ts), which loads the
 * shipped registry (./engines ENGINES) itself. Near the size cap one gated
 * attempt holds a thread for seconds (a board's: the engine half a second, the
 * gate's strict read, checkModel before and after and the safety net three times
 * that), and on the host's thread designIQ local's stdio server answered no ping,
 * no request and no modeler meanwhile (docs/local-designiq-phase-2.md, G9). So
 * `gated` runs the whole attempt there, gate included, and `run` the engine alone.
 * The store's save gate on the write that follows (content-core's contentGate: a
 * board's strict read, validator and canonical encoding, about a second near the
 * cap) was then the longest the host's thread stood still, so `contentGate` runs
 * it in a thread too. designIQ local runs that one on a second WorkerRunner, for
 * every save of its store, so a save never waits behind an attempt. That one also
 * reads the graph ids (`graphIds`, core/graph-ids.ts) of a large text the host
 * sanitizes a change's findings with: near the cap, 0.15 to 0.9 s each, the
 * longest step then left on the host's thread.
 * A stored decision its decision tools read (`decisionView`, `decisionAnalysis`:
 * about a second to read a table near the cap, one more to analyse it) runs
 * there too.
 *
 * BpmnEngine's lifecycle (bpmn/engine.ts), where it fits a single-user host: the
 * thread starts with the first task, not at import or construction, and every
 * task runs on it, one after the other. A thread that dies (out of memory, a
 * throw out of it, an exit) ends the task it ran with `model-engine/failed` (503)
 * and the next task starts a new one; one that never loaded the engines refuses
 * every task waiting for it, and the next task tries again. Those refusals name
 * an exit code or an error's class or code, never the error's message, which may
 * quote a model. A task's own refusal or error comes back as the one the inline
 * run gives (wire.ts). A task that cannot cross the thread (nested too deep) is
 * refused for its caller only, and an answer that cannot cross back (a function
 * in it) in fixed words (wire.ts UNCOPYABLE), never as an altered copy. close
 * ends the thread (designIQ local: when the client closes the connection, on
 * SIGINT and SIGTERM). No time limit and no
 * share per caller: the inline run had neither, and a host that serves several
 * callers adds them here.
 *
 * What crosses is plain data (the text, the operations or the mode, the
 * EngineContext, the gate's lint, model ids and refs) and the engines' plain
 * results. The registry is not handed in: a function cannot cross the thread, so
 * the worker runs the shipped engines, and a test's own registry runs inline.
 * Nor is a save gate's codec (the worker takes the path's) or its refs function:
 * the refs are read here first.
 */
import { Worker } from "node:worker_threads";

import type { contentGate, RefContext } from "@designiq/content-core";
import type { DecisionAnalysis } from "@designiq/decisions/analyze";
import { AppError } from "@designiq/http-kit";
import { byExtension } from "@designiq/notations";
import type { DerivedDecision } from "@designiq/notations/derive";
import { hasRefs } from "@designiq/notations/refs";
import type { EngineOutput } from "@miragon/modeler-operations";

import type { GraphIds } from "../core/graph-ids.ts";
import type { Applied } from "../core/host-types.ts";
import type { ChangeRunner, ChangeTask, GatedTask } from "../core/runner.ts";
import { errorOf, REFS_FAILED, type WorkerReply, type WorkerTask } from "./wire.ts";

/** what content-core's save gate answers: the text passes with its findings, or the refusal as data */
export type ContentGateOutcome = Awaited<ReturnType<typeof contentGate>>;

/** the worker script next to this module: what a WorkerRunner runs unless it is handed
 *  another one (a bundle that ships the worker as its own entry) */
export const CHANGE_WORKER_URL = new URL("./change-worker.ts", import.meta.url);

interface Pending {
  message: WorkerTask;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const failed = (why: string): AppError => new AppError("model-engine/failed", why, { status: 503, expose: true });

/** an error's code (ERR_WORKER_OUT_OF_MEMORY) or else its class (RangeError): never its message */
function reasonOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)) return code;
  const name = (error as { name?: unknown } | null)?.name;
  return typeof name === "string" && /^\w{1,64}$/.test(name) ? name : "error";
}

/** a task postMessage cannot copy, refused for its caller */
function invalidInput(e: unknown): AppError {
  const why = e instanceof RangeError ? "it is nested too deep" : "it holds a value that cannot be copied";
  return new AppError("model-engine/invalid-input", `the model engine cannot take this input: ${why}`, {
    status: 400,
    expose: true,
  });
}

export class WorkerRunner implements ChangeRunner {
  #worker: Worker | undefined;
  /** the worker loaded the engines and takes tasks */
  #ready = false;
  readonly #waiting: Pending[] = [];
  #running: (Pending & { id: number }) | undefined;
  #next = 0;
  readonly #workerUrl: URL;

  constructor({ workerUrl = CHANGE_WORKER_URL }: { workerUrl?: URL } = {}) {
    this.#workerUrl = workerUrl;
  }

  /** the engine's task alone, in the worker */
  run(task: ChangeTask): Promise<EngineOutput> {
    return this.#queue({ kind: "run", task }) as Promise<EngineOutput>;
  }

  /** the gated attempt, gate included, in the worker */
  gated(task: GatedTask): Promise<Applied> {
    return this.#queue({ kind: "gated", task }) as Promise<Applied>;
  }

  /**
   * A store's save gate (content-core's contentGate) in the worker, with the path's
   * codec there: the same verdict, findings and canonical text as on the host's
   * thread. `refs` is read here, for a notation with references only (the gate's own
   * condition, modelFindings); when that fails, the gate still runs its checks in
   * their order, and where it asks for the refs their own error is thrown here.
   */
  async contentGate(
    text: string,
    request: { path: string; lint?: "block" | "warn"; refs?: () => Promise<RefContext | undefined> },
  ): Promise<ContentGateOutcome> {
    const { path, lint, refs } = request;
    let context: RefContext | undefined;
    let failure: { error: unknown } | undefined;
    if (refs && hasRefs(byExtension(path)?.id ?? "")) {
      try {
        context = await refs();
      } catch (error) {
        failure = { error };
      }
    }
    try {
      return (await this.#queue({
        kind: "content-gate",
        task: {
          text,
          path,
          ...(lint !== undefined ? { lint } : {}),
          ...(context !== undefined ? { refs: context } : {}),
          ...(failure ? { refsFailed: true as const } : {}),
        },
      })) as ContentGateOutcome;
    } catch (e) {
      if (failure && (e as { code?: unknown } | null)?.code === REFS_FAILED) throw failure.error;
      throw e;
    }
  }

  /** a text's graph ids, read in the worker as graphIdsOf reads them (undefined where its extractor reads none) */
  graphIds(path: string, text: string): Promise<GraphIds | undefined> {
    return this.#queue({ kind: "graph-ids", task: { path, text } }) as Promise<GraphIds | undefined>;
  }

  /**
   * A stored decision's view, read in the worker as a host's decision tools read it
   * (extractModelGraph, deriveDecision): near the size cap the read takes most of a
   * second. Null when the text does not read as a decision.
   */
  decisionView(path: string, text: string): Promise<DerivedDecision | null> {
    return this.#queue({ kind: "decision", task: { path, text, read: "view" } }) as Promise<DerivedDecision | null>;
  }

  /**
   * A stored decision's analysis (@designiq/decisions/analyze on its view), in the
   * worker: near the size cap the read and the analysis take seconds. Null when the
   * text does not read as a decision.
   */
  decisionAnalysis(path: string, text: string): Promise<DecisionAnalysis | null> {
    return this.#queue({
      kind: "decision",
      task: { path, text, read: "analysis" },
    }) as Promise<DecisionAnalysis | null>;
  }

  /** the worker thread's id while there is one (it starts with the first task) */
  get threadId(): number | undefined {
    return this.#worker?.threadId;
  }

  /** end the worker (tests, shutdown); the task it runs and the tasks waiting are refused */
  async close(): Promise<void> {
    const closed = (): Error => new Error("the model engine closed");
    for (const p of this.#waiting.splice(0)) p.reject(closed());
    this.#running?.reject(closed());
    this.#running = undefined;
    const worker = this.#worker;
    this.#worker = undefined;
    await worker?.terminate();
  }

  #queue(message: WorkerTask): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.#waiting.push({ message, resolve, reject });
      this.#pump();
    });
  }

  #spawn(): Worker {
    const worker = new Worker(this.#workerUrl);
    worker.on("message", (reply: WorkerReply) => {
      if (this.#worker !== worker) return;
      if (!("ready" in reply)) return this.#settle(reply);
      this.#ready = true;
      this.#pump();
    });
    worker.on("error", (error: unknown) => this.#fail(worker, reasonOf(error)));
    worker.on("exit", (code) => this.#fail(worker, `exit code ${code}`));
    // after the listeners: a "message" listener refs the worker again; an idle runner
    // must not keep the process (a test, a tool) alive
    worker.unref();
    return worker;
  }

  #pump(): void {
    if (this.#running || this.#waiting.length === 0) return;
    if (!this.#worker) {
      this.#ready = false;
      this.#worker = this.#spawn();
    }
    if (!this.#ready) return;
    const pending = this.#waiting.shift()!;
    const id = ++this.#next;
    this.#running = { ...pending, id };
    try {
      this.#worker.postMessage({ id, task: pending.message });
    } catch (e) {
      // never out of #pump(): it runs from a worker's event, where a throw ends the host
      this.#running = undefined;
      pending.reject(invalidInput(e));
      this.#pump();
    }
  }

  #settle(reply: Exclude<WorkerReply, { ready: true }>): void {
    const running = this.#running;
    if (!running || running.id !== reply.id) return;
    this.#running = undefined;
    if ("result" in reply) running.resolve(reply.result);
    else running.reject(errorOf(reply.error));
    this.#pump();
  }

  /** the worker died: the task it ran fails, the next one starts a new worker */
  #fail(worker: Worker, reason: string): void {
    if (this.#worker !== worker) return;
    this.#worker = undefined;
    if (!this.#ready) {
      // it never loaded the engines: the waiting tasks fail, and the next task tries again
      for (const p of this.#waiting.splice(0)) p.reject(failed(`the model engine did not start (${reason})`));
      return;
    }
    const running = this.#running;
    this.#running = undefined;
    running?.reject(failed(`the model engine stopped while it worked on this change (${reason}); nothing was written`));
    this.#pump();
  }
}
