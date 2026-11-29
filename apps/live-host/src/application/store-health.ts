/**
 * Which rooms the Live Host could not store, and why: live.db refused the lineage
 * (a full or read-only disk), the file refused the write-through (a permission, a
 * full disk), or the document grew past LIVE_MAX_DOC_BYTES. Hocuspocus catches a
 * failed store, logs it and goes on; nothing else heard of it, so a REST or MCP
 * save answered 200 for a change that was gone at the next restart, and /healthz
 * said ok (review H14, M4). Now a save asks here after its store (content.ts) and
 * answers 503, and /healthz reports the rooms.
 *
 * A failed store also keeps its document. Hocuspocus skips only the unload right
 * after the store that failed: the last client leaving, a REST read's disconnect
 * or a shutdown unloaded the document all the same, and nothing tried the store
 * again, so a change live.db had refused was gone. Now:
 *
 *   holds(room)   while its last store failed, the room stays loaded (collab.ts
 *                 beforeUnloadDocument refuses the unload)
 *   retry         it is stored again on a backoff (2 s, doubling, then every
 *                 30 s) until a store works; then it unloads as usual
 *   forget(room)  the room is gone (unloaded, retired by a rename or a delete, its
 *                 model deleted or moved): its entry goes, so /healthz is not left
 *                 degraded by a room that no longer exists
 *   lastTry()     a shutdown stores each failing room once more and gives up on
 *                 the ones that still fail, by name: nothing is held from then on,
 *                 so server.destroy() is not kept waiting until the hard exit
 *
 * A room that never recovers (a removed folder, a full disk) fails every 30 s
 * for good, and every REST read of it fails once more: the log hears of it when
 * it starts failing, when the reason changes, once an hour while it goes on,
 * and when a store works again, one line each. The room's editors hear the same
 * turns (notify): their unsynced count is 0 as soon as the room has a change,
 * stored or not.
 */
export interface StoreFailure {
  reason: string;
  /** epoch ms of the first failure since the room last stored */
  since: number;
  /** live.db holds the change and only the file lacks it (a restart keeps the
   *  change); false: live.db refused it or the size limit kept it out, the
   *  change is in memory only */
  inLiveDb: boolean;
}

export interface StoreHealthOptions {
  now?: () => number;
  /** store the room's loaded document again now; its outcome comes back through
   *  failed() or stored(). Resolves false when the room is not loaded (nothing
   *  to store). Absent: no retries (a failing room is held until a store of its
   *  own works) */
  retry?: (room: string) => Promise<boolean>;
  /** the first retry's delay; each further one doubles, up to maxRetryMs */
  firstRetryMs?: number;
  maxRetryMs?: number;
  /** the timers the retries run on (unref'd: a retry never keeps the process
   *  alive); tests pass their own */
  timers?: RetryTimers;
  /** where the failures and recoveries are logged: a failure is an `error` line, so
   *  LIVE_LOG_LEVEL=warn or an alert on the level never misses one (default: console.error
   *  for those, console.log for the rest) */
  log?: (line: string, level: "info" | "error") => void;
  /** how often a room that keeps failing for the same reason is logged again */
  remindEveryMs?: number;
  /** the room's store started failing, failed for another reason, or (failure
   *  undefined) worked again: its editors are told (server.ts) */
  notify?: (room: string, failure: StoreFailure | undefined) => void;
}

export interface RetryTimers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const NODE_TIMERS: RetryTimers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export class StoreHealth {
  private readonly failing = new Map<string, StoreFailure>();
  /** the rooms a shutdown gave up on (lastTry), kept for its log after they unload */
  private readonly givenUp = new Map<string, StoreFailure>();
  private readonly attempts = new Map<string, number>();
  private readonly timers = new Map<string, unknown>();
  private readonly clock: RetryTimers;
  private readonly now: () => number;
  private readonly retry: StoreHealthOptions["retry"];
  private readonly firstRetryMs: number;
  private readonly maxRetryMs: number;
  private readonly log: (line: string, level: "info" | "error") => void;
  private readonly remindEveryMs: number;
  private readonly notify: StoreHealthOptions["notify"];
  /** when each failing room was last logged */
  private readonly loggedAt = new Map<string, number>();
  /** a shutdown is under way: nothing is held or retried any more */
  private shutdown = false;

  constructor(options: StoreHealthOptions = {}) {
    this.now = options.now ?? Date.now;
    this.retry = options.retry;
    this.firstRetryMs = options.firstRetryMs ?? 2_000;
    this.maxRetryMs = options.maxRetryMs ?? 30_000;
    this.clock = options.timers ?? NODE_TIMERS;
    this.log = options.log ?? ((line, level) => (level === "error" ? console.error(line) : console.log(line)));
    this.remindEveryMs = options.remindEveryMs ?? 3_600_000;
    this.notify = options.notify;
  }

  failed(room: string, reason: string, inLiveDb = false): void {
    const previous = this.failing.get(room);
    const failure = { reason, since: previous?.since ?? this.now(), inLiveDb };
    this.failing.set(room, failure);
    if (this.shutdown) {
      this.givenUp.set(room, failure);
      return;
    }
    const kept = inLiveDb ? "live.db has the change, its file does not" : "the change is in memory only";
    if (!previous || previous.reason !== reason || previous.inLiveDb !== inLiveDb) {
      this.log(
        `not stored: ${room}: ${reason}; ${kept}. It stays loaded and is stored again until a store works`,
        "error",
      );
      this.loggedAt.set(room, this.now());
      this.notify?.(room, failure);
    } else if (this.now() - (this.loggedAt.get(room) ?? 0) >= this.remindEveryMs) {
      const tries = this.attempts.get(room) ?? 0;
      this.log(
        `still not stored: ${room} since ${new Date(failure.since).toISOString()} (${tries} retries): ${reason}; ${kept}`,
        "error",
      );
      this.loggedAt.set(room, this.now());
    }
    this.schedule(room);
  }

  stored(room: string): void {
    const failure = this.failing.get(room);
    if (failure) {
      this.log(
        `stored again: ${room}, failing since ${new Date(failure.since).toISOString()} (${failure.reason})`,
        "info",
      );
      this.notify?.(room, undefined);
    }
    this.drop(room);
    this.givenUp.delete(room);
  }

  /** the room is gone (unloaded, retired, its model deleted or moved) */
  forget(room: string): void {
    this.drop(room);
  }

  /** why the room's last store failed; undefined when it stored */
  problem(room: string): string | undefined {
    return this.failing.get(room)?.reason;
  }

  /** the room's last store failure; undefined when it stored */
  failure(room: string): StoreFailure | undefined {
    return this.failing.get(room);
  }

  /** whether the room must stay loaded: its last store failed, and no shutdown
   *  gave up on it */
  holds(room: string): boolean {
    return !this.shutdown && this.failing.has(room);
  }

  /** whether a shutdown's last try (lastTry) has begun: a store that fails from
   *  then on is given up instead of keeping its document */
  shuttingDown(): boolean {
    return this.shutdown;
  }

  /** the rooms whose last store failed, for /healthz */
  failures(): Array<{ room: string } & StoreFailure> {
    return [...this.failing].map(([room, failure]) => ({ room, ...failure }));
  }

  /**
   * A shutdown: the retries stop and nothing is held any more (a store that fails
   * from now on is given up, collab.ts), then each failing room is stored once
   * more. Returns the rooms given up so far, with their last failure.
   */
  async lastTry(): Promise<Array<{ room: string } & StoreFailure>> {
    const rooms = [...this.failing.keys()];
    this.shutdown = true;
    for (const timer of this.timers.values()) this.clock.clear(timer);
    this.timers.clear();
    await Promise.all(
      rooms.map(async (room) => {
        const tried = (await this.retry?.(room).catch(() => false)) ?? false;
        const failure = this.failing.get(room);
        if (!tried && failure) this.givenUp.set(room, failure);
      }),
    );
    return this.abandoned();
  }

  /** the rooms a shutdown gave up on, with their last failure */
  abandoned(): Array<{ room: string } & StoreFailure> {
    return [...this.givenUp].map(([room, failure]) => ({ room, ...failure }));
  }

  private drop(room: string): void {
    this.failing.delete(room);
    this.attempts.delete(room);
    this.loggedAt.delete(room);
    if (this.timers.has(room)) this.clock.clear(this.timers.get(room));
    this.timers.delete(room);
  }

  /** the next retry of a failing room, unless one is already due */
  private schedule(room: string): void {
    if (!this.retry || this.shutdown || this.timers.has(room)) return;
    const delay = Math.min(this.firstRetryMs * 2 ** (this.attempts.get(room) ?? 0), this.maxRetryMs);
    this.timers.set(
      room,
      this.clock.set(() => void this.attempt(room), delay),
    );
  }

  private async attempt(room: string): Promise<void> {
    this.timers.delete(room);
    if (this.shutdown || !this.failing.has(room) || !this.retry) return;
    this.attempts.set(room, (this.attempts.get(room) ?? 0) + 1);
    const loaded = await this.retry(room).catch(() => true);
    if (!loaded) {
      console.log(`store retry: ${room} is no longer loaded, nothing left to store`);
      this.forget(room);
      return;
    }
    // the store reported back (failed() scheduled the next try, stored() ended
    // them); one that ended neither way is tried again all the same
    if (this.failing.has(room)) this.schedule(room);
  }
}
