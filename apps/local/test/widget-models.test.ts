/**
 * The modeler's "Open…" and "New …" on the server side (src/mcp/app-tools.ts,
 * docs/local-designiq-design.md#app-only-tools): widget_list_models and
 * widget_create_model over stdio, app-only behind the widget key in the mcpb kind
 * and absent in the plugin kind. The list names the paths, notations and names of
 * the widget's own notation in the models folder, by path, with list_models'
 * duplicates rule, and never a file's text; a create is gated as create_model is
 * and writes its starter text. Part of test:portable: it holds on Windows.
 *
 * A failing assertion names the case, never a canary or the key.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import { rootIdOf } from "../src/domain/folder.ts";
import { bpmnProcess, canary, makeRepo } from "./fixtures.ts";
import { FILE_SYNTAX, homeDir, leaks, type Recorded, Session, type SessionOptions } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const LIST = "widget_list_models";
const CREATE = "widget_create_model";
const TEA = readFileSync(new URL("../../../packages/notations/test/fixtures/tea.owm", import.meta.url), "utf8");

const recorded: Recorded[] = [];
const sessions: Session[] = [];
const hidden = { map: canary(), outside: canary(), title: canary() };
let repo = "";
let repoId = "";
let desk: Session;

async function open(label: string, opts: SessionOptions): Promise<Session> {
  const s = await Session.open(label, recorded, opts);
  sessions.push(s);
  return s;
}

/** every file below `root`, repo-relative and "/"-separated, sorted */
function filesOf(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path);
      else out.push(path);
    }
  };
  walk("");
  return out.sort();
}

const parse = <T>(text: string): T => JSON.parse(text) as T;

before(async () => {
  repo = makeRepo({
    "processes/tea.owm": `${TEA}// ${hidden.map}\n`,
    "processes/b/second.wmap": "title Second map\ncomponent Cup [0.5, 0.5]\n",
    "processes/a/tea.owm": "title Shadowed tea\ncomponent Cup [0.5, 0.5]\n",
    "processes/z-broken.owm": "this is no map [\n",
    "processes/order.bpmn": bpmnProcess("order", "Order"),
    "processes/order.storm": "event Order Placed [620, 300]\n",
    "outside.owm": `title Outside\n// ${hidden.outside}\n`,
  });
  repoId = rootIdOf(realpathSync.native(repo));
  desk = await open("mcpb", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: repo } });
  // what a modeler does before it offers "Open…" or "New …": its open call and first read, which name the root id
  const opened = await desk.call("open_wardley_modeler", { path: "processes/b/second.wmap" });
  assert.equal(opened.meta?.["designiq/repo"], repoId, "fixture: the open call names the root id");
  const first = await desk.app<{ repo: string }>("get_model_content", {
    path: "processes/b/second.wmap",
    notation: "wardley",
  });
  assert.equal(first.repo, repoId, "fixture: the first read names the root id");
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

// ── registration ────────────────────────────────────────────────────────────

test("tools/list: the mcpb kind registers both app-only (visibility app, a widget's resource), the plugin kind neither", async () => {
  const { tools } = await desk.client.listTools();
  const uris = new Set((await desk.client.listResources()).resources.map((r) => r.uri));
  for (const name of [LIST, CREATE]) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t, `mcpb: ${name} is registered`);
    const ui = (t._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
    assert.deepEqual(ui?.visibility, ["app"], `${name}: hidden from the model`);
    assert.ok(ui?.resourceUri !== undefined && uris.has(ui.resourceUri), `${name}: bound to a served widget`);
    assert.match(t.title ?? "", /designIQ modeler widget only/, `${name}: its title says whose it is`);
    assert.match(
      t.description ?? "",
      /^Internal to the designIQ modeler widget \(needs its key\)/,
      `${name}: description`,
    );
  }
  assert.deepEqual(tools.find((t) => t.name === LIST)?.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  assert.deepEqual(tools.find((t) => t.name === CREATE)?.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  });

  const plugin = await open("plugin", { kind: "plugin", ui: true, env: { DESIGNIQ_ROOT: repo } });
  const names = (await plugin.client.listTools()).tools.map((t) => t.name);
  for (const name of [LIST, CREATE]) {
    assert.ok(!names.includes(name), `plugin: ${name} is not registered`);
    const refused = await plugin.call(name, { repo: repoId, notation: "wardley", path: "processes/p.owm" });
    assert.ok(refused.isError && /not found/i.test(refused.text), `plugin: ${name} does not exist`);
  }
  assert.ok(!existsSync(join(repo, "processes/p.owm")), "plugin: nothing was created");
});

test("tools/list: a modeler's state and its move are app-only, bound to the one widget, a read and a state change", async () => {
  const { tools } = await desk.client.listTools();
  const ui = (name: string) =>
    (tools.find((x) => x.name === name)?._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)
      ?.ui;
  // designIQ local serves one widget, and every open tool and app-only tool names it
  const first = ui("open_modeler")?.resourceUri;
  assert.ok(first !== undefined, "fixture: the modeler widget's resource");
  for (const name of ["widget_modeler_state", "widget_modeler_moved"]) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t, `mcpb: ${name} is registered`);
    assert.deepEqual(ui(name), { resourceUri: first, visibility: ["app"] }, `${name}: app-only, the one widget's`);
    assert.match(t.title ?? "", /\(designIQ modeler widget only\)$/, `${name}: its title says whose it is`);
    assert.match(
      t.description ?? "",
      /^Internal to the designIQ modeler widget \(needs its key\): .*on this computer\.$/,
      `${name}: description`,
    );
  }
  assert.equal(
    tools.find((t) => t.name === "widget_modeler_state")?.title,
    "Get modeler state (designIQ modeler widget only)",
  );
  assert.equal(
    tools.find((t) => t.name === "widget_modeler_moved")?.title,
    "Report what a modeler shows (designIQ modeler widget only)",
  );
  assert.deepEqual(tools.find((t) => t.name === "widget_modeler_state")?.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  // it writes no file of the user's, only designIQ's own record of the modeler; the same move again leaves what it
  // shows and its Back as they are
  assert.deepEqual(tools.find((t) => t.name === "widget_modeler_moved")?.annotations, {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  // the state call names no notation (a modeler asks before it knows the one it shows); a move names the notation of
  // the engine that shows its path
  const args = (name: string): string[] =>
    Object.keys(tools.find((t) => t.name === name)?.inputSchema.properties ?? {}).sort();
  assert.deepEqual(args("widget_modeler_state"), ["modeler", "widgetKey"]);
  assert.deepEqual(args("widget_modeler_moved"), ["modeler", "notation", "path", "repo", "via", "widgetKey"]);
  const plugin =
    sessions.find((s) => s.label === "plugin") ??
    (await open("plugin", { kind: "plugin", ui: true, env: { DESIGNIQ_ROOT: repo } }));
  const names = (await plugin.client.listTools()).tools.map((t) => t.name);
  for (const name of ["widget_modeler_state", "widget_modeler_moved"]) {
    assert.ok(!names.includes(name), `plugin: ${name} is not registered`);
  }
});

// ── the widget key ──────────────────────────────────────────────────────────

test("a call without the widget key, with another or with a short one is refused, names the open tools, writes nothing", async () => {
  const before = filesOf(repo);
  const calls: Array<[string, Record<string, unknown>]> = [
    [LIST, { repo: repoId, notation: "wardley" }],
    [CREATE, { repo: repoId, notation: "wardley", path: "processes/keyless.owm", title: hidden.title }],
  ];
  for (const [tool, args] of calls) {
    const none = await desk.call(tool, args, { key: false });
    assert.ok(none.isError, `${tool} without a key: refused`);
    assert.match(none.text, /needs its key/, `${tool} without a key: says why`);
    assert.match(none.text, /open_modeler/, `${tool} without a key: names the open tools`);
    assert.match(none.text, /never read or print a model file yourself/, `${tool} without a key: the rule`);
    const wrong = await desk.call(tool, args, { key: "0".repeat(64) });
    assert.ok(wrong.isError && /does not match/.test(wrong.text), `${tool} with another key: refused`);
    const short = await desk.call(tool, args, { key: "abc" });
    assert.ok(short.isError, `${tool} with a short key: refused`);
    for (const answer of [none, wrong, short]) {
      assert.ok(!answer.raw.includes("processes/"), `${tool}: a refused call lists nothing`);
      assert.ok(!answer.raw.includes(hidden.map), `${tool}: a refused call carries no file text`);
    }
  }
  assert.deepEqual(filesOf(repo), before, "no refused call wrote a file");
});

// ── widget_list_models ──────────────────────────────────────────────────────

test("widget_list_models: that notation only, the models folder only, the duplicates rule, by path, names and never text", async () => {
  const answer = await desk.call(LIST, { repo: repoId, notation: "wardley" });
  assert.equal(answer.isError, false, "listed");
  const listed = parse<{ repo: string; root: string; models: Array<Record<string, unknown>>; more: number }>(
    answer.text,
  );
  assert.deepEqual(Object.keys(listed).sort(), ["models", "more", "repo", "root"], "the answer's keys");
  assert.equal(listed.more, 0, "every map listed");
  assert.equal(listed.repo, repoId, "the root id");
  assert.equal(listed.root, realpathSync.native(repo), "the root");
  assert.deepEqual(
    listed.models,
    [
      // processes/a/tea.owm comes first by path, so processes/tea.owm, the same stem, is left out
      { path: "processes/a/tea.owm", notation: "wardley", name: "Shadowed tea" },
      { path: "processes/b/second.wmap", notation: "wardley", name: "Second map" },
      { path: "processes/z-broken.owm", notation: "wardley", name: null },
    ],
    "the Wardley Maps of the models folder, one per stem, by path; a map that does not read has no name",
  );
  assert.ok(!answer.raw.includes(hidden.map) && !answer.raw.includes(hidden.outside), "no file text in the answer");
  assert.deepEqual(leaks(recorded.slice(-1), FILE_SYNTAX, true), [], "no file syntax in the answer");

  const bpmn = parse<{ models: Array<{ path: string }> }>(
    (await desk.call(LIST, { repo: repoId, notation: "bpmn" })).text,
  );
  assert.deepEqual(
    bpmn.models.map((m) => m.path),
    ["processes/order.bpmn"],
    "bpmn: the process only",
  );
  // a read without the root id resolves as the widget's first read does: `root`, else the folder in use
  const first = parse<{ repo: string; models: unknown[] }>(
    (await desk.call(LIST, { root: repo, notation: "event-storming" })).text,
  );
  assert.equal(first.repo, repoId, "without the root id: the folder `root` names");
  assert.equal(first.models.length, 1, "event-storming: the board");
});

test("widget_list_models without a notation: the models of every notation, the query across them, names and never text", async () => {
  const answer = await desk.call(LIST, { repo: repoId });
  assert.equal(answer.isError, false, "listed");
  const listed = parse<{ models: Array<{ path: string; notation: string }>; more: number }>(answer.text);
  assert.deepEqual(
    listed.models.map((m) => [m.path, m.notation]),
    [
      ["processes/a/tea.owm", "wardley"],
      ["processes/b/second.wmap", "wardley"],
      ["processes/order.bpmn", "bpmn"],
      ["processes/order.storm", "event-storming"],
      ["processes/z-broken.owm", "wardley"],
    ],
    "every notation of the models folder, by path, one per notation and stem",
  );
  assert.equal(listed.more, 0);
  const queried = parse<{ models: Array<{ path: string }> }>(
    (await desk.call(LIST, { repo: repoId, query: "order" })).text,
  );
  assert.deepEqual(
    queried.models.map((m) => m.path),
    ["processes/order.bpmn", "processes/order.storm"],
    "the query matches across notations",
  );
  assert.ok(!answer.raw.includes(hidden.map) && !answer.raw.includes(hidden.outside), "no file text in the answer");
});

test("widget_list_models refuses a notation no modeler opens and a root id this server does not know", async () => {
  for (const notation of ["markdown", "board", "bogus", ""]) {
    const answer = await desk.call(LIST, { repo: repoId, notation });
    assert.ok(answer.isError, `notation ${JSON.stringify(notation)}: refused`);
    assert.match(answer.text, /no designIQ modeler opens/, `notation ${JSON.stringify(notation)}: says why`);
    assert.ok(!answer.text.includes("processes/"), `notation ${JSON.stringify(notation)}: lists nothing`);
  }
  const unknown = await desk.call(LIST, { repo: "elsewhere@00000000", notation: "wardley" });
  assert.ok(unknown.isError && /not one this designIQ server has open/.test(unknown.text), "an unknown root id");
});

test("widget_list_models without a folder: the start answer, naming paths only", async () => {
  const home = homeDir();
  const lost = await open("no folder", { kind: "mcpb", ui: true, env: { HOME: home }, cwd: tempDir("designiq-cwd-") });
  const answer = await lost.call(LIST, { notation: "wardley" });
  assert.ok(answer.isError, "refused");
  assert.match(answer.text, /^No designIQ content repository found/, "the start answer");
  assert.match(answer.text, /designIQ workspace/, "it offers the designIQ workspace");
  assert.ok(!answer.text.includes(hidden.map), "no file text");
});

// ── widget_create_model ─────────────────────────────────────────────────────

test("widget_create_model: create_model's starter text for the widget's notation, answered with path, version, notation, root", async () => {
  const path = "processes/maps/coffee.owm";
  const answer = await desk.call(CREATE, { repo: repoId, notation: "wardley", path, title: hidden.title });
  assert.equal(answer.isError, false, `created: ${answer.isError ? answer.text.slice(0, 200) : ""}`);
  const created = parse<Record<string, unknown>>(answer.text);
  const disk = readFileSync(join(repo, path), "utf8");
  assert.deepEqual(created, {
    repo: repoId,
    path,
    version: baseVersionOf(disk),
    notation: "wardley",
    root: realpathSync.native(repo),
  });
  assert.ok(disk.includes(hidden.title), "the title is the map's");
  // the same path and title through create_model, in another folder: the same bytes
  const twin = makeRepo();
  const viaTool = await desk.call("create_model", { path, title: hidden.title, root: twin });
  assert.equal(viaTool.isError, false, "create_model in the twin folder");
  assert.equal(readFileSync(join(twin, path), "utf8"), disk, "the same starter text as create_model writes");
  // the log line names the path and the root only
  assert.ok(
    desk.stderr.some((l) => l.endsWith(`created ${path} in ${realpathSync.native(repo)} from the modeler`)),
    "the log names the path and the root",
  );
  assert.ok(!desk.stderr.some((l) => l.includes(hidden.title)), "the log never names the title");
  // the widget loads what it created, and the picker lists it
  const loaded = await desk.app<{ path: string; baseVersion: string }>("get_model_content", {
    repo: repoId,
    path,
    notation: "wardley",
  });
  assert.equal(loaded.baseVersion, created.version, "the version is the one get_model_content reads");
  const listed = parse<{ models: Array<{ path: string; name: string | null }> }>(
    (await desk.call(LIST, { repo: repoId, notation: "wardley" })).text,
  );
  assert.ok(
    listed.models.some((m) => m.path === path),
    "the list has the new map",
  );
});

test("widget_create_model makes a model of each of the seven modelers' notations, without a title by its stem", async () => {
  for (const { notation } of MCP_APP_WIDGETS) {
    const ext = byId(notation)!.extensions[0]!;
    const path = `processes/new/${notation}-model${ext}`;
    const answer = await desk.call(CREATE, { repo: repoId, notation, path });
    assert.equal(answer.isError, false, `${notation}: created (${answer.isError ? answer.text.slice(0, 200) : ""})`);
    const created = parse<{ path: string; notation: string; version: string }>(answer.text);
    assert.equal(created.notation, notation, `${notation}: the notation`);
    assert.equal(created.version, baseVersionOf(readFileSync(join(repo, path), "utf8")), `${notation}: the version`);
    const checked = await desk.call("validate", { path });
    assert.equal(checked.structured?.errors, 0, `${notation}: the new model validates without an error`);
  }
});

test("widget_create_model refuses another notation's file, a path out of the models folder, an existing one, a folder link that leads nowhere, a name Windows cannot hold", async () => {
  // a junction, which Windows lets anyone make (elsewhere a symlink), to a folder that is gone
  symlinkSync(join(tempDir("designiq-gone-"), "gone"), join(repo, "processes/gone"), "junction");
  const before = filesOf(repo);
  const cases: Array<[string, Record<string, unknown>, RegExp]> = [
    [
      "another notation's extension",
      { notation: "wardley", path: "processes/other.bpmn" },
      /is not a Wardley Map file/,
    ],
    ["a map for the BPMN modeler", { notation: "bpmn", path: "processes/other.owm" }, /is not a process file/],
    ["not a model", { notation: "wardley", path: "processes/notes.txt" }, /is not a Wardley Map file/],
    ["outside the models folder", { notation: "wardley", path: "elsewhere/new.owm" }, /is outside the models folder/],
    ["beside designiq.yml", { notation: "wardley", path: "top.owm" }, /is outside the models folder/],
    ["a traversal", { notation: "wardley", path: "processes/../escape.owm" }, /contains "\.\."/],
    ["an absolute path", { notation: "wardley", path: join(repo, "processes/abs.owm") }, /is an absolute path/],
    [
      "an existing path",
      { notation: "wardley", path: "processes/tea.owm" },
      // the New form's words: its user never saw create_model
      /^processes\/tea\.owm exists already\. Choose another name\.$/,
    ],
    [
      "the file name of another map",
      { notation: "wardley", path: "processes/c/second.owm" },
      /^processes\/c\/second\.owm would have the same file name as processes\/b\/second\.wmap, and only one of the two could be opened\. Choose another name\.$/,
    ],
    [
      "a folder link that leads nowhere",
      { notation: "wardley", path: "processes/gone/new.owm" },
      // the form's words, not "Pass another path."
      /^processes\/gone on the way to processes\/gone\/new\.owm is a link that leads to no folder\. Choose another folder or name\.$/,
    ],
    ["a device name", { notation: "wardley", path: "processes/con.owm" }, /device name CON/],
    ["a colon", { notation: "wardley", path: "processes/a:b.owm" }, /Windows does not allow/],
    ["a trailing dot", { notation: "wardley", path: "processes/maps./x.owm" }, /ends in a dot or a space/],
    ["a notation no modeler opens", { notation: "markdown", path: "processes/notes.md" }, /no designIQ modeler opens/],
  ];
  for (const [label, args, message] of cases) {
    const answer = await desk.call(CREATE, { repo: repoId, ...args });
    assert.ok(answer.isError, `${label}: refused`);
    assert.match(answer.text, message, `${label}: says why`);
  }
  assert.equal(readFileSync(join(repo, "processes/tea.owm"), "utf8"), `${TEA}// ${hidden.map}\n`, "the map is kept");
  assert.deepEqual(filesOf(repo), before, "no refused create wrote a file");
});

test(
  "widget_create_model in a folder designIQ may not write to: the form's words, nothing written",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  async (t) => {
    mkdirSync(join(repo, "processes/fixed"));
    chmodSync(join(repo, "processes/fixed"), 0o555);
    t.after(() => chmodSync(join(repo, "processes/fixed"), 0o755));
    const answer = await desk.call(CREATE, { repo: repoId, notation: "wardley", path: "processes/fixed/new.owm" });
    assert.ok(answer.isError, "refused");
    // the form's words, not "Pass another path."
    assert.match(
      answer.text,
      /^processes\/fixed on the way to processes\/fixed\/new\.owm is a folder designIQ may not write to\. Choose another folder\.$/,
    );
    assert.deepEqual(readdirSync(join(repo, "processes/fixed")), [], "nothing written");
  },
);

test("widget_create_model, eight at once on one path: one creates it, the others hear it exists in the form's words", async () => {
  const path = "processes/race/one.owm";
  const answers = await Promise.all(
    Array.from({ length: 8 }, () => desk.call(CREATE, { repo: repoId, notation: "wardley", path })),
  );
  assert.equal(answers.filter((a) => !a.isError).length, 1, "one create");
  for (const refused of answers.filter((a) => a.isError)) {
    assert.equal(
      refused.text,
      `${path} exists already. Choose another name.`,
      "the form's words, whichever check saw it",
    );
  }
});

test("widget_create_model needs the root id, and refuses a folder that lost its designiq.yml", async () => {
  const lone = makeRepo({ "processes/tea.owm": TEA });
  const s = await open("mcpb lone", { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: lone } });
  const id = (await s.app<{ repo: string }>("get_model_content", { path: "processes/tea.owm", notation: "wardley" }))
    .repo;
  const noRepo = await s.call(CREATE, { root: lone, notation: "wardley", path: "processes/no-repo.owm" });
  assert.ok(noRepo.isError && /needs the modeler's folder/.test(noRepo.text), "without the root id: refused");
  const unknown = await s.call(CREATE, { repo: "elsewhere@00000000", notation: "wardley", path: "processes/u.owm" });
  assert.ok(unknown.isError && /not one this designIQ server has open/.test(unknown.text), "an unknown root id");
  rmSync(join(lone, "designiq.yml"));
  const gone = await s.call(CREATE, { repo: id, notation: "wardley", path: "processes/after.owm" });
  assert.ok(gone.isError, "a folder without designiq.yml: refused");
  // the root id names only a folder that still holds a designiq.yml (FolderState.rootForId), and says it is gone
  assert.match(gone.text, /this model was opened in holds no designiq\.yml any more; open the model again\.$/, "why");
  assert.deepEqual(filesOf(lone), ["processes/tea.owm"], "nothing was written");
  assert.ok(statSync(join(lone, "processes")).isDirectory());
});

// ── the sweep ───────────────────────────────────────────────────────────────

test("no result of either tool and no stderr line carries a canary, file syntax or the key", () => {
  assert.ok(recorded.length > 30, "the sweep has results to look at");
  const ours = recorded.filter((r) => r.where.includes(LIST) || r.where.includes(CREATE));
  assert.deepEqual(leaks(ours, [hidden.map, hidden.outside], true), [], "a file's canary in a list or create answer");
  assert.deepEqual(leaks(ours, FILE_SYNTAX, true), [], "file syntax in a list or create answer");
  for (const s of sessions) {
    const secrets = [hidden.map, hidden.outside, hidden.title, ...(s.key ? [s.key] : [])];
    const bad = s.stderr.filter((line) => secrets.some((x) => line.includes(x)) || /^\s+at /.test(line));
    assert.equal(bad.length, 0, `${s.label}: stderr carries a canary, the key or a stack`);
  }
});
