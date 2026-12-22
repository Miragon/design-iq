/**
 * The built .mcpb as Claude Desktop runs it (scripts/build-mcpb.ts): unpacked with
 * @anthropic-ai/mcpb's own unpacker into a folder with a space in its path, started
 * with the manifest's command line (`node ${__dirname}/server/index.js --kind mcpb`)
 * on a temp copy of process-documentation (DESIGNIQ_ROOT), and driven over stdio the
 * way the host and a modeler do: initialize with the MCP Apps extension, tools/list,
 * whereami (the bundle names the commit of this checkout's HEAD), list_models,
 * get_outline of a BPMN process (the bundled BPMN worker) and a Wardley Map,
 * open_modeler with its hint and resource, the ui:// resource with the boot in place,
 * get_model_content with the widget key, a save_model_content round trip, the
 * modeler's "Open…" and "New …" (widget_list_models and widget_create_model with the
 * key), edit_model on BPMN, edit_text on Wardley, edit_model and layout_model on a
 * Value Chain (the bundled change worker, which runs the registered engines and their
 * gate), the decision tests (the lazily loaded @designiq/decisions, inferno's production
 * build) and validate. Then the sweep: no model-visible result carries a canary, the
 * key or file syntax, and stdout carried the protocol only.
 *
 * It runs when apps/local/dist/miragon-design.mcpb exists and skips otherwise:
 *
 *   pnpm --filter @designiq/web build && pnpm --filter @miragon/design-iq-local build:mcpb
 *
 * DESIGNIQ_SMOKE_REQUIRED=1 (CI, the release) makes a missing bundle a failure instead,
 * and one built with a tracked file changed (whereami: "with uncommitted changes"). A
 * bundle built at another commit than HEAD (one left in dist/) skips the whereami check
 * and says why, and fails it under DESIGNIQ_SMOKE_REQUIRED=1.
 * DESIGNIQ_SMOKE_NODE names another node binary to run the bundle with (Node 20, the
 * manifest's floor). The manifest is held to what an install dialog shows (the icon, the
 * docs page, where to get support) and the bundle to its size budget: packed below
 * 6,000,000 bytes, each ui:// resource below 2,500,000. A server file that bundles
 * kit/manhattan.ts of the kit (@miragon/modeler-operations; a port of diagram-js's routes)
 * carries diagram-js's MIT notice, which the kit's build keeps as that file's legal comment,
 * and one that bundles path-intersection its MIT licence and its NOTICE (code derived from
 * Snap.svg, Apache-2.0), which scripts/notices.ts puts in. A failing assertion names the
 * step, never a canary or the key.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { baseVersionOf } from "@designiq/content-core";
import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import { templateFor } from "@designiq/notations/templates";

import { ICON_DIR, ICON_FILES } from "../scripts/icon.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { OUTLINE_BUDGET } from "../src/domain/outline/types.ts";
import { bpmnProcess, canary } from "./fixtures.ts";
import { APP_ONLY, exampleCopy, FILE_SYNTAX, leaks, OPEN_TOOLS, type Recorded, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const APP = fileURLToPath(new URL("..", import.meta.url));
const BUNDLE = join(APP, "dist/miragon-design.mcpb");
const MISSING = existsSync(BUNDLE)
  ? undefined
  : "no apps/local/dist/miragon-design.mcpb: pnpm --filter @miragon/design-iq-local build:mcpb builds it";
/** CI and the release: a missing bundle fails the first test instead of skipping it */
const REQUIRED = process.env.DESIGNIQ_SMOKE_REQUIRED?.trim() === "1";
const SKIP = MISSING ?? false;
/** the size budget (the release's goal G5): the packed file; the modeler widget's is LOCAL_WIDGET.budget, as a host reads it */
const PACKED_BUDGET = 6_000_000;
const DOCS = "https://miragon.github.io/design-iq/designiq-local";
const NODE = process.env.DESIGNIQ_SMOKE_NODE?.trim() || process.execPath;
const REPO = fileURLToPath(new URL("../../..", import.meta.url));
/**
 * diagram-js's MIT notice as the kit's kit/manhattan.ts says it in its own comment, to its copyright line: that line
 * alone is in the LICENSE of moddle and moddle-xml too, which every server file carries (scripts/notices.ts)
 */
const DIAGRAM_JS_NOTICE = [
  " * (https://github.com/bpmn-io/diagram-js), which carries this license:",
  " *",
  " * The MIT License (MIT)",
  " *",
  " * Copyright (c) 2014-present Camunda Services GmbH",
].join("\n");
/**
 * a text's lines without their indentation: the kit's build (@miragon/modeler-operations) brings
 * kit/manhattan.ts's legal comment, which esbuild moves, as a package's, into the bundled licence information,
 * indented
 */
const unindented = (text: string): string =>
  text
    .split("\n")
    .map((l) => l.trimStart())
    .join("\n");
/** lines of path-intersection's notice: its MIT licence's copyright, its NOTICE's first line and Snap.svg's copyright */
const PATH_INTERSECTION_NOTICE = [
  "Copyright (c) 2017 camunda Services GmbH",
  "path-intersection is licensed under the MIT license",
  "Copyright 2013 Adobe Systems Incorporated",
  "Licensed under the Apache License, Version 2.0",
];

const BPMN = "processes/order-to-cash.bpmn";
const DMN = "processes/credit-limit-check.dmn";
const OWM = "processes/tea.owm";
const VC = "processes/smoke.vc.json";

interface Manifest {
  manifest_version: string;
  name: string;
  display_name: string;
  version: string;
  description: string;
  server: { type: string; entry_point: string; mcp_config: { command: string; args: string[] } };
  tools: Array<{ name: string; description: string }>;
  user_config?: unknown;
  compatibility: { platforms: string[]; runtimes: { node: string }; claude_desktop?: unknown };
  icon?: string;
  icons?: Array<{ src: string; size: string }>;
  homepage?: string;
  documentation?: string;
  support?: string;
  long_description?: string;
  keywords?: string[];
}

const recorded: Recorded[] = [];
const hidden = { bpmn: canary(), owm: canary(), vc: canary(), imported: canary() };
/** answers exempt from the bracket check: a Wardley element's own DSL line, the DMN tools' JSON */
const bounded = new Set<string>();
let install = "";
let manifest: Manifest;
let content = "";
let rootId = "";
let s: Session;

const disk = (path: string): string => readFileSync(join(content, path), "utf8");
const sizeOf = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (sum, e) => sum + (e.isDirectory() ? sizeOf(join(dir, e.name)) : statSync(join(dir, e.name)).size),
    0,
  );

before(async () => {
  if (SKIP) return;
  install = join(tempDir("designiq-mcpb-"), "Claude Extensions", "design-iq-local");
  mkdirSync(install, { recursive: true });
  const { unpackExtension } = await import("@anthropic-ai/mcpb");
  assert.equal(await unpackExtension({ mcpbPath: BUNDLE, outputDir: install, silent: true }), true, "unpacked");
  manifest = JSON.parse(readFileSync(join(install, "manifest.json"), "utf8")) as Manifest;

  content = exampleCopy();
  writeFileSync(
    join(content, BPMN),
    disk(BPMN).replace("?>\n", () => `?>\n<!-- ${hidden.bpmn} -->\n`),
  );
  writeFileSync(
    join(content, OWM),
    `${readFileSync(join(REPO, "packages/notations/test/fixtures/tea.owm"), "utf8")}// ${hidden.owm}\n`,
  );
  // a foreign field, which the Value Chain's format keeps and no result may show
  const chain = JSON.parse(templateFor("value-chain", "smoke", "Smoke")!) as Record<string, unknown>;
  writeFileSync(join(content, VC), `${JSON.stringify({ ...chain, "x-note": hidden.vc }, null, 2)}\n`);
  rootId = rootIdOf(realpathSync.native(content));
  const args = manifest.server.mcp_config.args.map((a) => a.split("${__dirname}").join(install));
  s = await Session.open("mcpb bundle", recorded, {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: content },
    launch: { command: NODE, args },
  });
});

after(async () => {
  await s?.close().catch(() => undefined);
});

test(
  "the bundle is there to test (DESIGNIQ_SMOKE_REQUIRED=1 makes a missing one a failure, not a skip)",
  { skip: MISSING !== undefined && !REQUIRED ? MISSING : false },
  () => {
    assert.equal(MISSING, undefined, `DESIGNIQ_SMOKE_REQUIRED=1, but ${MISSING}`);
  },
);

test(
  "the manifest: 0.3, design-iq-local at the package's version, node server/index.js --kind mcpb",
  { skip: SKIP },
  (t) => {
    const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { version: string };
    assert.equal(manifest.manifest_version, "0.3");
    // the id a reinstall replaces by stays; the name the user sees is Miragon Design
    assert.equal(manifest.name, "design-iq-local");
    assert.equal(manifest.display_name, "Miragon Design");
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.server.type, "node");
    assert.equal(manifest.server.entry_point, "server/index.js");
    assert.deepEqual(manifest.server.mcp_config, {
      command: "node",
      args: ["${__dirname}/server/index.js", "--kind", "mcpb"],
    });
    assert.equal(manifest.compatibility.runtimes.node, ">=20.0.0");
    assert.deepEqual(manifest.compatibility.platforms, ["darwin", "win32", "linux"]);
    assert.equal(manifest.compatibility.claude_desktop, undefined, "no Desktop version floor (D9)");
    assert.equal(manifest.user_config, undefined, "no folder is asked at install time");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [relative(install, join(dir, e.name)).split("\\").join("/")],
      );
    const shipped = files(install)
      .filter((f) => !f.startsWith("server/.designiq-widget-key"))
      .sort();
    assert.deepEqual(
      shipped,
      [
        "manifest.json",
        ...ICON_FILES.map((i) => i.file),
        "server/change-worker.js",
        "server/engine-worker.js",
        "server/index.js",
        "server/package.json",
        `server/widgets/${LOCAL_WIDGET.file}`,
      ].sort(),
      "the bundle holds the icon, the server, its two workers and the modeler widget, nothing else",
    );
    t.diagnostic(`packed ${statSync(BUNDLE).size} bytes, unpacked ${sizeOf(install)} bytes`);
  },
);

test(
  "diagram-js's MIT notice: every server file that bundles kit/manhattan.ts carries it, and one does",
  { skip: SKIP },
  () => {
    const server = join(install, "server");
    // croppedWaypoints is a name of the kit's own (kit/manhattan.ts), which the bundle keeps (minifySyntax
    // only; a number may follow it) and the notice does not contain
    const ported = readdirSync(server)
      .filter((f) => f.endsWith(".js"))
      .filter((f) => /\bcroppedWaypoints/.test(readFileSync(join(server, f), "utf8")));
    assert.ok(ported.length > 0, "a server file bundles kit/manhattan.ts");
    for (const f of ported) {
      assert.ok(
        unindented(readFileSync(join(server, f), "utf8")).includes(unindented(DIAGRAM_JS_NOTICE)),
        `server/${f}: diagram-js's MIT notice`,
      );
    }
  },
);

test(
  "path-intersection's MIT licence and NOTICE: every server file that bundles path-intersection carries them, and one does",
  { skip: SKIP },
  () => {
    const server = join(install, "server");
    // findBezierIntersections is path-intersection's own name, which the bundle keeps (minifySyntax only; a
    // number may follow it) and its notice does not contain
    const bundling = readdirSync(server)
      .filter((f) => f.endsWith(".js"))
      .filter((f) => /\bfindBezierIntersections/.test(readFileSync(join(server, f), "utf8")));
    assert.ok(bundling.length > 0, "a server file bundles path-intersection");
    for (const f of bundling) {
      const text = readFileSync(join(server, f), "utf8");
      for (const line of PATH_INTERSECTION_NOTICE) {
        assert.ok(text.includes(line), `server/${f}: path-intersection's notice, ${JSON.stringify(line)}`);
      }
    }
  },
);

test(
  "the manifest says what the install dialog shows: the icon, the docs page, support, a description for users",
  { skip: SKIP },
  () => {
    assert.equal(manifest.icon, "icon.png", "the icon");
    assert.deepEqual(
      manifest.icons,
      [
        { src: "icon-64.png", size: "64x64" },
        { src: "icon-128.png", size: "128x128" },
        { src: "icon-256.png", size: "256x256" },
      ],
      "the icon at 64, 128 and 256 pixels",
    );
    for (const { file } of ICON_FILES) {
      assert.ok(
        readFileSync(join(install, file)).equals(readFileSync(join(ICON_DIR, file))),
        `${file}: the committed one (assets/)`,
      );
    }
    assert.equal(manifest.homepage, DOCS, "homepage: the docs page");
    assert.equal(manifest.documentation, DOCS, "documentation: the docs page");
    assert.equal(manifest.support, "https://github.com/Miragon/design-iq/issues", "support: the issues (D11)");
    for (const k of ["local", "process-modeling", "bpmn", "miragon", "designiq"]) {
      assert.ok(manifest.keywords?.includes(k), `keyword ${k}`);
    }
    assert.match(manifest.description, /^Miragon Design on a content repository on your computer: /, "description");
    const long = manifest.long_description ?? "";
    assert.match(long, /^Miragon Design lets Claude work with the models on your computer: /, "the product's name");
    assert.doesNotMatch(`${manifest.description}\n${long}`, /designIQ local/, "no other name for the product");
    assert.match(long, /~\/designIQ/, "where models live: the designIQ workspace");
    assert.match(long, /no network calls/, "no network");
    assert.match(long, /never hands Claude a model file's whole text/, "the hard rule in plain words");
    // a Markdown section (paged) and a Wardley or Event Storming element's own lines do reach Claude
    assert.doesNotMatch(long, /model file's text/, "no more than the hard rule holds");
    assert.match(long, /one section of a document or the lines of one element/, "what does reach Claude");
    assert.match(long, /Code tab/, "where the modelers show");
    assert.match(long, /in a new chat perhaps only after your next message/, "a new chat's first turn");
    assert.match(long, /Reports say they do not show in some unified Chat or Cowork sessions/, "where they may not");
    assert.match(long, /%USERPROFILE%\\designIQ on Windows/, "the workspace on Windows");
    // Windows is claimed as far as a green local-windows run proves it, and none has yet: a preview
    assert.match(
      long,
      /On Windows Miragon Design is a preview: designIQ's CI runs the tools' tests on Windows, and the modelers there are not checked yet\./,
      "what Windows claims",
    );
    assert.doesNotMatch(long, /tools work/, "no claim that a green run on Windows does not back yet");
  },
);

test("the size budget: packed below 6,000,000 bytes, the one ui:// resource below 4,000,000", { skip: SKIP }, (t) => {
  const packed = statSync(BUNDLE).size;
  assert.ok(packed < PACKED_BUDGET, `the .mcpb is ${packed} bytes, over its budget of ${PACKED_BUDGET}`);
  assert.equal(s.resources.size, 1, "the modeler widget's resource was read");
  for (const [uri, html] of s.resources) {
    const bytes = Buffer.byteLength(html);
    assert.ok(bytes < LOCAL_WIDGET.budget, `${uri} is ${bytes} bytes, over its budget of ${LOCAL_WIDGET.budget}`);
    t.diagnostic(`${uri}: ${bytes} bytes`);
  }
  t.diagnostic(`packed ${packed} bytes of ${PACKED_BUDGET}`);
});

test(
  "initialize and tools/list: the model-visible tools the manifest lists (modeler_state too), the ten app-only ones, one widget",
  { skip: SKIP },
  async () => {
    assert.equal(s.client.getServerVersion()?.name, "designiq-local");
    assert.equal(s.client.getServerVersion()?.title, manifest.display_name, "one name: serverInfo as the manifest");
    assert.equal(s.client.getServerVersion()?.version, manifest.version);
    assert.ok((s.client.getInstructions() ?? "").length > 200, "the server instructions");
    const { tools } = await s.client.listTools();
    const app = tools.filter((t) =>
      ((t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? []).includes("app"),
    );
    assert.equal(app.length, 10, "ten app-only tools");
    assert.deepEqual(app.map((t) => t.name).sort(), [...APP_ONLY].sort(), "the app-only tools");
    assert.deepEqual(
      tools.filter((t) => !app.includes(t)).map((t) => t.name),
      manifest.tools.map((t) => t.name),
      "the manifest lists the model-visible tools",
    );
    assert.match(
      manifest.tools.find((t) => t.name === "whereami")?.description ?? "",
      /^What this Miragon Design server sees and which folder it uses as the content repository/,
      "the install dialog names the server as the user sees it",
    );
    assert.equal(
      manifest.tools.find((t) => t.name === "modeler_state")?.description,
      "Which model each designIQ modeler beside the chat shows now, by the modeler ids the open_* results name, or " +
        "without ids the modelers whose model changed most recently on this computer",
      "the install dialog lists modeler_state",
    );
    assert.equal(s.resources.size, 1, "one widget resource");
    assert.match(s.key ?? "", /^[0-9a-f]{64}$/, "the widget key from the resource");
    assert.ok(
      s.stderr.some((l) => /\] modeler widget: mcp-app-local\.html, \d+ bytes, from .*server[/\\]widgets$/.test(l)),
      "the widget comes from the bundle",
    );
    const node = spawnSync(NODE, ["--version"], { encoding: "utf8" }).stdout.trim();
    const ready = `ready: kind mcpb (--kind mcpb), version ${manifest.version}, node ${node};`;
    assert.ok(
      s.stderr.some((l) => l.includes(ready)),
      `the bundle runs on ${node}`,
    );
  },
);

test(
  "whereami names the commit the bundle was built from: this checkout's HEAD, in a line and in server.build",
  { skip: SKIP },
  async (t) => {
    const where = await s.call("whereami");
    assert.equal(where.isError, false, "whereami answered");
    const build = (where.structured?.server as { build?: { from?: string; commit?: unknown; dirty?: unknown } }).build;
    assert.equal(build?.from, "bundle", "whereami: a bundle, not the source");
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" });
    if (head.status !== 0) {
      t.diagnostic("no git checkout to compare the bundle's commit with");
      return;
    }
    const commit = head.stdout.trim().slice(0, 7);
    const stale = `the bundle names commit ${String(build?.commit)}, this checkout is at ${commit}: build:mcpb builds it anew`;
    // a bundle left in dist/ from an earlier commit: any commit since, a docs change too, makes it one. The
    // other smoke tests run on it as before; this one skips and says why, and fails in CI and the release
    if (build?.commit !== commit && !REQUIRED) {
      t.skip(stale);
      return;
    }
    assert.equal(build?.commit, commit, stale);
    assert.equal(typeof build?.dirty, "boolean", "whereami: whether tracked files had changes");
    // CI and the release build from their checkout as it came: a step that changed a tracked file
    // before the build would ship a bundle that says "with uncommitted changes to tracked files"
    if (REQUIRED) {
      assert.equal(
        build?.dirty,
        false,
        "DESIGNIQ_SMOKE_REQUIRED=1: no tracked file had changes when the bundle was built",
      );
    }
    assert.match(
      where.text.split("\n")[1] ?? "",
      new RegExp(`^build: commit ${commit}(, with uncommitted changes to tracked files)?$`),
      "whereami: the build line",
    );
    t.diagnostic(where.text.split("\n")[1] ?? "");
  },
);

test(
  "list_models and get_outline of a BPMN process (the bundled worker) and a Wardley Map",
  { skip: SKIP },
  async () => {
    const listed = await s.call("list_models");
    assert.equal(listed.isError, false, "list_models answered");
    const paths = (listed.structured?.models as Array<{ path: string }>).map((m) => m.path);
    for (const p of [BPMN, DMN, OWM]) assert.ok(paths.includes(p), `list_models lists ${p}`);
    const bpmn = await s.call("get_outline", { path: BPMN });
    assert.equal(bpmn.isError, false, "bpmn outline answered");
    assert.match(bpmn.text, /^process \S+ /m, "bpmn outline: the engine's show lines");
    assert.ok(Buffer.byteLength(bpmn.text) <= OUTLINE_BUDGET + 512, "bpmn outline within its budget");
    const owm = await s.call("get_outline", { path: OWM });
    assert.equal(owm.isError, false, "wardley outline answered");
    assert.match(owm.text, /evo \d/, "wardley outline: evolution spelled out");
  },
);

test(
  "open_modeler: the hint, the root id and the resource; the ui:// resource with the boot and the key",
  { skip: SKIP },
  async () => {
    const opened = await s.call("open_modeler", { path: BPMN });
    assert.equal(opened.isError, false, "open_modeler answered");
    assert.match(opened.text, /^Opened processes\/order-to-cash\.bpmn \(BPMN 2\.0, \d+ lines\)/, "the header line");
    assert.match(opened.text, /The modeler shows beside the chat if this app renders MCP Apps/, "the hint: may show");
    assert.equal(opened.structured?.modeler, "may-show", "the hint in structuredContent");
    assert.equal(opened.meta?.["designiq/repo"], rootId, "the root id in _meta");
    const { tools } = await s.client.listTools();
    const uri = (tools.find((t) => t.name === "open_modeler")?._meta as { ui?: { resourceUri?: string } } | undefined)
      ?.ui?.resourceUri;
    assert.match(uri ?? "", /^ui:\/\/designiq-local\/modeler-[0-9a-f]{8}\.html$/, "open_modeler names the resource");
    const read = await s.client.readResource({ uri: uri! });
    const first = read.contents[0] as { mimeType?: string; text?: string; _meta?: unknown };
    assert.equal(first.mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(first._meta, { ui: { preferredDisplayMode: "fullscreen" } }, "Claude's side panel, asked for");
    const html = first.text ?? "";
    assert.ok(html.length > 100_000, "the real modeler, not a placeholder");
    assert.ok(!html.includes('"__DESIGNIQ_BOOT__"'), "the marker is gone");
    const literal = /window\.DESIGNIQ_BOOT = ("(?:[^"\\]|\\.)*");/.exec(html)?.[1];
    assert.ok(literal, "a boot string");
    const boot = JSON.parse(JSON.parse(literal)) as Record<string, unknown>;
    assert.deepEqual(boot, { readonly: false, local: true, widgetKey: s.key }, "the local boot with the key");
    for (const t of OPEN_TOOLS)
      assert.ok(
        tools.some((x) => x.name === t),
        `${t} is registered`,
      );
  },
);

test(
  "the modeler's read and save with the key, then edit_model on BPMN and edit_text on Wardley",
  { skip: SKIP },
  async () => {
    const read = await s.app<{ content: string; baseVersion: string; repo: string }>("get_model_content", {
      path: BPMN,
    });
    assert.equal(read.content, disk(BPMN), "get_model_content: the file");
    assert.equal(read.baseVersion, baseVersionOf(disk(BPMN)), "get_model_content: its version");
    assert.equal(read.repo, rootId, "get_model_content: the root id");
    const changed = read.content.replace(/name="Validate order"/, 'name="Check the order"');
    assert.notEqual(changed, read.content, "fixture: a task to rename");
    const saved = await s.app<{ ok: boolean; baseVersion: string }>("save_model_content", {
      repo: rootId,
      path: BPMN,
      content: changed,
      baseVersion: read.baseVersion,
    });
    assert.equal(saved.ok, true, "save_model_content: saved");
    assert.equal(disk(BPMN), changed, "save_model_content: on disk");
    const version = await s.app<{ baseVersion: string | null }>("model_version", { repo: rootId, path: BPMN });
    assert.equal(version.baseVersion, saved.baseVersion, "model_version: the saved version");
    const stale = await s.app<{ ok: boolean; conflict?: boolean }>("save_model_content", {
      repo: rootId,
      path: BPMN,
      content: read.content,
      baseVersion: read.baseVersion,
    });
    assert.equal(stale.conflict, true, "save_model_content on the old version: the conflict");

    const edited = await s.call("edit_model", {
      path: BPMN,
      ops: [{ op: "add", kind: "userTask", name: "Pack goods", after: "Task_fulfill_order" }],
    });
    assert.equal(edited.isError, false, "edit_model answered");
    assert.equal(edited.structured?.written, true, "edit_model: written");
    assert.match(disk(BPMN), /name="Pack goods"/, "edit_model: on disk");

    const element = await s.call("get_outline", { path: OWM, view: { kind: "element", id: "Public" } });
    bounded.add(element.raw);
    const line = /^\s+L\d+: (.*)$/m.exec(element.text)?.[1];
    assert.ok(line, "the element's DSL line");
    const text = await s.call("edit_text", { path: OWM, find: line, replace: `${line}\ncomponent Milk [0.6, 0.5]` });
    assert.equal(text.isError, false, "edit_text answered");
    assert.deepEqual(
      (text.structured as { report: { added: string[] } }).report.added,
      ["Milk"],
      "edit_text: the report",
    );
    assert.match(disk(OWM), /^component Milk \[0\.6, 0\.5\]$/m, "edit_text: on disk");
  },
);

test(
  "edit_model and layout_model on a Value Chain: the registered engine and its gate on the bundled change worker",
  { skip: SKIP },
  async () => {
    const edited = await s.call("edit_model", { path: VC, ops: [{ op: "add", kind: "step", name: "Take the order" }] });
    assert.equal(edited.isError, false, `edit_model answered (${String(edited.structured?.code ?? "")})`);
    assert.equal(edited.structured?.written, true, "edit_model: written");
    assert.match(disk(VC), /"name": "Take the order"/, "edit_model: on disk");
    assert.ok(disk(VC).includes(hidden.vc), "edit_model: the foreign field kept");
    const laid = await s.call("layout_model", { path: VC, mode: "redraw" });
    assert.equal(laid.isError, false, `layout_model answered (${String(laid.structured?.code ?? "")})`);
    assert.ok(!s.stderr.some((l) => /model engine/.test(l)), "no engine failure in the log");
  },
);

test(
  "the modeler's Open… and New… with the key: the folder's Wardley Maps, then a new one from the blank template",
  { skip: SKIP },
  async () => {
    const listed = await s.app<{ repo: string; models: Array<{ path: string; notation: string; name: unknown }> }>(
      "widget_list_models",
      { repo: rootId, notation: "wardley" },
    );
    assert.equal(listed.repo, rootId, "widget_list_models: the root id");
    assert.ok(
      listed.models.some((m) => m.path === OWM),
      "widget_list_models: the map",
    );
    assert.ok(
      listed.models.every((m) => m.notation === "wardley" && Object.keys(m).length === 3),
      "widget_list_models: Wardley Maps only, by path, notation and name",
    );
    assert.ok(!JSON.stringify(listed).includes(hidden.owm), "widget_list_models: no file text");
    const path = "processes/from-the-modeler.owm";
    const args = { repo: rootId, notation: "wardley", path, title: "From the modeler" };
    const created = await s.app<{ path: string; version: string; notation: string; root: string }>(
      "widget_create_model",
      args,
    );
    assert.equal(created.path, path, "widget_create_model: the path");
    assert.equal(created.notation, "wardley", "widget_create_model: the notation");
    assert.equal(created.root, realpathSync.native(content), "widget_create_model: the root");
    assert.equal(created.version, baseVersionOf(disk(path)), "widget_create_model: the version of the file written");
    assert.match(disk(path), /^title From the modeler$/m, "widget_create_model: the blank map, titled");
    const again = await s.call("widget_create_model", args);
    assert.ok(again.isError && /exists already/.test(again.text), "widget_create_model: never over a file");
    const keyless = await s.call("widget_list_models", { repo: rootId, notation: "wardley" }, { key: false });
    assert.ok(keyless.isError && /needs its key/.test(keyless.text), "widget_list_models: refused without the key");
  },
);

test(
  "import_model: a BPMN file from another folder lands in the models folder; the answer has the outline, not the file",
  { skip: SKIP },
  async () => {
    const downloads = tempDir("designiq-downloads-");
    const source = join(downloads, "Order Intake.bpmn");
    const text = bpmnProcess("intake", "Order intake").replace("?>\n", () => `?>\n<!-- ${hidden.imported} -->\n`);
    writeFileSync(source, text);
    const imported = await s.call("import_model", { source });
    assert.equal(imported.isError, false, `import_model answered (${String(imported.structured?.code ?? "")})`);
    assert.equal(imported.structured?.path, "processes/Order Intake.bpmn", "import_model: the source's name");
    assert.equal(disk("processes/Order Intake.bpmn"), text, "import_model: the same text on disk");
    assert.match(imported.text, /^Imported .* as processes\/Order Intake\.bpmn in .* \(BPMN 2\.0\): 0 errors/);
    assert.match(
      imported.text,
      /\nOutline:\nprocesses\/Order Intake\.bpmn · BPMN 2\.0 · .*\n[\s\S]*^process intake "Order intake" /m,
      "import_model: the outline, the bundled worker's show lines",
    );
    assert.ok(!imported.text.includes(hidden.imported), "import_model: not the comment");
    assert.match(imported.text, /open_modeler shows it to the user in the modeler\./, "import_model: the modeler");
    const again = await s.call("import_model", { source });
    assert.equal(again.structured?.alreadyImported, true, "import_model: the same file again");
  },
);

test(
  "the decision tests and validate: @designiq/decisions loads in the bundle, stdout stays the protocol",
  { skip: SKIP },
  async () => {
    const run = await s.call("run_decision_tests", { path: DMN });
    bounded.add(run.raw);
    assert.equal(run.isError, false, "run_decision_tests answered");
    const ran = JSON.parse(run.text) as { cases: Array<{ status: string }> };
    assert.ok(ran.cases.length > 0 && ran.cases.every((c) => c.status === "pass"), "the stored cases pass");
    const checked = await s.call("validate");
    assert.equal(checked.isError, false, "validate answered");
    assert.equal(checked.structured?.errors, 0, "validate: no errors after the edits");
    assert.deepEqual(s.protocolErrors, [], "stdout carried JSON-RPC only");
  },
);

test(
  "the sweep: no model-visible result carries a canary, the key or file syntax; stderr no stack",
  { skip: SKIP },
  () => {
    assert.ok(recorded.filter((r) => r.visible).length >= 8, "the sweep has results to look at");
    const secrets = [...Object.values(hidden), s.key ?? "no key"];
    assert.deepEqual(leaks(recorded, secrets), [], "a canary or the key in a model-visible result");
    const brackets = FILE_SYNTAX.filter((n) => n instanceof RegExp);
    const syntax = FILE_SYNTAX.filter((n) => !(n instanceof RegExp));
    assert.deepEqual(leaks(recorded, syntax), [], "file syntax in a model-visible result");
    assert.deepEqual(
      leaks(
        recorded.filter((r) => !bounded.has(r.text)),
        brackets,
      ),
      [],
      "coordinate brackets outside an element's own DSL line",
    );
    const bad = s.stderr.filter((line) => secrets.some((x) => line.includes(x)) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, "stderr carries a canary, the key or a stack");
  },
);
