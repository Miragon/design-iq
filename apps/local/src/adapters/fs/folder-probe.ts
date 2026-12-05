/**
 * The disk as folder detection (domain/folder.ts) sees it: stat calls and the
 * native realpath, never a file's text. Startup does nothing else, since an
 * account-installed plugin starts its server in every project
 * (docs/local-designiq-design.md#folder-detection).
 */
import { realpathSync, statSync } from "node:fs";

import { resolveContentConfigFile } from "@designiq/notations/content";

import type { FolderProbe } from "../../domain/folder.ts";

const kind = (path: string): "dir" | "file" | undefined => {
  try {
    const s = statSync(path);
    return s.isDirectory() ? "dir" : s.isFile() ? "file" : undefined;
  } catch {
    return undefined;
  }
};

export const fsFolderProbe: FolderProbe = {
  configFileAt: (dir) => resolveContentConfigFile(dir),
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
};
