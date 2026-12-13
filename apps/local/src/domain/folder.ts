/**
 * Which content repository a call acts on (ADR 0010 decision 4,
 * docs/local-designiq-design.md#folder-detection).
 *
 * A content repository is a folder with a root designiq.yml (legacy bpmiq.yml),
 * found by an upward search like git's. The search stops below $HOME (below the
 * filesystem root outside $HOME), and $HOME, a folder above it and a filesystem
 * root are never a content root: a stray designiq.yml there must not turn a whole
 * tree into the repository. It also stops at a folder whose designiq.yml a stat
 * cannot check just now (ContentState unreadable): it never climbs past a contract
 * file it could not see to a parent repository's.
 *
 * Detection, the first rule that finds at least one repository decides (exactly
 * one: used; several: none is used, the candidates are listed), and so does the
 * first that meets a designiq.yml a stat cannot check just now: then no folder is
 * used, since a later rule's folder or another root would be another repository
 * (an unreadable recent folder counts as one more recent folder for rule e):
 *   a  DESIGNIQ_ROOT        a development override
 *   b  CLAUDE_PROJECT_DIR   the launch folder of Claude Code
 *   c  MCP roots            roots/list (4 s), re-asked after list_changed, and on
 *                           every call for a client without listChanged
 *   d  the working directory, unless it is the desktop app's fixed start folder
 *      (the mcpb kind only, FolderState.fixedStart): no search there or above
 *   e  the only recent folder: the mcpb kind only, when nothing named a folder
 *      (no roots offered, no DESIGNIQ_ROOT, no CLAUDE_PROJECT_DIR) and exactly
 *      one recent designIQ folder still holds a designiq.yml (one at or above
 *      the fixed start folder does not count); its choice ends when this process
 *      adds another recent folder
 * Precedence per call: an explicit `root` argument, then the use_folder pin, then
 * detection. Nothing found: the start answer, which offers designIQ set up in a
 * folder the session named, the recent designIQ folders and the designIQ workspace
 * (domain/places.ts); every folder a call resolves to becomes a recent folder.
 * In the `mcpb` kind (one process may serve several conversations), a write
 * without `root` is refused once the process has a pin, or when the folder it
 * resolves to would make more than one root this process used. A pin or a
 * `root` is held against the client's roots asked afresh, as detection is. A widget names the root it loaded from by its root id
 * (`<basename>@<8 hex>`), which maps back only to a root this process has used
 * that still holds a designiq.yml.
 *
 * Pure: the disk is reached only through the injected FolderProbe (stat calls),
 * the client's roots only through the injected RootsSource. The per-process state
 * lives in FolderState, an object the server owns.
 */
import { createHash } from "node:crypto";
import defaultPath, { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { insideFolder, type PlatformPath } from "@designiq/notations/paths";

import { placeRefusal, type Workspace } from "./places.ts";

export type Kind = "mcpb" | "plugin";

export type RuleId = "a" | "b" | "c" | "d" | "e";

export const RULE_NAMES: Readonly<Record<RuleId, string>> = {
  a: "DESIGNIQ_ROOT",
  b: "CLAUDE_PROJECT_DIR",
  c: "MCP roots",
  d: "working directory",
  e: "the only recent folder",
};

/** how long a roots/list request may take */
export const ROOTS_TIMEOUT_MS = 4000;
/** how many roots/list answers whereami keeps */
export const ROOTS_HISTORY_MAX = 10;

/**
 * whether a folder holds a contract file now, by stat: `absent` only when the folder or both contract names are
 * missing (ENOENT, ENOTDIR, a file where the folder was, a folder named like the contract), `unreadable` with the
 * error code when a stat failed otherwise (a denial, a disk error, too many files open, a file another program
 * holds), which says nothing about whether the folder is still a content repository
 */
export type ContentState = "present" | "absent" | { readonly unreadable: string };

/** the disk as folder detection sees it: stat calls only, never a file's text */
export interface FolderProbe {
  /** the contract file's name at `dir` (designiq.yml, else the legacy bpmiq.yml), by existence only */
  configFileAt(dir: string): string | undefined;
  /** the three-way state of `dir` (ContentState); a probe without it answers present or absent by configFileAt */
  contentState?(dir: string): ContentState;
  isDirectory(path: string): boolean;
  isFile(path: string): boolean;
  /** the path's real spelling on disk (realpath, native); the path itself when it cannot be resolved */
  canonical(path: string): string;
}

/** what detection reads of the process: server.ts is the only place that reads env and argv */
export interface FolderEnv {
  /** DESIGNIQ_ROOT */
  readonly designiqRoot?: string;
  /** CLAUDE_PROJECT_DIR */
  readonly claudeProjectDir?: string;
  readonly cwd: string;
  /** the user's home folder: the ceiling of every upward search */
  readonly home: string;
  /** %SystemRoot% (Windows), for the desktop app's fixed start folder */
  readonly systemRoot?: string;
  /** process.execPath, for the desktop app's fixed start folder */
  readonly execPath?: string;
  /** %LOCALAPPDATA% (Windows), for Claude's program folder (CLAUDE_PROGRAM_FOLDER), the fixed start folder there */
  readonly localAppData?: string;
}

/** one roots/list answer of the client */
export interface RootsAnswer {
  /** the client declares the roots capability */
  readonly supported: boolean;
  /** it also declares listChanged (else the server asks again on every call) */
  readonly listChanged: boolean;
  /** the root URIs as the client sent them */
  readonly uris: readonly string[];
  /** the request failed (a timeout, an error answer) */
  readonly error?: string;
}

/** asks the client for its roots (the server's roots/list request); answers supported: false when it declares none */
export type RootsSource = () => Promise<RootsAnswer>;

export interface RuleOutcome {
  readonly id: RuleId;
  /** what the rule looked at: a path, "unset", the number of roots */
  readonly input: string;
  /** the content roots it found, canonical and de-duplicated */
  readonly roots: readonly string[];
  /** the first folder whose designiq.yml it could not check (ContentState unreadable): the rule decides, and no
   *  folder is used */
  readonly unreadable?: UnreadableFolder;
  /** one line on what happened */
  readonly note: string;
}

/** a folder whose designiq.yml a stat could not check, and the error code */
export interface UnreadableFolder {
  readonly dir: string;
  readonly code: string;
}

export interface Decision {
  /** the rule that decided; undefined when none found anything */
  readonly rule?: RuleId;
  /** exactly one repository: this one */
  readonly root?: string;
  /** several repositories from the deciding rule: none is used */
  readonly candidates: readonly string[];
  /** the folder whose designiq.yml the deciding rule could not check: none is used */
  readonly unreadable?: UnreadableFolder;
}

/** a value a host left unsubstituted ("${user_config.x}") or blank counts as unset */
export function usable(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== "" && !value.includes("${") ? value.trim() : undefined;
}

/**
 * A folder path as people write it: "~", "$HOME", "${HOME}" or "%USERPROFILE%" (in
 * any case, as Windows reads its variables), alone or before a separator, stands for
 * `home`, the server's home folder (on Windows a backslash counts as that separator
 * too; `p` is the path flavour, the platform's own unless a test injects one).
 * Anything else, "~someone" included, comes back as it is.
 */
export function expandHome(path: string, home: string, p: PlatformPath = defaultPath): string {
  const lead =
    /^(?:~|\$HOME|\$\{HOME\})(?=$|[/\\])/.exec(path)?.[0] ??
    (/^%USERPROFILE%(?=$|[/\\])/i.test(path) ? "%USERPROFILE%" : undefined);
  if (lead === undefined) return path;
  const rest = path.slice(lead.length);
  if (rest.startsWith("\\") && p.sep !== "\\") return path;
  return `${home}${rest}`;
}

/**
 * A folder path as pasted: the white space around it and one pair of quotes around
 * the whole path go (Explorer's "Copy as path" puts double quotes around it; a shell
 * user may quote with single ones). A quote inside the path, or one without its
 * pair, stays.
 */
export function unquotePath(raw: string): string {
  const trimmed = raw.trim();
  const quote = trimmed[0];
  if (trimmed.length >= 2 && (quote === '"' || quote === "'") && trimmed.endsWith(quote)) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** a folder path the user or the model typed or pasted: unquoted, then "~" and %USERPROFILE% expanded */
export function pastedPath(raw: string, home: string, p: PlatformPath = defaultPath): string {
  return expandHome(unquotePath(raw), home, p);
}

/** Claude Desktop's program folder on Windows, in %LOCALAPPDATA%: its executable lies in app-<version> below it */
export const CLAUDE_PROGRAM_FOLDER = "AnthropicClaude";

/**
 * Whether `cwd` is where the desktop app starts every extension, never a folder the
 * user chose: a filesystem root (Claude Desktop on macOS starts in /), a folder under
 * %SystemRoot% (C:\Windows\System32), under the folder of the app's own executable
 * (process.execPath) or under Claude's program folder by its place,
 * %LOCALAPPDATA%\AnthropicClaude (<home>\AppData\Local where LOCALAPPDATA is unset):
 * with "Use built-in Node.js for MCP" off, Desktop runs the extension on the system
 * Node, whose executable lies elsewhere. Compared by `p`, on Windows without regard
 * to letter case.
 */
export function fixedStartFolder(
  cwd: string,
  {
    systemRoot,
    execPath,
    localAppData,
    home,
  }: {
    readonly systemRoot?: string;
    readonly execPath?: string;
    readonly localAppData?: string;
    readonly home?: string;
  },
  p: PlatformPath = defaultPath,
): boolean {
  const dir = p.resolve(cwd);
  if (p.parse(dir).root === dir) return true;
  if (systemRoot !== undefined && systemRoot.trim() !== "" && insideFolder(p.resolve(systemRoot), dir, p)) return true;
  if (execPath !== undefined && execPath !== "" && insideFolder(p.dirname(p.resolve(execPath)), dir, p)) return true;
  const set = localAppData?.trim();
  const local =
    set !== undefined && set !== "" && p.isAbsolute(set)
      ? set
      : home !== undefined && home.trim() !== ""
        ? p.join(home, "AppData", "Local")
        : undefined;
  return local !== undefined && insideFolder(p.resolve(local, CLAUDE_PROGRAM_FOLDER), dir, p);
}

/** whether `child` is `parent` or lies below it (both absolute, normalized) */
export function within(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Why `dir` (canonical) can never be a content root, or undefined when it can:
 * $HOME, a folder above $HOME, a filesystem root.
 */
export function refusedRoot(dir: string, home: string): string | undefined {
  if (dirname(dir) === dir) return "is a filesystem root";
  if (dir === home) return "is the home folder";
  if (within(dir, home)) return "is a folder above the home folder";
  return undefined;
}

/** what the upward search found: the content root, the folder whose designiq.yml it could not check, or nothing */
export type ContentRootSearch =
  { readonly root: string } | { readonly unreadable: { readonly dir: string; readonly code: string } } | undefined;

/**
 * The nearest folder with a designiq.yml from `start` upwards, like git looks for
 * .git, never at or above `home` and never at a filesystem root. Both are compared
 * by their canonical spelling. A folder whose designiq.yml a stat cannot check just
 * now (ContentState unreadable) ends the search: it may well hold one, and a parent
 * repository's above it is another repository.
 */
export function searchContentRoot(start: string, probe: FolderProbe, home: string): ContentRootSearch {
  const ceiling = probe.canonical(resolve(home));
  let dir = probe.canonical(resolve(start));
  for (;;) {
    if (refusedRoot(dir, ceiling) !== undefined) return undefined;
    const state = contentStateOf(probe, dir);
    if (state === "present") return { root: dir };
    if (typeof state === "object") return { unreadable: { dir, code: state.unreadable } };
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** searchContentRoot's root, undefined when it found none or stopped at a designiq.yml it could not check */
export function findContentRoot(start: string, probe: FolderProbe, home: string): string | undefined {
  const found = searchContentRoot(start, probe, home);
  return found !== undefined && "root" in found ? found.root : undefined;
}

/** `dir`'s ContentState by the probe, by its configFileAt when it tells no more */
export function contentStateOf(probe: FolderProbe, dir: string): ContentState {
  if (probe.contentState !== undefined) return probe.contentState(dir);
  return probe.configFileAt(dir) !== undefined ? "present" : "absent";
}

/** the contract file's name, as a refusal names the file it could not check */
const CONTRACT_FILE = "designiq.yml";

/** why a folder a modeler was opened in is no content repository now (goneFolder) */
const NO_FOLDER = "does not exist any more (renamed, moved or unmounted)";
const NO_CONTRACT = "holds no designiq.yml any more";

/** the refusal of a folder a modeler was opened in (an open result's exactRoot, the root of a widget's root id) that
 *  is no content repository now: never searched upward from there */
function goneFolder(folder: string, why: string): Extract<FolderAnswer, { ok: false }> {
  return {
    ok: false,
    code: "folder/gone",
    message: `The folder ${folder} this model was opened in ${why}; open the model again.`,
  };
}

/** the refusal of a folder whose contract file could not be checked just now: neither gone nor unknown */
function unreadableFolder(folder: string, code: string): Extract<FolderAnswer, { ok: false }> {
  return {
    ok: false,
    code: "folder/unreadable",
    message: unreadableWords(`the folder ${folder}`, code),
  };
}

/** stat codes of a denial: an access right, or on a Mac a privacy setting (Files and Folders) */
const DENIED = new Set(["EACCES", "EPERM"]);
/** stat codes a retry may get past: a disk or share that hiccups, too many files open, a file another program holds */
const PASSING = new Set(["EIO", "EMFILE", "ENFILE", "EBUSY", "EAGAIN", "EINTR", "ETIMEDOUT"]);

/**
 * why designIQ could not read `what` (a folder, a contract file), in words that say what helps: a denial needs the
 * user's access first, an error that passes a retry, any other (ELOOP, ENAMETOOLONG, ESTALE) a look at the folder
 */
function unreadableWords(what: string, code: string): string {
  if (DENIED.has(code)) {
    return (
      `designIQ is not allowed to read ${what} (${code}); once the user allows it (on a Mac: System Settings, ` +
      "Privacy & Security, Files and Folders), try again."
    );
  }
  if (PASSING.has(code)) return `designIQ could not read ${what} just now (${code}); try again.`;
  return `designIQ could not read ${what} (${code}); check that folder, then try again.`;
}

/** the root id a widget names its folder by: `<folder basename>@<first 8 hex of sha256(canonical root)>` */
export function rootIdOf(canonicalRoot: string): string {
  return `${basename(canonicalRoot)}@${createHash("sha256").update(canonicalRoot).digest("hex").slice(0, 8)}`;
}

/** rules a, b and d: one start folder, searched upward */
export function upwardRule(id: RuleId, value: string | undefined, probe: FolderProbe, home: string): RuleOutcome {
  const label = RULE_NAMES[id];
  const v = usable(value);
  if (v === undefined) return { id, input: `${label} unset`, roots: [], note: "skipped" };
  const start = resolve(v);
  if (!probe.isDirectory(start)) return { id, input: `${label}=${start}`, roots: [], note: "not an existing folder" };
  const found = searchContentRoot(start, probe, home);
  if (found !== undefined && "unreadable" in found) {
    const { dir, code } = found.unreadable;
    return {
      id,
      input: `${label}=${start}`,
      roots: [],
      unreadable: found.unreadable,
      note: `could not read designiq.yml at ${dir} (${code})`,
    };
  }
  return found
    ? { id, input: `${label}=${start}`, roots: [found.root], note: `designiq.yml at ${found.root}` }
    : { id, input: `${label}=${start}`, roots: [], note: "no designiq.yml there or above (below the home folder)" };
}

/**
 * A root URI as a local path, or why not. fileURLToPath reads the drive letter once
 * ("file:///C:/x" is C:\x on Windows, never C:\C:\x); `windows` makes a test read a
 * URI as Windows does on any platform, without it the platform's own reading.
 */
export function rootPath(uri: string, options?: { readonly windows?: boolean }): { path?: string; note?: string } {
  if (!uri.startsWith("file:")) return { note: "not a file: URI" };
  try {
    return {
      path: options?.windows === undefined ? fileURLToPath(uri) : fileURLToPath(uri, { windows: options.windows }),
    };
  } catch {
    return { note: "unreadable file URI" };
  }
}

/** rule c: every root the client offers, searched upward; one whose designiq.yml it cannot check decides too */
export function rootsRule(answer: RootsAnswer | undefined, probe: FolderProbe, home: string): RuleOutcome {
  if (!answer?.supported) return { id: "c", input: "the client declares no roots", roots: [], note: "skipped" };
  if (answer.error !== undefined) return { id: "c", input: "roots/list failed", roots: [], note: answer.error };
  const found: string[] = [];
  let unreadable: UnreadableFolder | undefined;
  for (const uri of answer.uris) {
    const { path } = rootPath(uri);
    if (path === undefined || !probe.isDirectory(path)) continue;
    const search = searchContentRoot(path, probe, home);
    if (search !== undefined && "unreadable" in search) unreadable ??= search.unreadable;
    else if (search !== undefined && !found.includes(search.root)) found.push(search.root);
  }
  const input = `${answer.uris.length} root(s) from roots/list`;
  if (unreadable !== undefined) {
    return {
      id: "c",
      input,
      roots: found,
      unreadable,
      note: `could not read designiq.yml at ${unreadable.dir} (${unreadable.code})`,
    };
  }
  return found.length === 0
    ? { id: "c", input, roots: [], note: "no designiq.yml in or above any root" }
    : { id: "c", input, roots: found, note: `${found.length} with a designiq.yml` };
}

/** the first rule that found anything decides: one repository, the candidates, or a designiq.yml it could not check */
export function decide(outcomes: readonly RuleOutcome[]): Decision {
  for (const o of outcomes) {
    if (o.unreadable !== undefined) return { rule: o.id, candidates: [], unreadable: o.unreadable };
    if (o.roots.length === 0) continue;
    if (o.roots.length === 1) return { rule: o.id, root: o.roots[0], candidates: [] };
    return { rule: o.id, candidates: o.roots };
  }
  return { candidates: [] };
}

/** rule d's note where it does not search: the working directory is the desktop app's fixed start folder */
export const FIXED_START_SKIP = "skipped: the desktop app's fixed start folder";

/**
 * Rule d: the working directory, searched upward, unless it is the desktop app's fixed start folder
 * (`fixedStart`, FolderState's, the mcpb kind only). Desktop starts every extension there, so it is no folder
 * the user chose, and the search from there would pass through the app's own folders: from its executable's
 * folder on Windows (under %LOCALAPPDATA%\AnthropicClaude) up through AppData, where a stray designiq.yml would
 * decide the folder. Then the disk is not asked at all, and the outcome says why.
 */
export function workingDirectoryRule(env: FolderEnv, probe: FolderProbe, fixedStart: boolean): RuleOutcome {
  if (!fixedStart) return upwardRule("d", env.cwd, probe, env.home);
  return { id: "d", input: `${RULE_NAMES.d}=${env.cwd}`, roots: [], note: FIXED_START_SKIP };
}

/** rules a to d in their order (rule e, the mcpb kind's, comes from FolderState with the recent folders) */
export function runRules(
  env: FolderEnv,
  roots: RootsAnswer | undefined,
  probe: FolderProbe,
  options: { readonly fixedStart?: boolean } = {},
): RuleOutcome[] {
  return [
    upwardRule("a", env.designiqRoot, probe, env.home),
    upwardRule("b", env.claudeProjectDir, probe, env.home),
    rootsRule(roots, probe, env.home),
    workingDirectoryRule(env, probe, options.fixedStart ?? false),
  ];
}

/**
 * Rule e, in the mcpb kind only (a desktop chat names no folder): the only recent
 * designIQ folder, never one at or above the desktop app's fixed start folder, when
 * no earlier rule found one (rule d skipped in that folder found none), the client offered no root
 * (none declared, or an empty list) and neither DESIGNIQ_ROOT (--root) nor
 * CLAUDE_PROJECT_DIR names a folder: a folder they name without a designiq.yml is
 * offered for set-up instead. Several recent folders decide nothing: the start
 * answer lists them for the user to pick.
 * `recents` are canonical content roots (FolderState checks them); `leftOut` counts
 * the recent folders FolderState left out at or above the desktop app's fixed start
 * folder, which the input names. `unreadable` are the recent folders whose designiq.yml
 * a stat could not check just now: each may well be a content root, so it counts as one
 * more recent folder, and when it is the only one, the rule stops there and no folder
 * is used, never another one in its place.
 */
export function recentRule(
  env: FolderEnv,
  roots: RootsAnswer | undefined,
  recents: readonly string[],
  earlier: boolean,
  leftOut = 0,
  unreadable: readonly UnreadableFolder[] = [],
): RuleOutcome {
  const skip = (input: string): RuleOutcome => ({ id: "e", input, roots: [], note: "skipped" });
  if (earlier) return skip("an earlier rule found a folder");
  const launch = usable(env.designiqRoot);
  if (launch !== undefined) return skip(`DESIGNIQ_ROOT=${launch}`);
  const project = usable(env.claudeProjectDir);
  if (project !== undefined) return skip(`CLAUDE_PROJECT_DIR=${project}`);
  if (roots?.supported && roots.error !== undefined)
    return skip("roots/list failed, so the client's folders are unknown");
  if (roots?.supported && roots.uris.length > 0) return skip(`the client offered ${roots.uris.length} root(s)`);
  const input =
    `${recents.length} recent folder${recents.length === 1 ? "" : "s"} with a designiq.yml` +
    (unreadable.length > 0 ? `, ${unreadable.length} whose designiq.yml could not be read` : "") +
    (leftOut > 0 ? ` (${leftOut} more at or above the desktop app's fixed start folder, left out)` : "");
  const count = recents.length + unreadable.length;
  const lone = unreadable.length === 1 && count === 1 ? unreadable[0] : undefined;
  if (lone !== undefined) {
    return {
      id: "e",
      input,
      roots: [],
      unreadable: lone,
      note: `could not read designiq.yml at ${lone.dir} (${lone.code})`,
    };
  }
  if (count === 1) return { id: "e", input, roots: [...recents], note: "the only one" };
  return { id: "e", input, roots: [], note: count === 0 ? "none" : "several: the user picks one" };
}

/** the local paths of the roots the client offered (canonical); empty when it offered none */
export function rootFolders(answer: RootsAnswer | undefined, probe: FolderProbe): string[] {
  if (!answer?.supported || answer.error !== undefined) return [];
  return answer.uris.flatMap((uri) => {
    const { path } = rootPath(uri);
    return path === undefined ? [] : [probe.canonical(resolve(path))];
  });
}

/** a repository lies outside the client's roots when it neither holds one nor lies in one */
export function outsideRoots(root: string, folders: readonly string[]): boolean {
  return folders.length > 0 && !folders.some((f) => within(root, f) || within(f, root));
}

// ── the per-process state ───────────────────────────────────────────────────

export type FolderRefusalCode =
  /** no rule found a content repository */
  | "folder/not-found"
  /** the deciding rule found several: the caller picks one (use_folder or root) */
  | "folder/candidates"
  /** a `root` or use_folder path that is not an absolute folder inside a content repository */
  | "folder/invalid-root"
  /** mcpb kind: a write needs `root` once the process has a pin or would have used more than one root */
  | "folder/root-required"
  /** the chosen repository lies outside every root the client offered: a write there needs `root` */
  | "folder/outside-roots"
  /** a widget's root id that names no root this process used */
  | "folder/unknown-repo"
  /** a widget's exactRoot, or the root its root id names, that is no content root now: renamed, moved, unmounted or
   *  without its designiq.yml */
  | "folder/gone"
  /** a widget's exactRoot or root id whose designiq.yml could not be checked just now (ContentState unreadable) */
  | "folder/unreadable";

/** how the folder of a call was chosen */
export type Via = "root" | "pin" | "widget" | RuleId;

export type FolderAnswer =
  | {
      readonly ok: true;
      /** the canonical content root */
      readonly root: string;
      /** its root id (ContentWire.repo, the open result's _meta["designiq/repo"]) */
      readonly id: string;
      readonly via: Via;
      /** the client offered roots and this repository lies outside all of them */
      readonly outsideRoots: boolean;
    }
  | {
      readonly ok: false;
      readonly code: FolderRefusalCode;
      /** the server's own words plus paths and rule names, never file text */
      readonly message: string;
      /** folder/candidates: the repositories to choose from */
      readonly candidates?: readonly string[];
      /** what the message states as data, for structuredContent (the start answer's searched rules and offers) */
      readonly facts?: Readonly<Record<string, unknown>>;
    };

/** a folder the client or the launch named, where init_content_repo may set designIQ up, and who named it */
export interface SetUpOffer {
  readonly path: string;
  /** the rule's name (DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR, MCP roots, working directory) or WORKSPACE_SOURCE */
  readonly source: string;
}

/** the source of the designIQ workspace among the folders init_content_repo takes a yes in the chat for */
export const WORKSPACE_SOURCE = "the designIQ workspace";

/** the recent designIQ folders as folder detection sees them (ports/recents.ts) */
export interface RecentFolders {
  /** where they are kept */
  readonly file: string;
  /** newest first, each still holding a designiq.yml */
  list(): readonly string[];
  /** `root` becomes the newest */
  remember(root: string): void;
}

/** what lies beyond the folders the session named (domain/places.ts) */
export interface FolderPlaces {
  /** the designIQ workspace, or why none is offered */
  readonly workspace: Workspace;
  /** the platform compares folder names without case (macOS, Windows) */
  readonly caseInsensitive: boolean;
  readonly recents: RecentFolders;
}

/** the designIQ workspace as an answer states it: whether it exists and holds a designiq.yml, or why it is not offered */
export type WorkspaceFacts =
  | { readonly path: string; readonly exists: boolean; readonly hasConfig: boolean }
  | { readonly path: string; readonly refused: string };

/** what a start answer offers beyond the folders the session named */
export interface StartPlaces {
  readonly workspace?: WorkspaceFacts;
  /** the recent designIQ folders, newest first */
  readonly recents: readonly string[];
}

/** one roots/list answer, kept for whereami */
export interface RootsEntry {
  readonly at: string;
  /** what made the server ask: a tool, whereami, list_changed #n */
  readonly trigger: string;
  /** "N root(s): uri, uri" or "failed: …" */
  readonly result: string;
}

export interface Detection {
  readonly at: string;
  readonly roots: RootsAnswer | undefined;
  readonly rules: readonly RuleOutcome[];
  readonly decision: Decision;
}

/** what whereami shows of the folder state: paths and rule names, never file text */
export interface FolderReport {
  readonly kind: Kind;
  /** the use_folder pin */
  readonly pin: string | undefined;
  /** the folder detection chose (a rule), undefined when none */
  readonly detected: { readonly root: string; readonly rule: RuleId } | undefined;
  /** the last detection's rules, in order */
  readonly rules: readonly RuleOutcome[];
  readonly candidates: readonly string[];
  /** the folder whose designiq.yml the deciding rule could not check, when that decided */
  readonly unreadable?: { readonly rule: RuleId; readonly dir: string; readonly code: string };
  readonly rootsHistory: readonly RootsEntry[];
  readonly listChanged: number;
  /** the folder of the current call, when the caller names it */
  readonly current: string | undefined;
  /** the other roots this process used: the paths in the plugin kind, only their
   *  count in the mcpb kind (they may belong to another conversation) */
  readonly otherRoots: readonly string[] | number;
  /** the designIQ workspace; undefined without places */
  readonly workspace: WorkspaceFacts | undefined;
  /**
   * the recent designIQ folders, by path in both kinds: the user's own list across
   * conversations, which every start answer offers by path too
   */
  readonly recents: readonly string[];
  /** the file they are kept in; undefined without places */
  readonly stateFile: string | undefined;
}

export interface FolderStateOptions {
  readonly kind: Kind;
  readonly env: FolderEnv;
  readonly probe: FolderProbe;
  readonly roots: RootsSource;
  /** one line for the server's log (stderr): paths and rule names only */
  readonly log?: (line: string) => void;
  /** defaults to ROOTS_TIMEOUT_MS */
  readonly rootsTimeoutMs?: number;
  /** the designIQ workspace and the recent folders; without them the start answer offers neither */
  readonly places?: FolderPlaces;
}

/** how a folder path may be written, for a refusal of one that is not absolute */
export const PATH_HINT = 'Pass the full folder path; one in the home folder may start with "~/".';

/** how a start answer names who named a folder */
const OFFER_WORDS: Readonly<Record<string, string>> = {
  [RULE_NAMES.a]: "DESIGNIQ_ROOT",
  [RULE_NAMES.b]: "the project folder of this session",
  [RULE_NAMES.c]: "a folder this client offered",
  [RULE_NAMES.d]: "the working directory",
};

/**
 * The next steps of a start answer, one line each: designIQ set up in a folder the
 * session named (init_content_repo, after the user's yes), a recent designIQ folder
 * (use_folder), the designIQ workspace (init_content_repo, which creates it after the
 * user's yes; use_folder once it holds a designiq.yml), then an existing designIQ
 * folder (use_folder or `root`). A workspace designIQ does not offer gets a line that
 * says why.
 */
export function startSteps(setUp: readonly SetUpOffer[], places: StartPlaces = { recents: [] }): string[] {
  const existing = 'call use_folder with its path (it may start with "~/"), or pass it as `root`';
  const ws = places.workspace;
  const offered = ws !== undefined && !("refused" in ws) ? ws : undefined;
  const init = (path: string): string =>
    `call init_content_repo with path "${path}" and confirmed: true once they said yes.`;
  const options = [
    ...setUp.map((o) => `- designIQ set up in ${o.path} (${OFFER_WORDS[o.source] ?? o.source}): ${init(o.path)}`),
    ...places.recents
      .filter((r) => r !== offered?.path)
      .map((r) => `- a recent designIQ folder ${r}: call use_folder with path "${r}".`),
    ...(offered === undefined
      ? []
      : offered.hasConfig
        ? [`- the designIQ workspace ${offered.path}: call use_folder with path "${offered.path}".`]
        : offered.exists
          ? [
              `- the designIQ workspace ${offered.path} (designiq.yml is written there when they say yes): ${init(offered.path)}`,
            ]
          : [
              `- the designIQ workspace ${offered.path} (created with its designiq.yml when they say yes): ${init(offered.path)}`,
            ]),
  ];
  const refused =
    ws !== undefined && "refused" in ws ? [`No designIQ workspace is offered: ${ws.path} ${ws.refused}.`] : [];
  if (options.length === 0) {
    return [`Ask the user for the folder that holds their designIQ models, then ${existing}.`, ...refused];
  }
  return [
    "Ask the user which they want:",
    ...options,
    `- a folder that has a designiq.yml already: ${existing}.`,
    ...refused,
  ];
}

/**
 * The folder state of one server process: the use_folder pin, the folder
 * detection chose (re-detected when it loses its designiq.yml, after
 * roots/list_changed, and on every call for a client whose roots change without
 * a notification), the roots this process has used, and the roots history.
 */
export class FolderState {
  readonly kind: Kind;
  /**
   * The mcpb kind runs in the desktop app's fixed start folder (fixedStartFolder): its working directory is no
   * folder the session named, so rule d does not search from it and no yes in the chat sets designIQ up there
   */
  readonly fixedStart: boolean;
  readonly #env: FolderEnv;
  readonly #probe: FolderProbe;
  readonly #roots: RootsSource;
  readonly #log: (line: string) => void;
  readonly #rootsTimeoutMs: number;
  readonly #places: FolderPlaces | undefined;
  /** the roots handed to the recent folders, each once per process */
  readonly #remembered = new Set<string>();
  #pin: string | undefined;
  #detected: { root: string; rule: RuleId } | undefined;
  #last: Detection | undefined;
  #inFlight: Promise<Detection> | undefined;
  #stale = true;
  #listChanged = 0;
  readonly #history: RootsEntry[] = [];
  /** canonical root → its id, every root this process used, in the order of first use */
  readonly #used = new Map<string, string>();

  constructor(options: FolderStateOptions) {
    this.kind = options.kind;
    this.#env = options.env;
    this.fixedStart = options.kind === "mcpb" && fixedStartFolder(options.env.cwd, options.env);
    this.#probe = options.probe;
    this.#roots = options.roots;
    this.#log = options.log ?? (() => undefined);
    this.#rootsTimeoutMs = options.rootsTimeoutMs ?? ROOTS_TIMEOUT_MS;
    this.#places = options.places;
  }

  /**
   * The folder a model-visible tool acts on: `root` (searched upward), then the
   * pin, then detection. `write` applies the write rules: in the mcpb kind a write
   * without `root` is refused once the process has a pin, or when the folder it
   * resolves to is not the only root the process used so far; in both kinds a
   * repository outside every root the client offered needs `root` for a write.
   */
  async resolve(req: { root?: string; write?: boolean; trigger?: string } = {}): Promise<FolderAnswer> {
    const trigger = req.trigger ?? "a tool call";
    // the caller's words, not a host's value: no `usable` here, which would drop a "${…}" path for the folder in
    // use. A blank `root` names no folder; any other is used or refused (#searchFrom), never ignored.
    const explicit = req.root?.trim() || undefined;
    if (explicit !== undefined) {
      const found = this.#searchFrom(explicit, "root");
      if (!found.ok) return found.missing === undefined ? found : this.#offerFor(found, found.missing, trigger);
      await this.#freshRoots(trigger);
      return this.#answer(found.root, "root");
    }
    if (req.write && this.kind === "mcpb" && this.#pin !== undefined) {
      return {
        ok: false,
        code: "folder/root-required",
        message:
          "A folder was pinned with use_folder in this designIQ process, possibly by another conversation, so a " +
          "write needs `root`: pass the absolute path of the folder this conversation works in.",
      };
    }
    const usedBefore = [...this.#used.keys()];
    let answer: FolderAnswer;
    const pinned = this.#pin !== undefined ? contentStateOf(this.#probe, this.#pin) : undefined;
    // a pinned designiq.yml a stat cannot check just now: the pin stays, and nothing is detected in its place
    if (this.#pin !== undefined && typeof pinned === "object") return unreadableFolder(this.#pin, pinned.unreadable);
    if (this.#pin !== undefined && pinned === "present") {
      await this.#freshRoots(trigger);
      answer = this.#answer(this.#pin, "pin");
    } else {
      if (this.#pin !== undefined) {
        this.#log(`designiq.yml is gone from the pinned folder ${this.#pin}; detecting again`);
        this.#pin = undefined;
      }
      answer = await this.#fromDetection(trigger);
    }
    if (!answer.ok || !req.write) return answer;
    // the rule holds for the folder this call resolved to: a roots change between
    // two calls must not carry one write without `root` into the new folder
    const resolved = answer.root;
    if (this.kind === "mcpb" && usedBefore.some((r) => r !== resolved)) {
      return {
        ok: false,
        code: "folder/root-required",
        message:
          "This designIQ process serves more than one folder, so a write needs `root`: pass the absolute path of " +
          "the folder this conversation works in.",
      };
    }
    if (answer.outsideRoots) {
      return {
        ok: false,
        code: "folder/outside-roots",
        message:
          `${answer.root} lies outside every folder this client offered as a root, so a write there needs \`root\`: ` +
          "pass its absolute path once the user has confirmed it.",
      };
    }
    return answer;
  }

  /**
   * The folder an app-only call acts on. A widget names the root it loaded from by
   * its root id (`repo`), which maps back only to a root this process has used
   * that still holds a designiq.yml, so a roots change or another conversation's
   * use_folder cannot redirect an open modeler; one whose folder is gone since is
   * refused in #exactly's words, an id of no root this process used as unknown,
   * and neither is ever searched upward. Its first read has no id: then the
   * folder the open result named (`exactRoot`, that folder only), the open call's
   * `root`, or the folder in use now.
   */
  async resolveForWidget(req: { repo?: string; root?: string; exactRoot?: string } = {}): Promise<FolderAnswer> {
    const id = usable(req.repo);
    if (id !== undefined) {
      const found = this.#byId(id);
      if (found === undefined) {
        return {
          ok: false,
          code: "folder/unknown-repo",
          message: `The modeler's folder ${id} is not one this designIQ server has open now; open the model again.`,
        };
      }
      // a stat that failed just now: neither gone nor unknown, so Try again may find it
      if (typeof found.state === "object") return unreadableFolder(found.root, found.state.unreadable);
      // the folder this modeler read from is gone: said so, as for exactRoot, and never redirected
      if (found.state === "absent") {
        return goneFolder(found.root, this.#probe.isDirectory(found.root) ? NO_CONTRACT : NO_FOLDER);
      }
      return this.#answer(found.root, "widget");
    }
    // a blank one names no folder; any other is that folder as spelled, never trimmed into another one
    if (req.exactRoot !== undefined && req.exactRoot.trim() !== "") return this.#exactly(req.exactRoot);
    return this.resolve({ root: req.root, trigger: "the modeler" });
  }

  /**
   * A content root as an open result named it, for a widget's first read in a process that may never have
   * used it: that very folder while it holds a designiq.yml, never searched upward. A folder renamed, moved,
   * unmounted or without its designiq.yml now is refused, where `root` would climb to a parent folder's
   * designiq.yml and open, and autosave over, a model of the same name there. One whose designiq.yml could not
   * be checked just now (ContentState unreadable) is refused as that, never as gone.
   */
  #exactly(raw: string): FolderAnswer {
    const refuse = (why: string): FolderAnswer => goneFolder(raw, why);
    if (raw.includes("\0") || !isAbsolute(raw)) return refuse("is no absolute path");
    const abs = resolve(raw);
    const state = contentStateOf(this.#probe, abs);
    if (typeof state === "object") return unreadableFolder(raw, state.unreadable);
    if (!this.#probe.isDirectory(abs)) return refuse(NO_FOLDER);
    const root = this.#probe.canonical(abs);
    const refused = refusedRoot(root, this.#probe.canonical(resolve(this.#env.home)));
    if (refused !== undefined) return refuse(`${refused}, which is never a designIQ content repository`);
    if (state === "absent") return refuse(NO_CONTRACT);
    return this.#answer(root, "widget");
  }

  /** use_folder: pin the content repository at or above `path` (absolute, or starting with "~/") */
  pin(path: string): FolderAnswer {
    const found = this.#searchFrom(path, "use_folder");
    if (!found.ok) return { ok: false, code: found.code, message: found.message };
    const previous = this.#pin;
    this.#pin = found.root;
    this.#log(`content root ${found.root} (use_folder${previous !== undefined ? `, was ${previous}` : ""})`);
    return this.#answer(found.root, "pin");
  }

  /** notifications/roots/list_changed: the next call detects again (a pin stays) */
  async rootsChanged(): Promise<void> {
    const n = ++this.#listChanged;
    this.#stale = true;
    if (this.#pin !== undefined) {
      this.#log(`roots changed (#${n}); keeping ${this.#pin} (pinned by use_folder)`);
      return;
    }
    const before = this.#detected?.root;
    await this.#detect(`list_changed #${n}`, true);
    const now = this.#detected?.root;
    this.#log(
      `roots changed (#${n}); ${before === now ? `unchanged: ${now ?? "none"}` : `was ${before ?? "none"}, now ${now ?? "none"}`}`,
    );
  }

  /** whereami: detects afresh (unless pinned, the pin still wins), then reports */
  async report(current?: string): Promise<FolderReport> {
    await this.#detect("whereami", true);
    const others = [...this.#used.keys()].filter((r) => r !== current);
    return {
      kind: this.kind,
      pin: this.#pin,
      detected: this.#detected,
      rules: this.#last?.rules ?? [],
      candidates: this.#last?.decision.candidates ?? [],
      ...unreadableOf(this.#last?.decision),
      rootsHistory: [...this.#history],
      listChanged: this.#listChanged,
      current,
      otherRoots: this.kind === "mcpb" ? others.length : others,
      workspace: this.workspace(),
      recents: this.#recentsNow(),
      stateFile: this.#places?.recents.file,
    };
  }

  /**
   * The folders the client or the launch named (init_content_repo's rule where the
   * client cannot ask the user), with who named them: the roots it offers now,
   * DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR and the working directory, canonical, existing
   * folders only, never $HOME, a folder above it or a filesystem root; and the
   * designIQ workspace (WORKSPACE_SOURCE), whether it exists yet or not, unless
   * designIQ does not offer it.
   */
  async namedFolders(trigger = "init_content_repo"): Promise<SetUpOffer[]> {
    const detection = await this.#detect(trigger, true);
    const named = this.#named(detection.roots, true);
    const ws = this.workspace();
    if (ws !== undefined && !("refused" in ws) && !named.some((o) => o.path === ws.path)) {
      named.push({ path: ws.path, source: WORKSPACE_SOURCE });
    }
    return named;
  }

  /**
   * Whether a yes in the chat counts for `dir` (canonical): in or below a folder the
   * session named, or the designIQ workspace itself, never a folder below it (where
   * ~/designIQ links to a broad folder, that would be any folder there).
   */
  chatYesCounts(dir: string, named: readonly SetUpOffer[]): boolean {
    return named.some((o) => (o.source === WORKSPACE_SOURCE ? this.namesWorkspace(dir) : within(o.path, dir)));
  }

  /**
   * The designIQ workspace now: its path (as the disk spells it where it exists),
   * whether it exists and holds a designiq.yml, or why designIQ does not offer it;
   * undefined without places. Where ~/designIQ leads (a link, a home folder that is
   * one) is judged as its written path is: never in a synced folder or below
   * Documents, Desktop or Downloads.
   */
  workspace(): WorkspaceFacts | undefined {
    const ws = this.#places?.workspace;
    if (ws === undefined) return undefined;
    if (!ws.ok) return { path: ws.path, refused: ws.reason };
    const path = this.#spelled(ws.path);
    const refused = placeRefusal(path, { normalize, dirname, basename });
    if (refused !== undefined) return { path, refused };
    const exists = this.#probe.isDirectory(ws.path);
    return { path, exists, hasConfig: exists && this.#probe.configFileAt(path) !== undefined };
  }

  /** whether `path` (absolute) names the designIQ workspace, which may not exist yet: without case on macOS and Windows */
  namesWorkspace(path: string): boolean {
    const places = this.#places;
    if (places === undefined) return false;
    const key = (p: string): string => (places.caseInsensitive ? p.toLowerCase() : p);
    return key(this.#spelled(resolve(path))) === key(this.#spelled(places.workspace.path));
  }

  /**
   * A content root a call used becomes the newest recent folder, once per root per
   * process. Another folder ends a choice rule e made (its "only recent folder" is no
   * longer the only one): the next call detects again.
   */
  remember(root: string): void {
    if (this.#places === undefined || this.#remembered.has(root)) return;
    this.#remembered.add(root);
    this.#places.recents.remember(root);
    if (this.#detected?.rule === "e" && this.#detected.root !== root) this.#stale = true;
  }

  /**
   * A content root init_content_repo made: this process used it (its root id maps
   * back, and the mcpb write rules count it), it becomes a recent folder, and the
   * next call detects again, since a new designiq.yml can change what the rules find.
   */
  created(root: string): void {
    if (!this.#used.has(root)) this.#used.set(root, rootIdOf(root));
    this.remember(root);
    this.#stale = true;
  }

  /** the canonical root a root id names: only a root this process used that still holds a designiq.yml */
  rootForId(id: string): string | undefined {
    const found = this.#byId(id);
    return found?.state === "present" ? found.root : undefined;
  }

  /** the root this process used that a root id names, and its folder's state now; undefined for any other id */
  #byId(id: string): { root: string; state: ContentState } | undefined {
    for (const [root, rootId] of this.#used) {
      if (rootId === id) return { root, state: contentStateOf(this.#probe, root) };
    }
    return undefined;
  }

  /** the root id of a canonical root */
  idOf(root: string): string {
    return this.#used.get(root) ?? rootIdOf(root);
  }

  /** how many roots this process has used */
  get usedCount(): number {
    return this.#used.size;
  }

  /** the use_folder pin, if any */
  get pinned(): string | undefined {
    return this.#pin;
  }

  // ── internals ──

  /**
   * The folders the client or the launch named, once each, with who named them:
   * DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR, the client's roots and, with `cwd`, the
   * working directory (unless it is the desktop app's fixed start folder); canonical,
   * existing folders only, never $HOME, a folder above it or a filesystem root.
   */
  #named(roots: RootsAnswer | undefined, cwd: boolean): SetUpOffer[] {
    const home = this.#probe.canonical(resolve(this.#env.home));
    const out: SetUpOffer[] = [];
    const add = (value: string | undefined, source: string): void => {
      const v = usable(value);
      if (v === undefined) return;
      const dir = this.#probe.canonical(resolve(v));
      if (!this.#probe.isDirectory(dir) || refusedRoot(dir, home) !== undefined) return;
      if (!out.some((o) => o.path === dir)) out.push({ path: dir, source });
    };
    add(this.#env.designiqRoot, RULE_NAMES.a);
    add(this.#env.claudeProjectDir, RULE_NAMES.b);
    for (const dir of rootFolders(roots, this.#probe)) add(dir, RULE_NAMES.c);
    if (cwd && !this.fixedStart) add(this.#env.cwd, RULE_NAMES.d);
    return out;
  }

  /**
   * A `root` or use_folder path without a designiq.yml, or the designIQ workspace
   * before it exists: the start answer, with init_content_repo where the session
   * named that folder, the recent folders and the workspace.
   */
  async #offerFor(
    refusal: Extract<FolderAnswer, { ok: false }>,
    dir: string,
    trigger: string,
  ): Promise<Extract<FolderAnswer, { ok: false }>> {
    await this.#freshRoots(trigger);
    // where init_content_repo takes a yes in the chat: a folder in or below one the session named
    const by = this.#named(this.#last?.roots, true).find((o) => within(o.path, dir));
    const setUp = by !== undefined ? [{ path: dir, source: by.source }] : [];
    const places = this.#startPlaces();
    const steps = startSteps(setUp, places);
    return {
      ok: false,
      code: refusal.code,
      message: [refusal.message, ...steps].join(steps.length > 1 ? "\n" : " "),
      facts: { folder: dir, setUp, workspace: places.workspace ?? null, recents: places.recents },
    };
  }

  /** the workspace and the recent folders, for a start answer */
  #startPlaces(): StartPlaces {
    const workspace = this.workspace();
    return { ...(workspace !== undefined ? { workspace } : {}), recents: this.#recentsNow() };
  }

  /**
   * The recent folders that can be a content root now: absolute, canonical, once
   * each, with a designiq.yml, never $HOME, a folder above it or a filesystem root.
   */
  #recentsNow(): string[] {
    return this.#recentsChecked().present;
  }

  /** #recentsNow, and apart the recent folders whose designiq.yml a stat could not check just now */
  #recentsChecked(): { present: string[]; unreadable: UnreadableFolder[] } {
    const list = this.#places?.recents.list() ?? [];
    const home = this.#probe.canonical(resolve(this.#env.home));
    const present: string[] = [];
    const unreadable: UnreadableFolder[] = [];
    for (const recent of list) {
      if (!isAbsolute(recent)) continue;
      const root = this.#probe.canonical(recent);
      if (present.includes(root) || unreadable.some((u) => u.dir === root)) continue;
      if (refusedRoot(root, home) !== undefined) continue;
      const state = contentStateOf(this.#probe, root);
      if (state === "present") present.push(root);
      else if (typeof state === "object") unreadable.push({ dir: root, code: state.unreadable });
    }
    return { present, unreadable };
  }

  /** a path as the disk spells it: canonical where it exists, else its parent's canonical spelling and its name */
  #spelled(path: string): string {
    return this.#probe.isDirectory(path)
      ? this.#probe.canonical(path)
      : join(this.#probe.canonical(dirname(path)), basename(path));
  }

  #answer(root: string, via: Via): FolderAnswer {
    if (!this.#used.has(root)) this.#used.set(root, rootIdOf(root));
    this.remember(root);
    return {
      ok: true,
      root,
      id: this.idOf(root),
      via,
      outsideRoots: via === "c" ? false : outsideRoots(root, rootFolders(this.#last?.roots, this.#probe)),
    };
  }

  /**
   * The content root at or above an absolute folder (or a designiq.yml's own path) the caller named; "~/" and
   * %USERPROFILE% are the home folder, and quotes around a pasted path go (pastedPath)
   */
  #searchFrom(
    raw: string,
    what: "root" | "use_folder",
  ): { ok: true; root: string } | (Extract<FolderAnswer, { ok: false }> & { missing?: string }) {
    const refuse = (message: string): Extract<FolderAnswer, { ok: false }> => ({
      ok: false,
      code: "folder/invalid-root",
      message,
    });
    const path = pastedPath(raw, this.#env.home);
    const noun = what === "root" ? "`root`" : "use_folder";
    if (path === "") return refuse(`${noun} needs a folder path.`);
    if (path.includes("\0")) return refuse(`${noun}: the path contains a NUL byte.`);
    if (!isAbsolute(path)) {
      return refuse(`${noun}: ${path} is not an absolute path. ${PATH_HINT}`);
    }
    const abs = resolve(path);
    let start: string;
    if (this.#probe.isDirectory(abs)) start = abs;
    else if (this.#probe.isFile(abs) && this.#probe.configFileAt(dirname(abs)) === basename(abs)) start = dirname(abs);
    else if (this.#probe.isFile(abs)) return refuse(`${noun}: ${abs} is a file, not a folder.`);
    else if (this.#places?.workspace.ok && this.namesWorkspace(abs)) {
      // the designIQ workspace before it exists: the start answer offers to make it
      return { ...refuse(`${noun}: the folder ${abs} does not exist.`), missing: this.#spelled(abs) };
    } else return refuse(`${noun}: the folder ${abs} does not exist.`);
    const canonicalStart = this.#probe.canonical(start);
    const refused = refusedRoot(canonicalStart, this.#probe.canonical(resolve(this.#env.home)));
    if (refused !== undefined) {
      return refuse(`${noun}: ${abs} ${refused}, which is never a designIQ content repository.`);
    }
    const found = searchContentRoot(canonicalStart, this.#probe, this.#env.home);
    // a designiq.yml it could not check just now: never a parent repository's above it
    if (found !== undefined && "unreadable" in found) {
      const { dir, code } = found.unreadable;
      return {
        ok: false,
        code: "folder/unreadable",
        message: `${noun}: ${unreadableWords(join(dir, CONTRACT_FILE), code)}`,
      };
    }
    if (found === undefined) {
      return {
        ...refuse(`${noun}: no designiq.yml in ${abs} or above it (the search stops below the home folder).`),
        missing: canonicalStart,
      };
    }
    return { ok: true, root: found.root };
  }

  /**
   * The client's roots up to date before an answer that did not come from
   * detection (a pin, `root`) is held against them: asked when none were asked
   * yet, after list_changed (a pinned process detects no further) and on every
   * call for a client without listChanged.
   */
  async #freshRoots(trigger: string): Promise<void> {
    const polled = this.#last?.roots?.supported === true && !this.#last.roots.listChanged;
    if (this.#stale || polled || this.#last === undefined) await this.#detect(trigger, polled);
  }

  /** the detected folder, re-detected when needed */
  async #fromDetection(trigger: string): Promise<FolderAnswer> {
    const now = this.#detected !== undefined ? contentStateOf(this.#probe, this.#detected.root) : undefined;
    const lost = this.#detected !== undefined && now === "absent";
    const polled = this.#last?.roots?.supported === true && !this.#last.roots.listChanged;
    const due = this.#stale || lost || polled || this.#detected === undefined;
    // a designiq.yml a stat cannot check just now is not lost: kept and refused, never detected anew for it alone;
    // detection that is due anyway (after list_changed, for a client asked on every call) still runs, so a root the
    // client offers in its place is used
    if (!due && this.#detected !== undefined && typeof now === "object") {
      return unreadableFolder(this.#detected.root, now.unreadable);
    }
    if (lost) this.#log(`designiq.yml is gone from ${this.#detected?.root}; detecting again`);
    if (due) await this.#detect(trigger, polled || lost);
    const d = this.#detected;
    if (d !== undefined) return this.#answer(d.root, d.rule);
    const decision = this.#last?.decision;
    // a rule stopped at a designiq.yml it could not check: neither a later rule's folder nor another root in its place
    const stopped = unreadableOf(decision).unreadable;
    if (stopped !== undefined) {
      return {
        ok: false,
        code: "folder/unreadable",
        message:
          `${unreadableWords(join(stopped.dir, CONTRACT_FILE), stopped.code)} Rule ${stopped.rule} ` +
          `(${RULE_NAMES[stopped.rule]}) found that folder, so designIQ uses no other folder in its place.`,
      };
    }
    if (decision !== undefined && decision.candidates.length > 1) {
      return {
        ok: false,
        code: "folder/candidates",
        message:
          `Several designIQ content repositories found (rule ${decision.rule}, ${RULE_NAMES[decision.rule ?? "a"]}):\n` +
          decision.candidates.map((c) => `- ${c}`).join("\n") +
          "\nAsk the user which one to use, then call use_folder with that path or pass it as `root`.",
        candidates: decision.candidates,
      };
    }
    // the start answer: what was searched, then what the user can do; the working directory is no folder the
    // session named here (Desktop starts an extension in / or its program folder)
    const rules = this.#last?.rules ?? [];
    const setUp = this.#named(this.#last?.roots, false);
    const places = this.#startPlaces();
    return {
      ok: false,
      code: "folder/not-found",
      message: [
        "No designIQ content repository found (no folder with a designiq.yml). Searched, in this order:",
        ...rules.map((r) => `- ${ruleLine(r)}`),
        ...startSteps(setUp, places),
      ].join("\n"),
      facts: {
        searched: rules.map((r) => ({ rule: r.id, name: RULE_NAMES[r.id], input: r.input, result: r.note })),
        setUp,
        workspace: places.workspace ?? null,
        recents: places.recents,
      },
    };
  }

  /** one detection at a time; `fresh` queues a new run behind a running one instead of joining it */
  #detect(trigger: string, fresh = false): Promise<Detection> {
    if (this.#inFlight !== undefined && !fresh) return this.#inFlight;
    const run = (this.#inFlight ?? Promise.resolve()).catch(() => undefined).then(() => this.#runDetection(trigger));
    this.#inFlight = run;
    run
      .finally(() => {
        if (this.#inFlight === run) this.#inFlight = undefined;
      })
      .catch(() => undefined);
    return run;
  }

  async #runDetection(trigger: string): Promise<Detection> {
    const roots = await this.#askRoots(trigger);
    const rules = runRules(this.#env, roots, this.#probe, { fixedStart: this.fixedStart });
    if (this.kind === "mcpb" && this.#places !== undefined) {
      // a rule d skipped in the fixed start folder found nothing: rule e decides as when no rule found anything
      const earlier = rules.some((r) => r.roots.length > 0 || r.unreadable !== undefined);
      const { present: recents, unreadable } = earlier ? { present: [], unreadable: [] } : this.#recentsChecked();
      // nor does rule e take a folder at or above the fixed start folder: rule d's search from there found it
      // (before 2026-12-06), a stray designiq.yml in AppData, so it became a recent folder of no choice of the user's
      const start = this.fixedStart ? this.#probe.canonical(resolve(this.#env.cwd)) : undefined;
      const counted = start === undefined ? recents : recents.filter((r) => !within(r, start));
      const unchecked = start === undefined ? unreadable : unreadable.filter((u) => !within(u.dir, start));
      const leftOut = recents.length - counted.length + unreadable.length - unchecked.length;
      rules.push(recentRule(this.#env, roots, counted, earlier, leftOut, unchecked));
    }
    const decision = decide(rules);
    const detection: Detection = { at: new Date().toISOString(), roots, rules, decision };
    const before = this.#detected?.root;
    this.#detected =
      decision.root !== undefined && decision.rule !== undefined
        ? { root: decision.root, rule: decision.rule }
        : undefined;
    this.#last = detection;
    this.#stale = false;
    if (this.#detected !== undefined && this.#detected.root !== before) {
      this.#log(
        `content root ${this.#detected.root} (rule ${this.#detected.rule}, ${RULE_NAMES[this.#detected.rule]})`,
      );
    }
    return detection;
  }

  async #askRoots(trigger: string): Promise<RootsAnswer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<RootsAnswer>((done) => {
      timer = setTimeout(
        () =>
          done({ supported: true, listChanged: false, uris: [], error: `no answer within ${this.#rootsTimeoutMs} ms` }),
        this.#rootsTimeoutMs,
      );
    });
    let answer: RootsAnswer;
    try {
      answer = await Promise.race([this.#roots(), timeout]);
    } catch (e) {
      answer = { supported: true, listChanged: false, uris: [], error: errorWords(e) };
    } finally {
      clearTimeout(timer);
    }
    if (answer.supported) {
      this.#history.push({
        at: new Date().toISOString(),
        trigger,
        result:
          answer.error !== undefined
            ? `failed: ${answer.error}`
            : `${answer.uris.length} root(s)${answer.uris.length > 0 ? `: ${answer.uris.join(", ")}` : ""}`,
      });
      while (this.#history.length > ROOTS_HISTORY_MAX) this.#history.shift();
    }
    return answer;
  }
}

/** one rule as whereami and the not-found message show it */
export function ruleLine(r: RuleOutcome): string {
  const found = r.roots.length > 0 ? r.roots.join(", ") : undefined;
  const outcome = found === undefined ? r.note : r.unreadable !== undefined ? `${found}; ${r.note}` : found;
  return `${r.id} ${RULE_NAMES[r.id]}: ${r.input} -> ${outcome}`;
}

/** the folder whose designiq.yml the deciding rule could not check, with that rule, as FolderReport names it */
function unreadableOf(decision: Decision | undefined): Pick<FolderReport, "unreadable"> {
  const u = decision?.unreadable;
  return u !== undefined && decision?.rule !== undefined
    ? { unreadable: { rule: decision.rule, dir: u.dir, code: u.code } }
    : {};
}

/** an error's code or first line, for a roots answer that failed (a client's words, no file text) */
function errorWords(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  const first = String((e as Error | null)?.message ?? e).split("\n")[0] ?? "";
  return code !== undefined ? `${first} (code ${String(code)})` : first;
}
