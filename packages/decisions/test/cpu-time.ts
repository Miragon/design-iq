/**
 * How much work an analysis is, for a test whose only honest bound is a time: the CPU time
 * this process spends on it (process.cpuUsage), not the time that passes, which a runner
 * that shares its cores with the other test files stretches (apps/live-host/test/cpu-time.ts).
 * It counts every thread of the process, the garbage collector's too. A run over the bound is
 * timed again, up to three runs, and the fastest counts, as K13 does
 * (packages/model-engines/test/engine-kit-dmn.test.ts): a busy runner slows one run, a slow
 * analysis every run.
 */

/** the fastest CPU time of up to three runs of `work`, in ms, stopping at the first one under `bound` */
export function fastestCpuMs(work: () => unknown, bound: number): { ms: number; runs: number } {
  let ms = Infinity;
  let runs = 0;
  while (runs < 3 && ms >= bound) {
    runs++;
    const before = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(before);
    ms = Math.min(ms, Math.round((user + system) / 1000));
  }
  return { ms, runs };
}
