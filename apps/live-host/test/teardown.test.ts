/**
 * test/teardown.ts, the one after hook of the tests that spawn a Live Host or another child:
 * the sessions first, then every child killed and its exit awaited, the folders and the other
 * last steps after them, in the order they were added. A step that throws skips no other step,
 * and the hook throws the first such error once every step ran. Its hook runs here by hand,
 * from a stand-in for the test's context, on real child processes.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { exitOf, type Teardown, teardown } from "./teardown.ts";
import { tempDir } from "./temp-dir.ts";

/** a teardown on a stand-in for a test's context, and the one after hook it added there */
function standIn(): { close: Teardown; hook: () => Promise<unknown> } {
  const hooks: Array<() => unknown> = [];
  const close = teardown({ after: (fn) => void hooks.push(fn) });
  assert.equal(hooks.length, 1, "one after hook, added at once");
  return { close, hook: async () => hooks[0]!() };
}

/** a child that runs until it is killed: by the teardown under test, or by the test's own hook */
function sleeper(t: TestContext): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => child.kill("SIGKILL"));
  return child;
}

/** how a step sees the child: running, or gone with its signal (set once its exit was heard) */
const state = (child: ChildProcess): string =>
  child.exitCode === null && child.signalCode === null ? "running" : `gone (${child.signalCode})`;

test("the sessions first, then every child killed and its exit awaited, the folders and last steps after, in the order added", async (t) => {
  const { close, hook } = standIn();
  const order: string[] = [];
  const child = close.child(sleeper(t));
  const kill = child.kill.bind(child);
  child.kill = (signal) => {
    order.push(`child killed (${signal})`);
    return kill(signal);
  };
  close.session({ destroy: () => order.push(`first session destroyed, child ${state(child)}`) });
  const dir = close.dir(tempDir("designiq-teardown-"));
  close.last(() => order.push(`last step, child ${state(child)}, folder ${existsSync(dir) ? "there" : "removed"}`));
  close.session({ destroy: () => order.push(`second session destroyed, child ${state(child)}`) });

  await hook();
  assert.deepEqual(order, [
    "first session destroyed, child running",
    "second session destroyed, child running",
    "child killed (SIGKILL)",
    "last step, child gone (SIGKILL), folder removed",
  ]);
});

test("a destroy that throws: the other sessions, the kill and the removal still run, and the hook throws it", async (t) => {
  const { close, hook } = standIn();
  const order: string[] = [];
  const thrown = new Error("the first session's destroy threw");
  close.session({
    destroy: () => {
      throw thrown;
    },
  });
  close.session({ destroy: () => order.push("second session destroyed") });
  const child = close.child(sleeper(t));
  const dir = close.dir(tempDir("designiq-teardown-"));

  await assert.rejects(hook(), (e) => e === thrown);
  assert.deepEqual(order, ["second session destroyed"]);
  assert.equal(state(child), "gone (SIGKILL)");
  assert.equal(existsSync(dir), false, "the folder was removed all the same");
});

test("a removal or last step that throws: the later ones still run, and the hook throws the first error", async (t) => {
  const { close, hook } = standIn();
  const order: string[] = [];
  const child = close.child(sleeper(t));
  const first = new Error("a removal threw (ENOTEMPTY)");
  close.last(() => {
    throw first;
  });
  const dir = close.dir(tempDir("designiq-teardown-"));
  close.last(() => {
    throw new Error("a later step threw too");
  });
  close.last(() => order.push("the step after them ran"));

  await assert.rejects(hook(), (e) => e === first);
  assert.equal(state(child), "gone (SIGKILL)");
  assert.equal(existsSync(dir), false, "the folder after the step that threw was removed");
  assert.deepEqual(order, ["the step after them ran"]);
});

test(
  "a child that never started or has already exited: the hook does not wait for it",
  { timeout: 20_000 },
  async () => {
    const { close, hook } = standIn();
    const dir = close.dir(tempDir("designiq-teardown-"));
    const exited = close.child(spawn(process.execPath, ["-e", "process.exit(3)"], { stdio: "ignore" }));
    await once(exited, "exit");
    // the spawn fails (ENOENT): no pid, the error comes on the next tick, an exit never
    const never = close.child(spawn(join(dir, "no-such-program"), { stdio: "ignore" }));
    const failed = once(never, "error");
    assert.equal(never.pid, undefined);
    assert.equal(never.exitCode, null, "no exit code before its error");

    // the hook starts at once, before that error: it must not wait for an exit
    await hook();
    assert.equal(((await failed)[0] as NodeJS.ErrnoException).code, "ENOENT");
    assert.equal(existsSync(dir), false);
    assert.equal(await exitOf(exited), 3, "exitOf has the code of a child that has already exited");
  },
);
