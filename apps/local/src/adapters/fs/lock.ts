/**
 * The lock of one file across designIQ processes (docs/local-designiq-design.md#lock):
 * `.<name>.designiq-lock` beside the real file, created with O_EXCL (two paths to
 * one file share it), holding the pid, the process start time, the host name and
 * a nonce. A saver waits up to 3 s, then refuses. A lock is stale when its pid is
 * gone on the same host, or when it is older than 10 s; the holder refreshes it
 * while it works.
 *
 * A stale lock is taken over atomically. Spike 3 unlinked it and retried, which
 * let two waiters that both saw it stale hold the lock at once (the second
 * unlinked the first one's fresh lock). Here a waiter first creates, with O_EXCL,
 * a takeover marker named by the stale lock's identity (its nonce): of all the
 * waiters that saw that lock stale exactly one gets the marker, checks that the
 * lock still is the stale one, removes it and then competes for a fresh lock with
 * O_EXCL like everyone else. A marker left by a waiter that crashed goes stale the
 * same way. What stays out of scope: a holder that was suspended past the stale
 * age (a laptop asleep) and releases in the moment between that check and the
 * removal.
 */
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, statSync, unlinkSync, utimesSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";

import { Refusal } from "../../domain/refusal.ts";

export const LOCK_SUFFIX = ".designiq-lock";
/** how long a saver waits for a lock */
export const LOCK_WAIT_MS = 3000;
/** a lock older than this is stale */
export const LOCK_STALE_MS = 10_000;
/** how often a holder refreshes its lock */
export const LOCK_REFRESH_MS = 2000;

/** when this process started, as the lock records it */
const PROCESS_START = new Date(Date.now() - process.uptime() * 1000).toISOString();

/** the lock file of the real file `real` */
export function lockPathFor(real: string): string {
  return join(dirname(real), `.${basename(real)}${LOCK_SUFFIX}`);
}

/** whether a basename is a lock file or a takeover marker of this module */
export function isLockName(name: string): boolean {
  return name.startsWith(".") && name.endsWith(LOCK_SUFFIX);
}

interface Owner {
  readonly pid: number;
  readonly start: string;
  readonly host: string;
  readonly nonce: string;
}

export interface LockOptions {
  readonly waitMs?: number;
  readonly staleMs?: number;
  readonly refreshMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** whether a process of this host is alive (EPERM: it is, another user's) */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readOwner(file: string): Owner | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<Owner>;
    return typeof parsed.pid === "number" && typeof parsed.nonce === "string" && typeof parsed.host === "string"
      ? (parsed as Owner)
      : undefined;
  } catch {
    return undefined;
  }
}

/** create `file` with O_EXCL holding `owner`; false when it exists */
function tryCreate(file: string, owner: Owner): boolean {
  let fd: number;
  try {
    fd = openSync(file, "wx", 0o644);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  try {
    writeSync(fd, `${JSON.stringify(owner)}\n`);
  } finally {
    closeSync(fd);
  }
  return true;
}

/** a lock file's identity: its nonce, or (a lock without one) its inode and mtime */
function identity(file: string, staleMs: number): { id: string; stale: boolean } | undefined {
  let st;
  try {
    st = statSync(file);
  } catch {
    return undefined;
  }
  const owner = readOwner(file);
  const old = Date.now() - st.mtimeMs > staleMs;
  const gone = owner !== undefined && owner.host === hostname() && !alive(owner.pid);
  const id = owner?.nonce ?? `${st.ino}-${Math.floor(st.mtimeMs)}`;
  return { id: id.replace(/[^A-Za-z0-9-]/g, ""), stale: old || gone };
}

/** remove the stale lock `id`, if this waiter wins its takeover marker; true when the lock is gone */
function takeOver(lock: string, id: string, staleMs: number): boolean {
  const marker = join(dirname(lock), `.designiq-takeover-${id}${LOCK_SUFFIX}`);
  const mine: Owner = { pid: process.pid, start: PROCESS_START, host: hostname(), nonce: randomUUID() };
  if (!tryCreate(marker, mine)) {
    // another waiter is taking it over; a marker it left behind when it crashed goes stale too
    const left = identity(marker, staleMs);
    if (left?.stale) {
      try {
        unlinkSync(marker);
      } catch {
        /* gone meanwhile */
      }
    }
    return false;
  }
  try {
    const now = identity(lock, staleMs);
    if (now === undefined) return true;
    if (now.id !== id || !now.stale) return false;
    try {
      unlinkSync(lock);
    } catch {
      /* gone meanwhile */
    }
    return true;
  } finally {
    try {
      unlinkSync(marker);
    } catch {
      /* gone meanwhile */
    }
  }
}

/**
 * Run `fn` holding the lock of the real file `real`; `shown` is the caller's path
 * for the refusal "<path> is being saved by another designIQ process; try again."
 */
export async function withFileLock<T>(
  real: string,
  shown: string,
  fn: () => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  const waitMs = options.waitMs ?? LOCK_WAIT_MS;
  const staleMs = options.staleMs ?? LOCK_STALE_MS;
  const refreshMs = options.refreshMs ?? LOCK_REFRESH_MS;
  const lock = lockPathFor(real);
  const me: Owner = { pid: process.pid, start: PROCESS_START, host: hostname(), nonce: randomUUID() };
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (tryCreate(lock, me)) break;
    const held = identity(lock, staleMs);
    if (held === undefined) continue;
    if (held.stale && takeOver(lock, held.id, staleMs)) continue;
    if (Date.now() > deadline) {
      throw new Refusal("content/locked", `${shown} is being saved by another designIQ process; try again.`);
    }
    await sleep(5 + Math.random() * 10);
  }
  const refresh = setInterval(() => {
    try {
      const t = new Date();
      utimesSync(lock, t, t);
    } catch {
      /* taken over or gone: the release below checks */
    }
  }, refreshMs);
  refresh.unref();
  try {
    return await fn();
  } finally {
    clearInterval(refresh);
    // only our own lock: one taken over meanwhile is someone else's now
    if (readOwner(lock)?.nonce === me.nonce) {
      try {
        unlinkSync(lock);
      } catch {
        /* gone meanwhile */
      }
    }
  }
}
