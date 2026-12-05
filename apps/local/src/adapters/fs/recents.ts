/**
 * The recent designIQ folders on disk (ports/recents.ts): one small JSON file per
 * user, `{version: 1, folders: [{path, lastUsed}]}`, newest first, at most
 * RECENTS_MAX entries, paths and times only (a lastUsed that is no time is not
 * carried into a rewrite), never a file's text. Its place comes from
 * domain/places.ts (stateFile).
 *
 * - Read: a folder whose designiq.yml (or legacy bpmiq.yml) is gone is dropped by a
 *   stat. A corrupt file (not JSON, or not this shape) reads as empty and logs one
 *   line per process; the next write replaces it. A file that cannot be read (a
 *   denied or busy read, a folder in its place), one larger than designIQ writes, or
 *   one a newer designIQ wrote (a higher version) reads as empty too, and is never
 *   written over: what was not read must not shrink to the one folder written next.
 * - Write: a temp file beside it (`wx`, mode 0600), renamed over it, in a folder
 *   created with mode 0700. Synchronous, so a call's answer leaves the list written
 *   (a second process started right after it finds it). Two processes may race; the
 *   last writer wins, which costs at most one entry. On Windows (no modes there) a
 *   rename another program refuses is tried again for about 1.6 s (held-file.ts).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

import { resolveContentConfigFile } from "@designiq/notations/content";

import type { Recents } from "../../ports/recents.ts";
import { renameSyncRetrying } from "./held-file.ts";

/** how many recent folders the file keeps */
export const RECENTS_MAX = 8;
/** a file larger than this holds more than eight paths: not read */
const MAX_BYTES = 64 * 1024;
/** a path longer than this, or with a control character, is no folder designIQ used */
const MAX_PATH = 4096;

interface Entry {
  readonly path: string;
  readonly lastUsed: string;
}

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "error";
};

const isContentRoot = (dir: string): boolean => resolveContentConfigFile(dir) !== undefined;

/** a lastUsed as designIQ writes it (an ISO time), else "": a rewrite carries no other text forward */
const timeOf = (value: unknown): string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value))
    ? value
    : "";

/** what a read found: the entries, and whether a write may replace the file */
interface Read {
  readonly entries: Entry[];
  /** false for a file designIQ did not read or does not understand: it stays as it is */
  readonly writable: boolean;
}

export function fsRecents(
  file: string,
  log: (line: string) => void,
  { platform = process.platform }: { readonly platform?: string } = {},
): Recents {
  let warned = false;
  const warn = (line: string): void => {
    if (warned) return;
    warned = true;
    log(line);
  };
  const corrupt = (): Read => {
    warn(`state file ${file} is not designIQ's format; no recent folders until the next one replaces it`);
    return { entries: [], writable: true };
  };
  /** a file designIQ leaves alone: read as empty, never written over */
  const keep = (why: string): Read => {
    warn(`state file ${file} ${why}; no recent folders, and it is left as it is`);
    return { entries: [], writable: false };
  };

  const read = (): Read => {
    let text: string;
    try {
      if (statSync(file).size > MAX_BYTES) return keep("is larger than designIQ writes");
      text = readFileSync(file, "utf8");
    } catch (e) {
      const code = codeOf(e);
      // no file there yet (or no folder for it): the first write makes it
      if (code === "ENOENT" || code === "ENOTDIR") return { entries: [], writable: true };
      return keep(`unreadable (${code})`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return corrupt();
    }
    const state = parsed as { version?: unknown; folders?: unknown } | null;
    if (typeof state !== "object" || state === null) return corrupt();
    if (typeof state.version === "number" && state.version > 1) {
      return keep(`was written by a newer designIQ (version ${state.version})`);
    }
    if (state.version !== 1 || !Array.isArray(state.folders)) return corrupt();
    const entries = state.folders.flatMap((raw: unknown): Entry[] => {
      const e = raw as { path?: unknown; lastUsed?: unknown } | null;
      const path = e?.path;
      if (typeof path !== "string" || !isAbsolute(path) || path.length > MAX_PATH) return [];
      // eslint-disable-next-line no-control-regex -- a control character marks no path designIQ wrote
      if (/[\u0000-\u001f\u007f]/.test(path)) return [];
      return [{ path, lastUsed: timeOf(e?.lastUsed) }];
    });
    return { entries, writable: true };
  };

  const write = (entries: readonly Entry[]): void => {
    const dir = dirname(file);
    const temp = join(dir, `.${basename(file)}.${randomUUID()}.tmp`);
    // paths and times only, whatever the entries carry
    const folders = entries.map((e) => ({ path: e.path, lastUsed: e.lastUsed }));
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(temp, `${JSON.stringify({ version: 1, folders }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSyncRetrying(temp, file, platform);
    } catch (e) {
      try {
        rmSync(temp, { force: true });
      } catch {
        /* the temp file stays; its name says what it is */
      }
      log(`state file ${file} not written (${codeOf(e)}); the recent folders stay as they were`);
    }
  };

  /** the entries that still name a content repository, once each, newest first */
  const live = (entries: readonly Entry[], without?: string): Entry[] => {
    const out: Entry[] = [];
    for (const e of entries) {
      if (e.path === without || out.some((o) => o.path === e.path) || !isContentRoot(e.path)) continue;
      out.push(e);
    }
    return out;
  };

  return {
    file,
    list: () =>
      live(read().entries)
        .slice(0, RECENTS_MAX)
        .map((e) => e.path),
    remember(root) {
      const { entries, writable } = read();
      if (!writable) return;
      write([{ path: root, lastUsed: new Date().toISOString() }, ...live(entries, root)].slice(0, RECENTS_MAX));
    },
    forget(root) {
      const { entries, writable } = read();
      if (writable && entries.some((e) => e.path === root)) write(entries.filter((e) => e.path !== root));
    },
  };
}
