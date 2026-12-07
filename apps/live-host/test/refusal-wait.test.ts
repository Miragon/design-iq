/**
 * refusalWait (application/authz.ts): a refusal answers at its deadline, never
 * sooner. Node truncates a timer's delay to whole milliseconds (below 1 it counts as
 * 1) and counts it from a clock of whole milliseconds, so a timer fires up to about
 * 2 ms before performance.now() says it is due. One timer is not enough: the wait
 * takes what is left again, as often as it takes. The clock and the timers are the
 * test's own, with Node's arithmetic, so a busy machine cannot move them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { refusalDeadline, refusalWait } from "../src/application/authz.ts";
import { MAX_CHECK_MS } from "../src/repos/access.ts";

/**
 * performance.now() and setTimeout on one clock of the test's, with Node's arithmetic
 * (lib/internal/timers.js insert): a timer is due at the whole millisecond of the clock
 * when it is set, plus its delay truncated (at least 1), and fires then.
 */
function nodeTimers(t: { mock: typeof test.mock }, { start = 0 } = {}) {
  const state = { now: start, waits: [] as number[] };
  t.mock.method(performance, "now", () => state.now);
  t.mock.method(globalThis, "setTimeout", ((fn: () => void, ms: number) => {
    state.now = Math.max(state.now, Math.floor(state.now) + Math.max(Math.trunc(ms), 1));
    state.waits.push(ms);
    queueMicrotask(fn);
    return 0;
  }) as unknown as typeof setTimeout);
  return state;
}

test("refusalWait answers at its deadline, never sooner, also when its timer fires early", async (t) => {
  // set at 0.9: 79.1 ms truncated waits 79 from 0, so the timer fires at 79, 1 ms early
  const clock = nodeTimers(t, { start: 0.9 });
  await refusalWait(80);
  assert.equal(clock.now, 80, `answered at ${clock.now} ms, its deadline is 80`);
  assert.deepEqual(
    clock.waits.map((w) => Math.round(w * 10) / 10),
    [79.1, 1],
    "a second wait for what the early timer left",
  );
});

test("refusalWait answers no sooner than a deadline between two milliseconds, however many waits that takes", async (t) => {
  // 79.7 ms truncated waits 79, 1.4 ms waits 1, then 0.4 ms counts as 1: a third wait
  const clock = nodeTimers(t, { start: 0.7 });
  await refusalWait(80.4);
  assert.ok(clock.now >= 80.4, `answered at ${clock.now} ms, its deadline is 80.4`);
  assert.deepEqual(
    clock.waits.map((w) => Math.round(w * 10) / 10),
    [79.7, 1.4, 0.4],
  );
});

test("refusalWait waits once when the timer is on time, and not at all past its deadline", async (t) => {
  const clock = nodeTimers(t);
  await refusalWait(80);
  assert.equal(clock.now, 80);
  assert.deepEqual(clock.waits, [80], "one timer");
  await refusalWait(50);
  assert.equal(clock.now, 80, "a deadline that has passed: no wait");
  assert.deepEqual(clock.waits, [80], "and no timer");
});

test("refusalDeadline: a check time past MAX_CHECK_MS, or one that is not a number, waits MAX_CHECK_MS, never for good and never not at all; one below 0 waits for nothing", (t) => {
  t.mock.method(performance, "now", () => 1000);
  const deadline = (checkTime: number) =>
    refusalDeadline({
      registry: { list: () => [] },
      access: { canWrite: async () => false, checkTime: () => checkTime },
    });
  for (const checkTime of [Number.POSITIVE_INFINITY, Number.NaN, 2 ** 31, MAX_CHECK_MS + 1]) {
    assert.equal(deadline(checkTime), 1000 + MAX_CHECK_MS, `check time ${checkTime}`);
  }
  assert.equal(deadline(80), 1080);
  assert.equal(deadline(-5), 1000);
  assert.equal(deadline(Number.NEGATIVE_INFINITY), 1000);
});
