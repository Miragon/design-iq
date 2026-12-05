/**
 * A synchronous rename that waits out a file another program holds on Windows: an
 * editor, a virus scan or a sync client that has the target open makes the rename
 * fail with EPERM, EACCES or EBUSY for a moment. On win32 it is tried again after
 * each of content-core's WINDOWS_RENAME_DELAYS_MS (about 1.6 s in all), the thread
 * blocked meanwhile; elsewhere, and for any other error, the first error is thrown
 * as it is. For the writers that are synchronous by design: the widget key at start
 * (widget-key.ts) and the state file of the recent folders (recents.ts). The model
 * files go through content-core's replaceFile, which waits without blocking.
 */
import { renameSync } from "node:fs";

import { isBusyError, WINDOWS_RENAME_DELAYS_MS } from "@designiq/content-core/replace";

/** block this thread for `ms` */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** renameSync(from, to), tried again on win32 while another program holds `to` */
export function renameSyncRetrying(from: string, to: string, platform: string): void {
  const delays = platform === "win32" ? WINDOWS_RENAME_DELAYS_MS : [];
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const delay = delays[attempt];
      if (delay === undefined || !isBusyError(e)) throw e;
      pause(delay);
    }
  }
}
