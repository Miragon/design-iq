/**
 * What the two build scripts share: the paths below apps/local/dist, the files of the
 * bundled server, and small file helpers. build-mcpb.ts writes the server into the
 * .mcpb's staging folder; build-plugin-zip.ts takes it from there, so the .mcpb and the
 * plugin zip carry the same server, byte for byte.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const APP = fileURLToPath(new URL("..", import.meta.url));
export const DIST = join(APP, "dist");
/** the .mcpb's staging folder, packed as it is */
export const MCPB_STAGE = join(DIST, "mcpb");
/** the bundled server in it, which the plugin zip ships too */
export const MCPB_SERVER = join(MCPB_STAGE, "server");
export const MCPB_BUNDLE = join(DIST, "design-iq-local.mcpb");
/** the bundled server: src/server.ts, the BPMN engine's worker thread, the package.json that keeps both CommonJS */
export const SERVER_FILES = ["engine-worker.js", "index.js", "package.json"] as const;

export const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { name: string; version: string };

/** every file below `dir`, relative to it, with forward slashes, sorted */
export function filesBelow(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push(relative(dir, f).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

/** the newest modification time of a file below `dir`, 0 when there is none */
export const newest = (dir: string): number =>
  existsSync(dir) ? Math.max(0, ...filesBelow(dir).map((f) => statSync(join(dir, f)).mtimeMs)) : 0;

/** writes `<sha256>  <file name>` to `<file>.sha256` and returns the hash */
export function writeChecksum(file: string, bytes: Uint8Array): string {
  const sha = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(`${file}.sha256`, `${sha}  ${basename(file)}\n`);
  return sha;
}

export const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`;
