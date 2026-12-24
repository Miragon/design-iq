/**
 * How designIQ local runs under the MCP Inspector (@modelcontextprotocol/inspector, the MCP
 * project's own client and MCP Apps host): what scripts/inspect.ts, which opens its web client for
 * a person, test/inspector.test.ts, which asks through its CLI, and test/inspector-widget.test.ts,
 * which drives the modelers in its web client, share.
 *
 * Everything the Inspector and the server write lies below the one folder a caller names: the
 * Inspector's storage directory and session file, the server's home folder, its state (the recent
 * folders, the modelers' records), its widget key and, for the .mcpb, the unpacked bundle. So no
 * run reads or writes ~/.mcp-inspector, a keychain (secrets stay in memory) or the state of the
 * designIQ local a person uses. The Inspector gets the shell's environment without the variables
 * that steer it (STEERING): one that opens the listener to the network, turns the token off or
 * names another storage directory must not reach it. The server gets none of the shell's DESIGNIQ_*:
 * the Inspector hands a stdio server a few safe variables and the ones named here.
 *
 * The web client binds 127.0.0.1 on free ports: one for the page, one for the MCP Apps sandbox (its
 * second origin) and one for apps with an origin of their own, which designIQ local does not ask for.
 *
 * A caller that endsInOrder() leaves none of this behind either when it is ended before its time: no
 * Inspector, no server, no folder.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";

import { MCPB_BUNDLE } from "../scripts/build-files.ts";
import { SERVER_NAME } from "../src/domain/names.ts";

const PACKAGE = createRequire(import.meta.url).resolve("@modelcontextprotocol/inspector/package.json");
const inspector = JSON.parse(readFileSync(PACKAGE, "utf8")) as { version: string; bin: Record<string, string> };
const LAUNCHER = join(dirname(PACKAGE), inspector.bin["mcp-inspector"]!);
export const INSPECTOR_VERSION = inspector.version;

const SERVER = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const WEB_DIST = fileURLToPath(new URL("../../web/dist", import.meta.url));

/** what the Inspector reads of the environment (its docs/environment-variables.md), but for the proxies and TLS roots */
const STEERING = /^(MCP_.*|DANGEROUSLY_.*|INSPECTOR_.*|ALLOWED_ORIGINS|HOST|CLIENT_PORT|SERVER_PORT)$/i;

/** a stdio server as a client's configuration names it */
export interface StdioServer {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

function serverEnv(content: string, dir: string): Record<string, string> {
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  return { DESIGNIQ_ROOT: content, DESIGNIQ_STATE_DIR: join(dir, "state"), HOME: home, USERPROFILE: home };
}

/** the server from source, in the kind Claude Desktop runs; `widgets`: where the modeler widget lies */
export function sourceServer(content: string, dir: string, widgets = WEB_DIST): StdioServer {
  const key = join(dir, "key");
  mkdirSync(key, { recursive: true });
  return {
    command: process.execPath,
    args: [SERVER, "--kind", "mcpb", "--key-dir", key, "--widgets", widgets],
    env: serverEnv(content, dir),
  };
}

/** whether apps/web is built: without its widget the open tools of a server from source answer without a modeler */
export const widgetBuilt = (): boolean => existsSync(join(WEB_DIST, LOCAL_WIDGET.file));

/** the built .mcpb, unpacked and started as Claude Desktop does it: the manifest's command line on this Node */
export async function bundledServer(content: string, dir: string): Promise<StdioServer> {
  // a space in the path, as in "Claude Extensions"
  const install = join(dir, "Claude Extensions", "design-iq-local");
  mkdirSync(install, { recursive: true });
  const { unpackExtension } = await import("@anthropic-ai/mcpb");
  if (!(await unpackExtension({ mcpbPath: MCPB_BUNDLE, outputDir: install, silent: true })))
    throw new Error(`${MCPB_BUNDLE} does not unpack`);
  const manifest = JSON.parse(readFileSync(join(install, "manifest.json"), "utf8")) as {
    server: { mcp_config: { args: string[] } };
  };
  return {
    command: process.execPath,
    args: manifest.server.mcp_config.args.map((a) => a.replaceAll("${__dirname}", install)),
    env: serverEnv(content, dir),
  };
}

/** the Inspector's session file with the one server, read-only to the Inspector (--config) */
function sessionFile(server: StdioServer, dir: string): string {
  const file = join(dir, "session.json");
  writeFileSync(file, `${JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "stdio", ...server } } }, null, 2)}\n`);
  return file;
}

function inspectorEnv(dir: string): NodeJS.ProcessEnv {
  const home = join(dir, "inspector");
  const storage = join(home, "storage");
  mkdirSync(storage, { recursive: true });
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name))),
    // its defaults lie below the home folder: a path this file does not name lands here, not in the person's
    HOME: home,
    USERPROFILE: home,
    MCP_STORAGE_DIR: storage,
    MCP_INSPECTOR_OAUTH_STATE_PATH: join(storage, "oauth.json"),
    MCP_INSPECTOR_SECRET_STORE: "memory",
    MCP_AUTO_OPEN_ENABLED: "false",
  };
}

// ── processes, and their end ────────────────────────────────────────────────

const STOPS_WITHIN = 5_000;

/** the Inspector's processes that run now, each with what brings it to its end and settles once it is gone */
const running = new Map<ChildProcess, () => Promise<void>>();

/** a signal, or a runner that is gone, is ending this process: no run of the CLI starts any more */
let ending = false;

const exited = (child: ChildProcess): Promise<void> =>
  new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) done();
    else child.once("exit", () => done());
  });

/** settles when `child` has ended: by itself or by `signal`, if one is given, and killed when it takes too long */
async function endOf(child: ChildProcess, signal?: NodeJS.Signals): Promise<void> {
  if (signal !== undefined) child.kill(signal);
  const late = setTimeout(() => child.kill("SIGKILL"), STOPS_WITHIN);
  await exited(child);
  clearTimeout(late);
}

/** keeps `child` in `running` while it runs */
function started(child: ChildProcess, end: () => Promise<void>): void {
  running.set(child, end);
  child.once("exit", () => running.delete(child));
}

// an exit that waits for nobody (an exception nobody caught): the Inspector ends its servers itself
process.once("exit", () => {
  for (const child of running.keys()) child.kill("SIGTERM");
});

/**
 * Has this process end in order, with `code`, when a signal tells it to: first the Inspectors and with them their
 * servers, then process.exit, whose hooks remove the folders (temp-dir.ts), which nobody writes to any more. By
 * default a signal ends a process without its exit hooks: the Inspector and its servers would run on and the folders
 * stay. The same when stdout is gone: that is a test file whose runner was ended, by SIGHUP or SIGKILL without a
 * signal to it, and node:test ends it at its next report, without the exit hooks as well.
 *
 * Call it before the first folder is made. The answer says whether that end has begun.
 */
export function endsInOrder(code: number): () => boolean {
  const end = (): void => {
    if (ending) return;
    ending = true;
    void Promise.all([...running.values()].map((stop) => stop())).then(() => process.exit(code));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, end);
  process.stdout.on("error", end);
  return () => ending;
}

// ── the CLI ─────────────────────────────────────────────────────────────────

export interface CliAnswer {
  /** the Inspector's exit code: 0, 2 no app, 5 a tool's error, 6 a schema clients refuse, … (its CLI README) */
  readonly status: number;
  readonly stdout: string;
  /** the server's log, the Inspector's notes and, on a failure, its one-line error envelope */
  readonly stderr: string;
}

/** one run of the Inspector's CLI on `server`: a process of its own, with a server of its own */
export type Cli = (...args: string[]) => Promise<CliAnswer>;

export function inspectorCli(server: StdioServer, dir: string): Cli {
  const config = sessionFile(server, dir);
  const env = inspectorEnv(dir);
  return (...args) =>
    new Promise((done) => {
      if (ending) return;
      const child = execFile(
        process.execPath,
        [LAUNCHER, "--cli", "--config", config, "--server", SERVER_NAME, ...args],
        { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => done({ status: error ? (child.exitCode ?? -1) : 0, stdout, stderr }),
      );
      // left to finish, a second or two: ended by a signal it would leave its server to end after it, still writing
      started(child, () => endOf(child));
    });
}

// ── the web client ──────────────────────────────────────────────────────────

export interface WebInspector {
  /** the page to open: http://127.0.0.1:<port> */
  readonly url: string;
  /** settles when its process ends, by itself or by stop() */
  readonly ended: Promise<void>;
  /** what it printed, the server's log included */
  log(): string;
  stop(): Promise<void>;
}

/** `count` ports nobody listens on now: CLIENT_PORT must be a fixed one, the page's origin is derived from it */
async function freePorts(count: number): Promise<number[]> {
  const held = await Promise.all(
    Array.from({ length: count }, () => {
      const probe = createServer();
      return new Promise<typeof probe>((done, failed) => {
        probe.once("error", failed);
        probe.listen(0, "127.0.0.1", () => done(probe));
      });
    }),
  );
  const ports = held.map((probe) => (probe.address() as { port: number }).port);
  await Promise.all(held.map((probe) => new Promise((done) => probe.close(done))));
  return ports;
}

const STARTS_WITHIN = 30_000;

/** the Inspector's web client on `server`, listening; it connects when the page asks it to */
export async function startWebInspector(server: StdioServer, dir: string): Promise<WebInspector> {
  const [page, sandbox, app] = await freePorts(3);
  const child = spawn(process.execPath, [LAUNCHER, "--web", "--config", sessionFile(server, dir)], {
    env: {
      ...inspectorEnv(dir),
      HOST: "127.0.0.1",
      CLIENT_PORT: String(page),
      MCP_SANDBOX_PORT: String(sandbox),
      MCP_APP_ORIGIN_PORT: String(app),
      MCP_INSPECTOR_API_TOKEN: randomBytes(24).toString("hex"),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let printed = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d: Buffer) => (printed += String(d)));
  const ended = exited(child);
  const stop = (): Promise<void> => endOf(child, "SIGTERM");
  started(child, stop);

  const url = `http://127.0.0.1:${page}`;
  let gone = false;
  void ended.then(() => (gone = true));
  for (const deadline = Date.now() + STARTS_WITHIN; ;) {
    const up = await fetch(`${url}/healthz`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return { url, ended, stop, log: () => printed };
    if (gone || Date.now() > deadline) {
      await stop();
      throw new Error(`the MCP Inspector's web client did not start:\n${printed}`);
    }
    await pause(50);
  }
}
