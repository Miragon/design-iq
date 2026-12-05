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
 *   mcpb/icon.png, icon-*.png     the icon at 512, 64, 128 and 256 pixels, from apps/local/assets
 *   mcpb/server/index.js          src/server.ts as one CommonJS file for Node 20 and later
 *   mcpb/server/engine-worker.js  the BPMN engine's worker thread, its own entry
 *   mcpb/server/package.json      {"type": "commonjs"}, whatever package.json sits above
 *   mcpb/server/widgets/*.html    the seven MCP-App widgets, copied from apps/web/dist
 *   design-iq-local.mcpb          the staging folder, its manifest validated by @anthropic-ai/mcpb
 *   design-iq-local.mcpb.sha256   its hash, `<sha256>  design-iq-local.mcpb`
 *
 * The pack is reproducible (packStage in build-files.ts): sorted entries, mode 0644, one
 * time, SOURCE_DATE_EPOCH's (the release job sets the tag commit's) or 1980-01-01 00:00,
 * so one tag gives one sha256. mcpb's packExtension stamps the current time and the
 * disk's modes instead; its unpackExtension reads the packed file back before the hash
 * is written.
 *
 * build-plugin-zip.ts ships the three files of mcpb/server in the plugin zip too.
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
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { unpackExtension, validateManifest } from "@anthropic-ai/mcpb";
import { WIDGET_FILES } from "@designiq/mcp-kit/widgets";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "esbuild";

import {
  APP,
  filesBelow,
  kb,
  MCPB_BUNDLE as OUT,
  MCPB_SERVER as SERVER_DIR,
  MCPB_STAGE as STAGE,
  newest,
  packStage,
  pkg,
  SERVER_FILES,
  writeChecksum,
  zipTime,
} from "./build-files.ts";
import { ICON_DIR, ICON_FILES } from "./icon.ts";

const WIDGETS_DIR = join(SERVER_DIR, "widgets");
const BUNDLE_NAME = basename(OUT);
const WEB_DIST = resolve(APP, "../web/dist");
const WEB_WIDGET_SOURCES = resolve(APP, "../web/src/mcp-app");
const BOOT_MARKER = '"__DESIGNIQ_BOOT__"';
const WORKER_FILE = "engine-worker.js";
const MCPB_VERSION = "2.1.2";
const MANIFEST_SCHEMA =
  "https://raw.githubusercontent.com/modelcontextprotocol/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json";
/** the docs page: the install dialog's homepage and documentation link */
const DOCS_PAGE = "https://miragon.github.io/design-iq/designiq-local";
/** where users get help (decision D11): the repository's issues */
const SUPPORT = "https://github.com/Miragon/design-iq/issues";

function fail(message: string): never {
  process.stderr.write(`build:mcpb: ${message}\n`);
  process.exit(1);
}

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

// the icon (scripts/icon.ts), committed in apps/local/assets
const noIcon = ICON_FILES.filter((i) => !existsSync(join(ICON_DIR, i.file))).map((i) => i.file);
if (noIcon.length > 0) {
  fail(`apps/local/assets lacks ${noIcon.join(", ")}: pnpm --filter @miragon/design-iq-local build:icon writes them`);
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
        // os.homedir() reads USERPROFILE on Windows: the build's server keeps its state in the temp folder there too
        env: { HOME: keyDir, USERPROFILE: keyDir },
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

/**
 * What Claude Desktop's extension page says about designIQ local, for its users: what
 * it does, where the models live, no network, the hard rule in plain words, where the
 * modelers show (docs/designiq-local.md says the same at more length).
 */
const LONG_DESCRIPTION = [
  "designIQ local lets Claude work with the models on your computer: BPMN processes, DMN decisions, Wardley " +
    "Maps, Team Topologies, Event Storming boards, Context Maps, Value Chains and Markdown documents. Claude " +
    "lists, explains and validates them, and edits processes, Wardley Maps, Event Storming boards and documents. " +
    "Every notation but Markdown opens in a designIQ modeler, where you edit the model yourself.",
  "Your models are files in a folder with a designiq.yml. designIQ local uses the folder of your session, a " +
    "recent designIQ folder or a folder you name. When there is none, Claude offers to set up your designIQ " +
    "workspace, ~/designIQ in your home folder (%USERPROFILE%\\designIQ on Windows), and does so once you say " +
    "yes. Nothing is asked at install time.",
  "designIQ local makes no network calls and needs no account, login or git. It never hands Claude a model " +
    "file's whole text: Claude sees an outline (names, steps, connections), and when it asks, one section of a " +
    "document or the lines of one element of a Wardley Map or Event Storming board. It changes a model through " +
    "edits designIQ applies, while a modeler loads and saves the file itself.",
  "The modelers show in Claude Desktop's Code tab, in the classic chat and in an incognito chat; in a new chat " +
    "perhaps only after your next message. Reports say they do not show in some unified Chat or Cowork sessions, " +
    "where the tools still work. On Windows designIQ local is a preview: designIQ's CI runs the tools' tests on " +
    "Windows, and the modelers there are not checked yet. Ask Claude to call whereami to see what designIQ local " +
    "sees.",
].join("\n\n");

const manifest = {
  $schema: MANIFEST_SCHEMA,
  manifest_version: "0.3",
  // the id a reinstall replaces by: never changes
  name: "design-iq-local",
  display_name: "designIQ local",
  version: pkg.version,
  description:
    "designIQ on a content repository on your computer: the modelers for BPMN, DMN, Wardley Maps, Team " +
    "Topologies, Event Storming, Context Maps and Value Chains, outlines, semantic edits and validation.",
  long_description: LONG_DESCRIPTION,
  author: { name: "Miragon", url: "https://miragon.io" },
  repository: { type: "git", url: "https://github.com/Miragon/design-iq" },
  homepage: DOCS_PAGE,
  documentation: DOCS_PAGE,
  support: SUPPORT,
  // derived from the Miragon app icon until the brand owners provide a designIQ icon (scripts/icon.ts, D10)
  icon: "icon.png",
  icons: ICON_FILES.filter((i) => i.file !== "icon.png").map((i) => ({ src: i.file, size: `${i.size}x${i.size}` })),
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
    "process-modeling",
    "local",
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
  // no claude_desktop floor (D9): Desktop's versions were renumbered, and a wrong floor blocks installs;
  // no user_config: no folder is asked at install time
  compatibility: {
    // win32, a preview: the tools' tests run on windows-latest (local-windows in validate.yml, advisory), which is
    // all Windows is claimed for; the modelers on Windows are not checked yet (docs/designiq-local.md#windows)
    platforms: ["darwin", "win32", "linux"],
    runtimes: { node: ">=20.0.0" },
  },
};
writeFileSync(join(STAGE, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
for (const { file } of ICON_FILES) copyFileSync(join(ICON_DIR, file), join(STAGE, file));

// ── 5. what the staging folder holds, and nothing else ──────────────────────

const expected = [
  "manifest.json",
  ...ICON_FILES.map((i) => i.file),
  ...SERVER_FILES.map((f) => `server/${f}`),
  ...WIDGET_FILES.map((f) => `server/widgets/${f}`),
].sort();
const staged = filesBelow(STAGE);
if (JSON.stringify(staged) !== JSON.stringify(expected)) {
  fail(`the staging folder holds ${staged.join(", ")}; expected ${expected.join(", ")}`);
}

// ── 6. validate with the pinned mcpb package, pack reproducibly, read back ──

const mcpbRoot = resolve(dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/mcpb"))), "..");
const mcpbPkg = JSON.parse(readFileSync(join(mcpbRoot, "package.json"), "utf8")) as { version: string };
if (mcpbPkg.version !== MCPB_VERSION) fail(`@anthropic-ai/mcpb ${mcpbPkg.version}, expected ${MCPB_VERSION}`);
// the CLI's validate, called in this process (the CLI would be a child process): the 0.3 schema
// and the icon; a refusal prints its reasons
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

// read back the way Claude Desktop's installer does: mcpb's own unpacker, the staging folder's files
const readBack = mkdtempSync(join(tmpdir(), "designiq-mcpb-readback-"));
try {
  if (!(await unpackExtension({ mcpbPath: OUT, outputDir: readBack, silent: true }))) {
    fail(`mcpb could not unpack ${BUNDLE_NAME}`);
  }
  const back = filesBelow(readBack);
  if (JSON.stringify(back) !== JSON.stringify(staged)) {
    fail(`${BUNDLE_NAME} unpacks to ${back.join(", ")}; the staging folder holds ${staged.join(", ")}`);
  }
  const differs = staged.filter((f) => !readFileSync(join(readBack, f)).equals(readFileSync(join(STAGE, f))));
  if (differs.length > 0) fail(`${BUNDLE_NAME} unpacks ${differs.join(", ")} with other bytes than staged`);
} finally {
  rmSync(readBack, { recursive: true, force: true });
}

const sha = writeChecksum(OUT, packed);

// ── report ──────────────────────────────────────────────────────────────────

/** a zip time as the entries hold it: the Date's local fields */
const dosTime = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ` +
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;

const sizes = staged.map((f) => [f, statSync(join(STAGE, f)).size] as const);
const unpacked = sizes.reduce((sum, [, n]) => sum + n, 0);
const lines = [
  `${BUNDLE_NAME} ${pkg.version} (${tools.length} tools in the manifest)`,
  ...sizes.map(([f, n]) => `  ${kb(n).padStart(10)}  ${f}`),
  `  unpacked ${unpacked} bytes (${kb(unpacked)})`,
  `  packed   ${packed.length} bytes (${kb(packed.length)})`,
  `  time     ${dosTime(time)} on every entry (${process.env.SOURCE_DATE_EPOCH?.trim() ? `SOURCE_DATE_EPOCH ${process.env.SOURCE_DATE_EPOCH.trim()}` : "SOURCE_DATE_EPOCH unset"})`,
  `  sha256   ${sha}`,
  `  ${relative(process.cwd(), OUT) || OUT}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
