/**
 * The Live Host's graceful shutdown: the platform sends SIGTERM on every
 * deploy or stop (Fly, docker stop, compose down), a terminal SIGINT or SIGHUP.
 *
 * 1. Stop taking connections: the HTTP server closes its listener, what is
 *    open stays. A request or WebSocket upgrade that still arrives on an open
 *    keep-alive connection is refused with 503 and Retry-After (onClosing:
 *    http/api.ts, http/ws-gate.ts), so no write starts while the documents
 *    flush, and no room is loaded into a host that is going away. A client
 *    retries and finds the next host.
 * 2. Flush the live documents (Hocuspocus Server.destroy): every room is
 *    closed for its clients and its debounced write-through runs.
 * 3. End every WebSocket with 1012 (Service Restart) and cut the ones that
 *    have not closed after `graceMs`. A client reconnects as soon as its
 *    socket is gone and finds the host back after the restart. Left open, the
 *    sockets kept the HTTP server from closing until the hard exit (25 s), and
 *    every editor sat on a room the host had closed, its "not taken back"
 *    timer running down (review of the connection state, finding 1).
 * 4. Exit once the flush settled AND the HTTP server has closed, after
 *    `release` closed what the host holds (live.db, the instance lock), or at
 *    the hard exit, whatever still hangs: the hard exit stays below the
 *    platform's kill timeout. The HTTP server closes at once when nothing is
 *    connected (the last tab closed just before the signal, its room still
 *    storing): an exit on that alone would cut the flush off, and leave a
 *    file behind the room's history. `release` hears whether every document
 *    was stored: only then does the instance lock note a clean stop, so the
 *    next start warns after a hard exit that cut the flush off, or a flush
 *    that gave up a document, as it does after a kill -9 (acceptance finding
 *    43).
 *
 * The exit code says whether everything was stored: 0 when the flush finished
 * and gave up on nothing, 1 when it failed, gave up on a document (the log
 * names each), did not finish before the hard exit, or the shutdown was a
 * crash's (a stray rejection, server.ts). The hard exit's line says which of
 * these it was: "flush may be incomplete" was written at every stop with an
 * open tab, after the documents were long on disk, and a real loss read the
 * same (review M23, M25, M27, L37). A line that reports a loss (a document
 * given up, a flush that failed or did not finish, an exit with 1) is an error
 * line: LIVE_LOG_LEVEL=warn, or an alert on the level, hid it as an info line.
 *
 * Pure wiring, the servers are parameters (test/shutdown.test.ts).
 */

/** the WebSocket close code for a server that restarts (RFC 6455 registry): the client reconnects */
export const SERVICE_RESTART = 1012;

export interface ShutdownDeps {
  /** flush and close every live document (Hocuspocus Server.destroy); `givenUp`
   *  names the rooms whose store still failed at the last try */
  flush(): Promise<{ givenUp?: readonly string[] } | void>;
  /** close every WebSocket client with `code` and `reason`; `force` cuts them without the closing handshake */
  closeSockets(code: number, reason: string, force: boolean): void;
  /** stop listening; `closed` runs once every connection has ended */
  closeHttp(closed: () => void): void;
  /** end the HTTP connections that wait for a next request (keep-alive); a request
   *  still running gets until the hard exit */
  closeIdle(): void;
  /** told first, before anything closes: from now on a request or an upgrade is refused */
  onClosing?(): void;
  /** close what the host holds open (live.db, the instance lock): once, right before the
   *  exit. `clean`: the flush finished and stored every document, also on a crash's
   *  shutdown (whose exit code is 1 all the same); false after a hard exit before the
   *  flush finished, a flush that failed, or one that gave up a document */
  release?(clean: boolean): void;
  exit(code: number): void;
  /** where the shutdown's lines go: `error` for the ones that report a loss (default:
   *  console.error for those, console.log for the rest, through src/log.ts) */
  log?(line: string, level: ShutdownLineLevel): void;
  /** the exit whatever still hangs, below the platform's kill timeout */
  hardExitMs: number;
  /** how long the sockets get for their closing handshake before they are cut (default 1 s) */
  graceMs?: number;
}

/** `error`: a line that reports a document not stored, or an exit with 1 */
export type ShutdownLineLevel = "info" | "error";

const consoleLine = (line: string, level: ShutdownLineLevel): void =>
  level === "error" ? console.error(line) : console.log(line);

/**
 * The handler for the shutdown signals: the first one shuts down, a second one
 * changes nothing. `failed` (a crash's shutdown) exits with 1 whatever the flush did.
 */
export function gracefulShutdown(deps: ShutdownDeps): (signal: string, failed?: boolean) => void {
  let shuttingDown = false;
  return (signal, failed = false) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const log = deps.log ?? consoleLine;
    deps.onClosing?.();
    log(`${signal}: flushing live documents, closing sockets`, "info");
    const startedAt = Date.now();
    // the exit waits for both: the documents on disk, and every connection gone
    let flushed = false;
    // every document of the flush is on disk; the exit code also counts a crash
    let documentsStored = true;
    const stored = (): boolean => documentsStored && !failed;
    let httpClosed = false;
    let exited = false;
    const exit = (code: number, line: string): void => {
      if (exited) return;
      exited = true;
      try {
        deps.release?.(flushed && documentsStored);
      } catch (e) {
        log(
          `shutdown: could not close live.db or the instance lock: ${e instanceof Error ? e.message : String(e)}`,
          "error",
        );
      }
      log(line, code === 0 ? "info" : "error");
      deps.exit(code);
    };
    const hardExit = setTimeout(() => {
      if (!flushed) {
        exit(
          1,
          `shutdown: hard exit after ${deps.hardExitMs}ms before the flush finished: documents may not be stored`,
        );
        return;
      }
      exit(
        stored() ? 0 : 1,
        `shutdown: hard exit after ${deps.hardExitMs}ms with a request or socket still open; the flush had finished`,
      );
    }, deps.hardExitMs);
    hardExit.unref();
    const exitOnceDone = (): void => {
      if (flushed && httpClosed) exit(stored() ? 0 : 1, `shutdown complete in ${Date.now() - startedAt}ms`);
    };
    deps.closeHttp(() => {
      httpClosed = true;
      exitOnceDone();
    });
    void deps
      .flush()
      .then((flushed) => {
        const lost = flushed?.givenUp ?? [];
        if (lost.length > 0) documentsStored = false;
        if (lost.length === 0) log(`flush complete: live documents persisted in ${Date.now() - startedAt}ms`, "info");
        else {
          log(
            `flush complete in ${Date.now() - startedAt}ms, except ${lost.length} document(s) given up: ${lost.join(", ")}`,
            "error",
          );
        }
      })
      .catch((e: unknown) => {
        documentsStored = false;
        log(`shutdown flush failed: ${e instanceof Error ? e.message : String(e)}`, "error");
      })
      .finally(() => {
        // the documents are on disk: the clients may go, and come back to the next host
        deps.closeSockets(SERVICE_RESTART, "Service Restart", false);
        deps.closeIdle();
        const cut = setTimeout(() => deps.closeSockets(SERVICE_RESTART, "Service Restart", true), deps.graceMs ?? 1000);
        cut.unref();
        flushed = true;
        exitOnceDone();
      });
  };
}
