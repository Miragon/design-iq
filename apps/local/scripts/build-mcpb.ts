/**
 * The .mcpb of designIQ local (ADR 0010, design notes "Distribution"): a desktop
 * extension for Claude Desktop that runs in Claude's own Node, so a user needs no
 * Node of their own.
 *
 *   pnpm --filter @designiq/web build            # the modeler widget, first
 *   pnpm --filter @miragon/design-iq-local build:mcpb
 *
 * It writes, below apps/local/dist (git-ignored):
 *
 *   mcpb/manifest.json            manifest 0.3: `node ${__dirname}/server/index.js --kind mcpb`
 *   mcpb/icon.png, icon-*.png     the icon at 512, 64, 128 and 256 pixels, from apps/local/assets
 *   mcpb/server/index.js          src/server.ts as one CommonJS file for Node 20 and later
 *   mcpb/server/engine-worker.js  the BPMN engine's worker thread, its own entry
 *   mcpb/server/change-worker.js  the change worker: the registered engines and their gate, its own entry
 *   mcpb/server/package.json      {"type": "commonjs"}, whatever package.json sits above
 *   mcpb/server/widgets/mcp-app-local.html  the modeler widget (LOCAL_WIDGET), every modeler in one
 *                                 MCP-App page, copied from apps/web/dist; at or above its budget the build fails
 *   miragon-design.mcpb           the staging folder, its manifest validated by @anthropic-ai/mcpb
 *   miragon-design.mcpb.sha256    its hash, `<sha256>  miragon-design.mcpb`
 *
 * The pack is reproducible (packStage in build-files.ts): sorted entries, mode 0644, one
 * time, SOURCE_DATE_EPOCH's (the release job sets the tag commit's) or 1980-01-01 00:00,
 * so one tag gives one sha256. mcpb's packExtension stamps the current time and the
 * disk's modes instead; its unpackExtension reads the packed file back before the hash
 * is written.
 *
 * build-plugin-zip.ts ships the four files of mcpb/server in the plugin zip too.
 *
 * process.env.NODE_ENV is "production" in the bundle, so @designiq/decisions carries
 * inferno's production build, which prints nothing on stdout (stdout is the
 * protocol). Each worker's file name reaches the server as a build-time constant
 * (DESIGNIQ_BUNDLED_ENGINE_WORKER and DESIGNIQ_BUNDLED_CHANGE_WORKER, read in
 * src/server.ts), which hands it to its runner's workerUrl option (BpmnEngine,
 * WorkerRunner). The commit the bundle is built from reaches it the same way
 * (DESIGNIQ_BUILD_COMMIT, buildStamp in build-files.ts: seven hex digits, "-dirty" when a
 * tracked file had changes, "unknown" with no git checkout of designIQ), and whereami names
 * it, so two builds of one version can be told apart; run from source the server has none
 * and says so.
 * The manifest's tool list is what the built bundle answers on tools/list, without the
 * app-only tools. Each server file keeps the legal comments of the code it bundles at its
 * end (legalComments "eof"), and carries the licence files of each npm package it bundles
 * as one more (noticePlugin, scripts/notices.ts). The build fails when a file bundles a
 * package without its notice, or one that ships no licence file and is not named in
 * WITHOUT_LICENCE_FILE (it warns about a stale name there); and, checked by their own
 * lines, when a file that bundles kit/manhattan.ts of the kit (@miragon/modeler-operations),
 * a port of diagram-js's routes, lacks diagram-js's MIT notice in that file's own comment,
 * which the kit's build keeps (moddle's licence has the same copyright line), or one that
 * bundles path-intersection lacks its MIT licence and its NOTICE (code derived from Snap.svg,
 * Apache-2.0).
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
import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build, type Plugin } from "esbuild";

import { NO_COMMIT_WHY } from "../src/domain/build.ts";
import { SERVER_TITLE } from "../src/domain/names.ts";
import { bootLiteral } from "../src/mcp/widgets.ts";
import {
  APP,
  buildStamp,
  filesBelow,
  kb,
  MCPB_BUNDLE as OUT,
  MCPB_SERVER as SERVER_DIR,
  MCPB_STAGE as STAGE,
  newest,
  packStage,
  pkg,
  SERVER_FILES,
  UNKNOWN_COMMIT,
  writeChecksum,
  zipTime,
} from "./build-files.ts";
import { ICON_DIR, ICON_FILES } from "./icon.ts";
import { KEYWORDS, LONG_DESCRIPTION } from "./manifest-text.ts";
import { missingNotices, noticePlugin } from "./notices.ts";

const WIDGETS_DIR = join(SERVER_DIR, "widgets");
/** designIQ local's one widget file; the Live Host's seven in apps/web/dist stay out of the .mcpb */
const WIDGET_FILES = [LOCAL_WIDGET.file] as const;
const BUNDLE_NAME = basename(OUT);
const WEB_DIST = resolve(APP, "../web/dist");
const WEB_WIDGET_SOURCES = resolve(APP, "../web/src/mcp-app");
const BOOT_MARKER = '"__DESIGNIQ_BOOT__"';
const WORKER_FILE = "engine-worker.js";
const CHANGE_WORKER_FILE = "change-worker.js";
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

// ── 1. the modeler widget apps/web built ────────────────────────────────────

const missing = WIDGET_FILES.filter((f) => !existsSync(join(WEB_DIST, f)));
if (missing.length > 0) {
  fail(
    `apps/web/dist lacks ${missing.join(", ")}. Build apps/web first: pnpm --filter @designiq/web build ` +
      "(the .mcpb ships the modeler widget it writes)",
  );
}
const unmarked = WIDGET_FILES.filter((f) => !readFileSync(join(WEB_DIST, f), "utf8").includes(BOOT_MARKER));
if (unmarked.length > 0) {
  fail(
    `${unmarked.join(", ")} in apps/web/dist carry no ${BOOT_MARKER} marker, so the server could not hand them ` +
      "their boot. Build apps/web again: pnpm --filter @designiq/web build",
  );
}
// the size guard: the widget as the server serves it, the boot literal with a key in place of the marker. A host
// reads it whole; the server logs one at or above the budget and serves it, so this is the gate, and no release
// ships one
const bootBytes = Buffer.byteLength(bootLiteral("0".repeat(64))) - Buffer.byteLength(BOOT_MARKER);
for (const f of WIDGET_FILES) {
  const bytes = statSync(join(WEB_DIST, f)).size + bootBytes;
  if (bytes >= LOCAL_WIDGET.budget) {
    fail(`${f} is ${bytes} bytes, over its budget of ${LOCAL_WIDGET.budget.toLocaleString("en-US")}`);
  }
}
const oldestWidget = Math.min(...WIDGET_FILES.map((f) => statSync(join(WEB_DIST, f)).mtimeMs));
if (newest(WEB_WIDGET_SOURCES) > oldestWidget) {
  process.stderr.write(
    "build:mcpb: warning: apps/web/src/mcp-app changed after apps/web/dist was built; " +
      "pnpm --filter @designiq/web build brings the modeler widget up to date\n",
  );
}

// the icon (scripts/icon.ts), committed in apps/local/assets
const noIcon = ICON_FILES.filter((i) => !existsSync(join(ICON_DIR, i.file))).map((i) => i.file);
if (noIcon.length > 0) {
  fail(`apps/local/assets lacks ${noIcon.join(", ")}: pnpm --filter @miragon/design-iq-local build:icon writes them`);
}

// ── 2. the bundle: the server and its two workers as three entries ──────────

/** the worker next to @designiq/model-engines' engine (bpmn/engine.ts loads it by URL) */
const workerSource = fileURLToPath(
  new URL("./bpmn/engine-worker.ts", import.meta.resolve("@designiq/model-engines/node")),
);
if (!existsSync(workerSource)) fail(`the BPMN engine's worker is not at ${workerSource}`);
/** the change worker next to @designiq/model-engines' WorkerRunner (worker/runner.ts loads it by URL) */
const changeWorkerSource = fileURLToPath(
  new URL("./worker/change-worker.ts", import.meta.resolve("@designiq/model-engines/node")),
);
if (!existsSync(changeWorkerSource)) fail(`the change worker is not at ${changeWorkerSource}`);

/** the commit the bundle is built from, for whereami; asked before the build writes anything */
const commit = buildStamp();

rmSync(STAGE, { recursive: true, force: true });
rmSync(OUT, { force: true });
rmSync(`${OUT}.sha256`, { force: true });
mkdirSync(WIDGETS_DIR, { recursive: true });

/**
 * jsonc-parser's "main" is a UMD build that requires its parts by computed paths, which no bundle
 * holds; its "module" build imports them. The Team Topology schema model's notation (the
 * validator's schema check) reads a text with it.
 */
const jsoncParserModulePlugin: Plugin = {
  name: "jsonc-parser-module",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^jsonc-parser$/ }, (args) =>
      pluginBuild.resolve("jsonc-parser/lib/esm/main.js", { kind: args.kind, resolveDir: args.resolveDir }),
    );
  },
};

const result = await build({
  entryPoints: {
    index: join(APP, "src/server.ts"),
    "engine-worker": workerSource,
    "change-worker": changeWorkerSource,
  },
  outdir: SERVER_DIR,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    DESIGNIQ_BUNDLED_ENGINE_WORKER: JSON.stringify(WORKER_FILE),
    DESIGNIQ_BUNDLED_CHANGE_WORKER: JSON.stringify(CHANGE_WORKER_FILE),
    DESIGNIQ_BUILD_COMMIT: JSON.stringify(commit),
    // CommonJS has no import.meta: each runner resolves its default worker URL from it at load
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
  // the licence files of each npm package it bundles, as a legal comment of its own (scripts/notices.ts)
  plugins: [noticePlugin, jsoncParserModulePlugin],
  logLevel: "warning",
  metafile: true,
});
if (result.errors.length > 0) fail("esbuild reported errors");
const notices = missingNotices(
  result.metafile,
  (file) => readFileSync(resolve(file), "utf8"),
  (input) => resolve(input),
);
if (notices.problems.length > 0) fail(notices.problems.join("\n"));
for (const line of notices.stale) process.stderr.write(`build:mcpb: warning: ${line}\n`);
/** a text's lines without their indentation, as a legal comment reads wherever esbuild put it */
const unindented = (text: string): string =>
  text
    .split("\n")
    .map((l) => l.trimStart())
    .join("\n");
/**
 * The lines of a notice a server file carries when it bundles an input of the code named, checked on their own:
 * diagram-js's MIT notice, which the kit's kit/manhattan.ts carries for the routes it ports, and path-intersection's
 * MIT licence and its NOTICE for the code it derives from Snap.svg (Apache-2.0), which noticePlugin adds. One file
 * at least bundles each, or the check would hold nothing. diagram-js's copyright line alone proves nothing: the
 * LICENSE of moddle and of moddle-xml holds it too, and noticePlugin puts that into every server file, so the
 * check reads it in kit/manhattan.ts's own comment. That file comes with the kit's build
 * (@miragon/modeler-operations, ADR 0011, S1), whose dist/index.js keeps the comment; esbuild moves it, as the
 * legal comment of a package, into the file's bundled licence information, indented, so the lines are compared
 * without their indentation
 */
const REQUIRED_NOTICES = [
  {
    code: "kit/manhattan.ts",
    input: /node_modules\/@miragon\/modeler-operations\/dist\/index\.js$/,
    what: "diagram-js's MIT notice (the kit's legal comment)",
    lines: [
      [
        " * (https://github.com/bpmn-io/diagram-js), which carries this license:",
        " *",
        " * The MIT License (MIT)",
        " *",
        " * Copyright (c) 2014-present Camunda Services GmbH",
      ].join("\n"),
    ],
  },
  {
    code: "path-intersection",
    input: /node_modules\/path-intersection\//,
    what: "its MIT licence and its NOTICE (noticePlugin)",
    lines: [
      "Copyright (c) 2017 camunda Services GmbH",
      "path-intersection is licensed under the MIT license",
      "Copyright 2013 Adobe Systems Incorporated",
    ],
  },
] as const;
for (const { code, input, what, lines } of REQUIRED_NOTICES) {
  const bundling = Object.entries(result.metafile.outputs).filter(([, o]) =>
    Object.keys(o.inputs).some((i) => input.test(i)),
  );
  if (bundling.length === 0) fail(`no server file bundles ${code}: point REQUIRED_NOTICES at where it went`);
  for (const [file] of bundling) {
    const text = unindented(readFileSync(resolve(file), "utf8"));
    if (lines.some((line) => !text.includes(unindented(line)))) fail(`${file} bundles ${code} without ${what}`);
  }
}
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

const manifest = {
  $schema: MANIFEST_SCHEMA,
  manifest_version: "0.3",
  // the id a reinstall replaces by: never changes
  name: "design-iq-local",
  // the one name the user sees: serverInfo.title, in both kinds
  display_name: SERVER_TITLE,
  version: pkg.version,
  description:
    `${SERVER_TITLE} on a content repository on your computer: the modelers for BPMN, DMN, Wardley Maps, Team ` +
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
  keywords: KEYWORDS,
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
  `  notices  ${notices.carried.length} packages with their licence files, ${notices.without.length} that ship none: ` +
    notices.without.join(", "),
  `  commit   ${commit}${commit === UNKNOWN_COMMIT ? ` (${NO_COMMIT_WHY})` : ""}`,
  `  time     ${dosTime(time)} on every entry (${process.env.SOURCE_DATE_EPOCH?.trim() ? `SOURCE_DATE_EPOCH ${process.env.SOURCE_DATE_EPOCH.trim()}` : "SOURCE_DATE_EPOCH unset"})`,
  `  sha256   ${sha}`,
  `  ${relative(process.cwd(), OUT) || OUT}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
