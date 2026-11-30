/**
 * One Live Host per data directory (adapters/sqlite/instance-lock.ts, review M30,
 * M33): a second process on the same data waits a moment for the first to stop,
 * then refuses to start and names the holder; a holder that died (kill -9) blocks
 * nothing, the kernel drops its lock with it. With the real server (src/server.ts)
 * spawned twice on one data directory too.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DataDirTaken, HOLDER_FILE, lockDataDir } from "../src/adapters/sqlite/instance-lock.ts";
import { gracefulShutdown, type ShutdownDeps } from "../src/http/shutdown.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "..", "src", "server.ts");
const LOCK_MODULE = join(HERE, "..", "src", "adapters", "sqlite", "instance-lock.ts");

test("a second holder is refused at once with waitMs 0, naming the first; released, the data is free", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  await assert.rejects(
    () => lockDataDir(dir, { waitMs: 0, log: () => undefined }),
    (e: unknown) =>
      e instanceof DataDirTaken &&
      e.message.startsWith(`another Live Host is running on ${dir} (process ${process.pid} on `) &&
      e.message.includes("One Live Host per data directory"),
  );
  first.release(true);
  const second = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  second.release(true);
});

test("a second Live Host waits for the first to stop (a restart that overlaps), then takes over", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  const lines: string[] = [];
  setTimeout(() => first.release(true), 300);
  const started = Date.now();
  const second = await lockDataDir(dir, { waitMs: 5_000, pollMs: 50, log: (line) => void lines.push(line) });
  assert.ok(Date.now() - started >= 250);
  assert.match(lines[0] ?? "", /another Live Host runs on .* waiting up to 5s for it to stop/);
  assert.match(lines[1] ?? "", /the other Live Host stopped/);
  second.release(true);
  // and one that does not stop: refused once the wait is over
  const holder = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  t.after(() => holder.release(true));
  await assert.rejects(
    () => lockDataDir(dir, { waitMs: 200, pollMs: 50, log: () => undefined }),
    /did not stop within 200ms/,
  );
});

/** a process that takes the lock and holds it until it is killed */
function holderProcess(dir: string): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { lockDataDir } = await import(${JSON.stringify(LOCK_MODULE)});
       await lockDataDir(${JSON.stringify(dir)}, { waitMs: 0, log: () => undefined });
       console.log("holding");
       setInterval(() => undefined, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  return new Promise((resolve, reject) => {
    child.stdout!.on("data", (chunk: Buffer) => chunk.toString().includes("holding") && resolve(child));
    child.once("exit", (code) => reject(new Error(`the holder exited (${code})`)));
  });
}

test("across processes: held by another process it is refused; that process killed with -9, it is free at once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const holder = await holderProcess(dir);
  t.after(() => holder.kill("SIGKILL"));
  await assert.rejects(
    () => lockDataDir(dir, { waitMs: 0, log: () => undefined }),
    (e: unknown) => e instanceof DataDirTaken && e.message.includes(`(process ${holder.pid} on `),
  );
  const gone = new Promise((resolve) => holder.once("exit", resolve));
  holder.kill("SIGKILL");
  await gone;
  const started = Date.now();
  const lock = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.ok(Date.now() - started < 1000, "no stale lock to wait out");
  lock.release(true);
});

test("a release notes the clean stop; a holder killed with -9 is named to the next one; an older release's file says nothing (finding 43)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // a fresh data directory: nobody before
  const first = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.equal(first.uncleanStopOf, undefined);
  assert.equal(JSON.parse(readFileSync(join(dir, HOLDER_FILE), "utf8")).stoppedAt, null, "running: no stop yet");
  first.release(true);
  assert.ok(!Number.isNaN(Date.parse(JSON.parse(readFileSync(join(dir, HOLDER_FILE), "utf8")).stoppedAt)));
  const afterClean = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.equal(afterClean.uncleanStopOf, undefined, "a clean stop is no crash");
  afterClean.release(true);

  // a holder that dies without its release (kill -9, an out-of-memory kill)
  const holder = await holderProcess(dir);
  const gone = new Promise((resolve) => holder.once("exit", resolve));
  holder.kill("SIGKILL");
  await gone;
  const afterKill = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.match(afterKill.uncleanStopOf ?? "", new RegExp(`^process ${holder.pid} on .*, since \\d{4}-`));
  afterKill.release(true);

  // the holder file of a release that noted no stop at all: no claim either way
  writeFileSync(
    join(dir, HOLDER_FILE),
    `${JSON.stringify({ pid: 7, host: "old", since: "2026-11-01T00:00:00.000Z" })}\n`,
  );
  const afterOld = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.equal(afterOld.uncleanStopOf, undefined);
  afterOld.release(true);
});

test("a release that is not clean notes no stop: the next start names the holder as after a kill -9", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  first.release(false);
  assert.equal(JSON.parse(readFileSync(join(dir, HOLDER_FILE), "utf8")).stoppedAt, null);
  const next = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  assert.match(next.uncleanStopOf ?? "", new RegExp(`^process ${process.pid} on .*, since \\d{4}-`));
  next.release(true);
});

/** the shutdown of http/shutdown.ts over a held data directory, its release the server's (src/server.ts) */
async function shutDownOver(dir: string, flush: ShutdownDeps["flush"], failed = false) {
  const lock = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  const lines: string[] = [];
  const exited = new Promise<number>((resolve) =>
    gracefulShutdown({
      flush,
      closeSockets: () => undefined,
      closeHttp: (closed) => closed(),
      closeIdle: () => undefined,
      release: (clean) => lock.release(clean),
      exit: resolve,
      log: (line) => void lines.push(line),
      hardExitMs: 100,
      graceMs: 10,
    })("SIGTERM", failed),
  );
  const code = await exited;
  const next = await lockDataDir(dir, { waitMs: 0, log: () => undefined });
  next.release(true);
  return { code, lines, uncleanStopOf: next.uncleanStopOf };
}

test("a shutdown that met the hard exit before the flush finished, or gave up a document, is no clean stop (finding 43)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // the flush still hangs at the hard exit (a slow disk, a store retry)
  const cut = await shutDownOver(dir, () => new Promise<void>(() => undefined));
  assert.equal(cut.code, 1);
  assert.match(cut.lines.join("\n"), /hard exit after 100ms before the flush finished/);
  assert.match(cut.uncleanStopOf ?? "", new RegExp(`^process ${process.pid} on `), "the next start warns");

  // the flush gave up a document whose store kept failing
  const lost = await shutDownOver(dir, () => Promise.resolve({ givenUp: ["acme/models/processes/order.bpmn"] }));
  assert.equal(lost.code, 1);
  assert.match(lost.uncleanStopOf ?? "", new RegExp(`^process ${process.pid} on `));

  // every document stored: a clean stop, also when a crash started the shutdown (its exit code is 1)
  const clean = await shutDownOver(dir, () => Promise.resolve({ givenUp: [] }));
  assert.equal(clean.code, 0);
  assert.equal(clean.uncleanStopOf, undefined);
  const crash = await shutDownOver(dir, () => Promise.resolve(), true);
  assert.equal(crash.code, 1);
  assert.equal(crash.uncleanStopOf, undefined, "the documents are stored: nothing of theirs to warn about");
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** the real Live Host, LIVE_AUTH=none, on `data`: resolves once it is ready or has exited */
function liveHost(port: number, content: string, data: string, env: Record<string, string> = {}) {
  const log: string[] = [];
  const child = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      LIVE_AUTH: "none",
      LIVE_HOST_CONTENT_DIR: content,
      LIVE_DATA_DIR: data,
      LIVE_PUBLIC_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPO: "acme/models",
      // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
      GITHUB_APP_ID: "",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
      ...env,
    },
  });
  const outcome = new Promise<{ ready: boolean; code: number | null }>((resolve) => {
    const take = (chunk: Buffer): void => {
      for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
      if (log.some((line) => line.includes("Live Host ready"))) resolve({ ready: true, code: null });
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.once("exit", (code) => resolve({ ready: false, code }));
  });
  return { child, log, outcome };
}

test("the real server: a second Live Host on the same data directory does not start; after a kill -9 the next one does", async (t) => {
  const content = mkdtempSync(join(tmpdir(), "designiq-lock-content-"));
  const data = mkdtempSync(join(tmpdir(), "designiq-lock-data-"));
  t.after(() => {
    rmSync(content, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });
  mkdirSync(join(content, "processes"));
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, "processes", "a.bpmn"), '<definitions id="a" />\n');

  const first = liveHost(await freePort(), content, data);
  t.after(() => first.child.kill("SIGKILL"));
  assert.equal((await first.outcome).ready, true, first.log.join("\n"));
  // what the host writes is its own user's only (umask 077, finding 28)
  for (const file of ["live.db", "instance.lock"]) {
    const mode = statSync(join(data, file)).mode & 0o777;
    assert.equal(mode & 0o077, 0, `${file} is readable for others: ${mode.toString(8)}`);
  }

  // the refusal is ONE entry of the log, a JSON object under LIVE_LOG_FORMAT=json,
  // not Node's stack trace without a time or a level (finding 27)
  const second = liveHost(await freePort(), content, data, { LIVE_INSTANCE_WAIT_MS: "1000", LIVE_LOG_FORMAT: "json" });
  t.after(() => second.child.kill("SIGKILL"));
  const refused = await second.outcome;
  assert.equal(refused.ready, false, second.log.join("\n"));
  assert.equal(refused.code, 1);
  const refusals = second.log
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as { time: string; level: string; msg: string })
    .filter((entry) => entry.level === "error");
  assert.equal(refusals.length, 1, second.log.join("\n"));
  assert.match(refusals[0]!.msg, /^the Live Host did not start: another Live Host is running on /);
  assert.ok(!Number.isNaN(Date.parse(refusals[0]!.time)));
  for (const line of second.log) assert.doesNotMatch(line, /^at |^\^|^Node\.js v\d|^file:\/\//, "a stack trace");
  const said = second.log.join("\n");
  assert.match(said, /instance lock: another Live Host runs on .* waiting up to 1s for it to stop/);
  assert.match(
    said,
    new RegExp(`another Live Host is running on ${data} \\(process ${first.child.pid} on .*did not stop within 1s`),
  );

  const died = new Promise((resolve) => first.child.once("exit", resolve));
  first.child.kill("SIGKILL");
  await died;
  const started = Date.now();
  const third = liveHost(await freePort(), content, data, { LIVE_INSTANCE_WAIT_MS: "0" });
  t.after(() => third.child.kill("SIGKILL"));
  assert.equal((await third.outcome).ready, true, third.log.join("\n"));
  assert.ok(Date.now() - started < 15_000);
  assert.ok(!third.log.some((line) => line.includes("instance lock")), "nothing to wait for after a kill -9");
  // but the start says that the one before did not finish a shutdown (finding 43)
  const unclean = third.log.filter((line) => line.includes("did not finish a shutdown"));
  assert.equal(unclean.length, 1, third.log.join("\n"));
  assert.match(unclean[0]!, new RegExp(`WARN .*the Live Host before this one \\(process ${first.child.pid} on `));
  assert.match(unclean[0]!, /Edits of its last seconds \(up to 10 s, the store's debounce\) are lost unless an editor/);

  // a stop that finished (SIGTERM) and a boot refused after the lock leave nothing to report
  const stopped = new Promise((resolve) => third.child.once("exit", resolve));
  third.child.kill("SIGTERM");
  await stopped;
  const refusedAfterLock = liveHost(await freePort(), content, data, { LIVE_AUTH: "neither" });
  t.after(() => refusedAfterLock.child.kill("SIGKILL"));
  const refusal = await refusedAfterLock.outcome;
  assert.equal(refusal.ready, false, refusedAfterLock.log.join("\n"));
  assert.match(refusedAfterLock.log.join("\n"), /LIVE_AUTH must be "oidc" or "none"/);
  assert.ok(!refusedAfterLock.log.some((line) => line.includes("did not finish a shutdown")));
  const fourth = liveHost(await freePort(), content, data, { LIVE_INSTANCE_WAIT_MS: "0" });
  t.after(() => fourth.child.kill("SIGKILL"));
  assert.equal((await fourth.outcome).ready, true, fourth.log.join("\n"));
  assert.ok(!fourth.log.some((line) => line.includes("did not finish a shutdown")), fourth.log.join("\n"));
});
