/**
 * The lock of one file across designIQ processes (docs/local-designiq-design.md#lock):
 * `.<16 hex of sha256(name)>.designiq-lock` beside the real file, a fixed length
 * so that a long model name cannot fail with ENAMETOOLONG, created with O_EXCL
 * (two paths to one file share it), holding the pid, the process start time, the
 * host name and a nonce. A saver waits up to 3 s, then refuses. A lock is stale
 * when its pid is gone on the same host, or when it is older than 10 s; the holder
 * refreshes it while it works. Something at the lock path that is no regular file
 * (a folder, a symlink a repository brought along) is never designIQ's lock: it is
 * never taken over, and the save is refused at once.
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
import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync, readFileSync, unlinkSync, utimesSync, writeSync } from "node:fs";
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

/** the lock file of the real file `real`: a fixed-length name, whatever the length of the file's */
export function lockPathFor(real: string): string {
  const hash = createHash("sha256").update(basename(real)).digest("hex").slice(0, 16);
  return join(dirname(real), `.${hash}${LOCK_SUFFIX}`);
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

/**
 * A lock file's identity: its nonce, or (a lock without one) its inode and mtime;
 * `foreign` when what sits there is no regular file (lstat: a symlink counts as
 * itself, dangling or not), so it is neither read nor taken over.
 */
function identity(file: string, staleMs: number): { id: string; stale: boolean; foreign?: true } | undefined {
  let st;
  try {
    st = lstatSync(file);
  } catch {
    return undefined;
  }
  if (!st.isFile()) return { id: "foreign", stale: false, foreign: true };
  const owner = readOwner(file);
  const old = Date.now() - st.mtimeMs > staleMs;
  const gone = owner !== undefined && owner.host === hostname() && !alive(owner.pid);
  const id = owner?.nonce ?? `${st.ino}-${Math.floor(st.mtimeMs)}`;
  return { id: id.replace(/[^A-Za-z0-9-]/g, ""), stale: old || gone };
}

/** remove the stale lock `id`, if this waiter wins its takeover marker; true only when the lock is gone */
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
    return removed(lock);
  } finally {
    try {
      unlinkSync(marker);
    } catch {
      /* gone meanwhile */
    }
  }
}

/** unlink `file`; true when it is gone (removed now, or gone meanwhile), false when it stays (EPERM, EISDIR) */
function removed(file: string): boolean {
  try {
    unlinkSync(file);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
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
  // every round checks the deadline and yields to the event loop: a lock that
  // cannot be taken over or removed must end in the refusal, never in a busy loop
  for (;;) {
    if (tryCreate(lock, me)) break;
    const held = identity(lock, staleMs);
    if (held?.foreign) {
      throw new Refusal(
        "content/locked",
        `${shown} cannot be saved: its lock path ${basename(lock)} holds something designIQ did not write ` +
          "(a folder or a symlink); remove it, then try again.",
      );
    }
    const gone = held === undefined || (held.stale && takeOver(lock, held.id, staleMs));
    if (gone && tryCreate(lock, me)) break;
    if (Date.now() > deadline) {
      throw new Refusal("content/locked", `${shown} is being saved by another designIQ process; try again.`);
    }
    await sleep(gone ? 0 : 5 + Math.random() * 10);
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
