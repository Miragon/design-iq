/**
 * The graceful shutdown (src/http/shutdown.ts), with the servers as fakes:
 * the listener closes first, the documents flush, then every WebSocket ends
 * with 1012 Service Restart and what has not closed after the grace is cut,
 * so the clients reconnect at once instead of sitting on closed rooms until
 * the hard exit (review of the connection state, finding 1). The exit waits
 * for the flush also when nothing is connected and the HTTP server closes at
 * once. The real run, a Live Host restarted under a live session:
 * test/restart-rejoin.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { gracefulShutdown, SERVICE_RESTART, type ShutdownDeps } from "../src/http/shutdown.ts";

function fakes(flush: () => Promise<void>) {
  const events: string[] = [];
  let closedHttp: (() => void) | undefined;
  const deps: ShutdownDeps = {
    flush: async () => {
      events.push("flush");
      await flush();
      events.push("flushed");
    },
    closeSockets: (code, reason, force) => void events.push(`sockets ${code} ${reason}${force ? " cut" : ""}`),
    closeHttp: (closed) => {
      events.push("stop listening");
      closedHttp = closed;
    },
    closeIdle: () => void events.push("idle connections closed"),
    exit: (code) => void events.push(`exit ${code}`),
    log: () => undefined,
    hardExitMs: 25_000,
  };
  return { deps, events, httpClosed: () => closedHttp?.() };
}

test("stop listening, flush, end every socket with 1012, cut the rest after the grace, exit once all closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let flushed!: () => void;
  const { deps, events, httpClosed } = fakes(() => new Promise<void>((resolve) => (flushed = resolve)));
  const shutdown = gracefulShutdown(deps);
  shutdown("SIGTERM");
  assert.deepEqual(events, ["stop listening", "flush"], "nobody new gets in while the documents flush");
  // the sockets stay while the documents are not on disk: an edit on its way still lands
  t.mock.timers.tick(5_000);
  assert.deepEqual(events, ["stop listening", "flush"]);
  flushed();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events.slice(2), [
    "flushed",
    `sockets ${SERVICE_RESTART} Service Restart`,
    "idle connections closed",
  ]);
  t.mock.timers.tick(1_000);
  assert.equal(events.at(-1), `sockets ${SERVICE_RESTART} Service Restart cut`, "what did not close in time is cut");
  httpClosed();
  assert.equal(events.at(-1), "exit 0", "no wait for the hard exit");
  // a second signal changes nothing
  shutdown("SIGINT");
  assert.equal(events.filter((e) => e === "flush").length, 1);
});

test("nothing connected at the signal: the HTTP server closes at once, the exit still waits for the flush", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let flushed!: () => void;
  const { deps, events, httpClosed } = fakes(() => new Promise<void>((resolve) => (flushed = resolve)));
  gracefulShutdown(deps)("SIGTERM");
  // the last tab closed just before the signal: no connection left, its room still storing
  httpClosed();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!events.includes("exit 0"), "an exit now would cut the flush off and leave the file behind the room");
  t.mock.timers.tick(5_000);
  assert.ok(!events.includes("exit 0"));
  flushed();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.at(-1), "exit 0", "the documents on disk, nothing connected: exit");
  assert.equal(events.filter((e) => e === "exit 0").length, 1);
  assert.ok(events.indexOf("flushed") < events.indexOf("exit 0"));
});

test("a flush that fails still ends the sockets; the hard exit stays the last word, with exit code 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { deps, events } = fakes(() => Promise.reject(new Error("disk full")));
  gracefulShutdown(deps)("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(events.includes(`sockets ${SERVICE_RESTART} Service Restart`));
  assert.ok(!events.some((e) => e.startsWith("exit")), "a connection still open: no exit yet");
  t.mock.timers.tick(25_000);
  assert.equal(events.at(-1), "exit 1", "the hard exit, below the platform's kill timeout: the flush failed");
});

test("the closing line names the documents whose store still failed at the last try", async () => {
  const lines: string[] = [];
  const deps = (givenUp?: readonly string[]): ShutdownDeps => ({
    flush: () => Promise.resolve(givenUp ? { givenUp } : undefined),
    closeSockets: () => undefined,
    closeHttp: () => undefined,
    closeIdle: () => undefined,
    exit: () => undefined,
    log: (line) => void lines.push(line),
    hardExitMs: 25_000,
  });
  gracefulShutdown(deps(["acme/models/processes/order.bpmn"]))("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(
    lines.at(-1) ?? "",
    /^flush complete in \d+ms, except 1 document\(s\) given up: acme\/models\/processes\/order\.bpmn$/,
  );
  lines.length = 0;
  gracefulShutdown(deps([]))("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(lines.at(-1) ?? "", /^flush complete: live documents persisted in \d+ms$/);
});

test("the exit code says whether everything was stored: 0 when nothing was given up, 1 when a document was", async () => {
  const run = async (givenUp: readonly string[], failed = false) => {
    const events: string[] = [];
    let closed!: () => void;
    const deps: ShutdownDeps = {
      flush: () => Promise.resolve({ givenUp }),
      closeSockets: () => undefined,
      closeHttp: (done) => (closed = done),
      closeIdle: () => undefined,
      onClosing: () => void events.push("closing"),
      release: (clean) => void events.push(clean ? "released clean" : "released unclean"),
      exit: (code) => void events.push(`exit ${code}`),
      log: (line) => void events.push(line),
      hardExitMs: 25_000,
    };
    gracefulShutdown(deps)("SIGTERM", failed);
    closed();
    await new Promise((resolve) => setImmediate(resolve));
    return events;
  };
  const clean = await run([]);
  assert.equal(clean[0], "closing", "requests and upgrades are refused before anything closes");
  assert.deepEqual(
    clean.slice(-3).map((e) => e.replace(/\d+ms/, "Nms")),
    ["released clean", "shutdown complete in Nms", "exit 0"],
  );
  const lost = await run(["acme/models/processes/order.bpmn"]);
  assert.equal(lost.at(-1), "exit 1", "a document given up is a shutdown that lost something");
  // live.db and the instance lock close also then, and the next start hears of the loss (finding 43)
  assert.ok(lost.includes("released unclean"), lost.join("\n"));
  const crash = await run([], true);
  assert.equal(crash.at(-1), "exit 1", "a crash's shutdown (an unhandled rejection) exits 1 whatever the flush did");
  assert.ok(crash.includes("released clean"), "every document stored: nothing for the next start to warn about");
});

test("the hard exit says what hangs: a request after the flush keeps the flush's code, an unfinished flush is 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lines: string[] = [];
  const codes: number[] = [];
  const releases: boolean[] = [];
  const deps = (flush: () => Promise<void>): ShutdownDeps => ({
    flush,
    closeSockets: () => undefined,
    closeHttp: () => undefined, // a request still running: the HTTP server never closes
    closeIdle: () => undefined,
    release: (clean) => void releases.push(clean),
    exit: (code) => void codes.push(code),
    log: (line) => void lines.push(line),
    hardExitMs: 25_000,
  });
  gracefulShutdown(deps(() => Promise.resolve()))("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(25_000);
  assert.deepEqual(codes, [0], "the documents were stored: a request left running is no loss of theirs");
  assert.match(
    lines.at(-1) ?? "",
    /hard exit after 25000ms with a request or socket still open; the flush had finished/,
  );
  assert.ok(!lines.some((line) => line.includes("may not be stored")), "no false alarm after a finished flush");

  lines.length = 0;
  gracefulShutdown(deps(() => new Promise<void>(() => undefined)))("SIGTERM");
  t.mock.timers.tick(25_000);
  assert.deepEqual(codes, [0, 1]);
  assert.match(lines.at(-1) ?? "", /hard exit after 25000ms before the flush finished: documents may not be stored/);
  // the instance lock notes a clean stop only for the first: the next start warns after the second (finding 43)
  assert.deepEqual(releases, [true, false]);
});
