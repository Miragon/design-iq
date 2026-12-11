/**
 * designIQ Probe's self-test: the BUILT .mcpb, unpacked with mcpb's own unpacker
 * into a folder with a space in its path and started with the manifest's command
 * line, driven over stdio with the MCP client SDK, and its view loaded in headless
 * Chromium (with its sandbox) inside a host page that mounts it as Claude does: a
 * srcdoc iframe with sandbox="allow-scripts allow-forms", ext-apps' AppBridge, and a
 * CSP without 'unsafe-eval' or any network source (test/host.ts).
 *
 * Two server processes share one state folder, as Claude Desktop's Chat may run
 * them: A (clientInfo "local-agent-mode-designiq-probe", on Node 20 when installed,
 * else 22, else this one) takes the model's calls, B ("claude-ai", this Node) the
 * view's, except where a step routes them to A. Every server, and Chromium, gets a
 * HOME in a temp folder, so nothing lands in the real home.
 *
 * Besides the mechanism (key, remount, restore, two processes) it covers what the
 * two reviews found: a message held past the SDK's 60 s, user marks and how a boot
 * ended, the in-view observer, host messages ext-apps drops, a late key, storage
 * kept between boots and BroadcastChannel acks (in a same-origin frame), the big
 * view in a host that refuses tools bound to another view, re-called opens, the
 * privacy of the log, a store that cannot write, the report's caps on a long log,
 * and the store's lock and log rotation.
 *
 *   cd apps/local && node probe/build.ts
 *   node --test --test-concurrency=1 probe/test/self-test.test.ts
 *
 * PROBE_NODE20 names the Node binary for server A and the stdout check; PROBE_KEEP=1
 * keeps the temp folder (its path is printed); PROBE_SCREENSHOT=<dir> saves the host
 * page with the view after the button clicks and after the big view's boot.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { unpackExtension } from "@anthropic-ai/mcpb";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "esbuild";

import { buildReport } from "../src/report.ts";
import type { LogLine as StoreLine, ViewRecord } from "../src/store.ts";

const PROBE = fileURLToPath(new URL("..", import.meta.url));
const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const MCPB = join(PROBE, "dist", "designiq-probe.mcpb");
const UI_EXTENSION = { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } };
const SANDBOX = "allow-scripts allow-forms";
const KEY_RE = /p[vb]-[A-Z2-7]{10}/;
const HOST_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'self'";
/** how long the host holds the slow view's message: past the SDK's default request timeout of 60 s */
const HELD_MS = 65_000;

// ── the playwright the repo pins (apps/web), and a Node 20 ──────────────────

interface Frame {
  locator(selector: string): {
    waitFor(o: { timeout: number }): Promise<void>;
    click(): Promise<void>;
    textContent(): Promise<string | null>;
  };
}
interface Page {
  exposeFunction(name: string, fn: (...args: never[]) => unknown): Promise<void>;
  goto(url: string): Promise<unknown>;
  evaluate<T>(fn: (arg: never) => T | Promise<T>, arg?: unknown): Promise<T>;
  frameLocator(selector: string): Frame;
  on(event: string, fn: (arg: { type?(): string; text?(): string; message?: string }) => void): void;
  screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
}
interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
  version(): string;
}
const playwright = createRequire(join(REPO, "apps/web/package.json"))("playwright") as {
  chromium: {
    launch(o: { headless: boolean; chromiumSandbox: boolean; env?: Record<string, string> }): Promise<Browser>;
  };
};

/** Node 20 for server A and the stdout check: PROBE_NODE20, nvm's newest 20, else 22, else this process's */
function olderNode(): { path: string; why: string } {
  if (process.env.PROBE_NODE20) return { path: process.env.PROBE_NODE20, why: "PROBE_NODE20" };
  const nvm = join(process.env.NVM_DIR ?? join(homedir(), ".nvm"), "versions", "node");
  const installed = existsSync(nvm) ? readdirSync(nvm) : [];
  for (const major of ["v20.", "v22."]) {
    const found = installed
      .filter((v) => v.startsWith(major))
      .sort()
      .at(-1);
    if (found) return { path: join(nvm, found, "bin", "node"), why: `nvm ${found}` };
  }
  return { path: process.execPath, why: `no Node 20 or 22 found; this process's ${process.version}` };
}

// ── shared state of the run ─────────────────────────────────────────────────

interface Tool {
  name: string;
  _meta?: Record<string, unknown>;
}
interface LogLine {
  ts: string;
  pid: number;
  client: string;
  event: string;
  data: Record<string, unknown>;
}
type Result = Record<string, unknown> & {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

let work = "";
let home = "";
let ext = "";
let stateFolder = "";
const node20 = olderNode();
let clientA: Client;
let clientB: Client;
const stderrA: string[] = [];
const stderrB: string[] = [];
let browser: Browser | undefined;
let page: Page;
let http: Server | undefined;
const routes = new Map<string, Client>();
/** mounts whose host lets them call only the tools bound to this resource */
const restricted = new Map<string, string>();
/** mounts whose host refuses every app-only call */
const refuseAll = new Set<string>();
/** mounts whose first boot log the host holds this long */
const slowBootLog = new Map<string, number>();
const hostCalls: Array<{ mount: string; name: string; via: string; refused?: boolean }> = [];
const hostRecords: Array<{ mount: string; kind: string; data: unknown }> = [];
const pageProblems: string[] = [];
let tools: Tool[] = [];
const opened: string[] = [];
const bootedKeys = new Set<string>();

let key = "";
let openRpcId: unknown;
let openResult: Result;
let smallHtml = "";
let bigHtml = "";
let pidA = 0;
let pidB = 0;

const readLog = (): LogLine[] =>
  readFileSync(join(stateFolder, "log.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as LogLine);

const record = (k: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(stateFolder, "views", `${k}.json`), "utf8")) as Record<string, unknown>;

async function waitFor<T>(what: string, fn: () => T | undefined | false, ms = 15_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > until) throw new Error(`waited ${ms} ms for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const viewLines = (k: string, event: string): LogLine[] =>
  readLog().filter((l) => l.event === `view.${event}` && l.data.key === k);

function connect(name: string, command: string, stderr: string[]): { client: Client; transport: StdioClientTransport } {
  const transport = new StdioClientTransport({
    command,
    args: [join(ext, "server", "index.js"), "--kind", "mcpb"],
    cwd: work,
    env: { HOME: home, USERPROFILE: home },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d: Buffer) => {
    for (const line of String(d).split("\n")) if (line.trim() !== "") stderr.push(line);
  });
  const client = new Client({ name, version: "1.0.0" }, { capabilities: { extensions: UI_EXTENSION } });
  return { client, transport };
}

const uriOf = (tool: string): string => String(rec(rec(tools.find((t) => t.name === tool)?._meta).ui).resourceUri);

interface MountExtra {
  toolInput?: Record<string, unknown> | null;
  toolInfoId?: unknown;
  tool?: string;
  sandbox?: string;
  messages?: Array<number | "decline">;
  resultDelayMs?: number;
  /** the host refuses this mount's calls of tools bound to another view's resource */
  restrict?: boolean;
  /** the host refuses every tool call of this mount */
  refuseAll?: boolean;
  /** the host holds this mount's first boot log this long */
  slowBootLogMs?: number;
  /** the phases the mount waits for */
  phase?: string;
}

async function mount(
  id: string,
  via: Client,
  html: string,
  toolResult: Result,
  extra: MountExtra = {},
): Promise<Frame> {
  routes.set(id, via);
  const toolName = extra.tool ?? "probe_open";
  if (extra.restrict) restricted.set(id, uriOf(toolName));
  if (extra.refuseAll) refuseAll.add(id);
  if (extra.slowBootLogMs) slowBootLog.set(id, extra.slowBootLogMs);
  const tool = tools.find((t) => t.name === toolName);
  const hostContext = {
    ...(extra.toolInfoId !== undefined ? { toolInfo: { id: extra.toolInfoId, tool } } : {}),
    displayMode: "inline",
    availableDisplayModes: ["inline", "fullscreen"],
    platform: "desktop",
    locale: "en-US",
    containerDimensions: { maxHeight: 2000 },
  };
  await page.evaluate(((o: unknown) => window.probeHost.mount(o as never)) as never, {
    id,
    html,
    sandbox: extra.sandbox ?? SANDBOX,
    toolInput: extra.toolInput === undefined ? { label: "first" } : extra.toolInput,
    toolResult,
    hostContext,
    ...(extra.messages ? { messages: extra.messages } : {}),
    ...(extra.resultDelayMs ? { resultDelayMs: extra.resultDelayMs } : {}),
  });
  const frame = page.frameLocator(`#${id}`);
  const phases = (extra.phase ?? "ready|no-key").split("|").map((p) => `body[data-phase="${p}"]`);
  await frame.locator(phases.join(", ")).waitFor({ timeout: 25_000 });
  return frame;
}

/** waits until the view's element reads as `re` */
async function waitText(frame: Frame, selector: string, re: RegExp, ms = 10_000): Promise<string> {
  const until = Date.now() + ms;
  for (;;) {
    const t = (await frame.locator(selector).textContent()) ?? "";
    if (re.test(t)) return t;
    if (Date.now() > until) throw new Error(`${selector} reads ${JSON.stringify(t)}, not ${String(re)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const unmount = (id: string): Promise<void> =>
  page.evaluate(((i: unknown) => window.probeHost.unmount(i as string)) as never, id);

const text = (r: Result): string => r.content?.find((c) => c.type === "text")?.text ?? "";

async function openView(
  tool: "probe_open" | "probe_open_big",
  label: string,
): Promise<{ key: string; result: Result }> {
  const result = (await clientA.callTool({ name: tool, arguments: { label } })) as Result;
  const k = String(result.structuredContent?.key);
  assert.match(k, tool === "probe_open" ? /^pv-[A-Z2-7]{10}$/ : /^pb-[A-Z2-7]{10}$/);
  opened.push(k);
  return { key: k, result };
}

// ── setup and teardown ──────────────────────────────────────────────────────

before(async () => {
  assert.ok(existsSync(MCPB), `${MCPB} is missing: build it first (cd apps/local && node probe/build.ts)`);
  work = mkdtempSync(join(tmpdir(), "designiq-probe-test-"));
  home = join(work, "home");
  mkdirSync(home);
  ext = join(work, "Claude Extensions", "designiq-probe");
  stateFolder = join(home, ".local", "state", "designiq-probe");
  assert.ok(await unpackExtension({ mcpbPath: MCPB, outputDir: ext, silent: true }), "mcpb could not unpack the .mcpb");

  const a = connect("local-agent-mode-designiq-probe", node20.path, stderrA);
  clientA = a.client;
  await clientA.connect(a.transport);
  const b = connect("claude-ai", process.execPath, stderrB);
  clientB = b.client;
  await clientB.connect(b.transport);
  tools = (await clientA.listTools()).tools as Tool[];

  const hostScript = await build({
    entryPoints: [join(PROBE, "test", "host.ts")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    target: "es2020",
    logLevel: "warning",
  });
  const hostHtml =
    `<!doctype html><html><head><meta charset="utf-8"><title>probe test host</title></head><body style="margin:0">` +
    `<script>${hostScript.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  http = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": HOST_CSP });
    res.end(hostHtml);
  });
  await new Promise<void>((r) => http!.listen(0, "127.0.0.1", r));
  const port = (http.address() as { port: number }).port;

  browser = await playwright.chromium.launch({
    headless: true,
    chromiumSandbox: true,
    env: {
      ...(process.env as Record<string, string>),
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: join(home, ".cache"),
    },
  });
  page = await browser.newPage();
  page.on("pageerror", (e) => pageProblems.push(`pageerror ${e.message ?? ""}`));
  page.on("console", (m) => {
    if (m.type?.() === "error") pageProblems.push(`console ${m.text?.() ?? ""}`);
  });
  await page.exposeFunction(
    "hostCallTool",
    async (mountId: string, params: { name: string; arguments?: Record<string, unknown> }) => {
      const via = routes.get(mountId);
      if (!via) throw new Error(`no route for ${mountId}`);
      if (refuseAll.has(mountId)) {
        hostCalls.push({ mount: mountId, name: params.name, via: "-", refused: true });
        throw new Error(`this host refuses every tool call of a view (${params.name})`);
      }
      const own = restricted.get(mountId);
      const bound = uriOf(params.name);
      if (own !== undefined && bound !== own) {
        hostCalls.push({ mount: mountId, name: params.name, via: "-", refused: true });
        throw new Error(`this host lets a view call only the tools bound to its own resource (${params.name})`);
      }
      const hold = slowBootLog.get(mountId);
      if (hold && params.name.startsWith("probe_log") && params.arguments?.event === "boot") {
        slowBootLog.delete(mountId);
        await new Promise((r) => setTimeout(r, hold));
      }
      hostCalls.push({ mount: mountId, name: params.name, via: via === clientA ? "A" : "B" });
      return await via.callTool(params);
    },
  );
  await page.exposeFunction("hostRecord", async (mountId: string, kind: string, data: unknown) => {
    hostRecords.push({ mount: mountId, kind, data });
  });
  await page.goto(`http://127.0.0.1:${port}/`);
});

after(async () => {
  await browser?.close().catch(() => undefined);
  await clientA?.close().catch(() => undefined);
  await clientB?.close().catch(() => undefined);
  await new Promise<void>((r) => (http ? http.close(() => r()) : r()));
  if (process.env.PROBE_KEEP === "1") process.stdout.write(`kept ${work}\n`);
  else if (work) rmSync(work, { recursive: true, force: true });
});

// ── the extension and its server ────────────────────────────────────────────

test("the manifest names the probe beside design-iq-local, with its own version and no user_config", () => {
  const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8")) as Record<string, unknown>;
  assert.equal(manifest.name, "designiq-probe");
  assert.notEqual(manifest.name, "design-iq-local");
  assert.equal(manifest.display_name, "designIQ Probe");
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.user_config, undefined);
  assert.deepEqual(rec(manifest.author).name, "Miragon");
  assert.doesNotMatch(String(manifest.description), /two small/, "one of the views is 3.4 MB");
  assert.deepEqual(
    (manifest.tools as Array<{ name: string }>).map((t) => t.name),
    ["probe_open", "probe_open_big", "probe_state", "probe_report"],
  );
  const sha = readFileSync(`${MCPB}.sha256`, "utf8");
  assert.equal(sha, `${createHash("sha256").update(readFileSync(MCPB)).digest("hex")}  designiq-probe.mcpb\n`);
});

test(`tools and resources as designIQ local serves them (server A on ${node20.why})`, async () => {
  const meta = (name: string) => rec(tools.find((t) => t.name === name)?._meta);
  for (const name of ["probe_open", "probe_open_big"]) {
    const ui = rec(meta(name).ui);
    assert.match(String(ui.resourceUri), /^ui:\/\/designiq-probe\/view(-big)?-[0-9a-f]{8}\.html$/, name);
    assert.equal(meta(name)["ui/resourceUri"], ui.resourceUri, `${name}: the legacy key too`);
  }
  const smallUri = uriOf("probe_open");
  const bigUri = uriOf("probe_open_big");
  for (const name of ["probe_log", "probe_state_get", "probe_state_set"]) {
    assert.deepEqual(rec(meta(name).ui).visibility, ["app"], name);
    assert.equal(rec(meta(name).ui).resourceUri, smallUri, `${name} is bound to the small view's resource`);
    assert.deepEqual(rec(meta(`${name}_big`).ui).visibility, ["app"], `${name}_big`);
    assert.equal(rec(meta(`${name}_big`).ui).resourceUri, bigUri, `${name}_big is bound to the big view's resource`);
  }
  for (const name of ["probe_state", "probe_report"]) assert.equal(meta(name).ui, undefined, name);
  const read = await clientB.readResource({ uri: smallUri });
  const first = read.contents[0] as { text?: string; mimeType?: string; _meta?: Record<string, unknown> };
  smallHtml = String(first.text);
  assert.equal(first.mimeType, "text/html;profile=mcp-app");
  assert.deepEqual(rec(first._meta).ui, { preferredDisplayMode: "fullscreen" });
  assert.ok(
    smallUri.endsWith(`-${createHash("sha256").update(smallHtml).digest("hex").slice(0, 8)}.html`),
    "hash of the served HTML",
  );
});

test("probe_open answers its key in the text, structuredContent and _meta, and logs the call's id and _meta", async () => {
  openResult = (await clientA.callTool({
    name: "probe_open",
    arguments: { label: "first" },
    _meta: { "claudecode/toolUseId": "toolu_probe_selftest_1" },
  })) as Result;
  key = KEY_RE.exec(text(openResult))?.[0] ?? "";
  opened.push(key);
  assert.match(key, /^pv-[A-Z2-7]{10}$/);
  assert.match(text(openResult), /call probe_state with key pv-/);
  assert.equal(openResult.structuredContent?.key, key);
  assert.equal(openResult.structuredContent?.label, "first");
  pidA = Number(openResult.structuredContent?.pid);
  assert.equal(openResult._meta?.["designiq-probe/key"], key);
  const call = readLog().find((l) => l.event === "tools/call" && l.data.name === "probe_open");
  assert.ok(call, "the tools/call line");
  assert.equal(call.pid, pidA);
  assert.equal(call.client, "local-agent-mode-designiq-probe");
  assert.equal(rec(call.data.meta)["claudecode/toolUseId"], "toolu_probe_selftest_1");
  openRpcId = call.data.id;
  assert.equal(rec(record(key).opened).rpcId, openRpcId);
});

// ── a message the host holds for 65 s: started now, checked near the end ─────

let slowKey = "";
let slowClickedAt = 0;
test(`a message the host holds ${HELD_MS / 1000} s (a slow approval), part 1: the view sends it`, async () => {
  const { key: k, result } = await openView("probe_open", "slow");
  slowKey = k;
  const frame = await mount("ms", clientB, smallHtml, result, { toolInput: { label: "slow" }, messages: [HELD_MS] });
  bootedKeys.add(k);
  await frame.locator("#send-message").click();
  slowClickedAt = Date.now();
  await waitFor("the slow message sent", () => viewLines(slowKey, "message-sent")[0]);
});

// ── the planned mechanism ───────────────────────────────────────────────────

test("first mount: key in all three places, storage fails with SecurityError, probe_log answers boot 1", async () => {
  const frame = await mount("m1", clientB, smallHtml, openResult, {
    toolInfoId: openRpcId,
    messages: [150, "decline"],
  });
  bootedKeys.add(key);
  const boot = await waitFor("the boot line", () => viewLines(key, "boot")[0]);
  pidB = boot.pid;
  assert.notEqual(pidB, pidA, "the view's calls went to server B");
  assert.equal(boot.client, "claude-ai");
  assert.equal(boot.data.boot, 1);
  const d = rec(boot.data.data);
  assert.deepEqual(d.keyFound, { content: key, structuredContent: key, meta: key });
  assert.equal(d.keyFrom, "content");
  assert.equal(d.origin, "null");
  const storage = rec(d.storage);
  for (const name of ["localStorage", "sessionStorage"]) {
    assert.equal(rec(storage[name]).ok, false, name);
    assert.match(String(rec(storage[name]).detail), /^SecurityError/, name);
  }
  assert.equal(rec(storage.broadcastChannel).detail, "constructed");
  assert.equal(rec(d.hostContext).toolInfoId, openRpcId);
  assert.equal(rec(d.hostContext).toolName, "probe_open");
  assert.deepEqual(rec(d.hostContext).containerDimensions, { maxHeight: 2000 }, "container dimensions at boot");
  // before connecting, not after the wait
  assert.equal(d.visibilityAtStart, "visible");
  // host info and the capabilities the questions turn on
  assert.deepEqual(d.hostInfo, { name: "probe-test-host", version: "1.0.0" });
  assert.deepEqual(rec(d.hostCapabilityDetail).message, { text: {} });
  // host messages by name, before ext-apps: one input and one result, both delivered
  const raw = rec(d.raw);
  assert.equal(rec(raw.counts)["ui/notifications/tool-result"], 1);
  assert.equal(rec(raw.counts)["ui/notifications/tool-input"], 1);
  const resultMsg = (raw.first as Array<Record<string, unknown>>).find((m) => m.m === "ui/notifications/tool-result");
  assert.deepEqual([...(resultMsg?.keys as string[])].sort(), ["_meta", "content", "structuredContent"]);
  assert.deepEqual(d.delivered, { toolInput: 1, toolResult: 1 });
  assert.deepEqual(d.appTools, { via: "small", smallRefused: null });
  // privacy: the frame's place by origin only, the user agent by its product tokens
  assert.equal(d.href, "about:srcdoc");
  assert.ok(d.referrer === null || Object.keys(rec(d.referrer)).join() === "origin,path,query", "referrer");
  assert.doesNotMatch(String(d.userAgent), /Mozilla|AppleWebKit|X11/);
  assert.match(String(d.userAgent), /Chrome\/\d/);
  // one declared inline height, as the real widget, and no auto-resize
  assert.equal(d.declaredHeight, 480);
  const sizes = hostRecords.filter((r) => r.mount === "m1" && r.kind === "size");
  assert.deepEqual(
    sizes.map((s) => rec(s.data).height),
    [480],
  );
  assert.equal(typeof rec(d.timing).tFirstFrame, "number", "first frame timed");
  assert.match(
    String(await frame.locator("#f-boot").textContent()),
    /^1 \(id [A-Z2-7]{8}\), logged via pid \d+ \(claude-ai\)/,
  );
  assert.match(
    String(await frame.locator("#f-key").textContent()),
    new RegExp(`^${key} \\(found in content, structuredContent, _meta\\)`),
  );
  const restored = await waitFor("the restore line", () => viewLines(key, "state-restored")[0]);
  assert.equal(restored.data.boot, 1);
  assert.equal(rec(restored.data.data).state, null);
  const seen = await waitFor("the first in-view line", () => viewLines(key, "in-view")[0]);
  assert.equal(rec(seen.data.data).first, true);
  process.stdout.write(`  storage on first mount: ${JSON.stringify(storage)}\n`);
});

test("Set state B in the view (server B); server A's probe_state reads it and logs the keys it was asked", async () => {
  const frame = page.frameLocator("#m1");
  await frame.locator("#set-b").click();
  await waitText(frame, "#f-state", /^B, set/);
  const state = rec(record(key).state);
  assert.equal(state.value, "B");
  assert.equal(state.pid, pidB);
  assert.equal(state.boot, 1);
  const answer = (await clientA.callTool({ name: "probe_state", arguments: { keys: [key] } })) as Result;
  assert.match(
    text(answer),
    new RegExp(`^${key} "first" \\(small\\): state B, set .* by pid ${pidB} \\(claude-ai\\) on boot 1; boots 1`),
  );
  const row = (answer.structuredContent?.views as Array<Record<string, unknown>>)[0]!;
  assert.equal(row.state, "B");
  assert.equal(answer.structuredContent?.answeredByPid, pidA);
  const read = readLog()
    .filter((l) => l.event === "state-read")
    .at(-1);
  assert.deepEqual(read?.data.keys, [key]);
  assert.deepEqual((read?.data.rows as unknown[])[0], { key, known: true, kind: "small", state: "B", boots: 1 });
});

test("the view's message, model-context and display-mode buttons reach the host; the codeword stays out of the log", async () => {
  const frame = page.frameLocator("#m1");
  await frame.locator("#send-message").click();
  await waitFor("message 1 resolved", () => viewLines(key, "message-resolved")[0]);
  await frame.locator("#send-message").click();
  const rejected = await waitFor("message 2 rejected", () => viewLines(key, "message-rejected")[0]);
  assert.match(String(rec(rejected.data.data).error), /declined/);
  await frame.locator("#model-context").click();
  const ctx = await waitFor("model context resolved", () => viewLines(key, "model-context-resolved")[0]);
  assert.equal(rec(ctx.data.data).n, 1);
  const shown = await waitText(frame, "#outcome", /codeword [A-Z2-7]{4}-[A-Z2-7]{4}/);
  const codeword = /codeword ([A-Z2-7]{4}-[A-Z2-7]{4})/.exec(shown)![1]!;
  const sent = viewLines(key, "model-context-sent")[0];
  assert.equal(rec(sent?.data.data).codewordHint, codeword.slice(0, 2));
  assert.match(
    String(rec(sent?.data.data).text),
    new RegExp(`${key} reports: its state is B, and its codeword is ..\\*\\*-\\*\\*\\*\\*`),
  );
  const toHost = hostRecords.find((r) => r.mount === "m1" && r.kind === "model-context");
  assert.match(JSON.stringify(toHost?.data), new RegExp(codeword), "the host got the whole codeword");
  assert.ok(!readFileSync(join(stateFolder, "log.jsonl"), "utf8").includes(codeword), "the log has no codeword");
  assert.ok(![...stderrA, ...stderrB].some((l) => l.includes(codeword)), "stderr has no codeword");
  await frame.locator("#fullscreen").click();
  const mode = await waitFor("display mode result", () => viewLines(key, "display-mode-result")[0]);
  assert.equal(rec(mode.data.data).mode, "fullscreen");
  const changed = await waitFor("host context change", () => viewLines(key, "hostcontext-changed")[0]);
  assert.equal(rec(changed.data.data).displayMode, "fullscreen");
  if (process.env.PROBE_SCREENSHOT)
    await page.screenshot({ path: join(process.env.PROBE_SCREENSHOT, "probe-view.png") });
  const kinds = hostRecords.filter((r) => r.mount === "m1").map((r) => r.kind);
  for (const k of ["initialized", "message", "model-context", "display-mode"]) assert.ok(kinds.includes(k), k);
});

test("a mark, then a remount replaying the content only: boot 2 restores B, after the mark, with no new probe_open", async () => {
  const frame = page.frameLocator("#m1");
  await frame.locator("#mark-reload").click();
  const marked = await waitFor("the mark", () => viewLines(key, "mark")[0]);
  assert.deepEqual(marked.data.data, { action: "reload", label: "Reload the chat" });
  await unmount("m1");
  const replay: Result = { content: openResult.content };
  const frame2 = await mount("m2", clientA, smallHtml, replay, { toolInfoId: openRpcId });
  const boot = await waitFor("boot 2", () => viewLines(key, "boot").find((l) => l.data.boot === 2));
  assert.equal(boot.pid, pidA, "this remount's calls went to server A");
  const d = rec(boot.data.data);
  assert.deepEqual(d.keyFound, { content: key, structuredContent: null, meta: null });
  assert.equal(rec(d.result).structuredContent, null);
  assert.equal(rec(d.result).meta, null);
  await waitText(frame2, "#f-state", /^B \(restored/);
  const restored = await waitFor("restore of boot 2", () =>
    viewLines(key, "state-restored").find((l) => l.data.boot === 2),
  );
  assert.equal(rec(rec(restored.data.data).state).value, "B");
  assert.equal(rec(rec(restored.data.data).state).pid, pidB, "set by B, restored through A");
  const opens = readLog().filter((l) => l.event === "tools/call" && l.data.name === "probe_open");
  assert.equal(opens.filter((l) => rec(l.data.arguments).label === "first").length, 1, "no new probe_open call");
  const teardown = readLog().find((l) => l.event === "view.teardown" && l.data.key === key);
  assert.ok(teardown, "the unmount's teardown");
  assert.equal(typeof rec(teardown.data.data).sinceLastBeatMs, "number", "the teardown says when it last beat");
});

test("a remount whose text is JSON.stringify(structuredContent) (the Code tab's rewrite) finds the key", async () => {
  await unmount("m2");
  const replay: Result = { content: [{ type: "text", text: JSON.stringify(openResult.structuredContent) }] };
  const frame = await mount("m3", clientB, smallHtml, replay, { toolInput: null });
  const boot = await waitFor("boot 3", () => viewLines(key, "boot").find((l) => l.data.boot === 3));
  const d = rec(boot.data.data);
  assert.deepEqual(d.keyFound, { content: key, structuredContent: null, meta: null });
  assert.equal(rec(d.input).arrived, false);
  assert.equal(rec(d.hostContext).toolInfoId, null, "no toolInfo on this mount");
  await waitText(frame, "#f-state", /^B \(restored/);
  assert.equal((record(key).boots as unknown[]).length, 3);
});

test("a view scrolled out of the window's view and back is seen by its IntersectionObserver", async () => {
  const boot3 = viewLines(key, "boot").find((l) => l.data.boot === 3)!;
  const mine = (): LogLine[] => viewLines(key, "in-view").filter((l) => l.data.bootId === boot3.data.bootId);
  await waitFor("m3's first in-view line", () => mine()[0]);
  await page.evaluate((() => window.probeHost.scrollAway()) as never);
  await waitFor("m3 out of view", () => mine().find((l) => rec(l.data.data).inView === false));
  await page.evaluate(((i: unknown) => window.probeHost.scrollTo(i as string)) as never, "m3");
  const back = await waitFor("m3 back in view", () => mine().find((l, i) => i > 0 && rec(l.data.data).inView === true));
  assert.equal(typeof rec(back.data.data).sinceLastMs, "number");
});

test("two server processes share the state folder: set in A, get and probe_state in B", async () => {
  const set = (await clientA.callTool({ name: "probe_state_set", arguments: { key, state: "A" } })) as Result;
  assert.equal(JSON.parse(text(set)).pid, pidA);
  const got = JSON.parse(
    text((await clientB.callTool({ name: "probe_state_get", arguments: { key } })) as Result),
  ) as Record<string, unknown>;
  assert.equal(rec(got.state).value, "A");
  assert.equal(rec(got.state).pid, pidA);
  assert.equal(got.pid, pidB);
  const listed = (await clientB.callTool({ name: "probe_state", arguments: {} })) as Result;
  assert.match(
    text(listed),
    new RegExp(`${key} "first" \\(small\\): state A, set .* by pid ${pidA} \\(local-agent-mode-designiq-probe\\)`),
  );
  const pids = new Set(
    readLog()
      .filter((l) => l.event === "process-start")
      .map((l) => l.pid),
  );
  assert.ok(pids.has(pidA) && pids.has(pidB), "both processes logged their start");
});

// ── the big view ────────────────────────────────────────────────────────────

let bigKey = "";
test("the big view (about 3.4 MB) boots and logs its timing", async () => {
  const { key: k, result } = await openView("probe_open_big", "big");
  bigKey = k;
  const read = await clientB.readResource({ uri: uriOf("probe_open_big") });
  bigHtml = String((read.contents[0] as { text?: string }).text);
  const bytes = Buffer.byteLength(bigHtml);
  assert.ok(bytes > 3_300_000 && bytes < 3_500_000, `the big view has ${bytes} bytes`);
  const bigId = readLog().find((l) => l.event === "tools/call" && l.data.name === "probe_open_big")?.data.id;
  await mount("m4", clientB, bigHtml, result, {
    toolInfoId: bigId,
    tool: "probe_open_big",
    toolInput: { label: "big" },
  });
  bootedKeys.add(k);
  const boot = await waitFor("the big boot", () => viewLines(bigKey, "boot")[0], 30_000);
  const d = rec(boot.data.data);
  if (process.env.PROBE_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.PROBE_SCREENSHOT, "probe-big-view.png"), fullPage: true });
  }
  assert.equal(d.variant, "big");
  assert.ok(Number(d.bulkBytes) > 2_500_000, `bulk ${String(d.bulkBytes)}`);
  assert.deepEqual(
    d.appTools,
    { via: "small", smallRefused: null },
    "a host that does not restrict: the small view's tools",
  );
  const t = rec(d.timing);
  for (const f of ["t0", "tMain", "tFirstFrame", "tConnected", "tResult", "tKey", "timeOrigin"])
    assert.equal(typeof t[f], "number", f);
  process.stdout.write(
    `  big view: ${bytes} bytes, head->script ${Math.round(Number(t.tMain) - Number(t.t0))} ms, ` +
      `script->connected ${Math.round(Number(t.tConnected) - Number(t.tMain))} ms\n`,
  );
});

test("the big view in a host that refuses tools bound to another view falls back to its own and logs the refusal", async () => {
  const { key: k, result } = await openView("probe_open_big", "big-restricted");
  const frame = await mount("m5", clientB, bigHtml, result, {
    tool: "probe_open_big",
    toolInput: { label: "big-restricted" },
    restrict: true,
  });
  bootedKeys.add(k);
  const boot = await waitFor("the restricted big boot", () => viewLines(k, "boot")[0], 30_000);
  assert.equal(boot.data.via, "probe_log_big");
  const route = rec(rec(boot.data.data).appTools);
  assert.equal(route.via, "big");
  assert.match(String(route.smallRefused), /only the tools bound to its own resource/);
  assert.ok(hostCalls.some((c) => c.mount === "m5" && c.name === "probe_log" && c.refused));
  await waitText(frame, "#f-state", /none set yet/);
  await frame.locator("#set-b").click();
  await waitText(frame, "#f-state", /^B, set/);
  const set = readLog().find((l) => l.event === "state-set" && l.data.key === k);
  assert.equal(set?.data.via, "probe_state_set_big");
  assert.match(String(await frame.locator("#f-route").textContent()), /the big view's own/);
});

// ── what the reviews found ──────────────────────────────────────────────────

test("a key that comes after the 5 s wait: the same boot id boots under it once, its state read once", async () => {
  const { key: k, result } = await openView("probe_open", "late");
  // the result 5.6 s after initialization, while the boot under no key (from 5.0 to 5.25 s) is held 2 s by the host
  const frame = await mount("m6", clientB, smallHtml, result, {
    toolInput: { label: "late" },
    resultDelayMs: 5600,
    slowBootLogMs: 2000,
    phase: "ready",
  });
  bootedKeys.add(k);
  const boot = await waitFor("the late boot", () => viewLines(k, "boot")[0]);
  assert.equal(rec(boot.data.data).late, true);
  const id = String(boot.data.bootId);
  // the boot under no key began first; the host holds it, so its line comes after the late one
  await waitFor("the same boot id under no key", () =>
    readLog().find((l) => l.event === "view.boot" && l.data.key === "none" && l.data.bootId === id),
  );
  assert.match(String(await frame.locator("#f-key").textContent()), /found late/);
  // let the held boot under no key come back, then count
  await new Promise((r) => setTimeout(r, 2500));
  const restores = readLog().filter((l) => l.event === "view.state-restored" && l.data.bootId === id);
  assert.equal(restores.length, 1, "one state-restored for the boot id");
  assert.equal(restores[0]?.data.key, k);
});

test("a tool result ext-apps' schema drops still shows: the host sent it, ext-apps delivered none", async () => {
  const bad: Result = { content: [{ type: "probe-unknown-block" } as never] };
  await mount("m7", clientB, smallHtml, bad, { toolInput: { label: "dropped" }, phase: "no-key" });
  const boot = await waitFor("the boot under no key", () =>
    readLog().find(
      (l) =>
        l.event === "view.boot" &&
        l.data.key === "none" &&
        rec(rec(rec(l.data.data).raw).counts)["ui/notifications/tool-result"] === 1 &&
        rec(rec(l.data.data).delivered).toolResult === 0,
    ),
  );
  const resultMsg = (rec(rec(boot.data.data).raw).first as Array<Record<string, unknown>>).find(
    (m) => m.m === "ui/notifications/tool-result",
  );
  assert.deepEqual(resultMsg?.types, ["probe-unknown-block"]);
  await unmount("m7");
});

test("in a same-origin frame storage keeps an earlier boot's id, and two views hear each other (hello, ack)", async () => {
  const { key: k, result } = await openView("probe_open", "same-origin");
  const sandbox = "allow-scripts allow-forms allow-same-origin";
  await mount("so1", clientB, smallHtml, result, { toolInput: { label: "same-origin" }, sandbox });
  bootedKeys.add(k);
  const first = await waitFor("boot 1", () => viewLines(k, "boot").find((l) => l.data.boot === 1));
  const s1 = rec(rec(first.data.data).storage);
  assert.equal(rec(s1.localStorage).ok, true);
  assert.equal(rec(s1.localStorage).was, null, "nothing from an earlier boot");
  await mount("so2", clientB, smallHtml, result, { toolInput: { label: "same-origin" }, sandbox });
  const second = await waitFor("boot 2", () => viewLines(k, "boot").find((l) => l.data.boot === 2));
  const s2 = rec(rec(second.data.data).storage);
  assert.equal(rec(s2.localStorage).was, first.data.bootId, "localStorage kept boot 1's id");
  assert.equal(rec(s2.indexedDB).was, first.data.bootId, "indexedDB kept boot 1's id");
  const hello = await waitFor("boot 1 heard boot 2's hello", () =>
    viewLines(k, "bc-message").find((l) => l.data.boot === 1 && rec(l.data.data).type === "hello"),
  );
  assert.equal(rec(hello.data.data).fromBoot, second.data.bootId);
  const ack = await waitFor("boot 2 heard boot 1's ack", () =>
    viewLines(k, "bc-message").find((l) => l.data.boot === 2 && rec(l.data.data).type === "ack"),
  );
  assert.equal(rec(ack.data.data).fromBoot, first.data.bootId);
  await unmount("so2");
  await unmount("so1");
});

test("a host that refuses every app-only call: the view says so, does not crash, and its buttons still answer", async () => {
  const { result } = await openView("probe_open", "refused");
  const frame = await mount("m8", clientB, smallHtml, result, { toolInput: { label: "refused" }, refuseAll: true });
  assert.match(String(await frame.locator("#f-boot").textContent()), /the boot could not be logged: .*refuses every/);
  assert.match(String(await frame.locator("#f-state").textContent()), /^could not be read: .*refuses every/);
  await frame.locator("#set-a").click();
  await waitText(frame, "#events", /Set state A failed: .*refuses every tool call/);
  await frame.locator("#inline").click();
  await waitText(frame, "#outcome", /Asked for inline, got inline/);
  await unmount("m8");
});

test("a heartbeat reaches the log within 16 s of a boot (the first at once, the rest in batches)", async () => {
  const beat = await waitFor(
    "a heartbeat",
    () => viewLines(key, "heartbeat")[0] ?? viewLines(bigKey, "heartbeat")[0] ?? viewLines(slowKey, "heartbeat")[0],
    20_000,
  );
  const beats = rec(beat.data.data).beats as Array<Record<string, unknown>>;
  assert.equal(beats[0]?.seq, 1);
  assert.equal(typeof beats[0]?.frames, "number");
  assert.equal(rec(beat.data.data).why, "first");
});

let recallKey = "";
test("an open with the same label and toolUseId as an earlier one, and a long label cut to 40 characters", async () => {
  const again = (await clientA.callTool({
    name: "probe_open",
    arguments: { label: "first" },
    _meta: { "claudecode/toolUseId": "toolu_probe_selftest_1" },
  })) as Result;
  recallKey = String(again.structuredContent?.key);
  opened.push(recallKey);
  const long = "L".repeat(100);
  const { key: longKey } = await openView("probe_open", long);
  assert.equal(record(longKey).label, "L".repeat(40));
  const call = readLog()
    .filter((l) => l.event === "tools/call" && l.data.name === "probe_open")
    .at(-1);
  assert.equal(rec(call?.data.arguments).label, "L".repeat(40), "the tools/call line keeps 40 characters");
  assert.ok(!readFileSync(join(stateFolder, "log.jsonl"), "utf8").includes("L".repeat(41)));
});

test(`a message the host holds ${HELD_MS / 1000} s (a slow approval), part 2: resolved, not timed out at 60 s`, async () => {
  const left = Math.max(0, slowClickedAt + HELD_MS + 15_000 - Date.now());
  const resolved = await waitFor(
    "the held message resolved",
    () => viewLines(slowKey, "message-resolved")[0] ?? viewLines(slowKey, "message-rejected")[0],
    left,
  );
  assert.equal(resolved.event, "view.message-resolved", JSON.stringify(resolved.data));
  assert.ok(Number(rec(resolved.data.data).ms) >= HELD_MS, `resolved after ${String(rec(resolved.data.data).ms)} ms`);
});

test("no view broke the CSP or threw", () => {
  const bad = readLog().filter((l) => l.event === "view.csp-violation" || l.event === "view.error");
  assert.deepEqual(
    bad.map((l) => l.data),
    [],
  );
  assert.deepEqual(pageProblems, []);
});

test("probe_report sums it all up, in local time, and only as text", async () => {
  const answer = (await clientA.callTool({ name: "probe_report", arguments: {} })) as Result;
  const report = text(answer);
  process.stdout.write(`\n----- probe_report -----\n${report}\n----- end -----\n`);
  assert.equal(answer.structuredContent, undefined, "the report once, as text");
  const stateRead = new RegExp(`[0-9:.]+ pid ${pidA} keys \\[${key}\\] -> ${key} small state B`);
  for (const needle of [
    "local time (UTC",
    `pid ${pidA}`,
    `pid ${pidB}`,
    "2 logged, at most 2 running at once",
    "by parent: ppid",
    "client local-agent-mode-designiq-probe 1.0.0",
    "client claude-ai 1.0.0",
    `${key} "first" (small): opened`,
    "  boots 3",
    'after mark "Reload the chat"',
    "boot 1 ended: teardown at",
    "key in content, structuredContent, _meta",
    "no structuredContent + no _meta",
    "(= the open's rpc id (probe_open on pid",
    "numeric, may be coincidence",
    'host {"name":"probe-test-host","version":"1.0.0"}, capabilities [',
    '"message":{"text":{}}',
    "localStorage SecurityError, sessionStorage SecurityError",
    "broadcastChannel constructed",
    "localStorage worked in 2 of",
    "found an earlier boot's id in 1",
    "heard hello from",
    "ack from",
    "restored B",
    "states set (",
    "messages (",
    "REJECTED after",
    "model context (",
    "got fullscreen",
    "in view (",
    "OUT (ratio",
    "frames per beat median",
    `${bigKey} "big" (big)`,
    "big view (3.40 MB)",
    "transfer and parse only",
    "open->frame",
    "first frame",
    "app-only tools bound to the small view, called from the big view: REFUSED in 1 of 2 boot(s)",
    "its own *_big used",
    "key found LATE",
    "(and 1 whose key came late, shown under their key)",
    "ext-apps DROPPED 1 tool result(s)",
    `${recallKey} "first", possible re-call of ${key} (same label, same _meta claudecode/toolUseId)`,
    `Keys ${opened.length}, booted ${bootedKeys.size}`,
    "Marks (the user's next action):",
    "tools/call _meta keys claudecode/toolUseId",
    "each seen by one key only",
    "~/.local/state/designiq-probe/log.jsonl",
  ]) {
    assert.ok(report.includes(needle), `the report names ${JSON.stringify(needle)}`);
  }
  assert.match(report, stateRead);
  assert.match(report, new RegExp(`never booted: .*${recallKey} "first" \\(opened`));
  assert.ok(!report.includes(home), "no home folder in the report");
  assert.match(report, new RegExp(`messages \\(1\\): #1 boot 1 sent [0-9:.]+, resolved after 6\\d{4} ms`));
});

test(`the bundle on ${node20.why} writes only protocol on stdout, logs its start without argv or home, and its exit`, async () => {
  const child = spawn(node20.path, [join(ext, "server", "index.js"), "--kind", "mcpb"], {
    cwd: work,
    env: { PATH: process.env.PATH ?? "", HOME: home },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => (out += String(d)));
  child.stderr.on("data", (d: Buffer) => (err += String(d)));
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  const sendLine = (m: unknown): void => {
    child.stdin.write(`${JSON.stringify(m)}\n`);
  };
  const answered = (id: number): boolean =>
    out.split("\n").some((l) => l.trim() !== "" && (JSON.parse(l) as { id?: number }).id === id);
  try {
    sendLine({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: { extensions: UI_EXTENSION },
        clientInfo: { name: "stdout-check", version: "0" },
      },
    });
    await waitFor("initialize answered", () => answered(1));
    sendLine({ jsonrpc: "2.0", method: "notifications/initialized" });
    sendLine({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    sendLine({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "probe_open", arguments: {} } });
    await waitFor("tools answered", () => answered(2) && answered(3));
  } finally {
    child.stdin.end();
  }
  const code = await Promise.race([exited, new Promise<"hung">((r) => setTimeout(() => r("hung"), 10_000))]);
  if (code === "hung") child.kill("SIGKILL");
  assert.equal(code, 0, "exits when stdin ends");
  const lines = out.split("\n").filter((l) => l.trim() !== "");
  assert.ok(lines.length >= 3);
  for (const l of lines)
    assert.equal((JSON.parse(l) as { jsonrpc?: string }).jsonrpc, "2.0", `stdout line ${l.slice(0, 80)}`);
  assert.match(err, /\[designiq-probe\] .*"event":"process-start"/);
  assert.ok(!err.includes(home), "stderr names no home folder");
  const pid = child.pid;
  const own = readLog().filter((l) => l.pid === pid);
  assert.equal(own[0]?.event, "process-start");
  const start = own[0]!.data;
  assert.equal(start.argv, undefined, "argv is not logged");
  assert.equal(start.argc, 2);
  assert.equal(start.kind, "mcpb");
  assert.equal(start.stateDir, "~/.local/state/designiq-probe");
  if (node20.why.startsWith("nvm v20.")) assert.match(String(start.node), /^v20\./);
  const exit = own.find((l) => l.event === "process-exit");
  assert.equal(exit?.data.reason, "connection closed (stdin ended)");
  process.stdout.write(
    `  stdout check on ${String(start.node)}: ${lines.length} protocol lines, exit ${String(code)}\n`,
  );
});

test("a state folder that cannot be made does not stop the server: it serves, and the report says nothing is logged", async () => {
  const blocker = join(work, "blocker");
  writeFileSync(blocker, "a file where the folder would go");
  const errs: string[] = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(ext, "server", "index.js"), "--kind", "mcpb"],
    cwd: work,
    env: { HOME: home, DESIGNIQ_PROBE_DIR: join(blocker, "probe") },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d: Buffer) => errs.push(String(d)));
  const c = new Client({ name: "broken-store", version: "0" }, { capabilities: { extensions: UI_EXTENSION } });
  try {
    await c.connect(transport);
    assert.ok((await c.listTools()).tools.length >= 4);
    const report = text((await c.callTool({ name: "probe_report", arguments: {} })) as Result);
    assert.match(report, /NOTHING IS LOGGED: the folder could not be made \(ENOTDIR\)/);
    const open = (await c.callTool({ name: "probe_open", arguments: {} })) as Result;
    assert.equal(open.isError, true, "an open that cannot keep its key says so");
  } finally {
    await c.close().catch(() => undefined);
  }
  assert.match(errs.join(""), /the folder could not be made/);
});

// ── the report and the store on their own ───────────────────────────────────

test("the report of a long session stays short: lists cut, boots cut, buckets not counted as keys, reads per view", () => {
  const t0 = Date.parse("2026-12-11T10:00:00.000Z");
  const lines: StoreLine[] = [];
  const at = (ms: number): string => new Date(t0 + ms).toISOString();
  const add = (ms: number, pid: number, event: string, data: Record<string, unknown>): void => {
    lines.push({ ts: at(ms), pid, client: pid === 1 ? "local-agent-mode-x" : "claude-ai", event, data });
  };
  const K = "pv-AAAAAAAAAA";
  add(0, 1, "process-start", { ppid: 9, node: "v22", platform: "darwin", kind: "mcpb", build: "x" });
  add(1, 2, "process-start", { ppid: 9, node: "v22", platform: "darwin", kind: "mcpb", build: "x" });
  add(10, 1, "open", { key: K, kind: "small", label: "s", tool: "probe_open", rpcId: 3 });
  add(20, 2, "resources/read", { uri: "ui://designiq-probe/view-big-0123abcd.html" });
  const bootData = (n: number, ms: number): Record<string, unknown> => ({
    variant: "small",
    origin: "null",
    href: "about:srcdoc",
    visibilityAtStart: "visible",
    visibility: "visible",
    storage: { localStorage: { ok: false, detail: "SecurityError: no" } },
    timing: {
      t0: 1,
      tMain: 20,
      tChecked: 21,
      tConnected: 30,
      tInput: 31,
      tResult: 32,
      tKey: 40,
      timeOrigin: t0 + ms - 500,
      wallAtMain: 0,
    },
    hostInfo: { name: "Claude", version: "1" },
    hostCapabilities: ["message"],
    hostContext: {
      toolInfoId: "toolu_1",
      toolName: "probe_open",
      displayMode: "inline",
      availableDisplayModes: ["inline"],
    },
    input: { arrived: true, argumentKeys: [] },
    result: {
      arrived: true,
      texts: 1,
      types: ["text"],
      textChars: 90,
      structuredContent: null,
      meta: null,
      isError: false,
    },
    keyFound: { content: K, structuredContent: null, meta: null },
    keyFrom: "content",
    keyConflict: false,
    waitedMs: 5,
    late: false,
    n,
  });
  for (let i = 1; i <= 150; i++) {
    const ms = 1000 + i * 20_000;
    add(ms, 2, "view.boot", { key: K, bootId: `B${String(i).padStart(7, "0")}`, boot: i, data: bootData(i, ms) });
    add(ms + 5, 2, "view.teardown", {
      key: K,
      bootId: `B${String(i).padStart(7, "0")}`,
      boot: i,
      data: { sinceLastBeatMs: 100 },
    });
  }
  for (let i = 0; i < 300; i++)
    add(2000 + i * 9000, 2, "view.visibility", {
      key: K,
      bootId: "B0000001",
      boot: 1,
      data: { state: i % 2 ? "visible" : "hidden", sinceLastMs: 5000 },
    });
  for (let i = 0; i < 200; i++)
    add(3000 + i * 9000, 2, "view.hostcontext-changed", {
      key: K,
      bootId: "B0000001",
      boot: 1,
      data: { keys: ["displayMode"], displayMode: "inline" },
    });
  for (let i = 1; i <= 100; i++) {
    add(4000 + i * 9000, 2, "view.message-sent", { key: K, bootId: "B0000001", boot: 1, data: { n: i } });
    add(4100 + i * 9000, 2, "view.message-resolved", {
      key: K,
      bootId: "B0000001",
      boot: 1,
      data: { n: i, ms: 100, result: {} },
    });
    add(4200 + i * 9000, 2, "state-set", { key: K, state: "B", boot: 1 });
  }
  for (let i = 0; i < 150; i++)
    add(5000 + i * 9000, 1, "state-read", {
      keys: [K],
      rows: [{ key: K, known: true, kind: "small", state: "B", boots: 3 }],
    });
  for (let i = 0; i < 100; i++)
    add(6000 + i * 30_000, 2, "view.heartbeat", {
      key: K,
      bootId: "B0000001",
      boot: 1,
      data: {
        beats: [1, 2, 3, 4].map((s) => ({
          seq: s,
          gapMs: s === 4 ? 40_000 : 15_000,
          frames: 900,
          visibility: "visible",
          inView: true,
        })),
      },
    });
  add(7000, 2, "view.boot", {
    key: "none",
    bootId: "NNNNNNNN",
    boot: 1,
    data: { ...bootData(1, 7000), keyFound: { content: null, structuredContent: null, meta: null } },
  });
  add(7100, 2, "view.boot", { key: "invalid", bootId: "IIIIIIII", boot: 1, data: bootData(1, 7100) });
  const records: ViewRecord[] = [
    {
      v: 1,
      key: K,
      kind: "small",
      label: "s",
      opened: { at: at(10), pid: 1, client: "local-agent-mode-x", tool: "probe_open", rpcId: 3, meta: null },
      state: null,
      boots: [],
    },
  ];
  const report = buildReport({
    log: { lines, broken: 0 },
    records,
    logFile: "~/log.jsonl",
    viewsDir: "~/views",
    now: new Date(t0 + 3_100_000),
    build: "test",
    answeredBy: { pid: 1, client: "local-agent-mode-x" },
    offsetMinutes: () => 60,
  });
  const longest = Math.max(...report.split("\n").map((l) => l.length));
  process.stdout.write(
    `  stress report: ${report.length} chars, ${report.split("\n").length} lines, longest ${longest}\n`,
  );
  assert.ok(report.length < 30_000, `${report.length} chars`);
  assert.ok(longest < 3_000, `longest line ${longest}`);
  assert.match(report, /Keys 1, booted 1\n/);
  assert.match(report, /\.\.\. boots 7 to 144 not shown \(138\)/);
  assert.match(report, /visibility \(300\): .*\.\.\. 292 more \.\.\./);
  assert.match(report, /local time \(UTC\+01:00/);
  assert.match(report, /boot 1 11:00:21\.000 /, "local time, one hour east");
  // the small view's boot reads no timing from the big view's resource read
  assert.doesNotMatch(report, /last read->frame/);
  assert.match(report, /no resources\/read in the 60 s before/);
});

test("the store: a stale lock is taken over before a waiter gives up, and the log is renamed past its limit", async () => {
  const dir = mkdtempSync(join(work, "store-"));
  const script = join(work, "store-check.mjs");
  writeFileSync(
    script,
    `
import { utimesSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
const { ProbeStore, blankRecord, tildePath } = await import(${JSON.stringify(pathToFileURL(join(PROBE, "src", "store.ts")).href)});
const dir = process.argv[2];
const out = {};
const store = new ProbeStore(dir, () => ({ pid: 1, client: "t" }), { maxLogBytes: 2000 });
const K = "pv-AAAAAAAAAA";
const lock = join(store.viewsDir, K + ".json.lock");
// a lock 1.5 s old: stale at 5 s, so the update waits about 3.5 s (the old wait limit was 3 s)
writeFileSync(lock, "");
const old = (Date.now() - 1500) / 1000;
utimesSync(lock, old, old);
let t = Date.now();
store.update(K, () => blankRecord(K));
out.waitedMs = Date.now() - t;
out.lockGone = !existsSync(lock);
out.asideLeft = readdirSync(store.viewsDir).filter((n) => n.endsWith(".stale")).length;
for (let i = 0; i < 40; i++) store.log("line", { i, pad: "x".repeat(60) });
out.rotated = store.rotated().length;
out.logBytes = statSync(store.logFile).size;
out.tilde = [tildePath("/Users/ann/Library/x", "/Users/ann"), tildePath("/Users/anna/x", "/Users/ann")];
process.stdout.write(JSON.stringify(out));
`,
  );
  const stdout = await new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [script, dir], { timeout: 20_000 }, (e, so) => (e ? reject(e) : resolve(so))),
  );
  const out = JSON.parse(stdout) as Record<string, unknown>;
  assert.ok(Number(out.waitedMs) > 3000 && Number(out.waitedMs) < 6000, `waited ${String(out.waitedMs)} ms`);
  assert.equal(out.lockGone, true);
  assert.equal(out.asideLeft, 0);
  assert.ok(Number(out.rotated) >= 1, "renamed past 2000 bytes");
  assert.ok(Number(out.logBytes) < 2200, `log.jsonl ${String(out.logBytes)} bytes`);
  assert.deepEqual(out.tilde, ["~/Library/x", "/Users/anna/x"]);
});

test("nothing landed in the real home", () => {
  const real = join(homedir(), ".local", "state", "designiq-probe");
  assert.ok(!existsSync(real), `${real} exists`);
  assert.ok(existsSync(join(stateFolder, "log.jsonl")), "the log is in the temp HOME");
});

function rec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
