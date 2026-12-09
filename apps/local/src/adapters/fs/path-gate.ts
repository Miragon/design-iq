/**
 * The ONE path gate every read and write of a model file passes
 * (docs/local-designiq-design.md#path-gate), and a decision's test file with it.
 *
 * A path is relative to the repository and "/"-separated, as list_models gives it.
 * Refused: an empty path, NUL, absolute and drive-letter paths (a Windows one too,
 * backslashes and all), a backslash, "..",
 * hidden, .git and node_modules segments (modelPathRefusal), the names of the
 * write path's own temp and lock files, an extension that is no registered model
 * extension (longest suffix first), a path outside the models folder as written
 * (outsideModelsFolder) or after the native realpath (modelFileRefusal on the real
 * file: a symlink inside the models folder may lead to another file there, never
 * out of it, into .git or to a file of another notation), and a spelling that
 * differs from the directory entry in letter case or Unicode form, so one file
 * never gets two lock names on a case-insensitive or normalizing file system. A
 * write also refuses a file with more than one hard link (`rename` would split it)
 * and a read-only one (`rename` would bypass the flag). A second link that is
 * designIQ's own, the temp file a create linked to the new name and could not
 * remove (a virus scan held it past its wait on Windows, a crash in between), is
 * removed first: it names the same file, so nothing is lost, and the new model
 * stays saveable. A create resolves the
 * deepest existing folder, checks it lies inside the models folder
 * (modelFileRefusal of the missing file) and refuses a path that exists, a
 * dangling link included, a folder link on the way that leads nowhere (gone, out
 * of reach, a loop; a junction on Windows too: leadsNowhere, by its repo path,
 * never the system's error with its absolute path and errno), an ordinary folder
 * on the way this user may not search or write to (noAccess, by its repo path
 * too), and, on every platform, a name Windows cannot hold
 * (domain/portable-name.ts), so a repository made here stays portable. The
 * realpath is the native one throughout, so on Windows and macOS the letter case
 * of the disk is what the models folder is compared with.
 *
 * Messages echo the caller's path (and a link on it) and the server's own words,
 * never file text, a path the caller did not write or an errno.
 * The gate guards against mistakes and the server's own tools, not against a
 * process that can already write the folder: a folder swapped for a symlink
 * between the check and the rename is out of scope.
 */
import { accessSync, constants, lstatSync, readdirSync, realpathSync, type Stats, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { isReplaceTemp } from "@designiq/content-core/replace";
import { byExtension, NOTATIONS } from "@designiq/notations";
import { modelFileRefusal } from "@designiq/notations/content";
import { modelPathRefusal, outsideModelsFolder } from "@designiq/notations/paths";

import { notPortable, notPortableReason } from "../../domain/portable-name.ts";
import { Refusal } from "../../domain/refusal.ts";
import type { ContentRepo } from "../../ports/content-store.ts";
import { unlinkSyncQuietly } from "./held-file.ts";
import { isLockName } from "./lock.ts";

/** every registered model extension */
export const MODEL_EXTENSIONS: readonly string[] = NOTATIONS.flatMap((n) => n.extensions);
/** a decision's test file, `<stem>.tests.yaml` beside its .dmn */
export const TESTS_EXTENSION = ".tests.yaml";

export type GateIntent = "read" | "write" | "create";
export type GateKind = "model" | "tests";

export interface GatedFile {
  /** repo-relative, "/"-separated, exactly as the caller wrote it */
  readonly path: string;
  /** absolute, as written */
  readonly abs: string;
  /** the real file: symlinks inside the models folder resolved (a create: `abs`) */
  readonly real: string;
  /** the notation's registry id; undefined for a test file */
  readonly notation: string | undefined;
}

/** the realpath the gate compares with: the disk's own spelling, as content-repo.ts canonicalizes the root */
const NATIVE = { realpath: (p: string): string => realpathSync.native(p) };

const refuse = (code: string, message: string): never => {
  throw new Refusal(code, message);
};

/** the gate: the file the path names, or a thrown Refusal */
export function gatePath(
  repo: ContentRepo,
  path: string,
  {
    intent,
    kind = "model",
    platform = process.platform,
    portable = intent === "create",
  }: {
    intent: GateIntent;
    kind?: GateKind;
    /**
     * process.platform by default; on "win32" the removal of a create's leftover link waits out a scan, and a
     * create's path/no-access names Controlled folder access
     */
    platform?: string;
    /**
     * refuse a name Windows cannot hold before the disk is asked about the path: always for a create, and for
     * the look at a path that is to be created (on Windows "a:b.bpmn" is a file on drive A:, "con.bpmn" a device)
     */
    portable?: boolean;
  },
): GatedFile {
  const extensions = kind === "model" ? MODEL_EXTENSIONS : [TESTS_EXTENSION];
  const noun = kind === "model" ? "model file" : "decision test file";
  if (typeof path !== "string" || path === "")
    refuse("path/required", "A path is required (repo-relative, as list_models gives it).");
  if (path.includes("\0")) refuse("path/invalid", "Refused: the path contains a NUL byte.");
  // an absolute path first: a Windows one (C:\Users\...) is refused as what it is, not for its backslashes
  if (path.startsWith("/") || isAbsolute(path) || /^[A-Za-z]:/.test(path)) {
    refuse(
      "path/absolute",
      `Refused: ${path} is an absolute path. Pass a repo-relative path, as list_models gives it.`,
    );
  }
  if (path.includes("\\"))
    refuse(
      "path/invalid",
      `Refused: ${path} contains a backslash; paths are "/"-separated, as list_models gives them.`,
    );
  const segments = path.split("/");
  if (segments.includes(".."))
    refuse("path/traversal", `Refused: ${path} contains "..". Pass a repo-relative path, as list_models gives it.`);
  const name = segments[segments.length - 1] ?? "";
  if (isReplaceTemp(name) || isLockName(name))
    refuse("path/reserved", `Refused: ${path} is a temporary or lock file of designIQ.`);
  const lexical = modelPathRefusal(path, extensions);
  if (lexical === "not-shareable") {
    refuse("path/hidden", `Refused: ${path} lies in a hidden, .git or node_modules folder, or has an empty segment.`);
  }
  if (lexical === "not-editable" || (kind === "model" && byExtension(path) === undefined)) {
    refuse("path/not-a-model", `Refused: ${path} is not a ${noun} (extensions: ${extensions.join(" ")}).`);
  }
  const notation = kind === "model" ? byExtension(path)?.id : undefined;
  if (portable) {
    // before anything touches the disk: on Windows "con.bpmn" names a device that exists, "a:b.bpmn" a file on A:
    const found = notPortable(path);
    if (found !== undefined) {
      throw new Refusal(
        "path/not-portable",
        `Refused: ${path} cannot be created: ${notPortableReason(found)}`,
        undefined,
        { path, ...found },
      );
    }
  }

  const abs = resolve(repo.root, ...segments);
  const outside = outsideModelsFolder(repo.root, repo.models, abs);
  if (outside !== undefined)
    refuse("path/outside-models", `Refused: ${path} is outside the models folder "${repo.models}".`);
  const missing = spellingCheck(repo, abs, path);

  if (intent === "create") {
    if (exists(abs)) refuse("path/exists", `Refused: ${path} exists already; create_model never replaces a file.`);
    let probe = dirname(abs);
    while (!exists(probe)) probe = dirname(probe);
    let escaped: string | undefined;
    try {
      escaped = modelFileRefusal(abs, repo.root, repo.models, NATIVE);
    } catch (e) {
      // the way on from a folder that this user may not search: a link's target is out of reach, an ordinary
      // folder is closed to it
      if (OUT_OF_REACH.has((e as NodeJS.ErrnoException).code ?? ""))
        throw isLink(probe) ? leadsNowhere(repo, probe, path) : noAccess(repo, probe, path, platform);
      throw e;
    }
    if (escaped !== undefined) refuse("path/symlink", `Refused: ${path} ${escaped}.`);
    if (!folderOnTheWay(repo, probe, path).isDirectory())
      refuse("path/not-a-folder", `Refused: a folder on the way to ${path} is a file.`);
    // a folder this user may search but not write to: the create could only fail there, with the system's error
    if (!mayCreateIn(probe)) throw noAccess(repo, probe, path, platform);
    return { path, abs, real: abs, notation };
  }

  if (missing) refuse("path/not-found", `Not found: ${path}. list_models shows the models of this repository.`);
  let real: string;
  try {
    real = realpathSync.native(abs);
  } catch {
    return refuse("path/not-found", `Not found: ${path}. list_models shows the models of this repository.`);
  }
  const escaped = modelFileRefusal(real, repo.root, repo.models, NATIVE);
  if (escaped === "is not a regular file") refuse("path/not-a-file", `Refused: ${path} is not a regular file.`);
  if (escaped !== undefined) refuse("path/symlink", `Refused: ${path} ${escaped}.`);
  if (real !== abs) {
    // a link inside the models folder: its target is held to the same lexical rules
    const target = relative(realpathSync.native(resolve(repo.root, repo.models)), real)
      .split(sep)
      .join("/");
    const targetRefused = modelPathRefusal(target, extensions);
    if (targetRefused !== undefined || (kind === "model" && byExtension(target)?.id !== notation)) {
      refuse("path/symlink", `Refused: ${path} links to a file that is not a ${noun} of the same kind.`);
    }
  }
  if (intent === "write") {
    if (statSync(real).nlink > 1 && !ownTempLinksRemoved(real, platform)) {
      refuse("path/hard-link", `Refused: ${path} has more than one hard link; a save would split them.`);
    }
    try {
      accessSync(real, constants.W_OK);
    } catch {
      refuse("path/read-only", `Refused: ${path} is read-only on disk; it is not overwritten.`);
    }
  }
  return { path, abs, real, notation };
}

/**
 * Remove the second links of `real` that are designIQ's own: temp files of a create
 * (replaceTempName, beside it) with its device and inode, which createExclusive links
 * to the new name and then removes. True when the file has one link left.
 */
function ownTempLinksRemoved(real: string, platform: string): boolean {
  const target = statSync(real, { bigint: true });
  const dir = dirname(real);
  for (const name of readdirSync(dir)) {
    if (!isReplaceTemp(name)) continue;
    const temp = join(dir, name);
    let st;
    try {
      st = lstatSync(temp, { bigint: true });
    } catch {
      continue;
    }
    if (st.isFile() && st.dev === target.dev && st.ino === target.ino) unlinkSyncQuietly(temp, platform);
  }
  return statSync(real).nlink === 1;
}

/** the errnos of a folder this user may not search or write to: a link's target behind one is out of reach */
const OUT_OF_REACH: ReadonlySet<string> = new Set(["EACCES", "EPERM"]);

/**
 * What a create's deepest existing entry `probe` on the way to `path` leads to. A link
 * there (a symlink, a junction on Windows) whose target the system cannot reach (gone,
 * behind a file, or links in a circle) is refused as path/symlink, by its repo-relative
 * path: the system's error names the absolute path and an errno, and a write through it
 * could only fail. One whose target is out of reach (EACCES, EPERM) is refused the same
 * way before, where the guard of the model file cannot search on through it.
 */
function folderOnTheWay(repo: ContentRepo, probe: string, path: string): Stats {
  try {
    return statSync(probe);
  } catch (e) {
    // anything else than a link (gone since lstat saw it, say) stays the unexpected error it is
    if (!isLink(probe)) throw e;
    throw leadsNowhere(repo, probe, path);
  }
}

/** the refusal of a create through `probe`, a link on the way to `path` that leads to no folder */
function leadsNowhere(repo: ContentRepo, probe: string, path: string): Refusal {
  const link = relative(repo.root, probe).split(sep).join("/");
  return new Refusal(
    "path/symlink",
    `Refused: ${link} on the way to ${path} is a link that leads to no folder (its target is missing or out of ` +
      "reach, or the links lead in a circle); nothing is created through it. Pass another path.",
    undefined,
    { path, link },
  );
}

/**
 * The refusal of a create in `folder`, the deepest existing folder on the way to `path`,
 * which this user may not search or write to (its mode, its owner): by its repo-relative
 * path, never the system's error with its absolute path and errno. A decision's test file
 * has its path from its .dmn, so its refusal offers no other path. On Windows Controlled
 * folder access refuses a new file with the same errnos, so it is named as lock.ts's
 * lockedOut names it.
 */
function noAccess(repo: ContentRepo, folder: string, path: string, platform: string): Refusal {
  const shown = relative(repo.root, folder).split(sep).join("/") || ".";
  const tests = path.endsWith(TESTS_EXTENSION);
  const remedy =
    platform === "win32"
      ? "Controlled folder access (Windows Security) or the folder's permissions can do that; allow the app there" +
        (tests ? " (a decision's test file lies beside its .dmn)." : " or pass another path.")
      : tests
        ? "A decision's test file lies beside its .dmn: change the folder's permissions."
        : "Pass another path, or change the folder's permissions.";
  return new Refusal(
    "path/no-access",
    `Refused: ${shown} on the way to ${path} is a folder designIQ may not open or write to; nothing is created ` +
      `in it. ${remedy}`,
    undefined,
    { path, folder: shown },
  );
}

/**
 * whether this user may make an entry in the folder `dir` (search and write). Windows
 * answers yes for every folder (it checks a folder's ACL only on the write itself), so
 * there the write's own EPERM or EACCES is refused the same way (createRefusal).
 */
function mayCreateIn(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The refusal of a create of `abs` (gated as `path`) that the system refused with `error`
 * after the gate let it pass: EACCES or EPERM names the deepest existing folder on the
 * way, as the gate's own look does; anything else is undefined and stays the error it is.
 * `platform` is process.platform by default.
 */
export function createRefusal(
  repo: ContentRepo,
  abs: string,
  path: string,
  error: unknown,
  platform: string = process.platform,
): Refusal | undefined {
  if (!OUT_OF_REACH.has((error as NodeJS.ErrnoException | undefined)?.code ?? "")) return undefined;
  let folder = dirname(abs);
  while (!exists(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return noAccess(repo, folder, path, platform);
}

/** whether `path` is a link (a symlink, a junction on Windows) */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** whether anything is at `path`, a dangling link included */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Each segment below the models folder, exactly as its folder lists it. True when
 * a segment is missing (the rest of the path does not exist); a segment the file
 * system finds under another spelling (letter case, Unicode form) is refused.
 */
function spellingCheck(repo: ContentRepo, abs: string, path: string): boolean {
  const models = resolve(repo.root, repo.models);
  let dir = models;
  for (const segment of relative(models, abs).split(sep)) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return true;
    }
    if (!names.includes(segment)) {
      if (exists(join(dir, segment))) {
        refuse("path/spelling", `Refused: ${path} differs from the name on disk in letter case or Unicode form.`);
      }
      return true;
    }
    dir = join(dir, segment);
  }
  return false;
}
