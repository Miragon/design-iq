/**
 * A virtual clock for a test of how long something waits (application/authz.ts, a
 * refusal's wait): setTimeout and Date from node:test's mock timers, performance.now()
 * read from the same clock. Every wait the code under test sets and every check time it
 * measures is then virtual and exact, whatever else the machine is doing. Measured on
 * the wall clock it was neither: Node fires a timer up to 2 ms before performance.now()
 * says it is due (it reads a coarser clock), and a busy machine delays any step by
 * however long the process waits for a CPU, so the tests that measured so failed at
 * random under load.
 *
 * Only setTimeout and Date are virtual: setImmediate stays real, so a test can still let
 * every promise chain run (run() does so between its steps), and a refusal's wait still
 * ends: its last REFUSAL_TAIL_MS runs in turns of setImmediate (application/authz.ts
 * refusalWait), and a turn dropped leaves every later refusal of the process waiting.
 */
import type { TestContext } from "node:test";

/** where the clock starts (epoch ms); performance.now() reads 0 there */
const START = 1_800_000_000_000;
/** how far run() lets the clock go before it gives up: longer than any wait under test */
const LIMIT_MS = 60_000;

export interface VirtualClock {
  /**
   * Moves the clock on 1 ms at a time, every promise chain run between steps, until
   * `work` settles, and gives its result. A wait of `work` that never ends fails after
   * LIMIT_MS on the clock (a few hundred ms of real time), not at the test's time-out.
   */
  run<T>(work: Promise<T>): Promise<T>;
  /** moves the clock on by `ms`, 1 ms at a time, every promise chain run between steps */
  advance(ms: number): Promise<void>;
}

/** turns `t`'s setTimeout, Date and performance.now() virtual until it ends */
export function virtualClock(t: TestContext): VirtualClock {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: START });
  t.mock.method(performance, "now", () => Date.now() - START);
  const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  return {
    async run<T>(work: Promise<T>): Promise<T> {
      let settled = false;
      work.then(
        () => (settled = true),
        () => (settled = true),
      );
      const began = Date.now();
      await turn();
      while (!settled) {
        if (Date.now() - began >= LIMIT_MS) throw new Error(`not settled within ${LIMIT_MS} ms on the virtual clock`);
        t.mock.timers.tick(1);
        await turn();
      }
      return work;
    },
    async advance(ms: number): Promise<void> {
      await turn();
      for (let step = 0; step < ms; step++) {
        t.mock.timers.tick(1);
        await turn();
      }
    },
  };
}
