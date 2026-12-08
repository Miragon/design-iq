/**
 * How every package runs its tests: one `node --test` line in each package.json (CONTRIBUTING.md),
 * and what that line owes the log.
 *
 * - Every test file's results reach the runner, and every line of the runner reaches whoever
 *   reads it, also when the reader lags. --test-force-exit ended a test file's process, and the
 *   runner, with process.exit() while their last reports still waited in a full pipe, which takes
 *   them asynchronously on Linux (on Windows a pipe takes a write at once, and the Windows job
 *   printed every line): CI counted 239 of model-engines' 277 tests, the last tests of two kit
 *   files missing, and a local `pnpm test` printed no summary for model-engines and the web app.
 *   No process is ended early now: it ends by itself once what it reported is written.
 * - A failing test fails the run. It did under --test-force-exit too, where its line could be lost:
 *   the test file's process still exits 1 and the runner names the file, so no run passed with a
 *   failing test, it only hid which test it was.
 * - What --test-force-exit was there for stays: a test that never ends is ended by --test-timeout,
 *   and a test file whose process something keeps alive after its last test (a server, a socket, a
 *   timer) fails, naming what holds it, instead of hanging the run (the exit guard,
 *   scripts/test-exit-guard.mjs). A test file whose tests pass and that leaves nothing open still
 *   passes, its process ending by itself, the guard silent. Its last test is the last one that ran,
 *   also one registered after an await at module level (on a Node whose node:test reports a test's
 *   start), and the guard stays out of the worker threads a test starts.
 *
 * The runs below use model-engines' line, which is every package's, on fixtures in a temp folder.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { tempDir } from "./temp-dir.ts";

const REPO = resolve(import.meta.dirname, "../../..");
/** the exit guard, as each package's line names it (every package sits two folders down) */
const GUARD = "../../scripts/test-exit-guard.mjs";
/** what every package's node --test line starts with; its test files follow */
const LINE = `node --test --test-timeout=300000 --import ${GUARD} `;

/** the scripts of the workspace packages that run node --test */
function testScripts(): Array<{ where: string; dir: string; script: string }> {
  const out: Array<{ where: string; dir: string; script: string }> = [];
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(join(REPO, group))) {
      const dir = join(REPO, group, name);
      if (!existsSync(join(dir, "package.json"))) continue;
      const { scripts = {} } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        scripts?: Record<string, string>;
      };
      for (const [key, script] of Object.entries(scripts)) {
        if (script.includes("node --test")) out.push({ where: `${group}/${name} ${key}`, dir, script });
      }
    }
  }
  return out;
}

/** model-engines' line without its test files, as arguments for the Node that runs this file, a
 *  path it names as its URL; the spec reporter, which a Node before 23 only picks for a terminal */
function runnerArgs(): string[] {
  const dir = join(REPO, "packages/model-engines");
  const { scripts } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const words = (scripts.test ?? "").split(" ");
  assert.equal(words[0], "node", "model-engines' test script starts with node");
  const args = words.slice(1, -1).map((w) => (w.startsWith("../") ? pathToFileURL(join(dir, w)).href : w));
  return [...args, "--test-reporter=spec"];
}

/** this file's environment without what its own runner set for it: a runner started with
 *  NODE_TEST_CONTEXT would report to its parent in the binary protocol, not in lines */
function runnerEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", ...extra };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  delete env.FORCE_COLOR;
  return env;
}

/** true once `done()` holds, false when `ms` passed first */
async function waitFor(done: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (!done()) {
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 5));
  }
  return true;
}

// Ten passing results with a 9 KB diagnostic each, and nothing left open.
const CLEAN_TEST = `import { writeFileSync } from "node:fs";
import { test } from "node:test";

if (process.env.STARTED) writeFileSync(process.env.STARTED, "");
if (process.env.EXITED) process.once("exit", () => writeFileSync(process.env.EXITED, ""));
for (let i = 1; i <= 10; i++) test(\`line \${i}\`, (t) => t.diagnostic(\`\${i} \`.padEnd(9000, "x")));
`;

// CLEAN_TEST and a failing last test: about 110 KB of reports to the runner and 90 KB of lines
// from it, more than a pipe holds (64 KB on Linux) and less than a pipe and a stream's buffer
// (64 KB more), so no write waits for the reader and none may be lost.
const LINES_TEST = `${CLEAN_TEST}test("the last test fails", () => {
  throw new Error("as it should");
});
`;

/** what a run of LINES_TEST (or, with `failing` false, of CLEAN_TEST) has to show: every result,
 *  the failure by its test's name, the counts */
function assertEveryLine(out: string, failing = true): void {
  for (let i = 1; i <= 10; i++) assert.match(out, new RegExp(`^✔ line ${i} \\(`, "m"), `the result of line ${i}`);
  if (failing) assert.match(out, /^✖ the last test fails \(/m, "the failing test, by its name");
  else assert.doesNotMatch(out, /^✖/m, "no test fails");
  assert.match(out, new RegExp(`^ℹ tests ${failing ? 11 : 10}$`, "m"), "the summary counts every test");
  assert.match(out, /^ℹ pass 10$/m);
  assert.match(out, new RegExp(`^ℹ fail ${failing ? 1 : 0}$`, "m"));
}

/**
 * Runs LINES_TEST while the runner lags reading its test file's process: stopped (SIGSTOP) from
 * the moment the file starts until its process has exited or 2 s have passed. A process ended
 * with process.exit() in that time drops what the pipe could not take yet.
 */
async function runWhileTheRunnerLags(args: string[]): Promise<{ code: number | null; out: string }> {
  const dir = tempDir("designiq-runner-lags-");
  writeFileSync(join(dir, "lines.test.mjs"), LINES_TEST);
  const started = join(dir, "started");
  const exited = join(dir, "exited");
  const runner = spawn(process.execPath, [...args, "lines.test.mjs"], {
    cwd: dir,
    env: runnerEnv({ STARTED: started, EXITED: exited }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks: Buffer[] = [];
  runner.stdout.on("data", (d: Buffer) => chunks.push(d));
  runner.stderr.on("data", (d: Buffer) => chunks.push(d));
  const closed = new Promise<number | null>((done) => runner.on("close", done));
  try {
    assert.ok(await waitFor(() => existsSync(started) || runner.exitCode !== null, 60_000), "the file started");
    runner.kill("SIGSTOP");
    await waitFor(() => existsSync(exited), 2000);
  } finally {
    runner.kill("SIGCONT");
  }
  const code = await closed;
  return { code, out: Buffer.concat(chunks).toString("utf8") };
}

/**
 * Runs a fixture, LINES_TEST unless another is given, with the runner's output in a pipe a shell
 * makes (64 KB on Linux), which is read only once the runner has exited or 2 s have passed. A
 * runner ended with process.exit() in that time drops the lines the pipe could not take yet.
 */
async function runUnread(
  args: string[],
  fixture = LINES_TEST,
  env: Record<string, string> = {},
): Promise<{ code: number; out: string }> {
  const dir = tempDir("designiq-runner-unread-");
  writeFileSync(join(dir, "lines.test.mjs"), fixture);
  const codeFile = join(dir, "code");
  const reader =
    "const fs = require('node:fs'), f = process.argv[1], t = Date.now();" +
    "const go = () => (fs.existsSync(f) || Date.now() - t > 2000 ? process.stdin.pipe(process.stdout) : setTimeout(go, 5));" +
    "go();";
  const sh = spawn(
    "sh",
    [
      "-c",
      '{ "$@"; echo "$?" > "$CODE"; } | "$READER_NODE" -e "$READER" "$CODE"',
      "sh",
      process.execPath,
      ...args,
      "lines.test.mjs",
    ],
    {
      cwd: dir,
      env: runnerEnv({ ...env, CODE: codeFile, READER_NODE: process.execPath, READER: reader }),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const chunks: Buffer[] = [];
  sh.stdout.on("data", (d: Buffer) => chunks.push(d));
  sh.stderr.on("data", (d: Buffer) => chunks.push(d));
  await new Promise((done) => sh.on("close", done));
  return { code: Number(readFileSync(codeFile, "utf8")), out: Buffer.concat(chunks).toString("utf8") };
}

const NO_SIGSTOP = process.platform === "win32" && "no SIGSTOP and no sh on Windows";

/** whether the Node that runs this file reports each test's start and end on node:test's tracing
 *  channel `node.test` (Node 24 and 26 do, Node 22 does not), which the exit guard follows */
function nodeTestIsTraced(): boolean {
  const probe = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { tracingChannel } from "node:diagnostics_channel";
import { test } from "node:test";

let seen = false;
tracingChannel("node.test").subscribe({ start: () => (seen = true) });
test("probe", () => {});
process.once("exit", () => process.stderr.write(\`traced: \${seen}\`));`,
    ],
    { env: runnerEnv(), encoding: "utf8", timeout: 60_000 },
  );
  return probe.stderr.includes("traced: true");
}

test("every package runs its tests with one line: each test bounded to 5 minutes, the exit guard, no --test-force-exit", () => {
  const scripts = testScripts();
  assert.ok(scripts.length >= 19, `the node --test scripts found: ${scripts.map((s) => s.where).join(", ")}`);
  for (const { where, dir, script } of scripts) {
    assert.ok(script.startsWith(LINE), `${where} starts with "${LINE}": ${script}`);
    assert.doesNotMatch(script, /--test-force-exit/, `${where} ends no process early`);
    assert.ok(existsSync(resolve(dir, GUARD)), `${where}: the guard is where its line names it`);
  }
});

test(
  "every test file's results reach the runner, also while the runner lags reading them",
  { skip: NO_SIGSTOP },
  async () => {
    const run = await runWhileTheRunnerLags(runnerArgs());
    assertEveryLine(run.out);
    assert.equal(run.code, 1, "the failing test fails the run");
  },
);

test("every line of the runner reaches its reader, also when the reader lags", { skip: NO_SIGSTOP }, async () => {
  const run = await runUnread(runnerArgs());
  assertEveryLine(run.out);
  assert.equal(run.code, 1, "the failing test fails the run");
});

test(
  "a test file whose tests pass and that leaves nothing open passes the run, every line there, the guard silent",
  { skip: NO_SIGSTOP },
  async () => {
    // 1 s of grace, not 10: a guard whose own timer kept the process alive fails the file after it
    const run = await runUnread(runnerArgs(), CLEAN_TEST, { DESIGNIQ_TEST_GRACE_MS: "1000" });
    assertEveryLine(run.out, false);
    assert.doesNotMatch(run.out, /still running/, "the exit guard never fires");
    assert.equal(run.code, 0, "the run passes");
  },
);

test(
  "under --test-force-exit, which lost the lines, a failing test still failed the run and named its file",
  { skip: NO_SIGSTOP },
  async () => {
    const args = runnerArgs();
    const run = await runWhileTheRunnerLags(args.includes("--test-force-exit") ? args : [...args, "--test-force-exit"]);
    assert.equal(run.code, 1, "the run fails");
    assert.match(run.out, /^✖ (the last test fails|.*lines\.test\.mjs) \(/m, "the failing test, or at least its file");
  },
);

test("a worker thread a test starts runs as in production: no exit guard and no test harness of its own", () => {
  const dir = tempDir("designiq-runner-worker-");
  // a worker from a file, as the BPMN engine's: it loads the preloads of its parent's execArgv
  writeFileSync(
    join(dir, "worker.mjs"),
    `import { parentPort } from "node:worker_threads";

parentPort.postMessage(["beforeExit", "uncaughtException", "unhandledRejection"].map((e) => \`\${e} \${process.listenerCount(e)}\`));
`,
  );
  writeFileSync(
    join(dir, "worker.test.mjs"),
    `import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

test("the worker's process events have no listener", async () => {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url));
  const [listeners] = await Promise.all([
    new Promise((done) => worker.once("message", done)),
    new Promise((done) => worker.once("exit", done)),
  ]);
  assert.deepEqual(listeners, ["beforeExit 0", "uncaughtException 0", "unhandledRejection 0"]);
});
`,
  );
  const run = spawnSync(process.execPath, [...runnerArgs(), "worker.test.mjs"], {
    cwd: dir,
    env: runnerEnv(),
    encoding: "utf8",
    timeout: 60_000,
  });
  const out = `${run.stdout}${run.stderr}`;
  assert.match(out, /^✔ the worker's process events have no listener \(/m, "node:test listens to none of them");
  assert.equal(run.status, 0, "the run passes");
  // run without the runner, the file prints one summary: its own, none for the worker
  const direct = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(join(REPO, "scripts/test-exit-guard.mjs")).href,
      "--test-reporter=spec",
      "worker.test.mjs",
    ],
    { cwd: dir, env: runnerEnv(), encoding: "utf8", timeout: 60_000 },
  );
  assert.deepEqual(direct.stdout.match(/^ℹ tests \d+$/gm), ["ℹ tests 1"], "one summary");
  assert.equal(direct.status, 0);
});

test("a test file whose process something keeps alive after its last test fails the run, naming what holds it", () => {
  const dir = tempDir("designiq-runner-open-");
  writeFileSync(
    join(dir, "open.test.mjs"),
    `import { createServer } from "node:net";
import { test } from "node:test";

test("passes, and leaves a server listening", async () => {
  await new Promise((done) => createServer().listen(0, "127.0.0.1", done));
});
`,
  );
  const started = Date.now();
  const run = spawnSync(process.execPath, [...runnerArgs(), "open.test.mjs"], {
    cwd: dir,
    env: runnerEnv({ DESIGNIQ_TEST_GRACE_MS: "200" }),
    encoding: "utf8",
    timeout: 60_000,
  });
  const out = `${run.stdout}${run.stderr}`;
  assert.match(out, /^✔ passes, and leaves a server listening \(/m, "the test itself passed");
  assert.match(out, /open\.test\.mjs: still running 200 ms after its last test, held open by .*TCPServerWrap/);
  assert.equal(run.status, 1, "the run fails instead of passing");
  assert.ok(Date.now() - started < 30_000, "and ends instead of hanging");
});

test("a test registered after a module-level await runs to its end, and what it leaves open still fails the file", (t) => {
  if (!nodeTestIsTraced()) {
    // there the grace counts from the first time the file's tests were all done (CONTRIBUTING.md)
    t.skip("this Node's node:test reports no test's start");
    return;
  }
  const dir = tempDir("designiq-runner-late-");
  writeFileSync(
    join(dir, "late.test.mjs"),
    `import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

test("registered first", () => {});
await sleep(50);
test("registered after a module-level await, running past the grace", async () => {
  await sleep(1500);
  if (process.env.LEAVE_OPEN) await new Promise((done) => createServer().listen(0, "127.0.0.1", done));
});
`,
  );
  const run = (env: Record<string, string>) => {
    const done = spawnSync(process.execPath, [...runnerArgs(), "late.test.mjs"], {
      cwd: dir,
      env: runnerEnv({ DESIGNIQ_TEST_GRACE_MS: "500", ...env }),
      encoding: "utf8",
      timeout: 60_000,
    });
    return { code: done.status, out: `${done.stdout}${done.stderr}` };
  };
  const late = /^✔ registered after a module-level await, running past the grace \(/m;

  const clean = run({});
  assert.match(clean.out, /^✔ registered first \(/m);
  assert.match(clean.out, late, "the late test ran to its end");
  assert.match(clean.out, /^ℹ tests 2$/m);
  assert.doesNotMatch(clean.out, /still running/, "the guard did not end the process while the late test ran");
  assert.equal(clean.code, 0, "the run passes");

  const open = run({ LEAVE_OPEN: "1" });
  assert.match(open.out, late);
  assert.match(open.out, /late\.test\.mjs: still running 500 ms after its last test, held open by .*TCPServerWrap/);
  assert.equal(open.code, 1, "the server the late test left open fails the file");
});

test("a test that never ends is still ended by the timeout, also while it holds a server open", () => {
  const dir = tempDir("designiq-runner-hangs-");
  writeFileSync(
    join(dir, "hangs.test.mjs"),
    `import { createServer } from "node:net";
import { test } from "node:test";

test("never ends, with a server listening", async () => {
  await new Promise((done) => createServer().listen(0, "127.0.0.1", done));
  await new Promise(() => {});
});
`,
  );
  const args = runnerArgs().map((a) => (a === "--test-timeout=300000" ? "--test-timeout=500" : a));
  assert.ok(args.includes("--test-timeout=500"), "the line bounds every test");
  const started = Date.now();
  const run = spawnSync(process.execPath, [...args, "hangs.test.mjs"], {
    cwd: dir,
    env: runnerEnv({ DESIGNIQ_TEST_GRACE_MS: "200" }),
    encoding: "utf8",
    timeout: 60_000,
  });
  const out = `${run.stdout}${run.stderr}`;
  assert.match(out, /^✖ never ends, with a server listening \(/m);
  assert.match(out, /test timed out after 500ms/);
  assert.equal(run.status, 1, "the run fails");
  assert.ok(Date.now() - started < 30_000, "and ends instead of hanging");
});
