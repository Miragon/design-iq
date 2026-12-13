/**
 * designIQ local's one modeler widget (LOCAL_WIDGET, every engine in one page)
 * under the MCP Apps default CSP, driven through the real server, in headless
 * Chromium: a check run by hand, not by `pnpm test` or CI, as it needs the web
 * build and a browser. It starts designIQ local (src/server.ts --kind mcpb
 * --widgets apps/web/dist) through test/mcp-session.ts on a generated folder
 * (a small model of each of the seven notations a modeler opens, a twin of
 * each in a folder of its own, a broken context map, a Markdown document and a
 * board), serves the HTML of its one
 * `ui://` resource behind a minimal MCP Apps host in an iframe sandboxed as
 * Claude Desktop does without the same origin (allow-scripts allow-forms;
 * --same-origin adds allow-same-origin), forwards the widget's tools/call to
 * the server and records every ui/message and ui/update-model-context. Then it
 * walks the modeler: open_modeler on a BPMN model, Open… a Wardley Map (Enter),
 * a decision (its table, the Checks toggle), New… Value Chain, Back twice,
 * Recent, a folder of the menu's path, the team topology, the event storming
 * board and the context map, a switch to the context map that does not parse
 * (its card's Open another model, Escape, the context map again), a reload (a new iframe with the same tool input
 * and result comes back on the model it showed last), modeler_state, the
 * measured rounds (on that modeler mounted once more, after the pages that
 * compare styles: with --same-origin their claims reach it), and "Ask the
 * assistant to fix it" on a context map that
 * does not parse, in an iframe of its own (a Wardley Map always imports: its
 * DSL keeps a line it does not understand). Run it from the repository root:
 *
 *   pnpm --filter @designiq/web build
 *   npx -y playwright@1.56.1 install --only-shell chromium     # once
 *   npx -y -p playwright@1.56.1 -c "node apps/local/test/one-widget-chromium.ts [--same-origin]"
 *
 * Without npx it takes apps/web's own Playwright (its devDependency, with the
 * browser test:browser installs): node apps/local/test/one-widget-chromium.ts.
 * BROWSER=webkit runs it in WebKit (`install webkit` instead, once), without
 * the listener and heap census, which needs the Chrome DevTools Protocol
 * (in Chromium on the widget's own target when its frame runs out of process,
 * else in the frame's context of the page's).
 *
 * It exits 1 when
 *  1. a ui/message reaches the host before the Ask step, or more than one in it;
 *  2. the console of a page of the one widget reports a CSP violation other
 *     than the inlined font faces (every widget rescues those, mcp-app/font.ts),
 *     or the page throws;
 *  3. a designiq:engine:<id> mark (mcp-app/specs/) exists before the first
 *     tool input, or a page opened directly on a model carries another
 *     engine's mark than that model's after its first canvas;
 *  4. the first BPMN canvas comes more than 300 ms after that of today's
 *     mcp-app.html from the same dist (same host, same boot literal, median
 *     of 9), or an in-place switch (Enter in Open… to the imported canvas,
 *     small model, median of 5) takes more than 300 ms;
 *  5. a computed style of an element under the engine host (every property,
 *     and every custom property both pages give it a value) of any of the
 *     seven notations differs from the same model in its single widget from the
 *     same dist: the one widget opened on that model against the single widget
 *     opened on it, and the one widget switched to it against the single
 *     widget switched to it from a twin (both then show the origin line, whose
 *     room moves the canvas's fit). A custom property only the one widget's
 *     sheets reach an element with (the renderers' global :root tokens on the
 *     bpmn-js and dmn-js host) is counted, not compared: the real properties
 *     show whether it changes anything;
 *  6. after the first full round of seven switches, ten more rounds grow the
 *     document's or window's listeners (DOMDebugger.getEventListeners), leave
 *     more than one element in #canvas, or grow the heap after a garbage
 *     collection by more than 2 MB: its objects in a heap snapshot, without
 *     V8's compiled code, which tiering adds to any page that runs the same
 *     functions again. The check lets go of every handle Playwright answers
 *     and discards what DevTools keeps of the console first: either would
 *     keep a destroyed modeler alive.
 * Every landing waits for the widget_modeler_moved the widget reports and
 * checks that the chrome follows the engine: #app's data-kind, the page's
 * title, one engine host in #canvas, the Workshop chip on BPMN alone, the
 * Checks toggle on DMN alone, no second Legend toggle. It prints the
 * resource's bytes, DOMContentLoaded, the first canvas per notation, every
 * switch's time, the heap per engine and after the rounds, and the listener
 * counts.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { LOCAL_WIDGET, MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import { type Recorded, Session, WEB_DIST } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

/** the part of Playwright's API this check uses: Playwright is no dependency of designIQ local */
interface Handle {
  dispose(): Promise<void>;
}
interface JSHandle<R> extends Handle {
  jsonValue(): Promise<R>;
}
interface Frame {
  url(): string;
  click(selector: string, options?: { timeout?: number }): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  selectOption(selector: string, value: string): Promise<unknown>;
  waitForSelector(
    selector: string,
    options?: { timeout?: number; state?: "attached" | "visible" },
  ): Promise<Handle | null>;
  waitForFunction<R, A>(
    fn: (arg: A) => R,
    arg: A,
    options?: { timeout?: number; polling?: "raf" | number },
  ): Promise<JSHandle<R>>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>>;
}
interface ConsoleMessage {
  type(): string;
  text(): string;
  args(): Handle[];
}
interface Page extends Frame {
  goto(url: string): Promise<unknown>;
  close(): Promise<void>;
  frames(): Frame[];
  waitForTimeout(ms: number): Promise<void>;
  on(event: "pageerror", listener: (error: Error) => void): void;
  on(event: "console", listener: (message: ConsoleMessage) => void): void;
}
interface Route {
  request(): { url(): string };
  fulfill(response: {
    status?: number;
    contentType?: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<void>;
}
interface CDPSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, listener: (params: unknown) => void): void;
  off(event: string, listener: (params: unknown) => void): void;
  detach(): Promise<void>;
}
interface BrowserContext {
  newPage(): Promise<Page>;
  exposeBinding(name: string, binding: (source: { page: Page }, ...args: string[]) => unknown): Promise<void>;
  route(url: string, handler: (route: Route) => Promise<void>): Promise<void>;
  newCDPSession(target: Page | Frame): Promise<CDPSession>;
  close(): Promise<void>;
}
interface BrowserType {
  launch(options: { headless: boolean; chromiumSandbox?: boolean }): Promise<{
    newContext(options: {
      viewport: { width: number; height: number };
      reducedMotion?: "reduce";
    }): Promise<BrowserContext>;
    close(): Promise<void>;
  }>;
}
type Playwright = Record<"chromium" | "webkit", BrowserType>;

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SAME_ORIGIN = process.argv.includes("--same-origin");
const ENGINE = process.env.BROWSER === "webkit" ? "webkit" : "chromium";
/** the fake MCP Apps host and the widgets' origin: answered by this check */
const MCP_HOST = "http://mcp-host.test";
const WIDGET_ORIGIN = "http://widget.test";
/** what an MCP Apps host sets for a resource that declares no resourceDomains */
const MCP_DEFAULT_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; media-src 'self' data:; connect-src 'none'";
const SANDBOX = `allow-scripts allow-forms${SAME_ORIGIN ? " allow-same-origin" : ""}`;
/** criterion 4: the one widget's first canvas and an in-place switch may take this much longer, in ms */
const SLOWER_BY = 300;
const SWITCH_MS = 300;
/** criterion 6: heap growth over ten rounds, in bytes */
const HEAP_GROWTH = 2 * 1024 * 1024;
const ROUNDS = 10;

/** waits, then lets go of the handle Playwright answers: a handle keeps its node alive, and with it a modeler the
 *  widget destroyed (the census would count that as the widget's) */
async function waited(handle: Promise<Handle | null>): Promise<void> {
  await (await handle)?.dispose();
}

/** the one npx puts on PATH, else apps/web's devDependency */
function loadPlaywright(): Playwright {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const bin = join(dir, "playwright");
    if (dir !== "" && existsSync(bin)) return createRequire(realpathSync(bin))("playwright") as Playwright;
  }
  try {
    return createRequire(join(ROOT, "apps/web/package.json"))("playwright") as Playwright;
  } catch {
    throw new Error('No playwright: run this through npx -p playwright@1.56.1 -c "node …" (see its header).');
  }
}

// ── the folder ──────────────────────────────────────────────────────────────

interface Model {
  notation: string;
  path: string;
  text: string;
  /** the element clicked so its context pad shows */
  select?: string;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="defs" targetNamespace="http://designiq.test">
  <bpmn:process id="order" name="Order to Cash" isExecutable="false">
    <bpmn:startEvent id="start" name="Order received"><bpmn:outgoing>f1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:task id="check" name="Check order"><bpmn:incoming>f1</bpmn:incoming><bpmn:outgoing>f2</bpmn:outgoing></bpmn:task>
    <bpmn:endEvent id="end" name="Order checked"><bpmn:incoming>f2</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="f1" sourceRef="start" targetRef="check" />
    <bpmn:sequenceFlow id="f2" sourceRef="check" targetRef="end" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="dia"><bpmndi:BPMNPlane id="plane" bpmnElement="order">
    <bpmndi:BPMNShape id="start_di" bpmnElement="start"><dc:Bounds x="160" y="182" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="check_di" bpmnElement="check"><dc:Bounds x="250" y="160" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="end_di" bpmnElement="end"><dc:Bounds x="412" y="182" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNEdge id="f1_di" bpmnElement="f1"><di:waypoint x="196" y="200" /><di:waypoint x="250" y="200" /></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="f2_di" bpmnElement="f2"><di:waypoint x="350" y="200" /><di:waypoint x="412" y="200" /></bpmndi:BPMNEdge>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;

const DMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" id="credit" name="Credit" namespace="http://designiq.test">
  <decision id="limit" name="Credit limit">
    <decisionTable id="table" hitPolicy="FIRST">
      <input id="in1" label="Segment"><inputExpression id="ie1" typeRef="string"><text>segment</text></inputExpression></input>
      <output id="out1" name="limit" typeRef="number" />
      <rule id="r1"><inputEntry id="e1"><text>"gold"</text></inputEntry><outputEntry id="o1"><text>5000</text></outputEntry></rule>
      <rule id="r2"><inputEntry id="e2"><text>-</text></inputEntry><outputEntry id="o2"><text>1000</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI><dmndi:DMNDiagram id="dd"><dmndi:DMNShape id="limit_di" dmnElementRef="limit"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape></dmndi:DMNDiagram></dmndi:DMNDI>
</definitions>
`;

/** the seven, in the order a round switches through them (the round starts on the context map) */
const MODELS: readonly Model[] = [
  { notation: "bpmn", path: "models/a.bpmn", text: BPMN, select: "check" },
  {
    notation: "wardley",
    path: "models/tea.owm",
    text: "title Tea Shop\ncomponent Kettle [0.40, 0.60]\ncomponent Water [0.70, 0.30]\nKettle->Water\n",
  },
  { notation: "dmn", path: "models/sales/credit.dmn", text: DMN, select: "limit" },
  {
    notation: "team-topology",
    path: "models/sales/squads.tt",
    text: json({
      version: 3,
      title: "Squads",
      nodes: [
        {
          id: "team_payments",
          type: "stream-aligned",
          label: "Payments",
          position: { x: 40, y: 40 },
          size: { width: 280, height: 96 },
        },
        {
          id: "team_platform",
          type: "platform",
          label: "Platform",
          position: { x: 40, y: 220 },
          size: { width: 280, height: 96 },
        },
      ],
      interactions: [],
      flows: [],
    }),
    select: "team_payments",
  },
  {
    notation: "value-chain",
    path: "models/harbour.vc.json",
    text: json({
      connections: [],
      elements: [
        { bounds: { height: 80, width: 320, x: 40, y: 40 }, elementType: "step", id: "step_berth", name: "Unloading" },
        { bounds: { height: 80, width: 320, x: 40, y: 220 }, elementType: "step", id: "step_desk", name: "Customs" },
      ],
      meta: { name: "Harbour" },
      schemaVersion: 1,
    }),
    select: "step_berth",
  },
  {
    notation: "event-storming",
    path: "models/box-office.storm",
    text: "title Box Office\ncommand Sell ticket [240, 300]\nevent Ticket sold [620, 300]\n",
  },
  {
    notation: "context-map",
    path: "models/airport.cm.json",
    text: json({
      version: 1,
      title: "Airport",
      contexts: [
        { label: "Check-in", id: "ctx_gate", position: { x: 40, y: 40 }, size: { width: 320, height: 110 } },
        { label: "Desk", id: "ctx_desk", position: { x: 40, y: 220 }, size: { width: 320, height: 110 } },
      ],
      relationships: [],
    }),
    select: "ctx_gate",
  },
];
const model = (notation: string): Model => MODELS.find((m) => m.notation === notation)!;
/** a context map that does not parse: the widget's import-failed card */
const BROKEN = "models/broken.cm.json";
const BROKEN_TEXT = '{ "version": 1, "title": "Broken", "contexts": [\n';
/** each model's twin: its single widget opens on it and switches to the model, as the one widget does */
const twinOf = (m: Model): string => `models/twins/twin${m.path.slice(m.path.indexOf("."))}`;
const NO_MODELER = ["models/notes.md", "models/overview.board"];

function folder(): string {
  const dir = join(tempDir("designiq-one-widget-"), "content");
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write("designiq.yml", "models: models\n");
  for (const m of MODELS) {
    write(m.path, m.text);
    write(twinOf(m), m.text);
  }
  write(BROKEN, BROKEN_TEXT);
  write("models/notes.md", "# Notes\n\nNo modeler opens this yet.\n");
  write(
    "models/overview.board",
    `${JSON.stringify({ format: "structured-model", meta: { title: "Overview", version: 1 }, version: 1 })}\n`,
  );
  return dir;
}

// ── what the chrome shows per notation ──────────────────────────────────────

const widgetOf = (notation: string) => MCP_APP_WIDGETS.find((w) => w.notation === notation)!;
const kindOf = (notation: string): string => (notation === "bpmn" || notation === "dmn" ? notation : "miragon");
const titleOf = (notation: string): string =>
  notation === "bpmn"
    ? "designIQ modeler"
    : notation === "dmn"
      ? "designIQ decision modeler"
      : `designIQ ${byId(notation)!.label} modeler`;
/** the menu's New <noun>…: the notation's own noun (shell.ts modelNoun) */
const nounOf = (notation: string): string => byId(notation)!.noun.singular;
/** the mark the spec module of `notation` leaves when evaluated (the five Miragon notations share one) */
const markOf = (notation: string): string =>
  `designiq:engine:${notation === "bpmn" || notation === "dmn" ? notation : "miragon"}`;
/** what shows once a model of `notation` is imported (a one-decision DMN opens on its table) */
const readyOf = (notation: string): string => (notation === "dmn" ? ".tjs-table" : ".djs-shape[data-element-id]");
const notationOfPath = (path: string): string =>
  MODELS.find((m) => path.endsWith(m.path.slice(m.path.indexOf("."))))!.notation;

// ── the host ────────────────────────────────────────────────────────────────

/** one view per page: the iframe made by start(), the tool input and result on initialized */
const HOST_PAGE = `<!doctype html><html><body style="margin:0"><script>
let frame;
let cfg;
const post = (msg) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...msg }, "*");
window.start = (next) => {
  cfg = next;
  frame = document.createElement("iframe");
  frame.style.cssText = "width:1100px;height:760px;border:0;display:block";
  frame.setAttribute("sandbox", cfg.sandbox);
  document.body.append(frame);
  frame.src = cfg.src;
};
window.addEventListener("message", async (e) => {
  if (!frame || e.source !== frame.contentWindow || e.data?.jsonrpc !== "2.0") return;
  const m = e.data;
  if (m.method === "ui/initialize") {
    post({ id: m.id, result: { protocolVersion: m.params.protocolVersion, hostInfo: { name: "one-widget-check", version: "1.0.0" },
      hostCapabilities: { serverTools: {}, openLinks: {}, logging: {}, message: { text: {} }, updateModelContext: { text: {} } },
      hostContext: { theme: "light", displayMode: "inline", availableDisplayModes: ["inline"], containerDimensions: { width: 1100, maxHeight: 760 } } } });
  } else if (m.method === "ui/notifications/initialized") {
    if (cfg.gate) await window.__beforeInput();
    post({ method: "ui/notifications/tool-input", params: { arguments: cfg.input } });
    post({ method: "ui/notifications/tool-result", params: cfg.result });
  } else if (m.method === "tools/call") {
    const answer = JSON.parse(await window.__tool(JSON.stringify(m.params)));
    post("error" in answer ? { id: m.id, error: { code: -32603, message: answer.error } } : { id: m.id, result: answer.result });
  } else if (m.method === "ui/message" || m.method === "ui/update-model-context") {
    await window.__record(m.method, JSON.stringify(m.params ?? {}));
    post({ id: m.id, result: {} });
  } else if (m.id !== undefined) {
    post({ id: m.id, result: {} });
  }
});
</script></body></html>`;

interface Call {
  page: string;
  name: string;
  args: Record<string, unknown>;
  isError: boolean;
  text: string;
}

interface Widget {
  label: string;
  page: Page;
  frame: Frame;
  local: boolean;
  input: Record<string, unknown>;
  result: unknown;
}

const failures: string[] = [];
const check = (ok: boolean, what: string): boolean => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
  return ok;
};
const info = (line: string): void => console.log(`     ${line}`);
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const ms = (value: number): string => `${Math.round(value)} ms`;
const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const playwright = loadPlaywright();
if (!existsSync(join(WEB_DIST, LOCAL_WIDGET.file))) {
  throw new Error(`apps/web/dist/${LOCAL_WIDGET.file} is missing: run pnpm --filter @designiq/web build first.`);
}
const content = folder();
const recorded: Recorded[] = [];
const session = await Session.open("one-widget", recorded, {
  kind: "mcpb",
  ui: true,
  roots: [content],
  widgets: WEB_DIST,
});
const browser = await playwright[ENGINE].launch({
  headless: true,
  ...(ENGINE === "chromium" ? { chromiumSandbox: true } : {}),
});
console.log(`in headless ${ENGINE}, the iframe sandboxed "${SANDBOX}"`);

const calls: Call[] = [];
const messages: { page: string; method: string; params: string }[] = [];
const csp: { page: string; text: string }[] = [];
const pageErrors: { page: string; text: string }[] = [];
const marksAtInput = new Map<string, string[]>();

try {
  // ── the served widget ──
  const resources = [...session.resources.entries()];
  check(resources.length === 1, `the server lists one ui:// resource (${resources.map(([uri]) => uri).join(", ")})`);
  const [uri, served] = resources[0]!;
  const bytes = Buffer.byteLength(served);
  info(`${uri}: ${bytes.toLocaleString("en-US")} bytes served, budget ${LOCAL_WIDGET.budget.toLocaleString("en-US")}`);
  check(bytes < LOCAL_WIDGET.budget, `the served widget is below its budget`);
  const literal = /window\.DESIGNIQ_BOOT = ("(?:[^"\\]|\\.)*");/.exec(served)?.[1];
  if (!literal) throw new Error("the served widget carries no boot literal");
  /** a single widget of today, from the same dist, with the boot literal the server put into the one widget */
  const single = (file: string): string =>
    readFileSync(join(WEB_DIST, file), "utf8").replace('"__DESIGNIQ_BOOT__"', () => literal);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const labels = new WeakMap<Page, string>();
  await context.exposeBinding("__tool", async (source, params) => {
    const { name, arguments: args = {} } = JSON.parse(params!) as { name: string; arguments?: Record<string, unknown> };
    const { widgetKey: _key, ...shown } = args;
    const page = labels.get(source.page) ?? "?";
    try {
      const result = (await session.client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content?: { type: string; text?: string }[];
      };
      const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
      calls.push({ page, name, args: shown, isError: result.isError === true, text });
      return JSON.stringify({ result });
    } catch (error) {
      calls.push({ page, name, args: shown, isError: true, text: (error as Error).message });
      return JSON.stringify({ error: (error as Error).message });
    }
  });
  await context.exposeBinding("__record", (source, method, params) => {
    messages.push({ page: labels.get(source.page) ?? "?", method: method!, params: params! });
  });
  await context.exposeBinding("__beforeInput", async (source) => {
    const frame = source.page.frames().find((f) => f.url().startsWith(WIDGET_ORIGIN));
    const marks = frame ? await frame.evaluate(engineMarks, undefined) : ["(no widget frame)"];
    marksAtInput.set(labels.get(source.page) ?? "?", marks);
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === MCP_HOST) return route.fulfill({ contentType: "text/html", body: HOST_PAGE });
    if (url.origin === WIDGET_ORIGIN) {
      const [, side, file] = url.pathname.split("/");
      const body =
        side === "local" ? served : file && MCP_APP_WIDGETS.some((w) => w.file === file) ? single(file) : undefined;
      if (body === undefined) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ contentType: "text/html", headers: { "Content-Security-Policy": MCP_DEFAULT_CSP }, body });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  /** a new view: the open tool's call (or `again`, a reload's), a page, the iframe */
  async function mount(
    label: string,
    opts: { notation: string; path: string; local: boolean; gate?: boolean; again?: Widget },
  ): Promise<Widget> {
    const input = opts.again?.input ?? { path: opts.path };
    const result =
      opts.again?.result ?? (await session.client.callTool({ name: widgetOf(opts.notation).tool, arguments: input }));
    const page = await context.newPage();
    labels.set(page, label);
    page.on("pageerror", (error) => pageErrors.push({ page: label, text: error.message }));
    page.on("console", (message) => {
      const text = message.text();
      // Playwright holds a console call's arguments (the SDK logs each message it sends) until let go
      for (const arg of message.args()) void arg.dispose().catch(() => undefined);
      if (/Content Security Policy/.test(text)) csp.push({ page: label, text });
      else if (message.type() === "error" && /^Uncaught/.test(text)) pageErrors.push({ page: label, text });
    });
    await page.goto(`${MCP_HOST}/host.html`);
    const src = opts.local
      ? `${WIDGET_ORIGIN}/local/${basename(uri)}`
      : `${WIDGET_ORIGIN}/single/${widgetOf(opts.notation).file}`;
    await page.evaluate((cfg) => (window as unknown as { start(c: unknown): void }).start(cfg), {
      src,
      sandbox: SANDBOX,
      input,
      result,
      gate: opts.gate === true,
    });
    let frame: Frame | undefined;
    for (const deadline = Date.now() + 30_000; !frame && Date.now() < deadline; await page.waitForTimeout(20)) {
      frame = page.frames().find((f) => f.url().startsWith(WIDGET_ORIGIN));
    }
    if (!frame) throw new Error(`${label}: the widget did not load`);
    return { label, page, frame, local: opts.local, input, result };
  }

  /** the frame's clock once `notation`'s canvas shows in a host markHost did not mark; then the reported move */
  async function landed(w: Widget, notation: string, path: string, since: number): Promise<number> {
    const handle = await w.frame.waitForFunction(
      (to: { kind: string; ready: string }) => {
        const hosts = document.querySelectorAll("#canvas > .engine-host");
        if (document.getElementById("app")?.dataset.kind !== to.kind || hosts.length !== 1) return false;
        const host = hosts[0] as Element & { checkWas?: true };
        return host.checkWas !== true && host.querySelector(to.ready) ? performance.now() : false;
      },
      {
        kind: kindOf(notation),
        ready: path.endsWith(".vc.json") && !MODELS.some((m) => m.path === path) ? ".djs-container" : readyOf(notation),
      },
      { timeout: 30_000, polling: "raf" },
    );
    const at = (await handle.jsonValue()) as number;
    await handle.dispose();
    for (const deadline = Date.now() + 15_000; ; await w.page.waitForTimeout(25)) {
      if (
        calls.slice(since).some((c) => c.page === w.label && c.name === "widget_modeler_moved" && c.args.path === path)
      )
        break;
      if (Date.now() > deadline) throw new Error(`${w.label}: no widget_modeler_moved for ${path}`);
    }
    return at;
  }

  /** before a switch to another notation: the engine host on screen goes with it (the five Miragon notations
   *  share #app's data-kind), so landed() waits for a host of its own */
  async function markHost(w: Widget): Promise<void> {
    await w.frame.evaluate(() => {
      const host = document.querySelector("#canvas > .engine-host") as (Element & { checkWas?: true }) | null;
      if (host) host.checkWas = true;
    }, undefined);
  }

  /** the chrome follows the engine on screen */
  async function chromeFollows(w: Widget, notation: string, where: string): Promise<void> {
    if (notation === "dmn") {
      // the toggle shows once get_decision_tests answered
      await waited(
        w.frame.waitForFunction(() => document.getElementById("checks-toggle")?.hidden === false, undefined, {
          timeout: 10_000,
        }),
      ).catch(() => undefined);
    }
    const seen = await w.frame.evaluate(
      () => ({
        kind: document.getElementById("app")?.dataset.kind,
        title: document.title,
        hosts: document.querySelectorAll("#canvas > .engine-host").length,
        inCanvas: document.getElementById("canvas")?.childElementCount ?? -1,
        workshop: document.querySelector('#mode-slot [role="switch"]') !== null,
        checks: document.getElementById("checks-toggle")?.hidden === false,
        legends: document.querySelectorAll("#legend-toggle").length,
        ids: ["legend", "legend-toggle", "checks"].map((id) => document.querySelectorAll(`#${id}`).length),
      }),
      undefined,
    );
    const wrong = [
      seen.kind !== kindOf(notation) ? `data-kind ${seen.kind}` : "",
      seen.title !== titleOf(notation) ? `title "${seen.title}"` : "",
      seen.hosts !== 1 || seen.inCanvas !== 1 ? `${seen.hosts} engine hosts, ${seen.inCanvas} elements in #canvas` : "",
      seen.workshop !== (notation === "bpmn") ? `Workshop chip ${seen.workshop ? "shown" : "missing"}` : "",
      seen.checks !== (notation === "dmn") ? `Checks toggle ${seen.checks ? "shown" : "missing"}` : "",
      seen.legends > 1 || seen.ids.some((n) => n > 1) ? `ids twice: ${seen.ids.join(", ")}` : "",
    ].filter(Boolean);
    check(
      wrong.length === 0,
      `${where}: the chrome follows ${notation}${wrong.length ? ` (${wrong.join("; ")})` : ""}`,
    );
  }

  const FILTER = '#models input[role="combobox"]';
  /** Open…, the filter typed, `path` the active row */
  async function openPanel(w: Widget, path: string | undefined): Promise<void> {
    await w.frame.click("#menu-trigger");
    await w.frame.click('[data-key="open-model"]');
    await waited(w.frame.waitForSelector(FILTER, { state: "visible" }));
    if (path !== undefined) await w.frame.fill(FILTER, path.split("/").at(-1)!);
    await waited(
      w.frame.waitForFunction(
        (want: string | null) => {
          const id = document.querySelector('#models input[role="combobox"]')?.getAttribute("aria-activedescendant");
          const row = id ? document.getElementById(id) : null;
          return row?.classList.contains("tree-model") === true && (want === null || row.title === want);
        },
        path ?? null,
        { timeout: 15_000 },
      ),
    );
  }
  /** Enter in Open… on `path`: the time from the key to its imported canvas; `same`: a model of the notation on
   *  screen (a single widget's switch), whose engine stays */
  async function switchTo(w: Widget, path: string, where: string, same = false): Promise<number> {
    const notation = notationOfPath(path);
    const since = calls.length;
    await openPanel(w, path);
    if (!same) await markHost(w);
    const t0 = await w.frame.evaluate(() => performance.now(), undefined);
    await w.frame.press(FILTER, "Enter");
    const took = (await landed(w, notation, path, since)) - t0;
    await chromeFollows(w, notation, where);
    return took;
  }
  async function menuItem(w: Widget, key: string): Promise<string> {
    await w.frame.click("#menu-trigger");
    const text = await w.frame.evaluate(
      (k: string) => document.querySelector(`#menu [data-key="${k}"]`)?.textContent?.trim() ?? "",
      key,
    );
    await w.frame.click(`#menu [data-key="${key}"]`);
    return text;
  }

  // ── 1. the flow ──
  console.log("\nThe flow");
  const opened = await mount("flow", { notation: "bpmn", path: model("bpmn").path, local: true, gate: true });
  const modelerId = (opened.result as { structuredContent?: { modelerId?: string } }).structuredContent?.modelerId;
  check(typeof modelerId === "string", `open_modeler names a modeler id (${modelerId})`);
  const firstCanvas = await landed(opened, "bpmn", model("bpmn").path, 0);
  info(`first BPMN canvas ${ms(firstCanvas)} after the iframe's navigation`);
  check(
    (marksAtInput.get("flow") ?? ["(never asked)"]).length === 0,
    `no engine evaluated before the tool input (${(marksAtInput.get("flow") ?? ["(never asked)"]).join(", ") || "none"})`,
  );
  const bootMarks = await opened.frame.evaluate(engineMarks, undefined);
  check(
    bootMarks.join() === markOf("bpmn"),
    `after the first BPMN canvas only BPMN's engine (${bootMarks.join(", ")})`,
  );
  await chromeFollows(opened, "bpmn", "open_modeler");
  const newItem = await menuItem(opened, "new-model").catch(() => "");
  check(newItem === `New ${nounOf("bpmn")}…`, `the BPMN modeler's menu says ${newItem}`);
  await opened.frame.click('#models button[aria-label="Close"]').catch(() => undefined);

  // Open…: no hand-off anywhere, Markdown and the board say No modeler yet
  await openPanel(opened, undefined);
  const rows = await opened.frame.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>("#models li.tree-model")].map((li) => ({
        path: li.title,
        tag: li.querySelector(".models-tag")?.textContent ?? "",
      })),
    undefined,
  );
  const panelText = await opened.frame.evaluate(() => document.getElementById("models")?.textContent ?? "", undefined);
  check(!/Opens through Claude/.test(panelText), "Open… says Opens through Claude nowhere");
  for (const path of NO_MODELER) {
    const row = rows.find((r) => r.path === path);
    check(row?.tag === "No modeler yet", `Open…: ${path} says No modeler yet (${row ? `"${row.tag}"` : "no row"})`);
  }
  for (const m of MODELS.filter((x) => rows.some((r) => r.path === x.path))) {
    check(
      rows.find((r) => r.path === m.path)!.tag === (m.notation === "bpmn" ? "Open now" : ""),
      `Open…: ${m.path}'s tag`,
    );
  }
  await opened.frame.press(FILTER, "Escape");

  const flowSwitch = async (path: string, where: string): Promise<void> => {
    info(`${where}: ${ms(await switchTo(opened, path, where))}`);
  };
  await flowSwitch(model("wardley").path, "Open… a Wardley Map (Enter)");
  const newMap = await menuItem(opened, "new-model").catch(() => "");
  check(newMap === `New ${nounOf("wardley")}…`, `the menu follows: ${newMap}`);
  await opened.frame.click('#models button[aria-label="Close"]').catch(() => undefined);
  await flowSwitch(model("dmn").path, "Open… a decision (Enter)");

  // New… Value Chain in the decision's folder
  let since = calls.length;
  const newDecision = await menuItem(opened, "new-model");
  check(newDecision === `New ${nounOf("dmn")}…`, `the menu follows: ${newDecision}`);
  await waited(opened.frame.waitForSelector("#models-new", { state: "visible" }));
  await opened.frame.fill("#models-name", "Porter");
  await opened.frame.selectOption("#models-notation", "value-chain");
  await markHost(opened);
  await opened.frame.click('#models-new button[type="submit"]');
  const created = await (async () => {
    for (const deadline = Date.now() + 15_000; Date.now() < deadline; await opened.page.waitForTimeout(25)) {
      const call = calls.slice(since).find((c) => c.name === "widget_create_model" && !c.isError);
      if (call) return String(call.args.path);
    }
    throw new Error("New…: no widget_create_model");
  })();
  await landed(opened, "value-chain", created, since);
  await chromeFollows(opened, "value-chain", `New… Value Chain (${created})`);
  check(
    created.startsWith("models/sales/") && existsSync(join(content, created)),
    `New… created ${created} beside the decision`,
  );

  since = calls.length;
  await markHost(opened);
  check((await menuItem(opened, "back")) === "Back to credit", "Back names the decision");
  await landed(opened, "dmn", model("dmn").path, since);
  await chromeFollows(opened, "dmn", "Back");
  since = calls.length;
  await markHost(opened);
  check((await menuItem(opened, "back")) === "Back to tea", "Back again names the map");
  await landed(opened, "wardley", model("wardley").path, since);
  await chromeFollows(opened, "wardley", "Back again");

  // Recent: its first row, the newest model shown here but the open one
  await openPanel(opened, undefined);
  const recent = await opened.frame.evaluate(() => {
    const id = document.querySelector('#models input[role="combobox"]')?.getAttribute("aria-activedescendant");
    return (id ? document.getElementById(id)?.title : undefined) ?? "";
  }, undefined);
  check(recent === model("dmn").path, `Recent's first row is the newest other model (${recent})`);
  since = calls.length;
  await markHost(opened);
  await opened.frame.press(FILTER, "Enter");
  await landed(opened, notationOfPath(recent), recent, since);
  await chromeFollows(opened, notationOfPath(recent), "Recent (Enter)");

  // a folder of the menu's path: Open… at it, a model of another notation in it
  since = calls.length;
  await menuItem(opened, "folder:models/sales");
  await waited(
    opened.frame.waitForSelector(`#models li.tree-model[title="${model("team-topology").path}"]`, {
      state: "visible",
    }),
  );
  await markHost(opened);
  await opened.frame.click(`#models li.tree-model[title="${model("team-topology").path}"]`);
  await landed(opened, "team-topology", model("team-topology").path, since);
  await chromeFollows(opened, "team-topology", "a folder of the menu's path, then a click");
  await flowSwitch(model("event-storming").path, "Open… the event storming board");
  await flowSwitch(model("context-map").path, "Open… the context map");

  // a switch that fails over the landed context map: the context map that does not parse. Its card hides the menu
  // (Open… and Back with it) and offers Open another model: the tree in the card's place over the inert canvas, the
  // card back on Escape, and the model chosen there lands (the context map again, which the reload below expects)
  since = calls.length;
  await openPanel(opened, BROKEN);
  await opened.frame.press(FILTER, "Enter");
  const failedCard = (): Promise<void> =>
    waited(
      opened.frame.waitForFunction(() => document.getElementById("app")?.dataset.state === "import-failed", undefined, {
        timeout: 15_000,
      }),
    );
  await failedCard();
  const cardActions = await opened.frame.evaluate(
    () => [...document.querySelectorAll("#state button")].map((b) => b.textContent?.trim() ?? ""),
    undefined,
  );
  check(
    cardActions.join() === "Ask the assistant to fix it,Open another model",
    `a failed switch's card: ${cardActions.join(", ")}`,
  );
  const openAnother = async (): Promise<void> => {
    await opened.frame.click('#state button:has-text("Open another model")');
    await waited(opened.frame.waitForSelector(FILTER, { state: "visible" }));
  };
  await openAnother();
  const over = await opened.frame.evaluate(
    () => ({
      state: document.getElementById("app")?.dataset.state ?? "",
      gone: document.getElementById("app")?.dataset.gone !== undefined,
      inert: document.getElementById("canvas")?.inert === true,
      menu: document.getElementById("menu-trigger")?.getClientRects().length ?? -1,
    }),
    undefined,
  );
  check(
    over.state === "" && over.gone && over.inert && over.menu === 0,
    `Open another model: the tree alone over the inert canvas (${JSON.stringify(over)})`,
  );
  await opened.frame.press(FILTER, "Escape");
  await failedCard();
  check(
    (await opened.frame.evaluate(() => document.getElementById("models")?.hidden, undefined)) === true,
    "Escape: the tree goes and the card is back",
  );
  await openAnother();
  await opened.frame.fill(FILTER, model("context-map").path.split("/").at(-1)!);
  await waited(
    opened.frame.waitForFunction(
      (want: string) => {
        const id = document.querySelector('#models input[role="combobox"]')?.getAttribute("aria-activedescendant");
        return (id ? document.getElementById(id)?.title : undefined) === want;
      },
      model("context-map").path,
      { timeout: 15_000 },
    ),
  );
  const reread = calls.length;
  await opened.frame.press(FILTER, "Enter");
  // the model under the card, read again: the record names it already, so this landing writes no move
  for (const deadline = Date.now() + 15_000; ; await opened.page.waitForTimeout(25)) {
    const read = calls
      .slice(reread)
      .some(
        (c) => c.page === opened.label && c.name === "get_model_content" && c.args.path === model("context-map").path,
      );
    if (read) break;
    if (Date.now() > deadline) throw new Error("flow: no read of the context map after the failed switch");
  }
  await waited(
    opened.frame.waitForFunction(
      (ready: string) =>
        document.getElementById("app")?.dataset.state === undefined &&
        document.querySelector(`#canvas > .engine-host ${ready}`) !== null,
      readyOf("context-map"),
      { timeout: 15_000 },
    ),
  );
  await chromeFollows(opened, "context-map", "a failed switch, then Open another model");
  const after = await opened.frame.evaluate(
    () => ({
      state: document.getElementById("app")?.dataset.state ?? "",
      gone: document.getElementById("app")?.dataset.gone !== undefined,
      inert: document.getElementById("canvas")?.inert === true,
      menu: document.getElementById("menu-trigger")?.hidden === false,
    }),
    undefined,
  );
  check(
    after.state === "" && !after.gone && !after.inert && after.menu,
    `landed: no card, the canvas live, the menu back (${JSON.stringify(after)})`,
  );

  // a reload: a new iframe with the same input and result shows the context map
  await opened.page.close();
  const reloaded = await mount("reload", { notation: "bpmn", path: model("bpmn").path, local: true, again: opened });
  await landed(reloaded, "context-map", model("context-map").path, 0);
  await chromeFollows(reloaded, "context-map", "the reload");
  const state = await session.call("modeler_state", { ids: [modelerId!] });
  check(
    state.text.includes(
      `${modelerId} (Context Map) shows ${model("context-map").path}; it was opened with ${model("bpmn").path} (BPMN 2.0)`,
    ),
    `modeler_state names the shown and the opened notation: ${state.text.split("\n")[0]}`,
  );
  await reloaded.page.close();

  // ── 2. styles: the single widget, the one widget opened on the model, the one widget switched to it ──
  console.log("\nStyles and the first canvas per notation");
  /** the single widget switched to each model from its twin: the baseline of the round's first landings */
  const baseline = new Map<string, Snapshot[]>();
  for (const m of MODELS) {
    const one = await mount(`single ${m.notation}`, { notation: m.notation, path: m.path, local: false });
    const singleAt = await landed(one, m.notation, m.path, 0);
    const shots = await snapshots(one, m);
    await one.page.close();
    if (m.notation === "bpmn") {
      // the round's modeler was opened with it: no origin line on either side
      baseline.set(m.notation, shots);
    } else {
      const twin = await mount(`single ${m.notation} switched`, {
        notation: m.notation,
        path: twinOf(m),
        local: false,
      });
      await landed(twin, m.notation, twinOf(m), 0);
      await switchTo(twin, m.path, `its single widget, switched from ${twinOf(m)}`, true);
      baseline.set(m.notation, await snapshots(twin, m));
      await twin.page.close();
    }
    const direct = await mount(`direct ${m.notation}`, { notation: m.notation, path: m.path, local: true, gate: true });
    const localAt = await landed(direct, m.notation, m.path, 0);
    const marks = await direct.frame.evaluate(engineMarks, undefined);
    check(
      (marksAtInput.get(`direct ${m.notation}`) ?? ["?"]).length === 0 && marks.join() === markOf(m.notation),
      `${m.notation}: opened directly, only its engine evaluated, after the tool input (${marks.join(", ")})`,
    );
    await chromeFollows(direct, m.notation, `opened directly on ${m.path}`);
    const dcl = await direct.frame.evaluate(domContentLoaded, undefined);
    info(
      `${m.notation}: first canvas ${ms(localAt)} in the one widget (DOMContentLoaded ${ms(dcl)}), ${ms(singleAt)} in its single widget`,
    );
    const directShots = await snapshots(direct, m);
    await direct.page.close();
    await compareShots(m, shots, directShots, "opened directly");
  }

  // ── 3. the rounds ──
  console.log("\nThe rounds (the modeler mounted again, on the context map)");
  // a view mounted after the styles' pages: with the same origin allowed, their BroadcastChannel reaches it, and a
  // newer view of a model takes it over from an older one (the older says the model is open in another modeler)
  const rounds = await mount("rounds", { notation: "bpmn", path: model("bpmn").path, local: true, again: opened });
  await landed(rounds, "context-map", model("context-map").path, 0);
  await chromeFollows(rounds, "context-map", "mounted again for the rounds");
  const cdp = ENGINE === "chromium" ? await frameProbe(context, rounds) : undefined;
  if (ENGINE === "chromium")
    check(cdp !== undefined, `a DevTools session on the widget's frame (${cdp?.how ?? "none"})`);
  const census = async (withObjects = false): Promise<Census | undefined> =>
    cdp ? takeCensus(cdp, withObjects) : undefined;
  const order = MODELS.map((m) => m.notation);
  let afterFirst: Census | undefined;
  let canvasCrowded = 0;
  for (let round = 1; round <= ROUNDS + 1; round++) {
    const times: number[] = [];
    const heaps: string[] = [];
    for (const notation of order) {
      const m = model(notation);
      times.push(await switchTo(rounds, m.path, `round ${round}: ${notation}`).then((t) => t));
      const inCanvas = await rounds.frame.evaluate(
        () => document.getElementById("canvas")?.childElementCount ?? -1,
        undefined,
      );
      if (inCanvas > 1) canvasCrowded++;
      if (round === 1) {
        await compareShots(m, baseline.get(notation)!, await snapshots(rounds, m), "switched to");
        const c = await census();
        if (c) heaps.push(`${notation} ${mb(c.heap)}`);
      } else {
        await interact(rounds, m);
      }
    }
    info(`round ${round}: ${times.map((t) => ms(t)).join(", ")} (median ${ms(median(times))})`);
    if (heaps.length) info(`heap after each landing of round 1: ${heaps.join(", ")}`);
    if (round === 1) {
      afterFirst = await census(true);
      if (afterFirst) info(`after round 1: ${describe(afterFirst)}`);
    }
  }
  check(canvasCrowded === 0, `#canvas holds one element after every switch (${canvasCrowded} switches left more)`);
  const afterAll = await census(true);
  if (afterFirst && afterAll) {
    info(`after round ${ROUNDS + 1}: ${describe(afterAll)}`);
    const grown = [...new Set([...Object.keys(afterAll.listeners), ...Object.keys(afterFirst.listeners)])]
      .filter((k) => (afterAll.listeners[k] ?? 0) > (afterFirst!.listeners[k] ?? 0))
      .map((k) => `${k} ${afterFirst!.listeners[k] ?? 0} -> ${afterAll.listeners[k]}`);
    check(
      grown.length === 0,
      `${ROUNDS} more rounds grow no document or window listener${grown.length ? ` (${grown.join(", ")})` : ""}`,
    );
    const [first, all] = [afterFirst.objects!, afterAll.objects!];
    info(
      `V8's heap grew by ${mb(afterAll.heap - afterFirst.heap)}, its objects but compiled code by ` +
        `${mb(all.bytes - first.bytes)}; detached DOM nodes ${first.detached} -> ${all.detached}`,
    );
    check(
      all.bytes - first.bytes <= HEAP_GROWTH,
      `${ROUNDS} more rounds grow the heap (its objects but compiled code) by ${mb(all.bytes - first.bytes)}, at most ${mb(HEAP_GROWTH)}`,
    );
  }
  await cdp?.session.detach();

  // ── 4. speed ──
  console.log("\nSpeed");
  const switches: number[] = [];
  for (let i = 0; i < 5; i++) {
    const to = i % 2 === 0 ? model("bpmn") : model("wardley");
    switches.push(await switchTo(rounds, to.path, `switch ${i + 1} to ${to.notation}`));
  }
  info(`in-place switches: ${switches.map((t) => ms(t)).join(", ")}`);
  check(
    median(switches) <= SWITCH_MS,
    `an in-place switch takes ${ms(median(switches))} (median of 5), at most ${SWITCH_MS} ms`,
  );
  await rounds.page.close();
  const firsts: Record<"local" | "single", number[]> = { local: [], single: [] };
  const loaded: Record<"local" | "single", number[]> = { local: [], single: [] };
  for (let i = 0; i < 9; i++) {
    for (const side of i % 2 === 0 ? (["local", "single"] as const) : (["single", "local"] as const)) {
      const w = await mount(`first ${side} ${i}`, {
        notation: "bpmn",
        path: model("bpmn").path,
        local: side === "local",
      });
      firsts[side].push(await landed(w, "bpmn", model("bpmn").path, 0));
      loaded[side].push(await w.frame.evaluate(domContentLoaded, undefined));
      await w.page.close();
    }
  }
  info(
    `first BPMN canvas, the one widget: ${firsts.local.map((t) => ms(t)).join(", ")} (DOMContentLoaded median ${ms(median(loaded.local))})`,
  );
  info(
    `first BPMN canvas, mcp-app.html: ${firsts.single.map((t) => ms(t)).join(", ")} (DOMContentLoaded median ${ms(median(loaded.single))})`,
  );
  const later = median(firsts.local) - median(firsts.single);
  check(
    later <= SLOWER_BY,
    `the first BPMN canvas comes ${ms(median(firsts.local))} after navigation, ${ms(later)} after mcp-app.html's (median of 9), at most ${SLOWER_BY} ms`,
  );

  // ── 5. Ask the assistant to fix it ──
  console.log("\nAsk");
  check(messages.filter((m) => m.method === "ui/message").length === 0, "no ui/message before the Ask step");
  const contexts = messages.filter((m) => m.method === "ui/update-model-context").length;
  info(`${contexts} ui/update-model-context before the Ask step`);
  const broken = await mount("broken", { notation: "context-map", path: BROKEN, local: true });
  await waited(
    broken.frame.waitForSelector('#state:not([hidden]) button:has-text("Ask the assistant to fix it")', {
      timeout: 30_000,
    }),
  );
  await broken.frame.click('#state button:has-text("Ask the assistant to fix it")');
  await waited(
    broken.frame.waitForSelector('#lane .toast:has-text("Your request is in the chat")', { timeout: 15_000 }),
  );
  await broken.page.waitForTimeout(500);
  const asked = messages.filter((m) => m.method === "ui/message");
  check(asked.length === 1, `one ui/message in the Ask step (${asked.length})`);
  const said = asked[0]?.params ?? "";
  check(said.includes("broken.cm.json") && !said.includes('"contexts"'), "the request names the file, never its text");
  await broken.page.close();
  await context.close();
} catch (error) {
  check(false, `the check stopped: ${(error as Error).stack ?? String(error)}`);
} finally {
  await browser.close();
  await session.close();
}

// ── what every page did ──
// Chromium words it "Refused to load the font 'data:…'" or "Loading the font 'data:…' violates …"
const fontFaces = csp.filter((c) => /(Refused to load|Loading) the font 'data:/.test(c.text));
const perPage = new Map<string, number>();
for (const c of fontFaces) perPage.set(c.page, (perPage.get(c.page) ?? 0) + 1);
const oneWidget = (page: string): boolean => !page.startsWith("single") && !page.startsWith("first single");
const otherCsp = csp.filter((c) => !fontFaces.includes(c) && oneWidget(c.page));
const facesPerPage = (local: boolean): string =>
  [...new Set([...perPage].filter(([page]) => oneWidget(page) === local).map(([, n]) => n))].join(" or ");
info(
  `CSP reports of inlined font faces (as in every widget): ${facesPerPage(true)} per page of the one widget, ` +
    `${facesPerPage(false)} per single widget page`,
);
for (const c of otherCsp.slice(0, 10)) info(`${c.page}: ${c.text.slice(0, 200)}`);
check(otherCsp.length === 0, `no other CSP violation in the one widget (${otherCsp.length})`);
const widgetErrors = pageErrors.filter((e) => oneWidget(e.page));
for (const e of pageErrors.slice(0, 10)) info(`${e.page}: ${e.text.slice(0, 200)}`);
check(widgetErrors.length === 0, `no uncaught error in the one widget (${widgetErrors.length})`);
const refused = calls.filter((c) => c.isError);
for (const c of refused.slice(0, 10))
  info(`${c.page} ${c.name}(${Object.keys(c.args).join(",")}): ${c.text.slice(0, 160)}`);
check(refused.length === 0, `every call the widgets made answered without an error (${refused.length} did not)`);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.map((f) => `  ${f.split("\n")[0]}`).join("\n")}`);
  process.exit(1);
}
console.log("\nThe one widget opens every notation in place, as fast and as styled as the single widgets.");

// ── helpers that run in the widget, and the comparisons ─────────────────────

/** in the widget: the engine marks its spec modules left (mcp-app/specs/) */
function engineMarks(): string[] {
  return performance
    .getEntriesByType("mark")
    .map((m) => m.name)
    .filter((n) => n.startsWith("designiq:engine:"));
}

/** in the widget: DOMContentLoaded after its navigation, in ms */
function domContentLoaded(): number {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return nav?.domContentLoadedEventEnd ?? -1;
}

/** one element's computed style: its signature (what pairs it up), its box and every property */
interface Sample {
  sig: string;
  rect: string;
  style: Record<string, string>;
}
interface Snapshot {
  state: string;
  /** the custom properties the page's sheets declare */
  declared: string[];
  samples: Sample[];
}

/** in the widget: every element under the engine host, every computed property and every declared custom property */
function sampleStyles(): { declared: string[]; samples: Sample[] } {
  const custom = new Set<string>();
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if ("style" in rule) {
        const style = (rule as CSSStyleRule).style;
        for (let i = 0; i < style.length; i++) if (style[i]!.startsWith("--")) custom.add(style[i]!);
      }
      if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules);
  const names = [...custom].sort();
  // diagram-js names its arrow markers at random per run (marker-<random>): a name, not a style
  const stable = (value: string): string => value.replace(/marker-[a-z0-9]{8,}/g, "marker-*");
  const samples = Array.from(document.querySelectorAll("#canvas > .engine-host, #canvas > .engine-host *")).map(
    (el) => {
      const cs = getComputedStyle(el);
      const style: Record<string, string> = {};
      for (let i = 0; i < cs.length; i++) style[cs[i]!] = stable(cs.getPropertyValue(cs[i]!));
      for (const name of names) style[name] = stable(cs.getPropertyValue(name).trim());
      const classes = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).sort().join(".");
      const r = el.getBoundingClientRect();
      return {
        sig: `${el.localName}${el instanceof HTMLElement && el.id ? `#${el.id}` : ""}${classes ? `.${classes}` : ""}`,
        rect: [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100).join(","),
        style,
      };
    },
  );
  return { declared: names, samples };
}

/** the element clicked (DMN: the DRD first), so the context pad shows */
async function interact(w: Widget, m: Model): Promise<void> {
  if (m.notation === "dmn") {
    await w.frame.click('#mode-slot .seg button:has-text("DRD")');
    await waited(w.frame.waitForSelector(".djs-shape[data-element-id]", { timeout: 15_000 }));
  }
  if (m.select) await w.frame.click(`#canvas .djs-shape[data-element-id="${m.select}"]`);
}

/** the model on screen, settled: one snapshot per state (DMN: its table, then its DRD), the element selected */
async function snapshots(w: Widget, m: Model): Promise<Snapshot[]> {
  const settle = async (): Promise<void> => {
    await w.frame.evaluate(() => document.fonts.ready.then(() => undefined), undefined);
    await w.page.waitForTimeout(1200);
  };
  const shots: Snapshot[] = [];
  if (m.notation === "dmn") {
    await settle();
    shots.push({ state: "decision table", ...(await w.frame.evaluate(sampleStyles, undefined)) });
  }
  await interact(w, m);
  await settle();
  shots.push({ state: m.notation === "dmn" ? "DRD" : "canvas", ...(await w.frame.evaluate(sampleStyles, undefined)) });
  return shots;
}

/** the differences of `next` to `base`: every property, a custom one when both pages give the element a value */
function differences(base: Snapshot, next: Snapshot): { diffs: string[]; onlyNext: number } {
  const shared = new Set(base.declared.filter((n) => next.declared.includes(n)));
  const diffs: string[] = [];
  let onlyNext = 0;
  if (base.samples.length !== next.samples.length)
    diffs.push(`elements: ${base.samples.length} against ${next.samples.length}`);
  for (let i = 0; i < Math.min(base.samples.length, next.samples.length); i++) {
    const a = base.samples[i]!;
    const b = next.samples[i]!;
    if (a.sig !== b.sig) {
      diffs.push(`element ${i}: ${a.sig} against ${b.sig}`);
      break;
    }
    if (a.rect !== b.rect) diffs.push(`${i} ${a.sig}: box ${a.rect} against ${b.rect}`);
    for (const prop of new Set([...Object.keys(a.style), ...Object.keys(b.style)])) {
      if (prop.startsWith("--") && !shared.has(prop)) continue;
      const was = a.style[prop] ?? "";
      const now = b.style[prop] ?? "";
      if (was === now) continue;
      if (prop.startsWith("--") && was === "") onlyNext++;
      else diffs.push(`${i} ${a.sig} ${prop}: ${was.slice(0, 70)} -> ${now.slice(0, 70)}`);
    }
  }
  return { diffs, onlyNext };
}

async function compareShots(m: Model, base: Snapshot[], next: Snapshot[], how: string): Promise<void> {
  for (const [at, shot] of next.entries()) {
    const { diffs, onlyNext } = differences(base[at]!, shot);
    for (const line of diffs.slice(0, 20)) info(line);
    const only = shot.declared.filter((n) => !base[at]!.declared.includes(n)).length;
    check(
      diffs.length === 0,
      `${m.notation} (${shot.state}), the one widget ${how}: ${shot.samples.length} elements, ` +
        `${diffs.length} computed differences to its single widget (${only} custom properties only the one ` +
        `widget declares, ${onlyNext} values of a custom property only the one widget gives an element)`,
    );
  }
}

/** the document's and window's listeners by type, and the heap after a collection */
interface Census {
  listeners: Record<string, number>;
  /** Runtime.getHeapUsage: everything V8 holds, its compiled code included */
  heap: number;
  /** a heap snapshot's objects but V8's compiled code, and its detached DOM nodes (for the rounds) */
  objects?: { bytes: number; detached: number };
}

/** a DevTools session that evaluates in the widget's frame */
interface Probe {
  how: string;
  session: CDPSession;
  /** the frame's execution context in the page's session; undefined on the widget's own target */
  contextId?: number;
}

/** the widget's own target when its frame runs out of process, else the page's session in the frame's context */
async function frameProbe(context: BrowserContext, w: Widget): Promise<Probe | undefined> {
  try {
    return { how: "the frame's own target", session: await context.newCDPSession(w.frame) };
  } catch {
    // in process: the page's session, evaluating in the frame's default context
  }
  interface FrameTree {
    frame: { id: string; url: string };
    childFrames?: FrameTree[];
  }
  const session = await context.newCDPSession(w.page);
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: FrameTree };
  const find = (tree: FrameTree): string | undefined =>
    tree.frame.url.startsWith(WIDGET_ORIGIN) ? tree.frame.id : (tree.childFrames ?? []).map(find).find(Boolean);
  const frameId = find(frameTree);
  const contexts: { id: number; auxData?: { frameId?: string; isDefault?: boolean } }[] = [];
  session.on("Runtime.executionContextCreated", (event) => {
    contexts.push((event as { context: (typeof contexts)[number] }).context);
  });
  await session.send("Runtime.enable");
  const found = contexts.find((c) => c.auxData?.frameId === frameId && c.auxData?.isDefault === true);
  if (!found) return undefined;
  return { how: "the frame's context in the page's session", session, contextId: found.id };
}

async function takeCensus(probe: Probe, withObjects = false): Promise<Census> {
  const cdp = probe.session;
  // what DevTools keeps of the console (the arguments of up to 1,000 calls) is not the widget's
  await cdp.send("Runtime.discardConsoleEntries");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
  const listeners: Record<string, number> = {};
  for (const target of ["document", "window"]) {
    const { result } = (await cdp.send("Runtime.evaluate", {
      expression: target,
      ...(probe.contextId !== undefined ? { contextId: probe.contextId } : {}),
    })) as { result: { objectId: string } };
    const found = (await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId })) as {
      listeners: { type: string }[];
    };
    for (const l of found.listeners) listeners[`${target}:${l.type}`] = (listeners[`${target}:${l.type}`] ?? 0) + 1;
    await cdp.send("Runtime.releaseObject", { objectId: result.objectId });
  }
  return { listeners, heap: usedSize, ...(withObjects ? { objects: await heapObjects(cdp) } : {}) };
}

/**
 * The heap's objects, in a snapshot, without what it files as code: machine
 * code, bytecode, feedback and inline caches. V8 adds those as a page runs the
 * same functions again and tiers them up (3.7 MB over ten rounds, measured
 * 2026-12-13, not levelled off by then), in a page that keeps nothing; a
 * destroyed modeler something still holds shows as objects and detached nodes.
 */
async function heapObjects(cdp: CDPSession): Promise<{ bytes: number; detached: number }> {
  const chunks: string[] = [];
  const collect = (params: unknown): void => {
    chunks.push((params as { chunk: string }).chunk);
  };
  cdp.on("HeapProfiler.addHeapSnapshotChunk", collect);
  try {
    await cdp.send("HeapProfiler.enable");
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", collect);
  }
  const snapshot = JSON.parse(chunks.join("")) as {
    snapshot: { meta: { node_fields: string[]; node_types: [string[]] } };
    nodes: number[];
  };
  const { node_fields: fields, node_types: types } = snapshot.snapshot.meta;
  const [type, size, detachedness] = ["type", "self_size", "detachedness"].map((name) => fields.indexOf(name));
  const code = types[0].indexOf("code");
  let bytes = 0;
  let detached = 0;
  for (let i = 0; i < snapshot.nodes.length; i += fields.length) {
    if (snapshot.nodes[i + type!] !== code) bytes += snapshot.nodes[i + size!]!;
    if (detachedness! >= 0 && snapshot.nodes[i + detachedness!] === 2) detached++;
  }
  return { bytes, detached };
}

function describe(c: Census): string {
  const total = (prefix: string): number =>
    Object.entries(c.listeners)
      .filter(([k]) => k.startsWith(prefix))
      .reduce((sum, [, n]) => sum + n, 0);
  const objects = c.objects ? `, objects ${mb(c.objects.bytes)} (${c.objects.detached} detached DOM nodes)` : "";
  return `heap ${mb(c.heap)}${objects}, ${total("document:")} document and ${total("window:")} window listeners`;
}
