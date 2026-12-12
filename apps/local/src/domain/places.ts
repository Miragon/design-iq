/**
 * Where designIQ local keeps what lies outside a content repository
 * (docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 *
 * - the designIQ workspace, `<home>/designIQ` (`%USERPROFILE%\designIQ` on Windows),
 *   which the start answer offers when the session named no folder and which
 *   init_content_repo creates after the user's yes. Never in a folder OneDrive or
 *   iCloud Drive syncs, and never below Documents, Desktop or Downloads (macOS asks
 *   for permission there, OneDrive's Known Folder Move takes them over): there the
 *   answer says why instead of offering it;
 * - the state file of the recent designIQ folders (paths only): Application Support
 *   on macOS, LOCALAPPDATA on Windows, XDG_STATE_HOME on Linux, DESIGNIQ_STATE_DIR
 *   before all of them (tests);
 * - the modelers' records (paths and times only, one file per modeler id,
 *   adapters/fs/modelers.ts), in the folder `modelers` beside that state file.
 *
 * Pure: the platform, the home folder, the environment's values and the path flavour
 * (path.posix, path.win32) come in, so a test on Linux checks Windows' paths too.
 * src/server.ts is the only reader of the environment.
 */
import type { posix } from "node:path";

/** a path flavour: path.posix or path.win32 (both have the module's shape) */
export type PlatformPath = typeof posix;

/** the designIQ workspace's folder name in the home folder */
export const WORKSPACE_NAME = "designIQ";
/** the state file's name in its folder */
export const STATE_FILE_NAME = "state.json";
/** the name of the folder of the modelers' records, beside the state file */
export const MODELERS_DIR_NAME = "modelers";

/** the environment values the places depend on, as the process has them */
export interface PlacesEnv {
  /** the home folder on Windows (os.homedir() reads it there too) */
  readonly USERPROFILE?: string;
  /** Windows: the folder for per-user state */
  readonly LOCALAPPDATA?: string;
  /** Linux: the folder for per-user state (XDG Base Directory) */
  readonly XDG_STATE_HOME?: string;
  /** the state file's folder, before every platform's default (tests) */
  readonly DESIGNIQ_STATE_DIR?: string;
}

export interface PlacesInput {
  /** process.platform */
  readonly platform: string;
  /** os.homedir() */
  readonly home: string;
  readonly env: PlacesEnv;
  /** the platform's path flavour */
  readonly path: PlatformPath;
}

/** the designIQ workspace, or the path it would have and why designIQ offers none */
export type Workspace =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly path: string; readonly reason: string };

/** folders a sync service owns, by name: their files may be online only or held while they sync */
const SYNCED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^onedrive(?:$|[ -])/i, "OneDrive"],
  [/^(?:icloud ?drive|mobile documents|com~apple~clouddocs)$/i, "iCloud Drive"],
];
/** the user folders macOS guards with a permission prompt and OneDrive's Known Folder Move takes over */
const USER_FOLDERS = /^(?:documents|desktop|downloads)$/i;

/** a value a host left unsubstituted ("${user_config.x}") or blank counts as unset */
function set(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== "" && !value.includes("${") ? value.trim() : undefined;
}

/** the home folder: USERPROFILE on Windows, else os.homedir() */
function homeOf(input: PlacesInput): string {
  return (input.platform === "win32" ? set(input.env.USERPROFILE) : undefined) ?? input.home;
}

/** `dir` and the folders above it, the filesystem root first */
function ancestors(dir: string, p: Pick<PlatformPath, "normalize" | "dirname">): string[] {
  const out: string[] = [];
  let d = p.normalize(dir);
  for (;;) {
    const up = p.dirname(d);
    if (up === d) break;
    out.unshift(d);
    d = up;
  }
  return out;
}

/**
 * Why the designIQ workspace cannot be `dir` or lie below it, or undefined when it
 * can: `dir` or a folder above it is one OneDrive or iCloud Drive syncs, or
 * Documents, Desktop or Downloads. FolderState asks it again of the path
 * ~/designIQ leads to on disk, which a link can put elsewhere.
 */
export function placeRefusal(
  dir: string,
  p: Pick<PlatformPath, "normalize" | "dirname" | "basename">,
): string | undefined {
  for (const d of ancestors(dir, p)) {
    const name = p.basename(d);
    const service = SYNCED.find(([pattern]) => pattern.test(name))?.[1];
    if (service !== undefined) {
      return `lies in ${d}, which ${service} syncs (it can keep files online only and hold them while designIQ saves)`;
    }
    if (USER_FOLDERS.test(name))
      return `lies in ${d}, a folder macOS guards with a permission prompt and OneDrive may move`;
  }
  return undefined;
}

/** `<home>/designIQ`, or why designIQ offers no workspace there */
export function defaultWorkspace(input: PlacesInput): Workspace {
  const p = input.path;
  const home = homeOf(input);
  const path = p.join(home, WORKSPACE_NAME);
  const reason = placeRefusal(home, p);
  return reason === undefined ? { ok: true, path } : { ok: false, path, reason };
}

/** the file the recent designIQ folders are kept in */
export function stateFile(input: PlacesInput): string {
  const p = input.path;
  const absolute = (value: string | undefined): string | undefined => {
    const v = set(value);
    return v !== undefined && p.isAbsolute(v) ? v : undefined;
  };
  const override = absolute(input.env.DESIGNIQ_STATE_DIR);
  if (override !== undefined) return p.join(override, STATE_FILE_NAME);
  const home = homeOf(input);
  if (input.platform === "darwin") {
    return p.join(home, "Library", "Application Support", "designIQ", STATE_FILE_NAME);
  }
  if (input.platform === "win32") {
    const local = absolute(input.env.LOCALAPPDATA) ?? p.join(home, "AppData", "Local");
    return p.join(local, "designIQ", STATE_FILE_NAME);
  }
  const state = absolute(input.env.XDG_STATE_HOME) ?? p.join(home, ".local", "state");
  return p.join(state, "designiq", STATE_FILE_NAME);
}

/** the folder of the modelers' records: `modelers` beside the state file, so DESIGNIQ_STATE_DIR moves both */
export function modelersDir(input: PlacesInput): string {
  const p = input.path;
  return p.join(p.dirname(stateFile(input)), MODELERS_DIR_NAME);
}

/** whether the platform's usual file system compares folder names without case (APFS, NTFS) */
export function caseInsensitive(platform: string): boolean {
  return platform === "darwin" || platform === "win32";
}
