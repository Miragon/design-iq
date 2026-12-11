/**
 * DOM-free fakes for the widget core suites: an engine that records imports
 * and exports and can fire user edits, a scripted Live-Host bridge, a chrome
 * that records every port call and can click banner actions, a claim that can
 * supersede, a live upgrade that resolves whatever the test decides, and an
 * ext-apps App that records the tool calls and model-context updates the
 * bridge makes (bridge.ts, core/ports.ts).
 * Real timers with fast timing knobs — no mocked clock to forget to advance.
 */
import type { App } from "@modelcontextprotocol/ext-apps";

import type { LiveBindHooks, ViewControls, WidgetEngine } from "../src/mcp-app/core/engine.ts";
import type {
  BannerAction,
  BannerOptions,
  ChromePort,
  ClaimDocument,
  DocLabel,
  DocRef,
  LiveHandle,
  LiveHooks,
  LiveUpgrade,
  LoadedModel,
  ModelBridge,
  ModelInput,
  PeerLabel,
  SaveResult,
  StateCard,
  SyncState,
  ToastSpec,
} from "../src/mcp-app/core/lifecycle.ts";

export const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** fast enough for a suite, slow enough that ordering stays observable */
export const TIMING = { autosaveMs: 10, flushDeadlineMs: 200, flushPollMs: 5, retryMs: [20, 40, 80] };

/** inert view controls: the lifecycle only hands engine.view to the chrome
 *  (onMount) — the fit and zoom rules are widget-engines' and widget-layout's */
function fakeView(): ViewControls {
  let level = 1;
  return {
    hasViewport: () => true,
    fit: () => {},
    stepZoom(direction) {
      level *= direction > 0 ? 1.35 : 1 / 1.35;
    },
    zoomTo(next) {
      level = next;
    },
    level: () => level,
    isTouched: () => false,
    onChange: () => () => {},
  };
}

export interface FakeEngine extends WidgetEngine {
  imported: string[];
  exports: number;
  log: string[];
  fire: { dirty(): void };
  /** the hooks the last bindLive received (live mode) */
  bound?: LiveBindHooks;
  unbound: number;
  destroyed: number;
  view: ViewControls;
}

export function fakeEngine(o: { editable?: boolean; live?: boolean; importFails?: () => boolean } = {}): FakeEngine {
  const dirtyCbs = new Set<() => void>();
  const engine: FakeEngine = {
    editable: o.editable ?? true,
    imported: [],
    exports: 0,
    log: [],
    unbound: 0,
    destroyed: 0,
    view: fakeView(),
    async importText(text) {
      engine.log.push("importText");
      if (o.importFails?.()) throw new Error("bad import");
      engine.imported.push(text);
    },
    async exportText() {
      engine.exports++;
      return `canvas#${engine.exports}`;
    },
    onDirty(cb) {
      dirtyCbs.add(cb);
      return () => dirtyCbs.delete(cb);
    },
    selectedElementId: () => undefined,
    destroy() {
      engine.destroyed++;
    },
    fire: {
      dirty: () => {
        for (const cb of dirtyCbs) cb();
      },
    },
  };
  if (o.live !== false) {
    engine.bindLive = (_ytext, _doc, hooks) => {
      engine.bound = hooks;
      return () => {
        engine.unbound++;
      };
    };
  }
  return engine;
}

/** the lifecycle's mountEngine(readonly): the FIRST call hands out `first`,
 *  every later one (the superseded freeze) a fresh viewer — all recorded */
export interface FakeMounts {
  mount(readonly: boolean): FakeEngine;
  /** the readonly flag of every call, in order */
  calls: boolean[];
  /** the viewers the later calls mounted */
  viewers: FakeEngine[];
}

export function fakeMounts(first: FakeEngine): FakeMounts {
  const m: FakeMounts = {
    calls: [],
    viewers: [],
    mount: (readonly) => {
      m.calls.push(readonly);
      if (m.calls.length === 1) {
        first.log.push("mountEngine");
        return first;
      }
      const viewer = fakeEngine({ editable: !readonly, live: false });
      viewer.log.push("mountEngine");
      m.viewers.push(viewer);
      return viewer;
    },
  };
  return m;
}

export interface FakeBridge {
  bridge: ModelBridge;
  loads: ModelInput[];
  saves: Array<{ doc: DocRef; content: string; baseVersion: string }>;
  saved: DocRef[];
  /** script the next loads / saves (default: a happy round-trip) */
  onLoad(f: () => Promise<LoadedModel>): void;
  onSave(f: (n: number) => Promise<SaveResult>): void;
}

export function fakeBridge(): FakeBridge {
  let loadResult: () => Promise<LoadedModel> = async () => ({
    path: "processes/a.owm",
    content: "v1",
    baseVersion: "b1",
  });
  let saveResult: (n: number) => Promise<SaveResult> = async (n) => ({
    ok: true,
    path: "processes/a.owm",
    baseVersion: `b${n + 1}`,
    warnings: [],
  });
  const f: FakeBridge = {
    loads: [],
    saves: [],
    saved: [],
    bridge: {
      async load(input) {
        f.loads.push(input);
        return loadResult();
      },
      async save(doc, content, baseVersion) {
        f.saves.push({ doc, content, baseVersion });
        return saveResult(f.saves.length);
      },
      saved(doc) {
        f.saved.push(doc);
      },
    },
    onLoad: (fn) => {
      loadResult = fn;
    },
    onSave: (fn) => {
      saveResult = fn;
    },
  };
  return f;
}

export interface FakeChrome {
  port: ChromePort;
  status: string[];
  tooltips: string[];
  /** every setDocument (provisional, then resolved) */
  docs: DocLabel[];
  /** every setSync, deduplicated by the lifecycle */
  sync: SyncState[];
  peers: PeerLabel[][];
  toasts: ToastSpec[];
  dismissed: string[];
  dirty: boolean[];
  saveButton: Array<{ visible?: boolean; enabled?: boolean }>;
  openVisible: boolean[];
  /** every showBanner, its options included */
  banners: Array<{ text: string; actions: BannerAction[]; opts?: BannerOptions }>;
  hidden: number;
  states: Array<StateCard | undefined>;
  /** every setEmpty: the empty card shown (true) or taken away (false) */
  empties: boolean[];
  /** the current banner's labels ([] when hidden) */
  bannerLabels(): string[];
  /** run the current banner's action by label */
  click(label: string): void;
  last(): string | undefined;
  /** the kinds of every setSync, in order */
  kinds(): string[];
}

export function fakeChrome(): FakeChrome {
  let current: { text: string; actions: BannerAction[]; opts?: BannerOptions } | undefined;
  const c: FakeChrome = {
    status: [],
    tooltips: [],
    docs: [],
    sync: [],
    peers: [],
    toasts: [],
    dismissed: [],
    dirty: [],
    saveButton: [],
    openVisible: [],
    banners: [],
    hidden: 0,
    states: [],
    empties: [],
    port: {
      setDocument: (d) => void c.docs.push(d),
      setStatus: (text, tooltip) => {
        c.status.push(text);
        if (tooltip !== undefined) c.tooltips.push(tooltip);
      },
      setSync: (s) => void c.sync.push(s),
      setPeers: (p) => void c.peers.push(p),
      toast: (t) => void c.toasts.push(t),
      dismissToast: (key) => void c.dismissed.push(key),
      setDirty: (d) => void c.dirty.push(d),
      setSaveButton: (s) => void c.saveButton.push(s),
      setOpenVisible: (v) => void c.openVisible.push(v),
      showBanner: (text, actions, opts) => {
        current = { text, actions, ...(opts ? { opts } : {}) };
        c.banners.push(current);
      },
      hideBanner: () => {
        current = undefined;
        c.hidden++;
      },
      showState: (card) => void c.states.push(card),
      setEmpty: (empty) => void c.empties.push(empty),
    },
    bannerLabels: () => current?.actions.map((a) => a.label) ?? [],
    click: (label) => {
      const action = current?.actions.find((a) => a.label === label);
      if (!action) throw new Error(`no banner action '${label}' (banner: ${current?.text ?? "hidden"})`);
      action.run();
    },
    last: () => c.status[c.status.length - 1],
    kinds: () => c.sync.map((s) => s.kind),
  };
  return c;
}

export interface FakeClaim {
  claim: ClaimDocument;
  keys: string[];
  releases: number;
  /** a newer widget took the document */
  supersede(): void;
}

export function fakeClaim(): FakeClaim {
  let onSuperseded: (() => void) | undefined;
  const f: FakeClaim = {
    keys: [],
    releases: 0,
    claim: (key, cb) => {
      f.keys.push(key);
      onSuperseded = cb;
      return () => {
        f.releases++;
      };
    },
    supersede: () => onSuperseded?.(),
  };
  return f;
}

export interface FakeLive {
  live: LiveUpgrade;
  calls: DocRef[];
  hooks?: LiveHooks;
  handles: Array<{ destroyed: number; snapshot: string }>;
  /** what the next upgrade resolves: a handle (with this snapshot) or
   *  undefined; `delayMs` = the socket connect time before the sync arrives
   *  (a test can edit the canvas in between) */
  next: { handle: boolean; snapshot?: string; awaitBeforeBind?: boolean; delayMs?: number };
}

export function fakeLive(next: FakeLive["next"] = { handle: true }): FakeLive {
  const f: FakeLive = {
    calls: [],
    handles: [],
    next,
    live: async (doc, engine, hooks) => {
      f.calls.push(doc);
      f.hooks = hooks;
      if (f.next.delayMs) await tick(f.next.delayMs);
      if (f.next.awaitBeforeBind !== false) {
        const proceed = await hooks.beforeBind();
        if (!proceed) return undefined;
      }
      if (!f.next.handle) return undefined;
      const state = { destroyed: 0, snapshot: f.next.snapshot ?? "v1" };
      f.handles.push(state);
      // like tryLive: bind after the flush, unbind on destroy
      const unbind = engine.bindLive(undefined as never, undefined as never, {
        onConflict: hooks.onConflict,
        onImportError: hooks.onImportError,
      });
      const handle: LiveHandle = {
        snapshot: () => state.snapshot,
        destroy: () => {
          state.destroyed++;
          unbind();
        },
      };
      return handle;
    },
  };
  return f;
}

export interface FakeApp {
  /** the App the bridge calls (only callServerTool, updateModelContext and sendMessage exist) */
  app: App;
  /** every tools/call, in order, with the arguments as sent and the request options (the SDK's own timeout among
   *  them) when the call named any */
  calls: Array<{ name: string; args: Record<string, unknown>; options?: { timeout?: number } }>;
  /** every ui/update-model-context text */
  contexts: string[];
  /** every ui/message, its role and its text */
  messages: Array<{ role: string; text: string }>;
  /** the request options each ui/message was sent with (the SDK's own timeout among them), in order */
  messageOptions: Array<{ timeout?: number } | undefined>;
  /** what the host does with a ui/message: takes it (default), refuses it (isError) or throws */
  onMessage: "take" | "refuse" | Error;
  /** what a tool answers: a payload (sent as JSON text, like the servers'
   *  ok()) or an Error (an isError result with its message) */
  reply(name: string, answer: (args: Record<string, unknown>) => unknown): void;
}

export function fakeApp(): FakeApp {
  const replies = new Map<string, (args: Record<string, unknown>) => unknown>();
  const f: FakeApp = {
    calls: [],
    contexts: [],
    messages: [],
    messageOptions: [],
    onMessage: "take",
    reply: (name, answer) => void replies.set(name, answer),
    app: {
      async callServerTool(
        params: { name: string; arguments?: Record<string, unknown> },
        options?: { timeout?: number },
      ) {
        const args = params.arguments ?? {};
        f.calls.push({ name: params.name, args, ...(options ? { options } : {}) });
        const answer = replies.get(params.name);
        const payload = answer ? await answer(args) : { ok: true };
        if (payload instanceof Error) return { isError: true, content: [{ type: "text", text: payload.message }] };
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      },
      async updateModelContext(params: { content: Array<{ type: string; text: string }> }) {
        for (const block of params.content) f.contexts.push(block.text);
        return {};
      },
      async sendMessage(
        params: { role: string; content: Array<{ type: string; text: string }> },
        options?: { timeout?: number },
      ) {
        for (const block of params.content) f.messages.push({ role: params.role, text: block.text });
        f.messageOptions.push(options);
        if (f.onMessage instanceof Error) throw f.onMessage;
        return f.onMessage === "refuse" ? { isError: true } : {};
      },
    } as unknown as App,
  };
  return f;
}

export interface ManualTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** move the clock on: every timer that comes due runs, in the order of its time */
  advance(ms: number): void;
  /** the timers set and not yet run or cleared */
  pending(): number;
}

/**
 * A clock the test moves by hand, for the seams that take their timers as a
 * dependency (core/open-gate.ts, core/restore.ts, shell.ts wireApp): the
 * lifecycle beside them keeps its real timers, which a mocked global clock
 * would freeze.
 */
export function manualTimers(): ManualTimers {
  let now = 0;
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    setTimeout(run, ms) {
      const id = ++next;
      due.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(handle) {
      due.delete(handle as number);
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const [id, timer] = [...due.entries()].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] ?? [];
        if (id === undefined || timer === undefined || timer.at > until) break;
        due.delete(id);
        now = timer.at;
        timer.run();
      }
      now = until;
    },
    pending: () => due.size,
  };
}
