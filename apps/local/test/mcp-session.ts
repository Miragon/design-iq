/**
 * The server as a client sees it: designIQ local started over stdio (node
 * src/server.ts, as the plugin's .mcp.json starts it from source) and driven with
 * @modelcontextprotocol/client. A session that declares the MCP Apps extension in
 * the mcpb kind plays host and widget at once: it reads the widget key from the
 * `ui://` resource, as a host does to render the widget, and sends it on app-only
 * calls. Every result, error text and stderr line is recorded for the leak sweeps.
 *
 * The server's environment is the SDK's default (HOME, PATH, ...) plus what a test
 * names, with HOME (and USERPROFILE) moved to a folder of its own and the state file of
 * the recent folders to another (DESIGNIQ_STATE_DIR): no CLAUDE_* or DESIGNIQ_* of the
 * shell running the tests reaches it, and no session reads or writes the runner's
 * state. A test that shares a state folder between sessions names it in `env`.
 */
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LOCAL_WIDGET, MCP_APP_WIDGETS, WIDGET_FILES } from "@designiq/mcp-kit/widgets";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { CANARY_FORM, CANARY_FRAGMENT, canaryFragments, squeezed } from "./fixtures.ts";
import { tempDir } from "./temp-dir.ts";

export const SERVER = fileURLToPath(new URL("../src/server.ts", import.meta.url));
export const EXAMPLE = fileURLToPath(new URL("../../../process-documentation", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../../../packages/notations/test/fixtures/", import.meta.url));
export const WEB_DIST = fileURLToPath(new URL("../../web/dist", import.meta.url));

export const APP_ONLY = [
  "get_model_content",
  "save_model_content",
  "model_version",
  "get_decision_tests",
  "save_decision_tests",
  "widget_list_models",
  "widget_list_folder",
  "widget_create_model",
  "widget_modeler_state",
  "widget_modeler_moved",
] as const;
export const OPEN_TOOLS = MCP_APP_WIDGETS.map((w) => w.tool);
export const UI_EXTENSION = { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } };

/** file syntax no model-visible result may carry */
export const FILE_SYNTAX: readonly (string | RegExp)[] = [
  "<bpmn:",
  "<dmn:",
  "<?xml",
  "<definitions",
  '"waypoints"',
  '"position"',
  '"bounds"',
  '{"kind":"node"',
  /\[\d+(\.\d+)?, ?\d+(\.\d+)?\]/,
];

export interface Recorded {
  /** label, tool and argument names: never argument values, never the text */
  readonly where: string;
  /** the result as JSON, as it crosses the wire */
  readonly text: string;
  /**
   * its text blocks decoded, as the model reads them: in the JSON a quote inside a
   * text block is escaped, so '"waypoints"' or '{"kind":"node"' would never match there
   */
  readonly decoded?: string;
  /** a model-visible result (not an app-only tool's) */
  readonly visible: boolean;
}

export interface ToolAnswer {
  readonly isError: boolean;
  readonly text: string;
  readonly structured: Record<string, unknown> | undefined;
  readonly meta: Record<string, unknown> | undefined;
  /** the whole result as JSON, for the sweeps */
  readonly raw: string;
}

/** an answer to a form; a type, not an interface, so it carries the index signature the SDK's result has */
export type ElicitAnswer = {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, string | number | boolean | string[]>;
};

export interface SessionOptions {
  readonly kind?: "mcpb" | "plugin";
  /** declare io.modelcontextprotocol/ui (and, in the mcpb kind, play the widget) */
  readonly ui?: boolean;
  /** offer these folders as roots */
  readonly roots?: readonly string[];
  readonly listChanged?: boolean;
  /** declare form elicitation and answer every request with this (a promise: a person who takes a while) */
  readonly elicit?: (message: string) => ElicitAnswer | Promise<ElicitAnswer>;
  readonly env?: Record<string, string>;
  readonly cwd?: string;
  /** the widget folder (--widgets); default: a fixture folder with the seven marker files */
  readonly widgets?: string;
  readonly keyDir?: string;
  readonly extraArgs?: readonly string[];
  /** start this instead of src/server.ts (a built bundle); its arguments are taken as given */
  readonly launch?: { readonly command: string; readonly args: readonly string[] };
  /** the client's name in initialize (clientInfo.name), as a host names its connection; default designiq-local-test */
  readonly clientName?: string;
}

let fixtureWidgets: string | undefined;

/**
 * apps/web/dist as the build leaves it, without the modelers: designIQ local's one widget file
 * (LOCAL_WIDGET) and the Live Host's seven (WIDGET_FILES), each with the boot marker. designIQ local
 * serves the one and never the seven.
 */
export function widgetFixture(): string {
  if (fixtureWidgets !== undefined) return fixtureWidgets;
  const dir = join(tempDir("designiq-widgets-"), "dist");
  mkdirSync(dir, { recursive: true });
  for (const file of [...WIDGET_FILES, LOCAL_WIDGET.file]) {
    writeFileSync(
      join(dir, file),
      `<!doctype html><html><head><script>window.DESIGNIQ_BOOT = "__DESIGNIQ_BOOT__";</script></head>` +
        `<body>fixture ${file}</body></html>\n`,
    );
  }
  fixtureWidgets = dir;
  return dir;
}

/** a temp copy of process-documentation (its models and designiq.yml, without dot folders) */
export function exampleCopy(name = "content"): string {
  const dest = join(tempDir("designiq-local-mcp-"), name);
  cpSync(EXAMPLE, dest, { recursive: true, filter: (src) => src === EXAMPLE || !basename(src).startsWith(".") });
  return dest;
}

/**
 * exampleCopy with the notations' fixtures beside its models (packages/notations/test/fixtures): a model of each of
 * the seven notations a modeler opens, and a board
 */
export function exampleWithFixtures(name = "content"): string {
  const content = exampleCopy(name);
  for (const file of ["sample.tt", "conference.cm.json", "porter.vc.json", "overview.board", "tea.owm"])
    cpSync(join(FIXTURES, file), join(content, "processes", file));
  return content;
}

/** a folder for the server's HOME, outside every repository of the test */
export function homeDir(): string {
  return tempDir("designiq-home-");
}

export class Session {
  readonly label: string;
  readonly client: Client;
  readonly stderr: string[];
  readonly recorded: Recorded[];
  readonly roots: string[];
  /** what the client could not read as the protocol (a stray line on stdout, a broken message) */
  readonly protocolErrors: string[];
  /** the widget key the session read from the ui:// resource (mcpb, UI declared) */
  key: string | undefined;
  /** every ui:// resource text the session read */
  readonly resources: Map<string, string>;

  private constructor(label: string, client: Client, stderr: string[], recorded: Recorded[], roots: string[]) {
    this.label = label;
    this.client = client;
    this.stderr = stderr;
    this.recorded = recorded;
    this.roots = roots;
    this.protocolErrors = [];
    this.key = undefined;
    this.resources = new Map();
  }

  static async open(label: string, recorded: Recorded[], opts: SessionOptions = {}): Promise<Session> {
    const kind = opts.kind ?? "mcpb";
    const args = [SERVER, "--kind", kind, "--key-dir", opts.keyDir ?? tempDir("designiq-key-")];
    if (kind === "mcpb") args.push("--widgets", opts.widgets ?? widgetFixture());
    args.push(...(opts.extraArgs ?? []));
    const home = opts.env?.HOME ?? homeDir();
    const transport = new StdioClientTransport({
      command: opts.launch?.command ?? process.execPath,
      args: opts.launch ? [...opts.launch.args] : args,
      env: { HOME: home, USERPROFILE: home, DESIGNIQ_STATE_DIR: tempDir("designiq-state-"), ...(opts.env ?? {}) },
      cwd: opts.cwd ?? tempDir("designiq-cwd-"),
      stderr: "pipe",
    });
    const stderr: string[] = [];
    transport.stderr?.on("data", (d: Buffer) => {
      for (const line of String(d).split("\n")) if (line.trim() !== "") stderr.push(line);
    });
    const capabilities: Record<string, unknown> = {};
    if (opts.roots !== undefined) capabilities.roots = { listChanged: opts.listChanged ?? true };
    if (opts.elicit !== undefined) capabilities.elicitation = { form: {} };
    if (opts.ui) capabilities.extensions = UI_EXTENSION;
    const client = new Client({ name: opts.clientName ?? "designiq-local-test", version: "0.0.0" }, { capabilities });
    const session = new Session(label, client, stderr, recorded, [...(opts.roots ?? [])]);
    if (opts.roots !== undefined) {
      client.setRequestHandler("roots/list", async () => ({
        roots: session.roots.map((p) => ({ uri: pathToFileURL(p).href, name: basename(p) })),
      }));
    }
    const elicit = opts.elicit;
    if (elicit !== undefined) {
      client.setRequestHandler("elicitation/create", async (request) =>
        elicit(String((request.params as { message?: unknown }).message ?? "")),
      );
    }
    client.onerror = (e) => session.protocolErrors.push(e instanceof Error ? e.name : "error");
    await client.connect(transport);
    if (kind === "mcpb" && opts.ui) await session.readKey();
    return session;
  }

  /** what a host does to render a widget: read its ui:// resource, here for the key */
  async readKey(): Promise<void> {
    const listed = await this.client.listResources();
    for (const r of listed.resources) {
      const read = await this.client.readResource({ uri: r.uri });
      const first = read.contents[0];
      const text = first && "text" in first ? String(first.text) : "";
      this.resources.set(r.uri, text);
      this.key ??= /widgetKey\\":\\"([0-9a-f]{64})\\"/.exec(text)?.[1];
    }
  }

  /**
   * One tool call. App-only calls carry the session's key unless `key` says
   * otherwise (false: none; a string: that one).
   */
  async call(
    name: string,
    args: Record<string, unknown> = {},
    opts: { key?: string | false } = {},
  ): Promise<ToolAnswer> {
    const app = (APP_ONLY as readonly string[]).includes(name);
    const key = opts.key === undefined ? (app ? this.key : undefined) : opts.key || undefined;
    const where = `${this.label} ${name}(${Object.keys(args).join(",")})`;
    let result: Awaited<ReturnType<Client["callTool"]>>;
    try {
      result = await this.client.callTool({ name, arguments: key !== undefined ? { ...args, widgetKey: key } : args });
    } catch (e) {
      const text = String((e as Error | null)?.message ?? e);
      this.recorded.push({ where: `${where} threw`, text, visible: !app });
      return { isError: true, text, structured: undefined, meta: undefined, raw: text };
    }
    const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
    const text = content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
    const raw = JSON.stringify(result);
    this.recorded.push({ where, text: raw, decoded: text, visible: !app });
    return {
      isError: result.isError === true,
      text,
      structured: result.structuredContent as Record<string, unknown> | undefined,
      meta: result._meta as Record<string, unknown> | undefined,
      raw,
    };
  }

  /** an app-only call's JSON payload */
  async app<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    const answer = await this.call(name, args);
    if (answer.isError) throw new Error(`${this.label} ${name} failed: ${answer.text.slice(0, 300)}`);
    return JSON.parse(answer.text) as T;
  }

  /** change the roots and tell the server */
  async setRoots(next: readonly string[]): Promise<void> {
    this.roots.splice(0, this.roots.length, ...next);
    await this.client.sendRootsListChanged();
    await new Promise((done) => setTimeout(done, 300));
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

/** whether `text` holds one of `fragments` (canaryFragments), in any case: each run of hex digits, window by window */
function holdsFragment(text: string, fragments: ReadonlySet<string>, length: number): boolean {
  for (const [run] of text.toLowerCase().matchAll(/[0-9a-f]+/g)) {
    for (let i = 0; i + length <= run.length; i++) if (fragments.has(run.slice(i, i + length))) return true;
  }
  return false;
}

/**
 * The `where` of every recorded entry (`visible` only, unless `all`) that holds
 * one of `needles`, in its JSON or in its decoded text blocks. A canary (canary(),
 * CANARY_FORM) is found in part too: any CANARY_FRAGMENT characters in a row of
 * its random part, in any case, also where a line break, an escape or other
 * punctuation splits it (a cut copy, a wrapped line), so a hidden text cut short
 * is still found
 */
export function leaks(recorded: readonly Recorded[], needles: readonly (string | RegExp)[], all = false): string[] {
  const holds = (text: string, n: string | RegExp): boolean =>
    typeof n === "string" ? text.includes(n) : n.test(text);
  const fragments = new Set(
    needles.flatMap((n) => (typeof n === "string" && CANARY_FORM.test(n) ? canaryFragments(n) : [])),
  );
  const inPart = (r: Recorded): boolean =>
    fragments.size > 0 &&
    [r.text, ...(r.decoded === undefined ? [] : [r.decoded, squeezed(r.decoded)])].some((text) =>
      holdsFragment(text, fragments, CANARY_FRAGMENT),
    );
  return recorded
    .filter((r) => all || r.visible)
    .filter(
      (r) => needles.some((n) => holds(r.text, n) || (r.decoded !== undefined && holds(r.decoded, n))) || inPart(r),
    )
    .map((r) => r.where);
}
