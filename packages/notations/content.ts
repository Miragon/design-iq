/**
 * The content-repo contract (designiq.yml) — the ONE definition of "what is a
 * content repo, and what are its models", shared by every consumer that reads
 * a checkout: the Live Host, the MCP server, and the validator.
 *
 *   # designiq.yml
 *   models: processes        # or the legacy alias:  processes: processes
 *
 * A repo is a content repo iff a root designiq.yml names the folder its model
 * files live in. A model IS a file with a registered notation extension under
 * that folder (@designiq/notations); its id is the file stem (modelStem). A
 * process is the .bpmn special case, a decision the .dmn one. Nothing else
 * about the layout is assumed.
 *
 * The contract file answers to two names (CONTENT_CONFIG_FILES, in precedence
 * order): the first one that EXISTS at the root is THE config, the other is
 * not even read. Selection is by existence only — a preferred file that is
 * mid-edit or broken makes the repo "not a content repo" instead of silently
 * handing the model folder to whatever the other file says. The second name
 * is the legacy one: read forever, written never — the CLIs nudge a rename
 * (legacyContentConfigFile).
 *
 * Node-only (fs + yaml) — imported via the "@designiq/notations/content" subpath,
 * NEVER from the browser-safe package index.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { parse as parseYaml } from "yaml";

import { extractModelGraph } from "./extract.ts";
import { byExtension, modelStem } from "./index.ts";
import { refsOf } from "./refs.ts";

/** the documented name of the contract file — the one messages and docs say,
 *  and the one a new repo gets (the starter template carries it) */
export const CONTENT_CONFIG_FILE = "designiq.yml";

/**
 * Every name the contract file is accepted under, in precedence order. The
 * second one is the legacy name and stays readable permanently: customer
 * repos, the starter template and every released image <= 4.2.0 carry it.
 */
export const CONTENT_CONFIG_FILES = [
  "designiq.yml",
  "bpmiq.yml", // legacy-name-ok: persisted in customer repos, readable forever
] as const;

export interface ContentConfig {
  /** repo-root-relative folder holding ALL model files ("." = root) */
  models: string;
  /** the same folder under its legacy name — kept so existing consumers keep
   *  compiling; `models` and `processes` are always identical */
  processes: string;
}

/**
 * The NAME of the contract file at `root`: the first of CONTENT_CONFIG_FILES
 * that exists. By existence ONLY — whether it parses is loadContentConfig's
 * business. A present-but-broken first choice must NOT fall through to the
 * next name: the file is plausibly mid-edit in a live session, and a fallback
 * would silently flip the room-containment folder to a different one.
 */
export function resolveContentConfigFile(root: string): string | undefined {
  return CONTENT_CONFIG_FILES.find((name) => isContractFile(root, name));
}

/** a regular FILE of that name — a folder that merely carries a contract name
 *  (anyone may create one in a repo whose models live at the root) must not
 *  shadow the real contract file under the other name */
function isContractFile(root: string, name: string): boolean {
  try {
    return statSync(join(root, name)).isFile();
  } catch {
    return false;
  }
}

/**
 * The LEGACY name `root`'s contract is read from — set only when that file is
 * the one actually in use (no designiq.yml beside it). A repo carrying both
 * names on purpose (to stay readable by images that predate designiq.yml) is
 * fine and gets no nudge; contentConfigConflict covers the two disagreeing.
 */
export function legacyContentConfigFile(root: string): string | undefined {
  const used = resolveContentConfigFile(root);
  return used === undefined || used === CONTENT_CONFIG_FILE ? undefined : used;
}

/** how messages name the contract file: the documented name, then the legacy
 *  one an older repo still carries — its owner must recognise their file */
export const CONTENT_CONFIG_NAMES = `${CONTENT_CONFIG_FILE} (or legacy ${CONTENT_CONFIG_FILES[1]})`;

/**
 * The one "not a content repo" sentence — true whether the contract file is
 * missing or names no usable folder (loadContentConfig answers undefined for
 * both), so a reader who just wrote a broken file is not told it is absent.
 */
export function notAContentRepoReason(subject: string): string {
  return `${subject} has no usable ${CONTENT_CONFIG_NAMES} at its root — not a content repo`;
}

/** a contract file EXISTS at the root (it may still name no usable folder) —
 *  the "is this checkout meant to be a content repo" probe, no parsing */
export function hasContentConfig(root: string): boolean {
  return resolveContentConfigFile(root) !== undefined;
}

/**
 * The folder ONE contract file names — `models:`, the legacy `processes:` key
 * stays a full alias (existing repos remain valid unchanged). `undefined` for
 * an unreadable/unparseable/ill-typed file.
 */
function readContentFolder(root: string, name: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(join(root, name), "utf8"));
  } catch {
    return undefined;
  }
  const raw = parsed as { models?: unknown; processes?: unknown } | null;
  const folder = raw?.models ?? raw?.processes;
  if (typeof folder !== "string" || folder.trim().length === 0) return undefined;
  // normalize so discovery and the room-containment gate agree on one spelling
  // ("a//b", "p/.", "./p" collapse); "." / "" mean "models live at the root"
  const normalized = posix.normalize(folder.trim()).replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") return ".";
  // the folder must stay inside the repo — no absolute paths, no traversal
  if (normalized.startsWith("/") || normalized.split("/").includes("..")) return undefined;
  return normalized;
}

/**
 * Read + validate the root contract file (resolveContentConfigFile picks which
 * name). `undefined` means "not a content repo" — an unreadable/unparseable/
 * ill-typed config must degrade to that, never crash a listing (the file is
 * plausibly mid-edit in a live session).
 */
export function loadContentConfig(root: string): ContentConfig | undefined {
  const name = resolveContentConfigFile(root);
  const folder = name === undefined ? undefined : readContentFolder(root, name);
  return folder === undefined ? undefined : { models: folder, processes: folder };
}

/** two contract files at one root that do not name the same folder */
export interface ContentConfigConflict {
  /** the file the platform reads (first in CONTENT_CONFIG_FILES) */
  used: string;
  /** the other one — the ONLY file a tool that predates `used` reads */
  ignored: string;
  /** undefined = that file names no usable folder */
  usedFolder: string | undefined;
  ignoredFolder: string | undefined;
}

/**
 * The one situation that needs a human: BOTH names exist and do not resolve
 * to the same folder (a file naming no usable folder differs from one that
 * does). `used` still wins — but a tool that predates it reads `ignored` and
 * sees other models. Agreeing files are silent on purpose: a repo that must
 * stay readable by older tools carries both for a long time. Two files that
 * BOTH name nothing agree as well — that repo is simply not a content repo.
 */
export function contentConfigConflict(root: string): ContentConfigConflict | undefined {
  const [used, ignored] = CONTENT_CONFIG_FILES.filter((name) => isContractFile(root, name));
  if (used === undefined || ignored === undefined) return undefined;
  const usedFolder = readContentFolder(root, used);
  const ignoredFolder = readContentFolder(root, ignored);
  return usedFolder === ignoredFolder ? undefined : { used, ignored, usedFolder, ignoredFolder };
}

export interface DiscoveredProcess {
  /** file name without .bpmn — unique per repo (release/todo routes key on it) */
  id: string;
  /** repo-root-relative path of the .bpmn file */
  path: string;
}

/** a discovered .dmn decision — same id rule as processes (file stem) */
export interface DiscoveredDecision {
  /** file name without .dmn — unique per repo */
  id: string;
  /** repo-root-relative path of the .dmn file */
  path: string;
}

/** a discovered model file of ANY registered notation */
export interface DiscoveredModel {
  /** file stem (modelStem) — unique per repo and notation (routes key on it) */
  id: string;
  /** repo-root-relative path of the model file */
  path: string;
  /** registry notation id (byExtension, longest suffix wins) */
  notation: string;
}

/** how modelsFolderRefusal and modelFileRefusal canonicalize a path */
export interface RealpathOptions {
  /**
   * node:fs realpathSync by default. designIQ local passes realpathSync.native, which
   * spells a path as the volume does: on Windows the JS realpath keeps the caller's
   * letter case and 8.3 short names, and a junction's stored spelling (".GIT" for
   * .git), so a models folder written in another case than the disk's would split
   * from the real file the gate resolved natively, and a junction into .git would
   * pass the .git check
   */
  readonly realpath?: (path: string) => string;
}

/**
 * Why the models folder `folder` (repo-relative) of the checkout at `root` is
 * not read, or undefined when it may be: it lies inside the real checkout and
 * in no .git folder. A link to another folder of the same checkout is fine; a
 * link out of it, committed by anyone who may push to the repository (another
 * repository's checkout next to it, the host's file system), would list,
 * index, validate and, through the Live Host, move and delete files no
 * permission on this repository covers. A missing folder is no refusal: it
 * has nothing to read. `realpath` canonicalizes the root and the folder:
 * node:fs realpathSync by default, the Live Host's and the validator's call for
 * call; designIQ local passes realpathSync.native (RealpathOptions).
 */
export function modelsFolderRefusal(
  root: string,
  folder: string,
  { realpath = realpathSync }: RealpathOptions = {},
): string | undefined {
  let realRoot: string;
  let real: string;
  try {
    realRoot = realpath(root);
    real = realpath(join(root, folder));
  } catch {
    return undefined;
  }
  const rel = relative(realRoot, real);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return "leaves the repository through a symlink";
  if (rel.split(sep).includes(".git")) return "leads into .git through a symlink";
  return undefined;
}

/**
 * The ONE guard of a model file's path, wherever it is read or written: in the
 * Live Host the room's load and write-through (collab.ts resolveRoom), the REST/MCP content
 * routes (content.ts assertOnDisk) and the repair of a file the room refuses
 * (content.ts saveOverUnreadable). toDiskPath keeps a room lexically inside
 * the models folder, but a symlink a pull request brought into the checkout
 * would still lead the read and the write anywhere in it, .git/config
 * included (whose core.fsmonitor git runs on the host's next fetch or
 * reset). So:
 *   - the model file itself is no symlink and, when it exists, a regular file
 *     (discoverModels lists only regular files, so no model is lost)
 *   - where it physically lands (the file, or its nearest existing folder when
 *     a write-through recreates it) lies inside the real workspace and the
 *     real models folder, which may itself be a link inside the workspace
 *   - and in no .git folder, even when the models folder is a link into one
 * `modelsFolder` is the content config's folder (repo-relative). Undefined
 * when the path is safe, else why not ("is a symlink"); each caller throws
 * its own error, a typed one on REST, a plain one on the ws path.
 * `realpath` canonicalizes the file (or its nearest existing folder), the
 * workspace and the models folder: node:fs realpathSync by default, the Live
 * Host's call for call; designIQ local's path gate passes realpathSync.native.
 */
export function modelFileRefusal(
  disk: string,
  workspace: string,
  modelsFolder: string,
  { realpath = realpathSync }: RealpathOptions = {},
): string | undefined {
  let file: ReturnType<typeof lstatSync>;
  try {
    file = lstatSync(disk, { throwIfNoEntry: false });
  } catch (err) {
    // a folder on the way that is a file (order.md/x.md) or a link loop: no
    // such model, which the callers answer as they answer a missing file, not
    // a raw errno that names the host's absolute path
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOTDIR" && code !== "ELOOP") throw err;
    file = undefined;
  }
  if (file?.isSymbolicLink()) return "is a symlink";
  if (file && !file.isFile()) return "is not a regular file";
  const real = nearestReal(disk, realpath);
  const realWorkspace = realpath(workspace);
  if (real !== realWorkspace && !real.startsWith(realWorkspace + sep)) {
    return "leaves the workspace through a symlink";
  }
  if (relative(realWorkspace, real).split(sep).includes(".git")) return "leads into .git through a symlink";
  const models = resolve(workspace, modelsFolder);
  // no models folder: no file in it either, nothing to read, and a write
  // cannot land (writeFile creates no folders)
  if (!existsSync(models)) return undefined;
  let realModels: string;
  try {
    realModels = realpath(models);
  } catch (err) {
    // gone since the check, as a delete of the folder runs beside the guard: as above
    if (existsSync(models)) throw err;
    return undefined;
  }
  if (real !== realModels && !real.startsWith(realModels + sep)) {
    return "leaves the models folder through a symlink";
  }
  return undefined;
}

/**
 * The canonical path of `path`'s nearest existing ancestor, `path` itself included.
 * A path that went between the check and its canonicalization is judged as if it
 * had gone before: a rename, a move or a delete runs in the thread pool while a
 * guard runs on the main thread (the store of a room a rename retired found its
 * file, then threw ENOENT on it). One that is still there is never judged by a
 * folder above it: realpath and the kernel can disagree for good (a link into
 * another mount namespace), and the read or write it guards would follow it.
 * A root that does not exist (a drive gone on Windows) throws, it is no loop.
 */
function nearestReal(path: string, realpath: (path: string) => string): string {
  let probe = path;
  for (;;) {
    while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
    try {
      return realpath(probe);
    } catch (err) {
      if (existsSync(probe) || dirname(probe) === probe) throw err;
    }
  }
}

/**
 * Where a write to `target` physically lands, against the workspace: lexical
 * path checks are blind to symlinks, and a folder created earlier could have
 * been replaced by a link pointing outside, so a write would land through it.
 * The nearest EXISTING ancestor of `target` (that is where the write lands),
 * canonicalized, stays inside the canonical workspace and out of its .git
 * folder. Undefined when it does, else why not; the Live Host's scaffolding
 * writes throw it with each caller's own code (assertRealInsideWorkspace).
 */
export function realInsideRefusal(
  target: string,
  workspace: string,
): "escapes the workspace" | "leads into .git" | undefined {
  const real = nearestReal(target, realpathSync);
  const realWorkspace = realpathSync(workspace);
  if (real !== realWorkspace && !real.startsWith(realWorkspace + sep)) return "escapes the workspace";
  // a link into the checkout's own git folder: a write there could be a hook or config git runs
  if (relative(realWorkspace, real).split(sep).includes(".git")) return "leads into .git";
  return undefined;
}

/** a path segment no walk enters or lists: hidden ones (.git) and node_modules */
const skipped = (name: string): boolean => name.startsWith(".") || name === "node_modules";

/**
 * Every regular file and folder below `dir` (paths relative to it, "/"-separated,
 * sorted), never through a link: a linked folder is not entered, a linked file not
 * listed. readdir's own recursive mode follows linked folders on Node 26 (the
 * Live Host's image), out of the checkout or round in a loop until memory runs
 * out. Hidden segments and node_modules are left out, as discovery always did.
 * A missing `dir`, or one that is a file, has nothing below it.
 */
export async function walkTree(dir: string): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];
  const pending: string[] = [""];
  while (pending.length > 0) {
    const rel = pending.pop()!;
    let entries;
    try {
      entries = await readdir(rel === "" ? dir : join(dir, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (skipped(e.name)) continue;
      const path = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        folders.push(path);
        pending.push(path);
      } else if (e.isFile()) files.push(path);
    }
  }
  return { files: files.sort(), folders: folders.sort() };
}

/** a model file whose notation and stem another file of the models folder has first */
export interface DuplicateModel {
  /** the file left out of the listing */
  path: string;
  notation: string;
  /** the stem both files have */
  id: string;
  /** the file listed under that id: the first of the two by path */
  kept: string;
}

/** what a scan of the models folder finds (scanModels) */
export interface ModelScan {
  /** every listed model, sorted by path, one per notation and id */
  models: DiscoveredModel[];
  /** the files a model listed first shadows: they are in no listing */
  duplicates: DuplicateModel[];
  /** why the models folder is not read (modelsFolderRefusal); nothing is listed then */
  refused?: string;
}

/**
 * Every file with a registered notation extension under the configured folder
 * (recursive, sorted by path), and what keeps a file out of that list. The id
 * is the file stem (modelStem) so it stays a single URL segment; ids are
 * unique PER NOTATION (order.bpmn and order.dmn are legal separate
 * namespaces). A second same-notation file with the same stem elsewhere in
 * the tree is no model of its own: the first by path is listed, the other one
 * comes back in `duplicates`, and the caller decides how to say so (the
 * validator reports an ERROR, the Live Host shows it in the repository
 * overview). Library code: nothing is written to stdout, which carries the
 * MCP server's stdio protocol.
 */
export async function scanModels(root: string, cfg: ContentConfig): Promise<ModelScan> {
  const dir = join(root, cfg.models);
  const refused = modelsFolderRefusal(root, cfg.models);
  if (refused) return { models: [], duplicates: [], refused };
  // missing folder or a config that names a FILE (ENOTDIR) is "no files",
  // never a crash: the config is plausibly mid-edit in a live session.
  // A model's path is repo-relative and "/"-separated on every platform
  // (walkTree's paths are; posix.join keeps them so): node:path's join would
  // write "processes\order.bpmn" on Windows, and modelStem, every id and every
  // folder check read "/" (review M15)
  const paths = (await walkTree(dir)).files.map((p) => posix.join(cfg.models, p)).sort();
  const models: DiscoveredModel[] = [];
  const duplicates: DuplicateModel[] = [];
  const seen = new Map<string, string>();
  for (const path of paths) {
    const notation = byExtension(path);
    if (!notation) continue;
    const id = modelStem(path);
    const key = `${notation.id}/${id}`; // notation ids never contain "/"
    const first = seen.get(key);
    if (first) {
      duplicates.push({ path, notation: notation.id, id, kept: first });
      continue;
    }
    seen.set(key, path);
    models.push({ id, path, notation: notation.id });
  }
  return { models, duplicates };
}

/** the models scanModels lists: a duplicate stem or a refused folder leaves files out silently */
export async function discoverModels(root: string, cfg: ContentConfig): Promise<DiscoveredModel[]> {
  return (await scanModels(root, cfg)).models;
}

/** a Reference with its source attached and its target resolved (or not) */
export interface ResolvedReference {
  from: { path: string; notation: string; element?: string };
  rel: string;
  /** as the model names it (ModelRef.to): a board's "shows" also by path */
  to: { id: string; notation?: string; element?: string; path?: string };
  strength: "required" | "informative";
  /** the artifact the reference resolves to; undefined = dangling/external */
  resolved?: DiscoveredModel;
}

/**
 * The repo-wide reference index — built once per checkout, the substrate for
 * who-uses-what, backlink navigation, release impact and link validation.
 */
export interface RepoIndex {
  artifacts: DiscoveredModel[];
  refs: ResolvedReference[];
  byId(id: string, notation?: string): DiscoveredModel | undefined;
  /** references EMITTED by the model at `path` */
  outgoing(path: string): ResolvedReference[];
  /** references POINTING AT the model at `path` (resolved ones only) */
  incoming(path: string): ResolvedReference[];
}

/**
 * Build the reference index of a checkout: discover every model, run its
 * extract + refs capabilities, resolve each reference against the discovered
 * artifacts. Degrades per file (an unreadable/broken model simply emits no
 * refs) — an index build must never fail a listing or a release.
 */
export async function buildRepoIndex(root: string, cfg: ContentConfig): Promise<RepoIndex> {
  const artifacts = await discoverModels(root, cfg);
  const byKey = new Map<string, DiscoveredModel>();
  for (const a of artifacts) byKey.set(`${a.notation}/${a.id}`, a);
  const byId = (id: string, notation?: string): DiscoveredModel | undefined =>
    notation ? byKey.get(`${notation}/${id}`) : artifacts.find((a) => a.id === id);

  const refs: ResolvedReference[] = [];
  for (const artifact of artifacts) {
    let emitted;
    try {
      const raw = readFileSync(join(root, artifact.path), "utf8");
      const graph = extractModelGraph(artifact.path, raw);
      emitted = graph ? refsOf(graph) : [];
    } catch {
      continue;
    }
    for (const ref of emitted) {
      refs.push({
        from: {
          path: artifact.path,
          notation: artifact.notation,
          ...(ref.fromElement ? { element: ref.fromElement } : {}),
        },
        rel: ref.rel,
        to: ref.to,
        strength: ref.strength,
        resolved: byId(ref.to.id, ref.to.notation),
      });
    }
  }

  return {
    artifacts,
    refs,
    byId,
    outgoing: (path) => refs.filter((r) => r.from.path === path),
    incoming: (path) => refs.filter((r) => r.resolved?.path === path),
  };
}

/** every .bpmn under the configured folder — a process IS its BPMN file */
export async function discoverProcesses(root: string, cfg: ContentConfig): Promise<DiscoveredProcess[]> {
  return (await discoverModels(root, cfg)).filter((m) => m.notation === "bpmn").map(({ id, path }) => ({ id, path }));
}

/** every .dmn under the configured folder — a decision IS its DMN file */
export async function discoverDecisions(root: string, cfg: ContentConfig): Promise<DiscoveredDecision[]> {
  return (await discoverModels(root, cfg)).filter((m) => m.notation === "dmn").map(({ id, path }) => ({ id, path }));
}
