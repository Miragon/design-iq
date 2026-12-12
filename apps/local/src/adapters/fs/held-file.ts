/**
 * Synchronous file operations that wait out a file another program holds on
 * Windows: an editor, a virus scan or a sync client that has a file open makes a
 * rename onto it or an unlink of it fail with EPERM, EACCES or EBUSY for a moment.
 * On win32 the operation is tried again after short pauses, the thread blocked
 * meanwhile; elsewhere, and for any other error, the first error is what happens.
 * For the writers that are synchronous by design: the widget key at start
 * (widget-key.ts), the state file of the recent folders (recents.ts), a new
 * file's temp file (create-file.ts), the removal of a lock or a takeover
 * marker (lock.ts) and a modeler's record (modelers.ts), whose read by the
 * modeler's own calls waits too. The model files go through content-core's replaceFile, which
 * waits without blocking.
 */
import { renameSync, unlinkSync } from "node:fs";

import { isBusyError, WINDOWS_RENAME_DELAYS_MS } from "@designiq/content-core/replace";

/** how long a new file's temp file is tried to be removed on Windows */
export const UNLINK_BUDGET_MS = 1000;

/** block this thread for `ms` */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** `run()`, tried again on win32 after each of WINDOWS_RENAME_DELAYS_MS (about 1.6 s) while the file it touches is held */
export function whileHeld<T>(run: () => T, platform: string): T {
  const delays = platform === "win32" ? WINDOWS_RENAME_DELAYS_MS : [];
  for (let attempt = 0; ; attempt++) {
    try {
      return run();
    } catch (e) {
      const delay = delays[attempt];
      if (delay === undefined || !isBusyError(e)) throw e;
      pause(delay);
    }
  }
}

/** renameSync(from, to), tried again on win32 after each of WINDOWS_RENAME_DELAYS_MS (about 1.6 s) while `to` is held */
export function renameSyncRetrying(from: string, to: string, platform: string): void {
  whileHeld(() => renameSync(from, to), platform);
}

/**
 * unlinkSync(path), quietly: true when the file is gone (removed now, or gone
 * already), false when it stays. On win32 a file another program holds is tried
 * again, the pauses doubling from 25 ms, for up to UNLINK_BUDGET_MS.
 */
export function unlinkSyncQuietly(path: string, platform: string): boolean {
  const deadline = Date.now() + (platform === "win32" ? UNLINK_BUDGET_MS : 0);
  for (let delay = 25; ; delay *= 2) {
    try {
      unlinkSync(path);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return true;
      const left = deadline - Date.now();
      if (left <= 0 || !isBusyError(e)) return false;
      pause(Math.min(delay, left));
    }
  }
}
