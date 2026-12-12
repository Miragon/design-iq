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
import { nextHistory } from "@designiq/contracts/modeler";

import { modelVersion, widgetModelerMoved, widgetModelerState } from "../src/mcp-app/bridge.ts";
import {
  createWidgetLifecycle,
  type LifecycleDeps,
  type ModelInput,
  type WidgetLifecycle,
} from "../src/mcp-app/core/lifecycle.ts";
import { type ModelerMemory, modelerMemory } from "../src/mcp-app/core/modeler-memory.ts";
import { openGate, openResultOf, RESULT_GRACE_MS } from "../src/mcp-app/core/open-gate.ts";
import { originLine, type OriginView } from "../src/mcp-app/core/origin.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import { createRestore, planOpen, STATE_TIMEOUT_MS } from "../src/mcp-app/core/restore.ts";
import { type SwitchHost, switchModel } from "../src/mcp-app/core/switch.ts";
import {
  type FakeApp,
  fakeApp,
  fakeChrome,
  fakeClaim,
  type FakeEngine,
  fakeEngine,
  fakeMounts,
  manualTimers,
  tick,
  TIMING,
} from "./fakes.ts";

const ID = "mdl-7KQ2ZX4WPA";
const ROOT = "/work/models";
const REPO = "models@1a2b3c4d";
/** the folder a process falls back to when a read names no root (the view's own process never used ROOT) */
const ELSEWHERE = "/work/elsewhere";
const ELSEWHERE_REPO = "elsewhere@5e6f7a8b";
/** the folder above ROOT: a read named ROOT climbs to its designiq.yml once ROOT is still there but holds none */
const PARENT = "/work";
const PARENT_REPO = "work@9c0d1e2f";
const A = "maps/tea.owm";
const B = "maps/coffee.owm";
const C = "maps/water.owm";

/** the open result's text as designIQ local writes it (open-tools.ts): the id on its last line */
const openText = (id: string, path = A): string =>
  `Opened ${path} (Wardley Map, 12 lines). The modeler shows beside the chat if this app renders MCP Apps.\n` +
  `Folder: ${ROOT}\n` +
  `Modeler id: ${id}. The user can open other models in this modeler.`;

/** the open result's text without its Folder line: a host that cut it */
const withoutFolder = (text: string): string => text.replace(/\nFolder: [^\n]*/, "");
/** the open result's text without its Modeler line: an open that named no modeler */
const withoutId = (text: string): string => text.replace(/\nModeler id: [^\n]*$/, "");

interface Kept {
  root: string;
  notation: string;
  opened: string;
  shows: string;
  back: string[];
  visits: Array<{ path: string; at: string }>;
}

/** designIQ local as both of the host's processes see it: the folders on disk and the modelers' records */
function server() {
  const roots: Record<string, { repo: string; files: Set<string> }> = {
    [ROOT]: { repo: REPO, files: new Set([A, B, C]) },
    [ELSEWHERE]: { repo: ELSEWHERE_REPO, files: new Set([A]) },
  };
  /** folders on disk that are no content repository (one that lost its designiq.yml); a folder in neither this nor
   *  `roots` does not exist (renamed, moved, unmounted) */
  const dirs = new Set<string>();
  const rootOf = (repo: unknown): string | undefined => Object.entries(roots).find(([, r]) => r.repo === repo)?.[0];
  const parentOf = (at: string): string => at.slice(0, Math.max(0, at.lastIndexOf("/")));
  /** the folder a read's `root` resolves to, as designIQ local's search does: a folder that does not exist is
   *  refused, one that does is searched upward for its designiq.yml; an Error names the refusal */
  const climb = (root: string): string | Error => {
    if (!roots[root] && !dirs.has(root)) return new Error(`\`root\`: the folder ${root} does not exist.`);
    for (let at = root; at !== ""; at = parentOf(at)) if (roots[at]) return at;
    return new Error(`\`root\`: no designiq.yml in ${root} or above it (the search stops below the home folder).`);
  };
  /** the folder a read's `exactRoot` names: that very folder while it is a content repository, never one above it */
  const exactly = (root: string): string | Error => {
    if (roots[root]) return root;
    const why = dirs.has(root)
      ? "holds no designiq.yml any more"
      : "does not exist any more (renamed, moved or unmounted)";
    return new Error(`The folder ${root} this model was opened in ${why}; open the model again.`);
  };
  const records = new Map<string, Kept>();
  /** the folder the answering process detects for a read that names none; `root` undefined: several recent
   *  folders, so it refuses the read (the "several" card) */
  const detects: { root: string | undefined } = { root: ELSEWHERE };
  /** reads held back until their promise settles, by path */
  const held = new Map<string, Promise<void>>();
  const wire = (id: string, r: Kept): WidgetModelerStateWire => ({
    modeler: id,
    known: true,
    root: r.root,
    repo: roots[r.root]!.repo,
    notation: r.notation,
    opened: r.opened,
    shows: r.shows,
    back: [...r.back],
  });
  return {
    roots,
    dirs,
    records,
    detects,
    /** hold the reads of `path` back until the returned release runs */
    hold(path: string): () => void {
      let release!: () => void;
      held.set(path, new Promise<void>((r) => (release = r)));
      return () => {
        held.delete(path);
        release();
      };
    },
    /** the model's open call: the record is on disk before the result is */
    mint(id: string, path = A, root = ROOT): void {
      const at = new Date().toISOString();
      records.set(id, { root, notation: "wardley", opened: path, shows: path, back: [], visits: [{ path, at }] });
    },
    /** one of the host's server processes, answering `f`'s calls; returns the roots it used, which a root id maps
     *  back to only while each is still a content repository (designIQ local's rootForId: a root id of a folder
     *  this process never read from is refused) */
    serve(f: FakeApp): Set<string> {
      const used = new Set<string>();
      /** the folder a widget's root id names in this process, or the refusal */
      const byId = (repo: unknown): string | Error => {
        const root = rootOf(repo);
        return root !== undefined && used.has(root)
          ? root
          : new Error(
              `The modeler's folder ${String(repo)} is not one this designIQ server has open now; open the model again.`,
            );
      };
      f.reply("get_model_content", async (args) => {
        await held.get(args.path as string);
        let root: string | Error | undefined;
        if (args.repo !== undefined) root = byId(args.repo);
        else if (typeof args.exactRoot === "string") root = exactly(args.exactRoot);
        else if (typeof args.root === "string") root = climb(args.root);
        else {
          root =
            detects.root ??
            new Error(
              `Several designIQ content repositories found (rule e, recent folders):\n- ${ROOT}\n- ${ELSEWHERE}\n` +
                "Ask the user which one to use, then call use_folder with that path or pass it as `root`.",
            );
        }
        if (root instanceof Error) return root;
        used.add(root);
        const folder = roots[root]!;
        if (!folder.files.has(args.path as string))
          return new Error(`get_model_content: ${String(args.path)} is gone.`);
        return { repo: folder.repo, path: args.path, content: `text of ${String(args.path)}`, baseVersion: "b1" };
      });
      f.reply("model_version", (args) => {
        const root = byId(args.repo);
        if (root instanceof Error) return root;
        return { baseVersion: roots[root]!.files.has(args.path as string) ? "b1" : null };
      });
      f.reply("widget_modeler_state", (args) => {
        const r = records.get(args.modeler as string);
        // a record whose folder is no content repository any more is unknown too
        if (!r || r.notation !== args.notation || !roots[r.root]) return { modeler: args.modeler, known: false };
        return wire(args.modeler as string, r);
      });
      f.reply("widget_modeler_moved", (args) => {
        const tool = "widget_modeler_moved";
        const id = args.modeler as string;
        const r = records.get(id);
        if (!r) return new Error(`${tool}: this computer knows no modeler with that id.`);
        if (r.notation !== args.notation) return new Error(`${tool}: that modeler opens another notation.`);
        const root = byId(args.repo);
        if (root instanceof Error) return root;
        if (root !== r.root) return new Error(`${tool}: this modeler shows models of another folder.`);
        if (!roots[r.root]!.files.has(args.path as string))
          return new Error(`${tool}: ${String(args.path)} is no model file in this folder.`);
        const next = nextHistory(r, {
          via: args.via as "shown" | "open" | "back",
          path: args.path as string,
          at: new Date().toISOString(),
        });
        const kept = { ...r, shows: next.shows, back: [...next.back], visits: [...next.visits] };
        records.set(id, kept);
        return wire(id, kept);
      });
      return used;
    },
  };
}
type Server = ReturnType<typeof server>;

/** the lifecycles a test made, stopped after it (their autosave timers would hold the process) */
const made: Array<{ refuse(): void }> = [];
afterEach(() => {
  for (const lc of made.splice(0)) lc.refuse();
});

/** one modeler as core/widget.ts composes it in local mode, on its own App; `draft`: the notation's extras hold
 *  an unsaved draft beside the canvas (the DMN Checks card's test case, SwitchHost.draft) */
function modeler(
  s: Server,
  o: { state?: (args: Record<string, unknown>) => unknown; draft?: () => string | undefined } = {},
) {
  const f = fakeApp();
  const used = s.serve(f);
  if (o.state) f.reply("widget_modeler_state", o.state);
  const engine: FakeEngine = fakeEngine();
  const chrome = fakeChrome();
  const timers = manualTimers();
  const ports = widgetPorts(f.app, { readonly: false, local: true }, { notation: "wardley" });
  const memory: ModelerMemory = modelerMemory({
    notation: "wardley",
    moved: (args) => widgetModelerMoved(f.app, args),
  });
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    bridge: ports.bridge,
    claim: fakeClaim().claim,
    chrome: chrome.port,
    timing: { ...TIMING, autosaveMs: 10_000 },
    onLanded: (doc) => memory.landed(doc),
  };
  const lc: WidgetLifecycle<FakeEngine> = createWidgetLifecycle(deps);
  made.push(lc);
  const binds: string[] = [];
  const failures: unknown[] = [];
  const host: SwitchHost = {
    flushNow: () => lc.flushNow(),
    state: () => lc.state(),
    document: () => lc.document(),
    ...(o.draft ? { draft: o.draft } : {}),
    load: (input) => {
      memory.navigated();
      return lc.load(input);
    },
  };
  const restore = createRestore({
    lifecycle: {
      load: (input) => lc.load(input),
      bindRepo: (repo) => {
        binds.push(repo);
        return lc.bindRepo(repo);
      },
      document: () => lc.document(),
      state: () => lc.state(),
      settled: () => lc.settled(),
    },
    state: (id) => widgetModelerState(f.app, { modeler: id, notation: "wardley" }, { timeout: STATE_TIMEOUT_MS }),
    memory,
    toast: chrome.port.toast,
    loadFailed: (err) => void failures.push(err),
    timers,
    ...(o.draft ? { draft: o.draft } : {}),
  });
  const gate = openGate({ timers, onOpen: restore.open, onJoin: restore.join, onLate: restore.late });
  const shown: Array<OriginView | undefined> = [];
  originLine({
    memory,
    document: () => lc.document(),
    version: async (doc) => (await modelVersion(f.app, doc)).baseVersion,
    host,
    discard: () => false,
    toast: chrome.port.toast,
    loadFailed: (err) => void failures.push(err),
    show: (view) => void shown.push(view),
  });
  /** what wireApp hands the gate of a delivered result */
  const result = (r: { content?: unknown[]; structuredContent?: unknown; _meta?: Record<string, unknown> }): void =>
    gate.result(openResultOf(r));
  const names = (): string[] => f.calls.map((c) => `${c.name} ${String(c.args.path ?? "")}`.trim());
  const moves = () => f.calls.filter((c) => c.name === "widget_modeler_moved").map((c) => c.args);
  return { f, used, lc, engine, chrome, memory, gate, host, timers, binds, failures, shown, result, names, moves };
}

/** wait until `cond` holds: the lifecycle's reads and the memory's writes run on real promises */
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await tick(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

const shows = (w: { lc: WidgetLifecycle<FakeEngine> }, path: string): boolean => w.lc.document()?.path === path;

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

test("planOpen without a deciding record: the opened path from the folder the open result's text names, exactly (no id, a state call that failed, known false, ids that disagree), the bind as before", () => {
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
    assert.equal(bound.bind, REPO, `${name}, with _meta: the root id bound after it, as before`);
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
  assert.equal(plan.bind, REPO, "the _meta root id, as without a record");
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
  assert.deepEqual(w.f.calls[0], {
    name: "widget_modeler_state",
    args: { modeler: ID, notation: "wardley" },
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
        // Try again on the card reads that folder again, or by the bound root id, never another folder
        await w.lc.load(w.lc.lastInput()!).catch(() => undefined);
        assert.deepEqual(
          reads(w)[1],
          meta ? { path: A, repo: REPO, notation: "wardley" } : { path: A, exactRoot: ROOT, notation: "wardley" },
          `${name}: Try again`,
        );
        assert.equal(w.lc.document(), undefined, `${name}: Try again opens nothing either`);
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
    assert.deepEqual(w.binds, [REPO], `${name}: the _meta root id is bound, as before`);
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
    assert.deepEqual(w.binds, [REPO], `${name}: the _meta root id is bound, as before`);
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
    assert.deepEqual(
      w.binds,
      [REPO],
      `${name}: the _meta root id bound after the read, as a plan without a record does`,
    );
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

test("a late result rereads a lone input whose folder is gone exactly, and nothing when Claude passed its own root or the lone read landed from the folder the result names", async () => {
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
  // Claude's own root: the read named the folder Claude chose, which the result's does not overrule
  {
    const s = server();
    const w = await aloneAndFailed(s, {}, { path: A, root: "/work/moved" });
    await late(w, withoutId(openText(ID)));
    assert.deepEqual(
      reads(w),
      [{ path: A, root: "/work/moved", notation: "wardley" }],
      "Claude's root: no second read",
    );
    assert.equal(w.failures.length, 1, "Claude's root: the card stays");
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
});

test("a late result rereads a lone input that landed in another folder (the view process's own) from the folder it names, over a clean canvas the user has not moved, with _meta and without", async () => {
  for (const meta of [true, false]) {
    const name = meta ? "with _meta" : "without _meta (no root id to compare: read again)";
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
    assert.deepEqual(w.binds, meta ? [REPO] : [], `${name}: the _meta root id bound after the read`);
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
      assert.deepEqual(w.binds, [REPO], `${name}: the root id bound, as it is`);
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
    assert.deepEqual(w.binds, [REPO], name);
    // a later Try again or Reload reads by the root id of the folder that landed, which this process used
    await w.lc.reload();
    assert.deepEqual(reads(w).at(-1), { path: A, repo: REPO, notation: "wardley" }, `${name}: a Reload`);
    assert.equal(w.lc.document()?.repo, REPO, `${name}: the Reload landed`);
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
    assert.deepEqual(w.binds, [REPO], "a draft: the root id bound alone, as before");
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
  // moved: the user opened C first, from the record's folder: adopted, C written via open, B never read
  {
    const s = server();
    await firstModeler(s);
    const w = modeler(s);
    w.gate.input({ path: A, root: ROOT });
    w.timers.advance(5000);
    await until(() => shows(w, A), "A");
    assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
    w.result({ content: [{ type: "text", text: openText(ID) }] });
    await until(() => w.moves().length === 1, "the adopted id's write");
    await w.memory.settled();
    assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: C, via: "open" }]);
    assert.ok(!w.names().includes(`get_model_content ${B}`), "nothing restored over the user's move");
    assert.deepEqual(s.records.get(ID)?.back, [B, A]);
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

test("a late result while the user's own switch still loads: the id is adopted once it lands from the record's folder, and the move is written via open", async () => {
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
  await until(() => w.moves().length === 1, "C written");
  await w.memory.settled();
  assert.equal(w.memory.id(), ID, "adopted");
  assert.deepEqual(w.moves(), [{ modeler: ID, notation: "wardley", repo: REPO, path: C, via: "open" }]);
  assert.equal(s.records.get(ID)?.shows, C, "the user's move is kept");
  assert.deepEqual(s.records.get(ID)?.back, [B, A]);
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
