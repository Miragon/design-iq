/**
 * StoreHealth (src/application/store-health.ts): which rooms could not be
 * stored, the retries that store them again on a backoff until a store works,
 * and the shutdown's last try that gives up on the rest by name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { StoreHealth } from "../src/application/store-health.ts";

const ROOM = "acme/models/processes/order.bpmn";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** timers the test fires by hand, recording the delay each retry was scheduled with */
function manualTimers() {
  const due = new Map<number, () => void>();
  const delays: number[] = [];
  let next = 0;
  return {
    delays,
    pending: () => due.size,
    timers: {
      set: (run: () => void, ms: number) => {
        delays.push(ms);
        due.set(++next, run);
        return next;
      },
      clear: (timer: unknown) => void due.delete(timer as number),
    },
    /** run every due retry, and let its store report back */
    async fire() {
      const runs = [...due.values()];
      due.clear();
      for (const run of runs) run();
      await sleep(0);
    },
  };
}

test("a failing room is held and retried on a doubling, bounded backoff until a store works", async () => {
  const clock = manualTimers();
  let works = false;
  let tries = 0;
  const health: StoreHealth = new StoreHealth({
    firstRetryMs: 2_000,
    maxRetryMs: 30_000,
    timers: clock.timers,
    // the store reports back as collab.ts onStoreDocument does
    retry: async (room) => {
      tries++;
      if (works) health.stored(room);
      else health.failed(room, "live.db refused it: database or disk is full");
      return true;
    },
  });
  health.failed(ROOM, "live.db refused it: database or disk is full");
  assert.equal(health.holds(ROOM), true);
  const since = health.failure(ROOM)?.since;
  assert.deepEqual(health.failure(ROOM), {
    reason: "live.db refused it: database or disk is full",
    since,
    inLiveDb: false,
  });
  // a further failure in between (an edit's own store) does not push the retry out
  health.failed(ROOM, "live.db refused it: database or disk is full");
  assert.equal(clock.pending(), 1);
  for (let i = 0; i < 6; i++) await clock.fire();
  assert.equal(tries, 6);
  assert.deepEqual(clock.delays, [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  assert.equal(health.failure(ROOM)?.since, since, "since: the first failure");
  works = true;
  await clock.fire();
  assert.equal(health.problem(ROOM), undefined, "a store that works ends the retries");
  assert.equal(health.holds(ROOM), false);
  assert.equal(clock.pending(), 0, "no retry after it stored");
  // a later failure starts over at the first delay
  health.failed(ROOM, "the file refused it: EACCES", true);
  assert.equal(clock.delays.at(-1), 2_000);
});

test("forget drops a room and its retries: a room that is gone leaves /healthz", async () => {
  let tries = 0;
  const health = new StoreHealth({
    firstRetryMs: 10,
    retry: async () => {
      tries++;
      return true;
    },
  });
  health.failed(ROOM, "the file refused it: EACCES", true);
  assert.equal(health.failure(ROOM)?.inLiveDb, true);
  health.forget(ROOM);
  assert.deepEqual(health.failures(), []);
  assert.equal(health.holds(ROOM), false);
  await sleep(40);
  assert.equal(tries, 0, "no retry of a room that is gone");
});

test("a retry of a room that is no longer loaded ends its entry", async () => {
  const health = new StoreHealth({ firstRetryMs: 10, retry: async () => false });
  health.failed(ROOM, "live.db refused it: disk I/O error");
  await sleep(40);
  assert.deepEqual(health.failures(), []);
});

test("a shutdown's last try stores what works now, gives up on the rest by name and holds nothing", async () => {
  const OTHER = "acme/models/processes/invoice.bpmn";
  const health: StoreHealth = new StoreHealth({
    firstRetryMs: 60_000, // no scheduled retry gets in first
    retry: async (room) => {
      if (room === OTHER) health.stored(room);
      else health.failed(room, "live.db refused it: database or disk is full");
      return true;
    },
  });
  health.failed(ROOM, "live.db refused it: database or disk is full");
  health.failed(OTHER, "the file refused it: EACCES", true);
  const lost = await health.lastTry();
  assert.deepEqual(
    lost.map(({ room, reason, inLiveDb }) => ({ room, reason, inLiveDb })),
    [{ room: ROOM, reason: "live.db refused it: database or disk is full", inLiveDb: false }],
  );
  assert.equal(health.holds(ROOM), false, "nothing is held any more: the room may unload");
  // it unloads (collab.ts afterUnloadDocument forgets it): still named as given up
  health.forget(ROOM);
  assert.deepEqual(
    health.abandoned().map(({ room }) => room),
    [ROOM],
  );
  // a store failing after the last try (a connected room's last edit, during
  // server.destroy()) is given up too, and schedules nothing
  health.failed(OTHER, "the file refused it: EACCES", true);
  assert.equal(health.holds(OTHER), false);
  assert.deepEqual(
    health
      .abandoned()
      .map(({ room }) => room)
      .sort(),
    [OTHER, ROOM].sort(),
  );
});

test("without a retry, a failing room is held until a store of its own works, and the last try gives it up", async () => {
  const health = new StoreHealth();
  health.failed(ROOM, "the file refused it: EACCES", true);
  assert.equal(health.holds(ROOM), true);
  assert.deepEqual(
    (await health.lastTry()).map(({ room }) => room),
    [ROOM],
  );
  assert.equal(health.holds(ROOM), false);
});

test("a room that keeps failing is logged when it starts, when the reason changes, once an hour, and when it stores again", async () => {
  const clock = manualTimers();
  let now = 1_000_000;
  const lines: string[] = [];
  const told: Array<{ room: string; failure: unknown }> = [];
  const health: StoreHealth = new StoreHealth({
    now: () => now,
    timers: clock.timers,
    log: (line) => void lines.push(line),
    remindEveryMs: 3_600_000,
    notify: (room, failure) => void told.push({ room, failure }),
    retry: async (room) => {
      health.failed(room, "the document is 9900 bytes, over the 8000 byte limit (LIVE_MAX_DOC_BYTES)");
      return true;
    },
  });
  health.failed(ROOM, "the document is 9900 bytes, over the 8000 byte limit (LIVE_MAX_DOC_BYTES)");
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /^not stored: acme\/models\/processes\/order\.bpmn: the document is 9900 bytes/);
  assert.match(lines[0] ?? "", /the change is in memory only/);
  // a day of retries every 30 s, and REST reads failing in between: one reminder an hour
  for (let i = 0; i < 2_880; i++) {
    now += 30_000;
    await clock.fire();
    if (i % 100 === 0) health.failed(ROOM, "the document is 9900 bytes, over the 8000 byte limit (LIVE_MAX_DOC_BYTES)");
  }
  const reminders = lines.filter((line) => line.startsWith("still not stored:"));
  assert.ok(reminders.length >= 23 && reminders.length <= 24, `${reminders.length} reminders a day`);
  assert.equal(lines.length, 1 + reminders.length, "nothing else");
  assert.equal(told.length, 1, "the editors heard it once");
  // another reason is news, for the log and the editors
  health.failed(ROOM, "the file refused it: ENOSPC", true);
  assert.match(lines.at(-1) ?? "", /^not stored: .*ENOSPC; live\.db has the change, its file does not/);
  assert.deepEqual(told.at(-1), {
    room: ROOM,
    failure: { reason: "the file refused it: ENOSPC", since: 1_000_000, inLiveDb: true },
  });
  health.stored(ROOM);
  assert.match(lines.at(-1) ?? "", /^stored again: acme\/models\/processes\/order\.bpmn, failing since /);
  assert.deepEqual(told.at(-1), { room: ROOM, failure: undefined });
  // a room that is gone is nobody's news
  health.failed(ROOM, "live.db refused it: disk I/O error");
  const before = told.length;
  health.forget(ROOM);
  assert.equal(told.length, before);
});
