/**
 * Windows, as far as designIQ's own path handling can tell (review M15): a
 * program run through runAsWindows sees, in every module of
 * packages/notations, packages/decisions and packages/validator/src,
 * `node:path` as path.win32 (`\` as the separator, `join` and `relative`
 * writing it), and `node:fs` and `node:fs/promises` taking and answering the
 * Windows paths that builds (`\tmp\repo\processes`) on the Linux file system
 * underneath. What it cannot tell: drive letters (none are made) and names
 * that differ in case only. The dependencies (yaml, fast-xml-parser) keep the
 * real modules.
 *
 * The validator's tests use it too: the published CLI runs on developers'
 * Windows machines (the skills call it), and no CI job runs Windows.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "./temp-dir.ts";

/** the data: URL of a module with `source`, importable from any module */
const moduleUrl = (source: string): string => `data:text/javascript,${encodeURIComponent(source)}`;

const PATH = moduleUrl(`
import path from "node:path";
export * from "node:path";
export const { basename, delimiter, dirname, extname, format, isAbsolute, join, normalize, parse, relative, resolve, sep, toNamespacedPath } = path.win32;
export default path.win32;
`);

/** a file system call whose path arguments are Windows paths, answering one */
const FS = (from: string, sync: boolean): string =>
  moduleUrl(`
import * as real from "${from}";
export * from "${from}";
const linux = (p) => (typeof p === "string" ? p.replaceAll("\\\\", "/") : p);
const windows = (p) => (typeof p === "string" ? p.replaceAll("/", "\\\\") : p);
const takes = (fn) => (p, ...rest) => fn(linux(p), ...rest);
${
  sync
    ? `export const readFileSync = takes(real.readFileSync);
export const statSync = takes(real.statSync);
export const lstatSync = takes(real.lstatSync);
export const existsSync = takes(real.existsSync);
export const readdirSync = takes(real.readdirSync);
export const realpathSync = (p, ...rest) => windows(real.realpathSync(linux(p), ...rest));
export default { ...real, readFileSync, statSync, lstatSync, existsSync, readdirSync, realpathSync };`
    : `export const readFile = takes(real.readFile);
export const readdir = takes(real.readdir);
export const stat = takes(real.stat);
export const lstat = takes(real.lstat);
export const realpath = async (p, ...rest) => windows(await real.realpath(linux(p), ...rest));
export default { ...real, readFile, readdir, stat, lstat, realpath };`
}
`);

const SHIMS: Record<string, string> = {
  "node:path": PATH,
  path: PATH,
  "node:fs": FS("node:fs", true),
  fs: FS("node:fs", true),
  "node:fs/promises": FS("node:fs/promises", false),
  "fs/promises": FS("node:fs/promises", false),
};

/** the modules that see Windows: designIQ's own (the validator's in the folders of its src too), never a
 *  dependency's */
const UNDER_TEST = /\/packages\/(?:notations|decisions|validator\/src(?:\/[\w-]+)?)\/[\w.-]+\.ts$/;

const HOOKS = `
import { registerHooks } from "node:module";
const shims = ${JSON.stringify(SHIMS)};
const underTest = ${UNDER_TEST.toString()};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const shim = shims[specifier];
    if (shim && underTest.test(context.parentURL ?? "")) return { url: shim, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
`;

/** run `node <args>` in `cwd` as on Windows (see above) */
export function runAsWindows(args: string[], cwd: string): SpawnSyncReturns<string> {
  const dir = tempDir("designiq-win32-");
  const hooks = join(dir, "hooks.mjs");
  writeFileSync(hooks, HOOKS);
  return spawnSync(process.execPath, ["--import", hooks, ...args], { cwd, encoding: "utf8" });
}
