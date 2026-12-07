/**
 * The lexical rules of a model file's path, shared by both designIQ servers
 * (ADR 0010): which repo-relative paths may name a model at all
 * (modelPathRefusal, the segment and extension rules of the Live Host's
 * splitRoom) and where an absolute path lies against the models folder
 * (outsideModelsFolder).
 *
 * Pure: node:path only, no fs (CI-enforced: pnpm arch, rule
 * notations-paths-stays-pure), so the Live Host's domain layer imports it.
 * Lexical checks are blind to symlinks: the realpath guard of a model file is
 * modelFileRefusal (./content).
 */
import path, { type posix } from "node:path";

import { EDITABLE_EXTENSIONS } from "./index.ts";

/** a path flavour: node:path itself, path.posix or path.win32 (all three have the module's shape) */
export type PlatformPath = typeof posix;

/**
 * Why the repo-relative `path` may name no model or doc, undefined when it may:
 * "not-shareable" for a dotfile, a .git or node_modules segment or an empty
 * one (so no "." or ".." either), checked first; "not-editable" when it ends in
 * none of `extensions`. The Live Host's splitRoom throws its own text for each.
 */
export function modelPathRefusal(
  path: string,
  extensions: readonly string[] = EDITABLE_EXTENSIONS,
): "not-shareable" | "not-editable" | undefined {
  if (path.split("/").some((s) => s === ".git" || s === "node_modules" || s.startsWith(".") || s === ""))
    return "not-shareable";
  if (!extensions.some((ext) => path.endsWith(ext))) return "not-editable";
  return undefined;
}

/**
 * Where an absolute path `disk` lies against the workspace's models folder
 * (`modelsFolder`, repo-relative, from designiq.yml), lexically: undefined
 * inside it, "models" outside the models folder, "workspace" outside the
 * workspace itself. Compared by relative() of the path flavour `p` (node:path,
 * the platform's own, by default), which normalizes both sides, so "." (root),
 * "a//b", trailing separators etc. all compare correctly, and on Windows
 * (path.win32) a drive letter or a name in another letter case and "/" beside
 * "\" do too (a comparison with "/" put every Windows path outside the models
 * folder). On the Live Host's resolve()d paths it answers as the "/" comparison
 * did. Blind to symlinks like every lexical check here (./content
 * modelFileRefusal sees them).
 */
export function outsideModelsFolder(
  workspace: string,
  modelsFolder: string,
  disk: string,
  p: PlatformPath = path,
): "models" | "workspace" | undefined {
  if (!insideFolder(p.resolve(workspace, modelsFolder), disk, p)) return "models";
  if (!insideFolder(workspace, disk, p) || p.relative(workspace, disk) === "") return "workspace";
  return undefined;
}

/**
 * Whether the absolute path `child` is the folder `parent` or lies below it,
 * lexically, by relative() of the path flavour `p`: on Windows without regard
 * to letter case, with "/" and "\" alike.
 */
export function insideFolder(parent: string, child: string, p: PlatformPath = path): boolean {
  const rel = p.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}
