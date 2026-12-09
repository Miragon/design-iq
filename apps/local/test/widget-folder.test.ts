/**
 * The modeler's "Open…" tree on the server side (src/mcp/app-tools.ts,
 * docs/local-designiq-design.md#app-only-tools): widget_list_folder over stdio,
 * app-only behind the widget key in the mcpb kind and absent in the plugin kind.
 * One folder per call, the models folder when the call names none: the folders in
 * it that hold models, each with the models below it, then its own models with
 * their paths, notations and names, never a file's text. A folder is gated as
 * list_models' folder is, and a hidden or node_modules folder is never listed.
 * Part of test:portable: it holds on Windows.
 *
 * A failing assertion names the case, never a canary or the key.
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { listWidgetFolder } from "../src/application/models.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";
import { FILE_SYNTAX, leaks, type Recorded, Session, type SessionOptions } from "./mcp-session.ts";

const TOOL = "widget_list_folder";

const recorded: Recorded[] = [];
const sessions: Session[] = [];
const hidden = { map: canary(), secret: canary() };
let repo = "";
let repoId = "";
let desk: Session;

const map = (title: string, extra = ""): string => `title ${title}\ncomponent Cup [0.5, 0.5]\n${extra}`;

async function open(label: string, opts: SessionOptions): Promise<Session> {
  const s = await Session.open(label, recorded, opts);
  sessions.push(s);
  return s;
}

interface Folder {
  repo: string;
  root: string;
  folder: string;
  folders: Array<{ path: string; models: number }>;
  models: Array<{ path: string; notation: string; name: string | null }>;
  moreFolders: number;
  more: number;
}

const parse = (text: string): Folder => JSON.parse(text) as Folder;

before(async () => {
  repo = makeRepo({
    "processes/order.bpmn": bpmnProcess("order", "Order"),
    "processes/notes.md": "# Release notes\n",
    "processes/tea.owm": map("Tea shop", `// ${hidden.map}\n`),
    "processes/sales/a.owm": map("Sales map"),
    "processes/sales/b/c.storm": "event Order Placed [620, 300]\n",
    "processes/sales/b/d.md": "# Sales notes\n",
    "processes/support/x.owm": map("Support map"),
    "processes/empty/readme.txt": "no model here\n",
    "processes/.hidden/secret.owm": map("Secret", `// ${hidden.secret}\n`),
    "processes/node_modules/dep/n.owm": map("A dependency"),
    "processes/sales/.cache/s.owm": map("Cached"),
    "outside.owm": map("Outside"),
  });
  repoId = rootIdOf(realpathSync.native(repo));
  desk = await open("mcpb", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: repo } });
  // what a modeler does before it offers "Open…": its open call and first read, which name the root id
  const first = await desk.app<{ repo: string }>("get_model_content", {
    path: "processes/tea.owm",
    notation: "wardley",
  });
  assert.equal(first.repo, repoId, "fixture: the first read names the root id");
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

test("tools/list: the mcpb kind registers widget_list_folder app-only (visibility app, a widget's resource, a read), the plugin kind not", async () => {
  const { tools } = await desk.client.listTools();
  const uris = new Set((await desk.client.listResources()).resources.map((r) => r.uri));
  const t = tools.find((x) => x.name === TOOL);
  assert.ok(t, "mcpb: registered");
  const ui = (t._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
  assert.deepEqual(ui?.visibility, ["app"], "hidden from the model");
  assert.ok(ui?.resourceUri !== undefined && uris.has(ui.resourceUri), "bound to a served widget");
  assert.match(t.title ?? "", /designIQ modeler widget only/, "its title says whose it is");
  assert.match(t.description ?? "", /^Internal to the designIQ modeler widget \(needs its key\)/, "description");
  assert.deepEqual(t.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  const plugin = await open("plugin", { kind: "plugin", ui: true, env: { DESIGNIQ_ROOT: repo } });
  assert.ok(!(await plugin.client.listTools()).tools.some((x) => x.name === TOOL), "plugin: not registered");
  const refused = await plugin.call(TOOL, { repo: repoId });
  assert.ok(refused.isError && /not found/i.test(refused.text), "plugin: it does not exist");
});

test("a call without the widget key, with another or a short one is refused, names the open tools and lists nothing", async () => {
  const none = await desk.call(TOOL, { repo: repoId }, { key: false });
  assert.ok(none.isError, "without a key: refused");
  assert.match(none.text, /needs its key/, "without a key: says why");
  assert.match(none.text, /open_modeler/, "without a key: names the open tools");
  const wrong = await desk.call(TOOL, { repo: repoId, folder: "processes/sales" }, { key: "0".repeat(64) });
  assert.ok(wrong.isError && /does not match/.test(wrong.text), "another key: refused");
  const short = await desk.call(TOOL, { repo: repoId }, { key: "abc" });
  assert.ok(short.isError, "a short key: refused");
  for (const answer of [none, wrong, short]) {
    assert.ok(!answer.raw.includes("processes/"), "a refused call lists nothing");
    assert.ok(!answer.raw.includes(hidden.map), "a refused call carries no file text");
  }
});

test("without a folder: the models folder, its folders that hold models with their counts first, then its models by path", async () => {
  const answer = await desk.call(TOOL, { repo: repoId });
  assert.equal(answer.isError, false, "listed");
  assert.deepEqual(parse(answer.text), {
    repo: repoId,
    root: realpathSync.native(repo),
    folder: "processes",
    folders: [
      // a hidden, node_modules or model-less folder is no entry, and none of their files counts
      { path: "processes/sales", models: 3 },
      { path: "processes/support", models: 1 },
    ],
    models: [
      { path: "processes/notes.md", notation: "markdown", name: "Release notes" },
      { path: "processes/order.bpmn", notation: "bpmn", name: "Order" },
      { path: "processes/tea.owm", notation: "wardley", name: "Tea shop" },
    ],
    moreFolders: 0,
    more: 0,
  });
  assert.ok(!answer.raw.includes(hidden.map) && !answer.raw.includes(hidden.secret), "no file text in the answer");
  assert.ok(!answer.raw.includes(".hidden") && !answer.raw.includes("node_modules"), "no hidden folder");
  assert.deepEqual(leaks(recorded.slice(-1), FILE_SYNTAX, true), [], "no file syntax in the answer");
  // before a read named the root id, the call names the open call's root, as every app-only read does
  const first = parse((await desk.call(TOOL, { root: repo })).text);
  assert.equal(first.repo, repoId, "by the open call's root: the same folder");
});

test("a folder an answer named: its own folders and models, a trailing slash dropped, a folder without models empty", async () => {
  const sales = parse((await desk.call(TOOL, { repo: repoId, folder: "processes/sales" })).text);
  assert.equal(sales.folder, "processes/sales");
  assert.deepEqual(sales.folders, [{ path: "processes/sales/b", models: 2 }], "processes/sales/.cache is hidden");
  assert.deepEqual(sales.models, [{ path: "processes/sales/a.owm", notation: "wardley", name: "Sales map" }]);
  const deep = parse((await desk.call(TOOL, { repo: repoId, folder: "processes/sales/b/" })).text);
  assert.equal(deep.folder, "processes/sales/b", "the trailing slash dropped");
  assert.deepEqual(deep.folders, []);
  assert.deepEqual(
    deep.models.map((m) => [m.path, m.notation]),
    [
      ["processes/sales/b/c.storm", "event-storming"],
      ["processes/sales/b/d.md", "markdown"],
    ],
  );
  // a folder the tree showed that is gone now, or one without a model: nothing in it, no refusal
  for (const folder of ["processes/empty", "processes/gone"]) {
    const empty = await desk.call(TOOL, { repo: repoId, folder });
    assert.equal(empty.isError, false, `${folder}: answered`);
    const listed = parse(empty.text);
    assert.deepEqual([listed.folders, listed.models, listed.more], [[], [], 0], `${folder}: empty`);
  }
  // the models folder named as a folder: the same answer as none
  const named = parse((await desk.call(TOOL, { repo: repoId, folder: "processes" })).text);
  assert.deepEqual(named, parse((await desk.call(TOOL, { repo: repoId })).text));
});

test("a folder is gated as list_models' is: hidden, node_modules, outside, absolute, traversal, a backslash, empty", async () => {
  const cases: Array<[string, string, RegExp]> = [
    ["a hidden folder", "processes/.hidden", /hidden/],
    ["node_modules", "processes/node_modules", /node_modules/],
    ["outside the models folder", "elsewhere", /outside the models folder/],
    ["the repository's root", ".", /hidden/],
    ["an absolute path", join(repo, "processes"), /absolute path/],
    ["a traversal", "processes/../processes", /contains "\.\."/],
    ["a backslash", "processes\\sales", /backslash/],
    ["empty", "", /folder is empty/],
    ["a control character", "processes/\u0007", /control character/],
  ];
  for (const [label, folder, message] of cases) {
    const answer = await desk.call(TOOL, { repo: repoId, folder });
    assert.ok(answer.isError, `${label}: refused`);
    assert.match(answer.text, message, `${label}: says why`);
    assert.ok(!answer.text.includes(hidden.secret), `${label}: no file text`);
  }
  const unknown = await desk.call(TOOL, { repo: "elsewhere@00000000" });
  assert.ok(unknown.isError && /not one this designIQ server has open/.test(unknown.text), "an unknown root id");
});

test("a models folder `.`: the repository's root is the tree's, its folders are the top level", async () => {
  const flat = makeRepo(
    {
      "order.bpmn": bpmnProcess("order", "Order"),
      "maps/tea.owm": map("Tea shop"),
      ".git/config.owm": map("Not a model"),
    },
    { models: "." },
  );
  const listed = await listWidgetFolder(contextFor(flat), undefined);
  assert.equal(listed.folder, ".");
  assert.deepEqual(listed.folders, [{ path: "maps", models: 1 }], ".git is never listed");
  assert.deepEqual(listed.models, [{ path: "order.bpmn", notation: "bpmn", name: "Order" }]);
  assert.deepEqual(
    (await listWidgetFolder(contextFor(flat), "maps")).models.map((m) => m.path),
    ["maps/tea.owm"],
  );
});

test("no answer of widget_list_folder and no stderr line carries a canary, file syntax or the key", () => {
  const ours = recorded.filter((r) => r.where.includes(TOOL));
  assert.ok(ours.length > 10, "the sweep has results to look at");
  assert.deepEqual(leaks(ours, [hidden.map, hidden.secret], true), [], "a file's canary in an answer");
  assert.deepEqual(leaks(ours, FILE_SYNTAX, true), [], "file syntax in an answer");
  for (const s of sessions) {
    const secrets = [hidden.map, hidden.secret, ...(s.key ? [s.key] : [])];
    const bad = s.stderr.filter((line) => secrets.some((x) => line.includes(x)) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, `${s.label}: stderr carries a canary, the key or a stack`);
  }
});
