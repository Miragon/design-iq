/**
 * init_content_repo on disk (ports/repo-init.ts): `<dir>/designiq.yml` created with
 * O_EXCL and synced, never over an existing contract file (designiq.yml or the
 * legacy bpmiq.yml), naming a models folder that stays inside the repository
 * (modelsFolderRefusal), and .gitignore given the write path's lock and temporary
 * file patterns. A .gitignore that is no regular file (a symlink, a folder) is left
 * alone.
 */
import {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { CONTENT_CONFIG_FILE, modelsFolderRefusal, resolveContentConfigFile } from "@designiq/notations/content";
import { stringify } from "yaml";

import { gitignoreWith } from "../../domain/content-config.ts";
import { Refusal } from "../../domain/refusal.ts";
import type { InitOutcome, RepoInit } from "../../ports/repo-init.ts";

const HEADER =
  "# designiq.yml marks this folder as a designIQ content repository; `models` names the folder the models live in\n";

export const fsRepoInit: RepoInit = {
  create(dir: string, models: string): InitOutcome {
    let root: string;
    try {
      root = realpathSync.native(dir);
    } catch {
      throw new Refusal("init/not-found", `The folder ${dir} does not exist.`);
    }
    const existing = resolveContentConfigFile(root);
    if (existing !== undefined) {
      throw new Refusal("init/exists", `${root} is a designIQ content repository already (${existing}).`);
    }
    const modelsPath = join(root, models);
    const kind = entryKind(modelsPath);
    if (kind === "other")
      throw new Refusal("init/models-folder", `The models folder "${models}" in ${root} is a file.`);
    const refused = modelsFolderRefusal(root, models);
    if (refused !== undefined) {
      throw new Refusal("init/models-folder", `The models folder "${models}" in ${root} ${refused}.`);
    }

    const file = join(root, CONTENT_CONFIG_FILE);
    let fd: number;
    try {
      fd = openSync(file, "wx", 0o644);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Refusal("init/exists", `${root} is a designIQ content repository already (${CONTENT_CONFIG_FILE}).`);
      }
      throw e;
    }
    try {
      writeFileSync(fd, `${HEADER}${stringify({ models })}`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return {
      root,
      configFile: CONTENT_CONFIG_FILE,
      models,
      modelsExists: kind === "dir",
      gitignore: updateGitignore(join(root, ".gitignore")),
    };
  },
};

/** what is at `path`, a link followed: a folder, something else, or nothing */
function entryKind(path: string): "dir" | "other" | undefined {
  try {
    return statSync(path).isDirectory() ? "dir" : "other";
  } catch {
    return undefined;
  }
}

function updateGitignore(file: string): InitOutcome["gitignore"] {
  let existing: string | undefined;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) return "skipped";
    existing = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return "skipped";
  }
  const next = gitignoreWith(existing ?? "");
  if (next === undefined) return "unchanged";
  writeFileSync(file, next);
  return existing === undefined ? "created" : "updated";
}
