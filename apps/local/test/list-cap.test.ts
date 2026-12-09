/**
 * The caps of the model lists (docs/local-designiq-design.md#tools, #app-only-tools):
 * list_models names at most LIST_MODELS_CAP models, by path, then "+N more" with
 * where the rest lies, the `after` that continues the list (so every model is
 * reached) and what would narrow it (notation, and a folder inside the models
 * folder, gated lexically like a path), its structuredContent stating the same.
 * widget_list_models (app-only, the modeler's "Open…") answers at most
 * WIDGET_LIST_CAP rows and WIDGET_LIST_MAX_BYTES of JSON, says how many `more`, and
 * takes a query, the picker's own filter rule, so every model stays reachable;
 * widget_list_folder (app-only, the "Open…" tree) answers one folder within the
 * same caps, its folders first, and counts what it left out of each.
 * Part of test:portable: it holds on Windows.
 *
 * A failing assertion names the case, never a file's text.
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { after, before, test } from "node:test";

import type { RepoContext } from "../src/application/context.ts";
import { listModels, listWidgetFolder, listWidgetModels } from "../src/application/models.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import {
  LIST_MODELS_CAP,
  LIST_MODELS_MAX_CHARS,
  LIST_MORE_CHARS,
  LIST_MORE_FOLDERS,
  listFolder,
  matchesQuery,
  queryWords,
  WIDGET_LIST_CAP,
  WIDGET_LIST_MAX_BYTES,
} from "../src/domain/model-list.ts";
import { Refusal } from "../src/domain/refusal.ts";
import type { ContentRepo, ContentStore } from "../src/ports/content-store.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";
import { FILE_SYNTAX, leaks, type Recorded, Session } from "./mcp-session.ts";

const pad = (n: number): string => String(n).padStart(3, "0");
/** a value's length as JSON, the measure of the list budgets */
const json = (value: unknown): number => JSON.stringify(value).length;
const map = (title: string): string => `title ${title}\ncomponent Cup [0.5, 0.5]\n`;

/**
 * 150 maps directly in the models folder, 60 in processes/sales, 30 in processes/support,
 * one process directly in it again, and a duplicate stem: 241 models, sorted by path
 * "processes/a-…" < "processes/sales/…" < "processes/support/…" < "processes/zz.bpmn"
 */
function bigRepo(): string {
  const files: Record<string, string> = {};
  for (let i = 0; i < 150; i++) files[`processes/a-${pad(i)}.owm`] = map(`Map ${pad(i)}`);
  for (let i = 0; i < 60; i++) files[`processes/sales/s-${pad(i)}.owm`] = map(`Sales ${pad(i)}`);
  for (let i = 0; i < 30; i++) files[`processes/support/t-${pad(i)}.owm`] = map(`Support ${pad(i)}`);
  files["processes/zz.bpmn"] = bpmnProcess("zz", "Last process");
  // the stem of processes/a-000.owm: left out, counted in duplicates
  files["processes/support/deep/a-000.wmap"] = map("Shadowed");
  return makeRepo(files);
}

/** a context whose store counts the files read */
function counted(base: RepoContext): { ctx: RepoContext; reads: string[] } {
  const reads: string[] = [];
  const store = {
    list: (repo: RepoContext["repo"]) => base.store.list(repo),
    read: async (repo: RepoContext["repo"], path: string) => {
      reads.push(path);
      return base.store.read(repo, path);
    },
  } as unknown as ContentStore;
  return { ctx: { ...base, store }, reads };
}

// ── the use-case ────────────────────────────────────────────────────────────

test("list_models' use-case: the first 200 models by path, the total, and where the models not shown lie", async () => {
  assert.equal(LIST_MODELS_CAP, 200, "the cap the docs name");
  const { ctx, reads } = counted(contextFor(bigRepo()));
  const listed = await listModels(ctx);
  assert.equal(listed.total, 241, "every model of the folder");
  assert.equal(listed.shown, 200);
  assert.equal(listed.more, 41);
  assert.equal(listed.models.length, 200, "the rows are the shown models");
  assert.equal(listed.modelsFolder, "processes");
  const paths = listed.models.map((m) => m.path);
  assert.deepEqual(
    paths,
    [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    "by path, in code point order",
  );
  assert.equal(paths[0], "processes/a-000.owm");
  assert.equal(paths[199], "processes/sales/s-049.owm", "the cut: 150 maps, then 50 of sales");
  assert.equal(listed.models[0]!.name, "Map 000", "a row as before: its name");
  assert.deepEqual(listed.moreIn, [
    { folder: "processes", models: 1, direct: true },
    { folder: "processes/sales", models: 10 },
    { folder: "processes/support", models: 30 },
  ]);
  assert.equal(listed.moreElsewhere, undefined, "three folders: all named");
  assert.equal(listed.duplicates, 1, "the duplicates count stays the folder's");
  assert.deepEqual(reads, paths, "only the models shown are read, each once");
});

test("list_models' use-case: rows that would pass 40,000 characters stop the list before 200 models", async () => {
  assert.equal(LIST_MODELS_MAX_CHARS, 40_000, "the budget the docs name");
  const folder = `processes/${"a-long-folder-name-".repeat(4)}end`;
  const files: Record<string, string> = {};
  for (let i = 0; i < 230; i++) files[`${folder}/model-${pad(i)}.owm`] = map(`${pad(i)} ${"Long name ".repeat(14)}`);
  const { ctx, reads } = counted(contextFor(makeRepo(files)));
  const listed = await listModels(ctx);
  // every row has the same length here: as many as fit into the budget, a comma after each
  const row = JSON.stringify(listed.models[0]).length + 1;
  assert.ok(
    listed.models.every((m) => JSON.stringify(m).length + 1 === row),
    "fixture: rows of one length",
  );
  assert.ok(listed.shown < LIST_MODELS_CAP && listed.shown > 100, `fewer than 200 rows (${listed.shown})`);
  // the answer's own strings share the budget: the root three times, the id and the models folder once, and the
  // last row's path once more (next); every path has the same length here
  const frame = 3 * json(ctx.repo.root) + json(ctx.id) + json("processes");
  const next = json(listed.models[0]!.path);
  assert.equal(listed.shown, Math.floor((LIST_MODELS_MAX_CHARS - frame - next) / row), "as many rows as fit");
  assert.deepEqual([listed.total, listed.more], [230, 230 - listed.shown]);
  assert.equal(listed.models[0]!.name!.length, 120, "a name is cut to 120 characters, as before");
  assert.deepEqual(listed.moreIn, [{ folder, models: 230 - listed.shown }]);
  assert.equal(reads.length, listed.shown + 1, "read: the rows, and the one that did not fit");
});

test("list_models' use-case: notation and folder narrow it; under the cap no more and nothing on where", async () => {
  const ctx = contextFor(bigRepo());
  const bpmn = await listModels(ctx, { notation: "bpmn" });
  assert.deepEqual([bpmn.total, bpmn.shown, bpmn.more, bpmn.notation], [1, 1, 0, "bpmn"]);
  assert.equal(bpmn.moreIn, undefined);
  const sales = await listModels(ctx, { folder: "processes/sales" });
  assert.equal(sales.folder, "processes/sales");
  assert.deepEqual([sales.total, sales.shown, sales.more], [60, 60, 0]);
  assert.ok(
    sales.models.every((m) => m.path.startsWith("processes/sales/")),
    "only that folder",
  );
  // a trailing "/" is the same folder; a folder holds its subfolders
  const support = await listModels(ctx, { folder: "processes/support/", notation: "wardley" });
  assert.equal(support.folder, "processes/support");
  assert.deepEqual(
    support.models.map((m) => m.path),
    Array.from({ length: 30 }, (_, i) => `processes/support/t-${pad(i)}.owm`),
  );
  // the models folder itself is a folder inside it
  const whole = await listModels(ctx, { folder: "processes" });
  assert.deepEqual([whole.total, whole.shown, whole.more], [241, 200, 41]);
  // a folder no model lies in lists none
  const empty = await listModels(ctx, { folder: "processes/nothing-here" });
  assert.deepEqual([empty.total, empty.shown, empty.more, empty.models.length], [0, 0, 0, 0]);
  // "processes/sales" is no prefix of "processes/salesforce"
  const prefix = contextFor(makeRepo({ "processes/sales/a.owm": map("A"), "processes/salesforce/b.owm": map("B") }));
  assert.deepEqual(
    (await listModels(prefix, { folder: "processes/sales" })).models.map((m) => m.path),
    ["processes/sales/a.owm"],
  );
});

test("list_models' use-case: where the rest lies names at most 10 folders, then the others as a count", async () => {
  assert.equal(LIST_MORE_FOLDERS, 10);
  const files: Record<string, string> = {};
  for (let i = 0; i < 200; i++) files[`processes/a-${pad(i)}.owm`] = map(`Map ${i}`);
  for (let i = 1; i <= 12; i++) files[`processes/f${pad(i)}/x-${pad(i)}.owm`] = map(`F ${i}`);
  files["processes/f012/y.owm"] = map("Second in f012");
  const ctx = contextFor(makeRepo(files));
  const listed = await listModels(ctx);
  assert.deepEqual([listed.total, listed.shown, listed.more], [213, 200, 13]);
  assert.deepEqual(
    listed.moreIn,
    Array.from({ length: 10 }, (_, i) => ({ folder: `processes/f${pad(i + 1)}`, models: 1 })),
  );
  assert.deepEqual(listed.moreElsewhere, { models: 3, folders: 2 });
  // below a folder: the folders one level below it, and the models directly in it
  const scoped = contextFor(
    makeRepo({
      ...Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`processes/x/a-${pad(i)}.owm`, map("A")])),
      "processes/x/deep/er/b.owm": map("B"),
    }),
  );
  const below = await listModels(scoped, { folder: "processes/x" });
  assert.deepEqual(below.moreIn, [
    { folder: "processes/x", models: 1, direct: true },
    { folder: "processes/x/deep", models: 1 },
  ]);
});

test("list_models' use-case: in a models folder that is the repository itself (the workspace's models: .)", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 201; i++) files[`m-${pad(i)}.owm`] = map(`Map ${i}`);
  files["sales/s.owm"] = map("Sales");
  const ctx = contextFor(makeRepo(files, { models: "." }));
  const listed = await listModels(ctx);
  assert.equal(listed.modelsFolder, ".");
  assert.deepEqual(listed.moreIn, [
    { folder: ".", models: 1, direct: true },
    { folder: "sales", models: 1 },
  ]);
  assert.deepEqual(
    (await listModels(ctx, { folder: "sales" })).models.map((m) => m.path),
    ["sales/s.owm"],
  );
});

/** a context over model paths no disk holds (longer than macOS and Windows allow), each a small map */
function synthetic(paths: readonly string[], root: string): RepoContext {
  const sorted = [...paths].sort();
  const store = {
    list: async () => ({
      models: sorted.map((path) => ({ path, notation: "wardley", id: path.slice(path.lastIndexOf("/") + 1, -4) })),
      duplicates: [],
    }),
    read: async (_repo: ContentRepo, path: string) => ({ path, content: map("M"), baseVersion: "v" }),
  } as unknown as ContentStore;
  return { store, repo: { root, models: "processes", configFile: "designiq.yml" }, id: "deep@1a2b3c4d" };
}

/** a folder of `depth` segments of 240 characters below processes/, and 40 folders of 243 below it, 3 maps in each */
function deepPaths(depth: number): { folder: string; paths: string[] } {
  const folder = `processes/${[..."abcdefgh"]
    .slice(0, depth)
    .map((c) => c.repeat(240))
    .join("/")}`;
  const paths: string[] = [];
  for (let f = 0; f < 40; f++)
    for (let i = 0; i < 3; i++) paths.push(`${folder}/${pad(f)}${"x".repeat(240)}/m-${pad(f)}-${i}.owm`);
  return { folder, paths };
}

test("list_models' use-case: the answer's own strings share the 40,000 with the rows; the folders of the rest have 2,000 of their own", async () => {
  assert.equal(LIST_MORE_CHARS, 2_000, "the budget the docs name");
  const root = `/work/${"r".repeat(300)}`;
  for (const depth of [7, 8]) {
    const { folder, paths } = deepPaths(depth);
    const ctx = synthetic(paths, root);
    const listed = await listModels(ctx, { folder });
    const label = `a folder of ${folder.length} characters`;
    const rows = listed.models.reduce((n, m) => n + json(m) + 1, 0);
    const frame = 3 * json(root) + json(ctx.id) + json("processes") + json(folder);
    assert.ok(listed.shown >= 1 && listed.more > 0, `${label}: some shown, some left out`);
    assert.ok(
      rows + frame + json(listed.next) <= LIST_MODELS_MAX_CHARS,
      `${label}: the rows, the answer's strings and next: ${rows + frame + json(listed.next)}`,
    );
    const named = (listed.moreIn ?? []).reduce((n, f) => n + json(f.folder), 0);
    assert.ok(named <= LIST_MORE_CHARS, `${label}: the folders named: ${named} characters`);
    const counted = (listed.moreIn ?? []).reduce((n, f) => n + f.models, 0) + (listed.moreElsewhere?.models ?? 0);
    assert.equal(counted, listed.more, `${label}: every model left out is counted where it lies`);
    // what an answer adds to these is its words, keys and counts
    assert.ok(json(listed) < 46_000, `${label}: the use-case's answer as JSON: ${json(listed)}`);
  }
  // a folder of 1,937 characters: each folder below it is 2,181, more than the 2,000: none named, all counted
  const { folder, paths } = deepPaths(8);
  const listed = await listModels(synthetic(paths, root), { folder });
  assert.deepEqual(listed.moreIn, []);
  assert.equal(listed.moreElsewhere?.models, listed.more);
});

/** 250 maps directly in the models folder: what neither notation nor folder narrows */
function flatRepo(): string {
  const files: Record<string, string> = {};
  for (let i = 0; i < 250; i++) files[`processes/p-${pad(i)}.owm`] = map(`P ${pad(i)}`);
  return makeRepo(files);
}

test("list_models' use-case: after continues by path, so every model is reached, also in a folder of one notation that holds them all directly", async () => {
  const { ctx, reads } = counted(contextFor(flatRepo()));
  const first = await listModels(ctx);
  assert.deepEqual([first.total, first.shown, first.more], [250, 200, 50]);
  assert.equal(first.next, "processes/p-199.owm", "next: the last path shown, to pass as after");
  assert.deepEqual(first.narrowWith, [], "one notation, every model directly in the folder: nothing narrows it");
  assert.equal(first.after, undefined);
  const rest = await listModels(ctx, { after: first.next! });
  assert.equal(rest.after, "processes/p-199.owm", "the cursor, echoed");
  assert.deepEqual([rest.total, rest.shown, rest.more], [250, 50, 0], "total: every match, the cursor aside");
  assert.equal(rest.models[0]!.path, "processes/p-200.owm");
  assert.equal(rest.models.at(-1)!.path, "processes/p-249.owm");
  assert.equal(rest.next, undefined, "nothing left: no next");
  assert.equal(rest.narrowWith, undefined);
  const seen = new Set([...first.models, ...rest.models].map((m) => m.path));
  assert.equal(seen.size, 250, "every model, each once");
  assert.equal(reads.length, 250, "each read once, only when shown");
  // after a path that is no model's: the models after it by path; after the last: none
  assert.deepEqual(
    (await listModels(ctx, { after: "processes/p-123" })).models.slice(0, 2).map((m) => m.path),
    ["processes/p-123.owm", "processes/p-124.owm"],
  );
  const none = await listModels(ctx, { after: "processes/p-249.owm" });
  assert.deepEqual([none.total, none.shown, none.more, none.models.length], [250, 0, 0, 0]);
});

test("list_models' use-case: after with notation and folder; narrowWith names only what would shorten the rest", async () => {
  const ctx = contextFor(bigRepo());
  const whole = await listModels(ctx);
  assert.equal(whole.next, "processes/sales/s-049.owm");
  assert.deepEqual(whole.narrowWith, ["notation", "folder"], "maps and a process; the rest partly in folders");
  const maps = await listModels(ctx, { notation: "wardley" });
  assert.deepEqual([maps.total, maps.shown, maps.more], [240, 200, 40]);
  assert.deepEqual(maps.narrowWith, ["folder"], "one notation: only a folder narrows it");
  const page = await listModels(ctx, { notation: "wardley", folder: "processes", after: maps.next! });
  assert.deepEqual([page.total, page.shown, page.more], [240, 40, 0]);
  assert.deepEqual(
    page.models.map((m) => m.path),
    [
      ...Array.from({ length: 10 }, (_, i) => `processes/sales/s-${pad(i + 50)}.owm`),
      ...Array.from({ length: 30 }, (_, i) => `processes/support/t-${pad(i)}.owm`),
    ],
  );
  // the models directly in the folder of two notations: notation narrows, folder does not
  const files: Record<string, string> = {};
  for (let i = 0; i < 150; i++) files[`processes/a-${pad(i)}.owm`] = map(`A ${i}`);
  for (let i = 0; i < 60; i++) files[`processes/b-${pad(i)}.bpmn`] = bpmnProcess(`b${i}`, `B ${i}`);
  const two = await listModels(contextFor(makeRepo(files)));
  assert.deepEqual([two.more, two.narrowWith], [10, ["notation"]]);
});

test("the after argument: an empty one or one with a control character is refused, before anything is read", async () => {
  const { ctx, reads } = counted(contextFor(flatRepo()));
  for (const [label, after, code, message, facts] of [
    ["empty", "", "path/required", "Refused: after is empty. Omit it to list from the first model.", { after: "" }],
    ["a line break", "processes/p-001.owm\nx", "path/invalid", "Refused: after contains a control character.", {}],
  ] as const) {
    await assert.rejects(
      listModels(ctx, { after }),
      (e) => {
        assert.ok(e instanceof Refusal, `${label}: a Refusal`);
        assert.deepEqual([e.code, e.message, e.facts], [code, message, facts], label);
        return true;
      },
      label,
    );
  }
  assert.deepEqual(reads, [], "nothing read");
});

test("the folder argument is gated like a path: no absolute path, no '..', no hidden segment, inside the models folder", () => {
  const cases: Array<[string, string, string, string]> = [
    // [label, folder, code, message]
    ["empty", "", "path/required", "Refused: folder is empty. Omit it to list the whole models folder."],
    ["a control character", "processes/\nx", "path/invalid", "Refused: the folder contains a control character."],
    ["a NUL byte", "processes/\0x", "path/invalid", "Refused: the folder contains a control character."],
    [
      "absolute",
      "/etc",
      "path/absolute",
      'Refused: folder "/etc" is an absolute path. Pass a folder relative to the repository, as list_models\' paths give it.',
    ],
    [
      "a Windows drive",
      "C:\\Users\\me",
      "path/absolute",
      'Refused: folder "C:\\Users\\me" is an absolute path. Pass a folder relative to the repository, as list_models\' paths give it.',
    ],
    [
      "a Windows drive with /",
      "c:/processes",
      "path/absolute",
      'Refused: folder "c:/processes" is an absolute path. Pass a folder relative to the repository, as list_models\' paths give it.',
    ],
    [
      "a backslash",
      "processes\\sales",
      "path/invalid",
      'Refused: folder "processes\\sales" contains a backslash; folders are "/"-separated, as list_models\' paths are.',
    ],
    [
      "a traversal",
      "processes/../secrets",
      "path/traversal",
      'Refused: folder "processes/../secrets" contains "..". Pass a folder inside the models folder, as list_models\' paths give it.',
    ],
    [
      "a hidden segment",
      "processes/.git",
      "path/hidden",
      'Refused: folder "processes/.git" lies in a hidden, .git or node_modules folder, or has an empty segment.',
    ],
    [
      "a dot segment",
      "./processes",
      "path/hidden",
      'Refused: folder "./processes" lies in a hidden, .git or node_modules folder, or has an empty segment.',
    ],
    [
      "node_modules",
      "processes/node_modules",
      "path/hidden",
      'Refused: folder "processes/node_modules" lies in a hidden, .git or node_modules folder, or has an empty segment.',
    ],
    [
      "an empty segment",
      "processes//sales",
      "path/hidden",
      'Refused: folder "processes//sales" lies in a hidden, .git or node_modules folder, or has an empty segment.',
    ],
    [
      "outside the models folder",
      "sales",
      "path/outside-models",
      'Refused: folder "sales" is outside the models folder "processes". Pass a folder inside it, as list_models\' paths give it (e.g. "processes/sales").',
    ],
    [
      "a sibling that shares the prefix",
      "processes-old",
      "path/outside-models",
      'Refused: folder "processes-old" is outside the models folder "processes". Pass a folder inside it, as list_models\' paths give it (e.g. "processes/processes-old").',
    ],
  ];
  for (const [label, folder, code, message] of cases) {
    assert.throws(
      () => listFolder(folder, "processes"),
      (e) => {
        assert.ok(e instanceof Refusal, `${label}: a Refusal`);
        assert.equal(e.code, code, `${label}: code`);
        assert.equal(e.message, message, `${label}: message`);
        // the facts the message states: the folder as given (a control character's message does not echo it),
        // the models folder it lies outside
        const facts = message.includes("control character")
          ? {}
          : code === "path/outside-models"
            ? { folder, modelsFolder: "processes" }
            : { folder };
        assert.deepEqual(e.facts, facts, `${label}: facts`);
        return true;
      },
      label,
    );
  }
  assert.equal(listFolder("processes/sales/", "processes"), "processes/sales", "a trailing / is dropped");
  assert.equal(listFolder("processes", "processes"), "processes", "the models folder itself");
  assert.equal(listFolder("a/b/c", "a/b"), "a/b/c", "a nested models folder");
  assert.equal(listFolder("sales", "."), "sales", "models: . holds every folder");
  assert.throws(() => listFolder("a/bc", "a/b"), /outside the models folder "a\/b"/, "a/b is no prefix of a/bc");
});

// ── over stdio ──────────────────────────────────────────────────────────────

const recorded: Recorded[] = [];
let repo = "";
let s: Session;

before(async () => {
  repo = bigRepo();
  s = await Session.open("plugin list", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: repo } });
});

after(async () => {
  await s.close().catch(() => undefined);
});

/** the rows of a list_models text: the paths in its "- <path> (<notation>)" lines */
const rowPaths = (text: string): string[] =>
  text
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => /^- (\S+) \(/.exec(l)![1]!);

test("list_models over stdio: 200 rows, then +N more with where the rest lies and how to narrow; structuredContent says the same", async () => {
  const root = realpathSync.native(repo);
  const answer = await s.call("list_models");
  assert.equal(answer.isError, false, "answered");
  const lines = answer.text.split("\n");
  assert.equal(lines[0], `241 models in ${root} (models folder "processes"); the first 200 by path:`);
  assert.equal(rowPaths(answer.text).length, 200, "200 rows");
  assert.equal(
    lines[201],
    "+41 more: 1 directly in the models folder, 10 in processes/sales, 30 in processes/support. Continue with " +
      'after "processes/sales/s-049.owm" (the last path shown), or narrow the list with notation, or with folder ' +
      "(a folder inside the models folder, as these paths give it).",
  );
  assert.equal(lines[202], "1 file left out: same notation and stem as a listed model (validate names them).");
  assert.equal(lines.length, 203, "nothing after the notes");
  const st = answer.structured!;
  assert.deepEqual(
    [st.total, st.shown, st.more, st.modelsFolder, st.root, st.duplicates],
    [241, 200, 41, "processes", root, 1],
  );
  const models = st.models as Array<{ path: string }>;
  assert.deepEqual(
    models.map((m) => m.path),
    rowPaths(answer.text),
    "the same rows, in the same order",
  );
  assert.deepEqual(st.moreIn, [
    { folder: "processes", models: 1, direct: true },
    { folder: "processes/sales", models: 10 },
    { folder: "processes/support", models: 30 },
  ]);
  assert.equal(st.notation, undefined);
  assert.equal(st.folder, undefined);
});

test("list_models over stdio: long rows stop the list early; the answer stays below 50,000 characters each way", async () => {
  const folder = `processes/${"a-long-folder-name-".repeat(4)}end`;
  const files: Record<string, string> = {};
  for (let i = 0; i < 230; i++) files[`${folder}/model-${pad(i)}.owm`] = map(`${pad(i)} ${"Long name ".repeat(14)}`);
  const long = makeRepo(files);
  const plugin = await Session.open("plugin long rows", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: long } });
  try {
    const answer = await plugin.call("list_models");
    const shown = answer.structured?.shown as number;
    assert.ok(shown < 200, `fewer than 200 rows (${shown})`);
    assert.equal(
      answer.text.split("\n")[0],
      `230 models in ${realpathSync.native(long)} (models folder "processes"); the first ${shown} by path:`,
    );
    assert.equal(rowPaths(answer.text).length, shown);
    assert.match(
      answer.text,
      new RegExp(`\\n\\+${230 - shown} more: ${230 - shown} in ${folder}\\. Continue with after "${folder}/model-`),
    );
    // Claude Code saves a tool result longer than 50,000 characters to a file instead of showing it
    assert.ok(answer.text.length < 50_000, `the text: ${answer.text.length} characters`);
    assert.ok(JSON.stringify(answer.structured).length < 50_000, "structuredContent");
  } finally {
    await plugin.close();
  }
});

test("list_models over stdio: the +N more line offers after and only the narrowing that helps; after lists the rest", async () => {
  const root = realpathSync.native(repo);
  const whole = await s.call("list_models");
  assert.ok(
    whole.text.includes(
      "\n+41 more: 1 directly in the models folder, 10 in processes/sales, 30 in processes/support. Continue with after " +
        '"processes/sales/s-049.owm" (the last path shown), or narrow the list with notation, or with folder (a folder ' +
        "inside the models folder, as these paths give it).\n",
    ),
    "the more line",
  );
  assert.deepEqual(
    [whole.structured?.next, whole.structured?.narrowWith],
    ["processes/sales/s-049.owm", ["notation", "folder"]],
  );
  const maps = await s.call("list_models", { notation: "wardley" });
  assert.match(
    maps.text,
    /\n\+40 more: 10 in processes\/sales, 30 in processes\/support\. Continue with after "processes\/sales\/s-049\.owm" \(the last path shown\), or narrow the list with folder \(a folder inside the models folder, as these paths give it\)\.\n/,
  );
  const rest = await s.call("list_models", { after: "processes/sales/s-049.owm" });
  assert.equal(rest.isError, false);
  const lines = rest.text.split("\n");
  assert.equal(
    lines[0],
    `241 models in ${root} (models folder "processes"); 41 of them after processes/sales/s-049.owm:`,
  );
  assert.equal(rowPaths(rest.text)[0], "processes/sales/s-050.owm");
  assert.equal(rowPaths(rest.text).length, 41);
  assert.ok(!rest.text.includes("more:"), "the rest shown whole: no +N more");
  assert.deepEqual(
    [rest.structured?.after, rest.structured?.total, rest.structured?.shown, rest.structured?.more],
    ["processes/sales/s-049.owm", 241, 41, 0],
  );
  assert.equal(rest.structured?.next, undefined);
  const refused = await s.call("list_models", { after: "" });
  assert.ok(refused.isError);
  assert.equal(refused.structured?.code, "path/required");
  assert.deepEqual(
    [refused.structured?.after, refused.structured?.root],
    ["", root],
    "the facts: after and the folder",
  );

  // a flat folder of one notation: only after reaches past the first 200, and the line says nothing else
  const flat = flatRepo();
  const plugin = await Session.open("plugin flat", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: flat } });
  try {
    const seen = new Set<string>();
    let args: Record<string, string> = { folder: "processes", notation: "wardley" };
    for (let page = 0; page < 3; page++) {
      const answer = await plugin.call("list_models", args);
      for (const path of rowPaths(answer.text)) seen.add(path);
      const next = answer.structured?.next as string | undefined;
      if (page === 0) {
        assert.equal(
          answer.text.split("\n").at(-1),
          '+50 more: 50 directly in the models folder. Continue with after "processes/p-199.owm" (the last path shown).',
          "no narrowing offered that would not shorten the list",
        );
        assert.deepEqual(answer.structured?.narrowWith, []);
      }
      if (next === undefined) break;
      args = { ...args, after: next };
    }
    assert.equal(seen.size, 250, "every model of the folder reached");
    assert.ok(seen.has("processes/p-249.owm"));
  } finally {
    await plugin.close();
  }
});

test(
  "list_models over stdio: a folder of 1,937 characters and the long folders below it stay below 50,000 characters each way",
  // paths of about 2,250 characters: past macOS's PATH_MAX (1,024) and Windows' MAX_PATH (260) without long paths
  { skip: process.platform === "darwin" || process.platform === "win32" },
  async () => {
    const { folder, paths } = deepPaths(8);
    const deep = makeRepo(Object.fromEntries(paths.map((p) => [p, map("M")])));
    const plugin = await Session.open("plugin deep", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: deep } });
    try {
      const above = folder.slice(0, folder.lastIndexOf("/"));
      for (const [args, line] of [
        // the folder below the list's: 1,939 characters as JSON, named
        [{ folder: above }, new RegExp(`\\n\\+\\d+ more: \\d+ in ${folder}\\. Continue with after "`)],
        // the folders below the list's: 2,183 each, none named, all counted
        [{ folder }, /\n\+(\d+) more: \1 in \d+ folders\. Continue with after "/],
      ] as const) {
        const answer = await plugin.call("list_models", args);
        const label = `a list below ${args.folder.length} characters`;
        assert.equal(answer.isError, false, label);
        // not assert.match: its message would carry the whole answer
        assert.ok(line.test(answer.text), `${label}: the more line`);
        assert.ok(answer.text.length < 50_000, `${label}: the text, ${answer.text.length} characters`);
        assert.ok(json(answer.structured) < 50_000, `${label}: structuredContent, ${json(answer.structured)}`);
      }
    } finally {
      await plugin.close();
    }
  },
);

test("list_models over stdio: a folder narrows it, named in the head line and in structuredContent", async () => {
  const root = realpathSync.native(repo);
  const sales = await s.call("list_models", { folder: "processes/sales" });
  assert.equal(sales.isError, false);
  const lines = sales.text.split("\n");
  assert.equal(lines[0], `60 models below processes/sales in ${root} (models folder "processes"):`);
  assert.equal(rowPaths(sales.text).length, 60);
  assert.ok(!sales.text.includes("more:"), "everything shown: no +N more");
  assert.deepEqual(
    [sales.structured?.folder, sales.structured?.total, sales.structured?.shown, sales.structured?.more],
    ["processes/sales", 60, 60, 0],
  );
  assert.equal(sales.structured?.moreIn, undefined);
  const both = await s.call("list_models", { folder: "processes/support/", notation: "wardley" });
  assert.match(both.text, new RegExp(`^30 models \\(wardley\\) below processes/support in `));
  assert.deepEqual([both.structured?.notation, both.structured?.folder], ["wardley", "processes/support"]);
  const none = await s.call("list_models", { folder: "processes/nothing" });
  assert.equal(none.text.split("\n")[0], `0 models below processes/nothing in ${root} (models folder "processes").`);
  const bpmn = await s.call("list_models", { notation: "bpmn" });
  assert.equal(bpmn.text.split("\n")[0], `1 model (bpmn) in ${root} (models folder "processes"):`);
  assert.deepEqual([bpmn.structured?.total, bpmn.structured?.shown, bpmn.structured?.more], [1, 1, 0]);
});

test("list_models over stdio: a refused folder says why, names the folder it was asked in, and lists nothing", async () => {
  const root = realpathSync.native(repo);
  for (const [folder, code] of [
    ["../elsewhere", "path/traversal"],
    ["/tmp", "path/absolute"],
    ["processes/.hidden", "path/hidden"],
    ["sales", "path/outside-models"],
  ] as const) {
    const answer = await s.call("list_models", { folder });
    assert.ok(answer.isError, `${folder}: refused`);
    assert.equal(answer.structured?.code, code, `${folder}: code`);
    assert.match(answer.text, /^Refused: folder "/, `${folder}: the refusal`);
    assert.ok(answer.text.endsWith(`\nFolder: ${root}`), `${folder}: the folder line`);
    assert.equal(answer.structured?.folder, folder, `${folder}: the folder as given, in the facts`);
    assert.equal(answer.structured?.root, root, `${folder}: the root, in the facts`);
    assert.ok(!answer.text.includes("processes/a-"), `${folder}: lists nothing`);
  }
});

// ── widget_list_models ──────────────────────────────────────────────────────

/** 620 maps, processes/m-000.owm … m-619.owm titled "Map 000" …, a map whose name its path does not carry, a process */
function pickerRepo(hidden = ""): string {
  const files: Record<string, string> = {};
  for (let i = 0; i < 620; i++)
    files[`processes/m-${pad(i)}.owm`] = map(`Map ${pad(i)}`) + (hidden ? `// ${hidden}\n` : "");
  files["processes/z/odd.owm"] = map("Tea Shop Strategy");
  files["processes/order.bpmn"] = bpmnProcess("order", "Order");
  return makeRepo(files);
}

test("widget_list_models' use-case: at most 500 rows by path, more counts the rest; without a query only the rows are read", async () => {
  assert.equal(WIDGET_LIST_CAP, 500, "the cap the docs name");
  const { ctx, reads } = counted(contextFor(pickerRepo()));
  const listed = await listWidgetModels(ctx, "wardley");
  assert.deepEqual(Object.keys(listed).sort(), ["models", "more", "repo", "root"]);
  assert.equal(listed.models.length, 500);
  assert.equal(listed.more, 121, "620 maps and processes/z/odd.owm, 500 of them listed");
  const paths = listed.models.map((m) => m.path);
  assert.deepEqual(
    paths,
    Array.from({ length: 500 }, (_, i) => `processes/m-${pad(i)}.owm`),
    "by path",
  );
  assert.deepEqual(listed.models[0], { path: "processes/m-000.owm", notation: "wardley", name: "Map 000" });
  assert.deepEqual(reads, paths, "only the rows are read");
  const bpmn = await listWidgetModels(ctx, "bpmn");
  assert.deepEqual([bpmn.models.length, bpmn.more], [1, 0], "under the cap: more is 0");
});

test("widget_list_models' use-case: a query is the picker's filter, every word in the path or the name in any case; a model beyond the cap is found", async () => {
  const ctx = contextFor(pickerRepo());
  const one = await listWidgetModels(ctx, "wardley", { query: "MAP 615" });
  assert.deepEqual(one.models, [{ path: "processes/m-615.owm", notation: "wardley", name: "Map 615" }]);
  assert.equal(one.more, 0);
  assert.deepEqual(
    (await listWidgetModels(ctx, "wardley", { query: "processes/m-61" })).models.map((m) => m.path),
    Array.from({ length: 10 }, (_, i) => `processes/m-61${i}.owm`),
    "by path",
  );
  // by its name alone: the path holds none of the words
  for (const query of ["tea shop", "TEA", "  strategy  tea "]) {
    assert.deepEqual(
      (await listWidgetModels(ctx, "wardley", { query })).models.map((m) => m.path),
      ["processes/z/odd.owm"],
      JSON.stringify(query),
    );
  }
  assert.deepEqual((await listWidgetModels(ctx, "wardley", { query: "tea coffee" })).models, [], "every word");
  // the rule's own words: a name or a path written decomposed (as macOS often stores it) matches a word typed
  // composed, and back
  assert.equal(matchesQuery(queryWords("caf\u00e9"), "processes/cafe\u0301.owm", null), true, "a decomposed path");
  assert.equal(
    matchesQuery(queryWords("R\u00c9SUM\u00c9"), "p/x.owm", "Re\u0301sume\u0301"),
    true,
    "a decomposed name",
  );
  assert.equal(matchesQuery(queryWords("cafe\u0301"), "processes/caf\u00e9.owm", null), true, "a decomposed word");
  assert.deepEqual(
    (await listWidgetModels(ctx, "wardley", { query: "order" })).models,
    [],
    "the widget's notation only",
  );
  // a query that many match: still at most 500 rows, and more counts the matches left out
  const { ctx: wide, reads } = counted(ctx);
  const many = await listWidgetModels(wide, "wardley", { query: "m-" });
  assert.deepEqual([many.models.length, many.more], [500, 120]);
  assert.deepEqual(
    reads.slice(500),
    ["processes/z/odd.owm"],
    "beyond the cap a match by its path alone is counted unread; only a path that does not decide is read",
  );
  // a blank query is none
  const blank = await listWidgetModels(ctx, "wardley", { query: "   " });
  assert.deepEqual([blank.models.length, blank.more], [500, 121]);
});

test("widget_list_models' use-case: rows stop before 100,000 bytes of JSON, counted in UTF-8", async () => {
  assert.equal(WIDGET_LIST_MAX_BYTES, 100_000);
  const folder = `processes/${"ein-langer-ordnername-".repeat(5)}ende`;
  const files: Record<string, string> = {};
  // a name of 118 two-byte characters, cut to none of them
  for (let i = 0; i < 400; i++) files[`${folder}/karte-${pad(i)}.owm`] = map(`${pad(i)} ${"Ä".repeat(114)}`);
  const ctx = contextFor(makeRepo(files));
  const listed = await listWidgetModels(ctx, "wardley");
  const bytes = new TextEncoder().encode(JSON.stringify(listed)).length;
  assert.ok(bytes <= WIDGET_LIST_MAX_BYTES, `the answer: ${bytes} bytes`);
  assert.ok(listed.models.length < 400 && listed.models.length > 100, `fewer rows (${listed.models.length})`);
  // every row has the same size here: as many as fit beside the answer's own fields (room kept for more's digits)
  const utf8 = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
  const row = utf8(listed.models[0]) + 1;
  assert.ok(
    listed.models.every((m) => utf8(m) + 1 === row),
    "fixture: rows of one size",
  );
  const base = utf8({ repo: listed.repo, root: listed.root, models: [], more: Number.MAX_SAFE_INTEGER });
  assert.equal(listed.models.length, Math.floor((WIDGET_LIST_MAX_BYTES - base) / row), "as many rows as fit");
  assert.equal(listed.more, 400 - listed.models.length);
  assert.deepEqual(
    listed.models.map((m) => m.path),
    Array.from({ length: listed.models.length }, (_, i) => `${folder}/karte-${pad(i)}.owm`),
    "the first by path",
  );
});

test("widget_list_models over stdio: the cap, more, the query; never a file's text", async () => {
  const hidden = canary();
  const big = pickerRepo(hidden);
  const desk = await Session.open("mcpb picker", recorded, { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: big } });
  try {
    const repoId = rootIdOf(realpathSync.native(big));
    const listed = await desk.app<{ models: Array<{ path: string }>; more: number; repo: string; root: string }>(
      "widget_list_models",
      { root: big, notation: "wardley" },
    );
    assert.deepEqual(Object.keys(listed).sort(), ["models", "more", "repo", "root"]);
    assert.deepEqual([listed.repo, listed.models.length, listed.more], [repoId, 500, 121]);
    const found = await desk.app<{ models: Array<{ path: string; name: string | null }>; more: number }>(
      "widget_list_models",
      { repo: repoId, notation: "wardley", query: "map 615" },
    );
    assert.deepEqual(found, {
      repo: repoId,
      root: realpathSync.native(big),
      models: [{ path: "processes/m-615.owm", notation: "wardley", name: "Map 615" }],
      more: 0,
    });
    const keyless = await desk.call(
      "widget_list_models",
      { repo: repoId, notation: "wardley", query: "map" },
      { key: false },
    );
    assert.ok(keyless.isError && /needs its key/.test(keyless.text), "without the key: refused");
    const ours = recorded.filter((r) => r.where.startsWith("mcpb picker"));
    assert.deepEqual(leaks(ours, [hidden, ...FILE_SYNTAX], true), [], "no file text in a list answer");
    assert.ok(!desk.stderr.some((l) => l.includes(hidden) || l.includes("map 615")), "the log: no text, no query");
  } finally {
    await desk.close();
  }
});

// ── widget_list_folder ──────────────────────────────────────────────────────

test("widget_list_folder's use-case: at most 500 rows, the folders first, more and moreFolders count the rest; only the rows are read", async () => {
  const files: Record<string, string> = {};
  // 30 folders of two maps each (a stem of its own each: the duplicates rule), and 520 maps directly in the models folder
  for (let f = 0; f < 30; f++) {
    files[`processes/f-${pad(f)}/one-${pad(f)}.owm`] = map(`One ${pad(f)}`);
    files[`processes/f-${pad(f)}/deep/two-${pad(f)}.owm`] = map(`Two ${pad(f)}`);
  }
  for (let i = 0; i < 520; i++) files[`processes/m-${pad(i)}.owm`] = map(`Map ${pad(i)}`);
  const { ctx, reads } = counted(contextFor(makeRepo(files)));
  const listed = await listWidgetFolder(ctx, undefined);
  assert.deepEqual(Object.keys(listed).sort(), ["folder", "folders", "models", "more", "moreFolders", "repo", "root"]);
  assert.equal(listed.folders.length, 30, "every folder");
  assert.deepEqual(listed.folders[0], { path: "processes/f-000", models: 2 }, "a folder counts the models below it");
  assert.equal(listed.models.length, WIDGET_LIST_CAP - 30, "the rows left beside the folders");
  assert.deepEqual([listed.moreFolders, listed.more], [0, 520 - (WIDGET_LIST_CAP - 30)]);
  assert.deepEqual(
    listed.models.map((m) => m.path),
    Array.from({ length: WIDGET_LIST_CAP - 30 }, (_, i) => `processes/m-${pad(i)}.owm`),
    "the first by path",
  );
  assert.deepEqual(
    reads,
    listed.models.map((m) => m.path),
    "only the listed models are read, never a folder's",
  );
  // a folder of more folders than one answer holds: they come first, and the rest are counted
  const wide: Record<string, string> = {};
  for (let f = 0; f < 510; f++) wide[`processes/w-${pad(f)}/one-${pad(f)}.owm`] = map(`One ${pad(f)}`);
  wide["processes/top.owm"] = map("Top");
  const crowded = await listWidgetFolder(contextFor(makeRepo(wide)), undefined);
  assert.deepEqual(
    [crowded.folders.length, crowded.moreFolders, crowded.models.length, crowded.more],
    [WIDGET_LIST_CAP, 10, 0, 1],
  );
});

test("widget_list_folder's use-case: a folder its own gate would refuse is no entry but counts in moreFolders, so the tree says to type to filter", async () => {
  // names a POSIX disk can hold: listed by a store as they are, on any platform
  const listing = (paths: string[]) => ({
    models: paths.map((path) => ({ path, notation: "wardley", id: path.slice(path.lastIndexOf("/") + 1, -4) })),
    duplicates: [],
  });
  const over = (base: RepoContext, paths: string[]): RepoContext => {
    const store = {
      list: async () => listing(paths),
      read: async () => {
        throw new Error("not read here");
      },
    } as unknown as ContentStore;
    return { ...base, store };
  };
  const ctx = over(contextFor(makeRepo({ "processes/top.owm": map("Top") })), [
    "processes/Q4\tdraft/pricing.owm",
    "processes/a\\b/c/deep.owm",
    "processes/a\\b/x.owm",
    "processes/a\\b/x2.owm",
    "processes/line\u0007bell/y.owm",
    "processes/ok/bad\\x/z.owm",
    "processes/ok/w.owm",
    "processes/top.owm",
  ]);
  const top = await listWidgetFolder(ctx, undefined);
  assert.deepEqual(
    top.folders,
    [{ path: "processes/ok", models: 2 }],
    "a tab, a backslash or a control character: no entry; a folder counts every model below it",
  );
  assert.deepEqual(
    top.models.map((m) => m.path),
    ["processes/top.owm"],
  );
  assert.deepEqual([top.moreFolders, top.more], [3, 0], "each refused folder once, however many models it holds");
  const ok = await listWidgetFolder(ctx, "processes/ok");
  assert.deepEqual(
    [ok.folders, ok.models.map((m) => m.path), ok.moreFolders],
    [[], ["processes/ok/w.owm"], 1],
    "below a folder too: the folder that holds the refused one counts it",
  );
  // a models folder ".": a folder that reads as a drive letter is refused as an absolute path, so it is no entry
  const flat = over(contextFor(makeRepo({ "maps/t.owm": map("T") }, { models: "." })), [
    "C:stuff/v.owm",
    "maps/t.owm",
    "order.owm",
  ]);
  const root = await listWidgetFolder(flat, undefined);
  assert.deepEqual(root.folders, [{ path: "maps", models: 1 }]);
  assert.deepEqual(
    root.models.map((m) => m.path),
    ["order.owm"],
  );
  assert.equal(root.moreFolders, 1);
});

test("widget_list_folder's use-case: rows stop before 100,000 bytes of JSON, counted in UTF-8", async () => {
  const folder = `processes/${"ein-langer-ordnername-".repeat(5)}ende`;
  const files: Record<string, string> = {};
  for (let i = 0; i < 400; i++) files[`${folder}/karte-${pad(i)}.owm`] = map(`${pad(i)} ${"Ä".repeat(114)}`);
  const listed = await listWidgetFolder(contextFor(makeRepo(files)), folder);
  const bytes = new TextEncoder().encode(JSON.stringify(listed)).length;
  assert.ok(bytes <= WIDGET_LIST_MAX_BYTES, `the answer: ${bytes} bytes`);
  assert.ok(listed.models.length < 400 && listed.models.length > 100, `fewer rows (${listed.models.length})`);
  assert.equal(listed.more, 400 - listed.models.length, "more counts the rest");
});
