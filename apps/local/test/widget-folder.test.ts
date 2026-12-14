/**
 * The modeler's "Open…" tree on the server side (src/mcp/app-tools.ts,
 * docs/local-designiq-design.md#app-only-tools): widget_list_folder over stdio,
 * app-only behind the widget key in the mcpb kind and absent in the plugin kind.
 * One folder per call, the models folder when the call names none: the folders in
 * it that hold models, each with the models below it, then its own models with
 * their paths, notations and names, never a file's text. A folder is gated as
 * list_models' folder is, and a hidden or node_modules folder is never listed.
 * The models folder's answer also carries Recent, the models this folder's
 * modelers showed most recently, from their records: only listed models, in the
 * listing's spelling, within the answer's bytes. Part of test:portable: it holds
 * on Windows.
 *
 * A failing assertion names the case, never a canary or the key.
 */
import assert from "node:assert/strict";
import { readdirSync, realpathSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { fsModelers } from "../src/adapters/fs/modelers.ts";
import { listWidgetFolder } from "../src/application/models.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { WIDGET_LIST_MAX_BYTES } from "../src/domain/model-list.ts";
import { RECENT_RECORDS } from "../src/domain/modelers.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";
import { FILE_SYNTAX, leaks, type Recorded, Session, type SessionOptions } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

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

/** waits a few milliseconds: each open and move of the Recent tests says a time of its own */
const later = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

test("the models folder's answer carries recent: only listed files, in their spelling, with names; a sub-folder has none; a gone file never shows; no records, no recent", async () => {
  const state = tempDir("designiq-state-");
  const work = realpathSync.native(
    makeRepo({
      "processes/order.bpmn": bpmnProcess("order", "Order"),
      "processes/billing.bpmn": bpmnProcess("billing", "Billing"),
      "processes/tea.owm": map("Tea shop"),
      "processes/notes.md": "# Notes\n",
      "processes/sales/a.owm": map("Sales map"),
      "processes/sales/gone.owm": map("Gone map"),
    }),
  );
  const workId = rootIdOf(work);
  const s = await open("mcpb recent", {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: work, DESIGNIQ_STATE_DIR: state },
  });
  const top = async (): Promise<Folder & { recent?: Folder["models"] }> =>
    parse((await s.call(TOOL, { root: work })).text);
  // no modeler opened yet: no record, no recent
  assert.equal("recent" in (await top()), false, "no records: no recent");
  // four opens of three notations, then the process's modeler moves on to another process
  const opened: Record<string, string> = {};
  for (const [tool, path] of [
    ["open_modeler", "processes/order.bpmn"],
    ["open_wardley_modeler", "processes/tea.owm"],
    ["open_wardley_modeler", "processes/sales/gone.owm"],
    ["open_wardley_modeler", "processes/sales/a.owm"],
  ] as const) {
    await later();
    const r = await s.call(tool, { path });
    const id = /^Modeler id: (mdl-[A-Z2-7]{10})\./m.exec(r.text)?.[1];
    assert.ok(id, `${path}: the open names a modeler`);
    opened[path] = id;
  }
  await later();
  const moved = await s.app<{ shows: string }>("widget_modeler_moved", {
    modeler: opened["processes/order.bpmn"],
    notation: "bpmn",
    repo: workId,
    path: "processes/billing.bpmn",
    via: "open",
  });
  assert.equal(moved.shows, "processes/billing.bpmn", "fixture: the move is kept");
  // another folder's modeler on the same computer, opened last: never in this folder's Recent
  const elsewhere = makeRepo({ "processes/order.bpmn": bpmnProcess("order", "Elsewhere") });
  const other = await open("mcpb recent elsewhere", {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: elsewhere, DESIGNIQ_STATE_DIR: state },
  });
  await later();
  assert.equal((await other.call("open_modeler", { path: "processes/order.bpmn" })).isError, false, "opened there");
  const answer = await top();
  assert.deepEqual(
    answer.recent,
    [
      { path: "processes/billing.bpmn", notation: "bpmn", name: "Billing" },
      { path: "processes/sales/a.owm", notation: "wardley", name: "Sales map" },
      { path: "processes/sales/gone.owm", notation: "wardley", name: "Gone map" },
      { path: "processes/tea.owm", notation: "wardley", name: "Tea shop" },
      { path: "processes/order.bpmn", notation: "bpmn", name: "Order" },
    ],
    "every modeler's visits in this folder, newest first, each once, with names",
  );
  // the rest of the answer as without Recent
  assert.deepEqual(
    answer.models.map((m) => m.path),
    ["processes/billing.bpmn", "processes/notes.md", "processes/order.bpmn", "processes/tea.owm"],
  );
  assert.deepEqual(answer.folders, [{ path: "processes/sales", models: 2 }]);
  // a sub-folder's answer, and the models folder named as a folder: none
  const sales = parse((await s.call(TOOL, { repo: workId, folder: "processes/sales" })).text);
  assert.equal("recent" in sales, false, "a sub-folder has none");
  assert.equal("recent" in parse((await s.call(TOOL, { repo: workId, folder: "processes" })).text), false);
  // a model that is gone now is no longer listed, so never in Recent
  rmSync(join(work, "processes/sales/gone.owm"));
  assert.deepEqual(
    (await top()).recent?.map((m) => m.path),
    ["processes/billing.bpmn", "processes/sales/a.owm", "processes/tea.owm", "processes/order.bpmn"],
    "a gone file never shows",
  );
  // the other folder's answer: its own modeler only
  const theirs = parse((await other.call(TOOL, { root: elsewhere })).text) as Folder & { recent?: Folder["models"] };
  assert.deepEqual(theirs.recent, [{ path: "processes/order.bpmn", notation: "bpmn", name: "Elsewhere" }]);
});

test("recent reads this folder's newest records: 50 records of another folder changed later leave it as it was", async () => {
  const state = tempDir("designiq-state-");
  const work = realpathSync.native(makeRepo({ "processes/order.bpmn": bpmnProcess("order", "Order") }));
  const s = await open("mcpb recent past others", {
    kind: "mcpb",
    ui: true,
    env: { DESIGNIQ_ROOT: work, DESIGNIQ_STATE_DIR: state },
  });
  assert.equal((await s.call("open_modeler", { path: "processes/order.bpmn" })).isError, false, "opened");
  // another folder's modelers on this computer, as many as Recent reads and all changed after this folder's one
  const dir = join(state, "modelers");
  const others = fsModelers(dir, () => undefined);
  const elsewhere = tempDir("designiq-elsewhere-");
  const changed = new Date(Date.now() + 60_000);
  for (let i = 0; i < RECENT_RECORDS; i++) {
    const id = others.mint({ root: elsewhere, notation: "bpmn", path: "processes/order.bpmn" });
    assert.ok(id, "fixture: another folder's record");
    utimesSync(join(dir, `${id}.json`), changed, changed);
  }
  assert.equal(others.count(), RECENT_RECORDS + 1, "fixture: every record kept");
  const answer = parse((await s.call(TOOL, { root: work })).text) as Folder & { recent?: Folder["models"] };
  assert.deepEqual(
    answer.recent,
    [{ path: "processes/order.bpmn", notation: "bpmn", name: "Order" }],
    "this folder's own record still counts",
  );
});

test("recent in the use-case: only the listing's models, in its spelling (case-folded where the disk is), at most six, each once; nothing for a sub-folder", async () => {
  const flat = makeRepo({
    "processes/order.bpmn": bpmnProcess("order", "Order"),
    "processes/Tea.owm": map("Tea shop"),
    "processes/sales/a.owm": map("Sales map"),
    "processes/.hidden/x.owm": map("Hidden"),
    "outside.owm": map("Outside"),
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`processes/m-${i}.owm`, map(`Map ${i}`)])),
  });
  const ctx = contextFor(flat);
  const recent = async (paths: string[], caseInsensitive = false) =>
    (await listWidgetFolder(ctx, undefined, { recent: paths, caseInsensitive })).recent?.map((m) => m.path);
  assert.deepEqual(
    await recent(["outside.owm", "processes/.hidden/x.owm", "processes/gone.owm", "processes/sales/a.owm"]),
    ["processes/sales/a.owm"],
    "outside the models folder, hidden or gone: left out",
  );
  assert.deepEqual(await recent(["processes/tea.owm"]), undefined, "another spelling on a case-sensitive disk: none");
  assert.deepEqual(
    await recent(["PROCESSES/TEA.OWM", "processes/Tea.owm", "processes/ORDER.bpmn"], true),
    ["processes/Tea.owm", "processes/order.bpmn"],
    "case-folded on APFS and NTFS: the listing's spelling, each once",
  );
  const many = Array.from({ length: 8 }, (_, i) => `processes/m-${7 - i}.owm`);
  assert.deepEqual(await recent(many), many.slice(0, 6), "at most six, in the order given");
  const named = await listWidgetFolder(ctx, undefined, { recent: ["processes/order.bpmn"] });
  assert.deepEqual(named.recent, [{ path: "processes/order.bpmn", notation: "bpmn", name: "Order" }], "with its name");
  assert.equal(
    "recent" in (await listWidgetFolder(ctx, "processes/sales", { recent: ["processes/sales/a.owm"] })),
    false,
  );
  assert.equal("recent" in (await listWidgetFolder(ctx, undefined, { recent: [] })), false, "none given: none");
  assert.equal("recent" in (await listWidgetFolder(ctx, undefined)), false);
});

test("recent on a case-sensitive volume of macOS or Windows: a path spelled as a listed file is that file, never its twin in another case", async (t) => {
  const twins = makeRepo({
    "processes/Order.bpmn": bpmnProcess("upper", "Upper order"),
    "processes/order.bpmn": bpmnProcess("lower", "Lower order"),
  });
  if (readdirSync(join(twins, "processes")).length !== 2) {
    t.skip("this disk compares names without case: it holds one of the two files");
    return;
  }
  const ctx = contextFor(twins);
  // the flag says what macOS and Windows usually have, the disk is case-sensitive
  const recent = async (paths: string[]) =>
    (await listWidgetFolder(ctx, undefined, { recent: paths, caseInsensitive: true })).recent;
  assert.deepEqual(
    await recent(["processes/Order.bpmn"]),
    [{ path: "processes/Order.bpmn", notation: "bpmn", name: "Upper order" }],
    "the exact spelling first",
  );
  assert.deepEqual(
    await recent(["processes/order.bpmn", "processes/Order.bpmn"]),
    [
      { path: "processes/order.bpmn", notation: "bpmn", name: "Lower order" },
      { path: "processes/Order.bpmn", notation: "bpmn", name: "Upper order" },
    ],
    "both, each its own file",
  );
});

test("recent stays within WIDGET_LIST_MAX_BYTES: its rows count first, the folder's models give way", async () => {
  const folder = `processes/${"ein-langer-ordnername-".repeat(5)}ende`;
  const files: Record<string, string> = {};
  // long paths and names of two-byte characters: the rows reach the bytes before the row cap
  for (let i = 0; i < 400; i++) {
    const n = String(i).padStart(3, "0");
    files[`processes/karte-${n}-${"lang-".repeat(20)}.owm`] = map(`${n} ${"Ä".repeat(114)}`);
  }
  for (let i = 0; i < 6; i++) files[`${folder}/r-${i}-${"lang-".repeat(20)}.owm`] = map(`${i} ${"Ö".repeat(114)}`);
  const ctx = contextFor(makeRepo(files));
  const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
  const without = await listWidgetFolder(ctx, undefined);
  assert.ok(without.more > 0, "fixture: the bytes cut the models without Recent");
  const recentPaths = Array.from({ length: 6 }, (_, i) => `${folder}/r-${i}-${"lang-".repeat(20)}.owm`);
  const withRecent = await listWidgetFolder(ctx, undefined, { recent: recentPaths });
  assert.equal(withRecent.recent?.length, 6, "every recent model, first");
  assert.ok(bytes(withRecent) <= WIDGET_LIST_MAX_BYTES, `the answer: ${bytes(withRecent)} bytes`);
  assert.ok(withRecent.models.length < without.models.length, "the folder's models give way");
  assert.equal(
    withRecent.models.length + withRecent.more,
    without.models.length + without.more,
    "what gives way is counted in more",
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
