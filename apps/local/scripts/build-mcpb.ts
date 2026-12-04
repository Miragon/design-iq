/**
 * The .mcpb of designIQ local (ADR 0010, design notes "Distribution"): a desktop
 * extension for Claude Desktop that runs in Claude's own Node, so a user needs no
 * Node of their own.
 *
 *   pnpm --filter @designiq/web build            # the seven widgets, first
 *   pnpm --filter @miragon/design-iq-local build:mcpb
 *
 * It writes, below apps/local/dist (git-ignored):
 *
 *   mcpb/manifest.json            manifest 0.3: `node ${__dirname}/server/index.js --kind mcpb`
 *   mcpb/server/index.js          src/server.ts as one CommonJS file for Node 20 and later
 *   mcpb/server/engine-worker.js  the BPMN engine's worker thread, its own entry
 *   mcpb/server/package.json      {"type": "commonjs"}, whatever package.json sits above
 *   mcpb/server/widgets/*.html    the seven MCP-App widgets, copied from apps/web/dist
 *   design-iq-local.mcpb          the staging folder, validated and packed by @anthropic-ai/mcpb
 *   design-iq-local.mcpb.sha256   its hash, `<sha256>  design-iq-local.mcpb`
 *
 * process.env.NODE_ENV is "production" in the bundle, so @designiq/decisions carries
 * inferno's production build, which prints nothing on stdout (stdout is the
 * protocol). The worker's file name reaches the server as a build-time constant
 * (DESIGNIQ_BUNDLED_ENGINE_WORKER, read in src/server.ts), which hands it to the
 * engine's workerUrl option. The manifest's tool list is what the built bundle
 * answers on tools/list, without the app-only tools.
 *
 * This is a build script, not part of the server: it prints its report on stdout.
 * `pnpm build` does not run it, because it needs apps/web's build output.
 */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { packExtension, validateManifest } from "@anthropic-ai/mcpb";
import { WIDGET_FILES } from "@designiq/mcp-kit/widgets";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "esbuild";

const APP = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(APP, "dist");
const STAGE = join(DIST, "mcpb");
const SERVER_DIR = join(STAGE, "server");
const WIDGETS_DIR = join(SERVER_DIR, "widgets");
const BUNDLE_NAME = "design-iq-local.mcpb";
const OUT = join(DIST, BUNDLE_NAME);
const WEB_DIST = resolve(APP, "../web/dist");
const WEB_WIDGET_SOURCES = resolve(APP, "../web/src/mcp-app");
const BOOT_MARKER = '"__DESIGNIQ_BOOT__"';
const WORKER_FILE = "engine-worker.js";
const MCPB_VERSION = "2.1.2";
const MANIFEST_SCHEMA =
  "https://raw.githubusercontent.com/modelcontextprotocol/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json";

const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { version: string };

function fail(message: string): never {
  process.stderr.write(`build:mcpb: ${message}\n`);
  process.exit(1);
}

/** every file below `dir`, relative to it, with forward slashes */
function filesBelow(dir: string): string[] {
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

const newest = (dir: string): number =>
  existsSync(dir) ? Math.max(0, ...filesBelow(dir).map((f) => statSync(join(dir, f)).mtimeMs)) : 0;

// ── 1. the widgets apps/web built ───────────────────────────────────────────

const missing = WIDGET_FILES.filter((f) => !existsSync(join(WEB_DIST, f)));
if (missing.length > 0) {
  fail(
    `apps/web/dist lacks ${missing.join(", ")}. Build apps/web first: pnpm --filter @designiq/web build ` +
      "(the .mcpb ships the seven MCP-App widgets it writes)",
  );
}
const unmarked = WIDGET_FILES.filter((f) => !readFileSync(join(WEB_DIST, f), "utf8").includes(BOOT_MARKER));
if (unmarked.length > 0) {
  fail(
    `${unmarked.join(", ")} in apps/web/dist carry no ${BOOT_MARKER} marker, so the server could not hand them ` +
      "their boot. Build apps/web again: pnpm --filter @designiq/web build",
  );
}
const oldestWidget = Math.min(...WIDGET_FILES.map((f) => statSync(join(WEB_DIST, f)).mtimeMs));
if (newest(WEB_WIDGET_SOURCES) > oldestWidget) {
  process.stderr.write(
    "build:mcpb: warning: apps/web/src/mcp-app changed after apps/web/dist was built; " +
      "pnpm --filter @designiq/web build brings the widgets up to date\n",
  );
}

// ── 2. the bundle: the server and the BPMN worker as two entries ────────────

/** the worker next to @designiq/model-engines' engine (bpmn/engine.ts loads it by URL) */
const workerSource = fileURLToPath(
  new URL("./bpmn/engine-worker.ts", import.meta.resolve("@designiq/model-engines/node")),
);
if (!existsSync(workerSource)) fail(`the BPMN engine's worker is not at ${workerSource}`);

rmSync(STAGE, { recursive: true, force: true });
rmSync(OUT, { force: true });
rmSync(`${OUT}.sha256`, { force: true });
mkdirSync(WIDGETS_DIR, { recursive: true });

const result = await build({
  entryPoints: { index: join(APP, "src/server.ts"), "engine-worker": workerSource },
  outdir: SERVER_DIR,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    DESIGNIQ_BUNDLED_ENGINE_WORKER: JSON.stringify(WORKER_FILE),
    // CommonJS has no import.meta: the engine resolves its default worker URL from it at load
    "import.meta.url": "__designiq_import_meta_url",
  },
  banner: { js: 'var __designiq_import_meta_url = require("node:url").pathToFileURL(__filename).href;' },
  // drops the branches the defines decide, inferno's development build among them
  minifySyntax: true,
  // The lazy imports (of @designiq/decisions here and in the validator, of bpmn-cli's
  // own chunks) make esbuild wrap the modules they share, zod among them, in init
  // functions in one bundle. With the packages' "sideEffects": false
  // honoured, esbuild dropped the init call before the MCP SDK's first schema, and
  // the bundle died at load ("ZodLazy is not a constructor"). Every import keeps
  // its init call this way, at the cost of the tree shaking those hints allow.
  ignoreAnnotations: true,
  legalComments: "eof",
  logLevel: "warning",
  metafile: true,
});
if (result.errors.length > 0) fail("esbuild reported errors");
// a package.json with "type": "module" above the unpacked extension must not make it ESM
writeFileSync(join(SERVER_DIR, "package.json"), `${JSON.stringify({ type: "commonjs" })}\n`);
for (const f of WIDGET_FILES) copyFileSync(join(WEB_DIST, f), join(WIDGETS_DIR, f));

// ── 3. the tool list, from the built bundle itself ──────────────────────────

interface ListedTool {
  name: string;
  description?: string;
  _meta?: { ui?: { visibility?: string[] } };
}

/**
 * A tool description as the install dialog shows it: the first clause after the
 * "designIQ …:" lead (which is there for hosts that search their tools), without
 * parentheses, capitalized, at most 200 characters.
 */
function manifestDescription(text: string): string {
  let flat = text
    .replace(/\s*\([^()]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const lead = /^designIQ[^:]{0,40}: /.exec(flat);
  if (lead) flat = flat.slice(lead[0].length);
  const end = flat.search(/[.:;](\s|$)/);
  let clause = end > 0 ? flat.slice(0, end) : flat;
  if (clause.length > 200) clause = `${clause.slice(0, 199).trimEnd()}…`;
  return clause.charAt(0).toUpperCase() + clause.slice(1);
}

async function listTools(): Promise<{ name: string; description: string }[]> {
  // the key file goes to a temp folder: in the staging folder it would be packed
  const keyDir = mkdtempSync(join(tmpdir(), "designiq-mcpb-build-"));
  const client = new Client({ name: "design-iq-local-build", version: pkg.version });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(SERVER_DIR, "index.js"), "--kind", "mcpb", "--key-dir", keyDir],
        cwd: keyDir,
        env: { HOME: keyDir },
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
    rmSync(keyDir, { recursive: true, force: true });
  }
}

const tools = await listTools();
if (tools.length === 0) fail("the built server listed no tools");

// ── 4. the manifest (0.3, spike 3's shape) ──────────────────────────────────

const manifest = {
  $schema: MANIFEST_SCHEMA,
  manifest_version: "0.3",
  name: "design-iq-local",
  display_name: "designIQ local",
  version: pkg.version,
  description:
    "designIQ on a content repository on your computer: the modelers for BPMN, DMN, Wardley Maps, Team " +
    "Topologies, Event Storming, Context Maps and Value Chains, outlines, semantic edits and validation.",
  long_description:
    "designIQ local works on a folder with a designiq.yml, without login, git or live sync. No folder is asked at " +
    "install time: the server takes the folder of the session (MCP roots), or Claude asks you and passes it with " +
    "use_folder. Claude reads a model as an outline and changes it through semantic edits; the model files never " +
    "pass through the conversation whole. The modelers open in the conversation and save straight into the file; " +
    "their calls need a key that only the modeler holds. whereami shows what the server sees, paths and names only.",
  author: { name: "Miragon", url: "https://miragon.io" },
  homepage: "https://github.com/Miragon/design-iq/tree/main/apps/local",
  repository: { type: "git", url: "https://github.com/Miragon/design-iq" },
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
  keywords: [
    "designiq",
    "modeling",
    "bpmn",
    "dmn",
    "wardley-maps",
    "team-topologies",
    "event-storming",
    "context-maps",
    "value-chains",
    "mcp-apps",
  ],
  license: "MIT",
  compatibility: {
    platforms: ["darwin", "linux"],
    runtimes: { node: ">=20.0.0" },
  },
};
writeFileSync(join(STAGE, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

// ── 5. what the staging folder holds, and nothing else ──────────────────────

const expected = [
  "manifest.json",
  "server/engine-worker.js",
  "server/index.js",
  "server/package.json",
  ...WIDGET_FILES.map((f) => `server/widgets/${f}`),
].sort();
const staged = filesBelow(STAGE);
if (JSON.stringify(staged) !== JSON.stringify(expected)) {
  fail(`the staging folder holds ${staged.join(", ")}; expected ${expected.join(", ")}`);
}

// ── 6. validate and pack with the pinned mcpb package ───────────────────────

const mcpbRoot = resolve(dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/mcpb"))), "..");
const mcpbPkg = JSON.parse(readFileSync(join(mcpbRoot, "package.json"), "utf8")) as { version: string };
if (mcpbPkg.version !== MCPB_VERSION) fail(`@anthropic-ai/mcpb ${mcpbPkg.version}, expected ${MCPB_VERSION}`);
// the CLI's validate and pack, called in this process (the CLI would be a child process); a refusal
// prints its reasons, pack checks the manifest against the 0.3 schema once more
if (!validateManifest(join(STAGE, "manifest.json"))) fail("mcpb refused the manifest (its reasons are above)");
if (!(await packExtension({ extensionPath: STAGE, outputPath: OUT, silent: true }))) {
  fail("mcpb could not pack the staging folder");
}

const packed = readFileSync(OUT);
const sha = createHash("sha256").update(packed).digest("hex");
writeFileSync(`${OUT}.sha256`, `${sha}  ${BUNDLE_NAME}\n`);

// ── report ──────────────────────────────────────────────────────────────────

const sizes = staged.map((f) => [f, statSync(join(STAGE, f)).size] as const);
const unpacked = sizes.reduce((sum, [, n]) => sum + n, 0);
const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`;
const lines = [
  `${BUNDLE_NAME} ${pkg.version} (${tools.length} tools in the manifest)`,
  ...sizes.map(([f, n]) => `  ${kb(n).padStart(10)}  ${f}`),
  `  unpacked ${unpacked} bytes (${kb(unpacked)})`,
  `  packed   ${packed.length} bytes (${kb(packed.length)})`,
  `  sha256   ${sha}`,
  `  ${relative(process.cwd(), OUT) || OUT}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
