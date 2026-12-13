/**
 * The style parity of the seven Live Host widgets across a change to what
 * they share (the engine host, the bpmn.io theme's arms, the sheets), in
 * headless Chromium: a check run by hand, not by `pnpm test` or CI, as it
 * needs two builds. It opens every built widget of a baseline `dist` and of
 * this one behind a minimal MCP Apps host under the MCP Apps default CSP,
 * loads the same small model into each (DMN: its decision table, then its
 * DRD), selects an element so the context pad shows, and compares the
 * computed style of every element of the page, every custom property the
 * page's sheets declare included. Run it from the repository root:
 *
 *   git switch --detach <base> && node apps/web/scripts/build-widgets.ts \
 *     && cp -r apps/web/dist <baseline> && git switch -
 *   node apps/web/scripts/build-widgets.ts
 *   pnpm --filter @designiq/web exec playwright install --only-shell chromium   # once
 *   node apps/web/test/widget-styles-chromium.ts <baseline> [<dist>]
 *
 * Elements pair up in document order. The one element a build may add is
 * the engine host `#bpmn-io-canvas` of bpmn-js and dmn-js
 * (mcp-app/engines/host.ts); a Miragon widget had a host of its own before.
 * `#canvas` itself may lose to that host what the bpmn.io theme put on it
 * (its background and custom properties): the check lists each such move and
 * fails when the host does not carry the value `#canvas` had, or does not
 * cover `#canvas` exactly. A difference that also shows between two runs of
 * the baseline is reported as unstable, not as a failure. Exits 1 on a
 * difference, a page error or a widget that does not load.
 * BROWSER=webkit runs it in WebKit (`install webkit` instead, once).
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/** the part of Playwright's API this check uses. Loaded untyped, as the other Chromium checks do: a static
 *  import brings Playwright's declarations, and Electron's they name, into the web project's program, which
 *  `pnpm lint` then holds beside every other one past Node's default heap */
interface Frame {
  url(): string;
  click(selector: string): Promise<void>;
  waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>;
  evaluate<R>(fn: () => R): Promise<Awaited<R>>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>>;
}
interface Page extends Frame {
  goto(url: string): Promise<unknown>;
  close(): Promise<void>;
  frames(): Frame[];
  waitForTimeout(ms: number): Promise<void>;
  on(event: "pageerror", listener: (error: Error) => void): void;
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
interface BrowserContext {
  newPage(): Promise<Page>;
  exposeBinding(name: string, binding: (source: unknown, ...args: string[]) => unknown): Promise<void>;
  route(url: string, handler: (route: Route) => Promise<void>): Promise<void>;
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
/** apps/web's own Playwright, its devDependency */
const { chromium, webkit } = createRequire(import.meta.url)("playwright") as Record<"chromium" | "webkit", BrowserType>;

const [baseArg, distArg] = process.argv.slice(2);
if (!baseArg) {
  console.error("usage: node apps/web/test/widget-styles-chromium.ts <baseline dist> [<dist>]");
  process.exit(2);
}
const BASE_DIST = resolve(baseArg);
const DIST = resolve(distArg ?? new URL("../dist", import.meta.url).pathname);
const MCP_HOST = "http://mcp-host.test";
const WIDGET_ORIGIN = "http://widget.test";
const PUBLIC_URL = "http://designiq.test";
const REPO = "acme/styles";
/** what an MCP Apps host sets for a resource that declares no resourceDomains */
const MCP_DEFAULT_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

interface Model {
  widget: string;
  path: string;
  text: string;
  /** the element the check selects (its context pad shows) */
  select?: string;
  /** DMN: the table first, then the DRD through the view switch */
  dmn?: boolean;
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

const MODELS: Model[] = [
  { widget: "mcp-app.html", path: "models/order.bpmn", text: BPMN, select: "check" },
  { widget: "mcp-app-dmn.html", path: "models/credit.dmn", text: DMN, select: "limit", dmn: true },
  {
    widget: "mcp-app-wardley.html",
    path: "models/tea.wmap",
    text: "title Tea Shop\ncomponent Kettle [0.40, 0.60]\ncomponent Water [0.70, 0.30]\nKettle->Water\n",
  },
  {
    widget: "mcp-app-event-storming.html",
    path: "models/box-office.storm",
    text: "title Box Office\ncommand Sell ticket [240, 300]\nevent Ticket sold [620, 300]\n",
  },
  {
    widget: "mcp-app-context-map.html",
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
  {
    widget: "mcp-app-team-topology.html",
    path: "models/squads.ttm.json",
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
    widget: "mcp-app-value-chain.html",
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
];

const HOST_PAGE = `<!doctype html><html><body style="margin:0"><iframe id="w" style="width:1100px;height:760px;border:0"></iframe><script>
const frame = document.getElementById("w");
const post = (msg) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...msg }, "*");
window.addEventListener("message", async (e) => {
  if (e.source !== frame.contentWindow || e.data?.jsonrpc !== "2.0") return;
  const m = e.data;
  if (m.method === "ui/initialize") {
    post({ id: m.id, result: { protocolVersion: m.params.protocolVersion, hostInfo: { name: "style-check", version: "1.0.0" },
      hostCapabilities: { serverTools: {}, openLinks: {}, logging: {} },
      hostContext: { theme: "light", displayMode: "inline", availableDisplayModes: ["inline"], containerDimensions: { width: 1100, maxHeight: 760 } } } });
  } else if (m.method === "ui/notifications/initialized") {
    post({ method: "ui/notifications/tool-input", params: { arguments: window.__args } });
    post({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: "opened" }] } });
  } else if (m.method === "tools/call") {
    post({ id: m.id, result: JSON.parse(await window.__tool(JSON.stringify(m.params))) });
  } else if (m.id !== undefined) {
    post({ id: m.id, result: {} });
  }
});
</script></body></html>`;

/** one element's computed style: its signature (what pairs it up) and every property */
interface Sample {
  sig: string;
  /** the engine host of bpmn-js and dmn-js: no counterpart in a build without it */
  ioHost: boolean;
  canvas: boolean;
  rect: string;
  style: Record<string, string>;
}

/** in the widget: every element in document order, every computed property and every declared custom property */
function sampleStyles(): Sample[] {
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
  return Array.from(document.querySelectorAll("*")).map((el) => {
    const cs = getComputedStyle(el);
    const style: Record<string, string> = {};
    for (let i = 0; i < cs.length; i++) style[cs[i]!] = stable(cs.getPropertyValue(cs[i]!));
    for (const name of names) style[name] = stable(cs.getPropertyValue(name).trim());
    const classes = (el.getAttribute("class") ?? "")
      .split(/\s+/)
      .filter((c) => c && c !== "engine-host")
      .sort()
      .join(".");
    const r = el.getBoundingClientRect();
    return {
      // the chrome's ids pair its elements up; an SVG element's (a marker's) may be random
      sig: `${el.localName}${el instanceof HTMLElement && el.id && el.id !== "bpmn-io-canvas" ? `#${el.id}` : ""}${classes ? `.${classes}` : ""}`,
      ioHost: el.id === "bpmn-io-canvas",
      canvas: el.id === "canvas",
      rect: [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100).join(","),
      style,
    };
  });
}

const failures: string[] = [];
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

for (const dir of [BASE_DIST, DIST]) {
  for (const m of MODELS) {
    if (!existsSync(`${dir}/${m.widget}`)) throw new Error(`${dir}/${m.widget} is missing: build the widgets first.`);
  }
}

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch({ headless: true, chromiumSandbox: true });
console.log(`in headless ${process.env.BROWSER === "webkit" ? "webkit" : "chromium"}: ${BASE_DIST} against ${DIST}`);

async function contextFor(): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  await context.exposeBinding("__tool", (_source, params: string) => {
    const { name, arguments: args } = JSON.parse(params) as { name: string; arguments?: { path?: string } };
    const model = MODELS.find((m) => m.path === args?.path);
    if (name === "get_model_content" && model) {
      const wire = { repo: REPO, path: model.path, content: model.text, baseVersion: "style-check" };
      return JSON.stringify({ content: [{ type: "text", text: JSON.stringify(wire) }] });
    }
    return JSON.stringify({ isError: true, content: [{ type: "text", text: `${name} is not offered here` }] });
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === MCP_HOST) return route.fulfill({ contentType: "text/html", body: HOST_PAGE });
    if (url.origin === WIDGET_ORIGIN) {
      const [, side, file] = url.pathname.split("/");
      const dir = side === "base" ? BASE_DIST : DIST;
      if (!file || !MODELS.some((m) => m.widget === file)) return route.fulfill({ status: 404, body: "" });
      const boot = JSON.stringify(JSON.stringify({ readonly: false, publicUrl: PUBLIC_URL }));
      const html = readFileSync(`${dir}/${file}`, "utf8").replace('"__DESIGNIQ_BOOT__"', () => boot);
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": MCP_DEFAULT_CSP },
        body: html,
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  return context;
}

/** the widget of `side` with `model` on screen: one sample per state (DMN: table, then DRD) */
async function samples(context: BrowserContext, side: "base" | "new", model: Model): Promise<Sample[][]> {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${MCP_HOST}/host.html`);
  await page.evaluate(
    ({ args, src }) => {
      (window as unknown as { __args: unknown }).__args = args;
      (document.getElementById("w") as HTMLIFrameElement).src = src;
    },
    { args: { repo: REPO, path: model.path }, src: `${WIDGET_ORIGIN}/${side}/${model.widget}` },
  );
  let frame: Frame | undefined;
  for (const deadline = Date.now() + 30_000; !frame && Date.now() < deadline; await page.waitForTimeout(100)) {
    frame = page.frames().find((f) => f.url().startsWith(WIDGET_ORIGIN));
  }
  if (!frame) throw new Error(`${side} ${model.widget} did not load`);
  const settle = async (): Promise<void> => {
    await frame.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(1200);
  };
  const states: Sample[][] = [];
  if (model.dmn) {
    await frame.waitForSelector(".tjs-table", { timeout: 60_000 });
    await settle();
    states.push(await frame.evaluate(sampleStyles));
    await frame.click('.seg button:has-text("DRD")');
  }
  await frame.waitForSelector(".djs-element[data-element-id]", { timeout: 60_000 });
  if (model.select) await frame.click(`.djs-shape[data-element-id="${model.select}"]`);
  await settle();
  states.push(await frame.evaluate(sampleStyles));
  await page.close();
  if (errors.length > 0) throw new Error(`${side} ${model.widget}: ${errors.join("; ")}`);
  return states;
}

/** `#canvas` lost to the host what the theme put on it: the moves, and what differs besides */
interface Compared {
  diffs: string[];
  moves: string[];
}

function compare(base: Sample[], next: Sample[]): Compared {
  const host = next.find((s) => s.ioHost);
  const paired = next.filter((s) => !s.ioHost);
  const diffs: string[] = [];
  const moves: string[] = [];
  if (paired.length !== base.length) diffs.push(`elements: ${base.length} against ${paired.length}`);
  for (let i = 0; i < Math.min(base.length, paired.length); i++) {
    const a = base[i]!;
    const b = paired[i]!;
    if (a.sig !== b.sig) {
      diffs.push(`element ${i}: ${a.sig} against ${b.sig}`);
      break;
    }
    if (a.rect !== b.rect) diffs.push(`${i} ${a.sig}: box ${a.rect} against ${b.rect}`);
    for (const prop of new Set([...Object.keys(a.style), ...Object.keys(b.style)])) {
      const was = a.style[prop] ?? "";
      const now = b.style[prop] ?? "";
      if (was === now) continue;
      // the theme's rules on #canvas went to the host that fills it
      if (a.canvas && host) {
        const carried = (host.style[prop] ?? "") === was && host.rect === b.rect;
        (carried ? moves : diffs).push(
          `#canvas ${prop}: ${was.slice(0, 60)} -> ${now.slice(0, 60)}${carried ? " (carried by #bpmn-io-canvas)" : " (NOT on the host)"}`,
        );
        continue;
      }
      diffs.push(`${i} ${a.sig} ${prop}: ${was.slice(0, 70)} -> ${now.slice(0, 70)}`);
    }
  }
  return { diffs, moves };
}

const context = await contextFor();
try {
  for (const model of MODELS) {
    let base: Sample[][];
    let next: Sample[][];
    try {
      base = await samples(context, "base", model);
      next = await samples(context, "new", model);
    } catch (error) {
      check(false, `${model.widget}: ${(error as Error).message}`);
      continue;
    }
    const states = model.dmn ? ["decision table", "DRD"] : ["canvas"];
    let again: Sample[][] | undefined;
    for (const [at, state] of states.entries()) {
      const { diffs, moves } = compare(base[at]!, next[at]!);
      let real = diffs;
      let unstable: string[] = [];
      if (diffs.length > 0) {
        again ??= await samples(context, "base", model);
        const noise = new Set(compare(base[at]!, again[at]!).diffs);
        real = diffs.filter((d) => !noise.has(d));
        unstable = diffs.filter((d) => noise.has(d));
      }
      const label = `${model.widget} (${state}): ${base[at]!.length} elements`;
      for (const move of moves) console.log(`     ${move}`);
      for (const line of unstable.slice(0, 10)) console.log(`     unstable between two baseline runs: ${line}`);
      for (const line of real.slice(0, 40)) console.log(`     ${line}`);
      check(
        real.length === 0,
        `${label}, ${real.length} computed differences${unstable.length ? `, ${unstable.length} unstable` : ""}`,
      );
    }
  }
} finally {
  await context.close();
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.map((f) => `  ${f}`).join("\n")}`);
  process.exit(1);
}
console.log("\nEvery widget computes the styles of the baseline.");
