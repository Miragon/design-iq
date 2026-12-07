/**
 * How much work something is, for a test that a function stays linear in its text: the
 * CPU time this process spends on it (process.cpuUsage), not the time that passes. A
 * busy machine makes a process wait for a CPU, which the clock on the wall counts and
 * the CPU time does not: a linear pass of 0.2 s took 2.4 s of wall time under load,
 * past the 2 s its test allowed, and 0.3 s of CPU time still. A quadratic search on the
 * same text takes minutes of either. The CPU time counts every thread of the process,
 * the garbage collector's too, so on an idle machine it can exceed the wall time.
 */

/** the CPU time `work` took, in ms */
export function cpuMs(work: () => unknown): number {
  const before = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
