/**
 * designIQ local's MCP server over stdio (src/server.ts, src/mcp/), on a temp copy
 * of process-documentation with a canary planted where nothing is meant to be shown
 * (an XML comment in the BPMN and the DMN, a line comment in the Event Storming
 * board, a comment in the decision's test YAML): the tools per kind, the open hint,
 * the widget key, the widgets' read and save round trip in the Live Host's wire
 * shapes, the path gate, the folder precedence, init_content_repo, the instructions,
 * stdout carrying only the protocol, and at the end a sweep over everything recorded:
 * no model-visible result, no stderr line carries file syntax, a canary or the key.
 *
 * A failing assertion names the fixture, the tool and the case, never a canary, a
 * key or the file's text.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { baseVersionOf } from "@designiq/content-core";
import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import { widgetKeyGuard } from "../src/adapters/fs/widget-key.ts";
import { FORM_UNSEEN_UNDER_MS } from "../src/domain/confirmation.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { INSTRUCTIONS, INSTRUCTIONS_WITH_MODELERS } from "../src/mcp/instructions.ts";
import { MODELER_NOTE } from "../src/mcp/open-tools.ts";
import { bpmnProcess, canary, holdsCanary, makeRepo } from "./fixtures.ts";
import {
  APP_ONLY,
  type ElicitAnswer,
  EXAMPLE,
  exampleCopy,
  FILE_SYNTAX,
  homeDir,
  leaks,
  OPEN_TOOLS,
  type Recorded,
  SERVER,
  Session,
  type SessionOptions,
  WEB_DIST,
  widgetFixture,
} from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const PLUGIN = fileURLToPath(new URL("../plugin/", import.meta.url));
const BPMN = "processes/order-to-cash.bpmn";
const DMN = "processes/credit-limit-check.dmn";
const STORM = "processes/order-to-cash.storm";
const SUB = "processes/subprocesses/invoice-handling.bpmn";
const MODEL_VISIBLE = [
  "whereami",
  "use_folder",
  "init_content_repo",
  "list_models",
  "validate",
  "create_model",
  "import_model",
  "get_outline",
  "edit_text",
  "edit_model",
  "describe_operations",
  "layout_model",
  "withdraw_dry_run",
  "simulate_decision",
  "analyze_decision",
  "run_decision_tests",
  ...OPEN_TOOLS,
];
/** argument names the instructions quote, which are no tools */
const ARGUMENT_NAMES = new Set(["root", "path", "notation", "folder", "after", "models", "confirmed", "title"]);

const recorded: Recorded[] = [];
const sessions: Session[] = [];
const keys = new Set<string>();
const canaries = { bpmn: canary(), dmn: canary(), storm: canary(), tests: canary() };
let content = "";
let contentId = "";

async function open(label: string, opts: SessionOptions = {}): Promise<Session> {
  const s = await Session.open(label, recorded, opts);
  sessions.push(s);
  if (s.key) keys.add(s.key);
  return s;
}

const disk = (root: string, path: string): string => readFileSync(join(root, path), "utf8");
/** a person's answer to a confirmation form: later than FORM_UNSEEN_UNDER_MS, faster than no host's */
const personAnswers = (answer: ElicitAnswer): Promise<ElicitAnswer> =>
  new Promise((done) => setTimeout(() => done(answer), FORM_UNSEEN_UNDER_MS + 200));
const lineCount = (text: string): number => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

before(() => {
  content = exampleCopy();
  const plant = (path: string, edit: (text: string) => string): void => {
    writeFileSync(join(content, path), edit(disk(content, path)));
  };
  plant(BPMN, (t) => t.replace("?>\n", () => `?>\n<!-- ${canaries.bpmn} -->\n`));
  plant(DMN, (t) => t.replace("?>\n", () => `?>\n<!-- ${canaries.dmn} -->\n`));
  plant(STORM, (t) => `${t}// ${canaries.storm}\n`);
  plant("processes/credit-limit-check.tests.yaml", (t) => `${t}# ${canaries.tests}\n`);
  for (const [name, path] of [
    ["bpmn", BPMN],
    ["dmn", DMN],
    ["storm", STORM],
  ] as const) {
    assert.ok(disk(content, path).includes(canaries[name]), `fixture: the ${name} canary is planted`);
  }
  contentId = rootIdOf(realpathSync.native(content));
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

// ── registration per kind ───────────────────────────────────────────────────

test("tools/list: the plugin kind has the model-visible tools only, no app-only tool and no resource", async () => {
  for (const ui of [true, false]) {
    const s = await open(`plugin ui=${ui}`, { kind: "plugin", ui, env: { DESIGNIQ_ROOT: content } });
    const { tools } = await s.client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      MODEL_VISIBLE,
      `plugin ui=${ui}: tools`,
    );
    for (const t of tools) {
      assert.equal(
        (t._meta as { ui?: unknown } | undefined)?.ui,
        undefined,
        `plugin ui=${ui}: ${t.name} has no ui meta`,
      );
    }
    assert.equal(s.client.getServerCapabilities()?.resources, undefined, `plugin ui=${ui}: no resources capability`);
    const refused = await s.call("get_model_content", { path: BPMN }, { key: false });
    assert.ok(refused.isError && /not found/i.test(refused.text), "plugin: an app-only tool does not exist");
  }
});

test("tools/list: the mcpb kind adds modeler_state, the ten app-only tools (visibility app) and the one modeler widget resource they all name", async () => {
  const s = await open("mcpb ui", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: content } });
  // one name for what the user sees, as the extension's manifest says it; the server id stays
  assert.equal(s.client.getServerVersion()?.title, "Miragon Design", "mcpb: serverInfo.title");
  assert.equal(s.client.getServerVersion()?.name, "designiq-local", "mcpb: serverInfo.name");
  const { tools } = await s.client.listTools();
  assert.match(
    tools.find((t) => t.name === "whereami")?.description ?? "",
    /^designIQ diagnostics: what this Miragon Design server sees \(/,
    "whereami's description names the server as the user sees it",
  );
  assert.deepEqual(
    tools.map((t) => t.name),
    [...MODEL_VISIBLE, "modeler_state", ...APP_ONLY],
    "mcpb: tools",
  );
  const { resources } = await s.client.listResources();
  // designIQ local's one widget, every modeler in it; the Live Host's seven files beside it are never served
  assert.equal(resources.length, 1, "mcpb: one widget resource");
  assert.equal(resources[0]!.name, "designIQ modeler", "mcpb: the resource's name");
  assert.equal(
    resources[0]!.description,
    "The designIQ modeler widget: BPMN 2.0, DMN, Wardley Map, Team Topology, Event Storming, Context Map and " +
      "Value Chain models in one modeler",
    "mcpb: the resource's description names every notation a modeler opens",
  );
  const uris = new Set(resources.map((r) => r.uri));
  for (const r of resources) {
    assert.equal(r.mimeType, "text/html;profile=mcp-app", `${r.uri}: mime type`);
    assert.match(r.uri, /^ui:\/\/designiq-local\/modeler-[0-9a-f]{8}\.html$/, "resource uri shape");
    assert.ok(s.resources.get(r.uri)?.includes(`fixture ${LOCAL_WIDGET.file}`), `${r.uri}: the local widget's file`);
    const html = s.resources.get(r.uri) ?? "";
    assert.ok(!html.includes("__DESIGNIQ_BOOT__"), `${r.uri}: the marker is replaced`);
    const literal = /window\.DESIGNIQ_BOOT = ("(?:[^"\\]|\\.)*");/.exec(html)?.[1];
    assert.ok(literal, `${r.uri}: a boot string`);
    const boot = JSON.parse(JSON.parse(literal)) as Record<string, unknown>;
    assert.deepEqual(Object.keys(boot).sort(), ["local", "readonly", "widgetKey"], `${r.uri}: boot keys`);
    assert.equal(boot.local, true);
    assert.equal(boot.readonly, false);
    assert.equal(boot.widgetKey, s.key, `${r.uri}: the widget key`);
  }
  assert.match(s.key ?? "", /^[0-9a-f]{64}$/, "mcpb: the widget key");
  const [uri] = [...uris];
  for (const t of tools) {
    const ui = (t._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
    if ((APP_ONLY as readonly string[]).includes(t.name)) {
      assert.deepEqual(ui?.visibility, ["app"], `${t.name}: app-only`);
      assert.equal(ui?.resourceUri, uri, `${t.name}: bound to the one widget`);
    } else if (OPEN_TOOLS.includes(t.name)) {
      assert.equal(ui?.resourceUri, uri, `${t.name}: names the one widget`);
      assert.equal(ui?.visibility, undefined, `${t.name}: model-visible`);
    } else {
      assert.equal(ui, undefined, `${t.name}: no ui meta`);
    }
  }
});

test("resources: the ui:// resource asks Claude for its side panel on the read content, and nothing else changes", async () => {
  const s = await open("mcpb side panel", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: content } });
  const { resources } = await s.client.listResources();
  assert.equal(resources.length, 1, "one widget resource");
  for (const r of resources) {
    // the listing as before: Claude reads the preference on the content of resources/read
    assert.deepEqual(Object.keys(r).sort(), ["description", "mimeType", "name", "uri"], `${r.uri}: the listed fields`);
    assert.equal(r.mimeType, "text/html;profile=mcp-app", `${r.uri}: listed mime type`);
    const read = await s.client.readResource({ uri: r.uri });
    assert.deepEqual(Object.keys(read), ["contents"], `${r.uri}: no result-level _meta`);
    assert.equal(read.contents.length, 1, `${r.uri}: one content item`);
    const item = read.contents[0] as { uri: string; mimeType?: string; text?: string; _meta?: unknown };
    assert.deepEqual(Object.keys(item).sort(), ["_meta", "mimeType", "text", "uri"], `${r.uri}: the content's fields`);
    assert.deepEqual(
      item._meta,
      { ui: { preferredDisplayMode: "fullscreen" } },
      `${r.uri}: the side panel, nothing else`,
    );
    assert.equal(item.uri, r.uri, `${r.uri}: the read uri`);
    assert.equal(item.mimeType, "text/html;profile=mcp-app", `${r.uri}: read mime type`);
    const html = item.text ?? "";
    // assert.ok: a failing compare would print the html, the key in it
    assert.ok(html === s.resources.get(r.uri), `${r.uri}: the html a host read at connect`);
    assert.ok(!html.includes("__DESIGNIQ_BOOT__") && html.includes(s.key ?? "?"), `${r.uri}: the boot in place`);
    // the hash in the uri still folds in the served html alone, not the _meta beside it
    const hash = createHash("sha256").update(html).digest("hex").slice(0, 8);
    assert.ok(r.uri.endsWith(`-${hash}.html`), `${r.uri}: the hash of the served html`);
  }
});

test("without designIQ local's widget file no modeler can show, though the Live Host's seven lie beside it", async () => {
  const widgets = join(tempDir("designiq-widgets-"), "dist");
  cpSync(widgetFixture(), widgets, { recursive: true });
  rmSync(join(widgets, LOCAL_WIDGET.file));
  const s = await open("mcpb no modeler widget", { kind: "mcpb", ui: true, widgets, env: { DESIGNIQ_ROOT: content } });
  assert.deepEqual((await s.client.listResources()).resources, [], "no widget resource");
  const { tools } = await s.client.listTools();
  for (const name of OPEN_TOOLS) {
    const ui = (tools.find((t) => t.name === name)?._meta as { ui?: unknown } | undefined)?.ui;
    assert.equal(ui, undefined, `${name}: a plain tool, no host mounts a modeler that cannot load`);
  }
  const opened = await s.call("open_modeler", { path: BPMN });
  assert.equal(opened.isError, false, "opened");
  assert.equal(opened.structured?.modeler, "no-widget");
  assert.match(
    opened.text,
    /^Opened processes\/order-to-cash\.bpmn \(BPMN 2\.0, \d+ lines\)\. No modeler can show: this designIQ server was started without its modeler widget file\. Tell the user; never read or print the file yourself\./,
    "the hint names the one widget file",
  );
  assert.ok(
    s.stderr.some(
      (l) =>
        l.includes(`modeler widget: ${LOCAL_WIDGET.file} not found (looked in ${widgets}); `) &&
        l.endsWith("the open tools answer without a modeler"),
    ),
    "the log says what is missing and where it looked",
  );
  const where = (await s.call("whereami")).structured as unknown as WhereamiStructured;
  assert.match(where.modelerWidget, /^none found; widget key /, "whereami: none found");
  assert.equal(where.widgets?.served, 0);
  assert.equal(where.widgets?.bytes, null);
});

test("the server logs designIQ local's widget with its size, and one above its budget is served all the same", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const bytes = statSync(join(widgetFixture(), LOCAL_WIDGET.file)).size;
  assert.ok(
    s.stderr.some((l) => l.includes(`modeler widget: ${LOCAL_WIDGET.file}, ${bytes} bytes, from ${widgetFixture()}`)),
    "the log line",
  );
  const big = join(tempDir("designiq-widgets-"), "dist");
  mkdirSync(big, { recursive: true });
  writeFileSync(
    join(big, LOCAL_WIDGET.file),
    `<!doctype html><html><head><script>window.DESIGNIQ_BOOT = "__DESIGNIQ_BOOT__";</script></head><body>` +
      `${"x".repeat(LOCAL_WIDGET.budget)}</body></html>\n`,
  );
  const over = await open("mcpb big widget", { kind: "mcpb", ui: true, widgets: big, env: { DESIGNIQ_ROOT: content } });
  assert.equal(over.resources.size, 1, "served: the build guard is the gate, not the server");
  const served = Buffer.byteLength([...over.resources.values()][0]!);
  assert.ok(
    over.stderr.some((l) =>
      l.includes(`modeler widget: ${LOCAL_WIDGET.file} is ${served} bytes, above its budget of 4,000,000`),
    ),
    "the log says so",
  );
});

/**
 * What each tool does to the user's disk and to the server, for its annotations (a connector
 * directory reads readOnlyHint and destructiveHint): `read` only reads, `write` writes files,
 * `state` writes no file of the user's but changes designIQ's own state: which folder later
 * calls use (use_folder's pin), or what a modeler's record says it shows (widget_modeler_moved).
 * The open tools stay `read`: they write designIQ's own state as every folder resolve does
 * (the recent folders, a modeler's record), never a file of the user's. So does
 * withdraw_dry_run (the agent's record).
 */
const EFFECT: Readonly<Record<string, "read" | "write" | "state">> = {
  whereami: "read",
  use_folder: "state",
  init_content_repo: "write",
  list_models: "read",
  validate: "read",
  create_model: "write",
  import_model: "write",
  get_outline: "read",
  edit_text: "write",
  edit_model: "write",
  describe_operations: "read",
  layout_model: "write",
  withdraw_dry_run: "read",
  simulate_decision: "read",
  analyze_decision: "read",
  run_decision_tests: "read",
  ...Object.fromEntries(OPEN_TOOLS.map((t) => [t, "read" as const])),
  modeler_state: "read",
  get_model_content: "read",
  save_model_content: "write",
  model_version: "read",
  get_decision_tests: "read",
  save_decision_tests: "write",
  widget_list_models: "read",
  widget_list_folder: "read",
  widget_create_model: "write",
  widget_modeler_state: "read",
  widget_modeler_moved: "state",
};

test("every tool has a title and annotations that say what it does: reads read only, writes destructive", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const { tools } = await s.client.listTools();
  assert.equal(tools.length, 34, "24 model-visible tools and 10 app-only ones");
  assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(EFFECT).sort(), "every tool has its effect named here");
  for (const t of tools) {
    const a = t.annotations ?? {};
    assert.ok(typeof t.title === "string" && t.title.trim() !== "", `${t.name}: a title`);
    assert.ok(typeof a.readOnlyHint === "boolean", `${t.name}: an explicit readOnlyHint`);
    assert.ok(typeof a.destructiveHint === "boolean", `${t.name}: an explicit destructiveHint`);
    assert.ok(typeof a.idempotentHint === "boolean", `${t.name}: an explicit idempotentHint`);
    assert.equal(a.openWorldHint, false, `${t.name}: the user's own disk, nothing outside`);
    const effect = EFFECT[t.name];
    assert.equal(a.readOnlyHint, effect === "read", `${t.name}: readOnlyHint for a tool that only reads`);
    assert.equal(a.destructiveHint, effect === "write", `${t.name}: destructiveHint for a tool that writes files`);
    if (effect === "read") assert.equal(a.idempotentHint, true, `${t.name}: a read is idempotent`);
    if (t.name === "widget_modeler_moved") assert.equal(a.idempotentHint, true, `${t.name}: the same move again`);
  }
  // import_model never writes over a file, and the same file again is "already imported"
  const imported = tools.find((t) => t.name === "import_model");
  assert.equal(imported?.title, "Import a model file into designIQ");
  assert.deepEqual(imported?.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  });
  // the private places are named up front, so the model does not ask the user for such a path at all
  assert.match(
    imported?.description ?? "",
    /never from a hidden folder or file \(a name that starts with a dot\), ~\/Library or AppData/,
  );
  assert.doesNotMatch(imported?.description ?? "", /from anywhere on this computer/);
});

test("descriptions name designIQ (open_* also the notation and 'modeler'); full plugin tool names fit 128 characters without dots", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const { tools } = await s.client.listTools();
  for (const t of tools) {
    assert.ok(t.description?.includes("designIQ"), `${t.name}: description names designIQ`);
    const full = `mcp__plugin_design-iq-local_designiq-local__${t.name}`;
    assert.ok(full.length < 128, `${t.name}: full plugin name length ${full.length}`);
    assert.ok(!t.name.includes("."), `${t.name}: no dot`);
    assert.match(t.name, /^[a-z_]+$/, `${t.name}: plain name`);
  }
  for (const [i, tool] of OPEN_TOOLS.entries()) {
    const t = tools.find((x) => x.name === tool)!;
    const notation = ["bpmn", "dmn", "wardley", "team-topology", "event-storming", "context-map", "value-chain"][i]!;
    const label = byId(notation)!.label;
    assert.ok(t.description?.includes(label), `${tool}: names ${label}`);
    assert.ok(t.description?.includes("modeler"), `${tool}: names the modeler`);
    assert.deepEqual(Object.keys((t.inputSchema as { properties?: object }).properties ?? {}).sort(), ["path", "root"]);
  }
});

// ── the open hint ───────────────────────────────────────────────────────────

test("open_*: one header line and the hint per kind and declared UI capability, the root id in _meta, never the text", async () => {
  const lines = lineCount(disk(content, BPMN));
  const header = `Opened ${BPMN} (BPMN 2.0, ${lines} lines).`;
  const cases: Array<[string, SessionOptions, string, RegExp]> = [
    [
      "mcpb ui",
      { kind: "mcpb", ui: true },
      "may-show",
      /The modeler shows beside the chat if this app renders MCP Apps/,
    ],
    ["mcpb no-ui", { kind: "mcpb", ui: false }, "may-not-show", /did not declare MCP Apps support .* may not show/],
    [
      "plugin ui",
      { kind: "plugin", ui: true },
      "plugin",
      /No modeler shows here: .* Claude Desktop with the Miragon Design desktop extension\./,
    ],
    ["plugin no-ui", { kind: "plugin", ui: false }, "plugin", /No modeler shows here/],
  ];
  for (const [label, opts, state, hint] of cases) {
    const s =
      sessions.find((x) => x.label === label) ?? (await open(label, { ...opts, env: { DESIGNIQ_ROOT: content } }));
    const r = await s.call("open_modeler", { path: BPMN });
    assert.ok(!r.isError, `${label}: open_modeler answered`);
    assert.ok(r.text.startsWith(header), `${label}: the header line`);
    assert.match(r.text, hint, `${label}: the hint`);
    assert.match(
      r.text,
      /never read or print the file yourself|Do not read or print the file yourself/,
      `${label}: the rule`,
    );
    assert.equal(r.structured?.modeler, state, `${label}: structured state`);
    assert.equal(r.structured?.lines, lines, `${label}: structured line count`);
    assert.equal(r.structured?.uiDeclared, opts.ui === true, `${label}: structured uiDeclared`);
    assert.equal(r.structured?.repo, contentId, `${label}: structured root id`);
    assert.equal(r.meta?.["designiq/repo"], contentId, `${label}: _meta root id`);
    assert.ok(String(r.structured?.hint).startsWith(header), `${label}: structured repeats the hint`);
  }
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  for (const [tool, path] of [
    ["open_decision_modeler", DMN],
    ["open_event_storming_modeler", STORM],
  ] as const) {
    const r = await s.call(tool, { path });
    assert.ok(!r.isError, `${tool}: answered`);
  }
  const wrong = await s.call("open_wardley_modeler", { path: BPMN });
  assert.ok(wrong.isError, "open_wardley_modeler on a .bpmn: refused");
  assert.match(wrong.text, /open_modeler/, "the refusal names the right tool");
  assert.equal(wrong.structured?.code, "open/wrong-notation");
  const notStorm = await s.call("open_event_storming_modeler", { path: BPMN });
  assert.match(notStorm.text, /is not an Event Storming board \(/, 'the refusal says "an Event Storming board"');
});

test("open_*: the hint is worded by the connection's client name, and structuredContent says which", async () => {
  const lines = lineCount(disk(content, BPMN));
  const header = `Opened ${BPMN} (BPMN 2.0, ${lines} lines).`;
  const plain = /if this app renders MCP Apps\. If the user sees no modeler, say so; never read/;
  const cases: Array<[string, SessionOptions, string, string, RegExp, boolean]> = [
    // Claude Desktop runs a new chat's calls over local-agent-mode-* too, and shows the modeler
    // there from the user's next message on (claude-code#108122); in some unified Chat or Cowork
    // sessions not at all (claude-ai-mcp#1133): the name does not tell them apart
    [
      "agent mode",
      { kind: "mcpb", ui: true, clientName: "local-agent-mode-x" },
      "may-show",
      "local-agent-mode",
      new RegExp(
        "The modeler shows beside the chat if this app renders MCP Apps\\. Over this connection " +
          "\\(local-agent-mode-x\\), reports say Claude Desktop shows it in a new chat only after the user's next " +
          "message, and in some unified Chat or Cowork sessions not at all\\. If the user sees no modeler, ask them " +
          "to send any message and call this tool again then; if it still does not show, say so and suggest the " +
          "Code tab or an incognito chat; never read",
      ),
      true,
    ],
    [
      "agent mode, no ui",
      { kind: "mcpb", ui: false, clientName: "local-agent-mode-7f3a" },
      "may-not-show",
      "local-agent-mode",
      /did not declare MCP Apps support .* may not show/,
      false,
    ],
    // the classic chat's own connection: nothing reported beyond the plain hint
    ["claude-ai", { kind: "mcpb", ui: true, clientName: "claude-ai" }, "may-show", "claude-ai", plain, false],
    ["other client", { kind: "mcpb", ui: true }, "may-show", "other", plain, false],
    // the plugin kind shows no modeler on any connection
    [
      "plugin agent mode",
      { kind: "plugin", ui: true, clientName: "local-agent-mode-x" },
      "plugin",
      "local-agent-mode",
      /No modeler shows here/,
      false,
    ],
  ];
  for (const [label, opts, state, connection, hint, nextMessage] of cases) {
    const s = await open(label, { ...opts, env: { DESIGNIQ_ROOT: content } });
    const r = await s.call("open_modeler", { path: BPMN });
    assert.ok(!r.isError, `${label}: open_modeler answered`);
    assert.ok(r.text.startsWith(header), `${label}: the header line`);
    assert.match(r.text, hint, `${label}: the hint`);
    assert.match(
      r.text,
      /never read or print the file yourself|Do not read or print the file yourself/,
      `${label}: the rule`,
    );
    assert.equal(r.structured?.modeler, state, `${label}: structured state`);
    assert.equal(r.structured?.connection, connection, `${label}: structured connection`);
    assert.equal(r.structured?.client, opts.clientName ?? "designiq-local-test", `${label}: structured client name`);
    assert.equal(r.structured?.mayShowAfterNextMessage, nextMessage, `${label}: structured next-message note`);
    // no connection's name proves that the modeler cannot show
    assert.doesNotMatch(r.text, /does not show over this connection|do not render/, `${label}: no "never shows"`);
    if (!nextMessage) assert.doesNotMatch(r.text, /next message/, `${label}: no next-message note`);
    assert.ok(String(r.structured?.hint).startsWith(header), `${label}: structured repeats the hint`);
    assert.ok(r.text.startsWith(String(r.structured?.hint)), `${label}: the text starts with that hint`);
  }
});

// ── the widget key and the app-only round trip ──────────────────────────────

test("app-only calls without the widget key or with another are refused and point to the open tools", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const before = disk(content, BPMN);
  // a modeler of this session, so a refused move has a record it could have changed
  const opened = String((await s.call("open_modeler", { path: BPMN })).structured?.modelerId);
  assert.match(opened, /^mdl-[A-Z2-7]{10}$/, "fixture: the open names its modeler");
  const shows = (await s.app<Record<string, unknown>>("widget_modeler_state", { modeler: opened })).shows;
  const calls: Array<[string, Record<string, unknown>]> = [
    ["get_model_content", { path: BPMN }],
    ["model_version", { path: BPMN }],
    ["save_model_content", { repo: contentId, path: BPMN, content: "x", baseVersion: baseVersionOf(before) }],
    ["get_decision_tests", { path: DMN }],
    ["save_decision_tests", { repo: contentId, path: DMN, cases: [] }],
    ["widget_list_models", { repo: contentId, notation: "bpmn" }],
    ["widget_create_model", { repo: contentId, notation: "bpmn", path: "processes/keyless.bpmn" }],
    ["widget_modeler_state", { modeler: opened }],
    // to another model than the record shows, so a move that went through would change shows and back
    ["widget_modeler_moved", { modeler: opened, notation: "bpmn", repo: contentId, path: SUB, via: "open" }],
  ];
  for (const [tool, args] of calls) {
    const none = await s.call(tool, args, { key: false });
    assert.ok(none.isError, `${tool} without key: refused`);
    assert.match(none.text, /needs its key/, `${tool} without key: says why`);
    assert.match(none.text, /open_modeler/, `${tool} without key: names the open tools`);
    assert.match(none.text, /never read or print a model file yourself/, `${tool} without key: the rule`);
    const wrong = await s.call(tool, args, { key: "0".repeat(64) });
    assert.ok(wrong.isError, `${tool} with another key: refused`);
    assert.match(wrong.text, /does not match/, `${tool} with another key: says why`);
    const short = await s.call(tool, args, { key: "abc" });
    assert.ok(short.isError, `${tool} with a short key: refused`);
  }
  assert.equal(disk(content, BPMN), before, "no refused save touched the file");
  assert.ok(!existsSync(join(content, "processes/keyless.bpmn")), "no refused create wrote a file");
  const after = await s.app<Record<string, unknown>>("widget_modeler_state", { modeler: opened });
  assert.deepEqual([after.shows, after.back], [shows, []], "no refused move changed the modeler's record");
});

test("rotate-key revokes the key of a running server and says that a restart serves the new one", async () => {
  const keyDir = tempDir("designiq-key-rotate-");
  const s = await open("mcpb rotate", { kind: "mcpb", ui: true, keyDir, env: { DESIGNIQ_ROOT: content } });
  const fresh = await s.call("model_version", { path: BPMN });
  assert.ok(!fresh.isError, "the served key works");
  const modeler = String((await s.call("open_modeler", { path: BPMN })).structured?.modelerId);
  const state = await s.call("widget_modeler_state", { modeler });
  assert.ok(!state.isError, "the served key reads a modeler's state");
  const cli = spawnSync(process.execPath, [SERVER, "rotate-key", "--key-dir", keyDir], { encoding: "utf8" });
  assert.equal(cli.status, 0);
  assert.match(cli.stderr, /refuses its modelers from now on/, "the CLI says the running server refuses");
  assert.match(cli.stderr, /after a restart/, "and that a restart serves the new key");
  // turning the extension off and on may not restart its server (mcpb#304)
  assert.match(cli.stderr, /quit and reopen Claude Desktop/, "the CLI names the restart that works");
  assert.doesNotMatch(cli.stderr, /off and on/, "not the toggle, which may keep the process");
  const refused = await s.call("model_version", { path: BPMN });
  assert.ok(refused.isError, "the old key is refused at once");
  assert.match(refused.text, /widget key was rotated/, "says why");
  assert.match(refused.text, /restart designIQ/, "and what helps");
  assert.match(refused.text, /quit and reopen Claude Desktop/, "the refusal names the restart that works");
  assert.match(refused.text, /never read or print a model file yourself/);
  // a modeler's state and its moves too: the record stays as it was
  for (const [tool, args] of [
    ["widget_modeler_state", { modeler }],
    ["widget_modeler_moved", { modeler: modeler, notation: "bpmn", repo: contentId, path: BPMN, via: "shown" }],
  ] as const) {
    const old = await s.call(tool, args);
    assert.ok(old.isError, `${tool}: the old key is refused`);
    assert.match(old.text, /widget key was rotated/, `${tool}: says why`);
  }
});

test("the widget's read, save, conflict and version calls answer the Live Host's wire shapes (the read without its xml alias)", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const original = disk(content, BPMN);
  const first = await s.app<Record<string, unknown>>("get_model_content", { path: BPMN, notation: "bpmn" });
  // the Live Host's ContentWire without its `xml` alias, which no widget reads; a model this small is one part
  assert.deepEqual(Object.keys(first).sort(), ["baseVersion", "content", "path", "repo"], "LocalContentWire keys");
  assert.equal(first.repo, contentId, "ContentWire.repo is the root id");
  assert.equal(first.path, BPMN);
  assert.ok(first.content === original, "ContentWire.content is the file");
  assert.ok(String(first.content).includes(canaries.bpmn), "precondition: the app-only read carries the canary");
  assert.equal(first.baseVersion, baseVersionOf(original), "baseVersion is the Live Host's token");

  const v1 = await s.app<Record<string, unknown>>("model_version", { repo: contentId, path: BPMN });
  assert.deepEqual(v1, { repo: contentId, path: BPMN, baseVersion: first.baseVersion }, "ModelVersionWire");

  const edited = original.replace('name="Order to Cash"', 'name="Order to cash, edited"');
  assert.notEqual(edited, original, "fixture: the edit changes the text");
  const saved = await s.app<Record<string, unknown>>("save_model_content", {
    repo: contentId,
    path: BPMN,
    content: edited,
    baseVersion: first.baseVersion,
    lint: "warn",
  });
  assert.equal(saved.ok, true, "save: ok");
  assert.equal(saved.path, BPMN);
  assert.ok(Array.isArray(saved.warnings), "save: warnings");
  assert.equal(saved.baseVersion, baseVersionOf(edited), "save: the token of the bytes written");
  assert.ok(disk(content, BPMN) === edited, "save: the file holds the new text");

  const v2 = await s.app<Record<string, unknown>>("model_version", { repo: contentId, path: BPMN });
  assert.equal(v2.baseVersion, saved.baseVersion, "model_version follows the save");
  assert.notEqual(v2.baseVersion, v1.baseVersion, "model_version changed");

  const stale = await s.app<Record<string, unknown>>("save_model_content", {
    repo: contentId,
    path: BPMN,
    content: original,
    baseVersion: first.baseVersion,
  });
  assert.deepEqual(
    Object.keys(stale).sort(),
    ["baseVersion", "conflict", "currentContent", "message", "ok", "path"],
    "the conflict keys",
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  assert.equal(stale.path, BPMN);
  assert.ok(stale.currentContent === edited, "the conflict carries the file's text, to the widget only");
  assert.equal(stale.baseVersion, saved.baseVersion, "the conflict's token is the disk's");
  assert.ok(disk(content, BPMN) === edited, "a stale save leaves the file alone");

  const noRepo = await s.call("save_model_content", {
    path: BPMN,
    content: original,
    baseVersion: String(saved.baseVersion),
  });
  assert.ok(noRepo.isError && /needs the modeler's folder/.test(noRepo.text), "a save without the root id is refused");
  const unknown = await s.call("model_version", { repo: "elsewhere@00000000", path: BPMN });
  assert.ok(
    unknown.isError && /not one this designIQ server has open/.test(unknown.text),
    "an unknown root id is refused",
  );
  const otherNotation = await s.call("get_model_content", { path: DMN, notation: "bpmn" });
  assert.ok(
    otherNotation.isError && /bpmn models only/.test(otherNotation.text),
    "a widget opens its own notation only",
  );
  const notStorm = await s.call("get_model_content", { path: BPMN, notation: "event-storming" });
  assert.ok(
    notStorm.isError && /is not an Event Storming board file/.test(notStorm.text),
    'the refusal says "an Event Storming board"',
  );
  writeFileSync(join(content, BPMN), original);

  // a model that is gone has the version null
  const created = await s.call("create_model", { path: "processes/gone.bpmn", root: content });
  assert.ok(!created.isError, "create_model for the gone case");
  rmSync(join(content, "processes/gone.bpmn"));
  const gone = await s.app<Record<string, unknown>>("model_version", { repo: contentId, path: "processes/gone.bpmn" });
  assert.equal(gone.baseVersion, null, "model_version of a deleted model is null");
});

test("the decision modeler's test suite: read with its YAML, save, and the conflict with its currentYaml alias", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const stored = await s.app<Record<string, unknown>>("get_decision_tests", { repo: contentId, path: DMN });
  assert.equal(stored.exists, true);
  assert.equal(stored.path, "processes/credit-limit-check.tests.yaml");
  assert.ok(String(stored.raw).includes(canaries.tests), "precondition: the app-only read carries the YAML");
  const suite = stored.suite as { cases: unknown[] };
  assert.ok(suite.cases.length > 1, "the stored suite has cases");
  // one case fewer, so the stored text changes and the first token goes stale
  const saved = await s.app<Record<string, unknown>>("save_decision_tests", {
    repo: contentId,
    path: DMN,
    cases: suite.cases.slice(0, -1),
    baseVersion: stored.baseVersion,
  });
  assert.equal(saved.ok, true, "save: ok");
  assert.equal(saved.created, false);
  assert.equal(typeof saved.baseVersion, "string");
  assert.notEqual(saved.baseVersion, stored.baseVersion, "save: a new token");
  const reread = await s.app<Record<string, unknown>>("get_decision_tests", { repo: contentId, path: DMN });
  assert.equal((reread.suite as { cases: unknown[] }).cases.length, suite.cases.length - 1, "save: the suite on disk");
  assert.ok(String(reread.raw).includes(canaries.tests), "save: the file's comments stay");
  const stale = await s.app<Record<string, unknown>>("save_decision_tests", {
    repo: contentId,
    path: DMN,
    cases: suite.cases,
    baseVersion: stored.baseVersion,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  assert.ok(stale.currentYaml === stale.currentContent, "the currentYaml alias");
  assert.ok(stale.currentContent === reread.raw, "the conflict carries the stored YAML, to the widget only");
  assert.equal(stale.baseVersion, saved.baseVersion);
  const restored = await s.app<Record<string, unknown>>("save_decision_tests", {
    repo: contentId,
    path: DMN,
    cases: suite.cases,
    baseVersion: saved.baseVersion,
  });
  assert.equal(restored.ok, true, "a save on the current token goes through");
});

test("the decision modeler's Update to today's result: the suite with one case's expect removed and record: true rewrites that case alone", async () => {
  // the user's guide, N5.6: a key account's ceiling raised to 60,000 turns one stored case red
  const root = exampleCopy("today");
  const tests = "processes/credit-limit-check.tests.yaml";
  writeFileSync(join(root, DMN), disk(root, DMN).replace("&lt;= 50000", "&lt;= 60000"));
  const s = await open("mcpb today", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: root } });
  // the modeler's first read names its folder, which every later call of the card passes
  const id = (await s.app<{ repo: string }>("get_model_content", { path: DMN, notation: "dmn" })).repo;
  assert.equal(id, rootIdOf(realpathSync.native(root)), "the root id of the copy");
  type Case = { name: string; given: Record<string, unknown>; expect?: Record<string, unknown> };
  type Run = { passed: number; failed: number; cases: Array<{ name: string; status: string }> };
  const stored = await s.app<{ suite: { cases: Case[] }; baseVersion: string }>("get_decision_tests", {
    repo: id,
    path: DMN,
  });
  const ran = await s.app<Run>("run_decision_tests", { repo: id, path: DMN });
  const red = ran.cases.findIndex((c) => c.status === "fail");
  assert.deepEqual(
    ran.cases.filter((c) => c.status === "fail").map((c) => c.name),
    ["Key account above the ceiling goes to a human"],
    "precondition: the one case the change turned red",
  );
  const before = disk(root, tests);

  const cases = stored.suite.cases.map((c, i) => (i === red ? { name: c.name, given: c.given } : c));
  const saved = await s.app<Record<string, unknown>>("save_decision_tests", {
    repo: id,
    path: DMN,
    cases,
    baseVersion: stored.baseVersion,
    record: true,
  });
  assert.equal(saved.ok, true, "saved");

  // the file in its blocks (the head, then one per case): that case's block changed, every other byte stayed
  const blocks = (yaml: string): string[] => yaml.split(/\n(?= {2}- name: )/);
  const after = disk(root, tests);
  assert.equal(blocks(after).length, blocks(before).length, "as many cases as before");
  for (const [i, block] of blocks(before).entries()) {
    if (i !== red + 1) assert.equal(blocks(after)[i], block, `block ${i} as it was, byte for byte`);
  }
  assert.notEqual(blocks(after)[red + 1], blocks(before)[red + 1], "the red case's block changed");
  const reread = await s.app<{ suite: { cases: Case[] } }>("get_decision_tests", { repo: id, path: DMN });
  assert.deepEqual(
    reread.suite.cases[red],
    { ...stored.suite.cases[red], expect: { value: "approve", rules: ["Rule_key_account"] } },
    "its expectation is what the decision produces today",
  );
  const again = await s.app<Run>("run_decision_tests", { repo: id, path: DMN });
  assert.deepEqual([again.passed, again.failed], [7, 0], "every case passes again");
});

// ── the path gate ───────────────────────────────────────────────────────────

test("a path outside the models folder, a traversal, an absolute path and a non-model are refused with the path only", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["get_model_content", { path: "README.md" }, "path/outside-models"],
    ["get_model_content", { path: "processes/../README.md" }, "path/traversal"],
    ["get_model_content", { path: "/etc/hostname.bpmn" }, "path/absolute"],
    ["get_model_content", { path: "processes/credit-limit-check.tests.yaml" }, "path/not-a-model"],
    ["validate", { path: "README.md" }, "path/outside-models"],
    ["create_model", { path: "elsewhere/new.bpmn", root: content }, "path/outside-models"],
    ["create_model", { path: BPMN, root: content }, "path/exists"],
    ["open_modeler", { path: "processes/../../outside.bpmn" }, "path/traversal"],
  ];
  for (const [tool, args, code] of cases) {
    const r = await s.call(tool, args);
    assert.ok(r.isError, `${tool} ${String(args.path)}: refused`);
    if (!(APP_ONLY as readonly string[]).includes(tool)) assert.equal(r.structured?.code, code, `${tool}: code`);
    assert.ok(r.text.includes(String(args.path)), `${tool}: the message names the caller's path`);
  }
  assert.ok(!existsSync(join(content, "elsewhere")), "nothing was created outside the models folder");
});

test("create_model and import_model through a link that leads nowhere: a refusal with the repo path, no errno, nothing written", async (t) => {
  // where the links once led; folder links are junctions, which Windows lets anyone make (elsewhere: symlinks)
  const away = tempDir("designiq-gone-");
  const root = makeRepo({ "processes/notes.md": "# Notes\n" });
  mkdirSync(join(root, "processes/a"));
  symlinkSync(join(away, "gone"), join(root, "processes/gone"), "junction");
  symlinkSync(join(away, "gone"), join(root, "processes/a/gone"), "junction");
  symlinkSync(join(root, "processes/l2"), join(root, "processes/l1"), "junction");
  symlinkSync(join(root, "processes/l1"), join(root, "processes/l2"), "junction");
  symlinkSync(join(root, "processes/notes.md/sub"), join(root, "processes/via-file"), "junction");
  // a link to a file needs a privilege on Windows: those cases only where the account may make one
  let fileLinks = true;
  try {
    symlinkSync(join(root, "processes/notes.md"), join(root, "processes/f"), "file");
    symlinkSync(join(away, "nowhere.bpmn"), join(root, "processes/new.bpmn"), "file");
  } catch (e) {
    if (process.platform !== "win32" || (e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    fileLinks = false;
    t.diagnostic("the links to a file are left out: on Windows they need a privilege this account lacks");
  }
  // POSIX: links to a folder behind one this user may not search, and to one it may not search itself
  const shut = tempDir("designiq-shut-");
  const modes = process.platform !== "win32" && process.getuid?.() !== 0;
  if (modes) {
    mkdirSync(join(shut, "locked/inner"), { recursive: true });
    mkdirSync(join(shut, "closed"));
    symlinkSync(join(shut, "locked/inner"), join(root, "processes/locked"), "junction");
    symlinkSync(join(shut, "closed"), join(root, "processes/closed"), "junction");
    for (const folder of ["locked", "closed"]) {
      chmodSync(join(shut, folder), 0o000);
      t.after(() => chmodSync(join(shut, folder), 0o755));
    }
  } else t.diagnostic("the links out of reach are left out: file modes do not keep this user out (Windows, root)");
  const real = realpathSync.native(root);
  const absolute = [root, real, away, realpathSync.native(away), shut, realpathSync.native(shut)];
  const s = await open("plugin links that lead nowhere", { kind: "plugin", env: { DESIGNIQ_ROOT: root } });
  const dl = tempDir("designiq-downloads-");
  writeFileSync(join(dl, "order.bpmn"), bpmnProcess());

  /** every string in a value, unescaped (JSON would double a Windows path's backslashes) */
  const leaves = (v: unknown): string[] =>
    typeof v === "string" ? [v] : v !== null && typeof v === "object" ? Object.values(v).flatMap(leaves) : [];
  /** the strings of an answer as the model reads them, the folder line and the root it names left out */
  const said = (r: { text: string; structured: Record<string, unknown> | undefined }): string[] => {
    const own = (text: string): string => text.replace(`\nFolder: ${real}`, "");
    const { root: named, message, ...rest } = r.structured ?? {};
    assert.equal(named, real, "structuredContent names the folder");
    return [own(r.text), own(String(message)), ...leaves(rest)];
  };
  const leaked = (strings: string[]): string[] =>
    [...absolute, "ENOENT", "ELOOP", "ENOTDIR", "EACCES", "EPERM"].filter((x) => strings.some((v) => v.includes(x)));

  /** tool, arguments, code, and the link the refusal names */
  type Case = [string, Record<string, unknown>, string, string | undefined];
  const cases: Case[] = [
    ["create_model", { path: "processes/gone/new.bpmn" }, "path/symlink", "processes/gone"],
    ["create_model", { path: "processes/a/gone/b/new.bpmn" }, "path/symlink", "processes/a/gone"],
    ["create_model", { path: "processes/l1/new.bpmn" }, "path/symlink", "processes/l1"],
    ["create_model", { path: "processes/via-file/new.bpmn" }, "path/symlink", "processes/via-file"],
    [
      "import_model",
      { source: join(dl, "order.bpmn"), path: "processes/gone/order.bpmn" },
      "path/symlink",
      "processes/gone",
    ],
    [
      "import_model",
      { source: join(dl, "order.bpmn"), path: "processes/l1/order.bpmn" },
      "path/symlink",
      "processes/l1",
    ],
    ...(fileLinks
      ? [
          ["create_model", { path: "processes/f/new.bpmn" }, "path/not-a-folder", undefined] satisfies Case,
          ["create_model", { path: "processes/new.bpmn" }, "path/exists", undefined] satisfies Case,
        ]
      : []),
    ...(modes
      ? [
          ["create_model", { path: "processes/locked/new.bpmn" }, "path/symlink", "processes/locked"] satisfies Case,
          ["create_model", { path: "processes/closed/new.bpmn" }, "path/symlink", "processes/closed"] satisfies Case,
          [
            "import_model",
            { source: join(dl, "order.bpmn"), path: "processes/locked/order.bpmn" },
            "path/symlink",
            "processes/locked",
          ] satisfies Case,
        ]
      : []),
  ];
  for (const [tool, args, code, link] of cases) {
    const path = String(args.path);
    const r = await s.call(tool, args);
    assert.ok(r.isError, `${tool} ${path}: refused`);
    assert.equal(r.structured?.code, code, `${tool} ${path}: code`);
    assert.equal(
      r.structured?.path,
      link !== undefined || tool === "import_model" ? path : undefined,
      `${tool} ${path}: path`,
    );
    assert.equal(r.structured?.link, link, `${tool} ${path}: the link`);
    assert.ok(r.text.startsWith("Refused: ") && r.text.includes(path), `${tool} ${path}: the server's words, the path`);
    if (link !== undefined)
      assert.ok(r.text.includes(`${link} on the way to ${path}`), `${tool} ${path}: names the link`);
    // the source a call names is the caller's own, as import_model answers it everywhere; nothing else absolute
    const strings = said(r).map((v) => v.replaceAll(String(args.source ?? "\0"), ""));
    assert.deepEqual(leaked(strings), [], `${tool} ${path}: no absolute path, no errno`);
  }
  assert.deepEqual(readdirSync(away), [], "nothing made where a link leads");
  if (modes) {
    for (const folder of ["locked", "closed"]) chmodSync(join(shut, folder), 0o755);
    assert.deepEqual(
      [...readdirSync(join(shut, "locked/inner")), ...readdirSync(join(shut, "closed"))],
      [],
      "nothing made where a link out of reach leads",
    );
  }
  assert.deepEqual(
    readdirSync(join(root, "processes")).sort(),
    [
      "a",
      ...(modes ? ["closed"] : []),
      ...(fileLinks ? ["f"] : []),
      "gone",
      "l1",
      "l2",
      ...(modes ? ["locked"] : []),
      ...(fileLinks ? ["new.bpmn"] : []),
      "notes.md",
      "via-file",
    ],
    "nothing written in the models folder",
  );
  assert.deepEqual(
    s.stderr.filter((line) => / failed: /.test(line)),
    [],
    "a refusal, no unexpected error in the log",
  );
});

test(
  "create_model and import_model in an ordinary folder designIQ may not open or write to: a refusal with the repo path, no errno",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  async (t) => {
    const root = makeRepo();
    // a folder this user may not search, and one it may search but not write to
    for (const [folder, mode] of [
      ["processes/shut", 0o000],
      ["processes/fixed", 0o555],
    ] as const) {
      mkdirSync(join(root, folder));
      chmodSync(join(root, folder), mode);
      t.after(() => chmodSync(join(root, folder), 0o755));
    }
    const real = realpathSync.native(root);
    const s = await open("plugin folders closed to designIQ", { kind: "plugin", env: { DESIGNIQ_ROOT: root } });
    const dl = tempDir("designiq-downloads-");
    writeFileSync(join(dl, "order.bpmn"), bpmnProcess());
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["create_model", { path: "processes/shut/new.bpmn" }, "processes/shut"],
      ["create_model", { path: "processes/shut/sub/new.bpmn" }, "processes/shut"],
      ["create_model", { path: "processes/fixed/new.bpmn" }, "processes/fixed"],
      ["create_model", { path: "processes/fixed/sub/new.bpmn" }, "processes/fixed"],
      ["import_model", { source: join(dl, "order.bpmn"), path: "processes/shut/order.bpmn" }, "processes/shut"],
      ["import_model", { source: join(dl, "order.bpmn"), path: "processes/fixed/order.bpmn" }, "processes/fixed"],
    ];
    for (const [tool, args, folder] of cases) {
      const path = String(args.path);
      const r = await s.call(tool, args);
      assert.ok(r.isError, `${tool} ${path}: refused`);
      assert.equal(r.structured?.code, "path/no-access", `${tool} ${path}: code`);
      assert.equal(r.structured?.folder, folder, `${tool} ${path}: the folder`);
      assert.ok(
        r.text.startsWith(`Refused: ${folder} on the way to ${path} is a folder designIQ may not open or write to`),
        `${tool} ${path}: the server's words, the folder and the path`,
      );
      // the folder line names the repository and the source is the caller's own; nothing else absolute, no errno
      const said = [r.text, String(r.structured?.message)].map((v) =>
        v.replace(`\nFolder: ${real}`, "").replaceAll(String(args.source ?? "\0"), ""),
      );
      const leaked = [root, real, "EACCES", "EPERM"].filter((x) => said.some((v) => v.includes(x)));
      assert.deepEqual(leaked, [], `${tool} ${path}: no absolute path, no errno`);
    }
    for (const folder of ["processes/shut", "processes/fixed"]) chmodSync(join(root, folder), 0o755);
    assert.deepEqual(
      [...readdirSync(join(root, "processes/shut")), ...readdirSync(join(root, "processes/fixed"))],
      [],
      "nothing written in the closed folders",
    );
    assert.deepEqual(
      s.stderr.filter((line) => / failed: /.test(line)),
      [],
      "a refusal, no unexpected error in the log",
    );
  },
);

// ── the model tools ─────────────────────────────────────────────────────────

test("list_models, validate and create_model answer counts, names and sanitized findings, never file text", async () => {
  const s = await open("plugin models", { kind: "plugin", env: { DESIGNIQ_ROOT: content } });
  const listed = await s.call("list_models");
  assert.ok(!listed.isError, "list_models answered");
  const models = listed.structured?.models as Array<{ path: string; notation: string }>;
  assert.deepEqual(
    models.map((m) => m.path),
    [DMN, BPMN, STORM, "processes/subprocesses/invoice-handling.bpmn"],
    "list_models: the example's models",
  );
  assert.ok(listed.text.includes(BPMN) && listed.text.includes(String(listed.structured?.root)), "list_models: text");
  const dmnOnly = await s.call("list_models", { notation: "dmn" });
  assert.equal((dmnOnly.structured?.models as unknown[]).length, 1, "list_models notation dmn");

  const all = await s.call("validate");
  assert.ok(!all.isError, "validate answered");
  assert.equal(all.structured?.checked, 4);
  assert.equal(all.structured?.errors, 0, "validate: no errors in the example");
  assert.deepEqual(all.structured?.decisionCases, { run: 7, failed: 0 }, "validate: the decision tests ran");
  // the planted XML comment is a finding of its own, by rule id and line
  assert.match(all.text, /bpmn\/comment line \d+/, "validate: the comment finding, by rule and line");

  const created = await s.call("create_model", { path: "processes/wardley/tea.owm", title: "Tea shop" });
  assert.ok(!created.isError, "create_model answered");
  assert.equal(created.structured?.notation, "wardley");
  assert.equal(created.structured?.errors, 0);
  assert.match(created.text, /open_wardley_modeler/, "create_model names the modeler");
  assert.ok(existsSync(join(content, "processes/wardley/tea.owm")), "create_model wrote the file");
  rmSync(join(content, "processes/wardley"), { recursive: true });
});

/** what import_model's structuredContent says */
interface ImportStructured {
  source: string;
  path: string;
  root: string;
  repo: string;
  notation: string;
  renamed: boolean;
  alreadyImported: boolean;
  normalized?: true;
  taken?: string;
  errors: number;
  warnings: number;
  diagnostics: string[];
  tests?: { source: string; path: string };
  testsNotImported?: { source: string; path: string; code: string };
  otherRepo?: string;
  via?: "e";
  open: string | null;
  outline: { text: string; truncated: boolean } | null;
  outlineRefused?: string;
}

/** import_model's text, rebuilt from its structuredContent alone: the text says nothing structuredContent leaves out */
function importText(s: ImportStructured): string {
  const label = byId(s.notation)!.label;
  const n = (k: number, word: string): string => `${k} ${word}${k === 1 ? "" : "s"}`;
  const counts = `${n(s.errors, "error")}, ${n(s.warnings, "warning")}`;
  return [
    s.alreadyImported
      ? `Already imported: ${s.path} in ${s.root} holds the same text as ${s.source} (${label}), so nothing was ` +
        `written: ${counts}.`
      : `Imported ${s.source} as ${s.path} in ${s.root} (${label}): ${counts}.`,
    ...(s.taken !== undefined
      ? [
          `${s.taken} is taken in the models folder (another file, or a ${label} model of that name), so the new name is ${s.path}.`,
        ]
      : []),
    ...(s.normalized === true
      ? [
          `${s.path} is written as designIQ writes every ${byId(s.notation)!.noun.singular} (one line per element, ` +
            "keys in order, LF line ends), so its bytes differ from the source's; its content is the same.",
        ]
      : []),
    ...s.diagnostics.map((d) => `- ${d}`),
    ...(s.errors > 0
      ? ["With errors, the modeler may not open it; validate lists them, and the user fixes them in the modeler."]
      : []),
    ...(s.tests ? [`Its test file came along: ${s.tests.source} as ${s.tests.path}; validate runs its cases.`] : []),
    ...(s.testsNotImported
      ? [`Its test file ${s.testsNotImported.source} did not come along (${s.testsNotImported.code}).`]
      : []),
    ...(s.otherRepo !== undefined
      ? [
          `Note: ${s.source} lies in another designIQ folder, ${s.otherRepo}; to work on its models there instead ` +
            "of on this copy, call use_folder with that folder.",
        ]
      : []),
    ...(s.open !== null ? [s.open] : []),
    ...(s.via === "e"
      ? [`Folder: ${s.root} (the only recent designIQ folder, as none was named; pass \`root\` for another)`]
      : []),
    s.outline !== null
      ? `Outline:\n${s.outline.text}`
      : `No outline: ${s.path} does not read as ${label} (${s.outlineRefused}); validate says why.`,
  ].join("\n");
}

test("import_model: structuredContent states every fact of its text, in both kinds; the outline, never the file", async () => {
  const other = realpathSync.native(
    makeRepo({ "processes/shared.storm": "title Shared\nevent Order Placed [10, 10]\n" }),
  );
  const dl = tempDir("designiq-downloads-");
  const files: Record<string, string> = {
    "order-to-cash.bpmn": bpmnProcess("o2c", "Another order to cash"),
    "legacy.bpmn": bpmnProcess("legacy", "Legacy", '\n    <bpmn:task id="Task_2" name="Ship order" />'),
    "credit.dmn": disk(EXAMPLE, DMN),
    "credit.tests.yaml": disk(EXAMPLE, "processes/credit-limit-check.tests.yaml"),
    "notes.md": "# Notes\n\nSome text.\n",
    // a board checked out with git's autocrlf on Windows
    "wall.board":
      `${JSON.stringify({ format: "structured-model", meta: { title: "Wall" }, version: 1 })}\r\n` +
      `{"id":"n_1","kind":"node","type":"text","text":"Ask","x":1,"y":2,"width":3,"height":4}\r\n`,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dl, name), text);
  for (const [kind, open_] of [
    ["plugin", /^open_modeler names it; its modeler shows in Claude Desktop/],
    ["mcpb", /^open_modeler shows it to the user in the modeler\.$/],
  ] as const) {
    const root = realpathSync.native(exampleCopy(`import-${kind}`));
    const s = await open(`import ${kind}`, { kind, env: { DESIGNIQ_ROOT: root } });
    const calls: Array<[string, Record<string, unknown>]> = [
      ["a taken name", { source: join(dl, "order-to-cash.bpmn") }],
      ["the same file again", { source: join(dl, "order-to-cash.bpmn") }],
      ["errors", { source: join(dl, "legacy.bpmn") }],
      ["a decision and its tests", { source: join(dl, "credit.dmn") }],
      ["a document, no modeler", { source: join(dl, "notes.md"), path: "processes/docs/notes.md" }],
      ["another repository", { source: join(other, "processes", "shared.storm") }],
      ["a board in another form", { source: join(dl, "wall.board") }],
      ["the same board again", { source: join(dl, "wall.board") }],
    ];
    const got = new Map<string, ImportStructured>();
    for (const [label, args] of calls) {
      const answer = await s.call("import_model", args);
      assert.equal(answer.isError, false, `${kind} ${label}: ${String(answer.structured?.code ?? "")}`);
      const st = answer.structured as unknown as ImportStructured;
      assert.equal(st.root, root, `${kind} ${label}: the folder`);
      assert.equal(st.repo, rootIdOf(root), `${kind} ${label}: the root id`);
      assert.equal(answer.text, importText(st), `${kind} ${label}: the text is its structuredContent`);
      assert.ok(st.outline !== null && st.outline.text.length > 0, `${kind} ${label}: an outline`);
      got.set(label, st);
    }
    const taken = got.get("a taken name")!;
    assert.equal(taken.alreadyImported, false);
    assert.equal(taken.path, "processes/order-to-cash-2.bpmn");
    assert.equal(taken.taken, BPMN);
    assert.match(String(taken.open), open_, `${kind}: the open line`);
    const again = got.get("the same file again")!;
    assert.equal(again.alreadyImported, true);
    assert.equal(again.path, "processes/order-to-cash-2.bpmn");
    const decision = got.get("a decision and its tests")!;
    assert.deepEqual(decision.tests, { source: join(dl, "credit.tests.yaml"), path: "processes/credit.tests.yaml" });
    assert.equal(got.get("another repository")!.otherRepo, other);
    const legacy = got.get("errors")!;
    assert.equal(legacy.errors, 3, "a task without flows and without its shape");
    assert.ok(legacy.diagnostics.includes("bpmn/di: bpmn/di finding (Task_2)"), "the missing shape, sanitized");
    assert.equal(got.get("a document, no modeler")!.open, null);
    assert.equal(got.get("a board in another form")!.normalized, true, "a board is written in its own form");
    assert.equal(got.get("the same board again")!.alreadyImported, true, "and is the same board then");
    // a refusal: its code, its message and its facts in structuredContent, the folder line in both
    const refused = await s.call("import_model", { source: join(dl, "nothing.bpmn") });
    assert.equal(refused.isError, true);
    assert.equal(refused.structured?.code, "import/not-found");
    assert.equal(refused.structured?.message, refused.text);
    assert.equal(refused.structured?.source, join(dl, "nothing.bpmn"));
    assert.equal(refused.structured?.root, root);
    assert.ok(refused.text.endsWith(`\nFolder: ${root}`), `${kind}: the refusal names the folder`);
    // the imported text crossed no wire: the BPMN's process name is the outline's, the text's XML is nowhere
    for (const r of recorded.filter((x) => x.where.startsWith(`import ${kind} import_model`))) {
      assert.ok(!r.text.includes("<bpmn:") && !r.text.includes("bpmndi"), `${r.where}: no XML`);
      assert.ok(!r.text.includes("Some text."), `${r.where}: no document text`);
    }
  }
});

// ── the folder ──────────────────────────────────────────────────────────────

test("the folder: `root` wins, then the use_folder pin, then DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR, the roots, the working directory", async () => {
  const repo = (name: string) => realpathSync.native(makeRepo({ [`processes/${name}.bpmn`]: bpmnProcess(name, name) }));
  const [a, b, c] = [repo("a"), repo("b"), repo("c")];
  const rootOf = async (s: Session, args: Record<string, unknown> = {}): Promise<unknown> => {
    const r = await s.call("list_models", args);
    assert.ok(!r.isError, `${s.label}: list_models answered (${String(r.structured?.code ?? "")})`);
    return r.structured?.root;
  };

  const all = await open("rules a", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: a, CLAUDE_PROJECT_DIR: b },
    roots: [c],
    cwd: c,
  });
  assert.equal(await rootOf(all), a, "rule a wins over b, c and d");
  assert.equal(await rootOf(all, { root: b }), b, "`root` wins over detection");
  const pinned = await all.call("use_folder", { path: c });
  assert.ok(!pinned.isError, "use_folder answered");
  assert.equal(pinned.structured?.root, c);
  assert.equal(await rootOf(all), c, "the pin wins over detection");
  assert.equal(await rootOf(all, { root: b }), b, "`root` wins over the pin");
  const where = await all.call("whereami");
  assert.match(where.text, /use_folder pin: .*\n/, "whereami shows the pin");
  assert.match(where.text, /detection: rule a chose/, "whereami shows the rule");

  const ruleB = await open("rules b", { kind: "plugin", env: { CLAUDE_PROJECT_DIR: b }, roots: [c], cwd: c });
  assert.equal(await rootOf(ruleB), b, "rule b wins over c and d");
  const ruleC = await open("rules c", { kind: "plugin", roots: [c], cwd: a });
  assert.equal(await rootOf(ruleC), c, "rule c wins over d");
  await ruleC.setRoots([b]);
  assert.equal(await rootOf(ruleC), b, "a roots change moves the folder");
  const ruleD = await open("rules d", { kind: "plugin", cwd: join(a, "processes") });
  assert.equal(await rootOf(ruleD), a, "rule d searches upward from the working directory");

  const several = await open("candidates", { kind: "plugin", roots: [a, b] });
  const listed = await several.call("list_models");
  assert.ok(listed.isError, "several candidates: refused");
  assert.equal(listed.structured?.code, "folder/candidates");
  assert.ok(listed.text.includes(a) && listed.text.includes(b), "the candidates are listed");
  const none = await open("none", { kind: "plugin" });
  const missing = await none.call("validate");
  assert.equal(missing.structured?.code, "folder/not-found");
  assert.match(missing.text, /use_folder/, "not found: names the next step");
  const fresh = realpathSync.native(tempDir("designiq-fresh-"));
  const start = await open("start answer", { kind: "plugin", env: { CLAUDE_PROJECT_DIR: fresh } });
  const startAnswer = await start.call("create_model", { path: "processes/order.bpmn" });
  assert.equal(startAnswer.structured?.code, "folder/not-found");
  // a path is no pattern: on Windows its backslashes would be read as escapes
  assert.ok(startAnswer.text.includes(`init_content_repo with path "${fresh}" and confirmed: true`), "the offer");
  assert.deepEqual(startAnswer.structured?.setUp, [{ path: fresh, source: "CLAUDE_PROJECT_DIR" }]);
  assert.equal((startAnswer.structured?.searched as unknown[]).length, 4, "structuredContent: every searched rule");
  const viaRoot = await start.call("list_models", { root: fresh });
  assert.equal(viaRoot.structured?.code, "folder/invalid-root");
  assert.match(viaRoot.text, /init_content_repo with path/, "a `root` without designiq.yml gets the offer too");
  const badPin = await none.call("use_folder", { path: tempDir("designiq-no-repo-") });
  assert.equal(badPin.structured?.code, "folder/invalid-root", "use_folder refuses a folder without designiq.yml");
  const relative = await none.call("use_folder", { path: "relative/path" });
  assert.equal(relative.structured?.code, "folder/invalid-root", "use_folder refuses a relative path");

  // mcpb: one process may serve several conversations, so a pin makes `root` required for writes
  const desk = await open("mcpb pin", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: a } });
  const write1 = await desk.call("create_model", { path: "processes/first.bpmn" });
  assert.ok(!write1.isError, "mcpb: a write without root while one folder is in use");
  const first = await desk.app<Record<string, unknown>>("get_model_content", { path: "processes/a.bpmn" });
  await desk.call("use_folder", { path: b });
  const write2 = await desk.call("create_model", { path: "processes/second.bpmn" });
  assert.equal(write2.structured?.code, "folder/root-required", "mcpb: after a pin a write needs root");
  const write3 = await desk.call("create_model", { path: "processes/second.bpmn", root: a });
  assert.ok(!write3.isError, "mcpb: with root the write goes through");
  assert.ok(existsSync(join(a, "processes/second.bpmn")) && !existsSync(join(b, "processes/second.bpmn")));
  // an open modeler stays with its folder: its root id still reads from a after the pin moved to b
  const again = await desk.app<Record<string, unknown>>("get_model_content", {
    repo: first.repo,
    path: "processes/a.bpmn",
  });
  assert.equal(again.repo, rootIdOf(a), "the widget keeps its folder");
  const deskWhere = await desk.call("whereami", { root: a });
  assert.match(deskWhere.text, /other folders this process used: 1\n?/, "mcpb whereami counts the other folders");
  const others = (text: string): string => /^other folders this process used: .*$/m.exec(text)?.[0] ?? "";
  assert.ok(!others(deskWhere.text).includes(b), "mcpb whereami does not list the other folder");
  const plugWhere = await all.call("whereami", { root: a });
  assert.ok(
    others(plugWhere.text).includes(b) && others(plugWhere.text).includes(c),
    "plugin whereami lists the other folders",
  );
});

interface WhereamiStructured {
  server: {
    title: string;
    version: string;
    kind: string;
    kindSource: string;
    pid: number;
    node: string;
    platform: string;
    startedAt: string;
    build: { from: "source" | "bundle"; commit: string | null; dirty?: boolean };
  };
  client: { name: string; version: string } | null;
  protocol: string | null;
  capabilities: unknown;
  uiDeclared: boolean;
  mcpApps: string;
  modelerWidget: string;
  /** the mcpb kind's modeler widget: whether it is served, its file's size, where it was found */
  widgets: { served: number; bytes: number | null; dir: string | null; keyKept: boolean; keyGuard?: string } | null;
  cwd: string;
  cwdFixedStart: boolean;
  envNames: string[];
  current: { root?: string; repo?: string; via?: string; outsideRoots?: boolean; code?: string; message?: string };
  folder: {
    pin: string | null;
    detected: { root: string; rule: string } | null;
    candidates: string[];
    unreadable?: { rule: string; dir: string; code: string };
    rules: Array<{
      id: string;
      name: string;
      input: string;
      roots: string[];
      unreadable?: { dir: string; code: string };
      note: string;
    }>;
    rootsHistory: Array<{ at: string; trigger: string; result: string }>;
    listChanged: number;
    otherRoots: string[] | number;
    workspace: { path: string; exists: boolean; hasConfig: boolean } | { path: string; refused: string } | null;
    recents: string[];
    stateFile: string | null;
  };
  /** the mcpb kind's modeler records: their folder and how many it holds */
  modelers: { dir: string; count: number } | null;
  /** the agent's record, which open modelers read: its folder, and how its last write ended */
  agentRecords: { dir: string; lastWrite: string } | null;
}

/**
 * Claude Code hands the model a tool's structuredContent instead of its text
 * (docs/local-designiq-design.md#structured-content): every line of whereami's text,
 * in order, against the structured field that states the same fact. A line this does
 * not know fails, so a new line of the text needs its field too.
 */
function assertWhereamiMirrored(label: string, answer: { text: string; structured?: Record<string, unknown> }): void {
  const s = answer.structured as unknown as WhereamiStructured | undefined;
  assert.ok(s, `${label}: whereami has structuredContent`);
  const cut = answer.text.indexOf("\n\n");
  const lines = (cut < 0 ? answer.text : answer.text.slice(0, cut)).split("\n");
  let i = 0;
  const next = (prefix: string): string => {
    const line = lines[i++] ?? "";
    assert.ok(line.startsWith(prefix), `${label}: line ${i} starts with "${prefix}"`);
    return line.slice(prefix.length);
  };
  const same = (actual: string, expected: string, what: string): void =>
    assert.equal(actual, expected, `${label}: structuredContent states the ${what} line`);

  // the name the user sees leads the first line, and server.title states it
  assert.equal(s.server.title, "Miragon Design", `${label}: server.title`);
  const head = /^(\S+), kind (\S+) \((.+)\), pid (\d+), node (\S+), (.+), started (\S+)$/.exec(
    next(`${s.server.title} `),
  );
  assert.ok(head, `${label}: the first line`);
  const { server } = s;
  assert.deepEqual(
    head.slice(1),
    [
      server.version,
      server.kind,
      server.kindSource,
      String(server.pid),
      server.node,
      server.platform,
      server.startedAt,
    ],
    `${label}: structuredContent states the first line (version, kind and its source, pid, node, platform, start)`,
  );
  const b = server.build;
  same(
    next("build: "),
    b.from === "source"
      ? "from source (no build commit)"
      : b.commit === null
        ? "commit unknown (no git checkout of designIQ at build time)"
        : `commit ${b.commit}${b.dirty ? ", with uncommitted changes to tracked files" : ""}`,
    "build",
  );
  const client = /^(.+), protocol (\S+)$/.exec(next("client: "));
  assert.ok(client, `${label}: the client line`);
  same(client[1]!, s.client ? `${s.client.name} ${s.client.version}` : "unknown", "client");
  same(client[2]!, s.protocol ?? "unknown", "protocol of the client");
  assert.deepEqual(JSON.parse(next("client capabilities (declared): ")), s.capabilities, `${label}: capabilities`);
  const apps = next("MCP Apps: ");
  same(apps, s.mcpApps, "MCP Apps");
  assert.equal(s.uiDeclared, !apps.includes("does not declare"), `${label}: uiDeclared`);
  same(next("modeler widget: "), s.modelerWidget, "modeler widget");
  same(
    next("working directory: "),
    `${s.cwd}${s.cwdFixedStart ? " (the desktop app's fixed start folder)" : ""}`,
    "working directory",
  );
  same(
    next("environment variables set (names only): "),
    s.envNames.length > 0 ? s.envNames.join(", ") : "none",
    "environment variables",
  );
  const c = s.current;
  same(
    next("folder of this call: "),
    c.root !== undefined
      ? `${c.root} (${c.repo}, via ${c.via})${c.outsideRoots ? ", outside the client's roots" : ""}`
      : `none (${c.code})`,
    "folder of this call",
  );
  const f = s.folder;
  same(next("use_folder pin: "), f.pin ?? "none", "use_folder pin");
  same(
    next("detection: "),
    f.detected
      ? `rule ${f.detected.rule} chose ${f.detected.root}`
      : f.unreadable
        ? `none chosen, rule ${f.unreadable.rule} could not read designiq.yml at ${f.unreadable.dir} (${f.unreadable.code})`
        : f.candidates.length > 1
          ? `none chosen, ${f.candidates.length} candidates: ${f.candidates.join(", ")}`
          : "no content repository found",
    "detection",
  );
  same(next("rules (the first that finds one, or a designiq.yml it cannot read, decides):"), "", "rules header");
  for (const r of f.rules) {
    const found = r.roots.length > 0 ? r.roots.join(", ") : undefined;
    const outcome = found === undefined ? r.note : r.unreadable ? `${found}; ${r.note}` : found;
    same(next("  "), `${r.id} ${r.name}: ${r.input} -> ${outcome}`, "rule");
  }
  same(
    next("roots history (last "),
    `${f.rootsHistory.length}; ${f.listChanged} list_changed notifications):`,
    "roots history",
  );
  for (const h of f.rootsHistory) same(next("  "), `${h.at} [${h.trigger}] ${h.result}`, "roots history entry");
  if (f.rootsHistory.length === 0) same(next("  "), "(roots/list never answered)", "empty roots history");
  same(
    next("other folders this process used: "),
    typeof f.otherRoots === "number" ? String(f.otherRoots) : f.otherRoots.join(", ") || "none",
    "other folders",
  );
  const w = f.workspace;
  same(
    next("designIQ workspace: "),
    w === null
      ? "none"
      : "refused" in w
        ? `${w.path} (not offered: it ${w.refused})`
        : `${w.path} (${w.exists ? (w.hasConfig ? "exists, with designiq.yml" : "exists, without designiq.yml") : "not created"})`,
    "designIQ workspace",
  );
  same(
    next("recent folders: "),
    String(f.recents.length) +
      (f.stateFile !== null ? ` (state file ${f.stateFile})` : " (none kept)") +
      (f.recents.length > 0 ? `: ${f.recents.join(", ")}` : ""),
    "recent folders",
  );
  if (s.modelers !== null) {
    same(next("modeler records: "), `${s.modelers.dir} (${s.modelers.count})`, "modeler records");
  }
  assert.equal(s.modelers === null, s.server.kind === "plugin", `${label}: modeler records in the mcpb kind only`);
  const a = s.agentRecords;
  assert.ok(a !== null, `${label}: agent records in both kinds`);
  same(
    next("agent records (editors that support it show the agent from them): "),
    `${a.dir}, last write: ${a.lastWrite}`,
    "agent records",
  );
  assert.equal(i, lines.length, `${label}: whereami has no line structuredContent leaves out`);
  if (cut >= 0) same(answer.text.slice(cut + 2), c.message ?? "", "refusal");
}

test("whereami: structuredContent states every fact of its text (Claude Code shows the model only structuredContent)", async () => {
  const a = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
  const b = realpathSync.native(makeRepo({ "processes/b.bpmn": bpmnProcess("b", "b") }));
  const cases: Array<[string, SessionOptions, Record<string, unknown>]> = [
    ["whereami plugin", { kind: "plugin", env: { CLAUDE_PROJECT_DIR: a }, roots: [a] }, {}],
    ["whereami plugin ui", { kind: "plugin", ui: true, env: { DESIGNIQ_ROOT: a } }, { root: a }],
    ["whereami mcpb ui", { kind: "mcpb", ui: true, roots: [a] }, {}],
    ["whereami candidates", { kind: "plugin", roots: [a, b] }, {}],
    ["whereami none", { kind: "plugin" }, {}],
    // a desktop chat: Claude Desktop starts the extension in / (on Windows the drive's root here)
    ["whereami mcpb fixed start", { kind: "mcpb", cwd: "/" }, {}],
  ];
  for (const [label, opts, args] of cases) {
    const s = await open(label, opts);
    const where = await s.call("whereami", args);
    assert.ok(!where.isError, `${label}: whereami answered`);
    assertWhereamiMirrored(label, where);
  }
  const plugin = sessions.find((x) => x.label === "whereami plugin")!;
  const where = (await plugin.call("whereami")).structured as unknown as WhereamiStructured;
  assert.match(where.modelerWidget, /^none in the plugin kind/, "plugin: no widget, in words");
  assert.equal(where.widgets, null, "plugin: no widget facts");
  // the mcpb kind's one widget: its file, its size and its folder, in a line and in structuredContent
  const mcpb = (await sessions.find((x) => x.label === "whereami mcpb ui")!.call("whereami"))
    .structured as unknown as WhereamiStructured;
  const fixture = readFileSync(join(widgetFixture(), LOCAL_WIDGET.file));
  // on Windows the line names what guards the key file there (no mode 0600)
  const guard = widgetKeyGuard(process.platform);
  assert.deepEqual(
    { served: mcpb.widgets?.served, bytes: mcpb.widgets?.bytes, dir: mcpb.widgets?.dir },
    { served: 1, bytes: fixture.length, dir: widgetFixture() },
    "mcpb: the widget's facts",
  );
  assert.equal(
    mcpb.modelerWidget,
    `${LOCAL_WIDGET.file} (every modeler, ${fixture.length} bytes) from ${widgetFixture()}; widget key kept in a ` +
      `file next to the server${guard === undefined ? "" : `; ${guard}`}`,
    "mcpb: the widget in words",
  );
  assert.match(String(where.protocol), /^\d{4}-\d{2}-\d{2}$/, "the negotiated protocol");
  // rule d does not search upward from the desktop app's fixed start folder, and whereami's rule trace says so
  const desk = await sessions.find((x) => x.label === "whereami mcpb fixed start")!.call("whereami");
  const deskWhere = desk.structured as unknown as WhereamiStructured;
  assert.equal(deskWhere.cwdFixedStart, true, "/ is the fixed start folder");
  const skip = `working directory=${deskWhere.cwd} -> skipped: the desktop app's fixed start folder`;
  assert.ok(desk.text.includes(`\n  d working directory: ${skip}\n`), `the rule line: ${desk.text}`);
  assert.deepEqual(
    deskWhere.folder.rules.find((r) => r.id === "d"),
    {
      id: "d",
      name: "working directory",
      input: `working directory=${deskWhere.cwd}`,
      roots: [],
      note: "skipped: the desktop app's fixed start folder",
    },
    "and its structuredContent",
  );
});

test("mcpb kind on the system Node: Claude's program folder is the fixed start folder by its place", async () => {
  // "Use built-in Node.js for MCP" off: Desktop runs the extension on the system Node (here the test's own), whose
  // executable lies outside Claude's program folder, while the working directory is still that folder
  const home = realpathSync.native(homeDir());
  const local = join(home, "AppData", "Local");
  const app = join(local, "AnthropicClaude", "app-1.0.0");
  mkdirSync(app, { recursive: true });
  // a stray designiq.yml in AppData\Local, which the upward search from Claude's program folder would reach
  mkdirSync(join(local, "processes"));
  writeFileSync(join(local, "designiq.yml"), "models: processes\n");
  const s = await open("program folder system node", {
    kind: "mcpb",
    env: { HOME: home, LOCALAPPDATA: local },
    cwd: app,
  });
  const where = await s.call("whereami");
  assertWhereamiMirrored("program folder system node", where);
  const structured = where.structured as unknown as WhereamiStructured;
  assert.equal(structured.cwdFixedStart, true, `Claude's program folder: ${where.text}`);
  assert.ok(where.text.includes(`working directory: ${app} (the desktop app's fixed start folder)\n`), where.text);
  assert.equal(
    structured.folder.rules.find((r) => r.id === "d")?.note,
    "skipped: the desktop app's fixed start folder",
  );
  const start = await s.call("list_models");
  assert.equal(start.structured?.code, "folder/not-found", `the stray designiq.yml does not decide: ${start.text}`);
});

test("the start answer offers the designIQ workspace and the recent folders; whereami shows both", async () => {
  const home = homeDir();
  const state = tempDir("designiq-state-");
  const env = { HOME: home, DESIGNIQ_STATE_DIR: state };
  const stateFile = join(state, "state.json");
  const one = realpathSync.native(makeRepo({ "processes/one.bpmn": bpmnProcess("one", "one") }));
  const two = realpathSync.native(makeRepo({ "processes/two.bpmn": bpmnProcess("two", "two") }));
  const code = await open("recents plugin", { kind: "plugin", env });
  for (const root of [one, two]) {
    const used = await code.call("use_folder", { path: root });
    assert.ok(!used.isError, `use_folder ${root}`);
  }
  const kept = JSON.parse(readFileSync(stateFile, "utf8")) as {
    version: number;
    folders: Array<Record<string, unknown>>;
  };
  assert.equal(kept.version, 1);
  assert.deepEqual(
    kept.folders.map((f) => f.path),
    [two, one],
    "the state file: the folders use_folder used, newest first",
  );
  for (const f of kept.folders) assert.deepEqual(Object.keys(f).sort(), ["lastUsed", "path"], "paths and times only");

  // a desktop chat: no roots, the working directory /, nothing named
  const workspace = join(realpathSync.native(home), "designIQ");
  const desk = await open("recents mcpb", { kind: "mcpb", env, cwd: "/" });
  const start = await desk.call("list_models");
  assert.equal(start.structured?.code, "folder/not-found");
  for (const root of [two, one]) {
    assert.ok(
      start.text.includes(`- a recent designIQ folder ${root}: call use_folder with path "${root}".`),
      "a recent folder",
    );
  }
  assert.ok(
    start.text.includes(
      `- the designIQ workspace ${workspace} (created with its designiq.yml when they say yes): call ` +
        `init_content_repo with path "${workspace}" and confirmed: true once they said yes.`,
    ),
    "the workspace",
  );
  assert.deepEqual(start.structured?.recents, [two, one], "structuredContent: the recent folders");
  assert.deepEqual(start.structured?.workspace, { path: workspace, exists: false, hasConfig: false });
  assert.ok(!existsSync(workspace), "nothing is created before the user's yes");

  const line = (text: string, prefix: string): string =>
    text.split("\n").find((l) => l.startsWith(prefix)) ?? `(no line ${prefix})`;
  const deskWhere = await desk.call("whereami");
  assertWhereamiMirrored("recents mcpb", deskWhere);
  assert.equal(line(deskWhere.text, "designIQ workspace: "), `designIQ workspace: ${workspace} (not created)`);
  // "/" is the root the session starts in; on Windows the child's working directory is its drive's root (D:\\)
  const deskCwd = String(deskWhere.structured?.cwd);
  assert.equal(dirname(deskCwd), deskCwd, "a filesystem root");
  assert.equal(
    line(deskWhere.text, "working directory: "),
    `working directory: ${deskCwd} (the desktop app's fixed start folder)`,
    "mcpb: Desktop starts every extension there",
  );
  assert.equal(deskWhere.structured?.cwdFixedStart, true);
  assert.equal(
    line(deskWhere.text, "recent folders: "),
    `recent folders: 2 (state file ${stateFile}): ${two}, ${one}`,
    "mcpb: the paths, as the start answer lists them",
  );
  assert.deepEqual(
    (deskWhere.structured?.folder as { recents?: unknown }).recents,
    [two, one],
    "structuredContent: the paths",
  );
  const codeWhere = await code.call("whereami");
  assertWhereamiMirrored("recents plugin", codeWhere);
  assert.equal(codeWhere.structured?.cwdFixedStart, false, "plugin: the working directory is the project's");
  assert.equal(
    line(codeWhere.text, "recent folders: "),
    `recent folders: 2 (state file ${stateFile}): ${two}, ${one}`,
    "plugin: the paths",
  );
});

test("whereami: the plugin kind with a client that declares the UI extension says that no modeler can show", async () => {
  const a = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
  const facts = async (label: string, opts: SessionOptions): Promise<WhereamiStructured> => {
    const s = await open(label, opts);
    const answer = await s.call("whereami", { root: a });
    assertWhereamiMirrored(label, answer);
    return answer.structured as unknown as WhereamiStructured;
  };
  // Claude Code declares io.modelcontextprotocol/ui with CLAUDE_CODE_MCP_APPS_HOST=1, and still shows no widget of
  // the plugin kind's server: it registers none
  const plugin = await facts("whereami ui plugin kind", { kind: "plugin", ui: true });
  assert.equal(plugin.uiDeclared, true, "plugin kind, ui: declared");
  assert.equal(
    plugin.mcpApps,
    "the client declares io.modelcontextprotocol/ui, but the plugin kind registers no modeler widgets",
  );
  assert.equal(plugin.modelerWidget, "none in the plugin kind; the Miragon Design desktop extension has it");
  const mcpb = await facts("whereami ui mcpb kind", { kind: "mcpb", ui: true });
  assert.match(mcpb.mcpApps, /^the client declares io\.modelcontextprotocol\/ui, so a modeler can show/);
  const none = await facts("whereami no ui plugin kind", { kind: "plugin" });
  assert.equal(none.mcpApps, "the client does not declare io.modelcontextprotocol/ui");
});

test("a write to a repository outside the client's roots needs `root`, or the user's yes through elicitation", async () => {
  const a = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
  const elsewhere = tempDir("designiq-root-");
  const plain = await open("outside", { kind: "plugin", env: { DESIGNIQ_ROOT: a }, roots: [elsewhere] });
  const read = await plain.call("list_models");
  assert.ok(!read.isError && /outside every folder this client offered/.test(read.text), "a read notes it");
  assert.equal(read.structured?.outsideRoots, true);
  const refused = await plain.call("create_model", { path: "processes/x.bpmn" });
  assert.equal(refused.structured?.code, "folder/outside-roots", "a write without root is refused");
  const withRoot = await plain.call("create_model", { path: "processes/x.bpmn", root: a });
  assert.ok(!withRoot.isError, "with root it goes through");

  const asked: string[] = [];
  const yes = await open("outside yes", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: a },
    roots: [elsewhere],
    elicit: (m) => (asked.push(m), { action: "accept", content: { confirm: true } }),
  });
  const allowed = await yes.call("create_model", { path: "processes/y.bpmn" });
  assert.ok(!allowed.isError, "the user's yes lets the write through");
  assert.ok(asked.length === 1 && asked[0]!.includes(a), "the question names the folder");
  // a decline at once is a host's that showed no form (claude-code#105334): the write needs `root` as without forms
  const unseen = await open("outside unseen", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: a },
    roots: [elsewhere],
    elicit: () => ({ action: "decline" }),
  });
  const notShown = await unseen.call("create_model", { path: "processes/z.bpmn" });
  assert.equal(notShown.structured?.code, "folder/outside-roots", "a form nobody saw is no one's no");
  const no = await open("outside no", {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: a },
    roots: [elsewhere],
    elicit: () => personAnswers({ action: "decline" }),
  });
  const declined = await no.call("create_model", { path: "processes/z.bpmn" });
  assert.equal(declined.structured?.code, "folder/declined", "a person's no is refused");
  assert.ok(!existsSync(join(a, "processes/z.bpmn")), "and nothing is written");
});

test("two conversations on one mcpb process: a pin set in one makes a write without `root` in the other a refusal", async () => {
  // Claude Desktop serves every conversation from one process of the extension: a Code-tab session
  // whose roots name repository a, and a chat that pins repository b with use_folder
  const repo = (name: string): string =>
    realpathSync.native(
      makeRepo({
        [`processes/${name}.bpmn`]: bpmnProcess(name, name),
        [`processes/${name}-notes.md`]: `# Notes ${name}\n\nFirst draft.\n`,
      }),
    );
  const [a, b] = [repo("a"), repo("b")];
  const desk = await open("mcpb two conversations", { kind: "mcpb", ui: true, roots: [a] });
  const files = (): string => [a, b].map((r) => JSON.stringify(readdirSync(join(r, "processes")).sort())).join(" ");

  // conversation 1 works in a, and opens a modeler there
  const listed = await desk.call("list_models");
  assert.equal(listed.structured?.root, a, "conversation 1: the roots name a");
  const opened = await desk.call("open_modeler", { path: "processes/a.bpmn" });
  const idA = opened.meta?.["designiq/repo"];
  assert.equal(idA, rootIdOf(a), "conversation 1: the modeler is bound to a");
  const early = await desk.call("edit_text", {
    path: "processes/a-notes.md",
    find: "First draft.",
    replace: "Draft 2.",
  });
  assert.ok(!early.isError, "conversation 1: a write without root while the process knows one folder");

  // conversation 2 pins b
  const pinned = await desk.call("use_folder", { path: b });
  assert.equal(pinned.structured?.root, b, "conversation 2: use_folder pins b");

  // conversation 1 writes without root: refused, whatever the tool, and nothing is written anywhere
  const before = files();
  const notesA = readFileSync(join(a, "processes/a-notes.md"), "utf8");
  const writes: Array<[string, Record<string, unknown>]> = [
    ["create_model", { path: "processes/c.owm" }],
    ["edit_text", { path: "processes/a-notes.md", find: "Draft 2.", replace: "Draft 3." }],
    ["edit_model", { path: "processes/a.bpmn", ops: [{ op: "set", id: "Task_1", set: { name: "Check it" } }] }],
    ["layout_model", { path: "processes/a.bpmn", mode: "tidy" }],
  ];
  for (const [tool, args] of writes) {
    const refused = await desk.call(tool, args);
    assert.equal(refused.structured?.code, "folder/root-required", `conversation 1 ${tool} without root: refused`);
    assert.match(refused.text, /`root`/, `conversation 1 ${tool} without root: names the argument`);
  }
  assert.equal(files(), before, "the refused writes created nothing in a or b");
  assert.equal(readFileSync(join(a, "processes/a-notes.md"), "utf8"), notesA, "the refused edit left a's file alone");

  // a read without root follows the pin and says which folder it read
  const read = await desk.call("list_models");
  assert.equal(read.structured?.root, b, "a read without root follows the pin");
  assert.ok(read.text.includes(b), "the read names the folder it read");

  // the modeler conversation 1 opened before the pin keeps saving into a
  const model = await desk.app<{ content: string; baseVersion: string; repo: string }>("get_model_content", {
    repo: idA,
    path: "processes/a.bpmn",
  });
  const saved = await desk.app<{ ok: boolean }>("save_model_content", {
    repo: idA,
    path: "processes/a.bpmn",
    content: model.content.replace('name="Check order"', 'name="Check the order"'),
    baseVersion: model.baseVersion,
  });
  assert.equal(saved.ok, true, "the modeler bound to a saves after the pin");
  assert.match(readFileSync(join(a, "processes/a.bpmn"), "utf8"), /name="Check the order"/, "into a");

  // with root each conversation writes into its own folder
  const own1 = await desk.call("edit_text", {
    path: "processes/a-notes.md",
    find: "Draft 2.",
    replace: "Draft 3.",
    root: a,
  });
  assert.ok(!own1.isError, "conversation 1 with root a: written");
  const own2 = await desk.call("create_model", { path: "processes/d.owm", root: b });
  assert.ok(!own2.isError, "conversation 2 with root b: written");
  assert.ok(existsSync(join(b, "processes/d.owm")) && !existsSync(join(a, "processes/d.owm")), "each in its folder");

  // the plugin kind serves one conversation per process: there a pin moves its writes
  // (within the client's roots: a pin outside them needs root for a write, folder.test.ts)
  const code = await open("plugin one conversation", { kind: "plugin", roots: [a, b] });
  await code.call("use_folder", { path: b });
  const moved = await code.call("create_model", { path: "processes/e.owm" });
  assert.ok(!moved.isError, "plugin: after a pin a write without root goes to the pinned folder");
  assert.ok(existsSync(join(b, "processes/e.owm")), "plugin: into b");
});

test("init_content_repo writes designiq.yml and .gitignore only after the user agreed, never over one", async () => {
  const home = homeDir();
  const project = tempDir("designiq-init-");
  const other = tempDir("designiq-init-other-");
  const s = await open("init", { kind: "plugin", env: { HOME: home, CLAUDE_PROJECT_DIR: project } });
  const unconfirmed = await s.call("init_content_repo", { path: project });
  assert.equal(unconfirmed.structured?.code, "init/unconfirmed", "no elicitation, no confirmed: refused");
  assert.ok(!existsSync(join(project, "designiq.yml")), "nothing written");
  const notNamed = await s.call("init_content_repo", { path: other, confirmed: true });
  assert.equal(notNamed.structured?.code, "init/not-named", "a folder the client did not name: refused");
  const badModels = await s.call("init_content_repo", { path: project, models: "../up", confirmed: true });
  assert.equal(badModels.structured?.code, "init/models-folder", "a models folder outside: refused");
  const atHome = await s.call("init_content_repo", { path: home, confirmed: true });
  assert.equal(atHome.structured?.code, "init/refused-folder", "the home folder: refused");
  writeFileSync(join(project, ".gitignore"), "node_modules\n");
  const created = await s.call("init_content_repo", { path: project, confirmed: true });
  assert.ok(!created.isError, "confirmed on the project folder: created");
  assert.match(disk(project, "designiq.yml"), /^models: processes$/m, "designiq.yml names the models folder");
  assert.equal(
    disk(project, ".gitignore"),
    "node_modules\n# designIQ: lock and temporary files of a save\n.*.designiq-lock\n.designiq-*.tmp\n",
  );
  assert.equal(created.structured?.gitignore, "updated");
  const twice = await s.call("init_content_repo", { path: project, confirmed: true });
  assert.equal(twice.structured?.code, "init/exists", "never over an existing designiq.yml");
  // "~" stands for the server's home folder, in init_content_repo and use_folder alike
  const inHome = join(home, "projects", "shop");
  mkdirSync(inHome, { recursive: true });
  const tilde = await open("init tilde", { kind: "plugin", env: { HOME: home, CLAUDE_PROJECT_DIR: inHome } });
  const viaTilde = await tilde.call("init_content_repo", { path: "~/projects/shop", confirmed: true });
  assert.ok(!viaTilde.isError, `init_content_repo takes "~/" (${String(viaTilde.structured?.code ?? "")})`);
  assert.equal(viaTilde.structured?.root, realpathSync.native(inHome));
  const used = await tilde.call("use_folder", { path: "~/projects/shop" });
  assert.equal(used.structured?.root, realpathSync.native(inHome), 'use_folder takes "~/"');
  const listedHere = await tilde.call("list_models", { root: "$HOME/projects/shop" });
  assert.equal(listedHere.structured?.root, realpathSync.native(inHome), 'root takes "$HOME/"');
  const atTilde = await tilde.call("init_content_repo", { path: "~", confirmed: true });
  assert.equal(atTilde.structured?.code, "init/refused-folder", '"~" is the home folder: refused');
  const listed = await s.call("list_models", { root: project });
  assert.equal((listed.structured?.models as unknown[]).length, 0, "the new repository opens");

  const accepted = tempDir("designiq-init-yes-");
  const asked: string[] = [];
  const yes = await open("init yes", {
    kind: "plugin",
    env: { HOME: home },
    elicit: (m) => (asked.push(m), { action: "accept", content: { confirm: true } }),
  });
  const viaElicit = await yes.call("init_content_repo", { path: accepted, models: "." });
  assert.ok(!viaElicit.isError, "elicitation accepted: created");
  assert.match(disk(accepted, "designiq.yml"), /^models: \.$/m);
  assert.equal(
    disk(accepted, ".gitignore"),
    "# designIQ: lock and temporary files of a save\n.*.designiq-lock\n.designiq-*.tmp\n",
  );
  assert.ok(asked[0]?.includes(realpathSync.native(accepted)), "the question names the folder");
  const declinedDir = tempDir("designiq-init-no-");
  const no = await open("init no", {
    kind: "plugin",
    env: { HOME: home, CLAUDE_PROJECT_DIR: declinedDir },
    elicit: () => personAnswers({ action: "decline" }),
  });
  const declined = await no.call("init_content_repo", { path: declinedDir, confirmed: true });
  assert.equal(declined.structured?.code, "init/declined", "a person declined the form: refused, confirmed or not");
  assert.ok(!existsSync(join(declinedDir, "designiq.yml")), "nothing written");
  // the Desktop Code tab and the VS Code extension decline at once without showing anything (claude-code#105334)
  const codeTab = await open("init declined at once", {
    kind: "plugin",
    env: { HOME: home, CLAUDE_PROJECT_DIR: declinedDir },
    elicit: () => ({ action: "decline" }),
  });
  const counted = await codeTab.call("init_content_repo", { path: declinedDir, confirmed: true });
  assert.ok(!counted.isError, "a form nobody saw: the user's yes in the chat counts");
  assert.equal(counted.structured?.confirmedBy, "chat");
  assert.ok(existsSync(join(declinedDir, "designiq.yml")), "written");
});

test('init_content_repo makes the missing designIQ workspace after the user\'s yes, models ".", in a chat without folders', async () => {
  const home = homeDir();
  const state = tempDir("designiq-state-");
  const workspace = join(realpathSync.native(home), "designIQ");
  // Claude Desktop's chat: the mcpb kind, no roots, no forms, the working directory /
  const chat = await open("workspace chat", {
    kind: "mcpb",
    ui: true,
    env: { HOME: home, DESIGNIQ_STATE_DIR: state },
    cwd: "/",
  });
  const start = await chat.call("create_model", { path: "auftragsannahme.bpmn" });
  assert.equal(start.structured?.code, "folder/not-found");
  assert.ok(start.text.includes(`init_content_repo with path "${workspace}" and confirmed: true`), "the offer");

  const unconfirmed = await chat.call("init_content_repo", { path: "~/designIQ" });
  assert.equal(unconfirmed.structured?.code, "init/unconfirmed", "no yes yet");
  assert.ok(
    unconfirmed.text.includes(
      `whether designIQ may create the folder ${workspace} with designiq.yml (models folder ".")`,
    ),
    "the question names the folder it creates",
  );
  assert.ok(!existsSync(workspace), "no folder before the yes");
  const elsewhere = await chat.call("init_content_repo", { path: "~/elsewhere", confirmed: true });
  assert.equal(elsewhere.structured?.code, "init/not-found", "no other folder is created");
  assert.ok(elsewhere.text.includes(`creates no folder but the designIQ workspace ${workspace}`), elsewhere.text);
  assert.ok(!existsSync(join(home, "elsewhere")));

  const created = await chat.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.ok(!created.isError, `init_content_repo answered (${String(created.structured?.code ?? "")})`);
  assert.ok(
    created.text.startsWith(`Created the designIQ workspace ${workspace} with designiq.yml (models folder ".").`),
    created.text,
  );
  assert.deepEqual(
    [
      created.structured?.root,
      created.structured?.models,
      created.structured?.createdFolder,
      created.structured?.workspace,
    ],
    [workspace, ".", true, true],
    "structuredContent: the folder, its models folder, made now, the workspace",
  );
  assert.match(disk(workspace, "designiq.yml"), /^models: \.$/m, "models: .");
  assert.ok(existsSync(join(workspace, ".gitignore")), ".gitignore");
  const kept = JSON.parse(readFileSync(join(state, "state.json"), "utf8")) as { folders: Array<{ path: string }> };
  assert.deepEqual(
    kept.folders.map((f) => f.path),
    [workspace],
    "the workspace is a recent folder",
  );
  const model = await chat.call("create_model", { path: "auftragsannahme.bpmn", root: workspace });
  assert.ok(!model.isError, `create_model in the workspace (${String(model.structured?.code ?? "")})`);
  assert.ok(existsSync(join(workspace, "auftragsannahme.bpmn")), "the model, in the models folder .");
  assert.deepEqual(readdirSync(home), ["designIQ"], "nothing else written in the home folder");
  const again = await chat.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(again.structured?.code, "init/exists", "never over its designiq.yml");

  // a home folder below Documents: no workspace, and init says why (by its own path, as a home folder's
  // is: the temp folder may lie behind a link, as macOS's /var does)
  const documents = join(realpathSync.native(homeDir()), "Documents");
  mkdirSync(documents);
  const synced = await open("workspace refused", { kind: "mcpb", env: { HOME: documents }, cwd: "/" });
  const refused = await synced.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(refused.structured?.code, "init/not-found");
  assert.ok(
    refused.text.includes(
      `and designIQ sets up no workspace there: it lies in ${realpathSync.native(documents)}, a folder`,
    ),
    refused.text,
  );
  assert.ok(!existsSync(join(documents, "designIQ")));
});

test("rule e: a new mcpb process uses the only recent folder without asking; the plugin kind never does", async () => {
  const home = homeDir();
  const state = tempDir("designiq-state-");
  const env = { HOME: home, DESIGNIQ_STATE_DIR: state };
  const workspace = join(realpathSync.native(home), "designIQ");
  const first = await open("rule e first chat", { kind: "mcpb", env, cwd: "/" });
  const made = await first.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(made.isError, false, "the workspace is made");
  const model = await first.call("create_model", { path: "auftragsannahme.bpmn" });
  assert.ok(!model.isError, `the same chat, without root (${String(model.structured?.code ?? "")})`);
  assert.equal(model.structured?.root, workspace, "the workspace, the only recent folder");
  await first.close();

  // a new conversation in a new process: no folder named, one recent folder
  const next = await open("rule e next chat", { kind: "mcpb", env, cwd: "/" });
  const listed = await next.call("list_models");
  assert.ok(!listed.isError, `list_models without use_folder (${String(listed.structured?.code ?? "")})`);
  assert.equal(listed.structured?.root, workspace, "every result names its folder");
  assert.deepEqual(
    (listed.structured?.models as Array<{ path: string }>).map((m) => m.path),
    ["auftragsannahme.bpmn"],
  );
  const where = await next.call("whereami");
  assertWhereamiMirrored("rule e next chat", where);
  assert.match(where.text, /^folder of this call: .*, via e\)$/m, "whereami: via e");
  assert.ok(where.text.includes(`\ndetection: rule e chose ${workspace}\n`), "whereami: the rule");
  assert.ok(
    where.text.includes(`\n  e the only recent folder: 1 recent folder with a designiq.yml -> ${workspace}\n`),
    "whereami: rule e's line",
  );

  // a client that offers roots names its folders itself: no rule e
  const project = realpathSync.native(tempDir("designiq-project-"));
  const tab = await open("rule e roots", { kind: "mcpb", env, roots: [project], cwd: "/" });
  assert.equal((await tab.call("list_models")).structured?.code, "folder/not-found", "roots: the start answer");

  // the plugin kind: never; a Code project without designiq.yml is offered first
  const code = await open("rule e plugin", { kind: "plugin", env: { ...env, CLAUDE_PROJECT_DIR: project } });
  const start = await code.call("list_models");
  assert.equal(start.structured?.code, "folder/not-found", "plugin: the start answer");
  assert.equal((start.structured?.searched as unknown[]).length, 4, "plugin: rules a to d, no rule e");
  const options = start.text.slice(start.text.indexOf("Ask the user which they want:\n")).split("\n").slice(1);
  assert.ok(
    options[0]?.startsWith(
      `- designIQ set up in ${project} (the project folder of this session): call init_content_repo`,
    ),
    `plugin: the project first (${options[0] ?? ""})`,
  );
  assert.equal(
    options[1],
    `- the designIQ workspace ${workspace}: call use_folder with path "${workspace}".`,
    "then the workspace, a content repository by now",
  );
});

test("every result of a folder names it, and a folder rule e chose says that none was named: writes and refusals too", async () => {
  const env = { HOME: homeDir(), DESIGNIQ_STATE_DIR: tempDir("designiq-state-") };
  const recent = realpathSync.native(exampleCopy("recent"));
  const named = realpathSync.native(exampleCopy("named"));
  // an earlier chat used `recent`: the only recent folder
  const earlier = await open("folder named earlier chat", { kind: "mcpb", env, cwd: "/" });
  assert.equal((await earlier.call("list_models", { root: recent })).isError, false, "the earlier chat");
  await earlier.close();

  const calls = (path: string): Array<[string, Record<string, unknown>]> => [
    ["list_models", {}],
    ["validate", { path: BPMN }],
    ["get_outline", { path: STORM }],
    [
      "edit_text",
      { path: STORM, find: "readmodel Order Status [620, 120]", replace: "readmodel Order Status [640, 120]" },
    ],
    [
      "edit_model",
      { path: BPMN, ops: [{ op: "set", id: "Task_validate_order", set: { name: "Validate the order" } }] },
    ],
    ["layout_model", { path: BPMN, mode: "tidy" }],
    ["create_model", { path }],
    ["open_modeler", { path: BPMN }],
    ["simulate_decision", { path: DMN, given: {} }],
    ["analyze_decision", { path: DMN }],
    ["run_decision_tests", { path: DMN }],
    // refusals inside the folder: the store's, and edit_text's own
    ["get_outline", { path: "processes/missing.bpmn" }],
    ["edit_text", { path: STORM, find: "no such line anywhere", replace: "x" }],
  ];
  const check = async (s: Session, root: string, chosen: boolean, extra: Record<string, unknown>): Promise<void> => {
    for (const [tool, args] of calls(chosen ? "processes/chosen.owm" : "processes/named.owm")) {
      const label = `${s.label} ${tool}${args.path === "processes/missing.bpmn" || args.find === "no such line anywhere" ? " (refused)" : ""}`;
      const answer = await s.call(tool, { ...args, ...extra });
      assert.ok(!String(answer.structured?.code ?? "").startsWith("folder/"), `${label}: a folder was found`);
      if (/_decision/.test(tool)) {
        // the decision tools answer the Live Host's JSON, which the decision modeler reads
        const json = JSON.parse(answer.text) as { root?: string; via?: string };
        assert.equal(json.root, root, `${label}: the JSON names the folder`);
        assert.equal(json.via, chosen ? "e" : undefined, `${label}: and how it was chosen`);
      } else {
        const line = chosen
          ? `Folder: ${root} (the only recent designIQ folder, as none was named; pass \`root\` for another)`
          : `Folder: ${root}`;
        const head = ["list_models", "validate", "create_model"].includes(tool);
        assert.ok(
          head && !chosen ? answer.text.includes(root) : answer.text.split("\n").includes(line),
          `${label}: the text names the folder (${answer.text.split("\n").at(-1) ?? ""})`,
        );
        if (!chosen) assert.ok(!answer.text.includes("the only recent designIQ folder"), `${label}: named`);
      }
      assert.equal(answer.structured?.root, root, `${label}: structuredContent names the folder`);
      assert.equal(answer.structured?.via, chosen ? "e" : undefined, `${label}: structuredContent says how`);
    }
  };
  // a new chat names no folder: rule e
  const chat = await open("folder named rule e", { kind: "mcpb", ui: true, env, cwd: "/" });
  await check(chat, recent, true, {});
  // a folder the call names: the same results, without the words of rule e
  const code = await open("folder named root", { kind: "plugin", env });
  await check(code, named, false, { root: named });
});

test("rule e: after init_content_repo makes the workspace, a write without root lands in neither folder", async () => {
  const home = homeDir();
  const env = { HOME: home, DESIGNIQ_STATE_DIR: tempDir("designiq-state-") };
  const workspace = join(realpathSync.native(home), "designIQ");
  const project = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
  const earlier = await open("rule e init earlier chat", { kind: "mcpb", env, cwd: "/" });
  assert.equal((await earlier.call("list_models", { root: project })).isError, false, "the earlier chat");
  await earlier.close();

  // a desktop chat: rule e chose the project, then the user asks for the workspace
  const chat = await open("rule e init chat", { kind: "mcpb", env, cwd: "/" });
  assert.equal((await chat.call("list_models")).structured?.via, "e", "rule e chose the project");
  const made = await chat.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(made.isError, false, "the workspace is made");
  const before = readdirSync(join(project, "processes"));
  // a path both folders take: the project's models folder is processes, the workspace's "."
  const path = "processes/auftragsannahme.bpmn";
  const model = await chat.call("create_model", { path });
  assert.equal(model.isError, true, `two recent folders: refused (${String(model.structured?.root ?? "")})`);
  assert.equal(model.structured?.code, "folder/not-found", "the start answer names both");
  assert.deepEqual(model.structured?.recents, [workspace, project]);
  assert.deepEqual(readdirSync(join(project, "processes")), before, "nothing written in the project");
  assert.ok(!existsSync(join(workspace, path)), "nor in the workspace");
  const named = await chat.call("create_model", { path, root: workspace });
  assert.equal(named.isError, false, "with root: written");
  assert.ok(existsSync(join(workspace, path)), "into the workspace");
});

test("init_content_repo judges the designIQ workspace where ~/designIQ leads; a yes in the chat counts for it alone", async () => {
  // ~/designIQ links into Documents: no workspace there
  const home = homeDir();
  const documents = join(realpathSync.native(home), "Documents", "designIQ");
  mkdirSync(documents, { recursive: true });
  symlinkSync(documents, join(home, "designIQ"), "junction");
  const chat = await open("linked workspace", { kind: "mcpb", env: { HOME: home }, cwd: "/" });
  const refused = await chat.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(refused.structured?.code, "init/not-named", "a yes in the chat does not count there");
  assert.ok(!existsSync(join(documents, "designiq.yml")), "nothing written below Documents");

  // ~/designIQ links to a broad folder: a yes in the chat counts for that folder, not for one below it
  const other = homeDir();
  const projects = join(realpathSync.native(other), "projects");
  mkdirSync(join(projects, "client-x"), { recursive: true });
  symlinkSync(projects, join(other, "designIQ"), "junction");
  const broad = await open("broad workspace", { kind: "mcpb", env: { HOME: other }, cwd: "/" });
  const below = await broad.call("init_content_repo", { path: "~/projects/client-x", confirmed: true });
  assert.equal(below.structured?.code, "init/not-named", "below the workspace: refused");
  assert.ok(!existsSync(join(projects, "client-x", "designiq.yml")), "nothing written below it");
});

// ── protocol hygiene ────────────────────────────────────────────────────────

test("schema errors do not echo the arguments", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const secret = canary();
  const enumError = await s.call("list_models", { notation: secret });
  assert.ok(enumError.isError && !enumError.raw.includes(secret), "list_models: an unknown notation");
  const lintError = await s.call("save_model_content", {
    repo: contentId,
    path: BPMN,
    content: "x",
    baseVersion: "y",
    lint: secret,
  });
  assert.ok(lintError.isError && !lintError.raw.includes(secret), "save_model_content: an unknown lint");
  const typeError = await s.call("validate", { path: 42 });
  assert.ok(typeError.isError, "validate: a path of the wrong type");
});

test("stdout carries the MCP protocol only, also while @designiq/decisions loads", async () => {
  const home = homeDir();
  // a bare environment, as a client starts the server; on Windows os.homedir() reads USERPROFILE, and Node needs
  // SystemRoot there
  const windows = process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot };
  const child = spawn(process.execPath, [SERVER, "--kind", "plugin", "--root", content], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      USERPROFILE: home,
      DESIGNIQ_STATE_DIR: tempDir("designiq-state-"),
      ...windows,
    },
    cwd: tempDir("designiq-cwd-"),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (d: Buffer) => (stdout += String(d)));
  child.stderr.on("data", () => undefined);
  const send = (m: object): void => {
    child.stdin.write(`${JSON.stringify(m)}\n`);
  };
  const answered = (id: number): Promise<void> =>
    new Promise((done, fail) => {
      const timer = setInterval(() => {
        if (stdout.split("\n").some((l) => l.includes(`"id":${id}`))) {
          clearInterval(timer);
          clearTimeout(deadline); // a pending deadline would keep the file's process alive a minute
          done();
        }
      }, 50);
      const deadline = setTimeout(() => (clearInterval(timer), fail(new Error(`no answer to request ${id}`))), 60_000);
    });
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
  });
  await answered(1);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  // a DMN edit's dry run runs the decision's stored cases before and after it (PR 10), through @designiq/decisions
  const raise = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "edit_model", arguments: { path: DMN, ops: raise, dryRun: true } },
  });
  await answered(3);
  assert.match(stdout, /dmn-edit\/tests-would-fail/, "the DMN dry run: refused, a case turns red");
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "validate", arguments: {} } });
  await answered(4);
  child.stdin.end();
  await new Promise((done) => child.once("exit", done));
  const lines = stdout.split("\n").filter((l) => l !== "");
  assert.ok(lines.length >= 4, "four answers");
  for (const [i, line] of lines.entries()) {
    let parsed: { jsonrpc?: unknown } | undefined;
    try {
      parsed = JSON.parse(line) as { jsonrpc?: unknown };
    } catch {
      parsed = undefined;
    }
    assert.equal(parsed?.jsonrpc, "2.0", `stdout line ${i + 1} is a JSON-RPC message`);
  }
  for (const c of [canaries.bpmn, canaries.dmn, canaries.tests])
    assert.ok(!holdsCanary(stdout, c), "the answers hold no canary, whole or in part");
});

test("the server instructions name the tools each kind has and keep Claude's own tools off model files", async () => {
  // per kind: the mcpb kind's text also names modeler_state, which only that kind registers
  for (const [kind, instructions] of [
    ["mcpb ui", INSTRUCTIONS_WITH_MODELERS],
    ["plugin ui=false", INSTRUCTIONS],
  ] as const) {
    const s = sessions.find((x) => x.label === kind)!;
    assert.equal(s.client.getInstructions(), instructions, `${kind}: the client receives its constant`);
    const { tools } = await s.client.listTools();
    const registered = new Set(tools.map((t) => t.name));
    const named = [...instructions.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!).filter((n) => !ARGUMENT_NAMES.has(n));
    for (const name of named) {
      assert.ok(registered.has(name), `${kind}: the instructions name ${name}, which exists there`);
      assert.ok(
        !(APP_ONLY as readonly string[]).includes(name),
        `${kind}: the instructions never name the app-only ${name}`,
      );
    }
    for (const tool of MODEL_VISIBLE) {
      assert.ok(named.includes(tool), `${kind}: the instructions name ${tool}`);
    }
    // against tools/list itself: every tool the model sees is one the instructions name
    const visible = tools.filter(
      (t) => !((t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? []).includes("app"),
    );
    for (const t of visible) assert.ok(named.includes(t.name), `${kind}: the instructions name ${t.name}`);
    assert.match(
      instructions,
      /Never use your own Read, Edit, Write, Grep or Bash/,
      `${kind}: the sentence on Claude's own tools`,
    );
    assert.match(instructions, /\.tests\.yaml/, `${kind}: it covers a decision's test file too`);
  }
});

test("the mcpb instructions and the open line tell Claude to call modeler_state", async () => {
  const paragraph =
    'An open result names its modeler on a line "Modeler id: mdl-…" when designIQ could record it. The user can ' +
    "open other models, of any notation, in a modeler after you opened one, and after a chat reload a modeler " +
    "shows the model it showed last, so an open result in this conversation may name another model than the " +
    "modeler shows. Before " +
    'you read, change or discuss the model the user has open ("this model", "the model in the modeler"), call ' +
    "`modeler_state` with the ids from this conversation's open results and work on the model it says the " +
    "modeler shows. When the open result of the model the user has open names no modeler id, work on the path " +
    "and folder that result names. Call it without ids only when this conversation opened no model: it then " +
    "lists the modelers whose model changed most recently on this computer, from any conversation, so when more " +
    "than one could be meant, ask the user which, unless the user named the model. Never take another " +
    "conversation's modeler for one this conversation opened.";
  assert.ok(INSTRUCTIONS_WITH_MODELERS.split("\n\n").includes(paragraph), "mcpb: the paragraph on modeler_state");
  assert.match(
    INSTRUCTIONS_WITH_MODELERS,
    /you get one line back, which says whether a modeler can show here and, when designIQ could record it, names the modeler's id; if the user sees none, say so\./,
    "mcpb: the open's answer names the modeler's id",
  );
  // the plugin kind shows no modeler: its text stays as it was, without the tool or the id
  assert.doesNotMatch(INSTRUCTIONS, /modeler_state|Modeler id|modeler's id/, "plugin: no modeler_state");
  assert.match(
    INSTRUCTIONS,
    /you get one line back, which says whether a modeler can show here; if the user sees none, say so\./,
    "plugin: the open sentence as before",
  );
  assert.equal(
    INSTRUCTIONS_WITH_MODELERS.replace(`\n\n${paragraph}`, "").replace(
      " and, when designIQ could record it, names the modeler's id",
      "",
    ),
    INSTRUCTIONS,
    "mcpb: the plugin text plus the paragraph and the id",
  );
  assert.equal(
    MODELER_NOTE,
    "The user can open other models in this modeler, so before you work on the model they have open, call " +
      "modeler_state with this id.",
  );
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const opened = await s.call("open_modeler", { path: BPMN });
  const id = String(opened.structured?.modelerId);
  assert.equal(opened.text.split("\n").at(-1), `Modeler id: ${id}. ${MODELER_NOTE}`, "the open's last line");
  const state = await s.call("modeler_state", { ids: [id] });
  assert.equal(state.isError, false, "modeler_state answers the id the open named");
  assert.ok(state.text.startsWith(`${id} (BPMN 2.0) `), "a line on that modeler");
});

test("the plugin's skill names every tool the plugin kind registers and no other; the guard names none other", async () => {
  const s = sessions.find((x) => x.label === "plugin ui=false")!;
  const registered = new Set((await s.client.listTools()).tools.map((t) => t.name));
  const skill = readFileSync(join(PLUGIN, "skills/designiq-local/SKILL.md"), "utf8");
  // a backticked span that starts with a snake_case word names a tool (`get_outline`, `edit_text {path, ...}`)
  const named = new Set([...skill.matchAll(/`([a-z]+(?:_[a-z]+)+)\b/g)].map((m) => m[1]!));
  assert.ok(named.size > 10, "the skill names the tools");
  for (const name of named) assert.ok(registered.has(name), `the skill names ${name}, which the plugin kind has`);
  // the plugin kind registers the model-visible tools only: the skill must teach every one of them
  for (const name of registered) assert.ok(new RegExp(`\`${name}\\b`).test(skill), `the skill names ${name}`);
  const prefix = /`mcp__plugin_design-iq-local_designiq-local__([a-z_]+)/g;
  for (const [, name] of skill.matchAll(prefix)) {
    assert.ok(registered.has(name!), `the skill's full name of ${name}`);
  }
  const run = spawnSync(process.execPath, [join(PLUGIN, "hooks/guard.mjs"), "--tables"], { encoding: "utf8" });
  assert.equal(run.status, 0, "guard --tables answered");
  const tables = JSON.parse(run.stdout) as { notations: Record<string, { openTool?: string }> };
  for (const [notation, { openTool }] of Object.entries(tables.notations)) {
    if (openTool !== undefined) assert.ok(registered.has(openTool), `the guard's ${notation} modeler ${openTool}`);
  }
});

test(
  "the real widget from apps/web/dist is served with the boot in place",
  { skip: !existsSync(join(WEB_DIST, LOCAL_WIDGET.file)) },
  async () => {
    const s = await open("mcpb real widgets", {
      kind: "mcpb",
      ui: true,
      widgets: WEB_DIST,
      env: { DESIGNIQ_ROOT: content },
    });
    assert.equal(s.resources.size, 1, "the one real widget");
    for (const html of s.resources.values()) {
      assert.ok(html.includes("<title>designIQ modeler</title>"), "designIQ local's one widget");
      assert.ok(Buffer.byteLength(html) < LOCAL_WIDGET.budget, "below its budget");
    }
    for (const [uri, html] of s.resources) {
      assert.ok(!html.includes('"__DESIGNIQ_BOOT__"'), `${uri}: the marker is replaced`);
      const boot = /"\{\\"readonly\\":false,\\"local\\":true,\\"widgetKey\\":\\"([0-9a-f]{64})\\"\}"/.exec(html);
      assert.equal(boot?.[1], s.key, `${uri}: the local boot, without publicUrl, in place of the marker`);
    }
    const read = await s.app<Record<string, unknown>>("get_model_content", { path: BPMN });
    assert.equal(read.repo, contentId, "the real widgets' key opens the app-only tools");
  },
);

test("a modeler's state and its move answer paths and ids only, never a file's text or the key", async () => {
  const s = sessions.find((x) => x.label === "mcpb ui")!;
  const opened = await s.call("open_event_storming_modeler", { path: STORM });
  const modeler = String(opened.structured?.modelerId);
  const state = await s.app<Record<string, unknown>>("widget_modeler_state", { modeler });
  assert.deepEqual(
    Object.keys(state).sort(),
    ["back", "known", "modeler", "notation", "opened", "repo", "root", "shows"],
    "WidgetModelerStateWire",
  );
  const moved = await s.app<Record<string, unknown>>("widget_modeler_moved", {
    modeler,
    notation: "event-storming",
    repo: contentId,
    path: STORM,
    via: "shown",
  });
  assert.deepEqual(
    moved,
    { ...state, shows: STORM, back: [] },
    "the first landing: what it opened, nothing to go back to",
  );
});

// ── the sweep ───────────────────────────────────────────────────────────────

test("no model-visible result or stderr line carries file syntax, a canary or the widget key", () => {
  assert.ok(recorded.filter((r) => r.visible).length > 50, "the sweep has results to look at");
  assert.ok(keys.size > 0, "the sweep knows the keys");
  const brackets = FILE_SYNTAX.filter((n) => n instanceof RegExp);
  assert.deepEqual(
    leaks(
      recorded,
      FILE_SYNTAX.filter((n) => !(n instanceof RegExp)),
    ),
    [],
    "file syntax in a model-visible result",
  );
  // the DMN tools answer JSON, whose number arrays ("boundaries":[0,3]) are no coordinates
  const notDmn = recorded.filter((r) => !/ (simulate_decision|analyze_decision|run_decision_tests)\(/.test(r.where));
  assert.deepEqual(leaks(notDmn, brackets), [], "coordinate brackets in a model-visible result");
  const secrets = [...Object.values(canaries), ...keys];
  assert.deepEqual(leaks(recorded, secrets), [], "a canary or the key in a model-visible result");
  const keyInApp = recorded.filter((r) => !r.visible && [...keys].some((k) => r.text.includes(k))).map((r) => r.where);
  assert.deepEqual(keyInApp, [], "the key in an app-only result");
  // a modeler's state and its moves are app-only, yet paths and ids only: no canary either
  const modelerAnswers = recorded.filter((r) => !r.visible && / widget_modeler_(state|moved)\(/.test(r.where));
  for (const tool of ["widget_modeler_state", "widget_modeler_moved"]) {
    assert.ok(
      modelerAnswers.some((r) => r.where.includes(` ${tool}(`)),
      `the sweep has answers of ${tool}`,
    );
  }
  assert.deepEqual(leaks(modelerAnswers, secrets, true), [], "a canary or the key in a modeler's state or move");
  for (const s of sessions) {
    const bad = s.stderr.filter((line) => secrets.some((x) => line.includes(x)) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, `${s.label}: stderr carries a canary, the key or a stack`);
  }
});
