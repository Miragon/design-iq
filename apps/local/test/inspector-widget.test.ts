/**
 * The seven modelers of the built .mcpb in an MCP Apps host designIQ did not write: the MCP
 * Inspector's web client (test/inspector.ts), in headless Chromium. It renders a widget as the
 * MCP Apps spec asks: a sandbox page on a second origin, in it the widget in a frame of an opaque
 * origin, under a CSP it builds from what the resource declares (stricter than the spec's default:
 * no image and no font at all, which the spec allows a host). The bundle is unpacked and started
 * with the manifest's command line, as in mcpb-smoke.test.ts.
 *
 * Each modeler gets a page of its own, as a person would do it: connect, the Apps tab, the tool that
 * opens the modeler, the model's path, "Open App". It holds that
 *
 * - every modeler draws what its file says (the elements by id where the file has ids, the names);
 * - it has the CI typeface and its editor's icon font, although this host's CSP refuses the inlined ones;
 * - opening writes nothing: no save crosses the bridge and every file of the folder keeps its bytes and
 *   its time, also after the autosave's delay, and no modeler sends a message to the chat;
 * - a Context Map's context, dragged with the mouse, is saved by the autosave, once, and only its
 *   position changes in the file;
 * - a change another server process makes to the open map (as Claude does) shows in the modeler
 *   by itself, and the modeler writes nothing for it;
 * - a step and its org unit another server process adds to the open value chain are drawn in their
 *   places, their arrows ending on the outlines the canvas draws;
 * - a team that uses the platform, added beside the open team topology, is drawn over the platform,
 *   which grew under it, the triangle between them with its tip in the team, and every interaction
 *   that was there still on its two teams;
 * - no page throws or reports an error, a refusal of the CSP included, but for the two that are
 *   expected (isExpectedRefusal).
 *
 * That is N1, steps 3 to 5, N0, steps 1 and 2, and what N3, step 2, and N4, step 2, expect to see, of
 * docs/local-designiq-phase-2.md without a person.
 * It is not Claude Desktop, and no model takes part.
 *
 * It waits on what the Inspector promises drivers (data-testid, data-status, data-app-status: its
 * clients/web/README.md) and on the widget's own state, and sleeps once: for the save that must not come.
 *
 *   pnpm --filter @designiq/web build && pnpm --filter @miragon/design-iq-local build:mcpb
 *   pnpm --filter @miragon/design-iq-local exec playwright install --only-shell chromium
 *   cd apps/local && node --test test/inspector-widget.test.ts
 *
 * Without the bundle or the browser it skips and says which one is missing; DESIGNIQ_SMOKE_REQUIRED=1
 * (CI) makes that a failure. A screenshot of every modeler, and of the page a test failed on, lies in
 * apps/local/dist/inspector afterwards.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";

import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { type Browser, chromium, type Frame, type Page } from "playwright";

import { DIST, MCPB_BUNDLE } from "../scripts/build-files.ts";
import {
  bundledServer,
  type Cli,
  endsInOrder,
  inspectorCli,
  startWebInspector,
  type WebInspector,
} from "./inspector.ts";
import { exampleWithFixtures } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

// a run that is ended (Ctrl+C, a timeout) leaves no process and no folder behind
endsInOrder(1);

const SHOTS = join(DIST, "inspector");
const REQUIRED = process.env.DESIGNIQ_SMOKE_REQUIRED?.trim() === "1";
/** a state the page reaches by itself: long enough for a runner with four cores and seven modelers */
const WITHIN = 30_000;
/** the widget saves 1.5 s after the last edit (AUTOSAVE_MS, apps/web/src/mcp-app/core/lifecycle.ts); one more for the way */
const AUTOSAVE_DONE = 2_500;

// ── the models, and what of their files a modeler draws ─────────────────────

interface Model {
  readonly notation: string;
  readonly path: string;
  /** the file's element ids the canvas carries; a DSL has none */
  readonly ids: (text: string) => string[];
  /** the names the canvas shows */
  readonly names: (text: string) => string[];
  /** the font its editor draws the icons of palette and context pad with; the Miragon renderers have none */
  readonly icons?: string;
}
/** the first group of every match, the character references of an XML attribute read */
const all = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map((m) =>
    m[1]!.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code))).replaceAll("&amp;", "&"),
  );
const labels = (entries: readonly { label?: string; name?: string }[]): string[] =>
  entries.flatMap((e) => e.label ?? e.name ?? []);

const MAP = "processes/conference.cm.json";
const CHAIN = "processes/porter.vc.json";
const TEAMS = "processes/sample.tt";
interface TeamTopology {
  nodes: { id: string; label?: string }[];
  interactions: { id: string }[];
  flows: { id: string }[];
  annotations: { id: string }[];
}
interface ContextMap {
  contexts: { id: string; label: string; position: { x: number; y: number } }[];
  relationships: { id: string }[];
}

const MODELS: readonly Model[] = [
  {
    notation: "bpmn",
    path: "processes/order-to-cash.bpmn",
    ids: (t) => all(t, /<bpmndi:BPMN(?:Shape|Edge) [^>]*bpmnElement="([^"]+)"/g),
    names: (t) => all(t, /<bpmn:(?:task|userTask|serviceTask|businessRuleTask|callActivity|lane) [^>]*name="([^"]+)"/g),
    icons: "bpmn",
  },
  {
    notation: "dmn",
    path: "processes/credit-limit-check.dmn",
    ids: (t) => all(t, /<(?:inputEntry|outputEntry) id="([^"]+)"/g),
    names: (t) => all(t, /<(?:input|output) [^>]*label="([^"]+)"/g),
    icons: "dmn",
  },
  {
    notation: "wardley",
    path: "processes/tea.owm",
    ids: () => [],
    names: (t) => all(t, /^(?:component|anchor) ([^[]+?) \[/gm),
  },
  {
    notation: "team-topology",
    path: TEAMS,
    ids: (t) => {
      const { nodes, interactions, flows, annotations } = JSON.parse(t) as TeamTopology;
      return [...nodes, ...interactions, ...flows, ...annotations].map((e) => e.id);
    },
    names: (t) => labels((JSON.parse(t) as TeamTopology).nodes),
  },
  {
    notation: "event-storming",
    path: "processes/order-to-cash.storm",
    ids: () => [],
    names: (t) => all(t, /^(?:actor|command|aggregate|event|policy|readmodel|external|hotspot|note) ([^[]+?) \[/gm),
  },
  {
    notation: "context-map",
    path: MAP,
    ids: (t) => {
      const { contexts, relationships } = JSON.parse(t) as ContextMap;
      return [...contexts, ...relationships].map((e) => e.id);
    },
    names: (t) => labels((JSON.parse(t) as ContextMap).contexts),
  },
  {
    notation: "value-chain",
    path: CHAIN,
    ids: (t) => {
      const { elements, connections } = JSON.parse(t) as Record<"elements" | "connections", { id: string }[]>;
      return [...elements, ...connections].map((e) => e.id);
    },
    names: (t) => labels((JSON.parse(t) as { elements: { name?: string }[] }).elements),
  },
];

// ── the browser ─────────────────────────────────────────────────────────────

/**
 * Chromium runs with its sandbox, which Playwright leaves off by default. CI is the exception, as for the
 * conformance kit (chromiumSandbox of apps/web/vitest.browser.config.ts says why GitHub's runners deny it).
 * A signal is endsInOrder's: Playwright's own handlers would close the browser alone, or end the process before
 * the Inspector is gone. Its exit hook, which ends the browser and removes the browser's folders, stays
 */
async function launch(): Promise<Browser | Error> {
  // Playwright leaves its folders behind when the launch fails or a signal ends it: they go into one of the test's own
  const { TMPDIR } = process.env;
  process.env.TMPDIR = tempDir("designiq-browser-");
  try {
    return await chromium.launch({
      chromiumSandbox: !/^(?:1|true)$/i.test(process.env.CI ?? ""),
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } catch (e) {
    return e as Error;
  } finally {
    if (TMPDIR === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = TMPDIR;
  }
}
const launched = existsSync(MCPB_BUNDLE) ? await launch() : undefined;
const missing =
  launched === undefined
    ? "no apps/local/dist/miragon-design.mcpb: pnpm --filter @miragon/design-iq-local build:mcpb builds it"
    : launched instanceof Error
      ? `no Chromium: pnpm --filter @miragon/design-iq-local exec playwright install --only-shell chromium ` +
        `(${launched.message.split("\n")[0]})`
      : undefined;
const skip = missing ?? false;

// ── one modeler in the Inspector ────────────────────────────────────────────

interface Opened {
  readonly page: Page;
  readonly widget: Frame;
  /** what the widget sent to its host since the page opened: the method, for a tool call the tool's name */
  readonly sent: () => Promise<string[]>;
  /** what the page threw or reported as an error */
  readonly errors: string[];
}

/** in every page: what crosses the bridge from the widget, as the MCP Apps spec words it (JSON-RPC by postMessage) */
const recordBridge = (): void => {
  if (window !== window.top) return;
  const sent: string[] = [];
  Object.assign(window, { sentByWidget: sent });
  window.addEventListener("message", ({ data }: MessageEvent) => {
    const { jsonrpc, method, params } = (data ?? {}) as Record<string, unknown>;
    if (jsonrpc !== "2.0" || typeof method !== "string") return;
    sent.push(method === "tools/call" ? String((params as { name?: unknown } | undefined)?.name) : method);
  });
};

/**
 * What the Inspector's CSP refuses and a widget may still bring: its inlined font faces, which it loads another
 * way (font.ts; open() holds that it did), and the data: images of a few icons (dmn-js' decision service, the
 * breadcrumbs), which the spec's default CSP allows (img-src 'self' data:) and this host does not
 */
const isExpectedRefusal = (text: string): boolean =>
  /^(?:Refused to load|Loading) the (?:font 'data:font\/|image 'data:image\/svg\+xml)/.test(text) &&
  /Content Security Policy/.test(text);

/** connects, opens `model` in its modeler and waits until the canvas shows the file; the page is there to look at either way */
async function open(browser: Browser, inspector: WebInspector, content: string, model: Model): Promise<Opened> {
  // a context each: a page holds a stream of events open, and Chromium opens six connections to a host per context
  const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
  context.setDefaultTimeout(WITHIN);
  await context.addInitScript(recordBridge);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`threw: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !isExpectedRefusal(m.text())) errors.push(`console: ${m.text().slice(0, 500)}`);
  });
  await page.goto(inspector.url);
  await page.getByRole("switch", { name: /^Connect or disconnect/ }).click({ force: true });
  await page.waitForSelector('[data-testid="connection-status"][data-status="connected"]', { state: "attached" });
  await page.getByTestId("connection-status").getByText("Apps", { exact: true }).click();
  const widget = MCP_APP_WIDGETS.find((w) => w.notation === model.notation)!;
  await page.getByRole("button", { name: new RegExp(`^${widget.title}`) }).click();
  const app = page.getByTestId("apps-form");
  await app.getByRole("textbox", { name: "path" }).fill(model.path);
  await page.getByTestId("open-app").click();
  // ready or error: a failed start says why instead of running into the timeout
  await page.waitForSelector('[data-app-status="ready"], [data-app-status="error"]');
  assert.equal(await app.getAttribute("data-app-error"), null, `${model.notation}: the host could not start the app`);

  const sandbox = await (await app.locator("iframe").elementHandle())!.contentFrame();
  const frame = sandbox?.childFrames()[0];
  assert.ok(frame, `${model.notation}: the widget's frame`);
  const text = readFileSync(join(content, model.path), "utf8");
  await drawn(frame, model.ids(text), model.names(text));
  // asked once: the widget reads its model when its fonts are there. A face the CSP refused is in the set, not loaded
  const fonts = await frame.evaluate(() =>
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', "")),
  );
  for (const family of ["Geist Variable", ...(model.icons === undefined ? [] : [model.icons])])
    assert.ok(fonts.includes(family), `${model.notation}: no face of "${family}" is loaded`);
  return {
    page,
    widget: frame,
    sent: () => page.evaluate(() => (window as unknown as { sentByWidget: string[] }).sentByWidget),
    errors,
  };
}

/** waits until the one engine host shows every id and name and the widget says that all of it is saved */
async function drawn(widget: Frame, ids: readonly string[], names: readonly string[]): Promise<void> {
  const missingNow = ({ ids, names }: { ids: readonly string[]; names: readonly string[] }): string[] => {
    const hosts = document.querySelectorAll("#canvas > .engine-host");
    if (hosts.length !== 1) return [`one engine host, not ${hosts.length}`];
    const carried = new Set(
      [...hosts[0]!.querySelectorAll("[data-element-id]")].map((e) => e.getAttribute("data-element-id")),
    );
    // a name is wrapped into lines and cells of its own: compared without white space
    const flat = (t: string): string => t.replace(/\s+/g, "");
    const shown = flat(hosts[0]!.textContent ?? "");
    const pill = document.getElementById("sync")?.textContent?.trim();
    return [
      ...ids.filter((id) => !carried.has(id)),
      ...names.filter((name) => !shown.includes(flat(name))),
      ...(pill === "Saved" ? [] : [`"Saved", not "${pill ?? ""}"`]),
    ];
  };
  // asked again from here, not with waitForFunction: when the time is up, the last answer names what is missing
  for (const deadline = Date.now() + WITHIN; ; await pause(100)) {
    const open = await widget.evaluate(missingNow, { ids, names });
    if (open.length === 0) return;
    assert.ok(Date.now() < deadline, `the canvas does not show ${open.join(", ")}`);
  }
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** where a shape stands on the page: a context's or a team's rectangle, the outline of any other shape */
async function boxOf(widget: Frame, id: string): Promise<Box> {
  const drawnAs = `.djs-shape[data-element-id="${id}"] .djs-visual > :is(rect, path, polygon, ellipse)`;
  const box = await widget.locator(drawnAs).first().boundingBox();
  return box ?? assert.fail(`${id} is not on the canvas`);
}

/** whether the connection `id` starts and ends on the outlines the Value Chain canvas draws `source` and `target` with */
const endsOnOutlines = (widget: Frame, id: string, source: string, target: string): Promise<boolean[]> =>
  widget.evaluate(
    ([id, source, target]) => {
      const drawnAs = (id: string): SVGPathElement =>
        document.querySelector<SVGPathElement>(`[data-element-id="${id}"] .djs-visual > path`)!;
      const route = drawnAs(id);
      return [
        { outline: drawnAs(source), at: 0 },
        { outline: drawnAs(target), at: route.getTotalLength() },
      ].map(({ outline, at }) => {
        const end = route.getPointAtLength(at).matrixTransform(route.getScreenCTM()!);
        return outline.isPointInStroke(end.matrixTransform(outline.getScreenCTM()!.inverse()));
      });
    },
    [id, source, target] as const,
  );

/** whether two boxes share no ground */
const apart = (a: Box, b: Box): boolean =>
  a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;

/** the corners of the shape `id` as the canvas draws them, on the page of the widget */
const cornersOf = (widget: Frame, id: string): Promise<{ x: number; y: number }[]> =>
  widget.evaluate((id) => {
    const shape = document.querySelector<SVGPolygonElement>(`[data-element-id="${id}"] .djs-visual > polygon`)!;
    return [...shape.points].map((p) => {
      const { x, y } = p.matrixTransform(shape.getScreenCTM()!);
      return { x, y };
    });
  }, id);

/** the teams each interaction of the open team topology lies on, as both are drawn */
async function drawnPairs(widget: Frame, text: string): Promise<Record<string, string[]>> {
  const { nodes, interactions } = JSON.parse(text) as TeamTopology;
  const teams: [string, Box][] = [];
  for (const { id } of nodes) teams.push([id, await boxOf(widget, id)]);
  const pairs: Record<string, string[]> = {};
  for (const { id } of interactions) {
    const box = await boxOf(widget, id);
    pairs[id] = teams.filter(([, team]) => !apart(team, box)).map(([team]) => team);
  }
  return pairs;
}

// ── the run ─────────────────────────────────────────────────────────────────

let content = "";
let inspector: WebInspector | undefined;
let claude: Cli;
const opened = new Map<string, Opened>();

const inFolder = (path: string): string => join(content, path);
/** every file of the folder: its bytes and when it was written */
const files = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(content, { recursive: true, encoding: "utf8" })
      .filter((path) => statSync(inFolder(path)).isFile())
      .map((path) => [path, `${statSync(inFolder(path)).mtimeMs} ${readFileSync(inFolder(path), "base64")}`]),
  );
const saves = (sent: readonly string[]): string[] =>
  sent.filter((s) => ["save_model_content", "save_decision_tests", "widget_create_model"].includes(s));

/** runs `check`; a page it fails on leaves its picture */
async function onPage(notation: string, check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch (e) {
    const last = (launched as Browser).contexts().at(-1)?.pages()[0];
    const page = opened.get(notation)?.page ?? last;
    await page?.screenshot({ path: join(SHOTS, `failed-${notation}.png`) }).catch(() => undefined);
    throw e;
  }
}

before(async () => {
  if (missing !== undefined) return;
  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  content = exampleWithFixtures();
  const dir = tempDir("designiq-inspector-");
  const server = await bundledServer(content, dir);
  inspector = await startWebInspector(server, dir);
  claude = inspectorCli(server, tempDir("designiq-inspector-"));
});

after(async () => {
  if (launched instanceof Error) return;
  await launched?.close();
  await inspector?.stop();
});

test(
  "the bundle and the browser are there (DESIGNIQ_SMOKE_REQUIRED=1 makes a missing one a failure, not a skip)",
  { skip: missing !== undefined && !REQUIRED ? missing : false },
  () => assert.equal(missing, undefined),
);

test("the seven modelers open in the Inspector and draw their files", { skip }, async (t) => {
  assert.deepEqual(MODELS.map((m) => m.notation).sort(), MCP_APP_WIDGETS.map((w) => w.notation).sort(), "all seven");
  const untouched = files();
  // one after the other: each a server process and a page of 3.5 MB; the pages stay open for the check below
  for (const model of MODELS)
    await t.test(model.notation, () =>
      onPage(model.notation, async () => {
        opened.set(model.notation, await open(launched as Browser, inspector!, content, model));
      }),
    );
  await t.test("opening them wrote nothing and sent nothing to the chat", async () => {
    await pause(AUTOSAVE_DONE);
    for (const [notation, { page, sent, errors }] of opened)
      await onPage(notation, async () => {
        await page.screenshot({ path: join(SHOTS, `${notation}.png`) });
        const crossed = await sent();
        assert.ok(crossed.includes("get_model_content"), `${notation}: the recorder saw the modeler load its model`);
        assert.deepEqual(saves(crossed), [], `${notation}: a save nobody asked for`);
        assert.ok(!crossed.includes("ui/message"), `${notation}: a message to the chat nobody asked for`);
        assert.deepEqual(errors, [], `${notation}: the page's errors`);
      });
    assert.deepEqual(files(), untouched, "every file as it was, none added");
  });
});

/** the modeler of `notation` the first test opened; one it could not open is that test's failure, with its picture */
const modelerOf = (notation: string): Opened =>
  opened.get(notation) ?? assert.fail(`the ${notation} modeler did not open as it should: see its test above`);

/** has another server process change the model at `path` with one edit_model, as Claude sends it; the file it left */
async function editBeside(path: string, ops: readonly Record<string, unknown>[]): Promise<string> {
  const edit = await claude(
    ...["--method", "tools/call", "--tool-name", "edit_model"],
    ...["--tool-args-json", JSON.stringify({ path, ops })],
  );
  assert.equal(edit.status, 0, edit.stderr.slice(-1000));
  return readFileSync(inFolder(path), "utf8");
}

test("a context dragged in the Context Map modeler: one autosave, and only its position changes", { skip }, () => {
  const { page, widget, sent, errors } = modelerOf("context-map");
  return onPage("context-map", async () => {
    const before = files();
    const old = readFileSync(inFolder(MAP), "utf8");
    const box = await boxOf(widget, "ctx_notification");
    // off the name, the badge and the connect handles at the border
    const from = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.72 };
    await page.mouse.move(from.x, from.y, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y + 24, { steps: 12 });
    await page.mouse.up();
    await widget.waitForFunction(() => document.getElementById("sync")?.textContent?.trim() !== "Saved");
    await widget.waitForFunction(() => document.getElementById("sync")?.textContent?.trim() === "Saved");
    await pause(AUTOSAVE_DONE);
    await page.screenshot({ path: join(SHOTS, "context-map-dragged.png") });
    assert.deepEqual(saves(await sent()), ["save_model_content"], "one save");

    const now = readFileSync(inFolder(MAP), "utf8");
    const [was, is] = [JSON.parse(old) as ContextMap, JSON.parse(now) as ContextMap];
    const [moved, stood] = [is, was].map((m) => m.contexts.find((c) => c.id === "ctx_notification")!.position);
    assert.ok(moved!.x < stood!.x && moved!.y > stood!.y, "moved left and down, as dragged");
    was.contexts.find((c) => c.id === "ctx_notification")!.position = moved!;
    assert.deepEqual(is, was, "nothing but its position");
    // line by line too: no other line is written another way (the missing line break at the end comes with the save)
    const lines = [old, now].map((t) => t.trimEnd().split("\n")) as [string[], string[]];
    assert.equal(lines[1].length, lines[0].length, "as many lines as before");
    const changed = lines[1].filter((line, i) => line !== lines[0][i]);
    assert.ok(changed.length === 2 && changed.every((l) => /^ *"[xy]": -?\d+,?$/.test(l)), changed.join("\n"));
    const { [MAP]: _was, ...others } = before;
    const { [MAP]: _is, ...othersNow } = files();
    assert.deepEqual(othersNow, others, "no other file");
    assert.deepEqual(errors, [], "the page's errors");
  });
});

test(
  "a change made beside the open modeler shows in it where it belongs, and the modeler saves nothing for it",
  {
    skip,
  },
  () => {
    const { page, widget, sent, errors } = modelerOf("context-map");
    return onPage("context-map", async () => {
      const saved = saves(await sent()).length;
      // N0's rename and N1's new context
      const text = await editBeside(MAP, [
        { op: "set", id: "ctx_notification", set: { name: "Notifications" } },
        { op: "add", kind: "generic", name: "Payments", as: "$payments" },
        { op: "connect", pattern: "customer-supplier", upstream: "ctx_submission", downstream: "$payments" },
      ]);
      const { contexts, relationships } = JSON.parse(text) as ContextMap;
      const names = labels(contexts);
      assert.ok(names.includes("Notifications") && names.includes("Payments"), "the edit is in the file");
      await drawn(
        widget,
        [...contexts, ...relationships].map((e) => e.id),
        names,
      );
      const boxes = new Map<string, Box>();
      for (const { id } of contexts) boxes.set(id, await boxOf(widget, id));
      for (const [a, one] of boxes)
        for (const [b, other] of boxes) assert.ok(a >= b || apart(one, other), `${a} and ${b} overlap`);
      await pause(AUTOSAVE_DONE);
      await page.screenshot({ path: join(SHOTS, "context-map-edited-beside.png") });
      assert.equal(saves(await sent()).length, saved, "the modeler only read");
      assert.equal(readFileSync(inFolder(MAP), "utf8"), text, "the file is the edit's");
      assert.deepEqual(errors, [], "the page's errors");
    });
  },
);

test(
  "a step and its org unit added beside the open value chain: in their places, the arrows on the outlines",
  { skip },
  () => {
    const { page, widget, sent, errors } = modelerOf("value-chain");
    return onPage("value-chain", async () => {
      // N3's change; what the file says of it is inspector.test.ts's
      const text = await editBeside(CHAIN, [
        { op: "add", kind: "step", name: "Returns", after: "step-service", as: "$returns" },
        { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
      ]);
      const model = MODELS.find((m) => m.notation === "value-chain")!;
      await drawn(widget, model.ids(text), model.names(text));
      const service = await boxOf(widget, "step-service");
      const returns = await boxOf(widget, "step-returns");
      const unit = await boxOf(widget, "org-kundendienst");
      const middle = (b: Box): number => b.y + b.height / 2;
      assert.ok(returns.x > service.x + service.width, "Returns right of Service");
      assert.ok(Math.abs(middle(returns) - middle(service)) < 1, "on its centre line");
      assert.ok(unit.y > returns.y + returns.height, "Kundendienst below Returns");
      for (const [id, source, target] of [
        ["seq-service-returns", "step-service", "step-returns"],
        ["assign-returns-kundendienst", "step-returns", "org-kundendienst"],
      ] as const)
        assert.deepEqual(await endsOnOutlines(widget, id, source, target), [true, true], `${id} ends on both outlines`);
      await pause(AUTOSAVE_DONE);
      await page.screenshot({ path: join(SHOTS, "value-chain-edited-beside.png") });
      assert.deepEqual(saves(await sent()), [], "the modeler only read");
      assert.equal(readFileSync(inFolder(CHAIN), "utf8"), text, "the file is the edit's");
      assert.deepEqual(errors, [], "the page's errors");
    });
  },
);

test(
  "a team that uses the platform, added beside the open team topology: the platform under it, the triangle between them",
  { skip },
  () => {
    const { page, widget, sent, errors } = modelerOf("team-topology");
    return onPage("team-topology", async () => {
      const pairs = await drawnPairs(widget, readFileSync(inFolder(TEAMS), "utf8"));
      for (const [id, teams] of Object.entries(pairs)) assert.equal(teams.length, 2, `${id} on two teams`);
      // N4's change; what the file says of it is inspector.test.ts's
      const text = await editBeside(TEAMS, [
        { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
        { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
      ]);
      const model = MODELS.find((m) => m.notation === "team-topology")!;
      await drawn(widget, model.ids(text), model.names(text));
      const payments = await boxOf(widget, "team_payments");
      const fraud = await boxOf(widget, "team_fraud");
      const platform = await boxOf(widget, "team_platform");
      const note = await boxOf(widget, "ann_fraud_handover");
      const right = (b: Box): number => b.x + b.width;
      const bottom = (b: Box): number => b.y + b.height;
      assert.ok(payments.x > right(fraud), "Payments right of Fraud Detection");
      assert.ok(platform.y > bottom(payments), "the platform below Payments");
      assert.ok(platform.x < payments.x && Math.abs(right(platform) - right(payments)) < 1, "and under all of it");
      assert.ok(note.y > bottom(platform), "the note on the fraud handover below the platform");

      const [tip, ...base] = (await cornersOf(widget, "int_platform_payments")).sort((a, b) => a.y - b.y);
      const on = (p: { x: number; y: number }, b: Box): boolean =>
        p.x > b.x && p.x < right(b) && p.y > b.y && p.y < bottom(b);
      assert.equal(base.length, 2, "a triangle");
      // boxOf counts from the page's corner, cornersOf from the widget's: these two boxes as cornersOf does
      const [team, provider] = await widget.evaluate(
        (ids) =>
          ids.map((id) => {
            const { x, y, width, height } = document
              .querySelector(`[data-element-id="${id}"] .djs-visual > rect`)!
              .getBoundingClientRect();
            return { x, y, width, height };
          }),
        ["team_payments", "team_platform"],
      );
      assert.ok(on(tip!, team!), "its tip in Payments, the team that uses the service");
      assert.ok(
        base.every((p) => on(p, provider!)),
        "its base in the platform, which provides it",
      );
      assert.deepEqual(
        await drawnPairs(widget, text),
        { ...pairs, int_platform_payments: ["team_payments", "team_platform"] },
        "every interaction lies on the two teams it lay on",
      );
      await pause(AUTOSAVE_DONE);
      await page.screenshot({ path: join(SHOTS, "team-topology-edited-beside.png") });
      assert.deepEqual(saves(await sent()), [], "the modeler only read");
      assert.equal(readFileSync(inFolder(TEAMS), "utf8"), text, "the file is the edit's");
      assert.deepEqual(errors, [], "the page's errors");
    });
  },
);
