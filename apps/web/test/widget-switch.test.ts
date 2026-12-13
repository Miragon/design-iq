/**
 * designIQ local's "Open…" and "New <noun>…" as DOM-free rules
 * (src/mcp-app/core/switch.ts, docs/local-designiq-design.md "Widget changes"
 * 9), driven through the real lifecycle on the local ports with a recording
 * App: a switch saves the canvas first and goes ahead only when nothing is
 * left unsaved, then loads the other model, which releases the claim on the
 * one it leaves; a create is gated the same way and creates nothing when it
 * may not switch. The composition core/widget.ts binds to the panel
 * (core/models-actions.ts) decides what the model hears of it. Plus where a
 * new model goes (the tree's rows and keys: widget-tree.test.ts).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, test } from "node:test";

import { roomName } from "@designiq/contracts/live";
import { modelerNotationOf } from "@designiq/mcp-kit/widgets";

import { widgetCreateModel } from "../src/mcp-app/bridge.ts";
import {
  createWidgetLifecycle,
  type LifecycleDeps,
  type LifecycleState,
  type ModelInput,
  type ToastSpec,
} from "../src/mcp-app/core/lifecycle.ts";
import { promptPath, QUOTED_PATH_MAX } from "../src/mcp-app/core/local.ts";
import { modelsActions } from "../src/mcp-app/core/models-actions.ts";
import { originText } from "../src/mcp-app/core/origin.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import {
  createThenOpen,
  fileOf,
  HAND_OFF_UNSENDABLE,
  handOffFailed,
  handOffSent,
  handOffText,
  NEW_UNSENDABLE,
  newModelPath,
  newModelPlace,
  switchModel,
  unsavedReason,
} from "../src/mcp-app/core/switch.ts";
import { fakeApp, fakeChrome, fakeClaim, type FakeEngine, fakeEngine, fakeMounts, tick, TIMING } from "./fakes.ts";
import { QUOTABLE, UNQUOTABLE } from "./quote-paths.ts";

const ROOT = "models@1a2b3c4d";
const ONE = "maps/one.owm";
const TWO = "maps/two.owm";

/**
 * The lifecycles a test made, stopped after it: a canvas a test leaves unsaved holds its autosave of 10 seconds,
 * which kept the file's process open as long as its exit guard waits after the last test, and on Node 26 past it
 */
const made: Array<{ refuse(): void }> = [];
afterEach(() => {
  for (const lc of made.splice(0)) lc.refuse();
});

/** `kit`: designIQ local's one widget, an engine per notation, each read naming the notation of its own path */
function setup(o: { save?: (args: Record<string, unknown>) => unknown; kit?: boolean } = {}) {
  const f = fakeApp();
  const engine: FakeEngine = fakeEngine();
  const chrome = fakeChrome();
  const claim = fakeClaim();
  /** the one widget's engines, as mounted: `${notation}` and the engine */
  const engines: Array<{ notation: string | undefined; engine: FakeEngine }> = [];
  f.reply("get_model_content", (args) => ({
    repo: ROOT,
    path: args.path,
    content: `text of ${args.path}`,
    baseVersion: "b1",
  }));
  f.reply("save_model_content", o.save ?? ((args) => ({ ok: true, path: args.path, baseVersion: "b2", warnings: [] })));
  const notationAt = (path: string | undefined): string => (o.kit ? (modelerNotationOf(path) ?? "wardley") : "wardley");
  const ports = widgetPorts(f.app, { readonly: false, local: true }, { notation: notationAt });
  const kitDeps: Partial<LifecycleDeps<FakeEngine>> = {
    notationOf: (input) => modelerNotationOf(input.path),
    prepare: async () => {},
    mountEngine: (_readonly, notation) => {
      const e = engines.length === 0 ? engine : fakeEngine();
      engines.push({ notation, engine: e });
      return e;
    },
  };
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    ...(o.kit ? kitDeps : {}),
    bridge: ports.bridge,
    claim: claim.claim,
    chrome: chrome.port,
    timing: { ...TIMING, autosaveMs: 10_000 }, // no autosave of its own: the switch's flush saves
  };
  const lc = createWidgetLifecycle(deps);
  made.push(lc);
  const names = (): string[] => f.calls.map((c) => `${c.name} ${String(c.args.path ?? "")}`.trim());
  return { lc, f, engine, engines, chrome, claim, names };
}

test("a switch saves the unsaved edit first, then loads the other model: the claim, the title and the save report follow", async () => {
  const { lc, f, engine, chrome, claim, names } = setup();
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const verdict = await switchModel(lc, { repo: ROOT, path: TWO });
  assert.deepEqual(verdict, { ok: true, doc: { repo: ROOT, path: TWO } });
  assert.deepEqual(names(), [`get_model_content ${ONE}`, `save_model_content ${ONE}`, `get_model_content ${TWO}`]);
  assert.equal(f.calls[1]?.args.content, "canvas#1", "the edit went out with the save");
  assert.deepEqual(f.calls[2]?.args, { repo: ROOT, path: TWO, notation: "wardley" }, "read from the same root");
  assert.deepEqual(claim.keys, [roomName(ROOT, ONE), roomName(ROOT, TWO)]);
  assert.equal(claim.releases, 1, "the claim on the model it left is released");
  assert.deepEqual(chrome.docs.at(-1), { repo: ROOT, path: TWO }, "the title names the new path");
  assert.deepEqual(engine.imported, [`text of ${ONE}`, `text of ${TWO}`]);
  assert.deepEqual(lc.document(), { repo: ROOT, path: TWO });
  // the save report names the new path
  engine.fire.dirty();
  await lc.save();
  await tick(0);
  assert.equal(f.calls.at(-1)?.args.path, TWO);
  assert.equal(f.contexts.at(-1), `User saved \`${TWO}\` in the modeler widget.`);
});

test("a clean canvas switches without a save", async () => {
  const { lc, names } = setup();
  await lc.load({ path: ONE });
  assert.equal((await switchModel(lc, { repo: ROOT, path: TWO })).ok, true);
  assert.deepEqual(names(), [`get_model_content ${ONE}`, `get_model_content ${TWO}`]);
});

test("a flush that does not end saved keeps the model and says why: a conflict, no connection, a refused save", async () => {
  const cases: Array<[string, (args: Record<string, unknown>) => unknown, RegExp]> = [
    [
      "a conflict",
      (args) => ({
        ok: false,
        conflict: true,
        path: args.path,
        currentContent: "theirs",
        baseVersion: "b9",
        message: "changed",
      }),
      /waiting for your decision/,
    ],
    ["no connection", () => new Error("The host bridge is gone."), /could not be saved/],
    ["a refused save", () => new Error("Refused: maps/one.owm: too large"), /could not be saved/],
  ];
  for (const [name, save, reason] of cases) {
    const { lc, engine, claim, names } = setup({ save });
    await lc.load({ path: ONE });
    engine.fire.dirty();
    const verdict = await switchModel(lc, { repo: ROOT, path: TWO });
    assert.equal(verdict.ok, false, name);
    assert.match(verdict.ok ? "" : verdict.reason, reason, name);
    assert.match(verdict.ok ? "" : verdict.reason, /this model stays open/, name);
    assert.deepEqual(names(), [`get_model_content ${ONE}`, `save_model_content ${ONE}`], `${name}: nothing else read`);
    assert.equal(claim.releases, 0, `${name}: the claim stays`);
    assert.deepEqual(lc.document(), { repo: ROOT, path: ONE }, name);
    assert.equal(lc.state().dirty, true, `${name}: the edit is still on the canvas`);
  }
});

test("why a switch waits: each state that leaves work unsaved has its reason; a saved canvas none", () => {
  const saved: LifecycleState = {
    dirty: false,
    live: false,
    inactive: false,
    paused: false,
    saving: false,
    failed: false,
    baseVersion: "b1",
  };
  assert.equal(unsavedReason(saved), undefined);
  const reasons = (["dirty", "saving", "failed", "paused", "inactive"] as const).map((flag) =>
    unsavedReason({ ...saved, dirty: flag !== "inactive", [flag]: true }),
  );
  for (const reason of reasons) assert.ok(reason && reason.length > 0);
  assert.equal(new Set(reasons).size, 4, "dirty and saving share one: the save is on its way");
});

test("a draft the notation's extras hold (the DMN Checks card's test case) keeps the model open, before any save", async () => {
  const { lc, f, engine, claim, names } = setup();
  f.reply("widget_create_model", () => assert.fail("nothing is created") as never);
  await lc.load({ path: ONE });
  engine.fire.dirty();
  let draft: string | undefined = "Your test case is not saved yet, so this decision stays open.";
  const host = { ...lc, draft: () => draft };
  for (const run of [
    () => switchModel(host, { repo: ROOT, path: TWO }),
    () => createThenOpen(host, () => widgetCreateModel(f.app, { repo: ROOT, notation: "wardley", path: TWO })),
  ]) {
    const verdict = await run();
    assert.deepEqual(verdict, { ok: false, reason: draft });
  }
  assert.deepEqual(names(), [`get_model_content ${ONE}`], "no save, no create, no read: the draft decides first");
  assert.equal(claim.releases, 0);
  // the draft saved or cancelled: the switch goes ahead
  draft = undefined;
  assert.equal((await switchModel(host, { repo: ROOT, path: TWO })).ok, true);
});

test("a local modeler that another modeler of this chat took over: its card never sends the user to the newest widget", async () => {
  // an older modeler higher up in the chat used Open… on the model this one shows: this one freezes
  const { lc, engine, chrome, claim } = setup();
  await lc.load({ path: ONE });
  engine.fire.dirty();
  claim.supersede();
  await tick(5);
  const card = chrome.banners.at(-1)!;
  assert.equal(card.text, "This model is open in another modeler");
  assert.equal(
    card.opts?.detail,
    "This copy is read-only now. Keep working in the modeler in this chat that opened it last. " +
      "Your last change was saved before this copy stopped.",
  );
  assert.equal(
    unsavedReason(lc.state()),
    "This copy is read-only now. Keep working in the modeler in this chat that opened this model last.",
  );
  for (const b of chrome.banners) assert.doesNotMatch(`${b.text} ${b.opts?.detail ?? ""}`, /newer|newest/);
});

test("a file that is gone: the switch discards the canvas, as its card said, without a save", async () => {
  const { lc, engine, names } = setup({ save: () => new Error("Not found: maps/one.owm.") });
  await lc.load({ path: ONE });
  engine.fire.dirty();
  assert.equal((await switchModel(lc, { repo: ROOT, path: TWO }, { discard: true })).ok, true);
  assert.deepEqual(names(), [`get_model_content ${ONE}`, `get_model_content ${TWO}`]);
  assert.equal(lc.state().dirty, false);
});

test("a create saves first, creates, then opens the new model; it creates nothing while the canvas cannot be saved", async () => {
  const { lc, f, engine, claim, names } = setup();
  f.reply("widget_create_model", (args) => ({
    repo: ROOT,
    path: args.path,
    version: "n1",
    notation: "wardley",
    root: "/w",
  }));
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const made = await createThenOpen(lc, () => widgetCreateModel(f.app, { repo: ROOT, notation: "wardley", path: TWO }));
  assert.deepEqual(made, { ok: true, doc: { repo: ROOT, path: TWO }, root: "/w" });
  assert.deepEqual(names(), [
    `get_model_content ${ONE}`,
    `save_model_content ${ONE}`,
    `widget_create_model ${TWO}`,
    `get_model_content ${TWO}`,
  ]);
  assert.equal(claim.releases, 1);

  const held = setup({ save: () => new Error("The host bridge is gone.") });
  await held.lc.load({ path: ONE });
  held.engine.fire.dirty();
  const refused = await createThenOpen(held.lc, () => {
    throw new Error("never called");
  });
  assert.equal(refused.ok, false);
  assert.ok(!held.names().some((n) => n.startsWith("widget_create_model")), "nothing created");
});

test("an edit made while the server creates the new model is saved before the new model opens", async () => {
  const { lc, f, engine, names } = setup();
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  f.reply("widget_create_model", async (args) => {
    await gate; // the server's round trip: the canvas beside the form is still live
    return { repo: ROOT, path: args.path, version: "n1", notation: "wardley", root: "/w" };
  });
  await lc.load({ path: ONE });
  const made = createThenOpen(lc, () => widgetCreateModel(f.app, { repo: ROOT, notation: "wardley", path: TWO }));
  await tick(5);
  engine.fire.dirty(); // the user moves an element of maps/one.owm meanwhile
  release();
  assert.deepEqual(await made, { ok: true, doc: { repo: ROOT, path: TWO }, root: "/w" });
  assert.deepEqual(names(), [
    `get_model_content ${ONE}`,
    `widget_create_model ${TWO}`,
    `save_model_content ${ONE}`,
    `get_model_content ${TWO}`,
  ]);
  assert.equal(f.calls[2]?.args.content, "canvas#1", "the edit went out before the canvas loaded over it");
});

test("an edit made during the create that does not save: the new model exists, this one stays open, the reason says both", async () => {
  const { lc, f, engine, claim, names } = setup({ save: () => new Error("The host bridge is gone.") });
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  f.reply("widget_create_model", async (args) => {
    await gate;
    return { repo: ROOT, path: args.path, version: "n1", notation: "wardley", root: "/w" };
  });
  await lc.load({ path: ONE });
  const made = createThenOpen(lc, () => widgetCreateModel(f.app, { repo: ROOT, notation: "wardley", path: TWO }));
  await tick(5);
  engine.fire.dirty();
  release();
  const verdict = await made;
  assert.equal(verdict.ok, false);
  const reason = verdict.ok ? "" : verdict.reason;
  assert.match(reason, /^Created maps\/two\.owm\. /, "the file exists now: the reason says so");
  assert.match(reason, /could not be saved, so this model stays open/);
  assert.match(reason, /Open…/, "and how to get to the new one");
  assert.ok(!names().includes(`get_model_content ${TWO}`), "nothing loads over the edit");
  assert.equal(claim.releases, 0);
  assert.deepEqual(lc.document(), { repo: ROOT, path: ONE });
  assert.equal(lc.state().dirty, true, "the edit is still on the canvas");
});

test("a create the server refuses: its words come back, nothing loads, the model stays open", async () => {
  const { lc, f, claim, names } = setup();
  f.reply("widget_create_model", () => new Error("Refused: maps/x.owm already exists; pick another name."));
  await lc.load({ path: ONE });
  const verdict = await createThenOpen(lc, () =>
    widgetCreateModel(f.app, { repo: ROOT, notation: "wardley", path: "maps/x.owm" }),
  );
  assert.deepEqual(verdict, {
    ok: false,
    reason: "Refused: maps/x.owm already exists; pick another name.",
    refused: true,
  });
  assert.deepEqual(names(), [`get_model_content ${ONE}`, "widget_create_model maps/x.owm"]);
  assert.equal(claim.releases, 0);
  assert.deepEqual(lc.document(), { repo: ROOT, path: ONE });
});

// ── where a new model goes ──────────────────────────────────────────────────

test("a new model: the open model's folder and extension, else the notation's first extension", () => {
  assert.deepEqual(newModelPlace("archive/old.wmap", "wardley"), { folder: "archive/", extension: ".wmap" });
  assert.deepEqual(newModelPlace("one.owm", "wardley"), { folder: "", extension: ".owm" });
  assert.deepEqual(newModelPlace("teams/shop.ttm.json", "team-topology"), {
    folder: "teams/",
    extension: ".ttm.json",
  });
  assert.deepEqual(newModelPlace(undefined, "bpmn"), { folder: "", extension: ".bpmn" });
  assert.deepEqual(newModelPlace("maps/odd.txt", "wardley"), { folder: "maps/", extension: ".owm" });
});

test("a new model's path: the name in the folder, the extension added unless the name brings one of the notation's", () => {
  const place = { folder: "maps/", extension: ".owm" };
  assert.deepEqual(newModelPath(place, "  Tea shop ", "wardley"), { path: "maps/Tea shop.owm" });
  // an extension of the notation in any case is the registry's spelling: the server matches it exactly
  assert.deepEqual(newModelPath(place, "tea.WMAP", "wardley"), { path: "maps/tea.wmap" });
  assert.deepEqual(newModelPath(place, "Coffee.OWM", "wardley"), { path: "maps/Coffee.owm" });
  assert.deepEqual(newModelPath({ folder: "", extension: ".ttm.json" }, "Shop.TTM.Json", "team-topology"), {
    path: "Shop.ttm.json",
  });
  assert.deepEqual(newModelPath(place, "tea.bpmn", "wardley"), { path: "maps/tea.bpmn.owm" });
  assert.deepEqual(newModelPath(place, "   ", "wardley"), { error: "Enter a name." });
  for (const name of ["sub/tea", "sub\\tea"]) {
    assert.deepEqual(newModelPath(place, name, "wardley"), { error: "Enter a name without / or \\." });
  }
});

test("the hard rule: what the model hears of a switch and a create is a path and a folder, never the file or its name", async () => {
  const canary = `DIQ-${randomBytes(12).toString("hex")}`;
  const { lc, f, engine } = setup();
  f.reply("get_model_content", (args) => ({
    repo: ROOT,
    path: args.path,
    content: `title ${canary}\ncomponent ${canary} [0.5, 0.5]\n`,
    baseVersion: "b1",
  }));
  f.reply("widget_list_folder", () => ({
    repo: ROOT,
    root: "/work/maps",
    folder: "maps",
    folders: [],
    models: [{ path: TWO, notation: "wardley", name: canary }],
    moreFolders: 0,
    more: 0,
  }));
  f.reply("widget_create_model", (args) => ({
    repo: ROOT,
    path: args.path,
    version: "b1",
    notation: "wardley",
    root: "/work/maps",
  }));
  // the open call named another root and a title: neither reaches the line, the server's answers do
  await lc.load({ path: ONE, root: `/elsewhere/${canary}`, title: canary });
  const actions = composed(lc, f);
  const listed = await actions.folder();
  assert.equal(await actions.open({ ...listed, path: listed.models[0]!.path }), undefined, "opened");
  assert.equal(await actions.create("maps/three.owm"), undefined, "created");
  engine.fire.dirty();
  await lc.save();
  await tick(0);
  assert.deepEqual(f.contexts, [
    `The user opened \`${TWO}\` in the designIQ modeler, in the folder \`/work/maps\`.`,
    "The user created `maps/three.owm` in the designIQ modeler, in the folder `/work/maps`.",
    "User saved `maps/three.owm` in the modeler widget.",
  ]);
  assert.ok(!f.contexts.some((line) => line.includes(canary)));
  // the calls name the root id the widget read from, never the open call's root
  const asked = f.calls.filter((c) => c.name.startsWith("widget_")).map((c) => c.args);
  assert.deepEqual(asked, [{ repo: ROOT }, { repo: ROOT, path: "maps/three.owm", notation: "wardley" }]);
});

test("the composition: the tree asks one folder at a time, its filter across notations with the text as the query, and the model hears neither", async () => {
  const { lc, f } = setup();
  const canary = `DIQ-${randomBytes(12).toString("hex")}`;
  f.reply("widget_list_models", () => ({ repo: ROOT, root: "/w", models: [], more: 0 }));
  f.reply("widget_list_folder", (args) => ({
    repo: ROOT,
    root: "/w",
    folder: args.folder ?? "maps",
    folders: [],
    models: [],
    moreFolders: 0,
    more: 0,
  }));
  await lc.load({ path: ONE });
  const actions = composed(lc, f);
  await actions.folder();
  await actions.folder("maps/old");
  await actions.list(`tea ${canary}`);
  await actions.list("   ");
  const asked = f.calls.filter((c) => c.name.startsWith("widget_list")).map((c) => [c.name, c.args]);
  assert.deepEqual(asked, [
    ["widget_list_folder", { repo: ROOT }],
    ["widget_list_folder", { repo: ROOT, folder: "maps/old" }],
    // every notation: no notation named
    ["widget_list_models", { repo: ROOT, query: `tea ${canary}` }],
    ["widget_list_models", { repo: ROOT }],
  ]);
  assert.ok(!f.contexts.some((line) => line.includes(canary)), "the model hears nothing of a filter");
  assert.deepEqual(f.contexts, [], "nor of a folder");
});

test("the composition: before a read named the root id the tree asks by the open result's folder or the open call's root, and nothing is created", async () => {
  const { lc, f } = setup();
  f.reply("widget_list_folder", () => ({
    repo: ROOT,
    root: "/w",
    folder: "maps",
    folders: [],
    models: [],
    moreFolders: 0,
    more: 0,
  }));
  const actions = composed(lc, f, { lastInput: () => ({ path: ONE, root: "/w" }) });
  await actions.folder();
  assert.deepEqual(f.calls.at(-1)?.args, { root: "/w" });
  // the folder the open result names, as the read names it: exactly, over the open call's root
  await composed(lc, f, { lastInput: () => ({ path: ONE, root: "/w/maps", exactRoot: "/w" }) }).folder();
  assert.deepEqual(f.calls.at(-1)?.args, { exactRoot: "/w" });
  assert.equal(await actions.create("maps/three.owm"), "This modeler has not opened a model yet.");
  assert.ok(!f.calls.some((c) => c.name === "widget_create_model"), "nothing created");
  assert.deepEqual(f.contexts, []);
});

test("the composition: a switch or a create that does not happen tells the model nothing; a failed load shows its card", async () => {
  const held = setup({ save: () => new Error("The host bridge is gone.") });
  await held.lc.load({ path: ONE });
  const heldActions = composed(held.lc, held.f);
  held.engine.fire.dirty();
  assert.match((await heldActions.open({ repo: ROOT, path: TWO, root: "/w" })) ?? "", /could not be saved/);
  assert.match((await heldActions.create("maps/x.owm")) ?? "", /could not be saved/);
  assert.ok(!held.f.calls.some((c) => c.name === "widget_create_model"), "nothing created");

  const clean = setup();
  clean.f.reply("widget_create_model", () => new Error("maps/x.owm exists already. Choose another name."));
  clean.f.reply("get_model_content", (args) =>
    args.path === TWO
      ? new Error("Not found: maps/two.owm.")
      : { repo: ROOT, path: args.path, content: "text", baseVersion: "b1" },
  );
  await clean.lc.load({ path: ONE });
  const failures: unknown[] = [];
  const actions = composed(clean.lc, clean.f, { loadFailed: (err) => failures.push(err) });
  assert.equal(await actions.create("maps/x.owm"), "maps/x.owm exists already. Choose another name.");
  assert.equal(await actions.open({ repo: ROOT, path: TWO, root: "/w" }), undefined, "the load's card speaks");
  assert.equal(failures.length, 1, "the failed load shows its card");
  assert.deepEqual([...held.f.contexts, ...clean.f.contexts], []);
});

/** core/models-actions.ts as core/widget.ts composes it, on this test's lifecycle and App */
function composed(
  lc: ReturnType<typeof setup>["lc"],
  f: ReturnType<typeof setup>["f"],
  o: {
    lastInput?: () => ModelInput | undefined;
    loadFailed?: (err: unknown) => void;
    toasts?: ToastSpec[];
    gone?: boolean;
  } = {},
) {
  return modelsActions({
    app: f.app,
    notation: () => modelerNotationOf(lc.document()?.path) ?? "wardley",
    host: lc,
    linkTarget: () => (o.lastInput ? undefined : lc.linkTarget()),
    lastInput: o.lastInput ?? (() => lc.lastInput()),
    gone: () => o.gone === true,
    loadFailed: o.loadFailed ?? ((err) => assert.fail(`no load fails here: ${String(err)}`)),
    toast: (t) => void o.toasts?.push(t),
  });
}

// ── a model of another notation: the one widget opens it in place ───────────

const ORDER = "processes/order.bpmn";

test("the composition: Open… of another notation saves first, reads it with its notation, swaps the engine, and the model hears one opened line; nothing is sent", async () => {
  const { lc, f, engine, engines, names } = setup({ kit: true });
  const canary = `DIQ-${randomBytes(12).toString("hex")}`;
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const actions = composed(lc, f);
  assert.equal(await actions.open({ repo: ROOT, path: ORDER, root: "/w" }), undefined, "it went ahead");
  await tick(0);
  assert.deepEqual(names(), [`get_model_content ${ONE}`, `save_model_content ${ONE}`, `get_model_content ${ORDER}`]);
  assert.equal(f.calls[2]?.args.notation, "bpmn", "read with the notation of its own path");
  assert.deepEqual(
    engines.map((e) => e.notation),
    ["wardley", "bpmn"],
    "the Wardley engine went for a BPMN one",
  );
  assert.deepEqual(engines[1]!.engine.imported, [`text of ${ORDER}`]);
  assert.deepEqual(lc.document(), { repo: ROOT, path: ORDER }, "the canvas shows it");
  assert.deepEqual(f.contexts, [
    `User saved \`${ONE}\` in the modeler widget.`,
    `The user opened \`${ORDER}\` in the designIQ modeler, in the folder \`/w\`.`,
  ]);
  assert.deepEqual(f.messages, [], "no message: navigation asks nobody");
  assert.ok(!f.contexts.join("\n").includes(canary), "never more than the path and the folder");
});

test("the composition: Open… of another notation keeps a model that does not save, with the reason; a gone file is discarded", async () => {
  const held = setup({ kit: true, save: () => new Error("The host bridge is gone.") });
  await held.lc.load({ path: ONE });
  held.engine.fire.dirty();
  const reason = await composed(held.lc, held.f).open({ repo: ROOT, path: ORDER, root: "/w" });
  assert.match(reason ?? "", /could not be saved, so this model stays open/);
  assert.deepEqual(held.lc.document(), { repo: ROOT, path: ONE }, "the model stays");
  assert.deepEqual(
    held.engines.map((e) => e.notation),
    ["wardley"],
    "no other engine mounted",
  );
  assert.deepEqual([held.f.contexts, held.f.messages], [[], []]);

  const gone = setup({ kit: true });
  await gone.lc.load({ path: ONE });
  gone.engine.fire.dirty();
  assert.equal(
    await composed(gone.lc, gone.f, { gone: true }).open({ repo: ROOT, path: ORDER, root: "/w" }),
    undefined,
  );
  assert.deepEqual(
    gone.names(),
    [`get_model_content ${ONE}`, `get_model_content ${ORDER}`],
    "no save of a gone file; the model of another notation opens",
  );
  assert.deepEqual(gone.lc.document(), { repo: ROOT, path: ORDER });
  assert.deepEqual(gone.f.messages, []);
});

test("the hand-off's words: the repo-relative path quoted, or nothing when it cannot go as it is; the toasts name the file and the way on", () => {
  assert.equal(handOffText("processes/order.bpmn"), "Open `processes/order.bpmn` in its designIQ modeler.");
  assert.equal(
    handOffText("Prozesse/Bestellung prüfen.bpmn"),
    "Open `Prozesse/Bestellung prüfen.bpmn` in its designIQ modeler.",
    "letters of any script and spaces go as they are",
  );
  // a cleaned path would name another file, and a bidi override or a zero-width character could make the approval
  // prompt show another text than the model reads: such a path is not sent at all
  for (const [label, path] of [
    ["a line break", "a\nb.dmn"],
    ["a control character", "b\u0007c.dmn"],
    ["a C1 control character", "b\u0085c.dmn"],
    ["a line separator", "c\u2028d.dmn"],
    ["a right-to-left override", "processes/Open nothing\u202E.bpmn"],
    ["a bidi isolate", "processes/\u2066x\u2069.bpmn"],
    ["a zero-width space", "processes/or\u200Bder.bpmn"],
    ["a byte order mark", "\uFEFForder.bpmn"],
    ["a tag character", "order\u{E0041}.bpmn"],
    ["a lone surrogate", "order\uD800.bpmn"],
    ["a backtick, which would end the quote", "processes/a` and then b.bpmn"],
    ["a path over the bound", `${"p/".repeat(500)}x.bpmn`],
    ["an empty path", ""],
  ] as const) {
    assert.equal(handOffText(path), undefined, label);
  }
  const longest = `${"a".repeat(QUOTED_PATH_MAX - 5)}.bpmn`;
  assert.equal(handOffText(longest), `Open \`${longest}\` in its designIQ modeler.`, "the bound itself goes");
  assert.ok(handOffText(longest)!.length < 8_000, "far below what Claude Desktop takes");
  // a toast shows such a path with a space for each hidden character
  assert.equal(
    handOffFailed("processes/a\u202Eb.bpmn").detail,
    "Ask Claude to open processes/a b.bpmn in its designIQ modeler.",
  );
  assert.deepEqual(handOffSent("processes/sales/discount.dmn"), {
    tone: "info",
    title: "Asked Claude to open discount.dmn",
    detail: "It opens in its own designIQ modeler. Your chat client may ask you to approve the message first.",
    key: "hand-off",
  });
  assert.deepEqual(handOffFailed("processes/sales/discount.dmn"), {
    tone: "danger",
    title: "Your client refused the message",
    detail: "Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.",
    key: "hand-off",
  });
  assert.deepEqual(handOffFailed("processes/sales/discount.dmn", "The host bridge is gone."), {
    tone: "danger",
    title: "Could not ask Claude",
    detail: "The host bridge is gone. Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.",
    key: "hand-off",
  });
  // the SDK's words end without a stop: "Request timed out Ask Claude" ran two sentences into one
  for (const [message, first] of [
    ["Request timed out", "Request timed out."],
    ["  Request timed out  ", "Request timed out."],
    ["Is the host gone?", "Is the host gone?"],
    ["Stopped…", "Stopped…"],
    ["", undefined],
    ["   ", undefined],
  ] as const) {
    assert.equal(
      handOffFailed("processes/sales/discount.dmn", message).detail,
      `${first ? `${first} ` : ""}Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.`,
      JSON.stringify(message),
    );
  }
});

test("the hand-off's character rule: a joiner inside a word or an emoji sequence goes as it is, a character the approval prompt would not show never", () => {
  for (const [label, path] of QUOTABLE) {
    assert.equal(handOffText(path), `Open \`${path}\` in its designIQ modeler.`, label);
  }
  for (const [label, path] of UNQUOTABLE) assert.equal(handOffText(path), undefined, label);
});

test("the hand-off toasts and the unsendable texts name Claude", () => {
  const path = "processes/sales/discount.dmn";
  const toasts: Array<[string, ToastSpec, ToastSpec]> = [
    [
      "taken",
      handOffSent(path),
      {
        tone: "info",
        title: "Asked Claude to open discount.dmn",
        detail: "It opens in its own designIQ modeler. Your chat client may ask you to approve the message first.",
        key: "hand-off",
      },
    ],
    [
      "created and taken",
      handOffSent(path, { created: true }),
      {
        tone: "info",
        title: "Created discount.dmn",
        detail:
          "Asked Claude to open it in its own designIQ modeler. Your chat client may ask you to approve the message first.",
        key: "hand-off",
      },
    ],
    [
      "refused",
      handOffFailed(path),
      {
        tone: "danger",
        title: "Your client refused the message",
        detail: "Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.",
        key: "hand-off",
      },
    ],
    [
      "created and refused",
      handOffFailed(path, undefined, { created: true }),
      {
        tone: "danger",
        title: "Your client refused the message",
        detail: "Created processes/sales/discount.dmn. Ask Claude to open it in its designIQ modeler.",
        key: "hand-off",
      },
    ],
    [
      "failed",
      handOffFailed(path, "Request timed out"),
      {
        tone: "danger",
        title: "Could not ask Claude",
        detail: "Request timed out. Ask Claude to open processes/sales/discount.dmn in its designIQ modeler.",
        key: "hand-off",
      },
    ],
    [
      "created and failed",
      handOffFailed(path, "Request timed out", { created: true }),
      {
        tone: "danger",
        title: "Could not ask Claude",
        detail:
          "Request timed out. Created processes/sales/discount.dmn. Ask Claude to open it in its designIQ modeler.",
        key: "hand-off",
      },
    ],
  ];
  for (const [label, toast, expected] of toasts) assert.deepEqual(toast, expected, label);
  assert.equal(
    HAND_OFF_UNSENDABLE,
    "The modeler does not send this path to Claude: it holds a control or invisible character or a backtick, " +
      "or is longer than 1,000 characters. Ask Claude in the chat to open it.",
  );
  assert.equal(
    NEW_UNSENDABLE,
    "The modeler could not hand this model to Claude once created: the name holds a control or invisible " +
      "character or a backtick, or the path is longer than 1,000 characters. Choose another name.",
  );
  const texts = [...toasts.flatMap(([, t]) => [t.title, t.detail ?? ""]), HAND_OFF_UNSENDABLE, NEW_UNSENDABLE];
  for (const text of texts) {
    assert.ok(!text.includes("the assistant"), `local copy says Claude: ${text}`);
    assert.ok(!/[\u2013\u2014]/.test(text), `no en or em dash: ${text}`);
  }
});

test("a hand-off message may wait ten minutes for the user's approval", async () => {
  const { lc, f } = setup();
  await lc.load({ path: ONE });
  const actions = composed(lc, f);
  assert.equal(await actions.handOff({ path: "processes/order.bpmn", name: null }), undefined);
  await tick(0);
  assert.equal(f.messages.length, 1);
  // the SDK's 60 s would end the request while the approval prompt still waits for the user
  assert.deepEqual(
    f.messageOptions.map((o) => o?.timeout),
    [600_000],
  );
});

test("the composition: a model of another notation saves the canvas first, then asks Claude by ui/message with its path, and the model hears nothing else", async () => {
  const { lc, f, engine, names } = setup();
  const canary = `DIQ-${randomBytes(12).toString("hex")}`;
  const toasts: ToastSpec[] = [];
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const actions = composed(lc, f, { toasts });
  assert.equal(await actions.handOff({ path: "processes/order.bpmn", name: canary }), undefined, "it went ahead");
  await tick(0);
  assert.deepEqual(names(), [`get_model_content ${ONE}`, `save_model_content ${ONE}`], "saved first, nothing read");
  assert.deepEqual(f.messages, [{ role: "user", text: "Open `processes/order.bpmn` in its designIQ modeler." }]);
  assert.deepEqual(toasts, [handOffSent("processes/order.bpmn")]);
  assert.deepEqual(
    f.contexts,
    [`User saved \`${ONE}\` in the modeler widget.`],
    "the save's own report and no switch line: the message is the model's word",
  );
  assert.ok(!JSON.stringify(f.messages).includes(canary), "never the model's name");
  assert.ok(!JSON.stringify(f.messages).includes("canvas#1"), "never the file");
  assert.deepEqual(lc.document(), { repo: ROOT, path: ONE }, "this modeler keeps its model");
});

test("the composition: a canvas that cannot be saved keeps the hand-off back with the reason; a host that refuses or fails shows the way on", async () => {
  const held = setup({ save: () => new Error("The host bridge is gone.") });
  await held.lc.load({ path: ONE });
  held.engine.fire.dirty();
  const reason = await composed(held.lc, held.f).handOff({ path: "processes/order.bpmn", name: null });
  assert.match(reason ?? "", /could not be saved, so this model stays open/);
  assert.deepEqual(held.f.messages, [], "nothing sent");

  for (const [onMessage, toast] of [
    ["refuse", handOffFailed("processes/order.bpmn")],
    [new Error("The host bridge is gone."), handOffFailed("processes/order.bpmn", "The host bridge is gone.")],
  ] as const) {
    const { lc, f } = setup();
    f.onMessage = onMessage;
    const toasts: ToastSpec[] = [];
    await lc.load({ path: ONE });
    assert.equal(await composed(lc, f, { toasts }).handOff({ path: "processes/order.bpmn", name: null }), undefined);
    await tick(0);
    assert.equal(f.messages.length, 1);
    assert.deepEqual(toasts, [toast]);
  }

  // a file that is gone: nothing to save, the canvas stays as its card said
  const gone = setup();
  await gone.lc.load({ path: ONE });
  gone.engine.fire.dirty();
  assert.equal(await composed(gone.lc, gone.f, { gone: true }).handOff({ path: "a.bpmn", name: null }), undefined);
  assert.deepEqual(
    gone.f.calls.map((c) => c.name),
    ["get_model_content"],
    "no save of a gone file",
  );
  assert.equal(gone.f.messages.length, 1);
});

test("the composition: a path that cannot be sent as it is keeps the hand-off back before any save", async () => {
  const { lc, f, engine } = setup();
  const toasts: ToastSpec[] = [];
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const actions = composed(lc, f, { toasts });
  const reason = await actions.handOff({ path: "processes/Open nothing\u202E.bpmn", name: null });
  assert.equal(reason, HAND_OFF_UNSENDABLE);
  await tick(0);
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ["get_model_content"],
    "no save, no create",
  );
  assert.deepEqual([f.messages, toasts], [[], []], "nothing sent, no toast: the panel says why");
  assert.equal(lc.state().dirty, true, "the edit waits for its own save");
});

// ── a new model of another notation ─────────────────────────────────────────

test("a new model of another notation: the toasts say it was created and how it opens", () => {
  assert.deepEqual(handOffSent("processes/new.bpmn", { created: true }), {
    tone: "info",
    title: "Created new.bpmn",
    detail:
      "Asked Claude to open it in its own designIQ modeler. Your chat client may ask you to approve the message first.",
    key: "hand-off",
  });
  assert.deepEqual(handOffFailed("processes/new.bpmn", undefined, { created: true }), {
    tone: "danger",
    title: "Your client refused the message",
    detail: "Created processes/new.bpmn. Ask Claude to open it in its designIQ modeler.",
    key: "hand-off",
  });
  assert.deepEqual(handOffFailed("processes/new.bpmn", "Request timed out.", { created: true }), {
    tone: "danger",
    title: "Could not ask Claude",
    detail: "Request timed out. Created processes/new.bpmn. Ask Claude to open it in its designIQ modeler.",
    key: "hand-off",
  });
});

test("the composition: New… of another notation saves first, creates it with that notation, saves again, then opens it in place; one created line", async () => {
  const { lc, f, engine, engines, names } = setup({ kit: true });
  f.reply("widget_create_model", (args) => {
    // an edit made while the server writes: saved before the new model opens
    engine.fire.dirty();
    return { repo: ROOT, path: args.path, version: "n1", notation: args.notation, root: "/w" };
  });
  await lc.load({ path: ONE });
  engine.fire.dirty();
  const actions = composed(lc, f);
  assert.equal(await actions.create("maps/order.bpmn", "bpmn"), undefined, "it went ahead");
  await tick(0);
  assert.deepEqual(names(), [
    `get_model_content ${ONE}`,
    `save_model_content ${ONE}`,
    "widget_create_model maps/order.bpmn",
    `save_model_content ${ONE}`,
    "get_model_content maps/order.bpmn",
  ]);
  assert.equal(f.calls[2]?.args.notation, "bpmn", "created with the chosen notation");
  assert.equal(f.calls[4]?.args.notation, "bpmn", "read with it");
  assert.deepEqual(
    engines.map((e) => e.notation),
    ["wardley", "bpmn"],
  );
  assert.deepEqual(lc.document(), { repo: ROOT, path: "maps/order.bpmn" }, "opened in place");
  assert.equal(
    f.contexts.at(-1),
    "The user created `maps/order.bpmn` in the designIQ modeler, in the folder `/w`.",
    "one created line",
  );
  assert.equal(f.contexts.filter((line) => line.startsWith("The user ")).length, 1);
  assert.deepEqual(f.messages, [], "no message");

  // the default is the notation on screen now: a BPMN process
  assert.equal(await actions.create("maps/next.bpmn"), undefined);
  assert.equal(
    f.calls.find((c) => c.name === "widget_create_model" && c.args.path === "maps/next.bpmn")?.args.notation,
    "bpmn",
  );
  assert.deepEqual(lc.document(), { repo: ROOT, path: "maps/next.bpmn" });
});

test("the composition: New… with a name a message could not quote creates and opens it in place, and the created line says the path cannot be quoted", async () => {
  const { lc, f } = setup({ kit: true });
  f.reply("widget_create_model", (args) => ({
    repo: ROOT,
    path: args.path,
    version: "n1",
    notation: args.notation,
    root: "/w",
  }));
  await lc.load({ path: ONE });
  const path = "maps/or\u200Bder.bpmn";
  assert.equal(await composed(lc, f).create(path, "bpmn"), undefined, "no client gate any more");
  await tick(0);
  assert.deepEqual(lc.document(), { repo: ROOT, path });
  assert.equal(
    f.contexts.at(-1),
    "The user created a model in the designIQ modeler, in the folder `/w`. Its exact path cannot be quoted here.",
  );
  assert.deepEqual(f.messages, []);
});

test("the composition: New… of another notation creates nothing while the canvas cannot be saved; a refusal comes back in the server's words; an edit that does not save after the create says both", async () => {
  const held = setup({ save: () => new Error("The host bridge is gone.") });
  await held.lc.load({ path: ONE });
  held.engine.fire.dirty();
  assert.match((await composed(held.lc, held.f).create("maps/a.bpmn", "bpmn")) ?? "", /could not be saved/);
  assert.ok(!held.f.calls.some((c) => c.name === "widget_create_model"), "nothing created");
  assert.deepEqual(held.f.messages, []);

  const refused = setup();
  refused.f.reply("widget_create_model", () => new Error("maps/a.bpmn exists already. Choose another name."));
  await refused.lc.load({ path: ONE });
  assert.equal(
    await composed(refused.lc, refused.f).create("maps/a.bpmn", "bpmn"),
    "maps/a.bpmn exists already. Choose another name.",
  );
  assert.deepEqual(refused.f.messages, []);

  // an edit made while the server writes, whose save fails: the new file exists, nothing opens
  let saves = 0;
  const late = setup({ save: () => (++saves > 0 ? new Error("The host bridge is gone.") : undefined) });
  late.f.reply("widget_create_model", (args) => {
    late.engine.fire.dirty();
    return { repo: ROOT, path: args.path, version: "n1", notation: args.notation, root: "/w" };
  });
  await late.lc.load({ path: ONE });
  const reason = await composed(late.lc, late.f).create("maps/a.bpmn", "bpmn");
  assert.match(reason ?? "", /^Created maps\/a\.bpmn\. Your last change could not be saved/);
  assert.deepEqual(late.lc.document(), { repo: ROOT, path: ONE }, "this model stays while it holds unsaved work");
  assert.deepEqual(late.f.messages, []);
});

test("fileOf names the file of a path longer than a toast's line, never the cut end of a folder", () => {
  // a modeler keeps paths of up to 1,000 characters; a toast's line holds 300
  const deep = `processes/${"x".repeat(295)}/order.bpmn`;
  assert.equal(fileOf(deep), "order.bpmn");
  assert.equal(originText(deep, "processes/b.bpmn")?.file, "order.bpmn", "the origin line names the file");
  assert.equal(handOffSent(deep, { created: true }).title, "Created order.bpmn");
  // a file name longer than the line is itself cut, between two characters, with an ellipsis
  const long = `p/${"y".repeat(400)}.bpmn`;
  assert.equal([...fileOf(long)].length, 300);
  assert.ok(fileOf(long).endsWith("…"));
  // a path a line holds reads as before: the file name of promptPath's line, a hidden character a space
  for (const path of ["processes/order.bpmn", "order.bpmn", "a/b\u200bc/d\u0007e.bpmn", "x/`tick`.dmn"]) {
    const line = promptPath(path);
    assert.equal(fileOf(path), line.slice(line.lastIndexOf("/") + 1), JSON.stringify(path));
  }
});
