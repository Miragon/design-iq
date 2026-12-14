/**
 * How much work an analysis is, for a test whose only honest bound is a time: the CPU time
 * this process spends on it (process.cpuUsage), not the time that passes, which a runner
 * that shares its cores with the other test files stretches (apps/live-host/test/cpu-time.ts).
 * It counts every thread of the process, the garbage collector's too, or with the clock
 * `thread` only the thread that calls the work, for work that runs on that thread. A run over
 * the bound is timed again, up to three runs, and the fastest counts, as K13 does
 * (packages/model-engines/test/engine-kit-dmn.test.ts): a busy runner slows one run, a slow
 * analysis every run.
 */

/** the CPU time every thread of this process ran so far, in ms */
const processMs = (): number => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

/**
 * the CPU time the calling thread ran so far, in ms; none where the Node (threadCpuUsage came with 22.19) or the
 * system cannot say
 */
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

/**
 * The fastest of the runs a test timed: its CPU time and its time on the clock, in ms, and how many ran. Its CPU time
 * is the process's, or with `thread` the calling thread's alone where the Node can say, for work that runs on that
 * thread. The process's time also counts the garbage collector's helper threads: they added some 40 percent to the
 * first analysis of a table of 1,069 rules on an idle machine (585 ms against the thread's 423 and the clock's 426),
 * and they go on with what one run left them while the next runs, so the process's time of a short run also counts
 * work the run before it left
 */
export class Fastest {
  ms = Infinity;
  wall = Infinity;
  runs = 0;
  readonly thread: boolean;
  readonly #cpu: () => number;

  constructor(clock: "process" | "thread" = "process") {
    const thread = clock === "thread" ? threadMs : undefined;
    this.thread = thread !== undefined;
    this.#cpu = thread ?? processMs;
  }

  /** runs `work` once, timed, and returns what it returns */
  time<T>(work: () => T): T {
    const clock = performance.now();
    const before = this.#cpu();
    const result = work();
    this.ms = Math.min(this.ms, this.#cpu() - before);
    this.wall = Math.min(this.wall, performance.now() - clock);
    this.runs++;
    return result;
  }
}

/**
 * the fastest CPU time of up to three runs of `work`, in ms, stopping at the first one under `bound`, and the fastest
 * time on the clock beside it. Where a run could keep what it worked out on its input (an index, a parse tree),
 * `input` builds each run's input outside the time, so a run over the bound is timed again on a fresh one and does
 * the same work as the first. `clock` is the CPU time's, as Fastest takes it: the process's unless named
 */
export function fastestCpuMs<I = void>(
  work: (input: I) => unknown,
  bound: number,
  { input, clock }: { input?: () => I; clock?: "process" | "thread" } = {},
): { ms: number; wall: number; runs: number; thread: boolean } {
  const fastest = new Fastest(clock);
  do {
    const given = input?.() as I;
    fastest.time(() => work(given));
  } while (fastest.runs < 3 && Math.round(fastest.ms) >= bound);
  return { ms: Math.round(fastest.ms), wall: Math.round(fastest.wall), runs: fastest.runs, thread: fastest.thread };
}

/** a time a test took, as a message writes it: its CPU time, the clock's beside it, and how many runs it took */
export function timeWords(time: { ms: number; wall: number; runs: number; thread?: boolean }): string {
  const { ms, wall, runs, thread } = time;
  const of = runs > 1 ? `, the fastest of ${runs} runs` : "";
  const cpu = thread === true ? "the thread's CPU time" : "CPU time";
  return `${Math.round(ms)} ms of ${cpu} (${Math.round(wall)} ms on the clock${of})`;
}
