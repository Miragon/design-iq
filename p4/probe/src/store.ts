/**
 * designIQ Probe's state on disk, shared by every server process of the extension
 * (Claude Desktop may run two: one for the model's calls, one for the view's).
 * Nothing is kept in memory between calls: every call reads the files fresh.
 *
 * - `<dir>/views/<key>.json`: one file per view key (ViewRecord), replaced by a
 *   temp file renamed over it, under a lock file (`<file>.lock`, created with O_EXCL)
 *   so that two processes never lose a boot or a state. A lock older than 5 s (left
 *   by a process killed inside an update) is moved aside by rename, which only one
 *   process can win, and a waiter waits longer than that.
 * - `<dir>/log.jsonl`: one JSON line per event, appended with one write each:
 *   {ts, pid, client, event, data}. Every line also goes to stderr, shortened. Past
 *   5 MB it is renamed to `log-<time>-<pid>.jsonl` and a new one begins.
 *
 * A folder that cannot be made does not stop the server: it serves anyway, and the
 * store's `problem` says why nothing is written (probe_report shows it).
 *
 * Where `<dir>` is (stateDir): the same kind of place designIQ local keeps its recent
 * folders in (apps/local/src/domain/places.ts, stateFile): Application Support on
 * macOS (not Desktop, Documents or Downloads, which macOS guards with a prompt),
 * LOCALAPPDATA on Windows, XDG_STATE_HOME or ~/.local/state on Linux, and
 * DESIGNIQ_PROBE_DIR (absolute) before all of them. Not next to the server, where
 * designIQ local keeps its widget key: a reinstall replaces that folder, and the log
 * must outlive one.
 */
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";

import { KEY_SOURCE, LOG_TAG } from "./names.ts";

export type ViewKind = "small" | "big";

export const KEY_PATTERN = new RegExp(`^${KEY_SOURCE}$`);
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** "pv-" or "pb-" and 10 base32 characters, from 10 random bytes (256 is a multiple of 32: uniform) */
export function mintKey(kind: ViewKind): string {
  let s = "";
  for (const b of randomBytes(10)) s += BASE32[b & 31];
  return `${kind === "big" ? "pb" : "pv"}-${s}`;
}

/** the bucket a view's key files under: the key, "none" (the view found none) or "invalid" */
export function bucketOf(key: unknown): string {
  if (key === null || key === undefined || key === "") return "none";
  return typeof key === "string" && KEY_PATTERN.test(key) ? key : "invalid";
}

export const kindOf = (key: string): ViewKind | "unknown" =>
  key.startsWith("pb-") ? "big" : key.startsWith("pv-") ? "small" : "unknown";

export interface StateDirInput {
  readonly platform: string;
  readonly home: string;
  readonly env: {
    readonly DESIGNIQ_PROBE_DIR?: string | undefined;
    readonly LOCALAPPDATA?: string | undefined;
    readonly XDG_STATE_HOME?: string | undefined;
  };
}

/** the probe's folder (see the file's comment) */
export function stateDir({ platform, home, env }: StateDirInput): string {
  const absolute = (v: string | undefined): string | undefined =>
    v !== undefined && v.trim() !== "" && isAbsolute(v) ? v : undefined;
  const override = absolute(env.DESIGNIQ_PROBE_DIR);
  if (override !== undefined) return override;
  if (platform === "darwin") return join(home, "Library", "Application Support", "designIQ-probe");
  if (platform === "win32") return join(absolute(env.LOCALAPPDATA) ?? join(home, "AppData", "Local"), "designIQ-probe");
  return join(absolute(env.XDG_STATE_HOME) ?? join(home, ".local", "state"), "designiq-probe");
}

export interface Who {
  readonly pid: number;
  readonly client: string;
}

export interface BootEntry {
  readonly n: number;
  readonly bootId: string;
  readonly at: string;
  readonly pid: number;
  readonly client: string;
}

export interface StateEntry {
  readonly value: string;
  readonly at: string;
  readonly pid: number;
  readonly client: string;
  readonly bootId: string | null;
  readonly boot: number | null;
}

export interface OpenEntry {
  readonly at: string;
  readonly pid: number;
  readonly client: string;
  readonly tool: string;
  /** the JSON-RPC id of the open's tools/call */
  readonly rpcId: string | number | null;
  /** the open call's params._meta, as it came */
  readonly meta: unknown;
}

export interface ViewRecord {
  readonly v: 1;
  readonly key: string;
  readonly kind: ViewKind | "unknown";
  readonly label: string | null;
  readonly opened: OpenEntry | null;
  readonly state: StateEntry | null;
  readonly boots: readonly BootEntry[];
}

export interface LogLine {
  readonly ts: string;
  readonly pid: number;
  readonly client: string;
  readonly event: string;
  readonly data: Record<string, unknown>;
}

/** a line longer than this keeps the start of its data only */
const MAX_LINE = 48 * 1024;
const LOCK_STALE_MS = 5000;
/** longer than the stale age: a lock a killed process left is taken over before a waiter gives up */
const LOCK_WAIT_MS = 8000;
/** log.jsonl past this is renamed and a new one begins */
export const MAX_LOG_BYTES = 5 * 1024 * 1024;

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "error";
};

/** a path with the home folder as `~`: the log and the report never name the user's account */
export function tildePath(path: string, home: string): string {
  if (home === "" || home === "/") return path;
  const h = home.replace(/[\\/]+$/, "");
  return path === h || path.startsWith(`${h}/`) || path.startsWith(`${h}\\`) ? `~${path.slice(h.length)}` : path;
}

export class ProbeStore {
  readonly dir: string;
  readonly viewsDir: string;
  readonly logFile: string;
  readonly maxLogBytes: number;
  /** why nothing can be written (the folder could not be made), null when all is well */
  readonly problem: string | null;
  readonly #who: () => Who;

  constructor(dir: string, who: () => Who, options: { readonly maxLogBytes?: number } = {}) {
    this.dir = dir;
    this.viewsDir = join(dir, "views");
    this.logFile = join(dir, "log.jsonl");
    this.maxLogBytes = options.maxLogBytes ?? MAX_LOG_BYTES;
    this.#who = who;
    let problem: string | null = null;
    try {
      mkdirSync(this.viewsDir, { recursive: true, mode: 0o700 });
    } catch (e) {
      problem = `the folder could not be made (${codeOf(e)})`;
      process.stderr.write(`${LOG_TAG} ${problem}: nothing will be logged\n`);
    }
    this.problem = problem;
  }

  /** the earlier logs, renamed past maxLogBytes, oldest first */
  rotated(): string[] {
    try {
      return readdirSync(this.dir)
        .filter((n) => /^log-.+\.jsonl$/.test(n))
        .sort();
    } catch {
      return [];
    }
  }

  /** log.jsonl past maxLogBytes renamed aside; of two processes at once, the second's rename finds none or a new one */
  #rotate(): void {
    try {
      if (statSync(this.logFile).size < this.maxLogBytes) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      renameSync(this.logFile, join(this.dir, `log-${stamp}-${process.pid}.jsonl`));
    } catch {
      /* no log yet, or the other process moved it first */
    }
  }

  /** appends one line to log.jsonl and a shortened copy to stderr; never throws */
  log(event: string, data: Record<string, unknown> = {}): void {
    const { pid, client } = this.#who();
    let line = JSON.stringify({ ts: new Date().toISOString(), pid, client, event, data });
    if (line.length > MAX_LINE) {
      const head = JSON.stringify(data).slice(0, MAX_LINE - 1024);
      line = JSON.stringify({ ts: new Date().toISOString(), pid, client, event, data: { truncated: true, head } });
    }
    try {
      this.#rotate();
      appendFileSync(this.logFile, `${line}\n`, { mode: 0o600 });
    } catch (e) {
      process.stderr.write(`${LOG_TAG} log not written (${codeOf(e)})\n`);
    }
    const short = line.length > 400 ? `${line.slice(0, 400)}...` : line;
    process.stderr.write(`${LOG_TAG} ${short}\n`);
  }

  /** every line of log.jsonl, read now; a line that is no JSON is counted, not returned */
  readLog(): { lines: LogLine[]; broken: number } {
    let text: string;
    try {
      text = readFileSync(this.logFile, "utf8");
    } catch {
      return { lines: [], broken: 0 };
    }
    const lines: LogLine[] = [];
    let broken = 0;
    for (const raw of text.split("\n")) {
      if (raw.trim() === "") continue;
      try {
        const l = JSON.parse(raw) as LogLine;
        if (typeof l.ts === "string" && typeof l.event === "string") lines.push({ ...l, data: l.data ?? {} });
        else broken++;
      } catch {
        broken++;
      }
    }
    return { lines, broken };
  }

  #file(bucket: string): string {
    return join(this.viewsDir, `${bucket}.json`);
  }

  read(bucket: string): ViewRecord | undefined {
    try {
      return JSON.parse(readFileSync(this.#file(bucket), "utf8")) as ViewRecord;
    } catch {
      return undefined;
    }
  }

  /** every view's record, read now */
  all(): ViewRecord[] {
    let names: string[];
    try {
      names = readdirSync(this.viewsDir).filter((n) => n.endsWith(".json"));
    } catch {
      return [];
    }
    return names.flatMap((n) => {
      const r = this.read(n.slice(0, -".json".length));
      return r ? [r] : [];
    });
  }

  /** read, change and write one view's record under its lock; returns what was written */
  update(bucket: string, change: (current: ViewRecord | undefined) => ViewRecord): ViewRecord {
    const file = this.#file(bucket);
    return this.#locked(file, () => {
      const next = change(this.read(bucket));
      const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, file);
      return next;
    });
  }

  #locked<T>(file: string, fn: () => T): T {
    const lock = `${file}.lock`;
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(lock, "wx", 0o600));
        break;
      } catch (e) {
        if (codeOf(e) !== "EEXIST") throw e;
        takeOverStale(lock);
        if (Date.now() > deadline) throw new Error(`the lock of ${bucketName(file)} stays held`);
        sleepSync(15);
      }
    }
    try {
      return fn();
    } finally {
      rmSync(lock, { force: true });
    }
  }
}

const bucketName = (file: string): string => file.replace(/^.*[\\/]/, "");

/**
 * A lock older than LOCK_STALE_MS moved aside. Renamed, not removed: of two processes
 * that both saw it stale, only one can move it. What was moved may be a fresh lock
 * someone took between the look and the rename: that one is put back (a hard link,
 * which fails if yet another lock exists by then).
 */
function takeOverStale(lock: string): void {
  try {
    if (Date.now() - statSync(lock).mtimeMs <= LOCK_STALE_MS) return;
  } catch {
    return;
  }
  const aside = `${lock}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return;
  }
  try {
    if (Date.now() - statSync(aside).mtimeMs <= LOCK_STALE_MS) linkSync(aside, lock);
  } catch {
    /* another lock is there already: it holds */
  } finally {
    rmSync(aside, { force: true });
  }
}

/** an empty record for a key the server never opened (a view's call with a key from elsewhere) */
export function blankRecord(key: string): ViewRecord {
  return { v: 1, key, kind: kindOf(key), label: null, opened: null, state: null, boots: [] };
}

/** the time a view last did something: its newest boot, state or open */
export function lastActivity(r: ViewRecord): string {
  const times = [r.opened?.at, r.state?.at, ...r.boots.map((b) => b.at)].filter((t): t is string => !!t);
  return times.sort().at(-1) ?? "";
}
