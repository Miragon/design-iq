/**
 * The recent designIQ folders on disk (ports/recents.ts): one small JSON file per
 * user, `{version: 1, folders: [{path, lastUsed}]}`, newest first, at most
 * RECENTS_MAX entries, paths and times only, never a file's text. Its place comes
 * from domain/places.ts (stateFile).
 *
 * - Read: a folder whose designiq.yml (or legacy bpmiq.yml) is gone is dropped by a
 *   stat. A file that cannot be read, or holds something else, reads as empty and
 *   logs one line per process; the next write replaces it.
 * - Write: a temp file beside it (`wx`, mode 0600), renamed over it, in a folder
 *   created with mode 0700. Synchronous, so a call's answer leaves the list written
 *   (a second process started right after it finds it). Two processes may race; the
 *   last writer wins, which costs at most one entry.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

import { resolveContentConfigFile } from "@designiq/notations/content";

import type { Recents } from "../../ports/recents.ts";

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

export function fsRecents(file: string, log: (line: string) => void): Recents {
  let warned = false;
  const warn = (line: string): void => {
    if (warned) return;
    warned = true;
    log(line);
  };
  const corrupt = (): Entry[] => {
    warn(`state file ${file} is not designIQ's format; no recent folders until the next one replaces it`);
    return [];
  };

  const read = (): Entry[] => {
    let text: string;
    try {
      if (statSync(file).size > MAX_BYTES) return corrupt();
      text = readFileSync(file, "utf8");
    } catch (e) {
      if (codeOf(e) !== "ENOENT") warn(`state file ${file} unreadable (${codeOf(e)}); no recent folders`);
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return corrupt();
    }
    const state = parsed as { version?: unknown; folders?: unknown } | null;
    if (typeof state !== "object" || state === null || state.version !== 1 || !Array.isArray(state.folders)) {
      return corrupt();
    }
    return state.folders.flatMap((raw: unknown): Entry[] => {
      const e = raw as { path?: unknown; lastUsed?: unknown } | null;
      const path = e?.path;
      if (typeof path !== "string" || !isAbsolute(path) || path.length > MAX_PATH) return [];
      // eslint-disable-next-line no-control-regex -- a control character marks no path designIQ wrote
      if (/[\u0000-\u001f\u007f]/.test(path)) return [];
      return [{ path, lastUsed: typeof e?.lastUsed === "string" ? e.lastUsed : "" }];
    });
  };

  const write = (entries: readonly Entry[]): void => {
    const dir = dirname(file);
    const temp = join(dir, `.${basename(file)}.${randomUUID()}.tmp`);
    // paths and times only, whatever the entries carry
    const folders = entries.map((e) => ({ path: e.path, lastUsed: e.lastUsed }));
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(temp, `${JSON.stringify({ version: 1, folders }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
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
      live(read())
        .slice(0, RECENTS_MAX)
        .map((e) => e.path),
    remember(root) {
      write([{ path: root, lastUsed: new Date().toISOString() }, ...live(read(), root)].slice(0, RECENTS_MAX));
    },
    forget(root) {
      const entries = read();
      if (entries.some((e) => e.path === root)) write(entries.filter((e) => e.path !== root));
    },
  };
}
