/**
 * refusalWait (application/authz.ts): a refusal answers at its deadline, never
 * sooner, and in the first turn of the event loop at or past it, whatever else woke
 * the loop meanwhile. Node truncates a timer's delay to whole milliseconds (below 1
 * it counts as 1) and counts it from a clock of whole milliseconds, so a timer fires
 * up to about 2 ms before performance.now() says it is due; when it fires also
 * depends on the loop's wakes, which a hidden repository's check adds and an unknown
 * name's refusal does not. So a timer only brings the wait to its last TAIL_MS, and
 * turns of the event loop end it. The clock, the timers and the turns are the test's
 * own, with Node's arithmetic, so a busy machine cannot move them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { REFUSAL_TAIL_MS, refusalDeadline, refusalWait } from "../src/application/authz.ts";
import { MAX_CHECK_MS } from "../src/repos/access.ts";

/** how long one turn of the event loop takes on the test's clock */
const TURN_MS = 0.05;

/**
 * performance.now(), setTimeout and setImmediate on one clock of the test's, with
 * Node's arithmetic (lib/internal/timers.js insert): a timer is due at the whole
 * millisecond of the clock when it is set, plus its delay truncated (at least 1), and
 * fires then, or `late` ms after it (a loaded machine); a turn of the event loop takes
 * TURN_MS. `turnsAt` holds when each turn ran, `pending` counts the turns asked for and
 * not yet run, `most` the most there were at once.
 */
function nodeLoop(t: { mock: typeof test.mock }, { start = 0, late = 0 } = {}) {
  const state = { now: start, waits: [] as number[], turnsAt: [] as number[], turns: 0, pending: 0, most: 0 };
  t.mock.method(performance, "now", () => state.now);
  t.mock.method(globalThis, "setTimeout", ((fn: () => void, ms: number) => {
    state.now = Math.max(state.now, Math.floor(state.now) + Math.max(Math.trunc(ms), 1) + late);
    state.waits.push(ms);
    queueMicrotask(fn);
    return 0;
  }) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "setImmediate", ((fn: () => void) => {
    state.pending++;
    state.most = Math.max(state.most, state.pending);
    queueMicrotask(() => {
      state.pending--;
      state.turns++;
      state.now += TURN_MS;
      state.turnsAt.push(state.now);
      fn();
    });
    return 0;
  }) as unknown as typeof setImmediate);
  return state;
}

/** when `p` resolved on the test's clock */
const answeredAt = async (clock: { now: number }, p: Promise<void>): Promise<number> => {
  await p;
  return clock.now;
};

test("refusalWait answers at its deadline, never sooner, and within a turn of the event loop, also when its timer fires early", async (t) => {
  // set at 0.9 for 77.1 ms (80 less the tail), truncated it waits 77 from 0: the timer fires at 77, 1 ms early
  const clock = nodeLoop(t, { start: 0.9 });
  const at = await answeredAt(clock, refusalWait(80));
  assert.ok(at >= 80 && at < 80 + TURN_MS, `answered at ${at} ms, its deadline is 80`);
  assert.deepEqual(
    clock.waits.map((w) => Math.round(w * 10) / 10),
    [80 - 0.9 - REFUSAL_TAIL_MS],
    "one timer, to the tail",
  );
});

test("refusalWait answers no sooner than a deadline between two milliseconds, and within a turn", async (t) => {
  const clock = nodeLoop(t, { start: 0.7 });
  const at = await answeredAt(clock, refusalWait(80.4));
  assert.ok(at >= 80.4 && at < 80.4 + TURN_MS, `answered at ${at} ms, its deadline is 80.4`);
});

test("a timer that fires up to 1.9 ms late still leaves the answer to the turns of the event loop, whatever the deadline's fraction: the tail is long enough", async (t) => {
  // with a tail shorter than the timer is late, the answer would come when the timer fires, past the deadline
  for (let i = 0; i < 20; i++) {
    const deadline = 80 + i / 20;
    await t.test(`deadline ${deadline}`, async (st) => {
      const clock = nodeLoop(st, { late: 1.9 });
      const at = await answeredAt(clock, refusalWait(deadline));
      assert.ok(at >= deadline && at < deadline + TURN_MS, `answered at ${at} ms, its deadline is ${deadline}`);
    });
  }
});

test("refusalWait ends its last REFUSAL_TAIL_MS in turns of the event loop, never by a timer, and waits for nothing past its deadline", async (t) => {
  const clock = nodeLoop(t);
  // a deadline within the tail: no timer at all
  const at = await answeredAt(clock, refusalWait(REFUSAL_TAIL_MS / 2));
  assert.ok(at >= REFUSAL_TAIL_MS / 2 && at < REFUSAL_TAIL_MS / 2 + TURN_MS, `answered at ${at} ms`);
  assert.deepEqual(clock.waits, [], "no timer within the tail");
  const turns = clock.turns;
  await refusalWait(0);
  assert.equal(clock.turns, turns, "a deadline that has passed: no turn");
  assert.deepEqual(clock.waits, [], "and no timer");
});

test("refusals in their tail at once share one turn of the event loop, and each answers no sooner than its own deadline", async (t) => {
  const clock = nodeLoop(t);
  const deadlines = Array.from({ length: 10 }, (_, i) => 40 + i * 0.3);
  const answered = await Promise.all(deadlines.map((d) => answeredAt(clock, refusalWait(d))));
  answered.forEach((at, i) => assert.ok(at >= deadlines[i]!, `answered at ${at} ms, its deadline is ${deadlines[i]}`));
  assert.equal(clock.most, 1, "never more than one turn asked for at a time");
});

test("refusals whose deadlines come in any order each answer in the first turn of the event loop at or past their own", async (t) => {
  const clock = nodeLoop(t);
  // the first due last: a turn answers those due and keeps the others, whatever their place
  const deadlines = [41.5, 40, 41, 40.2, 42, 40.1, 41.45];
  const answered = await Promise.all(deadlines.map((d) => answeredAt(clock, refusalWait(d))));
  answered.forEach((at, i) => {
    const deadline = deadlines[i]!;
    assert.equal(
      at,
      clock.turnsAt.find((turn) => turn >= deadline),
      `deadline ${deadline}: answered at ${at} ms`,
    );
  });
  assert.equal(clock.most, 1, "never more than one turn asked for at a time");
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
