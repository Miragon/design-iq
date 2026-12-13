/**
 * Folder detection (src/domain/folder.ts, docs/local-designiq-design.md#folder-detection):
 * the rules in order, the precedence of `root`, the use_folder pin and detection,
 * the $HOME ceiling, the root id round trip, and the mcpb kind's rule that a write
 * needs `root` once one process serves more than one folder.
 */
import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { type BpmnEngineRunner, InlineRunner } from "@designiq/model-engines";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import {
  expandHome,
  findContentRoot,
  type FolderEnv,
  type FolderPlaces,
  type FolderProbe,
  FolderState,
  type Kind,
  refusedRoot,
  rootIdOf,
  type RootsAnswer,
  ruleLine,
  upwardRule,
  usable,
} from "../src/domain/folder.ts";
import type { Workspace } from "../src/domain/places.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

/** a sandbox: a home folder and a folder outside it, with content repositories where asked */
function sandbox(): { base: string; home: string; repo: (path: string) => string } {
  const base = fsFolderProbe.canonical(tempDir("designiq-folder-"));
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const repo = (path: string): string => {
    const root = join(base, path);
    mkdirSync(join(root, "processes"), { recursive: true });
    writeFileSync(join(root, "designiq.yml"), "models: processes\n");
    return root;
  };
  return { base, home, repo };
}

const noRoots = async (): Promise<RootsAnswer> => ({ supported: false, listChanged: false, uris: [] });
const roots =
  (...folders: string[]) =>
  async (): Promise<RootsAnswer> => ({
    supported: true,
    listChanged: true,
    uris: folders.map((f) => pathToFileURL(f).href),
  });

function state(
  env: Partial<FolderEnv> & { home: string },
  opts: { kind?: Kind; roots?: () => Promise<RootsAnswer>; places?: FolderPlaces } = {},
) {
  return new FolderState({
    kind: opts.kind ?? "plugin",
    env: { cwd: env.home, ...env },
    probe: fsFolderProbe,
    roots: opts.roots ?? noRoots,
    ...(opts.places ? { places: opts.places } : {}),
  });
}

/** the designIQ workspace <home>/designIQ (or `workspace`) and recent folders kept in memory, with what was remembered */
function placesFor(
  home: string,
  opts: { recents?: string[]; workspace?: Workspace } = {},
): { places: FolderPlaces; remembered: string[]; workspace: string } {
  const remembered: string[] = [];
  const workspace = opts.workspace ?? { ok: true, path: join(home, "designIQ") };
  const list = opts.recents ?? [];
  return {
    remembered,
    workspace: workspace.path,
    places: {
      workspace,
      caseInsensitive: false,
      recents: {
        file: join(home, ".state", "state.json"),
        list: () => list,
        remember: (root) => {
          remembered.push(root);
          if (!list.includes(root)) list.unshift(root);
        },
      },
    },
  };
}

test("the rules decide in order: DESIGNIQ_ROOT, CLAUDE_PROJECT_DIR, MCP roots, the working directory", async () => {
  const { home, repo } = sandbox();
  const a = repo("home/a");
  const b = repo("home/b");
  const c = repo("home/c");
  const d = repo("home/d");
  const all = { home, designiqRoot: a, claudeProjectDir: b, cwd: d };
  const pick = async (env: Partial<FolderEnv> & { home: string }, r = roots(c)) => {
    const answer = await state(env, { roots: r }).resolve();
    assert.ok(answer.ok, JSON.stringify(answer));
    return { root: answer.root, via: answer.via };
  };
  assert.deepEqual(await pick(all), { root: a, via: "a" });
  assert.deepEqual(await pick({ ...all, designiqRoot: undefined }), { root: b, via: "b" });
  assert.deepEqual(await pick({ ...all, designiqRoot: undefined, claudeProjectDir: undefined }), { root: c, via: "c" });
  assert.deepEqual(await pick({ home, cwd: d }, noRoots), { root: d, via: "d" });
  // a value the host left unsubstituted counts as unset
  assert.deepEqual(await pick({ home, designiqRoot: "${user_config.root}", cwd: d }, noRoots), { root: d, via: "d" });
  assert.equal(usable("  "), undefined);
});

test("the search goes upward from a subfolder, like git", async () => {
  const { home, repo } = sandbox();
  const root = repo("home/work/repo");
  const deep = join(root, "processes", "sub");
  mkdirSync(deep, { recursive: true });
  const answer = await state({ home, claudeProjectDir: deep }).resolve();
  assert.ok(answer.ok);
  assert.equal(answer.root, root);
});

test("several repositories from the deciding rule are candidates; `root` picks one", async () => {
  const { home, repo } = sandbox();
  const one = repo("home/one");
  const two = repo("home/two");
  const folders = state({ home }, { roots: roots(one, two) });
  const answer = await folders.resolve();
  assert.equal(answer.ok, false);
  assert.ok(!answer.ok && answer.code === "folder/candidates");
  assert.deepEqual(!answer.ok && answer.candidates, [one, two]);
  const picked = await folders.resolve({ root: join(two, "processes") });
  assert.ok(picked.ok && picked.root === two && picked.via === "root");
});

test("nothing found: the message lists every rule and the next step", async () => {
  const { home } = sandbox();
  const empty = join(home, "empty");
  mkdirSync(empty);
  const answer = await state({ home, cwd: empty }).resolve();
  assert.ok(!answer.ok);
  assert.equal(answer.code, "folder/not-found");
  for (const rule of ["a DESIGNIQ_ROOT", "b CLAUDE_PROJECT_DIR", "c MCP roots", "d working directory", "use_folder"]) {
    assert.ok(answer.message.includes(rule), rule);
  }
  assert.match(answer.message, /"~\/"/, "it says a path may start with ~/");
  // the working directory alone is no folder the session named (Desktop starts an extension in / or its program folder)
  assert.ok(!answer.message.includes("init_content_repo"), "nothing named: no folder to set up is offered");
  assert.deepEqual(!answer.ok && answer.facts?.setUp, []);
  assert.equal(!answer.ok && (answer.facts?.searched as unknown[]).length, 4, "structuredContent lists the rules");
});

test("in the mcpb kind the desktop app's fixed start folder is no folder the session named", async () => {
  const { home } = sandbox();
  // the folder of the app's own executable, under the home folder as on Windows (%LOCALAPPDATA%)
  const app = join(home, "AppData", "Local", "AnthropicClaude", "app-1.2.3");
  mkdirSync(join(app, "resources"), { recursive: true });
  const env = { home, cwd: app, execPath: join(app, "claude.exe") };
  assert.deepEqual(await state(env, { kind: "mcpb" }).namedFolders(), [], "mcpb: not offered for set-up");
  const outside = await state(env, { kind: "mcpb" }).resolve({ root: join(app, "resources") });
  assert.ok(!outside.ok && outside.facts?.setUp !== undefined);
  assert.deepEqual(outside.facts?.setUp, [], "nor a folder below it");
  assert.deepEqual(
    await state(env, { kind: "plugin" }).namedFolders(),
    [{ path: app, source: "working directory" }],
    "plugin: Claude Code starts the server in the project, which counts",
  );
});

/** a start answer's searched rules (structuredContent), by rule */
function searched(answer: Awaited<ReturnType<FolderState["resolve"]>>): Record<string, unknown> {
  assert.ok(!answer.ok && Array.isArray(answer.facts?.searched), JSON.stringify(answer));
  return Object.fromEntries((answer.facts.searched as Array<{ rule: string }>).map((r) => [r.rule, r]));
}

const FIXED_START_NOTE = "skipped: the desktop app's fixed start folder";

test("mcpb kind: rule d does not search upward from the desktop app's fixed start folder", async () => {
  const { home, repo } = sandbox();
  // Claude Desktop on Windows starts an extension in the folder of its own executable, under %LOCALAPPDATA%: the
  // search from there would pass through AppData, where a stray designiq.yml would decide the folder
  const stray = repo("home/AppData/Local");
  const resources = join(stray, "AnthropicClaude", "app-1", "resources");
  mkdirSync(resources, { recursive: true });
  const env = { home, cwd: resources, execPath: join(resources, "claude.exe") };

  const desk = await state(env, { kind: "mcpb" }).resolve();
  assert.ok(
    !desk.ok && desk.code === "folder/not-found",
    `the stray designiq.yml is not chosen: ${JSON.stringify(desk)}`,
  );
  assert.deepEqual(
    searched(desk).d,
    { rule: "d", name: "working directory", input: `working directory=${resources}`, result: FIXED_START_NOTE },
    "the start answer's structuredContent says why rule d found nothing",
  );
  assert.ok(
    desk.message.includes(`- d working directory: working directory=${resources} -> ${FIXED_START_NOTE}\n`),
    "and so does its text",
  );
  assert.deepEqual(searched(desk).e, undefined, "no places: no rule e");

  // with places, rule e decides as when no earlier rule found anything: the only recent folder
  const recent = repo("home/recent");
  const one = await state(env, { kind: "mcpb", places: placesFor(home, { recents: [recent] }).places }).resolve();
  assert.ok(one.ok && one.root === recent && one.via === "e", `rule e: ${JSON.stringify(one)}`);
  // and with none, the start answer, which offers the designIQ workspace
  const none = await state(env, { kind: "mcpb", places: placesFor(home).places }).resolve();
  assert.ok(!none.ok && none.code === "folder/not-found", JSON.stringify(none));
  assert.deepEqual(searched(none).e, {
    rule: "e",
    name: "the only recent folder",
    input: "0 recent folders with a designiq.yml",
    result: "none",
  });
  assert.ok(none.message.includes("the designIQ workspace"), "the start answer offers the workspace");

  // the plugin kind searches from the same folder: Claude Code starts the server in the project
  const code = await state(env, { kind: "plugin" }).resolve();
  assert.ok(code.ok && code.root === stray && code.via === "d", `plugin: ${JSON.stringify(code)}`);
  // and the mcpb kind started anywhere else searches as before
  const project = repo("home/projects/shop");
  const elsewhere = await state({ ...env, cwd: join(project, "processes") }, { kind: "mcpb" }).resolve();
  assert.ok(elsewhere.ok && elsewhere.root === project && elsewhere.via === "d", `mcpb: ${JSON.stringify(elsewhere)}`);
});

test("mcpb kind on the system Node: Claude's program folder is the fixed start folder by its place", async () => {
  const { base, home, repo } = sandbox();
  // "Use built-in Node.js for MCP" off: process.execPath is the system node.exe, the working directory still
  // Claude's program folder under %LOCALAPPDATA%\AnthropicClaude
  const stray = repo("home/AppData/Local");
  const app = join(stray, "AnthropicClaude", "app-1.0.0");
  mkdirSync(join(app, "resources"), { recursive: true });
  const execPath = join(base, "Program Files", "nodejs", "node.exe");
  const cases: Array<[string, Partial<FolderEnv> & { home: string }]> = [
    ["LOCALAPPDATA", { home, cwd: app, execPath, localAppData: stray }],
    ["LOCALAPPDATA unset: <home>/AppData/Local", { home, cwd: join(app, "resources"), execPath }],
  ];
  for (const [label, env] of cases) {
    const folders = state(env, { kind: "mcpb" });
    assert.equal(folders.fixedStart, true, label);
    const answer = await folders.resolve();
    assert.ok(
      !answer.ok && answer.code === "folder/not-found",
      `${label}: not the stray one: ${JSON.stringify(answer)}`,
    );
    assert.deepEqual(
      searched(answer).d,
      { rule: "d", name: "working directory", input: `working directory=${env.cwd}`, result: FIXED_START_NOTE },
      label,
    );
    assert.deepEqual(await folders.namedFolders(), [], `${label}: not offered for set-up`);
  }
  // a folder beside it in LOCALAPPDATA is no fixed start folder, nor is the plugin kind's working directory
  const beside = join(stray, "Programs", "tool");
  mkdirSync(beside, { recursive: true });
  assert.equal(state({ home, cwd: beside, execPath, localAppData: stray }, { kind: "mcpb" }).fixedStart, false);
  assert.equal(state({ home, cwd: app, execPath, localAppData: stray }, { kind: "plugin" }).fixedStart, false);
});

test("rule e leaves out a recent folder at or above the fixed start folder, which rule d found there before", async () => {
  const { home, repo } = sandbox();
  // before 2026-12-06 rule d chose a stray designiq.yml in AppData\Local from Claude's program folder, and every
  // folder a call used became a recent folder: rule e would choose it again after the upgrade
  const stray = repo("home/AppData/Local");
  const app = join(stray, "AnthropicClaude", "app-1.0.0");
  mkdirSync(app, { recursive: true });
  const env = { home, cwd: app, execPath: join(app, "claude.exe") };
  const places = (recents: string[]): FolderPlaces => placesFor(home, { recents }).places;

  const alone = await state(env, { kind: "mcpb", places: places([stray]) }).resolve();
  assert.ok(!alone.ok && alone.code === "folder/not-found", `not chosen via e: ${JSON.stringify(alone)}`);
  assert.deepEqual(searched(alone).e, {
    rule: "e",
    name: "the only recent folder",
    input: "0 recent folders with a designiq.yml (1 more at or above the desktop app's fixed start folder, left out)",
    result: "none",
  });
  assert.ok(
    alone.message.includes(`(1 more at or above the desktop app's fixed start folder, left out) -> none\n`),
    "the text says it too",
  );
  assert.deepEqual(alone.facts?.recents, [stray], "the start answer still lists it, for the user to pick");

  // beside a folder of the user's, that one is the only recent folder rule e counts
  const project = repo("home/projects/shop");
  const both = await state(env, { kind: "mcpb", places: places([stray, project]) }).resolve();
  assert.ok(both.ok && both.root === project && both.via === "e", JSON.stringify(both));

  // only folders at or above the fixed start folder go: from / (macOS) the same folder is the only recent one
  const fromRoot = await state({ home, cwd: "/" }, { kind: "mcpb", places: places([stray]) }).resolve();
  assert.ok(fromRoot.ok && fromRoot.root === stray && fromRoot.via === "e", JSON.stringify(fromRoot));
});

test("whereami names the skipped rule d of the fixed start folder; a filesystem root is one too", async () => {
  const { home, repo } = sandbox();
  const stray = repo("home/AppData/Local");
  const app = join(stray, "AnthropicClaude", "app-1");
  mkdirSync(join(app, "resources"), { recursive: true });
  const folders = state(
    { home, cwd: join(app, "resources"), execPath: join(app, "resources", "claude.exe") },
    { kind: "mcpb" },
  );
  assert.equal(folders.fixedStart, true);
  const report = await folders.report();
  assert.equal(report.detected, undefined, "nothing chosen");
  const d = report.rules.find((r) => r.id === "d");
  assert.deepEqual(d, {
    id: "d",
    input: `working directory=${join(app, "resources")}`,
    roots: [],
    note: FIXED_START_NOTE,
  });
  assert.equal(
    ruleLine(d!),
    `d working directory: working directory=${join(app, "resources")} -> ${FIXED_START_NOTE}`,
    "whereami's rule line",
  );
  // macOS starts an extension in /: no search there either, and the line says why
  const root = await state({ home, cwd: "/" }, { kind: "mcpb" }).report();
  assert.equal(root.rules.find((r) => r.id === "d")?.note, FIXED_START_NOTE);
  // the plugin kind searched from /, and says what it found
  const plugin = await state({ home, cwd: "/" }, { kind: "plugin" }).report();
  assert.equal(plugin.rules.find((r) => r.id === "d")?.note, "no designiq.yml there or above (below the home folder)");
});

test("nothing found in a folder the session named: the start answer offers to set up designIQ there", async () => {
  const { base, home } = sandbox();
  const project = join(home, "projects", "shop");
  const offered = join(home, "projects", "other");
  mkdirSync(project, { recursive: true });
  mkdirSync(offered, { recursive: true });
  const folders = state(
    { home, claudeProjectDir: project, cwd: join(base) },
    { roots: roots(offered, "/", home, project) },
  );
  const answer = await folders.resolve();
  assert.ok(!answer.ok && answer.code === "folder/not-found");
  assert.ok(answer.message.includes(`init_content_repo with path "${project}" and confirmed: true`), "project");
  assert.ok(answer.message.includes(`init_content_repo with path "${offered}" and confirmed: true`), "offered");
  assert.match(answer.message, /use_folder with its path/, "and the existing folder route");
  assert.deepEqual(
    answer.facts?.setUp,
    [
      { path: project, source: "CLAUDE_PROJECT_DIR" },
      { path: offered, source: "MCP roots" },
    ],
    "the project folder and the root, once each; never /, the home folder or the working directory",
  );
  assert.ok(
    answer.message.indexOf("Searched") < answer.message.indexOf("init_content_repo"),
    "what was searched first",
  );
});

test("`root` without a designiq.yml: the answer offers init_content_repo only for a folder the session named", async () => {
  const { home } = sandbox();
  const project = join(home, "projects", "shop");
  const stranger = join(home, "projects", "stranger");
  mkdirSync(join(project, "docs"), { recursive: true });
  mkdirSync(stranger, { recursive: true });
  const folders = state({ home, claudeProjectDir: project });
  const named = await folders.resolve({ root: project });
  assert.ok(!named.ok && named.code === "folder/invalid-root");
  assert.match(named.message, /no designiq\.yml in .* or above it/);
  assert.ok(named.message.includes(`init_content_repo with path "${project}" and confirmed: true`), "project");
  assert.deepEqual(named.facts?.setUp, [{ path: project, source: "CLAUDE_PROJECT_DIR" }]);
  const below = await folders.resolve({ root: join(project, "docs") });
  assert.ok(!below.ok && below.message.includes(`init_content_repo with path "${join(project, "docs")}"`), "inside it");
  const other = await folders.resolve({ root: stranger });
  assert.ok(!other.ok && other.code === "folder/invalid-root");
  assert.ok(!other.message.includes("init_content_repo"), "a folder the session did not name: no offer");
  assert.match(other.message, /use_folder/, "the way to an existing folder");
});

test("precedence: the root argument, then the use_folder pin, then detection", async () => {
  const { home, repo } = sandbox();
  const detected = repo("home/detected");
  const pinned = repo("home/pinned");
  const argued = repo("home/argued");
  const folders = state({ home, cwd: detected });
  const first = await folders.resolve();
  assert.ok(first.ok && first.root === detected && first.via === "d");
  const pin = folders.pin(join(pinned, "designiq.yml"));
  assert.ok(pin.ok && pin.root === pinned, "use_folder takes designiq.yml's own path too");
  const second = await folders.resolve();
  assert.ok(second.ok && second.root === pinned && second.via === "pin");
  const third = await folders.resolve({ root: argued });
  assert.ok(third.ok && third.root === argued && third.via === "root");
  // the pin survives a roots change
  await folders.rootsChanged();
  const fourth = await folders.resolve();
  assert.ok(fourth.ok && fourth.root === pinned);
});

test("use_folder and root refuse a relative path, a missing folder and a folder without designiq.yml", async () => {
  const { base, home } = sandbox();
  const folders = state({ home });
  const plain = join(base, "plain");
  mkdirSync(plain);
  for (const [path, words] of [
    ["~someone/repo", "not an absolute path"],
    ["repo", "not an absolute path"],
    ["~/nowhere", "does not exist"],
    [join(base, "missing"), "does not exist"],
    [plain, "no designiq.yml"],
  ] as const) {
    const answer = folders.pin(path);
    assert.ok(!answer.ok && answer.code === "folder/invalid-root" && answer.message.includes(words), path);
  }
});

test('"~", "$HOME" and "${HOME}" stand for the server\'s home folder in `root` and use_folder; the ceiling stays', async () => {
  const { home, repo } = sandbox();
  const shop = repo("home/projects/shop");
  for (const spelling of ["~/projects/shop", "$HOME/projects/shop", "${HOME}/projects/shop", " ~/projects/shop/ "]) {
    const pinned = state({ home }).pin(spelling);
    assert.ok(pinned.ok && pinned.root === shop, `use_folder ${spelling}`);
    const argued = await state({ home }).resolve({ root: spelling });
    assert.ok(argued.ok && argued.root === shop && argued.via === "root", `root ${spelling}`);
  }
  const inside = await state({ home }).resolve({ root: "~/projects/shop/processes" });
  assert.ok(inside.ok && inside.root === shop, "a folder inside the repository, searched upward");
  for (const spelling of ["~", "~/", "$HOME", "${HOME}"]) {
    const answer = state({ home }).pin(spelling);
    assert.ok(!answer.ok && answer.code === "folder/invalid-root", spelling);
    assert.ok(
      !answer.ok && answer.message.includes(`${home} is the home folder`),
      `${spelling}: the home folder, by its path`,
    );
  }
  const elsewhere = state({ home }).pin("~/projects");
  assert.ok(
    !elsewhere.ok && elsewhere.message.includes(join(home, "projects")),
    "a refusal names the folder it resolved to",
  );
  assert.equal(expandHome("~/a", "/h"), "/h/a");
  assert.equal(expandHome("$HOMEWORK/a", "/h"), "$HOMEWORK/a", "only the whole word");
  assert.equal(expandHome("/srv/~/a", "/h"), "/srv/~/a", "only at the start");
});

test("a `root` and use_folder take a path pasted with quotes and one written with %USERPROFILE%", async () => {
  const { home, repo } = sandbox();
  const root = repo("home/models");
  for (const spelling of [`"${root}"`, `  '${root}' `, '"%USERPROFILE%/models"', "%userprofile%/models"]) {
    const answer = await state({ home }).resolve({ root: spelling });
    assert.ok(answer.ok && answer.root === root, `${spelling}: ${JSON.stringify(answer)}`);
    const pinned = state({ home }).pin(spelling);
    assert.ok(pinned.ok && pinned.root === root, `use_folder ${spelling}`);
  }
});

test("a `root` that names no usable folder is refused, never dropped for the pinned or detected folder", async () => {
  const { home, repo } = sandbox();
  const detected = repo("home/detected");
  const pinned = repo("home/pinned");
  const unusable = ["${XDG_DATA_HOME}/elsewhere", "${CLAUDE_PROJECT_DIR}/sub", "~/${X}", join(detected, "${X}")];
  for (const pin of [undefined, pinned]) {
    const folders = state({ home, designiqRoot: detected });
    if (pin !== undefined) assert.ok(folders.pin(pin).ok);
    for (const root of unusable) {
      for (const write of [false, true]) {
        const answer = await folders.resolve({ root, write });
        assert.ok(
          !answer.ok && answer.code === "folder/invalid-root",
          `${root} (write ${write}, pin ${pin ?? "none"}): ${JSON.stringify(answer)}`,
        );
      }
    }
  }
  // "${" is no mark of its own: a folder of that name is a folder like any other
  const literal = join(detected, "processes", "${X}");
  mkdirSync(literal);
  const named = await state({ home }).resolve({ root: literal, write: true });
  assert.ok(named.ok && named.root === detected && named.via === "root", "a real folder named ${X}");
  // a blank `root` names no folder: the call goes on as without one
  const blank = await state({ home, designiqRoot: detected }).resolve({ root: "  ", write: true });
  assert.ok(blank.ok && blank.root === detected && blank.via === "a", "a blank root is no root");
});

test("the $HOME ceiling: no search reaches the home folder or above it, and neither is ever a root", async () => {
  const { base, home } = sandbox();
  // a stray designiq.yml in the home folder and one above it
  writeFileSync(join(home, "designiq.yml"), "models: .\n");
  writeFileSync(join(base, "designiq.yml"), "models: .\n");
  const project = join(home, "projects", "x");
  mkdirSync(project, { recursive: true });
  assert.equal(findContentRoot(project, fsFolderProbe, home), undefined);
  const answer = await state({ home, claudeProjectDir: project, cwd: project }).resolve();
  assert.ok(!answer.ok && answer.code === "folder/not-found");
  const folders = state({ home });
  for (const path of [home, base]) {
    const pinned = folders.pin(path);
    assert.ok(!pinned.ok && pinned.code === "folder/invalid-root", path);
  }
  assert.equal(refusedRoot("/", home), "is a filesystem root");
  assert.equal(refusedRoot(home, home), "is the home folder");
  assert.equal(refusedRoot(base, home), "is a folder above the home folder");
  assert.equal(refusedRoot(join(home, "x"), home), undefined);
});

test("outside the home folder the search stops below the filesystem root", async () => {
  const { base, home, repo } = sandbox();
  const outside = repo("elsewhere/repo");
  const deep = join(outside, "processes", "deep");
  mkdirSync(deep, { recursive: true });
  assert.equal(findContentRoot(deep, fsFolderProbe, home), outside);
  assert.equal(findContentRoot(join(base, "elsewhere"), fsFolderProbe, home), undefined);
});

test("the root id round trip: <basename>@<8 hex>, only for roots this process used that still hold designiq.yml", async () => {
  const { home, repo } = sandbox();
  const root = repo("home/models-repo");
  const other = repo("home/other");
  const folders = state({ home, cwd: root });
  const answer = await folders.resolve();
  assert.ok(answer.ok);
  assert.match(answer.id, /^models-repo@[0-9a-f]{8}$/);
  assert.equal(answer.id, rootIdOf(root));
  assert.equal(folders.rootForId(answer.id), root);
  // a root this process never used does not map back, though its id is well-formed
  assert.equal(folders.rootForId(rootIdOf(other)), undefined);
  const widget = await folders.resolveForWidget({ repo: answer.id });
  assert.ok(widget.ok && widget.root === root && widget.via === "widget");
  const stranger = await folders.resolveForWidget({ repo: rootIdOf(other) });
  assert.ok(!stranger.ok && stranger.code === "folder/unknown-repo");
  // a root that lost its designiq.yml maps back no more, and a widget's call by its id says the folder is gone
  rmSync(join(root, "designiq.yml"));
  assert.equal(folders.rootForId(answer.id), undefined);
  assert.deepEqual(await folders.resolveForWidget({ repo: answer.id }), {
    ok: false,
    code: "folder/gone",
    message: `The folder ${root} this model was opened in holds no designiq.yml any more; open the model again.`,
  });
  // renamed: gone too, in the words of a folder that does not exist
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  renameSync(root, `${root}-2024`);
  assert.deepEqual(await folders.resolveForWidget({ repo: answer.id }), {
    ok: false,
    code: "folder/gone",
    message: `The folder ${root} this model was opened in does not exist any more (renamed, moved or unmounted); open the model again.`,
  });
  // a root id of a folder this process never used stays unknown
  const never = await folders.resolveForWidget({ repo: rootIdOf(other) });
  assert.ok(!never.ok && never.code === "folder/unknown-repo");
});

test("an open modeler stays with its folder: another conversation's use_folder does not redirect it", async () => {
  const { home, repo } = sandbox();
  const first = repo("home/first");
  const second = repo("home/second");
  const folders = state({ home, cwd: first }, { kind: "mcpb" });
  const opened = await folders.resolve();
  assert.ok(opened.ok && opened.root === first);
  folders.pin(second);
  const save = await folders.resolveForWidget({ repo: opened.id });
  assert.ok(save.ok && save.root === first);
  // the widget's first read without an id goes where the open call's root says
  const firstRead = await folders.resolveForWidget({ root: first });
  assert.ok(firstRead.ok && firstRead.root === first);
});

test("a widget's exactRoot reads from that very folder while it holds a designiq.yml and never searches upward: a folder renamed or without its designiq.yml is refused, a root id wins", async () => {
  const { base, home, repo } = sandbox();
  const parent = repo("home/work");
  const models = repo("home/work/models");
  const other = repo("home/other");
  // the process that answers the widget detects another folder of its own and never used `models`
  const folders = state({ home, cwd: other }, { kind: "mcpb" });
  const exact = await folders.resolveForWidget({ exactRoot: models });
  assert.ok(exact.ok && exact.root === models && exact.via === "widget", "the folder itself");
  assert.equal(folders.rootForId(rootIdOf(models)), models, "used: its root id maps back now");
  // a root id wins over it, as over `root`
  const byId = await folders.resolveForWidget({ repo: rootIdOf(models), exactRoot: other });
  assert.ok(byId.ok && byId.root === models);
  // a folder inside a repository is no content root itself: never searched upward
  const below = await folders.resolveForWidget({ exactRoot: join(models, "processes") });
  assert.ok(!below.ok && below.code === "folder/gone", "a folder below the root");
  assert.match(below.message, /holds no designiq\.yml/);
  // its designiq.yml removed: refused, never the parent's
  rmSync(join(models, "designiq.yml"));
  const lost = await folders.resolveForWidget({ exactRoot: models });
  assert.ok(!lost.ok && lost.code === "folder/gone", "no designiq.yml there any more");
  assert.equal(
    lost.message,
    `The folder ${models} this model was opened in holds no designiq.yml any more; open the model again.`,
  );
  // `root` searches upward to the parent's, which exactRoot never does
  const climbed = await folders.resolveForWidget({ root: models });
  assert.ok(climbed.ok && climbed.root === parent, "fixture: `root` climbs");
  // renamed: refused
  const renamed = await folders.resolveForWidget({ exactRoot: join(base, "home/gone") });
  assert.ok(!renamed.ok && renamed.code === "folder/gone");
  assert.equal(
    renamed.message,
    `The folder ${join(base, "home/gone")} this model was opened in does not exist any more (renamed, moved or unmounted); open the model again.`,
  );
  // a relative path or the home folder names no content root
  for (const bad of ["work/models", home]) {
    const refused = await folders.resolveForWidget({ exactRoot: bad });
    assert.ok(!refused.ok && refused.code === "folder/gone", bad);
  }
  // a blank one names none: the first read's rules as before
  const blank = await folders.resolveForWidget({ exactRoot: " " });
  assert.ok(blank.ok && blank.root === other, "detection");
});

test("a folder whose designiq.yml cannot be checked just now (a stat that fails with EIO, say) is no gone folder: exactRoot and its root id are refused as unreadable, never folder/gone or folder/unknown-repo, and both work again once it reads", async () => {
  const { home, repo } = sandbox();
  const models = repo("home/work/models");
  const other = repo("home/other");
  let failing: string | undefined;
  const probe: FolderProbe = {
    ...fsFolderProbe,
    contentState: (dir) =>
      failing !== undefined && dir === models ? { unreadable: failing } : fsFolderProbe.contentState(dir),
  };
  const folders = new FolderState({ kind: "mcpb", env: { cwd: other, home }, probe, roots: noRoots });
  const exact = await folders.resolveForWidget({ exactRoot: models });
  assert.ok(exact.ok && exact.root === models, "fixture: read once");
  const words = `designIQ could not read the folder ${models} just now (EIO); try again.`;
  failing = "EIO";
  const again = await folders.resolveForWidget({ exactRoot: models });
  assert.deepEqual(again, { ok: false, code: "folder/unreadable", message: words }, "exactRoot");
  const byId = await folders.resolveForWidget({ repo: exact.id });
  assert.deepEqual(byId, { ok: false, code: "folder/unreadable", message: words }, "its root id");
  assert.equal(folders.rootForId(exact.id), undefined, "no root to act on meanwhile");
  failing = undefined;
  const back = await folders.resolveForWidget({ repo: exact.id });
  assert.ok(back.ok && back.root === models, "its root id maps back once it reads");
  assert.equal(folders.rootForId(exact.id), models);
});

test("folder/unreadable says what helps: a denial (EACCES, EPERM: a macOS privacy setting, say) needs access first, an error that passes a retry, any other a look at the folder", async () => {
  const { home, repo } = sandbox();
  const models = repo("home/models");
  const code: { now?: string } = {};
  const probe: FolderProbe = {
    ...fsFolderProbe,
    contentState: (dir) =>
      code.now !== undefined && dir === models ? { unreadable: code.now } : fsFolderProbe.contentState(dir),
  };
  const folders = new FolderState({ kind: "mcpb", env: { cwd: home, home }, probe, roots: noRoots });
  const denied = (c: string): string =>
    `designIQ is not allowed to read the folder ${models} (${c}); once the user allows it (on a Mac: System ` +
    "Settings, Privacy & Security, Files and Folders), try again.";
  const passing = (c: string): string => `designIQ could not read the folder ${models} just now (${c}); try again.`;
  const other = (c: string): string =>
    `designIQ could not read the folder ${models} (${c}); check that folder, then try again.`;
  const cases: Array<[string, string]> = [
    ["EACCES", denied("EACCES")],
    ["EPERM", denied("EPERM")],
    ["EIO", passing("EIO")],
    ["EMFILE", passing("EMFILE")],
    ["ENFILE", passing("ENFILE")],
    ["EBUSY", passing("EBUSY")],
    ["EAGAIN", passing("EAGAIN")],
    ["ELOOP", other("ELOOP")],
    ["ENAMETOOLONG", other("ENAMETOOLONG")],
    ["ESTALE", other("ESTALE")],
  ];
  for (const [c, words] of cases) {
    code.now = c;
    const answer = await folders.resolveForWidget({ exactRoot: models });
    assert.deepEqual(answer, { ok: false, code: "folder/unreadable", message: words }, c);
  }
});

test("the fs probe tells a missing contract file from one it cannot check: absent for ENOENT, ENOTDIR, a folder that is gone or a folder named designiq.yml; unreadable with the code otherwise", () => {
  const { base, repo } = sandbox();
  const root = repo("home/models");
  assert.equal(fsFolderProbe.contentState(root), "present");
  assert.equal(fsFolderProbe.contentState(join(base, "home/gone")), "absent", "no folder");
  const file = join(base, "home/file");
  writeFileSync(file, "x\n");
  assert.equal(fsFolderProbe.contentState(file), "absent", "a file, not a folder");
  const named = join(base, "home/named");
  mkdirSync(join(named, "designiq.yml"), { recursive: true });
  assert.equal(fsFolderProbe.contentState(named), "absent", "a folder named designiq.yml is no contract file");
  for (const code of ["EACCES", "EPERM", "EIO", "EMFILE", "EBUSY"]) {
    const f = fault(fs, "statSync", (_n, args) => (args[0] === join(root, "designiq.yml") ? code : undefined));
    try {
      assert.deepEqual(fsFolderProbe.contentState(root), { unreadable: code }, code);
    } finally {
      f.restore();
    }
  }
  for (const code of ["ENOENT", "ENOTDIR"]) {
    const f = fault(fs, "statSync", (_n, args) => (args[0] === join(root, "designiq.yml") ? code : undefined));
    try {
      assert.equal(fsFolderProbe.contentState(root), "absent", code);
    } finally {
      f.restore();
    }
  }
  rmSync(join(root, "designiq.yml"));
  assert.equal(fsFolderProbe.contentState(root), "absent", "removed");
});

test("a designiq.yml the upward search cannot check just now (EIO, say) stops it there: `root`, use_folder and rules a, b and d never climb past it to a parent repository; a pinned or detected folder is kept and refused meanwhile", async () => {
  const { home, repo } = sandbox();
  const parent = repo("home/work");
  const inner = repo("home/work/models");
  const deep = join(inner, "processes");
  let failing: string | undefined;
  const probe: FolderProbe = {
    ...fsFolderProbe,
    contentState: (dir) =>
      failing !== undefined && dir === inner ? { unreadable: failing } : fsFolderProbe.contentState(dir),
  };
  const folders = (env: Partial<FolderEnv> = {}) =>
    new FolderState({ kind: "plugin", env: { cwd: home, home, ...env }, probe, roots: noRoots });
  failing = "EIO";
  assert.equal(findContentRoot(inner, probe, home), undefined, "findContentRoot: not the parent");
  assert.equal(findContentRoot(deep, probe, home), undefined, "findContentRoot from below: not the parent");
  for (const start of [inner, deep]) {
    const answer = await folders().resolve({ root: start });
    assert.deepEqual(
      answer,
      {
        ok: false,
        code: "folder/unreadable",
        message: `\`root\`: designIQ could not read ${join(inner, "designiq.yml")} just now (EIO); try again.`,
      },
      `root ${start}`,
    );
    const pinned = folders().pin(start);
    assert.deepEqual(
      pinned,
      {
        ok: false,
        code: "folder/unreadable",
        message: `use_folder: designIQ could not read ${join(inner, "designiq.yml")} just now (EIO); try again.`,
      },
      `use_folder ${start}`,
    );
  }
  // a denial (a macOS privacy setting, say): access first, then a retry
  failing = "EPERM";
  assert.deepEqual(
    await folders().resolve({ root: deep }),
    {
      ok: false,
      code: "folder/unreadable",
      message:
        `\`root\`: designIQ is not allowed to read ${join(inner, "designiq.yml")} (EPERM); once the user allows it ` +
        "(on a Mac: System Settings, Privacy & Security, Files and Folders), try again.",
    },
    "root, EPERM",
  );
  failing = "EIO";
  for (const id of ["a", "b", "d"] as const) {
    const outcome = upwardRule(id, deep, probe, home);
    assert.deepEqual(
      [outcome.roots, outcome.note],
      [[], `could not read designiq.yml at ${inner} (EIO)`],
      `rule ${id}: no root, and why`,
    );
  }
  const detected = await folders({ claudeProjectDir: deep }).resolve();
  assert.ok(!detected.ok || detected.root !== parent, "detection: never the parent");
  // a pinned folder whose designiq.yml cannot be checked just now: refused, and the pin stays
  failing = undefined;
  const withPin = folders({ cwd: parent });
  assert.ok(withPin.pin(inner).ok, "fixture: pinned");
  failing = "EIO";
  const meanwhile = await withPin.resolve();
  assert.deepEqual(meanwhile, {
    ok: false,
    code: "folder/unreadable",
    message: `designIQ could not read the folder ${inner} just now (EIO); try again.`,
  });
  failing = undefined;
  const after = await withPin.resolve();
  assert.ok(after.ok && after.root === inner && after.via === "pin", "the pin stays");
  // a detected folder: refused meanwhile, never detected anew (which would climb or take another rule's folder)
  const detecting = folders({ claudeProjectDir: inner });
  const first = await detecting.resolve();
  assert.ok(first.ok && first.root === inner && first.via === "b", "fixture: detected");
  failing = "EIO";
  const detectedMeanwhile = await detecting.resolve();
  assert.deepEqual(detectedMeanwhile, {
    ok: false,
    code: "folder/unreadable",
    message: `designIQ could not read the folder ${inner} just now (EIO); try again.`,
  });
  failing = undefined;
  const back = await detecting.resolve();
  assert.ok(back.ok && back.root === inner && back.via === "b", "detected as before");
  // a designiq.yml that is gone still climbs, like git: only one that cannot be checked stops the search
  rmSync(join(inner, "designiq.yml"));
  const climbed = await folders().resolve({ root: inner });
  assert.ok(climbed.ok && climbed.root === parent, "a missing designiq.yml: the parent's");
});

test("a detected folder whose designiq.yml cannot be checked just now is detected again when detection is due anyway (a client without listChanged is asked on every call): the root it offers in its place is used", async () => {
  const { home, repo } = sandbox();
  const share = repo("home/share/repo");
  const work = repo("home/work/repo");
  let offered = [share];
  /** the code a stat of the share's designiq.yml fails with, once it does */
  const shareStat: { failing?: string } = {};
  const probe: FolderProbe = {
    ...fsFolderProbe,
    contentState: (dir) =>
      shareStat.failing !== undefined && dir === share
        ? { unreadable: shareStat.failing }
        : fsFolderProbe.contentState(dir),
  };
  const polled = async (): Promise<RootsAnswer> => ({
    supported: true,
    listChanged: false,
    uris: offered.map((f) => pathToFileURL(f).href),
  });
  const folders = new FolderState({ kind: "plugin", env: { cwd: home, home }, probe, roots: polled });
  const first = await folders.resolve();
  assert.ok(first.ok && first.root === share && first.via === "c", "fixture: the client's root, detected");
  // the share stops answering (EIO on a disconnected mount) and the client offers another root now
  shareStat.failing = "EIO";
  offered = [work];
  for (const call of [1, 2]) {
    const now = await folders.resolve();
    assert.ok(now.ok && now.root === work && now.via === "c", `call ${call}: the root the client offers now`);
  }
});

test("detection stops at a designiq.yml it cannot check just now: no later rule's folder and no other root the client offers takes its place, and once it reads it decides as before; a recent folder it cannot check counts as one more recent folder, never as the only one", async () => {
  const { home, repo } = sandbox();
  /** the folders whose designiq.yml a stat cannot check now, with the error code */
  const failing = new Map<string, string>();
  const probe: FolderProbe = {
    ...fsFolderProbe,
    contentState: (dir) => {
      const code = failing.get(dir);
      return code !== undefined ? { unreadable: code } : fsFolderProbe.contentState(dir);
    },
  };
  const contract = (dir: string): string => join(dir, "designiq.yml");
  const unreadable = (answer: Awaited<ReturnType<FolderState["resolve"]>>, dir: string, name: string): void => {
    assert.ok(!answer.ok, `${name}: refused, got ${JSON.stringify(answer)}`);
    assert.equal(answer.code, "folder/unreadable", name);
    assert.ok(answer.message.includes(contract(dir)), `${name}: names the file (${answer.message})`);
  };
  // rule a: DESIGNIQ_ROOT, while the working directory is another repository (rule d)
  {
    const named = repo("home/named");
    const cwd = repo("home/cwd");
    const folders = new FolderState({ kind: "plugin", env: { cwd, home, designiqRoot: named }, probe, roots: noRoots });
    failing.set(named, "EACCES");
    unreadable(await folders.resolve({ write: true }), named, "rule a");
    const report = await folders.report();
    assert.deepEqual(report.unreadable, { rule: "a", dir: named, code: "EACCES" }, "rule a: whereami");
    assert.equal(report.detected, undefined, "rule a: nothing detected");
    failing.delete(named);
    const after = await folders.resolve({ write: true });
    assert.ok(after.ok && after.root === named && after.via === "a", "rule a: readable again, its folder");
  }
  // rule c: two roots the client offers, one unreadable
  {
    const a = repo("home/a");
    const b = repo("home/b");
    const folders = new FolderState({ kind: "plugin", env: { cwd: home, home }, probe, roots: roots(a, b) });
    failing.set(b, "EIO");
    const answer = await folders.resolve({ write: true });
    unreadable(answer, b, "rule c");
    assert.equal(
      !answer.ok && answer.message,
      `designIQ could not read ${contract(b)} just now (EIO); try again. Rule c (MCP roots) found that folder, so ` +
        "designIQ uses no other folder in its place.",
      "rule c: the words",
    );
    const c = (await folders.report()).rules.find((r) => r.id === "c");
    assert.equal(
      c && ruleLine(c),
      `c MCP roots: 2 root(s) from roots/list -> ${a}; could not read designiq.yml at ${b} (EIO)`,
      "rule c: whereami says why",
    );
    failing.delete(b);
    const after = await folders.resolve();
    assert.ok(!after.ok && after.code === "folder/candidates", "rule c: readable again, the two candidates");
  }
  // rule e, the mcpb kind: two recent folders, one unreadable, are two, and a lone one is never used meanwhile
  {
    const recent = repo("home/recent");
    const second = repo("home/second");
    const mcpb = (recents: string[]) =>
      new FolderState({
        kind: "mcpb",
        env: { cwd: "/", home },
        probe,
        roots: noRoots,
        places: placesFor(home, { recents }).places,
      });
    failing.set(second, "EACCES");
    const several = await mcpb([recent, second]).resolve({ write: true });
    assert.ok(!several.ok && several.code === "folder/not-found", "rule e: two recent folders, the user picks one");
    const alone = mcpb([second]);
    unreadable(await alone.resolve(), second, "rule e, alone");
    failing.delete(second);
    const after = await alone.resolve();
    assert.ok(after.ok && after.root === second && after.via === "e", "rule e: readable again, the only one");
  }
});

test("a write with `root` whose designiq.yml a stat cannot check just now is refused, and nothing is written in the parent repository or the folder; a read is refused too", async (t) => {
  const { home, repo } = sandbox();
  const parent = repo("home/work");
  const inner = repo("home/work/models");
  const engine: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this test")) };
  const { server } = createLocalServer({
    kind: "plugin",
    version: "0.0.0-test",
    env: { cwd: home, home },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn: engine, runner: new InlineRunner({}) },
    log: () => undefined,
    runtime: {
      pid: 0,
      node: process.version,
      platform: "test",
      startedAt: "",
      kindSource: "test",
      envNames: [],
      build: { from: "source", commit: null },
    },
  });
  const client = new Client({ name: "designiq-folder-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  t.after(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const text = ((r.content ?? []) as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n");
    return { isError: r.isError === true, text };
  };
  const contract = join(inner, "designiq.yml");
  const words = `\`root\`: designIQ could not read ${contract} just now (EIO); try again.`;
  const f = fault(fs, "statSync", (_n, args) => (args[0] === contract ? "EIO" : undefined));
  try {
    const created = await call("create_model", { path: "processes/new.bpmn", root: inner });
    const listed = await call("list_models", { root: inner });
    assert.ok(f.calls() > 0, "fixture: the stat failed");
    assert.equal(created.isError, true, "create_model: refused");
    assert.ok(created.text.startsWith(words), `create_model: says why (${created.text.split("\n")[0]})`);
    assert.equal(listed.isError, true, "list_models: refused");
    assert.ok(listed.text.startsWith(words), "list_models: says why");
  } finally {
    f.restore();
  }
  assert.ok(!existsSync(join(parent, "processes/new.bpmn")), "nothing in the parent repository");
  assert.ok(!existsSync(join(inner, "processes/new.bpmn")), "nothing in the folder either");
  const later = await call("create_model", { path: "processes/new.bpmn", root: inner });
  assert.equal(later.isError, false, "once it reads, the write goes to the folder");
  assert.ok(existsSync(join(inner, "processes/new.bpmn")), "there");
});

test("mcpb kind: two conversations, a pin in one, a write without root in the other is refused", async () => {
  const { home, repo } = sandbox();
  const mine = repo("home/mine");
  const theirs = repo("home/theirs");
  const folders = state({ home, cwd: mine }, { kind: "mcpb" });
  // conversation A writes before any pin: one root, allowed
  const before = await folders.resolve({ write: true });
  assert.ok(before.ok && before.root === mine);
  // conversation B pins its folder
  assert.ok(folders.pin(theirs).ok);
  // conversation A writes again without root: refused, whatever folder it means
  const refused = await folders.resolve({ write: true });
  assert.ok(!refused.ok && refused.code === "folder/root-required");
  // reads still go to the folder in use; a write with root goes where root says
  const read = await folders.resolve();
  assert.ok(read.ok && read.root === theirs);
  const write = await folders.resolve({ write: true, root: mine });
  assert.ok(write.ok && write.root === mine);
});

test("mcpb kind: having used two roots needs root for a write too; the plugin kind does not", async () => {
  const { home, repo } = sandbox();
  const one = repo("home/one");
  const two = repo("home/two");
  for (const kind of ["mcpb", "plugin"] as const) {
    const folders = state({ home, cwd: one }, { kind });
    assert.ok((await folders.resolve({ root: two })).ok);
    assert.ok((await folders.resolve()).ok);
    assert.equal(folders.usedCount, 2);
    const write = await folders.resolve({ write: true });
    if (kind === "mcpb") assert.ok(!write.ok && write.code === "folder/root-required", kind);
    else assert.ok(write.ok && write.root === one, kind);
  }
});

test("mcpb kind: a roots change between a read and a write does not carry the write into the new folder", async () => {
  const { home, repo } = sandbox();
  const a = repo("home/a");
  const b = repo("home/b");
  let current = a;
  const folders = state(
    { home },
    {
      kind: "mcpb",
      roots: async () => ({ supported: true, listChanged: true, uris: [pathToFileURL(current).href] }),
    },
  );
  const read = await folders.resolve();
  assert.ok(read.ok && read.root === a && read.via === "c");
  current = b;
  await folders.rootsChanged();
  const write = await folders.resolve({ write: true });
  assert.ok(!write.ok && write.code === "folder/root-required", "the first write after the switch needs root");
  assert.match(write.message, /serves more than one folder/);
  const named = await folders.resolve({ write: true, root: b });
  assert.ok(named.ok && named.root === b);
  // a process that has used one folder only keeps writing there without root
  const fresh = state({ home, cwd: a }, { kind: "mcpb" });
  assert.ok((await fresh.resolve()).ok);
  const again = await fresh.resolve({ write: true });
  assert.ok(again.ok && again.root === a);
});

test("mcpb kind: a pin on the folder already in use still needs root for a write, and says the pin is why", async () => {
  const { home, repo } = sandbox();
  const only = repo("home/only");
  const folders = state({ home, cwd: only }, { kind: "mcpb" });
  assert.ok((await folders.resolve({ write: true })).ok, "one folder, no pin: a write without root");
  assert.ok(folders.pin(only).ok);
  assert.equal(folders.usedCount, 1, "still one folder");
  const write = await folders.resolve({ write: true });
  assert.ok(!write.ok && write.code === "folder/root-required");
  assert.match(write.message, /pinned with use_folder in this designIQ process, possibly by another conversation/);
  assert.doesNotMatch(write.message, /more than one folder/, "not the reason here");
});

test("a pin or root is held against the client's roots even when no detection ran before", async () => {
  const { home, repo } = sandbox();
  const offered = repo("home/offered");
  const elsewhere = repo("home/elsewhere");
  const pinnedFirst = state({ home }, { roots: roots(offered) });
  assert.ok(pinnedFirst.pin(elsewhere).ok, "use_folder is the first folder call");
  const write = await pinnedFirst.resolve({ write: true });
  assert.ok(!write.ok && write.code === "folder/outside-roots", "the same as after a detection");
  const explicitFirst = state({ home }, { roots: roots(offered) });
  const read = await explicitFirst.resolve({ root: elsewhere });
  assert.ok(read.ok && read.outsideRoots, "root as the first call: outside the roots, and it says so");
  // a pinned process asks for the roots again after list_changed
  let current = offered;
  const moving = state(
    { home },
    { roots: async () => ({ supported: true, listChanged: true, uris: [pathToFileURL(current).href] }) },
  );
  assert.ok((await moving.resolve()).ok);
  assert.ok(moving.pin(elsewhere).ok);
  assert.ok(!(await moving.resolve({ write: true })).ok, "outside the roots");
  current = elsewhere;
  await moving.rootsChanged();
  const inside = await moving.resolve({ write: true });
  assert.ok(inside.ok && inside.root === elsewhere && !inside.outsideRoots, "inside the new roots");
});

test("a repository outside every root the client offers needs root for a write", async () => {
  const { home, repo } = sandbox();
  const offered = repo("home/offered");
  const elsewhere = repo("home/elsewhere");
  const folders = state({ home }, { roots: roots(offered) });
  assert.ok((await folders.resolve()).ok);
  folders.pin(elsewhere);
  const read = await folders.resolve();
  assert.ok(read.ok && read.outsideRoots);
  const write = await folders.resolve({ write: true });
  assert.ok(!write.ok && write.code === "folder/outside-roots");
  const explicit = await folders.resolve({ write: true, root: elsewhere });
  assert.ok(explicit.ok && explicit.root === elsewhere);
  // a repository that holds a root (launched in a subfolder) is not outside it
  const sub = join(offered, "processes");
  const inside = state({ home }, { roots: roots(sub) });
  const answer = await inside.resolve({ write: true });
  assert.ok(answer.ok && answer.root === offered && !answer.outsideRoots);
});

test("roots: re-asked on every call without listChanged, and after list_changed", async () => {
  const { home, repo } = sandbox();
  const one = repo("home/one");
  const two = repo("home/two");
  let current = one;
  let asked = 0;
  const polled = new FolderState({
    kind: "mcpb",
    env: { home, cwd: home },
    probe: fsFolderProbe,
    roots: async () => {
      asked++;
      return { supported: true, listChanged: false, uris: [pathToFileURL(current).href] };
    },
  });
  const a = await polled.resolve();
  assert.ok(a.ok && a.root === one);
  current = two;
  const b = await polled.resolve();
  assert.ok(b.ok && b.root === two, "a client without listChanged is asked again");
  assert.equal(asked, 2);

  current = one;
  asked = 0;
  const notified = new FolderState({
    kind: "mcpb",
    env: { home, cwd: home },
    probe: fsFolderProbe,
    roots: async () => {
      asked++;
      return { supported: true, listChanged: true, uris: [pathToFileURL(current).href] };
    },
  });
  assert.ok((await notified.resolve()).ok);
  current = two;
  const same = await notified.resolve();
  assert.ok(same.ok && same.root === one, "without a notification the folder stays");
  await notified.rootsChanged();
  const moved = await notified.resolve();
  assert.ok(moved.ok && moved.root === two);
  const report = await notified.report(two);
  assert.equal(report.kind, "mcpb");
  assert.equal(report.otherRoots, 1, "the mcpb kind reports only the count of other roots");
  assert.ok(report.rootsHistory.length >= 2);
});

test("a roots request that never answers times out and detection goes on", async () => {
  const { home, repo } = sandbox();
  const root = repo("home/cwd-repo");
  const folders = new FolderState({
    kind: "plugin",
    env: { home, cwd: root },
    probe: fsFolderProbe,
    roots: () => new Promise<RootsAnswer>(() => undefined),
    rootsTimeoutMs: 50,
  });
  const answer = await folders.resolve();
  assert.ok(answer.ok && answer.root === root && answer.via === "d");
  const report = await folders.report(root);
  assert.ok(report.rootsHistory.some((h) => h.result.startsWith("failed:")));
  assert.deepEqual(report.otherRoots, [], "the plugin kind reports the other roots' paths");
});

// ── the designIQ workspace and the recent folders ──────────────────────────

test("no folder named and none found: the start answer offers the designIQ workspace, made only after a yes", async () => {
  const { home } = sandbox();
  const { places, workspace } = placesFor(home);
  const answer = await state({ home, cwd: "/" }, { kind: "mcpb", places }).resolve();
  assert.ok(!answer.ok && answer.code === "folder/not-found", JSON.stringify(answer));
  assert.ok(
    answer.message.includes(
      `- the designIQ workspace ${workspace} (created with its designiq.yml when they say yes): call ` +
        `init_content_repo with path "${workspace}" and confirmed: true once they said yes.`,
    ),
    answer.message,
  );
  assert.ok(
    answer.message.includes("- a folder that has a designiq.yml already: call use_folder"),
    "and the existing route",
  );
  assert.deepEqual(answer.facts?.workspace, { path: workspace, exists: false, hasConfig: false });
  assert.deepEqual(answer.facts?.recents, []);
  assert.deepEqual(answer.facts?.setUp, [], "the workspace is no folder the session named");

  mkdirSync(workspace);
  const empty = await state({ home, cwd: "/" }, { kind: "mcpb", places }).resolve();
  assert.ok(!empty.ok);
  assert.ok(
    empty.message.includes(
      `- the designIQ workspace ${workspace} (designiq.yml is written there when they say yes): call ` +
        `init_content_repo with path "${workspace}"`,
    ),
    "a workspace folder without designiq.yml",
  );
  assert.deepEqual(empty.facts?.workspace, { path: workspace, exists: true, hasConfig: false });

  writeFileSync(join(workspace, "designiq.yml"), "models: .\n");
  const ready = await state({ home, cwd: "/" }, { places }).resolve();
  assert.ok(!ready.ok);
  assert.ok(
    ready.message.includes(`- the designIQ workspace ${workspace}: call use_folder with path "${workspace}".`),
    "a workspace with designiq.yml: use_folder",
  );
  assert.ok(!ready.message.includes("init_content_repo"), "nothing to set up");
  assert.deepEqual(ready.facts?.workspace, { path: workspace, exists: true, hasConfig: true });
});

test("the start answer lists a folder the session named first, then the recent folders, then the workspace", async () => {
  const { base, home, repo } = sandbox();
  const one = repo("home/one");
  const two = repo("home/two");
  const gone = join(home, "gone");
  mkdirSync(gone);
  const outside = repo("outside");
  const project = join(home, "project");
  mkdirSync(project);
  const { places, workspace } = placesFor(home, { recents: [two, gone, one, "relative/x", home, two, outside] });
  writeFileSync(join(home, "designiq.yml"), "models: .\n");
  for (const kind of ["plugin", "mcpb"] as const) {
    const answer = await state({ home, claudeProjectDir: project, cwd: base }, { kind, places }).resolve();
    assert.ok(!answer.ok && answer.code === "folder/not-found", kind);
    const at = (words: string): number => {
      const i = answer.message.indexOf(words);
      assert.ok(i >= 0, `${kind}: ${words}`);
      return i;
    };
    const order = [
      at(`- designIQ set up in ${project} (the project folder of this session)`),
      at(`- a recent designIQ folder ${two}: call use_folder with path "${two}".`),
      at(`- a recent designIQ folder ${one}: call use_folder with path "${one}".`),
      at(`- a recent designIQ folder ${outside}: call use_folder with path "${outside}".`),
      at(`- the designIQ workspace ${workspace} (created`),
      at("- a folder that has a designiq.yml already"),
    ];
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
      `${kind}: in this order`,
    );
    assert.deepEqual(
      answer.facts?.recents,
      [two, one, outside],
      `${kind}: once each; never a folder without designiq.yml, a relative path or the home folder`,
    );
  }
});

test("a workspace designIQ does not offer: the start answer says why and offers no init there", async () => {
  const { base, home } = sandbox();
  const path = join(base, "Documents", "designIQ");
  const reason = `lies in ${join(base, "Documents")}, a folder macOS guards with a permission prompt and OneDrive may move`;
  const { places } = placesFor(home, { workspace: { ok: false, path, reason } });
  const folders = state({ home, cwd: "/" }, { kind: "mcpb", places });
  const answer = await folders.resolve();
  assert.ok(!answer.ok && answer.code === "folder/not-found");
  assert.ok(answer.message.includes(`No designIQ workspace is offered: ${path} ${reason}.`), answer.message);
  assert.ok(!answer.message.includes("init_content_repo"), "no offer");
  assert.match(answer.message, /Ask the user for the folder that holds their designIQ models/);
  assert.deepEqual(answer.facts?.workspace, { path, refused: reason });
  assert.ok(
    !(await folders.namedFolders()).some((o) => o.path === path),
    "and init_content_repo takes no yes in the chat for it",
  );
});

test("`root` or use_folder on the designIQ workspace before it exists: the answer offers to make it", async () => {
  const { home } = sandbox();
  const { places, workspace } = placesFor(home);
  const folders = state({ home, cwd: "/" }, { kind: "mcpb", places });
  const answer = await folders.resolve({ root: "~/designIQ" });
  assert.ok(!answer.ok && answer.code === "folder/invalid-root");
  assert.ok(answer.message.includes(`the folder ${workspace} does not exist`), answer.message);
  assert.ok(answer.message.includes(`init_content_repo with path "${workspace}" and confirmed: true`), "the offer");
  assert.deepEqual(answer.facts?.workspace, { path: workspace, exists: false, hasConfig: false });
  // any other missing folder: refused as before
  const other = await folders.resolve({ root: "~/elsewhere" });
  assert.ok(!other.ok && other.code === "folder/invalid-root" && other.facts === undefined);
});

test("init_content_repo's yes in the chat counts for the designIQ workspace, even before it exists", async () => {
  const { home } = sandbox();
  const { places, workspace } = placesFor(home);
  const folders = state({ home, cwd: "/" }, { kind: "mcpb", places });
  assert.deepEqual(await folders.namedFolders(), [{ path: workspace, source: "the designIQ workspace" }]);
  assert.ok(folders.namesWorkspace(join(home, "designIQ")));
  assert.ok(!folders.namesWorkspace(join(home, "designiq")), "a case-sensitive platform: another folder");
  const insensitive = state({ home }, { places: { ...places, caseInsensitive: true } });
  assert.ok(insensitive.namesWorkspace(join(home, "DESIGNIQ")), "macOS and Windows: the same folder");
});

test("every folder a call resolves to becomes a recent folder, once per process", async () => {
  const { home, repo } = sandbox();
  const detected = repo("home/detected");
  const argued = repo("home/argued");
  const pinned = repo("home/pinned");
  const { places, remembered } = placesFor(home);
  const folders = state({ home, cwd: detected }, { places });
  assert.ok((await folders.resolve()).ok);
  assert.ok((await folders.resolve({ write: true })).ok);
  assert.ok((await folders.resolve({ root: argued })).ok);
  assert.ok(folders.pin(pinned).ok);
  assert.ok((await folders.resolve()).ok);
  folders.remember(argued);
  assert.deepEqual(remembered, [detected, argued, pinned], "each once, in the order of first use");
  const refused = await state({ home, cwd: "/" }, { places }).resolve();
  assert.ok(!refused.ok);
  assert.equal(remembered.length, 3, "nothing found: nothing remembered");
});

test("whereami: the workspace, and the recent folders by path in both kinds, as every start answer lists them", async () => {
  const { home, repo } = sandbox();
  const one = repo("home/one");
  const two = repo("home/two");
  for (const kind of ["plugin", "mcpb"] as const) {
    const { places, workspace } = placesFor(home, { recents: [one] });
    const folders = state({ home, cwd: one }, { kind, places });
    const report = await folders.report();
    assert.deepEqual(report.workspace, { path: workspace, exists: false, hasConfig: false });
    assert.deepEqual(report.recents, [one], kind);
    // a second root this process used: still a count in the mcpb kind, but the recent folders name it
    assert.ok((await folders.resolve({ root: two })).ok);
    const later = await folders.report(one);
    assert.deepEqual(later.otherRoots, kind === "mcpb" ? 1 : [two], `${kind}: the other roots`);
    assert.deepEqual(later.recents, [two, one], `${kind}: the recent folders`);
    assert.equal(report.stateFile, join(home, ".state", "state.json"));
  }
  const bare = await state({ home }).report();
  assert.equal(bare.workspace, undefined, "without places: none");
  assert.deepEqual(bare.recents, []);
  assert.equal(bare.stateFile, undefined);
});

// ── rule e: the only recent folder (mcpb kind) ──────────────────────────────

test("mcpb kind, nothing named: the only recent folder is used (rule e); `root` and the pin still win", async () => {
  const { home, repo } = sandbox();
  const recent = repo("home/recent");
  const other = repo("home/other");
  const pinned = repo("home/pinned");
  const { places } = placesFor(home, { recents: [recent] });
  // one extension process, two conversations in it (Desktop starts it once for its chats)
  const folders = state({ home, cwd: "/" }, { kind: "mcpb", places });
  const first = await folders.resolve();
  assert.ok(first.ok && first.root === recent && first.via === "e", JSON.stringify(first));
  const write = await folders.resolve({ write: true });
  assert.ok(write.ok && write.root === recent, "a write without root goes to the one folder in use");
  const report = await folders.report(recent);
  assert.deepEqual(report.detected, { root: recent, rule: "e" });
  assert.deepEqual(
    report.rules.map((r) => r.id),
    ["a", "b", "c", "d", "e"],
    "whereami lists rule e after the four",
  );
  // the second conversation names its folder: `root` wins
  const argued = await folders.resolve({ root: other });
  assert.ok(argued.ok && argued.root === other && argued.via === "root");
  // and pins one: the pin wins, and the first conversation's write without root is refused
  assert.ok(folders.pin(pinned).ok);
  const read = await folders.resolve();
  assert.ok(read.ok && read.root === pinned && read.via === "pin");
  const refused = await folders.resolve({ write: true });
  assert.ok(!refused.ok && refused.code === "folder/root-required", "the mcpb write rules stay");
  const named = await folders.resolve({ write: true, root: recent });
  assert.ok(named.ok && named.root === recent);

  // by now the recent folders are three: another process asks the user
  const three = await state({ home, cwd: "/" }, { kind: "mcpb", places }).resolve();
  assert.ok(!three.ok && three.code === "folder/not-found", "three recent folders: the start answer");
  // a process whose one recent folder is `recent`, with a client that answers roots/list with none: rule e
  const empty = state(
    { home, cwd: "/" },
    { kind: "mcpb", places: placesFor(home, { recents: [recent] }).places, roots: roots() },
  );
  const again = await empty.resolve({ write: true });
  assert.ok(again.ok && again.root === recent && again.via === "e", "an empty roots/list names no folder");
});

test("rule e never applies with roots, CLAUDE_PROJECT_DIR, two recent folders or in the plugin kind", async () => {
  const { home, repo } = sandbox();
  const recent = repo("home/recent");
  const second = repo("home/second");
  const project = join(home, "project");
  mkdirSync(project);
  const one = placesFor(home, { recents: [recent] }).places;
  const notFound = async (label: string, folders: FolderState, note: RegExp | undefined): Promise<string> => {
    const answer = await folders.resolve();
    assert.ok(!answer.ok && answer.code === "folder/not-found", `${label}: ${JSON.stringify(answer)}`);
    const e = (answer.facts?.searched as Array<{ rule: string; input: string; result: string }>).find(
      (r) => r.rule === "e",
    );
    if (note === undefined) assert.equal(e, undefined, `${label}: no rule e`);
    else assert.match(`${e?.input ?? ""} -> ${e?.result ?? ""}`, note, `${label}: rule e's line`);
    assert.ok(answer.message.includes(`- a recent designIQ folder ${recent}: call use_folder`), `${label}: listed`);
    return answer.message;
  };
  await notFound("roots", state({ home, cwd: "/" }, { kind: "mcpb", places: one, roots: roots(project) }), /skipped/);
  await notFound(
    "project",
    state({ home, claudeProjectDir: project, cwd: "/" }, { kind: "mcpb", places: one }),
    /skipped/,
  );
  await notFound("plugin", state({ home, cwd: "/" }, { kind: "plugin", places: one }), undefined);
  const two = placesFor(home, { recents: [recent, second] }).places;
  const message = await notFound("two", state({ home, cwd: "/" }, { kind: "mcpb", places: two }), /2 recent folders/);
  assert.ok(message.includes(`- a recent designIQ folder ${second}: call use_folder`), "two: both listed");
  const failed = state(
    { home, cwd: "/" },
    { kind: "mcpb", places: one, roots: async () => Promise.reject(new Error("no roots today")) },
  );
  await notFound("roots failed", failed, /skipped/);
  // the only recent folder lost its designiq.yml: nothing to use
  rmSync(join(recent, "designiq.yml"));
  const gone = await state({ home, cwd: "/" }, { kind: "mcpb", places: one }).resolve();
  assert.ok(!gone.ok && gone.code === "folder/not-found");
});

test("rule e's choice ends with its precondition: a second recent folder this process adds is asked about", async () => {
  const { home, repo } = sandbox();
  const recent = repo("home/recent");
  for (const whereamiFirst of [false, true]) {
    // the only recent folder is `recent`; then init_content_repo makes the workspace, which this process remembers
    const { places } = placesFor(home, { recents: [recent] });
    const folders = state({ home, cwd: "/" }, { kind: "mcpb", places });
    const chosen = await folders.resolve();
    assert.ok(chosen.ok && chosen.root === recent && chosen.via === "e", `${whereamiFirst}: rule e first`);
    const workspace = repo(`home/designIQ-${whereamiFirst}`);
    folders.remember(workspace);
    if (whereamiFirst) await folders.report();
    const write = await folders.resolve({ write: true });
    assert.ok(!write.ok, `whereami ${whereamiFirst}: a write without root lands in neither folder`);
    assert.equal(write.code, "folder/not-found", `whereami ${whereamiFirst}: two recent folders, the start answer`);
    assert.deepEqual(write.facts?.recents, [workspace, recent], `whereami ${whereamiFirst}: both offered`);
    const read = await folders.resolve();
    assert.ok(!read.ok && read.code === "folder/not-found", `whereami ${whereamiFirst}: a read too`);
    const named = await folders.resolve({ root: workspace, write: true });
    assert.ok(named.ok && named.root === workspace, `whereami ${whereamiFirst}: \`root\` names it`);
  }
});

test("a folder init_content_repo made counts as used, and the next call detects again", async () => {
  const { home, repo } = sandbox();
  const outer = repo("home/outer");
  const inner = join(outer, "inner");
  mkdirSync(inner);
  const { places, remembered } = placesFor(home);
  const folders = state({ home, cwd: inner }, { places });
  const first = await folders.resolve();
  assert.ok(first.ok && first.root === outer && first.via === "d", "the working directory's search finds outer");
  writeFileSync(join(inner, "designiq.yml"), "models: .\n");
  folders.created(inner);
  assert.equal(folders.rootForId(rootIdOf(inner)), inner, "its root id maps back");
  assert.equal(folders.usedCount, 2, "used by this process");
  assert.deepEqual(remembered, [outer, inner], "a recent folder");
  const next = await folders.resolve();
  assert.ok(next.ok && next.root === inner && next.via === "d", "detected again: the nearer designiq.yml");
});

test("rule e yields to a folder DESIGNIQ_ROOT (or --root) names, even without a designiq.yml there", async () => {
  const { home, repo } = sandbox();
  const recent = repo("home/recent");
  const named = join(home, "named");
  mkdirSync(named);
  const { places } = placesFor(home, { recents: [recent] });
  const answer = await state({ home, designiqRoot: named, cwd: "/" }, { kind: "mcpb", places }).resolve();
  assert.ok(!answer.ok && answer.code === "folder/not-found", JSON.stringify(answer));
  assert.deepEqual(answer.facts?.setUp, [{ path: named, source: "DESIGNIQ_ROOT" }], "the named folder is offered");
  const e = (answer.facts?.searched as Array<{ rule: string; input: string; result: string }>).find(
    (r) => r.rule === "e",
  );
  assert.deepEqual([e?.input, e?.result], [`DESIGNIQ_ROOT=${named}`, "skipped"], "rule e says why it stood aside");
  // a value a host left unsubstituted names no folder: rule e as before
  const unset = await state(
    { home, designiqRoot: "${user_config.root}", cwd: "/" },
    { kind: "mcpb", places },
  ).resolve();
  assert.ok(unset.ok && unset.root === recent && unset.via === "e");
});

test("the designIQ workspace is judged where ~/designIQ leads, and a yes in the chat counts for that folder alone", async () => {
  // ~/designIQ links into Documents: not offered, and named nowhere
  const { home } = sandbox();
  const documents = join(home, "Documents", "designIQ");
  mkdirSync(documents, { recursive: true });
  symlinkSync(documents, join(home, "designIQ"), "junction");
  const linked = state({ home, cwd: "/" }, { kind: "mcpb", places: placesFor(home).places });
  const ws = linked.workspace();
  assert.ok(ws !== undefined && "refused" in ws, `a link into Documents: not offered (${JSON.stringify(ws)})`);
  assert.equal(ws.path, documents, "the path it leads to");
  assert.match(ws.refused, /^lies in .*Documents, a folder macOS guards/);
  assert.deepEqual(await linked.namedFolders(), [], "and no folder the chat may set up");
  const start = await linked.resolve();
  assert.ok(!start.ok && !start.message.includes("init_content_repo"), "the start answer offers no init there");

  // ~/designIQ links to a broad folder: the workspace is that folder itself, not what lies below it
  const { home: other } = sandbox();
  const projects = join(other, "projects");
  mkdirSync(join(projects, "client-x"), { recursive: true });
  symlinkSync(projects, join(other, "designIQ"), "junction");
  const broad = state({ home: other, cwd: "/" }, { kind: "mcpb", places: placesFor(other).places });
  const named = await broad.namedFolders();
  assert.deepEqual(named, [{ path: projects, source: "the designIQ workspace" }]);
  assert.ok(broad.chatYesCounts(projects, named), "the workspace itself");
  assert.ok(!broad.chatYesCounts(join(projects, "client-x"), named), "never a folder below it");
});
