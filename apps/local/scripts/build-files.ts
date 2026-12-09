/**
 * What the two build scripts share: the paths below apps/local/dist, the files of the
 * bundled server, the commit it is built from (buildStamp), the reproducible zip and small
 * file helpers. build-mcpb.ts writes the server into the .mcpb's staging folder;
 * build-plugin-zip.ts takes it from there, so the .mcpb and the plugin zip carry the same
 * server, byte for byte, and whereami names the same commit in both.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { unzipSync, type Zippable, zipSync } from "fflate";

export const APP = fileURLToPath(new URL("..", import.meta.url));
export const DIST = join(APP, "dist");
/** the .mcpb's staging folder, packed as it is */
export const MCPB_STAGE = join(DIST, "mcpb");
/** the bundled server in it, which the plugin zip ships too */
export const MCPB_SERVER = join(MCPB_STAGE, "server");
export const MCPB_BUNDLE = join(DIST, "design-iq-local.mcpb");
/** the bundled server: the change worker (the registered engines' thread), the BPMN engine's worker thread,
 *  src/server.ts, the package.json that keeps the three CommonJS */
export const SERVER_FILES = ["change-worker.js", "engine-worker.js", "index.js", "package.json"] as const;

export const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { name: string; version: string };

/** the build's stamp when git cannot name the commit: no commit */
export const UNKNOWN_COMMIT = "unknown";

/**
 * The commit the server is bundled from, which build-mcpb.ts writes into the bundle as
 * DESIGNIQ_BUILD_COMMIT and whereami names (src/domain/build.ts reads it): the first seven
 * hex digits of `git rev-parse HEAD` (always seven, so a shallow clone and a full one stamp
 * the same), "-dirty" after them when `git status` finds a tracked file changed or staged
 * (untracked files do not count), and UNKNOWN_COMMIT when git cannot say: no git to run, no
 * checkout (a tarball), or `app` not apps/local of the checkout it lies in (a tarball
 * unpacked inside another repository, whose commit is not the build's). It asks about the
 * checkout `app` lies in, whatever repository the caller's environment names: a git hook
 * exports GIT_DIR, GIT_INDEX_FILE and the like, and git runs without the variables its
 * `rev-parse --local-env-vars` lists, as githooks(5) advises. It never throws, so a build
 * without git succeeds. `git` names another binary (tests).
 */
export function buildStamp(opts: { readonly app?: string; readonly git?: string } = {}): string {
  const run = (env: NodeJS.ProcessEnv, args: readonly string[]): string | undefined => {
    const r = spawnSync(opts.git ?? "git", ["--no-optional-locks", ...args], {
      cwd: opts.app ?? APP,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    return r.status === 0 ? r.stdout : undefined;
  };
  const repoVars = new Set((run(process.env, ["rev-parse", "--local-env-vars"]) ?? "").split("\n"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !repoVars.has(k)));
  const git = (...args: string[]): string | undefined => run(env, args);
  const [prefix, head = ""] = (git("rev-parse", "--show-prefix", "HEAD") ?? "").split("\n");
  if (prefix !== "apps/local/" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(head)) return UNKNOWN_COMMIT;
  const status = git("status", "--porcelain", "--untracked-files=no");
  if (status === undefined) return UNKNOWN_COMMIT;
  return `${head.slice(0, 7)}${status.trim() === "" ? "" : "-dirty"}`;
}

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

/** a zip entry's file type in the upper half of its external attributes: a regular file */
const S_IFREG = 0o100000;

/** one file of a reproducible zip: its bytes and its Unix mode (0o644 or 0o755) */
export interface ZipEntry {
  readonly data: Uint8Array;
  readonly mode: number;
}

/**
 * A zip that the same entries give byte for byte: the names sorted, every entry with
 * the one `time` (see zipTime), made on Unix with a regular file's type and the given
 * mode, deflated at level 9, no folder entries and no comment. It reads the zip back
 * before it returns it, and throws when that does not give the entries.
 */
export function reproducibleZip(entries: ReadonlyMap<string, ZipEntry>, time: Date): Uint8Array {
  const names = [...entries.keys()].sort();
  const zippable: Zippable = {};
  for (const name of names) {
    const e = entries.get(name)!;
    // Unix ("made by" 3), a regular file's type and mode in the upper half of the external attributes
    zippable[name] = [e.data, { os: 3, attrs: (S_IFREG | e.mode) * 0x10000 }];
  }
  const zip = zipSync(zippable, { level: 9, mtime: time });
  const back = unzipSync(zip);
  if (
    JSON.stringify(Object.keys(back)) !== JSON.stringify(names) ||
    names.some((n) => !Buffer.from(back[n]!).equals(Buffer.from(entries.get(n)!.data)))
  ) {
    throw new Error("the zip does not read back as written");
  }
  return zip;
}

/**
 * The one time a reproducible zip stamps on its entries. Without SOURCE_DATE_EPOCH (or
 * with an empty one) it is 1980-01-01 00:00, the first time a zip can hold; with it, that
 * moment (seconds since 1970, the release job sets it to the tag commit's time) in UTC. A
 * zip stores a date and a time without a zone, which fflate takes from a Date's local
 * fields: the Date returned carries the UTC fields as its local ones, so every machine
 * writes the same bytes. A value that is no whole number of seconds between 1980 and 2099
 * (what a zip can hold) throws, and so does one this machine's zone has no local time for
 * (a daylight-saving gap, of an hour or of half of one): TZ=UTC builds it then.
 */
export function zipTime(sourceDateEpoch: string | undefined): Date {
  const raw = sourceDateEpoch?.trim() ?? "";
  if (raw === "") return new Date(1980, 0, 1, 0, 0, 0);
  const at = /^\d+$/.test(raw) ? new Date(Number(raw) * 1000) : undefined;
  const year = at?.getUTCFullYear() ?? Number.NaN;
  if (at === undefined || !(year >= 1980 && year <= 2099)) {
    throw new Error(
      `SOURCE_DATE_EPOCH=${JSON.stringify(raw)} is no time a zip can hold: whole seconds since 1970, between 1980 and 2099`,
    );
  }
  const local = new Date(
    year,
    at.getUTCMonth(),
    at.getUTCDate(),
    at.getUTCHours(),
    at.getUTCMinutes(),
    at.getUTCSeconds(),
  );
  // every field, the minutes too: a zone may skip half an hour (Australia/Lord_Howe)
  const kept = [
    local.getFullYear(),
    local.getMonth(),
    local.getDate(),
    local.getHours(),
    local.getMinutes(),
    local.getSeconds(),
  ];
  const wanted = [year, at.getUTCMonth(), at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()];
  if (kept.some((n, i) => n !== wanted[i])) {
    throw new Error(
      `SOURCE_DATE_EPOCH=${raw} (${at.toISOString()}) has no local time in this machine's zone: build with TZ=UTC`,
    );
  }
  return local;
}

/**
 * The .mcpb's archive of a staging folder: every file below it, each with mode 0644
 * (nothing in it is run but by node), in a reproducible zip stamped with `time`.
 */
export function packStage(stage: string, time: Date): Uint8Array {
  const entries = new Map<string, ZipEntry>();
  for (const name of filesBelow(stage)) entries.set(name, { data: readFileSync(join(stage, name)), mode: 0o644 });
  return reproducibleZip(entries, time);
}
