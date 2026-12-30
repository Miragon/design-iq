#!/usr/bin/env node
/**
 * designIQ local's composition root (ADR 0010): the only place that reads argv and
 * the environment and constructs the adapters.
 *
 *   designiq-local [--kind mcpb|plugin] [--root <dir>] [--widgets <dir>] [--key-dir <dir>]
 *                  [--engine-worker <file>]
 *   designiq-local rotate-key [--key-dir <dir>]
 *
 * --kind     plugin (the default: the Claude Code plugin, no widgets, no app-only
 *            tools) or mcpb (the Claude Desktop extension: the widget resources,
 *            the app-only tools and the widget key)
 * --root     the content repository, like DESIGNIQ_ROOT (rule a of the folder
 *            detection; a development override, and it wins over the variable)
 * --widgets  the folder holding the modeler widget file (LOCAL_WIDGET.file,
 *            mcp-app-local.html); default: next to this file, its widgets/ folder, or
 *            apps/web/dist in the monorepo
 * --key-dir  the folder of the widget key file; default: next to this file
 * --engine-worker  the BPMN engine's worker script (@designiq/model-engines
 *            engine-worker.ts, or a bundle's own worker entry); default: the
 *            bundled worker next to this file in the .mcpb, else the one next to
 *            the engine's module (ENGINE_WORKER_URL)
 *
 * Environment: DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR (the launch folder of Claude Code),
 * DESIGNIQ_DEBUG (an unexpected error's stack goes to stderr), SystemRoot and
 * LOCALAPPDATA (with process.execPath, the desktop app's fixed start folder), and for
 * the designIQ workspace, the state file of the recent folders and, in the mcpb kind,
 * the modelers' records beside it (domain/places.ts) USERPROFILE, LOCALAPPDATA,
 * XDG_STATE_HOME and DESIGNIQ_STATE_DIR (the state file's folder, tests), which also
 * holds the agent's record instead of ~/.designiq (api/design-iq-agents.ts agentsFolder).
 *
 * stdout is the MCP protocol: the stdio transport is the only writer. The log goes
 * to stderr, one prefixed line per entry, never file text or the widget key. The
 * transport takes a request as large as a modeler's save of a text within the size
 * cap (requestMaxBytes, domain/content-parts.ts), not only the SDK's 10 MiB, and
 * reads stdin as whole lines (adapters/stdio/line-reader.ts), so the read of such
 * a request costs as much as its bytes, not their square.
 *
 * The BPMN engine (one per process) starts its worker thread with the first BPMN
 * call; the registered engines of the other notations (@designiq/model-engines/engines)
 * and the gate around them run in a worker thread of their own (WorkerRunner, the
 * change worker), started with the first change of such a model, and the store's
 * save gate on every save in another one (a second WorkerRunner on the same
 * worker script), started with the first save, so that a save never waits behind
 * an attempt. That second one also reads the outline ids of a large text a
 * change, a save or validate sanitizes findings with (application/outline-ids.ts),
 * and the decision tools read a stored decision there (its view, its analysis).
 * An attempt or a save near the size cap does not keep this thread from answering
 * (docs/local-designiq-phase-2.md, G9). All three are ended when the client
 * closes the connection or on SIGINT, SIGTERM and SIGHUP; the agent's record goes
 * then too, and on every other exit but a kill.
 */
import { homedir } from "node:os";
import path, { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import { ENGINES } from "@designiq/model-engines/engines";
import { BpmnEngine, WorkerRunner } from "@designiq/model-engines/node";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

import { agentsFolder } from "../api/design-iq-agents.ts";
import manifest from "../package.json" with { type: "json" };
import { fsAgentRecords } from "./adapters/fs/agent-records.ts";
import { fsFolderProbe } from "./adapters/fs/folder-probe.ts";
import { fsImportSource } from "./adapters/fs/import-source.ts";
import { fsModelers } from "./adapters/fs/modelers.ts";
import { fsRecents } from "./adapters/fs/recents.ts";
import { fsRepoInit } from "./adapters/fs/repo-init.ts";
import { FileContentStore, MAX_DOC_BYTES } from "./adapters/fs/store.ts";
import { loadWidgetFiles } from "./adapters/fs/widget-files.ts";
import { keyMatches, keyRotated, loadWidgetKey, rotateWidgetKey, widgetKeyGuard } from "./adapters/fs/widget-key.ts";
import { LineReader } from "./adapters/stdio/line-reader.ts";
import { idsReader } from "./application/outline-ids.ts";
import { buildFacts } from "./domain/build.ts";
import { requestMaxBytes } from "./domain/content-parts.ts";
import type { Kind } from "./domain/folder.ts";
import { caseInsensitive, defaultWorkspace, modelersDir, type PlacesInput, stateFile } from "./domain/places.ts";
import type { WidgetDeps } from "./mcp/context.ts";
import { createLocalServer } from "./mcp/create-server.ts";
import { unexpectedLine } from "./mcp/errors.ts";

const TAG = "[designiq-local]";
const log = (line: string): void => {
  process.stderr.write(`${TAG} ${line.replace(/\r?\n/g, " | ")}\n`);
};

/** the folder of this file: __dirname in a CommonJS bundle, import.meta.url when run as ESM (source or bundle) */
const HERE = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));

/** set by the .mcpb build (scripts/build-mcpb.ts): the file name of the bundled BPMN
 *  worker next to this file; undefined when run from source */
declare const DESIGNIQ_BUNDLED_ENGINE_WORKER: string | undefined;
const BUNDLED_ENGINE_WORKER =
  typeof DESIGNIQ_BUNDLED_ENGINE_WORKER === "string" ? join(HERE, DESIGNIQ_BUNDLED_ENGINE_WORKER) : undefined;
/** likewise the bundled change worker (the registered engines' thread); undefined when run from source, where
 *  the runner takes the one next to its module (@designiq/model-engines CHANGE_WORKER_URL) */
declare const DESIGNIQ_BUNDLED_CHANGE_WORKER: string | undefined;
const BUNDLED_CHANGE_WORKER =
  typeof DESIGNIQ_BUNDLED_CHANGE_WORKER === "string" ? join(HERE, DESIGNIQ_BUNDLED_CHANGE_WORKER) : undefined;

/** set by the .mcpb build (scripts/build-files.ts buildStamp): the commit the bundle was built from, as seven hex
 *  digits with "-dirty" when a tracked file had changes, or "unknown" when the build found no git checkout of
 *  designIQ; undefined when run from source, which runs no git (domain/build.ts) */
declare const DESIGNIQ_BUILD_COMMIT: string | undefined;
const BUILD = buildFacts(typeof DESIGNIQ_BUILD_COMMIT === "string" ? DESIGNIQ_BUILD_COMMIT : undefined);

interface Options {
  readonly command: "serve" | "rotate-key";
  readonly kind: Kind;
  readonly kindSource: string;
  readonly root?: string;
  readonly widgets?: string;
  readonly keyDir?: string;
  readonly engineWorker?: string;
  readonly warnings: readonly string[];
}

function parseArgs(argv: readonly string[]): Options {
  const warnings: string[] = [];
  const values = new Map<string, string>();
  let command: Options["command"] = "serve";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "rotate-key" && i === 0) {
      command = "rotate-key";
      continue;
    }
    const m = /^--(kind|root|widgets|key-dir|engine-worker)(?:=(.*))?$/.exec(arg);
    if (!m) {
      warnings.push(`unknown argument ${JSON.stringify(arg)} ignored`);
      continue;
    }
    const name = m[1] ?? "";
    const value = m[2] ?? argv[++i];
    if (value === undefined || value === "") warnings.push(`--${name} needs a value`);
    else values.set(name, value);
  }
  const rawKind = values.get("kind");
  let kind: Kind = "plugin";
  let kindSource = "default";
  if (rawKind === "mcpb" || rawKind === "plugin") {
    kind = rawKind;
    kindSource = `--kind ${rawKind}`;
  } else if (rawKind !== undefined) {
    warnings.push(`--kind ${JSON.stringify(rawKind)} not understood (mcpb or plugin); running as plugin`);
  }
  return {
    command,
    kind,
    kindSource,
    root: values.get("root"),
    widgets: values.get("widgets"),
    keyDir: values.get("key-dir"),
    engineWorker: values.get("engine-worker"),
    warnings,
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  for (const w of opts.warnings) log(`warning: ${w}`);
  const version = manifest.version;
  const keyDir = resolve(opts.keyDir ?? HERE);

  if (opts.command === "rotate-key") {
    const rotated = await rotateWidgetKey(keyDir, version, { platform: process.platform });
    log(
      `new widget key (${rotated.source}). A designIQ server that is running refuses its modelers from now on ` +
        "and serves the new key only after a restart: restart it (quit and reopen Claude Desktop), then open the " +
        "models again",
    );
    return;
  }

  // Node prints its own warnings over several unprefixed lines: one log line instead
  process.removeAllListeners("warning");
  process.on("warning", (w) => log(`node warning: ${w.name}: ${String(w.message).split("\n")[0] ?? ""}`));
  process.on("uncaughtException", (e) => {
    log(unexpectedLine("server", e));
    process.exit(1);
  });
  process.on("unhandledRejection", (e) => log(unexpectedLine("server (unhandled rejection)", e)));

  const debugValue = process.env.DESIGNIQ_DEBUG?.trim();
  const debug = debugValue !== undefined && debugValue !== "" && debugValue !== "0";

  let widgets: WidgetDeps | undefined;
  if (opts.kind === "mcpb") {
    const candidates = opts.widgets ? [opts.widgets] : [HERE, join(HERE, "widgets"), resolve(HERE, "../../web/dist")];
    // designIQ local's one widget, never the Live Host's seven: each opens one notation, so a model of another one
    // chosen in its Open… would end on a refused read
    const files = loadWidgetFiles(candidates, [LOCAL_WIDGET.file]);
    const key = await loadWidgetKey(keyDir, version, { platform: process.platform });
    const keyKept = !key.source.startsWith("this process only");
    const keyGuard = keyKept ? widgetKeyGuard(process.platform) : undefined;
    widgets = {
      dir: files.dir,
      html: files.html,
      key: key.key,
      keyKept,
      ...(keyGuard !== undefined ? { keyGuard } : {}),
      matches: (given) => keyMatches(given, key.key),
      // a key only this process holds has no file rotate-key could write another one to
      ...(keyKept ? { rotated: keyRotated(keyDir, key.key) } : {}),
    };
    const html = files.html.get(LOCAL_WIDGET.file);
    log(
      html === undefined
        ? `modeler widget: ${LOCAL_WIDGET.file} not found (looked in ${files.searched.join(", ")}); ` +
            "the open tools answer without a modeler"
        : `modeler widget: ${LOCAL_WIDGET.file}, ${Buffer.byteLength(html)} bytes, from ${files.dir}`,
    );
    log(`widget key: ${key.source}`);
  }

  // one engine per process; its worker thread starts with the first BPMN call
  const engineWorker = opts.engineWorker ?? BUNDLED_ENGINE_WORKER;
  const bpmnEngine = new BpmnEngine(engineWorker ? { workerUrl: pathToFileURL(resolve(engineWorker)) } : {});
  // the registered engines and their gate: one worker thread, started with the first change of such a model;
  // the store's save gate: another one, started with the first save, so a save never waits behind an attempt
  const changeWorker = BUNDLED_CHANGE_WORKER ? { workerUrl: pathToFileURL(BUNDLED_CHANGE_WORKER) } : {};
  const changeRunner = new WorkerRunner(changeWorker);
  const saveGates = new WorkerRunner(changeWorker);
  let closing = false;
  const closeEngine = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await Promise.all([
      bpmnEngine.close().catch((e: unknown) => log(unexpectedLine("BPMN engine close", e))),
      changeRunner.close().catch((e: unknown) => log(unexpectedLine("model engine close", e))),
      saveGates.close().catch((e: unknown) => log(unexpectedLine("save gate close", e))),
    ]);
  };
  // the agent's record, which open modelers read: its folder is the same for every program of the user
  const agentsDir = agentsFolder({
    platform: process.platform,
    env: { DESIGNIQ_STATE_DIR: process.env.DESIGNIQ_STATE_DIR },
    home: homedir(),
  });
  const agentRecords =
    agentsDir !== undefined ? fsAgentRecords(agentsDir, log, { platform: process.platform }) : undefined;
  process.once("exit", () => agentRecords?.close());

  // SIGHUP: a closed terminal would end the process without its exit handlers. `on`, not `once`: a closed terminal
  // sends it twice (the shell and the system), and the second one would end the process before they ran
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      agentRecords?.close();
      void closeEngine().finally(() => process.exit(0));
    });
  }

  // the designIQ workspace and the recent folders: paths only, the state file read on the first call that needs it
  const placesInput: PlacesInput = {
    platform: process.platform,
    home: homedir(),
    env: {
      USERPROFILE: process.env.USERPROFILE,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      XDG_STATE_HOME: process.env.XDG_STATE_HOME,
      DESIGNIQ_STATE_DIR: process.env.DESIGNIQ_STATE_DIR,
    },
    path,
  };

  const { server } = createLocalServer({
    kind: opts.kind,
    version,
    env: {
      designiqRoot: opts.root ?? process.env.DESIGNIQ_ROOT,
      claudeProjectDir: process.env.CLAUDE_PROJECT_DIR,
      cwd: process.cwd(),
      home: homedir(),
      systemRoot: process.env.SystemRoot,
      execPath: process.execPath,
      localAppData: process.env.LOCALAPPDATA,
    },
    probe: fsFolderProbe,
    places: {
      workspace: defaultWorkspace(placesInput),
      caseInsensitive: caseInsensitive(process.platform),
      recents: fsRecents(stateFile(placesInput), log, { platform: process.platform }),
    },
    // the save gate off this thread too: near the cap it is a board's longest step on it (G9)
    store: new FileContentStore({
      platform: process.platform,
      gate: (text, request) => saveGates.contentGate(text, request),
    }),
    // a stored decision the decision tools read, on the save gate's thread: near the cap its read takes most of a
    // second and its analysis more, which the decision modeler asks for on every load and after its saves (G9)
    decisions: {
      view: (path, text) => saveGates.decisionView(path, text),
      analysis: (path, text) => saveGates.decisionAnalysis(path, text),
    },
    repoInit: fsRepoInit,
    importSource: fsImportSource({ caseInsensitive: caseInsensitive(process.platform) }),
    engines: { bpmn: bpmnEngine, runner: changeRunner, registry: ENGINES },
    // a large text's outline ids (the sanitizer keeps only those) off this thread too, beside the saves: near the cap
    // the longest step left on it (G9)
    outlineIds: idsReader((path, text) => saveGates.graphIds(path, text)),
    ...(widgets ? { widgets } : {}),
    // the mcpb kind's modelers remember what they show, beside the state file: paths and times only
    ...(opts.kind === "mcpb"
      ? { modelers: fsModelers(modelersDir(placesInput), log, { platform: process.platform }) }
      : {}),
    ...(agentRecords ? { agentRecords } : {}),
    log,
    debug,
    runtime: {
      pid: process.pid,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      startedAt: new Date().toISOString(),
      kindSource: opts.kindSource,
      envNames: Object.keys(process.env)
        .filter((k) => /^(DESIGNIQ_|CLAUDE|MCP_)/.test(k))
        .sort(),
      build: BUILD,
    },
  });
  // the SDK's stdio reader takes 10 MiB in one message and closes the connection past it: a modeler's save of a
  // text near the size cap may take more once JSON escapes it (domain/content-parts.ts). It reads whole lines,
  // which it then joins and searches once each (adapters/stdio/line-reader.ts)
  const maxRequestBytes = requestMaxBytes(MAX_DOC_BYTES);
  const lines = new LineReader(maxRequestBytes);
  const transport = new StdioServerTransport(lines, process.stdout, { maxBufferSize: maxRequestBytes });
  // what the transport does with an error of its own stdin
  process.stdin.on("error", (e) => transport.onerror?.(e));
  process.stdin.pipe(lines);
  server.server.onclose = () => {
    // as the transport pauses its stdin once closed
    process.stdin.unpipe(lines);
    process.stdin.pause();
    agentRecords?.close();
    void closeEngine();
  };
  await server.connect(transport);
  log(
    `ready: kind ${opts.kind} (${opts.kindSource}), version ${version}, node ${process.version}` +
      `${opts.root ? `, --root ${opts.root}` : ""}${opts.engineWorker ? `, --engine-worker ${opts.engineWorker}` : ""}; ` +
      "the folder is found on the first call",
  );
}

main().catch((e: unknown) => {
  log(unexpectedLine("start", e));
  process.exit(1);
});
