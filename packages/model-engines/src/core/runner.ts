/**
 * Where a registered engine runs: the ChangeRunner seam. A task names its engine
 * by notation id and carries plain data only (text, operations or mode, the
 * EngineContext), so a runner in a worker thread takes the same task as the one
 * here. InlineRunner runs the engine on the caller's thread: the dispatch's
 * default, and what the tests and the engine kit run. The worker runner
 * (WorkerRunner of ./node, worker/runner.ts) runs the shipped engines in a thread
 * of its own, which designIQ local runs them on (and its store's save gate on a
 * second one); this module imports no worker ('.' starts no thread).
 *
 * A runner that offers `gated` runs the whole attempt where its engine runs: the
 * gate around the engine (core/gate.ts: the strict reader, checkModel before and
 * after, the safety net, the dropped fields) in its steps' order, with its
 * refusals as the same AppErrors. Near the size cap the gate's own work is as
 * large as the engine's (a board's checkModel reads it strictly twice per call,
 * and the gate calls it before and after), so a worker that ran the engine alone
 * would leave half the attempt on the host's thread. A GatedTask is plain data
 * too: what the gate checks with besides the engine's task.
 */
import type { RefContext } from "@designiq/content-core";
import type { EngineContext, EngineOutput, ModelLayoutMode, ToolWords } from "@miragon/modeler-operations";

import type { GateTask } from "./gate.ts";
import type { Applied, Lint } from "./host-types.ts";
import { engineFor, type EngineRegistry } from "./registry.ts";

export type ChangeTask =
  | { kind: "apply"; notation: string; text: string; ops: readonly unknown[]; ctx: EngineContext }
  | { kind: "layout"; notation: string; text: string; mode: ModelLayoutMode; ctx: EngineContext };

/** one gated attempt (core/gate.ts gatedApply) as plain data: the engine is the one registered for `notation` */
export interface GatedTask {
  readonly notation: string;
  /** the document's text as the change loop read it (the gate normalizes its line endings) */
  readonly text: string;
  readonly task: GateTask;
  readonly path: string;
  readonly lint: Lint;
  readonly modelIds?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly refs?: RefContext;
  readonly words: ToolWords;
}

export interface ChangeRunner {
  /** `owner` (a login) is the caller whose share a shared runner counts it against; undefined: the host itself */
  run(task: ChangeTask, owner?: string): Promise<EngineOutput>;
  /** the whole gated attempt where the engine runs; a runner without it runs the engine alone, the gate stays with the caller */
  gated?(task: GatedTask, owner?: string): Promise<Applied>;
}

/** runs a task's engine of `registry` on the caller's thread */
export class InlineRunner implements ChangeRunner {
  readonly #registry: EngineRegistry;

  constructor(registry: EngineRegistry) {
    this.#registry = registry;
  }

  async run(task: ChangeTask): Promise<EngineOutput> {
    const engine = engineFor(this.#registry, task.notation);
    // the dispatch (core/dispatch.ts) sends only registered notations here
    if (engine === undefined) throw new Error(`no engine is registered for ${task.notation}`);
    return task.kind === "apply"
      ? engine.apply(task.text, task.ops, task.ctx)
      : engine.layout(task.text, task.mode, task.ctx);
  }
}
