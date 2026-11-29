/**
 * The Live Host's graceful shutdown: the platform sends SIGTERM on every
 * deploy or stop (Fly, docker stop, compose down), a terminal SIGINT or SIGHUP.
 *
 * 1. Stop taking connections: the HTTP server closes its listener, what is
 *    open stays. A client that reconnects meanwhile is refused and retries,
 *    instead of loading a room into a host that is going away.
 * 2. Flush the live documents (Hocuspocus Server.destroy): every room is
 *    closed for its clients and its debounced write-through runs.
 * 3. End every WebSocket with 1012 (Service Restart) and cut the ones that
 *    have not closed after `graceMs`. A client reconnects as soon as its
 *    socket is gone and finds the host back after the restart. Left open, the
 *    sockets kept the HTTP server from closing until the hard exit (25 s), and
 *    every editor sat on a room the host had closed, its "not taken back"
 *    timer running down (review of the connection state, finding 1).
 * 4. Exit once the flush settled AND the HTTP server has closed, or at the
 *    hard exit, whatever still hangs: the hard exit stays below the
 *    platform's kill timeout. The HTTP server closes at once when nothing is
 *    connected (the last tab closed just before the signal, its room still
 *    storing): an exit on that alone would cut the flush off, and leave a
 *    file behind the room's history.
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
  exit(code: number): void;
  log(line: string): void;
  /** the exit whatever still hangs, below the platform's kill timeout */
  hardExitMs: number;
  /** how long the sockets get for their closing handshake before they are cut (default 1 s) */
  graceMs?: number;
}

/** the handler for the shutdown signals: the first one shuts down, a second one changes nothing */
export function gracefulShutdown(deps: ShutdownDeps): (signal: string) => void {
  let shuttingDown = false;
  return (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    deps.log(`${signal} — flushing live documents, closing sockets`);
    const startedAt = Date.now();
    const hardExit = setTimeout(() => {
      deps.log(`shutdown: hard exit after ${deps.hardExitMs}ms — flush may be incomplete`);
      deps.exit(0);
    }, deps.hardExitMs);
    hardExit.unref();
    // the exit waits for both: the documents on disk, and every connection gone
    let flushed = false;
    let httpClosed = false;
    const exitOnceDone = (): void => {
      if (flushed && httpClosed) deps.exit(0);
    };
    deps.closeHttp(() => {
      httpClosed = true;
      exitOnceDone();
    });
    void deps
      .flush()
      .then((flushed) => {
        const lost = flushed?.givenUp ?? [];
        deps.log(
          lost.length === 0
            ? `flush complete: live documents persisted in ${Date.now() - startedAt}ms`
            : `flush complete in ${Date.now() - startedAt}ms, except ${lost.length} document(s) given up: ${lost.join(", ")}`,
        );
      })
      .catch((e: unknown) => deps.log(`shutdown flush failed: ${e instanceof Error ? e.message : String(e)}`))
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
