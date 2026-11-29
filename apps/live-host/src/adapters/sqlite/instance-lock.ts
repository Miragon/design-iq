/**
 * One Live Host per data directory (review M30, M33). Everything that keeps a room
 * consistent lives in the process: the loaded documents, the write queue of each
 * checkout, the lineage it stores whole over the last one. A second process on the
 * same data (a second replica, a rolling update that starts the new one first,
 * `compose --scale`) keeps documents of its own: two editors in one model on two
 * hosts never see each other, and each host writes its lineage and file over the
 * other's.
 *
 * The lock is SQLite's: an exclusive transaction on `<data dir>/instance.lock`, held
 * as long as the process lives. SQLite takes it with a POSIX lock, which the kernel
 * drops when the process ends, however it ends (a kill -9, an OOM kill): nothing is
 * left behind to go stale. It holds between two processes on one machine and between
 * two containers that mount the same volume (one kernel). live.db itself is not
 * locked this way: its online backup (tools/backup.ts) reads it while the host runs.
 *
 * A second Live Host waits `waitMs` for the first to stop (a restart that overlaps
 * the stop of the old process for a moment), then refuses to start, naming the
 * holder (`instance.json`, written by the holder once it has the lock).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const LOCK_FILE = "instance.lock";
export const HOLDER_FILE = "instance.json";
/** SQLite's "database is locked" */
const SQLITE_BUSY = 5;

export interface InstanceLock {
  /** let the next Live Host in (the process's end does it too) */
  release(): void;
}

/** another Live Host holds the data directory */
export class DataDirTaken extends Error {
  constructor(dataDir: string, holder: string, waitedMs: number) {
    super(
      `another Live Host is running on ${dataDir} (${holder})${waitedMs > 0 ? ` and did not stop within ${duration(waitedMs)}` : ""}. ` +
        "One Live Host per data directory: stop the other one first. In Kubernetes run one replica with " +
        "strategy Recreate; with Docker Compose do not scale the live-host service.",
    );
    this.name = "DataDirTaken";
  }
}

export interface LockOptions {
  /** how long to wait for the holder to stop before refusing (0: refuse at once) */
  waitMs: number;
  log: (line: string) => void;
  /** how often to try again while waiting */
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** take the data directory's lock, waiting up to `waitMs` for a holder to stop */
export async function lockDataDir(dataDir: string, opts: LockOptions): Promise<InstanceLock> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const startedAt = now();
  let told = false;
  for (;;) {
    const lock = tryLock(join(dataDir, LOCK_FILE));
    if (lock) {
      if (told) opts.log(`instance lock: the other Live Host stopped, ${dataDir} is this one's now`);
      writeFileSync(
        join(dataDir, HOLDER_FILE),
        `${JSON.stringify({ pid: process.pid, host: hostname(), since: new Date().toISOString() })}\n`,
      );
      return lock;
    }
    const waited = now() - startedAt;
    if (waited >= opts.waitMs) throw new DataDirTaken(dataDir, holderOf(dataDir), opts.waitMs);
    if (!told) {
      told = true;
      opts.log(
        `instance lock: another Live Host runs on ${dataDir} (${holderOf(dataDir)}): ` +
          `waiting up to ${duration(opts.waitMs)} for it to stop`,
      );
    }
    await sleep(Math.min(opts.pollMs ?? 250, opts.waitMs - waited));
  }
}

/** the lock, or undefined while another process holds it */
function tryLock(path: string): InstanceLock | undefined {
  const db = new DatabaseSync(path, { timeout: 0 });
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    db.close();
    if ((e as { errcode?: number }).errcode === SQLITE_BUSY) return undefined;
    throw e;
  }
  let held = true;
  return {
    release: () => {
      if (!held) return;
      held = false;
      db.exec("ROLLBACK");
      db.close();
    },
  };
}

/** a wait as people read it */
function duration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
}

/** who holds the lock, as it wrote down when it took it */
function holderOf(dataDir: string): string {
  try {
    const { pid, host, since } = JSON.parse(readFileSync(join(dataDir, HOLDER_FILE), "utf8")) as {
      pid?: unknown;
      host?: unknown;
      since?: unknown;
    };
    return `process ${String(pid)} on ${String(host)}, since ${String(since)}`;
  } catch {
    return "holder unknown";
  }
}
