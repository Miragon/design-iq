/**
 * The Claude Code plugin design-iq-local as a zip with its server bundled, for the
 * real-host tests before @miragon/design-iq-local is on npm: Claude Desktop installs
 * it with Customize > Plugins > Add > Upload plugin, Claude Code runs it unpacked
 * with `claude --plugin-dir <unpacked>/design-iq-local`.
 *
 *   pnpm --filter @miragon/design-iq-local build:mcpb          # the server, first
 *   pnpm --filter @miragon/design-iq-local build:plugin-zip
 *
 * It writes, below apps/local/dist (git-ignored):
 *
 *   design-iq-local-plugin.zip         one folder, design-iq-local/: plugin/ and server/
 *   design-iq-local-plugin.zip.sha256  its hash, `<sha256>  design-iq-local-plugin.zip`
 *
 * The server is the .mcpb's: index.js, engine-worker.js and package.json from
 * dist/mcpb/server, compared byte for byte with the packed .mcpb; the widgets stay
 * out, the plugin kind serves none. The build stops when dist/mcpb is missing, was
 * built for another version, or is older than apps/local/src.
 *
 * The plugin's files are plugin/'s, but for the lines that name the npx start, which
 * the copies say anew (the sources stay as they are): .mcp.json starts
 * `node ${CLAUDE_PLUGIN_ROOT}/server/index.js --kind plugin` (the same server name, so
 * the tool prefix stays), plugin.json asks for Node 20 without npx, and the skill's
 * prerequisite names node for the server and the hook alike. A line it rewrites that
 * the source no longer holds stops the build (drift), and so does an npx left in a
 * copy. The zip is reproducible: sorted entries, one fixed time, normalized modes.
 *
 * This is a build script, not part of the server: it prints its report on stdout.
 */
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { unzipSync, type Zippable, zipSync } from "fflate";

import {
  APP,
  DIST,
  filesBelow,
  kb,
  MCPB_BUNDLE,
  MCPB_SERVER,
  MCPB_STAGE,
  newest,
  pkg,
  SERVER_FILES,
  writeChecksum,
} from "./build-files.ts";

const PLUGIN = join(APP, "plugin");
const SRC = join(APP, "src");
const OUT = join(DIST, "design-iq-local-plugin.zip");
const ZIP_NAME = basename(OUT);
/** the one top-level folder: unpacked, it is the folder `claude --plugin-dir` takes */
const TOP = "design-iq-local";
/** plugin/ as the zip expects it; a file added there needs a decision here */
const PLUGIN_FILES = [
  ".claude-plugin/plugin.json",
  ".mcp.json",
  "hooks/guard.mjs",
  "hooks/hooks.json",
  "skills/designiq-local/SKILL.md",
];
/** the zip's one time, as local fields (a zip stores no zone): the same bytes in every zone */
const ZIP_TIME = new Date(1980, 0, 1, 0, 0, 0);
const S_IFREG = 0o100000;

function fail(message: string): never {
  process.stderr.write(`build:plugin-zip: ${message}\n`);
  process.exit(1);
}

const rebuild = "pnpm --filter @miragon/design-iq-local build:mcpb builds it";

// ── 1. the server the .mcpb build wrote ─────────────────────────────────────

const missing = ["manifest.json", ...SERVER_FILES.map((f) => `server/${f}`)].filter(
  (f) => !existsSync(join(MCPB_STAGE, f)),
);
if (missing.length > 0) fail(`dist/mcpb lacks ${missing.join(", ")}: the zip ships the .mcpb's server; ${rebuild}`);
const built = (JSON.parse(readFileSync(join(MCPB_STAGE, "manifest.json"), "utf8")) as { version?: string }).version;
if (built !== pkg.version)
  fail(`dist/mcpb was built for ${built ?? "no version"}, the package is ${pkg.version}; ${rebuild}`);
const oldestServer = Math.min(...SERVER_FILES.map((f) => statSync(join(MCPB_SERVER, f)).mtimeMs));
if (newest(SRC) > oldestServer) fail(`apps/local/src changed after dist/mcpb was built; ${rebuild} again`);
if (!existsSync(MCPB_BUNDLE)) fail(`no ${basename(MCPB_BUNDLE)} next to dist/mcpb; ${rebuild}`);

const server = Object.fromEntries(SERVER_FILES.map((f) => [f, readFileSync(join(MCPB_SERVER, f))]));
const inBundle = unzipSync(readFileSync(MCPB_BUNDLE), {
  filter: (entry) => SERVER_FILES.some((f) => entry.name === `server/${f}`),
});
for (const f of SERVER_FILES) {
  const packed = inBundle[`server/${f}`];
  if (!packed || !Buffer.from(packed).equals(server[f]!)) {
    fail(`dist/mcpb/server/${f} is not the one in ${basename(MCPB_BUNDLE)}; ${rebuild} again`);
  }
}

// ── 2. plugin/, its npx start said anew ─────────────────────────────────────

const sources = filesBelow(PLUGIN);
if (JSON.stringify(sources) !== JSON.stringify(PLUGIN_FILES)) {
  fail(
    `plugin/ holds ${sources.join(", ")}; the zip expects ${PLUGIN_FILES.join(", ")}. ` +
      "Decide in scripts/build-plugin-zip.ts whether the zip ships a new file and whether it names npx",
  );
}
const source = (path: string): string => readFileSync(join(PLUGIN, path), "utf8");

/** `text` with each `from` replaced; a `from` it does not hold exactly once stops the build */
function rewrite(path: string, text: string, edits: ReadonlyArray<readonly [from: string, to: string]>): string {
  let out = text;
  for (const [from, to] of edits) {
    const count = out.split(from).length - 1;
    if (count !== 1) {
      const line = JSON.stringify(from.split("\n")[0]);
      fail(
        `drift: plugin/${path} ${count === 0 ? `no longer holds ${line}` : `holds ${line} ${count} times`}, ` +
          "a line the zip's copy rewrites. Update the rewrite in scripts/build-plugin-zip.ts to the source",
      );
    }
    out = out.replace(from, () => to);
  }
  return out;
}

const major = pkg.version.split(".")[0];
const npxPackage = `${pkg.name}@${major}`;

const MCP_JSON = {
  mcpServers: {
    "designiq-local": { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server/index.js", "--kind", "plugin"] },
  },
};
const mcpJson = rewrite(".mcp.json", source(".mcp.json"), [
  ['"command": "npx"', '"command": "node"'],
  [
    `"args": ["-y", "${npxPackage}", "--kind", "plugin"]`,
    '"args": ["${CLAUDE_PLUGIN_ROOT}/server/index.js", "--kind", "plugin"]',
  ],
]);
if (JSON.stringify(JSON.parse(mcpJson)) !== JSON.stringify(MCP_JSON)) {
  fail(
    `drift: plugin/.mcp.json holds more than the one npx start; the copy would be ${JSON.stringify(JSON.parse(mcpJson))}`,
  );
}

const pluginJson = rewrite(".claude-plugin/plugin.json", source(".claude-plugin/plugin.json"), [
  ["Needs Node 20 or later with npx.", "Needs Node 20 or later."],
]);
{
  const { description: _from, ...was } = JSON.parse(source(".claude-plugin/plugin.json")) as Record<string, unknown>;
  const { description: _to, ...is } = JSON.parse(pluginJson) as Record<string, unknown>;
  if (JSON.stringify(was) !== JSON.stringify(is)) fail("the rewrite of plugin.json changed more than its description");
}

const skill = rewrite("skills/designiq-local/SKILL.md", source("skills/designiq-local/SKILL.md"), [
  ["## Before you start: Node 20 and npx\n", "## Before you start: Node 20\n"],
  [
    `- The server starts with \`npx -y ${npxPackage} --kind plugin\` and the guard hook <!-- x-release-please-major -->\n` +
      "  with `node`. Both need Node 20 or later, with `npx` on the `PATH` of every terminal, IDE and\n" +
      "  Desktop Code tab session.\n",
    "- The server (`server/index.js`, bundled in this plugin) and the guard hook both start with\n" +
      "  `node`, which needs to be Node 20 or later on the `PATH` of every terminal, IDE and Desktop\n" +
      "  Code tab session.\n",
  ],
]);

const rewritten = {
  ".mcp.json": mcpJson,
  ".claude-plugin/plugin.json": pluginJson,
  "skills/designiq-local/SKILL.md": skill,
};
for (const [path, text] of Object.entries(rewritten)) {
  if (/\bnpx\b/.test(text))
    fail(`drift: the zip's ${path} still names npx; rewrite that line in scripts/build-plugin-zip.ts`);
  if (text.includes("x-release-please")) fail(`the zip's ${path} keeps a release-please marker`);
}

// ── 3. the zip: sorted entries, one time, normalized modes ──────────────────

const mode = (file: string): number => (statSync(file).mode & 0o100 ? 0o755 : 0o644);
const entries = new Map<string, { data: Uint8Array; mode: number }>();
for (const path of PLUGIN_FILES) {
  const text = (rewritten as Record<string, string>)[path];
  entries.set(`${TOP}/${path}`, {
    data: text === undefined ? readFileSync(join(PLUGIN, path)) : Buffer.from(text, "utf8"),
    mode: mode(join(PLUGIN, path)),
  });
}
for (const f of SERVER_FILES) entries.set(`${TOP}/server/${f}`, { data: server[f]!, mode: mode(join(MCPB_SERVER, f)) });

const names = [...entries.keys()].sort();
if (names.some((n) => n.startsWith(`${TOP}/bin/`))) fail("a top-level bin/: Chat and Cowork refuse a plugin with one");
const zippable: Zippable = {};
for (const name of names) {
  const e = entries.get(name)!;
  // Unix ("made by" 3), a regular file's type and mode in the upper half of the external attributes
  zippable[name] = [e.data, { os: 3, attrs: (S_IFREG | e.mode) * 0x10000 }];
}

rmSync(OUT, { force: true });
rmSync(`${OUT}.sha256`, { force: true });
const zip = zipSync(zippable, { level: 9, mtime: ZIP_TIME });
const back = unzipSync(zip);
if (
  JSON.stringify(Object.keys(back)) !== JSON.stringify(names) ||
  names.some((n) => !Buffer.from(back[n]!).equals(entries.get(n)!.data))
) {
  fail("the zip does not read back as written");
}
writeFileSync(OUT, zip);
const sha = writeChecksum(OUT, zip);

// ── report ──────────────────────────────────────────────────────────────────

const unpacked = names.reduce((sum, n) => sum + entries.get(n)!.data.length, 0);
const lines = [
  `${ZIP_NAME} ${pkg.version} (the server of ${basename(MCPB_BUNDLE)}, started with node)`,
  ...names.map((n) => `  ${kb(entries.get(n)!.data.length).padStart(10)}  ${n}`),
  `  unpacked ${unpacked} bytes (${kb(unpacked)})`,
  `  packed   ${zip.length} bytes (${kb(zip.length)})`,
  `  sha256   ${sha}`,
  `  ${relative(process.cwd(), OUT) || OUT}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
