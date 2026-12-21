/**
 * What the engine-level tests share: the tests of the engine kit (src/kit/,
 * test/kit-*.test.ts) and of the Context Map, Board, Value Chain and Team
 * Topology engines (test/engine-<notation>*.test.ts), which run an engine
 * directly, as Miragon/modeler-suite will run them once S1 of ADR 0011 moves
 * them there: its apply and layout modes on a text, its catalog, its reader and
 * writer, the EngineRefusal it throws (told by isEngineRefusal, by its code,
 * category and details) and the goldens it writes. Not a test file itself.
 *
 * Like the engines, these files import nothing of designIQ: of this package
 * only the engines' folders, src/kit/ and of src/core/ the contract, the catalog
 * text and the dropped-fields count (contract.ts, catalog.ts, fields.ts), besides
 * the schema models and zod (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * A new model's text is a literal there, the bytes of designIQ's template.
 *
 * The engine kit has two halves. The engine half, kit-conformance.ts, holds the
 * checks an engine passes on its own (CONFORMANCE), which take the engine through
 * host hooks (KitHost) and run on it directly through directHost; it goes to the
 * suite with this file. designIQ's host half, engine-kit.ts (K1 to K18, which
 * re-exports what is here), runs those checks through designIQ's host and adds
 * what that host puts around an engine (the gate with its checks and its lint,
 * the AppError `<notation>-edit/<code>` a refusal becomes, the change loop, the
 * worker runner), with test/engine-kit-<notation>*.test.ts.
 */
import assert from "node:assert/strict";

import {
  type EngineContext,
  type EngineOutput,
  type EngineRefusal,
  isEngineRefusal,
  type ModelEngine,
  type ModelLayoutMode,
  type ToolWords,
} from "../src/core/contract.ts";
import { lf } from "../src/kit/canonical.ts";

/** a batch of operations, as a caller sends it */
export type Ops = readonly Record<string, unknown>[];

/** the host's tool names (designIQ local's) */
export const KIT_WORDS: ToolWords = {
  outline: "get_outline",
  edit: "edit_model",
  operations: "describe_operations",
  layout: "layout_model",
  validate: "validate",
};

/** designIQ local's size cap (apps/local/src/adapters/fs/store.ts MAX_DOC_BYTES) */
export const KIT_MAX_DOC_BYTES = 8_000_000;
/** K13: one attempt near the cap (docs/local-designiq-phase-2.md, G9: proposed, fixed by the first engine) */
export const KIT_BOUND_MS = 2_000;
/**
 * windows-latest runs these tests two to four times slower than ubuntu-latest and twice as slow
 * from one run to the next: the Context Map engine's title attempt on the large map took 1,040 ms
 * on PR 3's first run and 2,147 ms on PR 9a's. A timing bound there gets this factor; on Linux
 * and macOS it holds as set (G9's 2 s for K13).
 */
export const KIT_SLOW_RUNNER_FACTOR = 2.5;

/** the bound a timing test holds on `platform` (this runner's by default) */
export function kitBoundOn(ms: number, platform: NodeJS.Platform = process.platform): number {
  return platform === "win32" ? ms * KIT_SLOW_RUNNER_FACTOR : ms;
}

/**
 * The clock a timing test holds to its bound. A CI runner shares its cores with the other test files, which once
 * doubled a K13 time on the clock (2,019 ms, then 4,667, of one DMN table at one commit), so a bound holds the time
 * the work's own thread ran ("thread", process.threadCpuUsage): other processes add nothing to it, though a core or a
 * cache it shares with them still slows it somewhat.
 * Work that runs in a worker thread barely shows in the time of the thread that waits for it: it is held to the CPU
 * time of every thread of the process ("process", process.cpuUsage, the garbage collector's included), or to the
 * clock where what is bounded is a time that passes, a time limit ("wall").
 */
export type KitClock = "thread" | "process" | "wall";

/** what kitTimed measured */
export interface KitTiming<T> {
  /** what the first run answered */
  readonly out: T;
  /** the shortest time of a run on the bound's clock, in ms */
  readonly ms: number;
  /** the shortest time of a run on the clock, in ms */
  readonly wall: number;
  /** how many runs it took: more than one only where a run took the bound or longer */
  readonly runs: number;
  /** the clock `ms` is of: the wall clock where the Node or the system cannot tell a thread's time */
  readonly clock: KitClock;
}

/** the time the calling thread ran, in ms; none where the Node (threadCpuUsage came with 22.19) or the system cannot say */
const threadMs = ((): (() => number) | undefined => {
  if (typeof process.threadCpuUsage !== "function") return undefined;
  const read = (): number => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  try {
    read();
    return read;
  } catch {
    return undefined;
  }
})();

/** what kitTimed runs on and how: the clock (the calling thread's by default) and the input of each run */
export interface KitTimedOptions<I> {
  readonly clock?: KitClock;
  /** what the first run works on */
  readonly input?: I;
  /**
   * a fresh copy of `input` for each run after the first, made before the clock starts: where a run could leave
   * something on its input that spares the next one work (an index, words worked out, a parsed tree)
   */
  readonly fresh?: (input: NoInfer<I>) => NoInfer<I>;
}

/**
 * The time `work` takes on the options' clock, held to `bound` as K13 holds it (docs/local-designiq-phase-2.md G9).
 * A run that takes the bound or longer is timed again, up to three runs, and the fastest counts: a busy runner slows
 * one run, a slow engine every run. A run again does the same work: on a text, which no run changes, or on a fresh
 * copy of its input (`fresh`).
 */
export async function kitTimed<T, I = undefined>(
  bound: number,
  work: (input: I) => T | Promise<T>,
  options: KitTimedOptions<I> = {},
): Promise<KitTiming<T>> {
  const wanted = options.clock ?? "thread";
  const clock: KitClock = wanted === "thread" && threadMs === undefined ? "wall" : wanted;
  /** the time every thread of the process ran, in ms */
  const processMs = (): number => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  };
  const read = clock === "thread" ? threadMs! : clock === "process" ? processMs : () => performance.now();
  const { fresh } = options;
  const given = options.input as I;
  let first: { out: T } | undefined;
  let ms = Infinity;
  let wall = Infinity;
  let runs = 0;
  while (runs < 3 && ms >= bound) {
    const input = runs > 0 && fresh ? fresh(given) : given;
    runs++;
    const clockStarted = performance.now();
    const started = read();
    const out = await work(input);
    ms = Math.min(ms, Math.round(read() - started));
    wall = Math.min(wall, Math.round(performance.now() - clockStarted));
    first ??= { out };
  }
  return { out: first!.out, ms, wall, runs, clock };
}

/** a timing in words: its time, the clock's beside it where that is another, and how many runs it took */
export function kitTook({ ms, wall, runs, clock }: KitTiming<unknown>): string {
  const of = runs > 1 ? `the fastest of ${runs} runs` : "";
  if (clock === "wall") return of ? `${ms} ms (${of})` : `${ms} ms`;
  const cpu = clock === "thread" ? "of the thread's CPU time" : "of CPU time";
  return `${ms} ms ${cpu} (${wall} ms on the clock${of ? `, ${of}` : ""})`;
}

/** file syntax no report or refusal may carry (apps/local/test/mcp-session.ts FILE_SYNTAX) */
export const KIT_FILE_SYNTAX: readonly (string | RegExp)[] = [
  "<bpmn:",
  "<dmn:",
  "<?xml",
  "<definitions",
  '"waypoints"',
  '"position"',
  '"bounds"',
  '{"kind":"node"',
  /\[\d+(\.\d+)?, ?\d+(\.\d+)?\]/,
];

// ── running an engine directly ──────────────────────────────────────────────

/** an engine's work on one text: a batch of operations or a layout mode (the gate's GateTask, core/gate.ts) */
export type EngineTask = { kind: "apply"; ops: readonly unknown[] } | { kind: "layout"; mode: ModelLayoutMode };

/** an engine run directly on texts, each with its line endings made LF as a host hands it one */
export interface EngineRun {
  /** the context every call is handed */
  readonly ctx: EngineContext;
  /** a task's output */
  run(text: string, task: EngineTask): Promise<EngineOutput>;
  /** a batch's output */
  apply(text: string, ops: Ops): Promise<EngineOutput>;
  /** a layout mode's output */
  layout(text: string, mode: ModelLayoutMode): Promise<EngineOutput>;
  /** the EngineRefusal a batch, or a task, is refused with */
  refusal(text: string, task: Ops | EngineTask): Promise<EngineRefusal>;
}

/**
 * An engine run directly on texts, every call handed one context: what an
 * engine-level test runs an engine through.
 */
export class DirectEngineRun implements EngineRun {
  readonly ctx: EngineContext;
  readonly #engine: ModelEngine;

  constructor(engine: ModelEngine, ctx: EngineContext) {
    this.#engine = engine;
    this.ctx = ctx;
  }

  run(text: string, task: EngineTask): Promise<EngineOutput> {
    return task.kind === "apply"
      ? this.#engine.apply(lf(text), task.ops, this.ctx)
      : this.#engine.layout(lf(text), task.mode, this.ctx);
  }

  apply(text: string, ops: Ops): Promise<EngineOutput> {
    return this.run(text, { kind: "apply", ops });
  }

  layout(text: string, mode: ModelLayoutMode): Promise<EngineOutput> {
    return this.run(text, { kind: "layout", mode });
  }

  refusal(text: string, task: Ops | EngineTask): Promise<EngineRefusal> {
    return refused(() =>
      this.run(text, Array.isArray(task) ? { kind: "apply", ops: task as Ops } : (task as EngineTask)),
    );
  }
}

/** the EngineRefusal a call throws; anything else it throws, or an answer, fails the test */
export async function refused(fn: () => Promise<unknown>): Promise<EngineRefusal> {
  try {
    await fn();
  } catch (e) {
    assert.ok(isEngineRefusal(e), `refused with an EngineRefusal, not ${String(e)}`);
    return e;
  }
  assert.fail("refused");
}
