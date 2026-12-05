/**
 * init_content_repo on disk (ports/repo-init.ts): `<dir>/designiq.yml` created
 * whole and synced (create-file.ts), never over an existing contract file
 * (designiq.yml or the legacy bpmiq.yml), naming a models folder that stays inside
 * the repository (modelsFolderRefusal), and .gitignore given the write path's lock
 * and temporary file patterns. Those are appended (O_APPEND), so the bytes already
 * there stay as they are, whatever their encoding, and a failed write cannot
 * truncate the file. A .gitignore that is no regular file (a symlink, a folder) or
 * cannot be written is left alone and reported as skipped: designiq.yml exists by
 * then, so the init has succeeded. With `createFolder` (the designIQ workspace) the
 * folder is made first: its last segment only, in a parent that exists as the disk
 * spells it, so no link on the way leads the folder elsewhere.
 */
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { CONTENT_CONFIG_FILE, modelsFolderRefusal, resolveContentConfigFile } from "@designiq/notations/content";
import { stringify } from "yaml";

import { gitignoreAppendix } from "../../domain/content-config.ts";
import { Refusal } from "../../domain/refusal.ts";
import type { InitOutcome, RepoInit, RepoInitOptions } from "../../ports/repo-init.ts";
import { createExclusive } from "./create-file.ts";

const HEADER =
  "# designiq.yml marks this folder as a designIQ content repository; `models` names the folder the models live in\n";

export const fsRepoInit: RepoInit = {
  create(dir: string, models: string, options: RepoInitOptions = {}): InitOutcome {
    const createdFolder = options.createFolder === true && makeFolder(dir);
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
    // the native realpath, as the path gate's: on Windows the JS one keeps a junction's spelling (".GIT")
    const refused = modelsFolderRefusal(root, models, { realpath: (p) => realpathSync.native(p) });
    if (refused !== undefined) {
      throw new Refusal("init/models-folder", `The models folder "${models}" in ${root} ${refused}.`);
    }

    const file = join(root, CONTENT_CONFIG_FILE);
    if (!createExclusive(file, `${HEADER}${stringify({ models })}`)) {
      throw new Refusal("init/exists", `${root} is a designIQ content repository already (${CONTENT_CONFIG_FILE}).`);
    }
    return {
      root,
      configFile: CONTENT_CONFIG_FILE,
      models,
      modelsExists: kind === "dir",
      gitignore: updateGitignore(join(root, ".gitignore")),
      createdFolder,
    };
  },
};

/** `dir`'s last segment, made in its parent, which must exist as spelled; false when a folder is there already */
function makeFolder(dir: string): boolean {
  const parent = dirname(dir);
  let real: string;
  try {
    real = realpathSync.native(parent);
  } catch {
    throw new Refusal("init/not-found", `The folder ${parent} does not exist.`);
  }
  if (real !== parent) {
    throw new Refusal(
      "init/refused-folder",
      `designIQ creates ${dir} only in ${parent} itself, and that path leads to ${real} now.`,
    );
  }
  try {
    mkdirSync(dir);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST" && lstatSync(dir).isDirectory()) return false;
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Refusal("init/not-found", `${dir} is there, but it is not a folder.`);
    }
    throw e;
  }
}

/** what is at `path`, a link followed: a folder, something else, or nothing */
function entryKind(path: string): "dir" | "other" | undefined {
  try {
    return statSync(path).isDirectory() ? "dir" : "other";
  } catch {
    return undefined;
  }
}

function updateGitignore(file: string): InitOutcome["gitignore"] {
  let existing: Buffer | undefined;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) return "skipped";
    existing = readFileSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return "skipped";
  }
  // latin1 maps each byte to one character: the ASCII patterns compare as they
  // are, and no byte is decoded into anything, since nothing is written back
  const appendix = gitignoreAppendix(existing?.toString("latin1") ?? "");
  if (appendix === undefined) return "unchanged";
  try {
    appendFileSync(file, appendix, { mode: 0o644 });
  } catch {
    return "skipped";
  }
  return existing === undefined ? "created" : "updated";
}
