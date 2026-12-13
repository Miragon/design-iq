/**
 * The disk as folder detection (domain/folder.ts) sees it: stat calls and the
 * native realpath, never a file's text. Startup does nothing else, since an
 * account-installed plugin starts its server in every project
 * (docs/local-designiq-design.md#folder-detection).
 */
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { CONTENT_CONFIG_FILES, resolveContentConfigFile } from "@designiq/notations/content";

import type { ContentState, FolderProbe } from "../../domain/folder.ts";

const kind = (path: string): "dir" | "file" | undefined => {
  try {
    const s = statSync(path);
    return s.isDirectory() ? "dir" : s.isFile() ? "file" : undefined;
  } catch {
    return undefined;
  }
};

/** the stat errors that say a path is not there: anything else (EACCES, EPERM, EIO, EMFILE, EBUSY) says nothing */
const MISSING = new Set(["ENOENT", "ENOTDIR"]);

/** a stat of `path`: its kind, "missing", or the code of an error that says nothing about whether it is there */
function statOf(path: string): "dir" | "file" | "other" | "missing" | { readonly unreadable: string } {
  try {
    const s = statSync(path);
    return s.isDirectory() ? "dir" : s.isFile() ? "file" : "other";
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    return code !== undefined && MISSING.has(code) ? "missing" : { unreadable: code ?? "unknown" };
  }
}

/** the folder first, then each contract name in its order (resolveContentConfigFile's rule: a regular file) */
function contentState(dir: string): ContentState {
  const folder = statOf(dir);
  if (typeof folder === "object") return folder;
  if (folder !== "dir") return "absent";
  for (const name of CONTENT_CONFIG_FILES) {
    const file = statOf(join(dir, name));
    if (typeof file === "object") return file;
    if (file === "file") return "present";
  }
  return "absent";
}

export const fsFolderProbe = {
  configFileAt: (dir) => resolveContentConfigFile(dir),
  contentState,
  isDirectory: (path) => kind(path) === "dir",
  isFile: (path) => kind(path) === "file",
  // native: the JS realpath keeps the caller's letter case, so on a
  // case-insensitive volume /Users/Me/x and /Users/me/x would be two folders
  canonical: (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return path;
    }
  },
} satisfies FolderProbe;
