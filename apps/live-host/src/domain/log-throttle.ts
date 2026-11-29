/**
 * Lines a stranger can cause, bounded (review M51): a refused WebSocket sign-in or
 * upgrade costs a client one message, and each wrote a line (Hocuspocus's with a
 * whole stack trace), about 870 bytes. A socket that kept trying wrote megabytes a
 * minute into a log that shares its disk with live.db.
 *
 * Per kind, the first `limit` lines of a window are written; the rest are counted
 * and told in one line when the window is over (at the next line of that kind or
 * at flush(), which server.ts calls once a window), and at the exit whether it is over
 * or not (flush(true)). Pure: the clock is a parameter.
 */
export interface LogThrottleOptions {
  /** lines of one kind written per window */
  limit: number;
  windowMs: number;
  write: (line: string) => void;
  now?: () => number;
}

interface Window {
  startedAt: number;
  written: number;
  held: number;
}

export class LogThrottle {
  private readonly windows = new Map<string, Window>();
  private readonly opts: LogThrottleOptions;
  private readonly now: () => number;

  constructor(opts: LogThrottleOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  /** write `line` of kind `kind`, unless that kind used up its window */
  line(kind: string, line: string): void {
    const now = this.now();
    let window = this.windows.get(kind);
    if (window && now - window.startedAt >= this.opts.windowMs) {
      this.tell(kind, window);
      window = undefined;
    }
    if (!window) {
      window = { startedAt: now, written: 0, held: 0 };
      this.windows.set(kind, window);
    }
    if (window.written < this.opts.limit) {
      window.written++;
      this.opts.write(line);
    } else {
      window.held++;
    }
  }

  /** tell what the windows that are over held back, and forget them; `all` (at the
   *  exit) tells every window, over or not: no later flush would tell what it held */
  flush(all = false): void {
    const now = this.now();
    for (const [kind, window] of this.windows) {
      if (!all && now - window.startedAt < this.opts.windowMs) continue;
      this.tell(kind, window);
      this.windows.delete(kind);
    }
  }

  private tell(kind: string, window: Window): void {
    if (window.held === 0) return;
    const seconds = Math.round(this.opts.windowMs / 1000);
    this.opts.write(`${window.held} more ${kind} within ${seconds}s, not logged one by one`);
  }
}
