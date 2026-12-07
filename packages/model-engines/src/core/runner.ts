/**
 * Where a registered engine runs: the ChangeRunner seam. A task names its engine
 * by notation id and carries plain data only (text, operations or mode, the
 * EngineContext), so a runner in a worker thread takes the same task as the one
 * here. InlineRunner runs the engine on the caller's thread: designIQ local is a
 * single-user stdio server. A worker runner is the Live Host's wiring, in a file
 * of its own next to bpmn/engine.ts (this module imports no worker: '.' starts no
 * thread).
 */
import type { EngineContext, EngineOutput, ModelLayoutMode } from "./contract.ts";
import { engineFor, type EngineRegistry } from "./registry.ts";

export type ChangeTask =
  | { kind: "apply"; notation: string; text: string; ops: readonly unknown[]; ctx: EngineContext }
  | { kind: "layout"; notation: string; text: string; mode: ModelLayoutMode; ctx: EngineContext };

export interface ChangeRunner {
  /** `owner` (a login) is the caller whose share a shared runner counts it against; undefined: the host itself */
  run(task: ChangeTask, owner?: string): Promise<EngineOutput>;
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
