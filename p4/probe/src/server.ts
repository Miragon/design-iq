/**
 * designIQ Probe's server: a stdio MCP server that serves two MCP-App views the way
 * designIQ local serves its modelers to Claude Desktop (apps/local/src/mcp/widgets.ts,
 * open-tools.ts, app-tools.ts, results.ts), and logs everything it sees, so that one
 * install answers how Claude Desktop treats such views.
 *
 *   node server/index.js [--kind mcpb] [--views <dir>]
 *
 * Model-visible tools: probe_open and probe_open_big (each mints a key and returns it
 * in the text, in structuredContent and in _meta), probe_state (what a view last
 * set) and probe_report (the whole log, summed up as plain text). App-only tools
 * (`_meta.ui.visibility: ["app"]`, bound to the small view's resource like designIQ
 * local's app-only tools to its first widget's): probe_log, probe_state_get,
 * probe_state_set. The same three again as *_big, bound to the big view's resource:
 * the big view falls back to them only when the host refuses the small view's, so
 * the log shows whether a host lets a view call tools bound to another view.
 *
 * The views are read once from server/views (VIEW_FILES), their `ui://` URIs carry a
 * hash of the served HTML, and their read content asks for the side panel
 * (`preferredDisplayMode: "fullscreen"`), as designIQ local's do.
 *
 * The log (store.ts): process start and exit, initialize, every tools/call (name,
 * arguments, params._meta, JSON-RPC id), every resources/read and every other
 * incoming message but ping, by observing the transport's messages before the SDK
 * handles them. A probe_log call's `data` is logged once, in its view.* line; what
 * probe_state answered is logged as state-read. Paths name the home folder `~`, a
 * label keeps its first LABEL_MAX characters, and argv is not logged (its kind is).
 *
 * stdout is the protocol: nothing here writes to it but the stdio transport.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { type CallToolResult, type JSONRPCMessage, McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

import { INSTRUCTIONS, LOG_TAG, META_KEY, PROBE_NAME, PROBE_TITLE, PROBE_VERSION, VIEW_FILES } from "./names.ts";
import { buildReport } from "./report.ts";
import {
  blankRecord,
  bucketOf,
  kindOf,
  lastActivity,
  mintKey,
  ProbeStore,
  stateDir,
  tildePath,
  type ViewKind,
} from "./store.ts";

/** set by the build (probe/build.ts): the designIQ commit the probe was built from */
declare const PROBE_BUILD_COMMIT: string | undefined;
const BUILD = typeof PROBE_BUILD_COMMIT === "string" ? PROBE_BUILD_COMMIT : "source";

/** the folder of the bundle (CommonJS); the working folder when run otherwise */
const HERE = typeof __dirname === "string" ? __dirname : process.cwd();

function argValue(name: string): string | undefined {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === `--${name}`) return argv[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

const startedAt = Date.now();
let client = "-";
let exitReason: string | undefined;
const HOME = homedir();
const tilde = (p: string): string => tildePath(p, HOME);

/** a label's characters kept in the log and the state: the model writes it, the user sends the log */
const LABEL_MAX = 40;
const capLabel = (v: unknown): unknown => (typeof v === "string" && v.length > LABEL_MAX ? v.slice(0, LABEL_MAX) : v);

const store = new ProbeStore(
  stateDir({
    platform: process.platform,
    home: HOME,
    env: {
      DESIGNIQ_PROBE_DIR: process.env.DESIGNIQ_PROBE_DIR,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    },
  }),
  () => ({ pid: process.pid, client }),
);

// ── the views ───────────────────────────────────────────────────────────────

interface ServedView {
  readonly kind: ViewKind;
  readonly uri: string;
  readonly html: string;
  readonly bytes: number;
}

const viewsDir = resolve(argValue("views") ?? join(HERE, "views"));

function loadView(kind: ViewKind): ServedView | undefined {
  const file = join(viewsDir, VIEW_FILES[kind]);
  if (!existsSync(file)) return undefined;
  const html = readFileSync(file, "utf8");
  const hash = createHash("sha256").update(html).digest("hex").slice(0, 8);
  const stem = kind === "big" ? "view-big" : "view";
  return { kind, uri: `ui://${PROBE_NAME}/${stem}-${hash}.html`, html, bytes: Buffer.byteLength(html) };
}

const views: Record<ViewKind, ServedView | undefined> = { small: loadView("small"), big: loadView("big") };

// ── process lifecycle ───────────────────────────────────────────────────────

store.log("process-start", {
  pid: process.pid,
  ppid: process.ppid,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  argc: process.argv.length - 2,
  kind: argValue("kind") ?? null,
  execPath: tilde(process.execPath),
  cwd: tilde(process.cwd()),
  build: BUILD,
  version: PROBE_VERSION,
  stateDir: tilde(store.dir),
  storeProblem: store.problem,
  views: Object.fromEntries(
    (Object.keys(views) as ViewKind[]).map((k) => [k, views[k] ? { uri: views[k].uri, bytes: views[k].bytes } : null]),
  ),
  envNames: Object.keys(process.env)
    .filter((k) => /^(CLAUDE|MCP_|DESIGNIQ_|ELECTRON)/.test(k))
    .sort(),
});

process.on("exit", (code) => {
  store.log("process-exit", { code, reason: exitReason ?? "exit", uptimeMs: Date.now() - startedAt });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    exitReason = signal;
    process.exit(0);
  });
}
process.on("uncaughtException", (e) => {
  exitReason = `uncaught exception: ${e instanceof Error ? e.message : String(e)}`;
  process.exit(1);
});
process.on("unhandledRejection", (e) => {
  store.log("unhandled-rejection", { error: e instanceof Error ? e.message : String(e) });
});

// ── results ─────────────────────────────────────────────────────────────────

/** a model-visible answer: the text, and structuredContent repeating it (Claude Code hands the model that instead) */
const modelResult = (
  text: string,
  structured: Record<string, unknown>,
  meta?: Record<string, unknown>,
): CallToolResult => ({
  content: [{ type: "text", text }],
  structuredContent: structured,
  ...(meta ? { _meta: meta } : {}),
});

/** an app-only answer: JSON in the one text block, as designIQ local's (results.ts appResult) */
const appResult = (payload: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(payload) }],
});

const failure = (tool: string, e: unknown): CallToolResult => {
  const message = e instanceof Error ? e.message : String(e);
  store.log("tool-error", { tool, error: message });
  return { content: [{ type: "text", text: `${tool} failed: ${message}` }], isError: true };
};

// ── the transport, observed ─────────────────────────────────────────────────

/** params._meta of each open call as it came, by JSON-RPC id, until its handler takes it */
const callMeta = new Map<string | number, unknown>();

function observe(message: JSONRPCMessage): void {
  if (!("method" in message)) return;
  const m = message as { method: string; id?: string | number; params?: Record<string, unknown> };
  const params = m.params ?? {};
  switch (m.method) {
    case "ping":
      return;
    case "initialize": {
      const info = params.clientInfo as { name?: unknown; version?: unknown } | undefined;
      if (typeof info?.name === "string") client = info.name;
      const caps = params.capabilities as { extensions?: Record<string, unknown> } | undefined;
      store.log("initialize", {
        id: m.id ?? null,
        clientInfo: info ?? null,
        protocolVersion: params.protocolVersion ?? null,
        uiDeclared: caps?.extensions?.["io.modelcontextprotocol/ui"] !== undefined,
        capabilities: caps ?? null,
      });
      return;
    }
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "?";
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      if (m.id !== undefined && name.startsWith("probe_open")) callMeta.set(m.id, params._meta ?? null);
      // a probe_log call's data is logged once, in its view.* line; a label only by its first LABEL_MAX characters
      const logged = name.startsWith("probe_log")
        ? { ...args, data: "(in the view line)" }
        : "label" in args
          ? { ...args, label: capLabel(args.label) }
          : args;
      store.log("tools/call", { id: m.id ?? null, name, arguments: logged, meta: params._meta ?? null });
      return;
    }
    case "resources/read":
      store.log("resources/read", { id: m.id ?? null, uri: params.uri ?? null, meta: params._meta ?? null });
      return;
    default:
      store.log("rpc", {
        method: m.method,
        id: m.id ?? null,
        ...(m.method.startsWith("notifications/") && Object.keys(params).length > 0 ? { params } : {}),
      });
  }
}

/** the open call's params._meta, taken from what observe kept (the SDK lifts some keys out of ctx's) */
function metaOf(ctx: ServerContext): unknown {
  const id = ctx.mcpReq.id;
  const raw = callMeta.get(id);
  callMeta.delete(id);
  return raw ?? ctx.mcpReq._meta ?? null;
}

// ── the server ──────────────────────────────────────────────────────────────

const server = new McpServer(
  { name: PROBE_NAME, title: PROBE_TITLE, version: PROBE_VERSION },
  { instructions: INSTRUCTIONS },
);

/** `_meta.ui` of every view's read content: Claude's side panel, as designIQ local asks (widgets.ts) */
const VIEW_RESOURCE_UI = { preferredDisplayMode: "fullscreen" as const };

for (const view of Object.values(views)) {
  if (!view) continue;
  const title = view.kind === "big" ? "designIQ Probe big view" : "designIQ Probe view";
  registerAppResource(
    server,
    title,
    view.uri,
    { mimeType: RESOURCE_MIME_TYPE, description: `The ${title}` },
    async (requested) => ({
      contents: [
        { uri: requested.toString(), mimeType: RESOURCE_MIME_TYPE, text: view.html, _meta: { ui: VIEW_RESOURCE_UI } },
      ],
    }),
  );
}

/** the open tools' annotations: designIQ local's open_* tools' (open-tools.ts) */
const OPEN_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** a state write: designIQ local's app-only saves' annotations (app-tools.ts WRITE) */
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
/** a log append: no read, but nothing a host should warn about either (the heartbeat calls it every 15 s) */
const APPEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const labelArg = z
  .string()
  .max(200)
  .optional()
  .describe(`a name for this view, to tell views apart in the report; logged, its first ${LABEL_MAX} characters`);

function open(kind: ViewKind, tool: string, label: string | undefined, ctx: ServerContext): CallToolResult {
  const key = mintKey(kind);
  const at = new Date().toISOString();
  const rpcId = ctx.mcpReq.id ?? null;
  const meta = metaOf(ctx);
  const name = label?.trim() ? label.trim().slice(0, LABEL_MAX) : null;
  store.update(key, () => ({
    v: 1,
    key,
    kind,
    label: name,
    opened: { at, pid: process.pid, client, tool, rpcId, meta },
    state: null,
    boots: [],
  }));
  store.log("open", { key, kind, label: name, tool, rpcId, served: views[kind] !== undefined });
  const what = kind === "big" ? "big probe view" : "probe view";
  const text = views[kind]
    ? `Opened ${what} ${key}${name ? ` "${name}"` : ""}; to read what this view shows, call probe_state with key ${key}.`
    : `No ${what} can show: its file is missing from this build (key ${key}; probe_state with this key reads its state).`;
  return modelResult(text, { key, label: name, pid: process.pid }, { [META_KEY]: key });
}

for (const [kind, tool, title, description] of [
  [
    "small",
    "probe_open",
    "Open probe view",
    "designIQ Probe: open the small probe view beside the chat. It answers one sentence with the view's key; " +
      "call probe_state with that key to read what the view shows.",
  ],
  [
    "big",
    "probe_open_big",
    "Open big probe view",
    "designIQ Probe: open the big probe view (about 3.4 MB, the size of a combined modeler) beside the chat. It " +
      "answers one sentence with the view's key; call probe_state with that key to read what the view shows.",
  ],
] as const) {
  const config = {
    title,
    description,
    inputSchema: z.object({ label: labelArg }),
    annotations: OPEN_ANNOTATIONS,
  };
  const handler = async ({ label }: { label?: string }, ctx: ServerContext): Promise<CallToolResult> => {
    try {
      return open(kind, tool, label, ctx);
    } catch (e) {
      return failure(tool, e);
    }
  };
  const view = views[kind];
  if (view) registerAppTool(server, tool, { ...config, _meta: { ui: { resourceUri: view.uri } } }, handler);
  else server.registerTool(tool, config, handler);
}

server.registerTool(
  "probe_state",
  {
    title: "Probe view state",
    description:
      "designIQ Probe: what each probe view last set (key, label, state, when, by which server process). Give the " +
      "keys from the open answers; without keys, the 10 most recent views.",
    inputSchema: z.object({
      keys: z.array(z.string().max(40)).max(50).optional().describe("view keys (pv-... or pb-...)"),
    }),
    annotations: READ,
  },
  async ({ keys }: { keys?: string[] }): Promise<CallToolResult> => {
    try {
      const all = store.all();
      const chosen =
        keys && keys.length > 0
          ? keys.map((k) => all.find((r) => r.key === k) ?? { key: k, missing: true as const })
          : all
              .filter((r) => r.key.startsWith("p"))
              .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)))
              .slice(0, 10);
      const rows = chosen.map((r) => {
        if ("missing" in r) return { key: r.key, known: false };
        return {
          key: r.key,
          known: true,
          kind: r.kind,
          label: r.label,
          state: r.state?.value ?? null,
          setAt: r.state?.at ?? null,
          setByPid: r.state?.pid ?? null,
          setByClient: r.state?.client ?? null,
          setOnBoot: r.state?.boot ?? null,
          openedAt: r.opened?.at ?? null,
          boots: r.boots.length,
          lastBootAt: r.boots.at(-1)?.at ?? null,
        };
      });
      const lines = rows.map((r) =>
        !r.known
          ? `${r.key}: no such view`
          : `${r.key}${r.label ? ` "${r.label}"` : ""} (${r.kind}): ` +
            (r.state === null
              ? "no state set"
              : `state ${r.state}, set ${r.setAt} by pid ${r.setByPid} (${r.setByClient})${r.setOnBoot ? ` on boot ${r.setOnBoot}` : ""}`) +
            `; boots ${r.boots}${r.lastBootAt ? `, last ${r.lastBootAt}` : ""}.`,
      );
      const text = lines.length > 0 ? lines.join("\n") : "No probe view was opened yet.";
      // Q7: which keys the model asked for and what it was told
      store.log("state-read", {
        keys: keys && keys.length > 0 ? keys.slice(0, 50).map((k) => k.slice(0, 40)) : null,
        rows: rows.map((r) =>
          r.known
            ? { key: r.key, known: true, kind: r.kind, state: r.state, boots: r.boots }
            : { key: r.key, known: false },
        ),
      });
      return modelResult(text, { views: rows, answeredByPid: process.pid });
    } catch (e) {
      return failure("probe_state", e);
    }
  },
);

server.registerTool(
  "probe_report",
  {
    title: "Probe report",
    description:
      "designIQ Probe: a compact plain-text summary of everything the probe logged (server processes, opens, " +
      "each view's boots, storage, display modes, messages, states) and the log file's path, for the user to copy.",
    inputSchema: z.object({}),
    annotations: READ,
  },
  async (): Promise<CallToolResult> => {
    try {
      const report = buildReport({
        log: store.readLog(),
        records: store.all(),
        logFile: tilde(store.logFile),
        viewsDir: tilde(store.viewsDir),
        rotated: store.rotated(),
        problem: store.problem,
        now: new Date(),
        build: BUILD,
        answeredBy: { pid: process.pid, client },
      });
      // the text only, no structuredContent: the report once, and the same text in every host
      return { content: [{ type: "text", text: report }] };
    } catch (e) {
      return failure("probe_report", e);
    }
  },
);

// ── the app-only tools ──────────────────────────────────────────────────────

/** hidden from the model and bound to one view's resource, as designIQ local's app-only tools (app-tools.ts) */
const appMeta = (view: ServedView | undefined) => ({
  ui: { ...(view ? { resourceUri: view.uri } : {}), visibility: ["app" as const] },
});
const keyArg = z.string().max(40).nullable().optional().describe("internal to the probe view: its key");

async function logEvent(
  tool: string,
  { key, boot, event, data }: { key?: string | null; boot: string; event: string; data?: unknown },
): Promise<CallToolResult> {
  try {
    const bucket = bucketOf(key);
    const name = /^[a-z0-9-]{1,40}$/.test(event) ? event : "other";
    let n: number | null = null;
    if (name === "boot") {
      const rec = store.update(bucket, (r) => {
        const current = r ?? blankRecord(bucket);
        if (current.boots.some((b) => b.bootId === boot)) return current;
        const entry = {
          n: current.boots.length + 1,
          bootId: boot,
          at: new Date().toISOString(),
          pid: process.pid,
          client,
        };
        return { ...current, boots: [...current.boots, entry] };
      });
      n = rec.boots.find((b) => b.bootId === boot)?.n ?? null;
    } else {
      n = store.read(bucket)?.boots.find((b) => b.bootId === boot)?.n ?? null;
    }
    store.log(`view.${name}`, {
      key: bucket,
      ...(bucket === "invalid" ? { rawKey: String(key).slice(0, 40) } : {}),
      ...(name === "other" ? { rawEvent: event.slice(0, 64) } : {}),
      ...(tool !== "probe_log" ? { via: tool } : {}),
      bootId: boot,
      boot: n,
      data: data ?? null,
    });
    return appResult({ ok: true, key: bucket, boot: n, pid: process.pid, client });
  } catch (e) {
    return failure(tool, e);
  }
}

async function stateGet(tool: string, { key }: { key?: string | null }): Promise<CallToolResult> {
  try {
    const bucket = bucketOf(key);
    const r = store.read(bucket);
    return appResult({
      key: bucket,
      known: r !== undefined,
      kind: r?.kind ?? kindOf(bucket),
      label: r?.label ?? null,
      state: r?.state ?? null,
      boots: r?.boots.length ?? 0,
      pid: process.pid,
      client,
    });
  } catch (e) {
    return failure(tool, e);
  }
}

async function stateSet(
  tool: string,
  { key, state, boot }: { key?: string | null; state: string; boot?: string },
): Promise<CallToolResult> {
  try {
    const bucket = bucketOf(key);
    const at = new Date().toISOString();
    const rec = store.update(bucket, (r) => {
      const current = r ?? blankRecord(bucket);
      const n = boot ? (current.boots.find((b) => b.bootId === boot)?.n ?? null) : null;
      return {
        ...current,
        state: { value: state, at, pid: process.pid, client, bootId: boot ?? null, boot: n },
      };
    });
    store.log("state-set", {
      key: bucket,
      state,
      bootId: boot ?? null,
      boot: rec.state?.boot ?? null,
      ...(tool !== "probe_state_set" ? { via: tool } : {}),
    });
    return appResult({ ok: true, key: bucket, state: rec.state, pid: process.pid, client });
  } catch (e) {
    return failure(tool, e);
  }
}

/** the three app-only tools, bound to `view`'s resource; `suffix` "" for the small view's, "_big" for the big view's */
function registerAppOnly(view: ServedView | undefined, suffix: "" | "_big"): void {
  const whose = suffix === "" ? "probe view" : "big probe view";
  const log = `probe_log${suffix}`;
  registerAppTool(
    server,
    log,
    {
      title: `Probe log (${whose} only)`,
      description: `Internal to the designIQ ${whose}: appends one of its events to the probe's log.`,
      inputSchema: z.object({
        key: keyArg,
        boot: z.string().max(64).describe("internal to the probe view: its boot id"),
        event: z.string().max(64).describe("internal to the probe view: the event"),
        data: z.unknown().optional().describe("internal to the probe view: the event's data"),
      }),
      annotations: APPEND,
      _meta: appMeta(view),
    },
    async (args: { key?: string | null; boot: string; event: string; data?: unknown }) => logEvent(log, args),
  );
  const get = `probe_state_get${suffix}`;
  registerAppTool(
    server,
    get,
    {
      title: `Probe state get (${whose} only)`,
      description: `Internal to the designIQ ${whose}: the state its key last set.`,
      inputSchema: z.object({ key: keyArg }),
      annotations: READ,
      _meta: appMeta(view),
    },
    async (args: { key?: string | null }) => stateGet(get, args),
  );
  const set = `probe_state_set${suffix}`;
  registerAppTool(
    server,
    set,
    {
      title: `Probe state set (${whose} only)`,
      description: `Internal to the designIQ ${whose}: sets the state its key shows.`,
      inputSchema: z.object({
        key: keyArg,
        state: z.string().min(1).max(200).describe("internal to the probe view: the state"),
        boot: z.string().max(64).optional().describe("internal to the probe view: its boot id"),
      }),
      annotations: WRITE,
      _meta: appMeta(view),
    },
    async (args: { key?: string | null; state: string; boot?: string }) => stateSet(set, args),
  );
}

registerAppOnly(views.small, "");
if (views.big) registerAppOnly(views.big, "_big");

// ── connect ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  // every incoming message passes observe() before the SDK's handler, which connect() installs
  let inner: ((message: JSONRPCMessage, extra?: unknown) => void) | undefined;
  const observed = (message: JSONRPCMessage, extra?: unknown): void => {
    try {
      observe(message);
    } catch (e) {
      process.stderr.write(`${LOG_TAG} not logged: ${e instanceof Error ? e.message : String(e)}\n`);
    }
    inner?.(message, extra);
  };
  Object.defineProperty(transport, "onmessage", {
    configurable: true,
    enumerable: true,
    get: () => (inner ? observed : undefined),
    set: (fn: typeof inner) => {
      inner = fn;
    },
  });
  server.server.onclose = () => {
    exitReason ??= "connection closed (stdin ended)";
    process.exit(0);
  };
  await server.connect(transport);
  process.stderr.write(
    `${LOG_TAG} ready: pid ${process.pid}, node ${process.version}, log ${tilde(store.logFile)}, views ` +
      `${views.small ? "small" : "-"} ${views.big ? "big" : "-"}\n`,
  );
}

main().catch((e: unknown) => {
  exitReason = `start failed: ${e instanceof Error ? e.message : String(e)}`;
  process.exit(1);
});
