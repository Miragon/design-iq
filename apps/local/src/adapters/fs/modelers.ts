/**
 * The modelers' records on disk (ports/modelers.ts, domain/modelers.ts): one small
 * JSON file per modeler id, `<id>.json` in the folder `modelers` beside the state
 * file of the recent folders (domain/places.ts modelersDir), paths and times only.
 * Its place outlives a reinstall of the extension, which replaces the folder of the
 * widget key.
 *
 * - Write: a temp file `.<id>.json.<uuid>.tmp` beside it (`wx`, mode 0600), renamed
 *   over it, in a folder created with mode 0700; no modes on Windows, where a rename
 *   another program refuses is tried again for about 1.6 s (held-file.ts).
 *   Synchronous, so the open call's answer leaves the record written and the host's
 *   other server process, which serves the modeler's own calls, finds it at once. No
 *   lock: the open call writes a record once, its modeler moves it after that, and
 *   the last writer wins. A write that fails is one log line per process and no id.
 *   A `shown` move to the model the record shows, once the modeler reported, is
 *   no move: nothing is written (a remount's first landing is no use of it).
 * - Read: fresh on every call. A missing record is unknown. A corrupt one (not JSON,
 *   not this shape, another id inside) is unknown too and logs one line per process;
 *   so is one larger than designIQ writes (RECORD_MAX_BYTES), one it cannot read and
 *   one a newer designIQ wrote (a higher version). None of them is ever written over:
 *   a move of an unknown modeler is no move. A read that fails only for a moment
 *   (BUSY_READ: on Windows another program holding the file, tried again for about
 *   1.6 s first by lookup and moved; too many files open) is no move either, but
 *   lookup says "busy", so the modeler's calls do not take it for a modeler this
 *   computer does not know. It logs nothing.
 * - Pruning, on every mint: a record not changed for MODELER_MAX_AGE_DAYS goes, and
 *   above MODELERS_MAX records the oldest by mtime go, but never one changed within
 *   PRUNE_SPARE_MS: each is stat'ed again right before its removal, which spares a
 *   record the other process just renamed into place. A temp file older than
 *   TEMP_MAX_AGE_MS goes too. Only names designIQ writes are touched; errors are
 *   swallowed.
 * - An id that is no modeler id (isModelerId) is never joined into a path.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path, { join } from "node:path";

import { isModelerId } from "@designiq/contracts/modeler";

import {
  applyMove,
  mintModelerId,
  MODELER_MAX_AGE_DAYS,
  type ModelerRecord,
  MODELERS_MAX,
  newRecord,
  parseRecord,
  PRUNE_SPARE_MS,
  RECORD_MAX_BYTES,
  RECORD_NAME,
  recordText,
  TEMP_MAX_AGE_MS,
  TEMP_NAME,
} from "../../domain/modelers.ts";
import type { Modelers } from "../../ports/modelers.ts";
import { renameSyncRetrying, whileHeld } from "./held-file.ts";

/** how many ids a mint tries when the first ones' files exist already */
const MINT_TRIES = 3;
const DAY_MS = 24 * 3600 * 1000;

/** the errors of a read that passes: a file busy or locked a moment, too many files open in this process or system */
const BUSY_READ: ReadonlySet<string> = new Set(["EBUSY", "EAGAIN", "EMFILE", "ENFILE"]);
/** on Windows also what another program holding the file makes a read fail with; on POSIX these are the file's mode */
const BUSY_READ_WIN32: ReadonlySet<string> = new Set([...BUSY_READ, "EPERM", "EACCES"]);

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "error";
};

export interface FsModelersOptions {
  /** process.platform: on win32 no modes, and a held rename is tried again */
  readonly platform?: string;
  /** the time a record says and pruning measures from (tests) */
  readonly now?: () => Date;
  /** the random bytes of a new id (tests) */
  readonly random?: (size: number) => Uint8Array;
}

export function fsModelers(
  dir: string,
  log: (line: string) => void,
  { platform = process.platform, now = () => new Date(), random = randomBytes }: FsModelersOptions = {},
): Modelers {
  const windows = platform === "win32";
  let readWarned = false;
  let writeWarned = false;
  /** a record designIQ leaves alone: unknown, never written over */
  const keep = (file: string, why: string): undefined => {
    if (!readWarned) {
      readWarned = true;
      log(`modeler record ${file} ${why}; it is left as it is`);
    }
    return undefined;
  };
  const fileOf = (id: string): string => join(dir, `${id}.json`);

  /**
   * the record of `id` (a modeler id), or undefined: none, or one designIQ leaves alone; "busy" when it cannot be read
   * just now. `wait`: on win32 a held file is tried again for about 1.6 s (the modeler's own calls, not a listing)
   */
  const read = (id: string, wait = false): ModelerRecord | "busy" | undefined => {
    const file = fileOf(id);
    let text: string;
    try {
      if (statSync(file).size > RECORD_MAX_BYTES) return keep(file, "is larger than designIQ writes");
      text = whileHeld(() => readFileSync(file, "utf8"), wait ? platform : "");
    } catch (e) {
      const code = codeOf(e);
      // no record of that id (or no folder for any)
      if (code === "ENOENT" || code === "ENOTDIR") return undefined;
      if ((windows ? BUSY_READ_WIN32 : BUSY_READ).has(code)) return "busy";
      return keep(file, `is unreadable (${code})`);
    }
    const parsed = parseRecord(text, path);
    if (!parsed.ok) {
      return keep(
        file,
        parsed.why === "newer"
          ? `was written by a newer designIQ (version ${parsed.version})`
          : "is not designIQ's format",
      );
    }
    if (parsed.record.modeler !== id) return keep(file, "is not designIQ's format");
    return parsed.record;
  };

  /** the record as it reads back, or undefined when it holds what a record never keeps */
  const checked = (record: ModelerRecord): ModelerRecord | undefined => {
    const parsed = parseRecord(recordText(record), path);
    return parsed.ok ? parsed.record : undefined;
  };

  /** writes `record` over its file through a temp file; false, with one log line per process, when it fails */
  const write = (record: ModelerRecord): boolean => {
    const temp = join(dir, `.${record.modeler}.json.${randomUUID()}.tmp`);
    try {
      mkdirSync(dir, windows ? { recursive: true } : { recursive: true, mode: 0o700 });
      writeFileSync(temp, recordText(record), windows ? { flag: "wx" } : { flag: "wx", mode: 0o600 });
      renameSyncRetrying(temp, fileOf(record.modeler), platform);
      return true;
    } catch (e) {
      try {
        rmSync(temp, { force: true });
      } catch {
        /* the temp file stays; the next mint's pruning removes it once it is old */
      }
      if (!writeWarned) {
        writeWarned = true;
        log(`modeler records in ${dir} not written (${codeOf(e)}); modelers remember nothing until they can be`);
      }
      return false;
    }
  };

  /** the mtime of `file`, undefined when it cannot be stat'ed */
  const mtimeOf = (file: string): number | undefined => {
    try {
      return statSync(file).mtimeMs;
    } catch {
      return undefined;
    }
  };

  /** removes `file` unless a stat right now finds it changed within PRUNE_SPARE_MS */
  const removeUnlessFresh = (file: string, at: number): boolean => {
    const m = mtimeOf(file);
    if (m === undefined || at - m < PRUNE_SPARE_MS) return false;
    try {
      rmSync(file, { force: true });
      return true;
    } catch {
      return false;
    }
  };

  /** pruning, on every mint (the module comment); errors are swallowed */
  const prune = (): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    const at = now().getTime();
    for (const name of names) {
      if (!TEMP_NAME.test(name)) continue;
      const m = mtimeOf(join(dir, name));
      if (m !== undefined && at - m > TEMP_MAX_AGE_MS) {
        try {
          rmSync(join(dir, name), { force: true });
        } catch {
          /* tried again on the next mint */
        }
      }
    }
    const kept: { file: string; m: number }[] = [];
    for (const name of names) {
      if (!RECORD_NAME.test(name)) continue;
      const file = join(dir, name);
      const m = mtimeOf(file);
      if (m === undefined) continue;
      if (at - m > MODELER_MAX_AGE_DAYS * DAY_MS && removeUnlessFresh(file, at)) continue;
      kept.push({ file, m });
    }
    if (kept.length <= MODELERS_MAX) return;
    kept.sort((a, b) => a.m - b.m);
    for (const { file } of kept.slice(0, kept.length - MODELERS_MAX)) removeUnlessFresh(file, at);
  };

  /** the record names in the folder, none when it cannot be listed */
  const names = (): string[] => {
    try {
      return readdirSync(dir).filter((name) => RECORD_NAME.test(name));
    } catch {
      return [];
    }
  };

  return {
    dir,
    mint({ root, notation, path: model }) {
      const at = now().toISOString();
      for (let i = 0; i < MINT_TRIES; i++) {
        const id = mintModelerId(random(10));
        const record = checked(newRecord({ id, root, notation, path: model, at }));
        if (record === undefined) return undefined;
        if (existsSync(fileOf(id))) continue;
        if (!write(record)) return undefined;
        prune();
        return id;
      }
      return undefined;
    },
    get(id) {
      const record = isModelerId(id) ? read(id) : undefined;
      return record === "busy" ? undefined : record;
    },
    lookup(id) {
      return isModelerId(id) ? read(id, true) : undefined;
    },
    moved(id, { path: model, via }) {
      if (!isModelerId(id)) return undefined;
      const record = read(id, true);
      if (record === undefined || record === "busy") return undefined;
      // a remount's first landing on what the record shows, once the modeler reported: no move, and no use of the
      // modeler either, so nothing is written and its times (modeler_state's age, Recent's order) stay
      if (via === "shown" && record.shows === model && record.reportedAt !== null) return record;
      const next = checked(applyMove(record, { via, path: model, at: now().toISOString() }));
      if (next === undefined || !write(next)) return undefined;
      return next;
    },
    latest(limit, keep) {
      const dated = names().flatMap((name) => {
        const m = mtimeOf(join(dir, name));
        return m === undefined ? [] : [{ id: name.slice(0, -".json".length), m }];
      });
      dated.sort((a, b) => b.m - a.m || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const out: ModelerRecord[] = [];
      for (const { id } of dated) {
        if (out.length >= limit) break;
        const record = read(id);
        if (record !== undefined && record !== "busy" && (keep === undefined || keep(record))) out.push(record);
      }
      return out;
    },
    count: () => names().length,
  };
}
