/**
 * What init_content_repo writes (docs/local-designiq-design.md#content-contract):
 * the models folder a new designiq.yml names, held to the rules the platform's
 * reader (@designiq/notations/content readContentFolder) applies when it reads the
 * file back, so a repository init_content_repo makes is one every designIQ tool
 * opens. Pure: the symlink check of an existing folder (modelsFolderRefusal) is the
 * adapter's.
 */
import { posix } from "node:path";

/** the models folder of a new content repository when the caller names none (the starter's) */
export const DEFAULT_MODELS_FOLDER = "processes";

/** the patterns init_content_repo puts in .gitignore: the write path's lock and temporary files */
export const GITIGNORE_PATTERNS: readonly string[] = [".*.designiq-lock", ".designiq-*.tmp"];

export type ModelsFolder =
  { readonly ok: true; readonly folder: string } | { readonly ok: false; readonly message: string };

/**
 * The models folder as designiq.yml will name it: repo-relative, "/"-separated, one
 * spelling ("./a//b/" is "a/b", "" and "." are the root itself), never absolute, never
 * through "..", never in a hidden or node_modules folder, which no listing reads.
 */
export function modelsFolderOf(raw: string | undefined): ModelsFolder {
  const value = (raw ?? DEFAULT_MODELS_FOLDER).trim();
  const refuse = (why: string): ModelsFolder => ({ ok: false, message: `The models folder "${value}" ${why}.` });
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  if (/[\u0000-\u001f\u007f]/.test(value)) return refuse("contains a control character");
  if (value.includes("\\")) return refuse('contains a backslash; use "/" between folders');
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value))
    return refuse("is absolute; name a folder inside the repository");
  const normalized = posix.normalize(value === "" ? "." : value).replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") return { ok: true, folder: "." };
  const segments = normalized.split("/");
  if (segments.includes("..")) return refuse('leaves the repository through ".."');
  if (segments.some((s) => s.startsWith(".") || s === "node_modules")) {
    return refuse("lies in a hidden or node_modules folder, which designIQ never reads");
  }
  return { ok: true, folder: normalized };
}

/**
 * What to append to a .gitignore holding `existing` so that it lists every
 * pattern (a line break first when its last line has none, the file's own line
 * ending); undefined when it has them all.
 */
export function gitignoreAppendix(
  existing: string,
  patterns: readonly string[] = GITIGNORE_PATTERNS,
): string | undefined {
  const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const missing = patterns.filter((p) => !lines.has(p));
  if (missing.length === 0) return undefined;
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lead = existing === "" || existing.endsWith("\n") ? "" : eol;
  return `${lead}# designIQ: lock and temporary files of a save${eol}${missing.join(eol)}${eol}`;
}
