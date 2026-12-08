/**
 * A temporary directory a test file makes, removed when the file's process exits:
 * after its last test, after a test that failed, and on process.exit (a watchdog, the
 * exit guard of the test script). The suites used to leave hundreds of them in the
 * system's temp folder. Best effort: a directory a test made unreadable stays.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: string[] = [];

process.once("exit", () => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort: the process ends anyway */
    }
  }
});

/** a new directory below the system's temp folder, its name starting with `prefix` */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
