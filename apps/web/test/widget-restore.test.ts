/**
 * designIQ local's restore after a chat reload (src/mcp-app/core/restore.ts,
 * core/modeler-memory.ts, core/open-gate.ts, core/origin.ts;
 * docs/local-designiq-design.md "Widget changes" 10): the open result names a
 * modeler id, the record designIQ keeps of it says what the modeler showed
 * last, and a modeler mounted again opens that model from the record's folder.
 *
 * planOpen is a table; the rest runs on the real lifecycle over the local
 * ports, composed as core/widget.ts composes it, with two recording Apps
 * whose replies read and write one shared server: the two server processes
 * of the host (the model's calls and the view's) on one folder of records.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import type { WidgetModelerStateWire } from "@designiq/contracts/live-host";

import type { ModelInput } from "../src/mcp-app/core/lifecycle.ts";
import { openResultOf, RESULT_GRACE_MS } from "../src/mcp-app/core/open-gate.ts";
import { planOpen, STATE_TIMEOUT_MS } from "../src/mcp-app/core/restore.ts";
import { switchModel } from "../src/mcp-app/core/switch.ts";
import { type FakeApp, tick } from "./fakes.ts";
import {
  A,
  B,
  C,
  ELSEWHERE,
  ELSEWHERE_REPO,
  ID,
  modeler,
  openText,
  P,
  REPO,
  ROOT,
  type Server,
  server,
  shows,
  stopModelers,
  until,
} from "./modeler-host.ts";

afterEach(stopModelers);

/** the folder above ROOT: a read named ROOT climbs to its designiq.yml once ROOT is still there but holds none */
const PARENT = "/work";
const PARENT_REPO = "work@9c0d1e2f";

/** the open result's text without its Folder line: a host that cut it */
const withoutFolder = (text: string): string => text.replace(/\nFolder: [^\n]*/, "");
/** the open result's text without its Modeler line: an open that named no modeler */
const withoutId = (text: string): string => text.replace(/\nModeler id: [^\n]*$/, "");

/** the reads the modeler sent, as their arguments */
const reads = (w: { f: FakeApp }): Array<Record<string, unknown>> =>
  w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args);

// ── planOpen ────────────────────────────────────────────────────────────────

const known = (over: Partial<Extract<WidgetModelerStateWire, { known: true }>> = {}) => ({
  modeler: ID,
  known: true as const,
  root: ROOT,
  repo: REPO,
  notation: "wardley",
  opened: A,
  shows: B,
  back: [A],
  ...over,
});

test("planOpen, known and moved: loads shows from the record root, exactly, without the input's other arguments; opened = record.opened; no bind", () => {
  const input: ModelInput = { path: A, root: "/somewhere/else", scenario: "s1" };
  const plan = planOpen({ input, modeler: ID, repo: REPO }, known());
  assert.deepEqual(plan.load, { path: B, exactRoot: ROOT }, "the record's folder exactly, not the open call's root");
  assert.deepEqual(plan.fallback, { path: A, exactRoot: ROOT, scenario: "s1" }, "the input, from the record root");
  assert.equal(plan.opened, A);
  assert.equal(plan.bind, undefined, "no bind: the first read names the root, and its process adopts it");
  assert.deepEqual(plan.record, known());
});

test("planOpen, shows = opened: the input with the record root, exactly (the scenario stays)", () => {
  const plan = planOpen({ input: { path: A, scenario: "s1" }, modeler: ID, repo: REPO }, known({ shows: A, back: [] }));
  assert.deepEqual(plan.load, { path: A, exactRoot: ROOT, scenario: "s1" });
  assert.equal(plan.fallback, undefined, "nothing else to fall back to");
  assert.equal(plan.bind, undefined);
  assert.equal(plan.opened, A);
});

test("planOpen, unknown, conflict, failed or no id: the input as today, bind = _meta id", () => {
  const input: ModelInput = { path: A, root: "/work/models" };
  for (const [name, facts, state] of [
    ["unknown", { input, modeler: ID, repo: REPO }, { modeler: ID, known: false as const }],
    ["conflict", { input, conflict: true as const, repo: REPO }, undefined],
    ["failed", { input, modeler: ID, repo: REPO }, undefined],
    ["no id", { input, repo: REPO }, undefined],
    ["another id's record", { input, modeler: ID, repo: REPO }, known({ modeler: "mdl-AAAAAAAAAA" })],
  ] as const) {
    const plan = planOpen(facts, state);
    assert.equal(plan.load, input, `${name}: the input as it came`);
    assert.equal(plan.bind, REPO, name);
    assert.equal(plan.opened, A, name);
    assert.equal(plan.record, undefined, name);
    assert.equal(plan.fallback, undefined, name);
  }
  assert.equal(planOpen({ input }, undefined).bind, undefined, "no _meta, no bind");
});

test("planOpen, no input: a known record loads shows; an unknown one plans nothing", () => {
  assert.deepEqual(planOpen({ modeler: ID }, known()).load, { path: B, exactRoot: ROOT });
  assert.deepEqual(planOpen({ modeler: ID }, known()).fallback, { path: A, exactRoot: ROOT });
  assert.deepEqual(planOpen({ modeler: ID }, known({ shows: A, back: [] })).load, { path: A, exactRoot: ROOT });
  assert.deepEqual(planOpen({ modeler: ID, repo: REPO }, { modeler: ID, known: false }), {});
  assert.deepEqual(planOpen({ repo: REPO }, undefined), {});
});

test("planOpen without a deciding record: the opened path from the folder the open result's text names, exactly (no id, a state call that failed, known false, ids that disagree), and no root id bound beside that folder", () => {
  const input: ModelInput = { path: A, scenario: "s1" };
  const text = (t: string) => ({ content: [{ type: "text", text: t }] });
  const meta = { _meta: { "designiq/repo": REPO } };
  for (const [name, result, state] of [
    ["a text-only result without an id", text(withoutId(openText(ID))), undefined],
    ["an id whose state call failed or ran out of time", text(openText(ID)), undefined],
    ["an id designIQ keeps no record of", text(openText(ID)), { modeler: ID, known: false as const }],
    ["ids that disagree", { ...text(openText(ID)), structuredContent: { modelerId: "mdl-AAAAAAAAAA" } }, known()],
  ] as const) {
    const plan = planOpen({ input, ...openResultOf(result) }, state);
    assert.deepEqual(plan.load, { path: A, scenario: "s1", exactRoot: ROOT }, `${name}: read from the result's folder`);
    assert.equal(plan.bind, undefined, `${name}: no _meta, no bind`);
    assert.equal(plan.opened, A, name);
    assert.equal(plan.record, undefined, name);
    assert.equal(plan.fallback, undefined, name);
    const bound = planOpen({ input, ...openResultOf({ ...result, ...meta }) }, state);
    assert.deepEqual(bound.load, { path: A, scenario: "s1", exactRoot: ROOT }, `${name}, with _meta: the same read`);
    assert.equal(
      bound.bind,
      undefined,
      `${name}, with _meta: no root id bound, the read's landing adopts the one its process names`,
    );
    // a host that cut the Folder line: the _meta root id is the only word on the folder
    const cut = { ...result, ...meta, ...text(withoutFolder(result.content[0]!.text)) };
    const unfoldered = planOpen({ input, ...openResultOf(cut) }, state);
    assert.equal(unfoldered.load, input, `${name}, with _meta and no Folder line: the input as it came`);
    assert.equal(unfoldered.bind, REPO, `${name}, with _meta and no Folder line: the root id bound`);
  }
  assert.deepEqual(input, { path: A, scenario: "s1" }, "the tool input itself is left as it came");
});

test("planOpen without a record: structuredContent.root wins over the text, either over Claude's own root (the folder it resolved to), and a result that names no folder leaves the input as it came", () => {
  const input: ModelInput = { path: A };
  const text = [{ type: "text", text: openText(ID) }];
  const other = "/work/other";
  assert.deepEqual(
    planOpen({ input, ...openResultOf({ content: text, structuredContent: { root: other } }) }, undefined).load,
    { path: A, exactRoot: other },
    "structuredContent.root",
  );
  assert.deepEqual(
    planOpen({ input, ...openResultOf({ content: text, structuredContent: { root: "" } }) }, undefined).load,
    { path: A, exactRoot: ROOT },
    "an empty structuredContent.root: the text's",
  );
  const own: ModelInput = { path: A, root: "/claude/named" };
  assert.deepEqual(
    planOpen({ input: own, ...openResultOf({ content: text, structuredContent: { root: other } }) }, undefined).load,
    { path: A, exactRoot: other },
    "the folder Claude's own root resolved to, never searched upward again",
  );
  assert.equal(
    planOpen(
      { input: own, ...openResultOf({ content: [{ type: "text", text: withoutFolder(openText(ID)) }] }) },
      undefined,
    ).load,
    own,
    "a result that names no folder: Claude's own root",
  );
  for (const [name, result] of [
    ["no Folder line", { content: [{ type: "text", text: withoutFolder(openText(ID)) }] }],
    ["a Folder line of a relative path", { content: [{ type: "text", text: `Opened ${A}.\nFolder: maps` }] }],
    ["no text", { _meta: { "designiq/repo": REPO } }],
  ] as const) {
    assert.equal(planOpen({ input, ...openResultOf(result) }, undefined).load, input, `${name}: the input as it came`);
  }
  // a known record decides: the result's folder changes nothing
  const plan = planOpen({ input, ...openResultOf({ content: text, structuredContent: { root: other } }) }, known());
  assert.deepEqual(plan.load, { path: B, exactRoot: ROOT }, "the record's folder");
  assert.deepEqual(plan.fallback, { path: A, exactRoot: ROOT });
});

test("planOpen, a record whose folder is gone or pruned (known false): the folder the result names, exactly, as without a record, with Claude's own root too; its read refuses a folder that is gone", () => {
  const input: ModelInput = { path: A, scenario: "s1" };
  const result = openResultOf({ content: [{ type: "text", text: openText(ID) }], _meta: { "designiq/repo": REPO } });
  assert.equal(result.folder, ROOT, "fixture: the result names the record's folder");
  const plan = planOpen({ input, ...result }, { modeler: ID, known: false });
  assert.deepEqual(plan.load, { ...input, exactRoot: ROOT }, "the folder, never searched upward");
  assert.equal(plan.bind, undefined, "no root id: one the view's process never used would redirect Try again");
  assert.equal(plan.opened, A);
  assert.equal(plan.record, undefined);
  assert.equal(plan.fallback, undefined);
  const own: ModelInput = { path: A, root: ROOT };
  assert.deepEqual(planOpen({ input: own, ...result }, { modeler: ID, known: false }).load, {
    path: A,
    exactRoot: ROOT,
  });
  assert.deepEqual(input, { path: A, scenario: "s1" }, "the tool input itself is left as it came");
});

// ── on the real lifecycle ───────────────────────────────────────────────────

/** widget 1: opened by the model on A with the id in its result, then the user switched to B */
async function firstModeler(s: Server) {
  s.mint(ID);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({
    content: [{ type: "text", text: openText(ID) }],
    structuredContent: { modelerId: ID },
    _meta: { "designiq/repo": REPO, "designiq/modeler": ID },
  });
  await until(() => shows(w, A) && w.moves().length === 1, "widget 1 on A");
  const verdict = await switchModel(w.host, { repo: REPO, path: B });
  assert.equal(verdict.ok, true);
  await until(() => w.moves().length === 2, "the move to B");
  await w.memory.settled();
  return w;
}

test("widget 1 loads A and switches to B: moved via shown for A, then via open for B with back [A]", async () => {
  const s = server();
  const w = await firstModeler(s);
  assert.deepEqual(w.moves(), [
    { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" },
    { modeler: ID, notation: "wardley", repo: REPO, path: B, via: "open" },
  ]);
  assert.equal(s.records.get(ID)?.shows, B);
  assert.deepEqual(s.records.get(ID)?.back, [A]);
  assert.deepEqual(w.memory.back(), [A], "the mirror agrees");
  assert.deepEqual(w.shown.at(-1), { file: "tea.owm", path: A, onOpen: w.shown.at(-1)?.onOpen });
  assert.deepEqual(w.binds, [], "a known record binds nothing");
});

test("widget 2, with input A and a text-only result (no structuredContent, no _meta): its calls hold no get_model_content of A and one of B with root R exactly and no repo; no bindRepo; origin names A; its first landing writes via shown", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, B) && w.moves().length === 1, "widget 2 on B");
  await w.memory.settled();
  const reads = w.f.calls.filter((c) => c.name === "get_model_content");
  assert.deepEqual(
    reads.map((c) => c.args),
    [{ path: B, exactRoot: ROOT, notation: "wardley" }],
    "one read of B from the record's folder, none of A",
  );
  // the state call names no notation: the record's paths tell the modeler what it shows
  assert.deepEqual(w.f.calls[0], {
    name: "widget_modeler_state",
    args: { modeler: ID },
    options: { timeout: STATE_TIMEOUT_MS },
  });
  assert.deepEqual(w.binds, []);
  assert.equal(w.shown.at(-1)?.file, "tea.owm", "the origin line names what Claude opened");
  assert.equal(w.shown.at(-1)?.path, A);
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: B, via: "shown" }]);
  assert.deepEqual(s.records.get(ID)?.back, [A], "a landing that is no navigation keeps Back");
  assert.deepEqual(w.chrome.toasts, []);
});

test("a modeler mounted again whose result names no record (no id, an unknown one, a state call that fails) reads the opened path from the folder its text names, not from the view process's own", async () => {
  const cases: Array<[string, string, ((args: Record<string, unknown>) => unknown) | undefined]> = [
    ["no id", withoutId(openText(ID)), undefined],
    ["unknown", openText(ID), undefined],
    ["the state call fails", openText(ID), () => new Error("no answer")],
  ];
  for (const [name, text, state] of cases) {
    const s = server();
    const w = modeler(s, state ? { state } : {});
    w.gate.input({ path: A });
    w.result({ content: [{ type: "text", text }] });
    await until(() => shows(w, A), `${name}: A`);
    await w.memory.settled();
    assert.deepEqual(
      w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args),
      [{ path: A, exactRoot: ROOT, notation: "wardley" }],
      `${name}: one read, from the folder the result names`,
    );
    assert.equal(w.lc.document()?.repo, REPO, `${name}: the canvas reads from that folder`);
    assert.deepEqual(w.binds, [], `${name}: no _meta, nothing bound`);
    assert.deepEqual(w.failures, [], `${name}: no card`);
    assert.deepEqual(w.chrome.toasts, [], `${name}: no toast`);
  }
  // the result first, naming an id designIQ keeps no record of: the open loads nothing, and the input that joins
  // it reads from the result's folder too
  const s = server();
  const w = modeler(s);
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => !w.gate.holds(), "the open without an input settled");
  assert.equal(w.lc.hasLoaded(), false, "nothing to load yet");
  w.gate.input({ path: A });
  await until(() => shows(w, A), "the joined input: A");
  assert.deepEqual(
    w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args),
    [{ path: A, exactRoot: ROOT, notation: "wardley" }],
    "the joined input, read from the folder the result names",
  );
  assert.equal(w.lc.document()?.repo, REPO);
});

/** the record's folder is gone: renamed (`lost` false), or still there without its designiq.yml (`lost`), which a
 *  read named it by `root` would climb from to the folder above it, a repository with a model of the same name */
function folderGone(s: Server, lost: boolean): void {
  delete s.roots[ROOT];
  if (lost) s.dirs.add(ROOT);
  s.roots[PARENT] = { repo: PARENT_REPO, files: new Set([A]) };
}

test("a modeler whose open result names a folder that is gone (renamed, or without its designiq.yml) reads it exactly and opens nothing of another folder: a record whose folder is gone, an unknown id, a state call that never answers, Claude's own root, with _meta and without, at the open and for an input that joins it", async () => {
  const text = [{ type: "text", text: openText(ID) }];
  const cases: Array<[string, { record?: true; state?: () => unknown; input?: ModelInput }]> = [
    ["a record whose folder is gone", { record: true }],
    ["an id designIQ keeps no record of", {}],
    ["a state call that never answers", { record: true, state: () => new Promise(() => {}) }],
    ["Claude's own root", { record: true, input: { path: A, root: ROOT } }],
  ];
  for (const lost of [false, true]) {
    for (const meta of [false, true]) {
      for (const [label, o] of cases) {
        const name = `${label}, ${lost ? "its designiq.yml removed" : "renamed"}, ${meta ? "with" : "without"} _meta`;
        const s = server();
        if (o.record) await firstModeler(s);
        folderGone(s, lost);
        const w = modeler(s, o.state ? { state: o.state } : {});
        w.gate.input(o.input ?? { path: A });
        w.result({ content: text, ...(meta ? { _meta: { "designiq/repo": REPO } } : {}) });
        if (o.state) {
          await until(() => w.names().includes("widget_modeler_state"), `${name}: the state call`);
          w.timers.advance(STATE_TIMEOUT_MS);
        }
        await until(() => w.failures.length === 1, `${name}: the card`);
        await w.memory.settled();
        assert.deepEqual(
          reads(w),
          [{ path: A, exactRoot: ROOT, notation: "wardley" }],
          `${name}: one read, of the folder exactly`,
        );
        assert.match(
          String(w.failures[0]),
          lost ? /holds no designiq\.yml any more/ : /does not exist any more/,
          `${name}: the card says the folder is gone`,
        );
        assert.equal(w.lc.document(), undefined, `${name}: nothing of the parent folder or the view's own`);
        assert.deepEqual(w.moves(), [], `${name}: nothing written`);
        assert.deepEqual(w.binds, [], `${name}: no root id bound beside the folder the result names`);
        // Try again on the card reads that folder again, exactly, never another folder, and says the same
        await w.lc.load(w.lc.lastInput()!).catch((err: unknown) => void w.failures.push(err));
        assert.deepEqual(reads(w)[1], { path: A, exactRoot: ROOT, notation: "wardley" }, `${name}: Try again`);
        assert.equal(w.lc.document(), undefined, `${name}: Try again opens nothing either`);
        assert.equal(String(w.failures[1]), String(w.failures[0]), `${name}: Try again shows the same card`);
        // the folder is back: Try again opens the model from it
        s.roots[ROOT] = { repo: REPO, files: new Set([A, B, C]) };
        s.dirs.delete(ROOT);
        await w.lc.load(w.lc.lastInput()!);
        assert.deepEqual(reads(w)[2], { path: A, exactRoot: ROOT, notation: "wardley" }, `${name}: Try again, back`);
        assert.deepEqual(w.lc.document(), { repo: REPO, path: A }, `${name}: the model, once its folder is back`);
      }
    }
  }
  // the result first: the open loads nothing, and the input that joins it reads the folder exactly too
  const s = server();
  await firstModeler(s);
  folderGone(s, true);
  const j = modeler(s);
  j.result({ content: text, _meta: { "designiq/repo": REPO } });
  await until(() => !j.gate.holds(), "the open without an input settled");
  assert.equal(j.lc.hasLoaded(), false, "nothing to load yet");
  j.gate.input({ path: A });
  await until(() => j.failures.length === 1, "the joined input's card");
  assert.deepEqual(reads(j), [{ path: A, exactRoot: ROOT, notation: "wardley" }], "the joined input, exactly");
  assert.equal(j.lc.document(), undefined, "not the parent folder's model");
});

test("a known record's folder that loses its designiq.yml right after the state call (a checkout, say): the record's read and its fallback read that folder exactly, and neither opens the parent folder's model of the same path", async () => {
  const s = server();
  await firstModeler(s);
  const text = [{ type: "text", text: openText(ID) }];
  const w = modeler(s, {
    // known when asked, then gone before the read reaches the server
    state: (args) => {
      const r = s.records.get(args.modeler as string)!;
      const answer = { modeler: ID, known: true, root: r.root, repo: REPO, notation: r.notation };
      const shown = { opened: r.opened, shows: r.shows, back: [...r.back] };
      folderGone(s, true);
      s.roots[PARENT]!.files.add(B);
      return { ...answer, ...shown };
    },
  });
  w.gate.input({ path: A });
  w.result({ content: text, _meta: { "designiq/repo": REPO } });
  await until(() => w.failures.length === 1 || w.lc.document() !== undefined, "the reads' outcome");
  await w.memory.settled();
  assert.deepEqual(
    reads(w),
    [
      { path: B, exactRoot: ROOT, notation: "wardley" },
      { path: A, exactRoot: ROOT, notation: "wardley" },
    ],
    "the record's model, then its fallback, both from the record's folder exactly",
  );
  assert.equal(w.lc.document(), undefined, "nothing of the parent folder");
  assert.match(String(w.failures[0]), /holds no designiq\.yml any more/, "the card says the folder lost it");
  assert.deepEqual(w.moves(), [], "nothing written");
  assert.equal(w.chrome.toasts.at(-1)?.title, "Could not reopen coffee.owm");
});

test("the origin line's button opens what Claude opened: checks the version, switches, writes via open and hides", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, B) && w.moves().length === 1, "widget 2 on B");
  w.shown.at(-1)!.onOpen();
  await until(() => shows(w, A) && w.moves().length === 2, "back on A");
  await w.memory.settled();
  assert.deepEqual(w.names().slice(-3), [`model_version ${A}`, `get_model_content ${A}`, `widget_modeler_moved ${A}`]);
  assert.equal(w.moves().at(-1)?.via, "open");
  assert.equal(w.shown.at(-1), undefined, "the canvas shows what Claude opened: no line");
  assert.deepEqual(s.records.get(ID)?.back, [B]);
});

test("the origin line's switch that a newer load overtakes says nothing: no Stayed on over the model that landed", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, B) && w.moves().length === 1, "widget 2 on B");
  const release = s.hold(A);
  const from = w.f.calls.length;
  w.shown.at(-1)!.onOpen();
  await until(() => w.names().slice(from).includes(`get_model_content ${A}`), "the origin switch's read of A");
  // another switch whose load starts later (New…, Back or Open… after their own round trips) takes the widget
  assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
  await until(() => shows(w, C), "C");
  release();
  await tick(20);
  await w.memory.settled();
  assert.ok(shows(w, C), "the newer load took the widget");
  assert.deepEqual(
    w.chrome.toasts.filter((t) => t.key === "origin"),
    [],
    "no Stayed on coffee.owm over a canvas that shows water.owm",
  );
  assert.deepEqual(w.failures, []);
});

test("the restored read fails: the restore toast (exact copy), then A with root R exactly", async () => {
  const s = server();
  await firstModeler(s);
  s.roots[ROOT]!.files.delete(B);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, A), "the fallback to A");
  await w.memory.settled();
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "warning",
      title: "Could not reopen coffee.owm",
      detail:
        "This modeler showed it last, but it cannot be opened now. It shows tea.owm, the model Claude opened here.",
      key: "restore",
    },
  ]);
  assert.deepEqual(
    w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args),
    [
      { path: B, exactRoot: ROOT, notation: "wardley" },
      { path: A, exactRoot: ROOT, notation: "wardley" },
    ],
  );
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.equal(w.shown.at(-1), undefined, "it shows what Claude opened");
  assert.deepEqual(w.failures, [], "no card: the fallback landed");
});

test("the restored model reads but cannot be opened (its import fails): the same toast, then A with root R, and the record learns A", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s);
  // B was changed outside the modeler into a file the canvas cannot import
  const importText = w.engine.importText.bind(w.engine);
  w.engine.importText = async (text) => {
    if (text === `text of ${B}`) throw new Error("bad import");
    return importText(text);
  };
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, A) && w.moves().length === 1, "the fallback to A");
  await w.memory.settled();
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "warning",
      title: "Could not reopen coffee.owm",
      detail:
        "This modeler showed it last, but it cannot be opened now. It shows tea.owm, the model Claude opened here.",
      key: "restore",
    },
  ]);
  assert.deepEqual(
    w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args.path),
    [B, A],
  );
  assert.deepEqual(w.failures, [], "no card: the fallback landed");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.equal(s.records.get(ID)?.shows, A, "the next reload starts on A too");
});

test("the restored read fails and so does the fallback's: the toast says only that it could not reopen the model, and the card follows", async () => {
  const s = server();
  await firstModeler(s);
  s.roots[ROOT]!.files.delete(B);
  s.roots[ROOT]!.files.delete(A);
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.failures.length === 1, "the fallback's failure");
  await w.memory.settled();
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "warning",
      title: "Could not reopen coffee.owm",
      detail: "This modeler showed it last, but it cannot be opened now.",
      key: "restore",
    },
  ]);
  assert.match(String(w.failures[0]), /tea\.owm is gone/, "the card names the read that failed");
  assert.equal(w.lc.document(), undefined, "nothing landed");
  assert.deepEqual(w.moves(), []);
});

test("an unknown id, a state call refused for the key, and one that never answers (timer): A as today, no record made under that id", async () => {
  const cases: Array<[string, ((args: Record<string, unknown>) => unknown) | undefined]> = [
    ["unknown", undefined],
    [
      "refused for the key",
      () => new Error("widget_modeler_state is internal to the designIQ modeler widget and needs its key."),
    ],
    ["never answers", () => new Promise(() => {})],
  ];
  for (const [name, state] of cases) {
    const s = server();
    const w = modeler(s, state ? { state } : {});
    w.gate.input({ path: A });
    w.result({ content: [{ type: "text", text: openText(ID) }], _meta: { "designiq/repo": REPO } });
    if (name === "never answers") {
      await tick(10);
      assert.equal(w.lc.hasLoaded(), false, `${name}: still waiting for the state`);
      w.timers.advance(STATE_TIMEOUT_MS);
    }
    await until(() => shows(w, A), `${name}: A`);
    await w.memory.settled();
    assert.deepEqual(
      w.f.calls.find((c) => c.name === "get_model_content")?.args,
      { path: A, exactRoot: ROOT, notation: "wardley" },
      `${name}: the input, read from the folder the result names`,
    );
    assert.deepEqual(w.binds, [], `${name}: no root id bound beside the folder the result names`);
    // a known false writes nothing; a state call with no answer tries the id once, which the server refuses
    assert.deepEqual(
      w.moves().map((m) => m.via),
      name === "unknown" ? [] : ["shown"],
      `${name}: what was tried`,
    );
    assert.equal(s.records.size, 0, `${name}: no record made`);
    assert.equal(w.memory.id(), undefined, `${name}: no id kept`);
  }
});

test("a state call that fails or never answers on a known record: A as before, and this mount's landings still reach the record, so the next reload shows where the user left it", async () => {
  const cases: Array<[string, () => unknown]> = [
    [
      "fails",
      () => new Error("widget_modeler_state: designIQ could not read this modeler's record on this computer just now."),
    ],
    ["never answers", () => new Promise(() => {})],
  ];
  for (const [name, state] of cases) {
    const s = server();
    await firstModeler(s);
    const w = modeler(s, { state });
    w.gate.input({ path: A });
    w.result({ content: [{ type: "text", text: openText(ID) }], _meta: { "designiq/repo": REPO } });
    if (name === "never answers") {
      await tick(10);
      w.timers.advance(STATE_TIMEOUT_MS);
    }
    await until(() => shows(w, A) && w.moves().length === 1, `${name}: A, written`);
    await w.memory.settled();
    assert.deepEqual(
      w.f.calls.find((c) => c.name === "get_model_content")?.args,
      { path: A, exactRoot: ROOT, notation: "wardley" },
      `${name}: the input from the folder the result names, as without a record`,
    );
    assert.deepEqual(w.binds, [], `${name}: no root id bound beside the folder the result names`);
    assert.equal(w.memory.id(), ID, `${name}: the id stays`);
    assert.equal(s.records.get(ID)?.shows, A, `${name}: the record says what the canvas shows`);
    assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
    await until(() => w.moves().length === 2, `${name}: the switch to C`);
    await w.memory.settled();
    assert.deepEqual(
      w.moves().map((m) => [m.path, m.via]),
      [
        [A, "shown"],
        [C, "open"],
      ],
      name,
    );
    // the next reload whose state call answers restores C, where the user left this mount
    const next = modeler(s);
    next.gate.input({ path: A });
    next.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => shows(next, C), `${name}: the next mount on C`);
  }
  // a text-only replay without its Folder line read from the view process's own folder: the server refuses the
  // move there, and the id drops
  const s = server();
  await firstModeler(s);
  const w = modeler(s, { state: () => new Error("no answer") });
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: withoutFolder(openText(ID)) }] });
  await until(() => shows(w, A) && w.moves().length === 1, "A from elsewhere");
  await w.memory.settled();
  assert.equal(w.lc.document()?.repo, ELSEWHERE_REPO);
  assert.equal(w.memory.id(), undefined, "another folder: dropped");
  assert.equal(s.records.get(ID)?.shows, B, "the record is left as it was");
});

test("a late result whose state call fails: the canvas stays, and the record learns what it shows", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s, { state: () => new Error("no answer") });
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "the input alone after the grace");
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.moves().length === 1, "the canvas written");
  await w.memory.settled();
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.ok(shows(w, A), "nothing restored");
  assert.equal(s.records.get(ID)?.shows, A);
  assert.equal(w.memory.id(), ID);
});

// ── a late result over a lone input that loaded nothing ─────────────────────

/** a modeler whose tool input opened alone once RESULT_GRACE_MS passed without its result, and whose read failed:
 *  several recent folders, and the input names none (or a root that is gone) */
async function aloneAndFailed(
  s: Server,
  o: Parameters<typeof modeler>[1] = {},
  input: ModelInput = { path: A },
): Promise<ReturnType<typeof modeler>> {
  s.detects.root = undefined;
  const w = modeler(s, o);
  w.gate.input(input);
  w.timers.advance(RESULT_GRACE_MS);
  await until(() => w.failures.length === 1, "the lone read's card");
  assert.equal(w.lc.document(), undefined, "fixture: nothing loaded");
  return w;
}

test("a late result that names no record rereads a lone input whose read failed (several recent folders) from the folder it names: no id, ids that disagree, an id designIQ keeps no record of", async () => {
  const text = [{ type: "text", text: openText(ID) }];
  const cases: Array<[string, { content: unknown[]; structuredContent?: unknown }]> = [
    ["no id", { content: [{ type: "text", text: withoutId(openText(ID)) }] }],
    ["ids that disagree", { content: text, structuredContent: { modelerId: "mdl-AAAAAAAAAA" } }],
    ["an id designIQ keeps no record of", { content: text }],
  ];
  for (const [name, result] of cases) {
    const s = server();
    const w = await aloneAndFailed(s);
    assert.match(String(w.failures[0]), /Several designIQ content repositories found/, `${name}: the card`);
    w.result({ ...result, _meta: { "designiq/repo": REPO } });
    await until(() => shows(w, A), `${name}: A, read again`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      `${name}: the second read names the folder the result names`,
    );
    assert.equal(w.lc.document()?.repo, REPO, name);
    assert.deepEqual(w.binds, [], `${name}: no root id bound beside the folder the result names`);
    assert.equal(w.failures.length, 1, `${name}: no card after it`);
    assert.deepEqual(w.moves(), [], `${name}: no record to write to`);
    assert.equal(w.memory.opened(), A, name);
  }
});

test("a late result whose state call fails or runs out of time rereads a lone input whose read failed from the folder it names, and the record follows the canvas", async () => {
  const cases: Array<[string, () => unknown]> = [
    [
      "fails",
      () => new Error("widget_modeler_state: designIQ could not read this modeler's record on this computer just now."),
    ],
    ["never answers", () => new Promise(() => {})],
  ];
  for (const [name, state] of cases) {
    const s = server();
    await firstModeler(s);
    const w = await aloneAndFailed(s, { state });
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    if (name === "never answers") {
      await until(() => w.names().includes("widget_modeler_state"), `${name}: the state call`);
      w.timers.advance(STATE_TIMEOUT_MS);
    }
    await until(() => shows(w, A) && w.moves().length === 1, `${name}: A, read again and written`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      name,
    );
    assert.equal(w.lc.document()?.repo, REPO, name);
    assert.deepEqual(
      w.moves(),
      [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }],
      `${name}: the first landing, written to the id`,
    );
    assert.equal(s.records.get(ID)?.shows, A, `${name}: the record follows the canvas`);
    assert.equal(w.memory.id(), ID, name);
    assert.equal(w.failures.length, 1, `${name}: no card after it`);
    assert.deepEqual(w.chrome.toasts, [], name);
  }
});

test("a late result rereads a lone input whose folder is gone exactly, and nothing when the lone read landed from the folder the result names", async () => {
  /** the result, then time for the restore's late step (its state call answers at once here) */
  const late = async (w: ReturnType<typeof modeler>, text: string): Promise<void> => {
    w.result({ content: [{ type: "text", text }] });
    await tick(30);
    await w.memory.settled();
  };
  // the record's folder lost its designiq.yml: the result names that folder, read exactly, so it climbs nowhere
  {
    const s = server();
    await firstModeler(s);
    folderGone(s, true);
    const w = await aloneAndFailed(s);
    await late(w, openText(ID));
    assert.ok(w.names().includes("widget_modeler_state"), "gone: the state call");
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      "gone: the second read names the folder exactly",
    );
    assert.equal(w.lc.document(), undefined, "gone: nothing from the parent folder");
    assert.equal(w.failures.length, 2, "gone: its card says the folder is gone");
    assert.match(String(w.failures[1]), /holds no designiq\.yml any more/);
    assert.deepEqual(w.moves(), []);
  }
  // Claude's own root, whose folder lost its designiq.yml before the lone read: that read climbed to the parent
  // folder's model of the same path. The result names the folder Claude's root resolved to when it opened, so the
  // input is read again from it exactly, as the open path reads it: its card, never the parent's model, which
  // autosave would write over
  for (const meta of [false, true]) {
    const name = `Claude's own root, climbed, ${meta ? "with" : "without"} _meta`;
    const s = server();
    folderGone(s, true);
    const w = modeler(s);
    w.gate.input({ path: A, root: ROOT });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), `${name}: the lone read landed`);
    assert.equal(w.lc.document()?.repo, PARENT_REPO, `${name}: fixture: the parent folder's model`);
    w.result({
      content: [{ type: "text", text: withoutId(openText(ID)) }],
      ...(meta ? { _meta: { "designiq/repo": REPO } } : {}),
    });
    await until(() => w.failures.length === 1, `${name}: the card`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, root: ROOT, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      `${name}: read again from the folder the result names, exactly`,
    );
    assert.match(String(w.failures[0]), /holds no designiq\.yml any more/, `${name}: the card says the folder is gone`);
    assert.equal(w.lc.document(), undefined, `${name}: nothing of the parent folder`);
    assert.deepEqual(w.binds, [], `${name}: no root id bound`);
    assert.ok(!w.names().some((n) => n.startsWith("save_model_content")), `${name}: nothing saved`);
  }
  // Claude's own root that resolved to the folder the result names: the canvas reads from it, nothing is read again
  for (const meta of [false, true]) {
    const name = `Claude's own root, landed there, ${meta ? "with" : "without"} _meta`;
    const s = server();
    const w = modeler(s);
    w.gate.input({ path: A, root: ROOT });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), `${name}: the lone read landed`);
    w.result({
      content: [{ type: "text", text: withoutId(openText(ID)) }],
      ...(meta ? { _meta: { "designiq/repo": REPO } } : {}),
    });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(reads(w), [{ path: A, root: ROOT, notation: "wardley" }], `${name}: no second read`);
    assert.deepEqual(w.lc.document(), { repo: REPO, path: A }, `${name}: the model shown stays`);
    assert.deepEqual(w.failures, [], name);
  }
  // the lone read landed from the folder the result names (the view's process detects that one): its root id is the
  // result's, so the model shown stays
  {
    const s = server();
    s.detects.root = ROOT;
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), "the lone read landed");
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(reads(w), [{ path: A, notation: "wardley" }], "landed there: no second read");
    assert.equal(w.lc.document()?.repo, REPO, "landed there: the model shown stays");
    assert.deepEqual(w.failures, []);
  }
  // the same without _meta (a host that drops it): the view's process names the root id of the result's folder
  // (model_version, exactly), which is the canvas's, so nothing is read or imported again
  const fails = (): Error => new Error("widget_modeler_state: designIQ could not read this modeler's record just now.");
  const cases: Array<[string, string, Parameters<typeof modeler>[1]]> = [
    ["no id", withoutId(openText(ID)), {}],
    ["an id designIQ keeps no record of", openText(ID), {}],
    ["a state call that fails", openText(ID), { state: fails }],
  ];
  for (const [label, text, o] of cases) {
    const name = `landed there, without _meta, ${label}`;
    const s = server();
    s.detects.root = ROOT;
    const w = modeler(s, o);
    w.gate.input({ path: A });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), `${name}: the lone read landed`);
    const imports = w.engine.imported.length;
    await late(w, text);
    assert.deepEqual(reads(w), [{ path: A, notation: "wardley" }], `${name}: no second read`);
    assert.deepEqual(
      w.f.calls.filter((c) => c.name === "model_version").map((c) => c.args),
      [{ exactRoot: ROOT, path: A }],
      `${name}: one check of the result's folder`,
    );
    assert.equal(w.engine.imported.length, imports, `${name}: no second import`);
    assert.deepEqual(w.lc.document(), { repo: REPO, path: A }, `${name}: the model shown stays`);
    assert.deepEqual(w.failures, [], name);
  }
  // the result's folder lost its designiq.yml since the lone read landed from it: the check is refused, and the
  // input is read again from that folder exactly, which shows the folder-gone card
  {
    const s = server();
    s.detects.root = ROOT;
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), "gone since: the lone read landed");
    folderGone(s, true);
    await late(w, withoutId(openText(ID)));
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      "gone since: read again, exactly",
    );
    assert.equal(w.lc.document(), undefined, "gone since: nothing of the parent folder");
    assert.match(String(w.failures[0]), /holds no designiq\.yml any more/, "gone since: the card says so");
  }
});

test("a late result rereads a lone input that landed in another folder (the view process's own) from the folder it names, over a clean canvas the user has not moved, with _meta and without", async () => {
  for (const meta of [true, false]) {
    const name = meta ? "with _meta" : "without _meta (the root id of the result's folder asked for)";
    const s = server();
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(RESULT_GRACE_MS);
    await until(() => shows(w, A), `${name}: the lone read landed`);
    assert.equal(w.lc.document()?.repo, ELSEWHERE_REPO, `${name}: fixture: from the view process's own folder`);
    w.result({
      content: [{ type: "text", text: withoutId(openText(ID)) }],
      ...(meta ? { _meta: { "designiq/repo": REPO } } : {}),
    });
    await until(() => w.lc.document()?.repo === REPO, `${name}: A, read again from the result's folder`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      `${name}: the second read names the folder the result names`,
    );
    assert.deepEqual(w.binds, [], `${name}: no root id bound beside the folder the result names`);
    assert.deepEqual(
      w.f.calls.filter((c) => c.name === "model_version").map((c) => c.args),
      meta ? [] : [{ exactRoot: ROOT, path: A }],
      `${name}: without _meta, the view's process names the result's folder's root id, another than the canvas's`,
    );
    assert.deepEqual(w.failures, [], `${name}: no card`);
    assert.equal(w.memory.opened(), A, name);
    // the canvas now reads from that folder: a Reload and the change probe name its root id
    await w.lc.reload();
    assert.deepEqual(reads(w).at(-1), { path: A, repo: REPO, notation: "wardley" }, `${name}: a Reload`);
  }
});

test("a late result over a load the user started (Try again on the card) waits for it: once it failed, the lone input is read again from the folder the result names; once it landed from that folder, nothing is", async () => {
  for (const lands of [false, true]) {
    const name = lands ? "Try again lands" : "Try again fails";
    const s = server();
    const w = await aloneAndFailed(s);
    // Try again: the lifecycle's last input again, as the card's button loads it
    const release = s.hold(A);
    const retry = w.lc.load(w.lc.lastInput()!).then(
      () => undefined,
      (err: unknown) => err,
    );
    await until(() => reads(w).length === 2, `${name}: Try again's read`);
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    assert.equal(reads(w).length, 2, `${name}: nothing read over the user's own load`);
    assert.deepEqual(w.binds, [], `${name}: nothing bound into it either`);
    // the view's process finds the result's folder by itself now (another chat made it its only recent one)
    if (lands) s.detects.root = ROOT;
    release();
    const outcome = await retry;
    if (lands) {
      assert.equal(outcome, undefined, `${name}: landed`);
      await tick(30);
      await w.memory.settled();
      assert.equal(reads(w).length, 2, `${name}: the model the user's load landed on stays`);
      assert.equal(w.lc.document()?.repo, REPO, name);
      assert.deepEqual(w.binds, [], `${name}: no root id bound, the landing named it`);
      continue;
    }
    assert.match(String(outcome), /Several designIQ content repositories found/, `${name}: as the read did`);
    await until(() => shows(w, A), `${name}: A, read again from the result's folder`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      `${name}: then the folder the result names`,
    );
    assert.equal(w.lc.document()?.repo, REPO, name);
    assert.deepEqual(w.binds, [], name);
    // a later Try again or Reload reads by the root id of the folder that landed, which this process used
    await w.lc.reload();
    assert.deepEqual(reads(w).at(-1), { path: A, repo: REPO, notation: "wardley" }, `${name}: a Reload`);
    assert.equal(w.lc.document()?.repo, REPO, `${name}: the Reload landed`);
  }
});

test("a late result with a known record over a load the user started (Try again on the card) waits for it: once it failed, the record's model is read from its folder; once it landed on that model from that folder, nothing more is read", async () => {
  // Try again fails: the record shows B, read once the user's load settled
  {
    const s = server();
    await firstModeler(s);
    const w = await aloneAndFailed(s);
    const release = s.hold(A);
    const retry = w.lc.load(w.lc.lastInput()!).then(
      () => undefined,
      (err: unknown) => err,
    );
    await until(() => reads(w).length === 2, "fails: Try again's read");
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => w.names().includes("widget_modeler_state"), "fails: the state call");
    await tick(30);
    assert.equal(reads(w).length, 2, "fails: nothing read over the user's own load");
    release();
    assert.match(String(await retry), /Several designIQ content repositories found/, "fails: as the read did");
    await until(() => shows(w, B), "fails: the record's model");
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, notation: "wardley" },
        { path: B, exactRoot: ROOT, notation: "wardley" },
      ],
      "fails: then the record's model, from its folder exactly",
    );
    assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: B, via: "shown" }]);
    assert.deepEqual(s.records.get(ID)?.back, [A]);
  }
  // Try again lands on the model the record shows, from the record's folder: written as shown, never read again
  {
    const s = server();
    s.mint(ID);
    const w = await aloneAndFailed(s);
    const release = s.hold(A);
    const retry = w.lc.load(w.lc.lastInput()!).then(
      () => undefined,
      (err: unknown) => err,
    );
    await until(() => reads(w).length === 2, "lands: Try again's read");
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => w.names().includes("widget_modeler_state"), "lands: the state call");
    await tick(30);
    assert.equal(reads(w).length, 2, "lands: nothing read over the user's own load");
    // the view's process finds the record's folder by itself now
    s.detects.root = ROOT;
    release();
    assert.equal(await retry, undefined, "lands: landed");
    await until(() => w.moves().length === 1, "lands: the record learns the model shown");
    await w.memory.settled();
    assert.equal(reads(w).length, 2, "lands: no third read");
    assert.deepEqual(w.lc.document(), { repo: REPO, path: A });
    assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
    assert.equal(w.memory.id(), ID);
  }
});

test("a late result rereads nothing over a lone input whose canvas the user moved from (Open…) or that holds a draft beside it", async () => {
  // the user opened B with Open… after the lone read failed, and B failed too: the user's choice stays
  {
    const s = server();
    const w = await aloneAndFailed(s);
    await w.host.load({ path: B }).catch(() => undefined);
    assert.equal(w.failures.length, 1, "fixture: one card so far, B's load failed in the host's hands");
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(
      reads(w).map((r) => r.path),
      [A, B],
      "moved: A is not read again over the user's choice",
    );
    assert.equal(w.lc.document(), undefined, "moved: nothing landed");
  }
  // a draft beside the canvas (the DMN Checks card's unsaved test case): a load would drop it
  {
    const s = server();
    const w = await aloneAndFailed(s, { draft: () => "The test case you are writing is not saved yet." });
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(reads(w), [{ path: A, notation: "wardley" }], "a draft: no second read");
    assert.deepEqual(w.binds, [], "a draft: no root id bound beside the folder the result names");
  }
});

/** the late results without a deciding record that bind the `_meta` root id: no id, and an id with no record */
const UNRECORDED: Array<[string, string]> = [
  ["no id", withoutId(openText(ID))],
  ["an id designIQ keeps no record of", openText(ID)],
];

/** a lone input that landed from the view process's own folder, where B is a model too */
async function landedElsewhere(name: string, o: Parameters<typeof modeler>[1] = {}) {
  const s = server();
  s.roots[ELSEWHERE]!.files.add(B);
  const w = modeler(s, o);
  w.gate.input({ path: A });
  w.timers.advance(RESULT_GRACE_MS);
  await until(() => shows(w, A), `${name}: the lone read landed`);
  assert.equal(w.lc.document()?.repo, ELSEWHERE_REPO, `${name}: fixture: from the view process's own folder`);
  return { s, w };
}

/** the canvas shows `path` of the view process's own folder, read once, with no card */
function stays(w: ReturnType<typeof modeler>, path: string, readsSoFar: number, name: string): void {
  assert.equal(reads(w).length, readsSoFar, `${name}: ${path} is not read again`);
  assert.deepEqual([w.lc.document()?.path, w.lc.document()?.repo], [path, ELSEWHERE_REPO], `${name}: ${path} stays`);
  assert.deepEqual(w.failures, [], `${name}: no card`);
}

test("a late result that names no record binds no root id over the user's move: the model the user opened from the view process's own folder stays, and a Reload reads it there", async () => {
  for (const [kind, text] of UNRECORDED) {
    const name = `${kind}, the user's switch landed`;
    const { w } = await landedElsewhere(name);
    // Open… lists the folder the canvas reads from: B of that folder
    await w.host.load({ repo: ELSEWHERE_REPO, path: B });
    assert.ok(shows(w, B), `${name}: fixture: B shows`);
    w.result({ content: [{ type: "text", text }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    stays(w, B, 2, name);
    assert.deepEqual(w.binds, [], `${name}: nothing bound into the user's choice`);
    await w.lc.reload();
    assert.deepEqual(reads(w).at(-1), { path: B, repo: ELSEWHERE_REPO, notation: "wardley" }, `${name}: a Reload`);
  }
});

test("a late result that names no record binds no root id over the user's switch still loading: it waits for it (settled), then leaves the model it landed on", async () => {
  for (const [kind, text] of UNRECORDED) {
    const name = `${kind}, the user's switch still loading`;
    const { s, w } = await landedElsewhere(name);
    const release = s.hold(B);
    const switching = w.host.load({ repo: ELSEWHERE_REPO, path: B });
    await until(() => reads(w).length === 2, `${name}: the switch's read`);
    w.result({ content: [{ type: "text", text }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    release();
    await switching;
    await tick(30);
    await w.memory.settled();
    stays(w, B, 2, name);
    assert.deepEqual(w.binds, [], `${name}: nothing bound into the user's choice`);
  }
});

test("a late result that names no record binds no root id under a draft beside the model shown (the DMN Checks card's unsaved test case): a load would drop it", async () => {
  for (const [kind, text] of UNRECORDED) {
    const name = `${kind}, a draft`;
    const { w } = await landedElsewhere(name, { draft: () => "The test case you are writing is not saved yet." });
    w.result({ content: [{ type: "text", text }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    stays(w, A, 1, name);
    assert.deepEqual(w.binds, [], `${name}: nothing bound under the draft`);
  }
});

/** the late step's check of the result's folder (model_version by exactRoot), answered once `release` runs */
function heldCheck(w: ReturnType<typeof modeler>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let asked = 0;
  w.f.reply("model_version", async (args) => {
    if (typeof args.exactRoot !== "string") return { repo: args.repo, path: args.path, baseVersion: "b1" };
    asked++;
    await gate;
    return { repo: REPO, path: args.path, baseVersion: "b1" };
  });
  return { asked: () => asked, release };
}

test("a late result without _meta whose folder check runs while a Reload reads waits for that Reload: landed or failed, the lone input is then read again from the folder the result names; the user's move or edit meanwhile keeps the canvas", async () => {
  for (const reload of ["lands", "fails"] as const) {
    const name = `a Reload that ${reload}`;
    const { s, w } = await landedElsewhere(name);
    const check = heldCheck(w);
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }] });
    await until(() => check.asked() === 1, `${name}: the folder check`);
    // the user presses Reload (or the change probe reloads) while the check runs: it reads the view process's folder
    if (reload === "fails") s.roots[ELSEWHERE]!.files.delete(A);
    const release = s.hold(A);
    const reloading = w.lc.reload().catch((err: unknown) => err);
    await until(() => reads(w).length === 2, `${name}: the Reload's read`);
    check.release();
    await tick(30);
    assert.equal(reads(w).length, 2, `${name}: nothing read over the Reload`);
    release();
    const outcome = await reloading;
    if (reload === "fails") assert.match(String(outcome), /is gone/, `${name}: fixture: the Reload's read failed`);
    await until(() => w.lc.document()?.repo === REPO, `${name}: A, read again from the result's folder`);
    await w.memory.settled();
    assert.deepEqual(
      reads(w),
      [
        { path: A, notation: "wardley" },
        { path: A, repo: ELSEWHERE_REPO, notation: "wardley" },
        { path: A, exactRoot: ROOT, notation: "wardley" },
      ],
      `${name}: the Reload, then the folder the result names, exactly`,
    );
    assert.deepEqual(w.binds, [], `${name}: no root id bound`);
    // the canvas reads from the result's folder now: autosave, Reload and Try again name its root id
    await w.lc.reload();
    assert.deepEqual(reads(w).at(-1), { path: A, repo: REPO, notation: "wardley" }, `${name}: a later Reload`);
  }
  for (const meanwhile of ["move", "edit"] as const) {
    const name = `the user's ${meanwhile} while the check runs`;
    const { w } = await landedElsewhere(name);
    const check = heldCheck(w);
    w.result({ content: [{ type: "text", text: withoutId(openText(ID)) }] });
    await until(() => check.asked() === 1, `${name}: the folder check`);
    if (meanwhile === "move") await w.host.load({ repo: ELSEWHERE_REPO, path: B });
    else w.engine.fire.dirty();
    check.release();
    await tick(30);
    await w.memory.settled();
    stays(w, meanwhile === "move" ? B : A, meanwhile === "move" ? 2 : 1, name);
    assert.deepEqual(w.binds, [], `${name}: nothing bound`);
  }
});

test("a late result restores only a clean canvas the user has not moved; else it adopts the id when the repo matches and writes the current model via open", async () => {
  // clean and not moved: the record's model, from its folder
  {
    const s = server();
    await firstModeler(s);
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(5000);
    await until(() => w.lc.document()?.path === A, "the input alone after the grace");
    assert.equal(w.lc.document()?.repo, ELSEWHERE_REPO, "no root named: the process's own folder");
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => shows(w, B), "the late restore");
    await w.memory.settled();
    assert.equal(w.lc.document()?.repo, REPO, "the record's folder");
    assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: B, via: "shown" }]);
    assert.deepEqual(s.records.get(ID)?.back, [A]);
  }
  // moved: the user opened C first, from the record's folder: adopted, the A this mount showed and C written
  // via open (this mount's steps ahead of the record's), B never read
  {
    const s = server();
    await firstModeler(s);
    const w = modeler(s);
    w.gate.input({ path: A, root: ROOT });
    w.timers.advance(5000);
    await until(() => shows(w, A), "A");
    assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => w.moves().length === 2, "the adopted id's writes");
    await w.memory.settled();
    assert.deepEqual(w.moves(), [
      { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" },
      { modeler: ID, notation: "wardley", repo: REPO, path: C, via: "open" },
    ]);
    assert.ok(!w.names().includes(`get_model_content ${B}`), "nothing restored over the user's move");
    assert.deepEqual(s.records.get(ID)?.back, [A, B]);
  }
  // unsaved: adopted, the current model written via open, nothing loaded
  {
    const s = server();
    await firstModeler(s);
    const w = modeler(s);
    w.gate.input({ path: A, root: ROOT });
    w.timers.advance(5000);
    await until(() => shows(w, A), "A");
    w.engine.fire.dirty();
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => w.moves().length === 1, "the adopted id's write");
    assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" }]);
    assert.ok(shows(w, A), "the unsaved canvas stays");
    assert.deepEqual(s.records.get(ID)?.back, [B]);
  }
  // another folder: nothing adopted, nothing written, and no root id bound (the record names the folder)
  {
    const s = server();
    await firstModeler(s);
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(5000);
    await until(() => shows(w, A), "A from elsewhere");
    w.engine.fire.dirty();
    w.result({ content: [{ type: "text", text: openText(ID) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(w.moves(), []);
    assert.equal(w.memory.id(), undefined);
    assert.deepEqual(w.binds, []);
  }
  // moved in another folder: the user's model stays where it was read, never read again from the open's root
  {
    const s = server();
    await firstModeler(s);
    s.roots[ELSEWHERE]!.files.add(C);
    const w = modeler(s);
    w.gate.input({ path: A });
    w.timers.advance(5000);
    await until(() => shows(w, A), "A from elsewhere");
    assert.equal((await switchModel(w.host, { repo: ELSEWHERE_REPO, path: C })).ok, true);
    const reads = w.names().filter((n) => n.startsWith("get_model_content")).length;
    w.result({ content: [{ type: "text", text: openText(ID) }], _meta: { "designiq/repo": REPO } });
    await tick(30);
    await w.memory.settled();
    assert.deepEqual(w.binds, []);
    assert.deepEqual(w.lc.document(), { repo: ELSEWHERE_REPO, path: C });
    assert.equal(w.names().filter((n) => n.startsWith("get_model_content")).length, reads, "nothing read again");
    assert.deepEqual(w.moves(), []);
    assert.equal(w.memory.id(), undefined);
  }
});

test("a late result whose record shows the model the canvas shows already: nothing loads, and the record learns the modeler shows it via shown, once", async () => {
  const s = server();
  s.mint(ID);
  const w = modeler(s);
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "the input alone after the grace");
  const reads = w.names().filter((n) => n.startsWith("get_model_content")).length;
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.moves().length === 1, "the model shown written");
  await w.memory.settled();
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.equal(w.names().filter((n) => n.startsWith("get_model_content")).length, reads, "nothing read again");
  assert.equal(w.memory.id(), ID);
  assert.deepEqual(s.records.get(ID)?.back, []);
  await w.lc.reload();
  await tick(20);
  await w.memory.settled();
  assert.equal(w.moves().length, 1, "a Reload afterwards writes nothing");
});

test("a late restore whose read fails falls back to the model the canvas showed: the record learns it via shown, once", async () => {
  const s = server();
  await firstModeler(s);
  s.roots[ROOT]!.files.delete(B);
  const w = modeler(s);
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "A");
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.chrome.toasts.length === 1 && shows(w, A), "the fallback to A");
  await w.memory.settled();
  assert.equal(w.chrome.toasts[0]?.title, "Could not reopen coffee.owm");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.equal(s.records.get(ID)?.shows, A, "the record no longer names the model that is gone");
  assert.deepEqual(s.records.get(ID)?.back, []);
  assert.deepEqual(w.memory.history()?.shows, A, "the mirror agrees");
  await w.lc.reload();
  await tick(20);
  await w.memory.settled();
  assert.equal(w.moves().length, 1, "a Reload afterwards writes nothing");
});

test("a late result while the user's own switch still loads: the id is adopted once it lands from the record's folder, and the model this mount showed and the move are written via open", async () => {
  const s = server();
  await firstModeler(s);
  const w = modeler(s);
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "A");
  const release = s.hold(C);
  const switched = switchModel(w.host, { repo: REPO, path: C });
  await until(() => w.names().includes(`get_model_content ${C}`), "C's read");
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.names().includes("widget_modeler_state"), "the state call");
  await tick(20);
  assert.equal(w.lc.document(), undefined, "C is still loading when the state answered");
  release();
  assert.equal((await switched).ok, true);
  await until(() => w.moves().length === 2, "C written");
  await w.memory.settled();
  assert.equal(w.memory.id(), ID, "adopted");
  assert.deepEqual(w.moves(), [
    { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" },
    { modeler: ID, notation: "wardley", repo: REPO, path: C, via: "open" },
  ]);
  assert.equal(s.records.get(ID)?.shows, C, "the user's move is kept");
  assert.deepEqual(s.records.get(ID)?.back, [A, B], "the A this mount showed goes ahead of the record's B");
  assert.ok(!w.names().includes(`get_model_content ${B}`), "nothing restored over the user's move");
  assert.deepEqual(w.binds, [], "a known record binds no root id");
});

test("a late result restores nothing over a draft beside the canvas (the DMN Checks card's unsaved test case): it adopts the id and writes the model shown via open", async () => {
  const s = server();
  await firstModeler(s);
  const checks: { draft?: string } = {};
  const w = modeler(s, { draft: () => checks.draft });
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "A");
  checks.draft = "The test case you are writing is not saved yet, so this model stays open.";
  assert.deepEqual(await switchModel(w.host, { repo: REPO, path: C }), { ok: false, reason: checks.draft });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.moves().length === 1, "the adopted id's write");
  await w.memory.settled();
  assert.ok(shows(w, A), "the canvas and the draft beside it stay");
  assert.ok(!w.names().includes(`get_model_content ${B}`), "nothing restored over the draft");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" }]);
  assert.equal(w.memory.id(), ID);
  assert.deepEqual(s.records.get(ID)?.back, [B]);
});

test("Reload, the change probe and a bindRepo reload write nothing", async () => {
  const s = server();
  const w = await firstModeler(s);
  const before = w.moves().length;
  s.roots[ELSEWHERE]!.files.add(B);
  // a root id maps back only to a folder this process read from: it did from ELSEWHERE before
  w.used.add(ELSEWHERE);
  await w.lc.reload();
  await w.lc.reload(); // the change probe reloads through the same call
  await w.lc.bindRepo(ELSEWHERE_REPO);
  assert.deepEqual(w.lc.document(), { repo: ELSEWHERE_REPO, path: B }, "the bound root's B landed");
  await tick(20);
  await w.memory.settled();
  assert.equal(w.moves().length, before, "the same path again is no move");
});

test("without an id, the mirror still moves by nextHistory", async () => {
  const s = server();
  const w = modeler(s);
  w.gate.input({ path: A, root: ROOT });
  w.result({ content: [{ type: "text", text: "Opened maps/tea.owm (Wardley Map, 12 lines)." }] });
  await until(() => shows(w, A), "A");
  for (const to of [B, C, A]) assert.equal((await switchModel(w.host, { repo: REPO, path: to })).ok, true);
  await w.memory.settled();
  assert.deepEqual(w.memory.back(), [C, B], "Back without Forward: A is shown, so never in Back");
  assert.equal(w.memory.history()?.shows, A);
  assert.deepEqual(w.moves(), [], "nothing written without an id");
  assert.equal(w.memory.opened(), A, "the input's path is what Claude opened");
  assert.equal(w.shown.at(-1), undefined, "it shows what Claude opened");
});

test("a move the server refuses for an unknown modeler or another folder drops the id for this mount", async () => {
  const s = server();
  const w = await firstModeler(s);
  s.records.delete(ID);
  assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
  await until(() => w.moves().length === 3, "the refused move");
  await w.memory.settled();
  assert.equal(w.memory.id(), undefined, "dropped");
  assert.equal((await switchModel(w.host, { repo: REPO, path: A })).ok, true);
  await tick(20);
  await w.memory.settled();
  assert.equal(w.moves().length, 3, "nothing more written");
  assert.deepEqual(w.memory.back(), [C, B], "the mirror moves on");
});

// ── designIQ local's one widget: a record across notations ─────────────────

test("the one widget: a record that shows a .bpmn while Claude opened a .owm restores the .bpmn in bpmn-js; the state call names no notation", async () => {
  const s = server();
  s.roots[ROOT]!.files.add(P);
  s.mint(ID, A);
  Object.assign(s.records.get(ID)!, { shows: P, back: [A] });
  const w = modeler(s, { kit: true });
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, P), "the restored .bpmn");
  await w.memory.settled();
  assert.deepEqual(w.mounted, ["bpmn"], "the .owm was never mounted on the way");
  assert.deepEqual(reads(w), [{ path: P, exactRoot: ROOT, notation: "bpmn" }]);
  const state = w.f.calls.find((c) => c.name === "widget_modeler_state");
  assert.deepEqual(state?.args, { modeler: ID }, "the record keeps every notation: the call names none");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "bpmn", repo: REPO, path: P, via: "shown" }]);
  assert.equal(w.shown.at(-1)?.file, "tea.owm", "the origin line names what Claude opened");
});

test("the one widget: the origin line takes a modeler that shows a .bpmn back to the .owm Claude opened, a Wardley Map", async () => {
  const s = server();
  s.roots[ROOT]!.files.add(P);
  s.mint(ID, A);
  Object.assign(s.records.get(ID)!, { shows: P, back: [A] });
  const w = modeler(s, { kit: true });
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, P) && w.moves().length === 1, "the restored .bpmn");
  await w.memory.settled();
  const from = w.f.calls.length;
  assert.equal(w.shown.at(-1)?.file, "tea.owm");
  w.shown.at(-1)!.onOpen();
  await until(() => shows(w, A) && w.moves().length === 2, "back on the .owm");
  await w.memory.settled();
  assert.deepEqual(
    w.f.calls
      .slice(from)
      .filter((c) => c.name === "get_model_content")
      .map((c) => c.args.notation),
    ["wardley"],
    "the read names the .owm's own notation",
  );
  assert.deepEqual(w.mounted, ["bpmn", "wardley"], "the engine swaps for the Wardley Map");
  assert.deepEqual(w.moves().at(-1), { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" });
  assert.deepEqual(w.f.contexts, [`The user opened \`${A}\` in the designIQ modeler.`], "one opened line");
  assert.equal(w.shown.at(-1), undefined, "the canvas shows what Claude opened: no line");
  assert.deepEqual(w.f.messages, []);
  assert.deepEqual(w.failures, []);
});

test("the one widget: the restored .bpmn's read fails: the fallback reads the .owm Claude opened as a Wardley Map", async () => {
  const s = server();
  s.mint(ID, A);
  Object.assign(s.records.get(ID)!, { shows: P, back: [A] });
  const w = modeler(s, { kit: true });
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, A), "the fallback to A");
  await w.memory.settled();
  assert.equal(w.chrome.toasts[0]?.title, "Could not reopen order.bpmn");
  assert.deepEqual(reads(w), [
    { path: P, exactRoot: ROOT, notation: "bpmn" },
    { path: A, exactRoot: ROOT, notation: "wardley" },
  ]);
  assert.deepEqual(w.mounted, ["wardley"], "the failed read mounted nothing");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: A, via: "shown" }]);
  assert.deepEqual(w.failures, []);
});
