/**
 * How long a connection's access checks take (repos/access.ts): the slowest answer of
 * the last two windows that had one, per connection (a GitHub installation, the
 * GitLab). A refusal waits that long for the slowest connection of the registry
 * (application/authz.ts refusalWait), so the refusal of a name that is not connected
 * takes as long as a hidden repository's own check, whichever connection that
 * repository belongs to.
 *
 * The slowest answer, not an average: every check slower than an average would stand
 * out. Two windows, so a slow answer is forgotten once two windows of newer answers
 * have passed; a connection nobody checks keeps what it knew, since nothing newer says
 * otherwise. The time is the check's as its caller waits for it, the provider's round
 * trip and whatever the cache did with the answer, a failed check's too: while a
 * connection times out, a refusal waits for its time-out as a hidden repository's
 * check on it does.
 */

/** how long one window of answers lasts */
export const LATENCY_WINDOW_MS = 10 * 60_000;

export class CheckLatency {
  private readonly windowMs: number;
  /** per connection: when its current window began, the slowest answer in it, and in the window before */
  private readonly byConnection = new Map<number, { since: number; current?: number; previous?: number }>();

  constructor(windowMs = LATENCY_WINDOW_MS) {
    this.windowMs = windowMs;
  }

  /** a check of `connection` took `ms`, answered at `at` (epoch ms) */
  record(connection: number, ms: number, at: number): void {
    let times = this.byConnection.get(connection);
    if (!times) this.byConnection.set(connection, (times = { since: at }));
    if (at - times.since >= this.windowMs) {
      // a new window: the one that ends is the one before, unless it had no answer
      if (times.current !== undefined) times.previous = times.current;
      times.current = undefined;
      times.since = at;
    }
    times.current = Math.max(times.current ?? 0, ms);
  }

  /** the slowest answer of `connection`'s last two windows with one; undefined: never measured */
  slowest(connection: number): number | undefined {
    const times = this.byConnection.get(connection);
    if (times?.current === undefined && times?.previous === undefined) return undefined;
    return Math.max(times.current ?? 0, times.previous ?? 0);
  }
}
