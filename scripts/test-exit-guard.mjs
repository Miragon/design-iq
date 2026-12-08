/**
 * The exit guard every package's test script preloads into each test file's process
 * (`node --test --test-timeout=300000 --import ../../scripts/test-exit-guard.mjs <files>`).
 *
 * A test file's process ends by itself once its last test is done and nothing it opened is still
 * open, and only after what it reported has reached the runner. The scripts used to end it, and the
 * runner, with --test-force-exit, which calls process.exit() while the last reports still wait in a
 * full pipe; on Linux a pipe takes them asynchronously, so they were lost: CI counted 239 of
 * model-engines' 277 tests, with no failure reported (apps/live-host/test/test-scripts.test.ts).
 *
 * What --test-force-exit was there for stays: something a test leaves open (a server, a socket, a
 * timer) would keep the process, and the run, waiting for good. GRACE_MS after the file's last test
 * the guard ends such a process as a failure, naming what holds it open. A test that never ends is
 * ended by --test-timeout first, and then by the guard if it left something open.
 *
 * The guard is the test file's process's, not its worker threads': a worker from a file inherits
 * this preload with its parent's execArgv, and node:test loaded there would start a harness of its
 * own in the worker (its listeners on the worker's process events, a summary of no tests), so the
 * worker under test would not be the worker in production. In a worker the guard does nothing.
 *
 * DESIGNIQ_TEST_GRACE_MS shortens the grace for the test of this guard.
 */
import { relative } from "node:path";
import { isMainThread } from "node:worker_threads";

const GRACE_MS = Number(process.env.DESIGNIQ_TEST_GRACE_MS) || 10_000;

if (isMainThread) await guard();

/** arms the guard in a test file's process */
async function guard() {
  const { after } = await import("node:test");

  // what every test file's process holds anyway, its own stdout and stderr, left out of the names
  const own = process.stdout && process.stderr && process.getActiveResourcesInfo();

  /** what keeps the process alive, but for its own stdout and stderr */
  function openResources() {
    const open = process.getActiveResourcesInfo();
    for (const one of own) {
      const at = open.indexOf(one);
      if (at !== -1) open.splice(at, 1);
    }
    return open.join(", ") || "nothing it can name";
  }

  // a root hook: it runs once the file's last test is done
  after(() => {
    setTimeout(() => {
      const file = relative(process.cwd(), process.argv[1] ?? "") || "a test file";
      const open = openResources();
      process.exitCode = 1;
      // what the process reported before, then this line, and only then the exit
      process.stdout.write("", () => {
        process.stderr.write(
          `${file}: still running ${GRACE_MS} ms after its last test, held open by ${open}: ` +
            "a test leaves something open (close it in the test or in an after hook); the process ends as a failure\n",
          () => process.exit(1),
        );
      });
    }, GRACE_MS).unref();
  });
}
