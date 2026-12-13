/**
 * designIQ local as a modeler's two server processes see it, and one modeler
 * composed on it as core/widget.ts composes it in local mode, for the suites
 * of what a modeler remembers (widget-restore.test.ts, widget-back.test.ts):
 * the real lifecycle over the local ports, the modeler memory, the restore,
 * the open gate, the origin line and the menu's actions
 * (core/models-actions.ts), on a recording App whose replies read and write
 * one shared server: the folders on disk and the modelers' records. With
 * `kit` the modeler is designIQ local's one widget: an engine per notation,
 * each read and move naming the notation of its own path.
 */
import assert from "node:assert/strict";

import type { WidgetModelerStateWire } from "@designiq/contracts/live-host";
import { nextHistory } from "@designiq/contracts/modeler";
import { modelerNotationOf } from "@designiq/mcp-kit/widgets";

import { modelVersion, reportSwitch, widgetModelerMoved, widgetModelerState } from "../src/mcp-app/bridge.ts";
import { createWidgetLifecycle, type LifecycleDeps, type WidgetLifecycle } from "../src/mcp-app/core/lifecycle.ts";
import { type ModelerMemory, modelerMemory } from "../src/mcp-app/core/modeler-memory.ts";
import { modelsActions } from "../src/mcp-app/core/models-actions.ts";
import { openGate, openResultOf } from "../src/mcp-app/core/open-gate.ts";
import { originLine, type OriginView } from "../src/mcp-app/core/origin.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import { createRestore, STATE_TIMEOUT_MS } from "../src/mcp-app/core/restore.ts";
import type { SwitchHost } from "../src/mcp-app/core/switch.ts";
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

export const ID = "mdl-7KQ2ZX4WPA";
export const ROOT = "/work/models";
export const REPO = "models@1a2b3c4d";
/** the folder a process falls back to when a read names no root (the view's own process never used ROOT) */
export const ELSEWHERE = "/work/elsewhere";
export const ELSEWHERE_REPO = "elsewhere@5e6f7a8b";
export const A = "maps/tea.owm";
export const B = "maps/coffee.owm";
export const C = "maps/water.owm";
/** a model of another notation in the same folder (the one widget opens it in place) */
export const P = "processes/order.bpmn";

/** the open result's text as designIQ local writes it (open-tools.ts): the id on its last line */
export const openText = (id: string, path = A): string =>
  `Opened ${path} (Wardley Map, 12 lines). The modeler shows beside the chat if this app renders MCP Apps.\n` +
  `Folder: ${ROOT}\n` +
  `Modeler id: ${id}. The user can open other models in this modeler.`;

interface Kept {
  root: string;
  notation: string;
  opened: string;
  shows: string;
  back: string[];
  visits: Array<{ path: string; at: string }>;
}

/** designIQ local as both of the host's processes see it: the folders on disk and the modelers' records */
export function server() {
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
      f.reply("save_model_content", (args) => ({ ok: true, path: args.path, baseVersion: "b2", warnings: [] }));
      f.reply("model_version", (args) => {
        // by the root id, or before one was adopted by a folder exactly (the restore's check of a late result)
        const root =
          args.repo === undefined && typeof args.exactRoot === "string" ? exactly(args.exactRoot) : byId(args.repo);
        if (root instanceof Error) return root;
        used.add(root);
        const folder = roots[root]!;
        return { repo: folder.repo, path: args.path, baseVersion: folder.files.has(args.path as string) ? "b1" : null };
      });
      f.reply("widget_modeler_state", (args) => {
        const r = records.get(args.modeler as string);
        // a record whose folder is no content repository any more is unknown too
        if (!r || !roots[r.root]) return { modeler: args.modeler, known: false };
        return wire(args.modeler as string, r);
      });
      f.reply("widget_modeler_moved", (args) => {
        const tool = "widget_modeler_moved";
        const id = args.modeler as string;
        const r = records.get(id);
        if (!r) return new Error(`${tool}: this computer knows no modeler with that id.`);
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
export type Server = ReturnType<typeof server>;

/** the lifecycles the modelers of a test made: stopModelers stops them (their autosave timers would hold the
 *  process), as each suite's afterEach */
const made: Array<{ refuse(): void }> = [];
/** the Apps of the modelers a test made: navigation (Open…, Back, the origin line, the restore) sends no message */
const apps: FakeApp[] = [];
export function stopModelers(): void {
  for (const lc of made.splice(0)) lc.refuse();
  for (const f of apps.splice(0)) assert.deepEqual(f.messages, [], "a modeler's navigation sends no message");
}

/** one modeler as core/widget.ts composes it in local mode, on its own App; `state` and `save` answer those calls
 *  instead of the server; `draft`: the notation's extras hold an unsaved draft beside the canvas (the DMN Checks
 *  card's test case, SwitchHost.draft) */
export function modeler(
  s: Server,
  o: {
    state?: (args: Record<string, unknown>) => unknown;
    save?: (args: Record<string, unknown>) => unknown;
    draft?: () => string | undefined;
    /** designIQ local's one widget: the engine follows the model's notation */
    kit?: boolean;
  } = {},
) {
  const f = fakeApp();
  apps.push(f);
  const used = s.serve(f);
  if (o.state) f.reply("widget_modeler_state", o.state);
  if (o.save) f.reply("save_model_content", o.save);
  const engine: FakeEngine = fakeEngine();
  const chrome = fakeChrome();
  const timers = manualTimers();
  /** the notation a read and a move name for a path: a Wardley modeler's own, the one widget's of the path */
  const notationAt = (path: string | undefined): string => (o.kit ? (modelerNotationOf(path) ?? "wardley") : "wardley");
  const ports = widgetPorts(f.app, { readonly: false, local: true }, { notation: notationAt });
  const memory: ModelerMemory = modelerMemory({
    notationOf: notationAt,
    moved: (args) => widgetModelerMoved(f.app, args),
  });
  /** the one widget's mounts, by notation (" viewer" for the superseded freeze) */
  const mounted: string[] = [];
  const kitDeps: Partial<LifecycleDeps<FakeEngine>> = {
    notationOf: (input) => modelerNotationOf(input.path),
    prepare: async () => {},
    mountEngine: (readonly, notation) => {
      mounted.push(`${notation}${readonly ? " viewer" : ""}`);
      return mounted.length === 1 ? engine : fakeEngine({ editable: !readonly });
    },
  };
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: false,
    noun: "Wardley Map",
    local: true,
    mountEngine: fakeMounts(engine).mount,
    ...(o.kit ? kitDeps : {}),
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
    load: (input, how) => {
      memory.navigated(how?.back ? "back" : "open");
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
    state: (id) => widgetModelerState(f.app, { modeler: id }, { timeout: STATE_TIMEOUT_MS }),
    folderId: async (folder, path) =>
      (await modelVersion(f.app, { exactRoot: folder, path }, { timeout: STATE_TIMEOUT_MS })).repo,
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
    switched: (doc) => reportSwitch(f.app, "opened", { path: doc.path }),
    show: (view) => void shown.push(view),
  });
  /** the menu's Open…, New <noun>… and Back, on the same switch host */
  const actions = modelsActions({
    app: f.app,
    notation: () => (o.kit ? (modelerNotationOf(lc.document()?.path) ?? "wardley") : "wardley"),
    host,
    linkTarget: () => lc.linkTarget(),
    lastInput: () => lc.lastInput(),
    gone: () => false,
    loadFailed: (err) => void failures.push(err),
    toast: chrome.port.toast,
    memory,
  });
  /** what wireApp hands the gate of a delivered result */
  const result = (r: { content?: unknown[]; structuredContent?: unknown; _meta?: Record<string, unknown> }): void =>
    gate.result(openResultOf(r));
  const names = (): string[] => f.calls.map((c) => `${c.name} ${String(c.args.path ?? "")}`.trim());
  const moves = () => f.calls.filter((c) => c.name === "widget_modeler_moved").map((c) => c.args);
  return {
    f,
    used,
    lc,
    engine,
    mounted,
    chrome,
    memory,
    gate,
    host,
    actions,
    timers,
    binds,
    failures,
    shown,
    result,
    names,
    moves,
  };
}

/** wait until `cond` holds: the lifecycle's reads and the memory's writes run on real promises */
export async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await tick(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

export const shows = (w: { lc: WidgetLifecycle<FakeEngine> }, path: string): boolean => w.lc.document()?.path === path;
