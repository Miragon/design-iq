/**
 * The plugin zip as a host runs it (scripts/build-plugin-zip.ts): unpacked into a
 * folder with a space in its path, its server started exactly as the zip's .mcp.json
 * says (`node ${CLAUDE_PLUGIN_ROOT}/server/index.js --kind plugin`, node from the
 * PATH, CLAUDE_PLUGIN_ROOT set) in a temp copy of process-documentation, and driven
 * over stdio: initialize, tools/list (the model-visible tools only, the .mcpb's but
 * modeler_state, no ui:// resource), whereami (the plugin kind, the folder from the
 * working directory, the node on the PATH, the .mcpb's commit, with a note when it is
 * not this checkout's HEAD), list_models and edit_model on a Value Chain (the bundled
 * change worker). Then the zip's guard runs the way its hooks.json says, on a Read of the
 * process's .bpmn, and denies it. A canary in that file shows in no model-visible
 * result and in no output of the guard. A server file that bundles kit/manhattan.ts of the
 * kit (@miragon/modeler-operations; a port of diagram-js's routes) carries diagram-js's MIT
 * notice, which the kit's build keeps as that file's legal comment, and one that bundles
 * path-intersection its MIT licence and its NOTICE, as in the .mcpb.
 *
 * It runs when apps/local/dist/design-iq-local-plugin.zip exists and skips otherwise:
 *
 *   pnpm --filter @miragon/design-iq-local build:mcpb
 *   pnpm --filter @miragon/design-iq-local build:plugin-zip
 *
 * DESIGNIQ_SMOKE_NODE names another node binary, first on the PATH of the server and
 * the hook (Node 20, the plugin's floor). A failing assertion names the step, never the canary.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { templateFor } from "@designiq/notations/templates";

import { canary } from "./fixtures.ts";
import { guardDecision, guardEnv, hookInput } from "./guard-harness.ts";
import { APP_ONLY, exampleCopy, leaks, OPEN_TOOLS, type Recorded, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const APP = fileURLToPath(new URL("..", import.meta.url));
const ZIP = join(APP, "dist/design-iq-local-plugin.zip");
const SKIP = existsSync(ZIP)
  ? false
  : "no apps/local/dist/design-iq-local-plugin.zip: pnpm --filter @miragon/design-iq-local build:plugin-zip builds it";
const NODE = process.env.DESIGNIQ_SMOKE_NODE?.trim() || process.execPath;
const SOURCE = join(APP, "plugin");
const MCPB_SERVER = join(APP, "dist/mcpb/server");

const BPMN = "processes/order-to-cash.bpmn";
const DMN = "processes/credit-limit-check.dmn";
const STORM = "processes/order-to-cash.storm";
const VC = "processes/smoke.vc.json";
const PLUGIN_FILES = [
  ".claude-plugin/plugin.json",
  ".mcp.json",
  "hooks/guard.mjs",
  "hooks/hooks.json",
  "skills/designiq-local/SKILL.md",
];
const SERVER_FILES = ["server/change-worker.js", "server/engine-worker.js", "server/index.js", "server/package.json"];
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
/**
 * The notices a server file carries when it bundles the code named: a name of that code the bundle keeps
 * (minifySyntax only; a number may follow it) and the notice does not contain, and lines of the notice:
 * diagram-js's MIT notice, which the kit's kit/manhattan.ts carries for the routes it ports, read in that file's own
 * comment to its copyright line (the line alone is in moddle's and moddle-xml's LICENSE too, which every server
 * file carries), and path-intersection's MIT licence and its NOTICE (Snap.svg, Apache-2.0)
 */
const NOTICES = [
  {
    code: "kit/manhattan.ts",
    name: /\bcroppedWaypoints/,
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
    name: /\bfindBezierIntersections/,
    lines: [
      "Copyright (c) 2017 camunda Services GmbH",
      "path-intersection is licensed under the MIT license",
      "Copyright 2013 Adobe Systems Incorporated",
      "Licensed under the Apache License, Version 2.0",
    ],
  },
];

interface McpJson {
  mcpServers: Record<string, { command: string; args: string[] }>;
}
interface HooksJson {
  hooks: Record<string, { matcher: string; hooks: { type: string; command: string; timeout?: number }[] }[]>;
}

const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { name: string; version: string };
const recorded: Recorded[] = [];
const hidden = canary();
/** the node the host finds first on its PATH */
const PATH = `${dirname(NODE)}${delimiter}${process.env.PATH ?? ""}`;
let unpacked = "";
/** the unpacked plugin: CLAUDE_PLUGIN_ROOT */
let root = "";
let shipped: string[] = [];
let content = "";
let s: Session;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [relative(unpacked, join(dir, e.name)).split("\\").join("/")],
  );
const inZip = (path: string): string => readFileSync(join(root, path), "utf8");
const inSource = (path: string): string => readFileSync(join(SOURCE, path), "utf8");
const expand = (text: string): string => text.split("${CLAUDE_PLUGIN_ROOT}").join(root);

before(async () => {
  if (SKIP) return;
  unpacked = join(tempDir("designiq-plugin-zip-"), "Claude Plugins");
  mkdirSync(unpacked, { recursive: true });
  const { unpackExtension } = await import("@anthropic-ai/mcpb");
  assert.equal(await unpackExtension({ mcpbPath: ZIP, outputDir: unpacked, silent: true }), true, "unpacked");
  root = join(unpacked, "design-iq-local");
  shipped = files(unpacked).sort();

  content = exampleCopy();
  const bpmn = join(content, BPMN);
  writeFileSync(
    bpmn,
    readFileSync(bpmn, "utf8").replace("?>\n", () => `?>\n<!-- ${hidden} -->\n`),
  );
  writeFileSync(join(content, VC), templateFor("value-chain", "smoke", "Smoke")!);
  const server = (JSON.parse(inZip(".mcp.json")) as McpJson).mcpServers["designiq-local"]!;
  s = await Session.open("plugin zip", recorded, {
    kind: "plugin",
    ui: true,
    cwd: content,
    env: { CLAUDE_PLUGIN_ROOT: root, PATH },
    launch: { command: server.command, args: server.args.map(expand) },
  });
});

after(async () => {
  await s?.close().catch(() => undefined);
});

test("the zip: one folder design-iq-local, the plugin and the bundled server, no bin/", { skip: SKIP }, (t) => {
  assert.deepEqual(readdirSync(unpacked), ["design-iq-local"], "one top-level folder");
  assert.deepEqual(
    shipped,
    [...PLUGIN_FILES, ...SERVER_FILES].map((f) => `design-iq-local/${f}`).sort(),
    "the plugin's files and the server, no widgets, nothing else",
  );
  for (const f of ["hooks/hooks.json", "hooks/guard.mjs"]) {
    assert.equal(inZip(f), inSource(f), `${f} as in apps/local/plugin`);
  }
  if (existsSync(MCPB_SERVER)) {
    for (const f of SERVER_FILES) {
      assert.ok(
        readFileSync(join(root, f)).equals(readFileSync(join(MCPB_SERVER, f.slice("server/".length)))),
        `${f}: the .mcpb's server, byte for byte`,
      );
    }
  } else {
    t.diagnostic("no apps/local/dist/mcpb: the server's bytes are not compared");
  }
});

test(
  "the notices: every server file that bundles kit/manhattan.ts carries diagram-js's, every one that bundles " +
    "path-intersection its licence and NOTICE, and one does each",
  { skip: SKIP },
  () => {
    const scripts = SERVER_FILES.filter((f) => f.endsWith(".js")).map((f) => [f, inZip(f)] as const);
    for (const { code, name, lines } of NOTICES) {
      const bundling = scripts.filter(([, text]) => name.test(text));
      assert.ok(bundling.length > 0, `a server file bundles ${code}`);
      for (const [f, text] of bundling) {
        for (const line of lines)
          assert.ok(
            unindented(text).includes(unindented(line)),
            `${f}: the notice of ${code}, ${JSON.stringify(line)}`,
          );
      }
    }
  },
);

test("the copies name node, not npx: .mcp.json, plugin.json and the skill's prerequisite", { skip: SKIP }, () => {
  assert.deepEqual(JSON.parse(inZip(".mcp.json")), {
    mcpServers: {
      "designiq-local": { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server/index.js", "--kind", "plugin"] },
    },
  });

  const manifest = JSON.parse(inZip(".claude-plugin/plugin.json")) as Record<string, unknown>;
  const source = JSON.parse(inSource(".claude-plugin/plugin.json")) as Record<string, unknown>;
  assert.equal(manifest.name, "design-iq-local");
  assert.equal(manifest.version, pkg.version);
  assert.match(String(manifest.description), /Needs Node 20 or later\.$/, "plugin.json: Node 20, no npx");
  assert.deepEqual(
    { ...manifest, description: undefined },
    { ...source, description: undefined },
    "plugin.json differs from the source in its description only",
  );

  const skill = inZip("skills/designiq-local/SKILL.md");
  assert.doesNotMatch(skill, /\bnpx\b/, "the skill names no npx");
  assert.ok(!skill.includes("x-release-please"), "the skill's copy carries no release-please marker");
  const prerequisite = /^## Before you start: Node 20\n[\s\S]*?(?=^## )/m.exec(skill)?.[0] ?? "";
  assert.match(prerequisite, /`server\/index\.js`/, "the prerequisite names the bundled server");
  assert.match(prerequisite, /start with\s+`node`/, "the prerequisite: the server and the hook start with node");
  assert.match(prerequisite, /Node 20 or later on the `PATH`/, "the prerequisite: Node 20 or later on the PATH");
  const rest = (text: string): string => text.replace(/^## Before you start:[^\n]*\n[\s\S]*?(?=^## )/m, "");
  assert.equal(rest(skill), rest(inSource("skills/designiq-local/SKILL.md")), "the rest of the skill as in the source");
});

test("initialize and tools/list: the model-visible tools only, no ui:// resource", { skip: SKIP }, async () => {
  assert.equal(s.client.getServerVersion()?.name, "designiq-local");
  assert.equal(s.client.getServerVersion()?.version, pkg.version);
  assert.ok((s.client.getInstructions() ?? "").length > 200, "the server instructions");
  const { tools } = await s.client.listTools();
  const names = tools.map((t) => t.name);
  for (const t of ["whereami", "use_folder", "list_models", "get_outline", "validate", "edit_model", "edit_text"]) {
    assert.ok(names.includes(t), `${t} is listed`);
  }
  for (const t of OPEN_TOOLS) assert.ok(names.includes(t), `${t} is listed`);
  for (const t of [...APP_ONLY, "modeler_state"]) assert.ok(!names.includes(t), `${t} is not listed`);
  for (const t of tools) {
    const visibility = (t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? [];
    assert.ok(!visibility.includes("app"), `${t.name}: not app-only`);
    assert.equal((t._meta as { ui?: unknown } | undefined)?.ui, undefined, `${t.name}: no ui meta`);
  }
  const manifest = join(APP, "dist/mcpb/manifest.json");
  if (existsSync(manifest)) {
    const listed = (JSON.parse(readFileSync(manifest, "utf8")) as { tools: { name: string }[] }).tools;
    // modeler_state is the mcpb kind's only: the plugin kind shows no modeler
    assert.ok(
      listed.some((t) => t.name === "modeler_state"),
      "the .mcpb lists modeler_state",
    );
    assert.deepEqual(
      names,
      listed.map((t) => t.name).filter((n) => n !== "modeler_state"),
      "the model-visible tools the .mcpb lists, but modeler_state",
    );
  }
  if (s.client.getServerCapabilities()?.resources !== undefined) {
    const { resources } = await s.client.listResources();
    assert.deepEqual(
      resources.filter((r) => r.uri.startsWith("ui://")).map((r) => r.uri),
      [],
      "no ui:// resource",
    );
  }
  const node = spawnSync(NODE, ["--version"], { encoding: "utf8" }).stdout.trim();
  assert.ok(
    s.stderr.some((l) => l.includes(`ready: kind plugin (--kind plugin), version ${pkg.version}, node ${node};`)),
    `the zip's server runs on ${node}`,
  );
});

test(
  "whereami says kind plugin and the folder of its working directory; list_models answers",
  { skip: SKIP },
  async (t) => {
    const where = await s.call("whereami");
    assert.equal(where.isError, false, "whereami answered");
    const server = where.structured?.server as { kind: string; node: string; version: string };
    assert.equal(server.kind, "plugin", "whereami: kind plugin");
    assert.equal(server.version, pkg.version, "whereami: the package's version");
    assert.equal(server.node, spawnSync(NODE, ["--version"], { encoding: "utf8" }).stdout.trim(), "whereami: the node");
    assert.match(where.text, /^Miragon Design \S+, kind plugin \(--kind plugin\)/, "whereami: the first line");
    // the .mcpb's server, so the .mcpb's commit, in the build line as in server.build
    const build = (where.structured?.server as { build?: { from?: string; commit?: string | null } }).build;
    assert.equal(build?.from, "bundle", "whereami: a bundle, not the source");
    assert.match(
      where.text.split("\n")[1] ?? "",
      new RegExp(`^build: commit ${build?.commit ?? "unknown"}\\b`),
      "whereami: the build line",
    );
    // a zip left in dist/ from an earlier commit names that one: said, not failed (test/mcpb-smoke.test.ts)
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: APP, encoding: "utf8" });
    const commit = head.status === 0 ? head.stdout.trim().slice(0, 7) : undefined;
    if (commit !== undefined && build?.commit !== commit) {
      t.diagnostic(
        `the zip names commit ${String(build?.commit)}, this checkout is at ${commit}: build:mcpb and then build:plugin-zip build it anew`,
      );
    }
    const current = where.structured?.current as { root?: string; via?: string };
    assert.equal(current.root, realpathSync.native(content), "whereami: the content copy");
    assert.equal(current.via, "d", "whereami: found from the working directory");

    const listed = await s.call("list_models");
    assert.equal(listed.isError, false, "list_models answered");
    const paths = (listed.structured?.models as Array<{ path: string }>).map((m) => m.path);
    for (const p of [BPMN, DMN, STORM, VC]) assert.ok(paths.includes(p), `list_models lists ${p}`);
  },
);

test("edit_model on a Value Chain runs on the zip's change worker", { skip: SKIP }, async () => {
  const edited = await s.call("edit_model", { path: VC, ops: [{ op: "add", kind: "step", name: "Take the order" }] });
  assert.equal(edited.isError, false, `edit_model answered (${String(edited.structured?.code ?? "")})`);
  assert.equal(edited.structured?.written, true, "edit_model: written");
  assert.match(readFileSync(join(content, VC), "utf8"), /"name": "Take the order"/, "edit_model: on disk");
});

test("the zip's guard, run as its hooks.json says, denies a Read of the .bpmn", { skip: SKIP }, () => {
  const hooks = JSON.parse(inZip("hooks/hooks.json")) as HooksJson;
  const entry = hooks.hooks.PreToolUse?.find((e) => e.matcher.split("|").includes("Read"));
  assert.ok(entry, "a PreToolUse entry matches Read");
  const hook = entry.hooks[0]!;
  assert.equal(hook.type, "command");
  // Claude Code puts the plugin's folder into the command and its environment, and runs it in a shell
  const run = (file: string) => {
    const r = spawnSync(expand(hook.command), {
      shell: true,
      input: JSON.stringify(hookInput("Read", { file_path: join(content, file) }, content)),
      env: guardEnv({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PROJECT_DIR: content, PATH }),
      cwd: content,
      encoding: "utf8",
      timeout: (hook.timeout ?? 60) * 1000,
    });
    return guardDecision(r.status, r.stdout ?? "", r.stderr ?? "");
  };
  const denied = run(BPMN);
  assert.ok(denied.denied, "Read of the .bpmn: denied");
  assert.ok(denied.reason.includes("designIQ"), "the reason names designIQ");
  assert.ok(denied.reason.includes("get_outline"), "the reason points to the server's tools");
  assert.ok(denied.reason.includes("Use the Miragon Design tools"), "by the name the user sees");
  assert.ok(!(denied.stdout + denied.stderr).includes(hidden), "no file text in the guard's output");
  const allowed = run("README.md");
  assert.ok(allowed.code === 0 && !allowed.denied && allowed.stdout.trim() === "", "Read of README.md: no decision");
});

test(
  "the sweep: no model-visible result carries the canary; stdout the protocol, stderr no stack",
  { skip: SKIP },
  () => {
    assert.ok(recorded.filter((r) => r.visible).length >= 2, "the sweep has results to look at");
    assert.deepEqual(leaks(recorded, [hidden]), [], "the canary in a model-visible result");
    assert.deepEqual(s.protocolErrors, [], "stdout carried JSON-RPC only");
    const bad = s.stderr.filter((line) => line.includes(hidden) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, "stderr carries the canary or a stack");
  },
);
