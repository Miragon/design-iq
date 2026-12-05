/**
 * The widget key (docs/local-designiq-design.md#widget-key): the host alone enforces
 * `visibility: ["app"]`, so every app-only call carries a key the server injects into
 * the widget HTML. 32 random bytes, kept in `.designiq-widget-key` next to the
 * server with mode 0600, so a host that caches the widget HTML across a restart
 * still holds a valid key. The file records the package version: a new version
 * rotates the key, and so does `designiq-local rotate-key` (rotateWidgetKey).
 *
 * Two processes that start at once agree on one key. A key made for this version
 * is taken as it is, without a lock; anything else (no file, an old version's key,
 * a file that holds no key, a rotation) is replaced only while holding the file's
 * lock (lock.ts), which reads the file again first: of two processes that both
 * found an old key, the second finds the first one's new key and takes it. (A
 * check-then-rename without the lock let the second move the first one's fresh key
 * aside.) Two rotations at the same moment each keep their own key for their
 * lifetime; the file holds the later one, and a widget with the other is refused
 * after a restart and opened again. Where the folder takes no file (read-only, the
 * lock not had in time) the key lives as long as the process.
 *
 * A running server keeps the key it started with, since its widget HTML carries it
 * (the `ui://` URIs fold the key in). rotate-key therefore revokes rather than
 * replaces it there: keyRotated tells the server that the file now holds another
 * key, and from then on every app-only call is refused until the server restarts
 * and serves the new key (the CLI says so).
 *
 * The key is never in a result, in whereami or in the log; `source` (where the key
 * came from) names the file's path only. keyMatches compares in constant time.
 *
 * On Windows the file gets no mode: chmod there only sets or clears the read-only
 * attribute, so the key relies on the access rights of the user profile it lies in,
 * and whereami says so (widgetKeyGuard). A rename of the key file another program
 * refuses there (a virus scan) is tried again for about 1.6 s (held-file.ts).
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { renameSyncRetrying } from "./held-file.ts";
import { type LockOptions, withFileLock } from "./lock.ts";

export const KEY_FILE_NAME = ".designiq-widget-key";

const KEY = /^[0-9a-f]{64}$/;
/** a temp key file older than this was left by a process that crashed */
const TEMP_STALE_MS = 60_000;

export interface WidgetKey {
  /** 64 hex characters */
  readonly key: string;
  /** where it came from, for whereami and the log: a path, never the key */
  readonly source: string;
}

export interface WidgetKeyOptions {
  /** replace the key whatever the file holds (rotate-key) */
  readonly rotate?: boolean;
  /** the lock's timings (tests) */
  readonly lock?: LockOptions;
  /** process.platform by default; "win32" sets no mode and retries a refused rename (tests inject it) */
  readonly platform?: string;
}

/** what guards the key file where it gets no mode 0600, for whereami: the user profile on Windows; undefined elsewhere */
export function widgetKeyGuard(platform: string): string | undefined {
  return platform === "win32"
    ? "the user profile's access rights guard it (Windows keeps no file mode 0600)"
    : undefined;
}

/** the key in the key file when it was made for `version` */
function keptKey(file: string, version: string): string | undefined {
  try {
    const [key = "", made = ""] = readFileSync(file, "utf8").trim().split(/\s+/);
    return KEY.test(key) && made === version ? key : undefined;
  } catch {
    return undefined;
  }
}

/** `key` written to the key file: a temp file of mode 0600 beside it (no mode on Windows), synced, renamed over it */
function writeKeyFile(file: string, key: string, version: string, platform: string): void {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temp, "wx", 0o600);
    try {
      // open() applies the umask; 0600 must hold whatever it is (Windows has neither)
      if (platform !== "win32") chmodSync(temp, 0o600);
      writeFileSync(fd, `${key} ${version}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSyncRetrying(temp, file, platform);
  } finally {
    removeQuietly(temp);
  }
}

/**
 * The key of this install: the one in `<dir>/.designiq-widget-key` when it was
 * made for `version`, else a new one written there; `rotate` replaces it in any
 * case. A folder that takes no file gives a key for this process only.
 */
export async function loadWidgetKey(
  dir: string,
  version: string,
  { rotate = false, lock, platform = process.platform }: WidgetKeyOptions = {},
): Promise<WidgetKey> {
  const file = join(dir, KEY_FILE_NAME);
  if (!rotate) {
    const kept = keptKey(file, version);
    if (kept !== undefined) {
      tightenMode(file, platform);
      return { key: kept, source: `kept in ${file}` };
    }
  }
  const fresh = randomBytes(32).toString("hex");
  try {
    return await withFileLock(
      file,
      KEY_FILE_NAME,
      async () => {
        removeStaleTemps(dir);
        // another process may have written its key while this one waited
        const now = rotate ? undefined : keptKey(file, version);
        if (now !== undefined) {
          tightenMode(file, platform);
          return { key: now, source: `kept in ${file}` };
        }
        writeKeyFile(file, fresh, version, platform);
        return { key: fresh, source: `created ${file}` };
      },
      { platform, ...lock },
    );
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { key: fresh, source: `this process only, ${file} is not usable${code ? ` (${code})` : ""}` };
  }
}

/** `designiq-local rotate-key`: a new key for this install; widgets holding the old one are refused and reopened */
export function rotateWidgetKey(
  dir: string,
  version: string,
  options: Omit<WidgetKeyOptions, "rotate"> = {},
): Promise<WidgetKey> {
  return loadWidgetKey(dir, version, { ...options, rotate: true });
}

/**
 * A check for a running server whose key was kept in `<dir>`'s key file: true once
 * the file holds another key (rotate-key, a new version), so the server stops
 * taking the key it started with. One stat per call; the file is read again only
 * when its inode, size or mtime changed. A file that is gone or unreadable revokes
 * nothing: a folder cleaned up by hand must not lock the modelers out.
 */
export function keyRotated(dir: string, key: string): () => boolean {
  const file = join(dir, KEY_FILE_NAME);
  let seen = "";
  let rotated = false;
  return () => {
    let stamp: string;
    try {
      const st = statSync(file);
      stamp = `${st.ino}:${st.size}:${st.mtimeMs}`;
    } catch {
      return rotated;
    }
    if (stamp === seen) return rotated;
    seen = stamp;
    let held: string | undefined;
    try {
      held = readFileSync(file, "utf8").trim().split(/\s+/)[0];
    } catch {
      return rotated;
    }
    // a file that holds no key (cut short, edited) revokes nothing either
    if (held !== undefined && KEY.test(held)) rotated = !keyMatches(held, key);
    return rotated;
  };
}

/** whether `given` is the key, compared in constant time (and without leaking its length) */
export function keyMatches(given: unknown, key: string): boolean {
  if (typeof given !== "string" || given === "") return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(key).digest();
  return timingSafeEqual(a, b);
}

/** a key file someone copied with looser bits goes back to 0600 (not on Windows, where chmod only sets read-only) */
function tightenMode(file: string, platform: string): void {
  if (platform === "win32") return;
  try {
    if ((statSync(file).mode & 0o777) !== 0o600) chmodSync(file, 0o600);
  } catch {
    /* not ours to change: the key still works */
  }
}

function removeQuietly(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    /* gone already */
  }
}

/** temp key files a process that crashed left behind (the lock is held: none is in use) */
function removeStaleTemps(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(`${KEY_FILE_NAME}.`) || !name.endsWith(".tmp")) continue;
    try {
      if (Date.now() - statSync(join(dir, name)).mtimeMs > TEMP_STALE_MS) removeQuietly(join(dir, name));
    } catch {
      /* gone meanwhile */
    }
  }
}
