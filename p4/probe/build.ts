/**
 * The .mcpb of designIQ Probe: a small Claude Desktop extension that answers how
 * Claude Desktop treats the MCP-App views of a local stdio server (keys, remounts,
 * storage, display modes, messages, two server processes), before designIQ builds
 * on it. It installs next to Miragon Design (manifest name design-iq-local), never
 * over it: its own name, designiq-probe, and its own version.
 *
 *   cd apps/local && node probe/build.ts
 *
 * It writes, below apps/local/probe/dist (git-ignored, apps/local/.gitignore's dist/):
 *
 *   stage/manifest.json             manifest 0.3: `node ${__dirname}/server/index.js --kind mcpb`
 *   stage/server/index.js           probe/src/server.ts as one CommonJS file for Node 20 and later
 *   stage/server/package.json       {"type": "commonjs"}, whatever package.json sits above
 *   stage/server/views/view.html    the probe view (probe/src/view), its script inline
 *   stage/server/views/view-big.html  the same view with inert JavaScript, BIG_VIEW_BYTES in all
 *   designiq-probe.mcpb             the staging folder, its manifest validated by @anthropic-ai/mcpb
 *   designiq-probe.mcpb.sha256      `<sha256>  designiq-probe.mcpb`
 *
 * As apps/local/scripts/build-mcpb.ts: the manifest's tool list is what the built
 * bundle answers on tools/list without the app-only tools, the pack is reproducible
 * (packStage of build-files.ts: sorted entries, mode 0644, SOURCE_DATE_EPOCH's time or
 * 1980-01-01), and mcpb's own unpacker reads the packed file back before the hash is
 * written. The commit it is built from (buildStamp) reaches the server as
 * PROBE_BUILD_COMMIT, which its log names.
 *
 * A build script, not part of the server: it prints its report on stdout.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { unpackExtension, validateManifest } from "@anthropic-ai/mcpb";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "esbuild";

import { buildStamp, filesBelow, kb, packStage, writeChecksum, zipTime } from "../scripts/build-files.ts";
import { PROBE_NAME, PROBE_TITLE, PROBE_VERSION, VIEW_FILES } from "./src/names.ts";
import { BIG_VIEW_BYTES, inertBulk, viewHtml } from "./src/view/html.ts";

export const PROBE = fileURLToPath(new URL(".", import.meta.url));
export const DIST = join(PROBE, "dist");
export const STAGE = join(DIST, "stage");
export const SERVER_DIR = join(STAGE, "server");
export const VIEWS_DIR = join(SERVER_DIR, "views");
export const OUT = join(DIST, `${PROBE_NAME}.mcpb`);

const MCPB_VERSION = "2.1.2";
const MANIFEST_SCHEMA =
  "https://raw.githubusercontent.com/modelcontextprotocol/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json";

function fail(message: string): never {
  process.stderr.write(`probe build: ${message}\n`);
  process.exit(1);
}

const commit = buildStamp();

rmSync(DIST, { recursive: true, force: true });
mkdirSync(VIEWS_DIR, { recursive: true });

// ── 1. the view: its script, then the two pages ─────────────────────────────

const viewBuild = await build({
  entryPoints: [join(PROBE, "src/view/view.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  target: "es2020",
  minify: true,
  legalComments: "none",
  charset: "utf8",
  logLevel: "warning",
});
const script = viewBuild.outputFiles[0]?.text;
if (!script) fail("esbuild wrote no view script");
// no text check for eval here: minified, zod's JIT probe reads `let e=Function;new e("")`, which no search finds,
// and the code stays in the bundle anyway. What counts is that it never runs: jitless.ts switches it off, and the
// self-test mounts the view under a CSP without 'unsafe-eval' and fails on any violation.
const small = viewHtml({ script, variant: "small" });
const bulkBytes = BIG_VIEW_BYTES - Buffer.byteLength(viewHtml({ script, variant: "big", bulk: "x" }));
const big = viewHtml({ script, variant: "big", bulk: inertBulk(bulkBytes) });
writeFileSync(join(VIEWS_DIR, VIEW_FILES.small), small);
writeFileSync(join(VIEWS_DIR, VIEW_FILES.big), big);

// ── 2. the server ───────────────────────────────────────────────────────────

const serverBuild = await build({
  entryPoints: { index: join(PROBE, "src/server.ts") },
  outdir: SERVER_DIR,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    PROBE_BUILD_COMMIT: JSON.stringify(commit),
  },
  // as build-mcpb.ts: the defines' branches dropped, every module's init call kept (zod in a CommonJS bundle)
  minifySyntax: true,
  ignoreAnnotations: true,
  legalComments: "eof",
  logLevel: "warning",
});
if (serverBuild.errors.length > 0) fail("esbuild reported errors");
writeFileSync(join(SERVER_DIR, "package.json"), `${JSON.stringify({ type: "commonjs" })}\n`);

// ── 3. the tool list, from the built bundle itself ──────────────────────────

interface ListedTool {
  name: string;
  description?: string;
  _meta?: { ui?: { visibility?: string[] } };
}

/** the install dialog's line: the description after "designIQ Probe: ", its first sentence */
function manifestDescription(text: string): string {
  let flat = text.replace(/\s+/g, " ").trim();
  const lead = /^designIQ Probe: /.exec(flat);
  if (lead) flat = flat.slice(lead[0].length);
  const end = flat.search(/[.;](\s|$)/);
  const clause = end > 0 ? flat.slice(0, end) : flat;
  return clause.charAt(0).toUpperCase() + clause.slice(1);
}

async function listTools(): Promise<{ name: string; description: string }[]> {
  // HOME in a temp folder: the server's log of this run goes there, never into the stage
  const home = mkdtempSync(join(tmpdir(), "designiq-probe-build-"));
  const client = new Client({ name: "designiq-probe-build", version: PROBE_VERSION });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(SERVER_DIR, "index.js"), "--kind", "mcpb"],
        cwd: home,
        env: { HOME: home, USERPROFILE: home, DESIGNIQ_PROBE_DIR: join(home, "probe") },
        stderr: "ignore",
      }),
    );
    const { tools } = (await client.listTools()) as { tools: ListedTool[] };
    return tools
      .filter((t) => {
        const visibility = t._meta?.ui?.visibility;
        return !(Array.isArray(visibility) && visibility.includes("app") && !visibility.includes("model"));
      })
      .map((t) => ({ name: t.name, description: manifestDescription(t.description ?? t.name) }));
  } finally {
    await client.close().catch(() => undefined);
    rmSync(home, { recursive: true, force: true });
  }
}

const tools = await listTools();
const expectedTools = ["probe_open", "probe_open_big", "probe_state", "probe_report"];
if (JSON.stringify(tools.map((t) => t.name).sort()) !== JSON.stringify([...expectedTools].sort())) {
  fail(`the built server lists ${tools.map((t) => t.name).join(", ")}; expected ${expectedTools.join(", ")}`);
}

// ── 4. the manifest ─────────────────────────────────────────────────────────

const manifest = {
  $schema: MANIFEST_SCHEMA,
  manifest_version: "0.3",
  // its own id: installs next to Miragon Design (design-iq-local), never over it
  name: PROBE_NAME,
  display_name: PROBE_TITLE,
  version: PROBE_VERSION,
  description:
    "A test extension of designIQ: opens a small MCP-App view and a big one (about 3.4 MB) and logs how Claude " +
    "shows, remounts and reaches them.",
  long_description:
    "designIQ Probe answers, before designIQ builds on it, how Claude Desktop treats the MCP-App views of a local " +
    "server: what a view may store, what a chat reload or a scroll sends, which result fields reach a view, " +
    "display modes, messages and model context, and how many server processes serve one chat. It needs no folder " +
    "and reads no file of yours; it keeps its log in Application Support on macOS (the path is in probe_report).",
  author: { name: "Miragon", url: "https://miragon.io" },
  server: {
    type: "node",
    entry_point: "server/index.js",
    mcp_config: {
      command: "node",
      args: ["${__dirname}/server/index.js", "--kind", "mcpb"],
    },
  },
  tools,
  tools_generated: false,
  keywords: ["designiq", "probe", "mcp-apps", "test"],
  license: "MIT",
  // no user_config: no folder is asked at install time
  compatibility: {
    platforms: ["darwin", "win32", "linux"],
    runtimes: { node: ">=20.0.0" },
  },
};
writeFileSync(join(STAGE, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

// ── 5. what the staging folder holds, and nothing else ──────────────────────

const expected = [
  "manifest.json",
  "server/index.js",
  "server/package.json",
  `server/views/${VIEW_FILES.big}`,
  `server/views/${VIEW_FILES.small}`,
].sort();
const staged = filesBelow(STAGE);
if (JSON.stringify(staged) !== JSON.stringify(expected)) {
  fail(`the staging folder holds ${staged.join(", ")}; expected ${expected.join(", ")}`);
}

// ── 6. validate with the pinned mcpb package, pack reproducibly, read back ──

const mcpbRoot = resolve(dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/mcpb"))), "..");
const mcpbPkg = JSON.parse(readFileSync(join(mcpbRoot, "package.json"), "utf8")) as { version: string };
if (mcpbPkg.version !== MCPB_VERSION) fail(`@anthropic-ai/mcpb ${mcpbPkg.version}, expected ${MCPB_VERSION}`);
if (!validateManifest(join(STAGE, "manifest.json"))) fail("mcpb refused the manifest (its reasons are above)");

let time: Date;
let packed: Uint8Array;
try {
  time = zipTime(process.env.SOURCE_DATE_EPOCH);
  packed = packStage(STAGE, time);
} catch (e) {
  fail((e as Error).message);
}
writeFileSync(OUT, packed);

const readBack = mkdtempSync(join(tmpdir(), "designiq-probe-readback-"));
try {
  if (!(await unpackExtension({ mcpbPath: OUT, outputDir: readBack, silent: true }))) {
    fail(`mcpb could not unpack ${OUT}`);
  }
  const back = filesBelow(readBack);
  if (JSON.stringify(back) !== JSON.stringify(staged)) {
    fail(`the .mcpb unpacks to ${back.join(", ")}; the staging folder holds ${staged.join(", ")}`);
  }
  const differs = staged.filter((f) => !readFileSync(join(readBack, f)).equals(readFileSync(join(STAGE, f))));
  if (differs.length > 0) fail(`the .mcpb unpacks ${differs.join(", ")} with other bytes than staged`);
} finally {
  rmSync(readBack, { recursive: true, force: true });
}

const sha = writeChecksum(OUT, packed);

// ── report ──────────────────────────────────────────────────────────────────

const sizes = staged.map((f) => [f, statSync(join(STAGE, f)).size] as const);
const lines = [
  `${PROBE_NAME}.mcpb ${PROBE_VERSION} (${tools.length} tools in the manifest: ${tools.map((t) => t.name).join(", ")})`,
  ...sizes.map(([f, n]) => `  ${kb(n).padStart(10)}  ${f}`),
  `  view script ${Buffer.byteLength(script)} bytes, big view ${Buffer.byteLength(big)} bytes`,
  `  packed   ${packed.length} bytes (${kb(packed.length)})`,
  `  commit   ${commit}`,
  `  sha256   ${sha}`,
  `  ${relative(process.cwd(), OUT) || OUT}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
