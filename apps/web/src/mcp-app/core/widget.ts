/**
 * The one DOM composition every widget entry calls: the frameless chrome
 * (shell.ts mountChrome) becomes the lifecycle's ChromePort, the ext-apps App
 * becomes its ModelBridge (get_model_content / save_model_content / ui/update-
 * model-context) and its live upgrade (mint_ws_ticket + tryLive),
 * claimDocument is the newest-widget claim, and the chrome's actions — Save
 * now, Reload, Open in designIQ, Try again, Ask the assistant, the teardown
 * flush — are bound to the lifecycle. A WidgetSpec is everything a notation
 * adds: its engine, its noun, an optional async preparation (Miragon: the
 * renderer module), an optional deep-link builder (bpmn: the process route +
 * ?element=), the inlined fonts to rescue and optional extras (bpmn: todos +
 * the Workshop chip; dmn: the Checks panel, the view switch, the scenario
 * replay).
 *
 * Data path is ontoolinput + an app-initiated get_model_content — never the
 * model's text in the tool result (Claude Desktop strips structuredContent,
 * ext-apps #696), and never a payload big enough to trip the hosts'
 * ~150k-char result limit.
 *
 * designIQ local (ADR 0010; the boot's `local`) composes the same widget with
 * the plan of core/local.ts: no live upgrade, no Todos card, no deep link (its
 * boot has no publicUrl), the change probe (core/change-probe.ts) and its own
 * "Ask the assistant" text, and the menu's Open…, New <noun>… (the
 * models panel, models-panel.ts; a folder of the menu's path opens Open…
 * at that folder) and Back, with the actions of
 * core/models-actions.ts on the rules of core/switch.ts: a switch
 * saves the canvas first, loads the other model through the lifecycle and
 * tells the model which one the widget shows now; Back goes to the model
 * the modeler showed before, which its memory keeps (the menu follows it).
 * In local mode the open result's text decides which model shows: the open gate
 * (core/open-gate.ts) waits for it beside the tool input, and when it names
 * a modeler id designIQ keeps a record of, the modeler opens what it showed
 * last (core/restore.ts), writes each model it lands on
 * (core/modeler-memory.ts) and says in its origin line which model Claude
 * opened here (core/origin.ts). Everything else is the Live Host's path.
 *
 * bootWidget composes one notation's widget (the Live Host's seven). designIQ
 * local's one widget is bootWidgetKit: a WidgetKit names the notation of each
 * model path and hands out the spec of each notation once its module loaded.
 * The lifecycle mounts the engine of the model it reads (core/lifecycle.ts
 * notationOf), the chrome follows the notation on screen (setNotation), and
 * the reads, the moves, the models panel and Ask name the notation and the
 * noun of each model's own path.
 * Bundle-only (imports the App and the DOM): never loaded by a test.
 */
import { fileDeepLink, repoDeepLink } from "@designiq/contracts/deep-link";
import { byId, modelStem } from "@designiq/notations";
import type { App } from "@modelcontextprotocol/ext-apps";

import {
  bootConfig,
  claimDocument,
  makeApp,
  modelVersion,
  reportSwitch,
  widgetModelerMoved,
  widgetModelerState,
} from "../bridge.ts";
import type { WidgetChrome } from "../chrome/contracts.ts";
import { pageSignals } from "../chrome/visibility.ts";
import { type EngineHost, inHost } from "../engines/host.ts";
import { loadInlinedFont, WIDGET_FONT } from "../font.ts";
import { mountModelsPanel } from "../models-panel.ts";
import { downloadExport, mountChrome, openExternal, showLoadFailure, wireApp } from "../shell.ts";
import { startChangeProbe } from "./change-probe.ts";
import type { DecisionViews, EngineFactory, WidgetEngine } from "./engine.ts";
import {
  createWidgetLifecycle,
  type DocRef,
  type StateCard,
  type WidgetExtras,
  type WidgetLifecycle,
} from "./lifecycle.ts";
import { liveHostAskText, localAskText, sendAsk, widgetPlan } from "./local.ts";
import { type ModelerMemory, modelerMemory } from "./modeler-memory.ts";
import { modelsActions } from "./models-actions.ts";
import { openGate } from "./open-gate.ts";
import { originLine } from "./origin.ts";
import { widgetPorts } from "./ports.ts";
import { createRestore, STATE_TIMEOUT_MS } from "./restore.ts";
import type { SwitchHost } from "./switch.ts";

export interface ExtrasContext<E extends WidgetEngine> {
  app: App;
  engine: E;
  readonly: boolean;
  /** toasts, the panels, the Workshop chip, the view switch, the host context */
  chrome: WidgetChrome;
  /** mount the Todos card: false in designIQ local, which has no tracker */
  withTodos: boolean;
}

/**
 * The Live Host's Todos card with its canvas badges (todos.ts on
 * lib/todo-canvas.ts or lib/todo-surface-canvas.ts), mounted on `engine` by
 * the entry that hands it to its spec (main.ts, miragon-main.ts). A spec
 * never imports them, so a bundle without a tracker (designIQ local's)
 * carries none of them.
 */
export type TodosMount<E extends WidgetEngine> = (
  app: App,
  engine: E,
  opts: {
    readonly: boolean;
    chrome: WidgetChrome;
    /** how the model is called in the card ("process", "Wardley Map", …) */
    noun: string;
  },
) => {
  /** WidgetExtras.onRead: list the document's todos, in parallel with the import */
  load(doc: DocRef): void;
  /** WidgetExtras.onDocument: the canvas landed, the toggle may appear */
  landed(doc: DocRef): void;
  destroy(): void;
};

export interface WidgetSpec<E extends WidgetEngine = WidgetEngine> {
  /** registry notation id — rides in get_model_content so an `id` resolves
   *  to THIS notation's file on a stem shared with a .bpmn */
  notation: string;
  /** the page's title while this engine shows: "designIQ modeler", "designIQ
   *  decision modeler", "designIQ <label> modeler" */
  title: string;
  /** chrome copy ("Loading model…", the Open button title); bpmn passes
   *  "model" to keep today's strings, the others the descriptor's noun */
  noun: string;
  /** mounted with the chrome's fit insets (EngineOptions), into a host of its
   *  own inside #canvas (engines/host.ts) */
  engine: EngineFactory<E>;
  /** that host's id or class: bpmn-js and dmn-js `#bpmn-io-canvas` (the id
   *  lib/bpmn-io-theme.css themes), a Miragon renderer its scope class */
  host?: EngineHost;
  /** before the App connects (Miragon: the renderer module); a rejection
   *  shows "The <notation> modeler could not start" with Try again */
  prepare?: () => Promise<void>;
  /** the "Open in designIQ" target. Default: fileDeepLink (the SPA's /f/ splat
   *  route — every model file has it); bpmn passes the process route + ?element= */
  deepLink?: (publicUrl: string, doc: DocRef, engine: E) => string;
  /** the families beyond Geist (rescued for every widget — the chrome's
   *  typeface) whose INLINED faces must be registered past the host CSP: the
   *  notation icon font of the engines that ship one (bpmn, dmn; the Miragon
   *  renderers draw inline SVG), Geist Mono where the entry sheet carries it */
  fonts?: string[];
  /** notation-only chrome mounted after the engine, before the first import
   *  (bpmn: todos + Workshop) — see WidgetExtras */
  extras?: (ctx: ExtrasContext<E>) => WidgetExtras;
}

/**
 * The widgets a page can show: one spec (bootWidget, the Live Host), or one
 * per notation behind import() (designIQ local's one widget).
 */
export interface WidgetKit<E extends WidgetEngine = WidgetEngine> {
  /** the modeler notation of a model path; absent: the one notation of a Live Host widget */
  notationOf?(path: string | undefined): string | undefined;
  /** the spec of `notation`, its module evaluated and prepared; a rejection is not kept */
  spec(notation: string): Promise<WidgetSpec<E>>;
  /** the incoming model's noun ("Loading <noun>…"), before its spec exists */
  nounOf?(notation: string): string;
  /** the inlined families beyond Geist rescued at boot (WidgetSpec.fonts of every spec the kit can show) */
  fonts: readonly string[];
}

const hasViews = <E extends WidgetEngine>(engine: E): engine is E & DecisionViews =>
  typeof (engine as Partial<DecisionViews>).views === "function";

const defaultDeepLink = (publicUrl: string, doc: DocRef): string => fileDeepLink(publicUrl, doc.repo, doc.path);

/** one notation's widget: its spec from boot on, prepared before the App connects */
export function bootWidget<E extends WidgetEngine>(spec: WidgetSpec<E>): void {
  boot({ spec: () => Promise.resolve(spec), fonts: spec.fonts ?? [] }, spec);
}

/** designIQ local's one widget: the engine, the chrome and the copy follow the notation of the model on screen */
export function bootWidgetKit(kit: WidgetKit): void {
  boot(kit, undefined);
}

/** `one`: bootWidget's spec, the only one the page shows; undefined: the kit's, each mounted as its model loads */
function boot<E extends WidgetEngine>(kit: WidgetKit<E>, one: WidgetSpec<E> | undefined): void {
  // kick off immediately — the chrome and the palette icons need them; a
  // failed rescue degrades Geist to the system sans and the icons to tofu,
  // the modeler itself is unaffected (allSettled: never a rejection)
  const fontsReady = Promise.allSettled([WIDGET_FONT, ...kit.fonts].map(loadInlinedFont));
  const cfg = bootConfig();
  const plan = widgetPlan(cfg);
  const app = makeApp(cfg);
  /** the specs whose module is ready, by notation (the kit's prepare fills it) */
  const specs = new Map<string, WidgetSpec<E>>(one ? [[one.notation, one]] : []);
  /** the spec of the engine on screen: `one` from boot on, the kit's mounted last */
  let shown: WidgetSpec<E> | undefined = one;
  /** the notation on screen; before an engine showed, the incoming model's */
  const shownNotation = (): string => shown?.notation ?? kit.notationOf?.(lc?.lastInput()?.path) ?? "bpmn";
  /** the notation a read or a move names for `path`: the model's own on the
   *  kit (a path no modeler opens is never read, the lifecycle refuses it),
   *  else the widget's */
  const notationAt = (path: string | undefined): string => kit.notationOf?.(path) ?? shownNotation();
  /** the noun of the model at `path` ("process", "Wardley Map"), as Ask names it */
  const nounAt = (path: string | undefined): string => {
    if (one) return one.noun;
    const notation = kit.notationOf?.(path);
    return (notation !== undefined ? kit.nounOf?.(notation) : undefined) ?? "model";
  };
  const ports = widgetPorts(app, cfg, { notation: notationAt, ready: fontsReady });
  // assigned right after the chrome it needs — the chrome's actions read it
  // lazily (the layout asks for the state while it mounts, before it exists)
  let lc: WidgetLifecycle<E> | undefined = undefined;
  let rendererFailed = false;
  /** the decision view on screen (dmn) — the superseded freeze re-imports
   *  into a fresh viewer, which opens on the DRD, and the extras that open
   *  the table are gone by then: the composition puts the user's view back */
  let lastView: string | undefined;
  /** designIQ local: Open…, Open… at a folder of the menu's path, New <noun>… and Back (plan.models) */
  let models: { open(from?: StateCard): void; openAt(folder: string): void; create(): void; back(): void } | undefined;
  /** designIQ local: the file the change probe found gone; its card shows,
   *  or the tree over the inert canvas */
  let gone: DocRef | undefined;
  /** the notation's extras of the editor (dmn: the Checks card); none on a viewer */
  let extrasNow: WidgetExtras | undefined;
  /** designIQ local: what this modeler shows and which model Claude opened in it, written to the record of its
   *  modeler id while the server keeps one */
  const memory: ModelerMemory | undefined = cfg.local
    ? modelerMemory({ notationOf: notationAt, moved: (args) => widgetModelerMoved(app, args) })
    : undefined;

  /** the deep link: the document the widget shows (its own builder), else —
   *  a load that failed before or at the read — the file or the repo route */
  const linkFor = (): string | undefined => {
    if (!cfg.publicUrl || !lc) return undefined;
    const doc = lc.linkTarget();
    const engine = lc.engine();
    if (doc && engine) return (shown?.deepLink ?? defaultDeepLink)(cfg.publicUrl, doc, engine);
    const input = lc.lastInput();
    if (!input?.repo) return undefined;
    return input.path ? fileDeepLink(cfg.publicUrl, input.repo, input.path) : repoDeepLink(cfg.publicUrl, input.repo);
  };

  // openLink FIRST, nothing awaited before it — an await would burn the
  // user activation the window.open fallback needs. A still-unsaved edit
  // follows via flushOnLeave in parallel (see lifecycle).
  const openInDesignIQ = (): void => {
    const url = linkFor();
    if (!url) return;
    void openExternal(app, url, () =>
      chrome.toast({ tone: "danger", title: "Your client blocked the link", detail: url }),
    );
    lc?.flushOnLeave();
  };

  const chrome: WidgetChrome = mountChrome({
    app,
    // the kit's chrome names no notation until an engine mounts (WidgetChrome.setNotation)
    ...(one ? { notation: one.notation } : {}),
    noun: one?.noun ?? "model",
    readonly: cfg.readonly,
    ...(cfg.publicUrl ? { publicUrl: cfg.publicUrl } : {}),
    local: cfg.local === true,
    actions: {
      save: () => void lc?.save(),
      reload: () => void lc?.reload().catch((err: unknown) => showLoadFailure(chrome, err)),
      flushNow: () => lc?.flushNow() ?? Promise.resolve(),
      openInDesignIQ,
      deepLink: () => linkFor() !== undefined,
      retry: () => {
        if (rendererFailed) return start();
        const input = lc?.lastInput();
        if (input) void lc?.load(input).catch((err: unknown) => showLoadFailure(chrome, err));
      },
      askAssistant: (error) => {
        const doc = lc?.linkTarget();
        const input = lc?.lastInput();
        // neither names the parser's message (it quotes the file) nor a path
        // quotablePath refuses; designIQ local asks for no "fix the file"
        // either, which would send the model to the file it must not read
        const path = doc?.path ?? input?.path;
        const text = cfg.local
          ? localAskText(nounAt(path), path, error)
          : liveHostAskText(nounAt(path), doc ?? { repo: input?.repo, path: input?.path, id: input?.id }, error);
        void sendAsk(app, text, cfg.local === true, (t) => chrome.toast(t));
      },
      state: () => {
        const s = lc?.state();
        return {
          dirty: s?.dirty ?? false,
          live: s?.live ?? false,
          saving: s?.saving ?? false,
          paused: s?.paused ?? false,
          inactive: s?.inactive ?? false,
          editable: lc?.engine()?.editable ?? false,
        };
      },
      displayName: () => lc?.engine()?.displayName?.(),
      modelerMenu: () => lc?.engine()?.menu,
      ...(plan.models
        ? {
            models: {
              open: (from) => models?.open(from),
              openAt: (folder) => models?.openAt(folder),
              create: () => models?.create(),
              back: () => models?.back(),
              previous: () => memory?.back()[0],
            },
          }
        : {}),
    },
  });

  /** the kit: the engine of `notation` goes (the lifecycle's onUnmount); what the composition kept of it goes too */
  const unmounted = (): void => {
    extrasNow = undefined;
    lastView = undefined;
    chrome.setViewSwitch(undefined);
    chrome.setZoom(undefined);
    chrome.setModeChip(undefined);
  };

  lc = createWidgetLifecycle<E>({
    readonly: cfg.readonly,
    noun: one?.noun ?? "model",
    local: cfg.local === true,
    emptyCard: plan.empty,
    ...(memory ? { onLanded: (doc: DocRef) => memory.landed(doc) } : {}),
    // the kit: the engine of the model each load reads, its module loaded beside the read
    ...(kit.notationOf
      ? {
          notationOf: (input) => kit.notationOf!(input.path),
          prepare: (notation) => kit.spec(notation).then((spec) => void specs.set(notation, spec)),
          ...(kit.nounOf ? { nounOf: kit.nounOf } : {}),
          onUnmount: unmounted,
        }
      : {}),
    // the editor (or the boot-flag viewer) first; a viewer for the superseded freeze. Each mount in a host of
    // its own inside #canvas, removed with the engine (engines/host.ts). The kit names the notation of each
    // mount: the chrome and the page's title follow it before the engine mounts
    mountEngine: (readonly, notation) => {
      const spec = notation === undefined ? one : specs.get(notation);
      if (!spec) throw new Error(`No designIQ modeler for ${notation ?? "this model"} is ready.`);
      if (notation !== undefined) {
        shown = spec;
        chrome.setNotation(notation);
        document.title = spec.title;
      }
      return inHost(chrome.els.canvas, spec.host, (host) =>
        spec.engine(host, readonly, {
          insets: () => chrome.fitInsets(),
          chromeKeys: chrome.canvasKeys,
          menuHost: {
            trigger: chrome.els.trigger,
            fileStem: () => {
              const doc = lc?.linkTarget();
              return doc ? modelStem(doc.path) : (shown?.notation ?? "model");
            },
            download: (build) => downloadExport(app, build, (t) => chrome.toast(t), cfg.local === true),
          },
        }),
      );
    },
    bridge: ports.bridge,
    // absent in local mode (widgetPlan): no upgrade is attempted
    ...(plan.live && ports.live ? { live: ports.live } : {}),
    claim: claimDocument,
    chrome,
    openInDesignIQ: { available: () => linkFor() !== undefined, run: openInDesignIQ },
    // kept for the switch: a draft the extras hold keeps the model open (dmn: the Checks card's test case); the
    // kit's are those of the spec mounted last, reassigned per mount, so no draft is asked of a destroyed card
    ...(one && !one.extras
      ? {}
      : {
          extras: (engine: E) =>
            (extrasNow = shown?.extras?.({ app, engine, readonly: cfg.readonly, chrome, withTodos: plan.todos })),
        }),
    // both mounts (the superseded freeze re-mounts a viewer): the zoom group,
    // Tools and the layout follow engine.view, the DRD | Table switch an
    // engine with views (dmn)
    onMount: (engine, frozen) => {
      chrome.setZoom(engine.view);
      if (hasViews(engine)) {
        chrome.setViewSwitch(engine);
        let restore = frozen ? lastView : undefined;
        engine.onViewsChanged(() => {
          // the frozen import's views are up: once, back to the user's view
          if (restore && engine.views().some((v) => v.id === restore)) {
            const id = restore;
            restore = undefined;
            void engine.openView(id);
          } else if (!restore) lastView = engine.activeView()?.id;
        });
      }
      chrome.refresh();
    },
  });

  /**
   * designIQ local: Open… (also at a folder of the menu's path), New <noun>…
   * and Back. The panel lists and names; the
   * actions (core/models-actions.ts, on core/switch.ts's rules) save the
   * canvas first and keep the model open when that left something unsaved,
   * with the reason the panel shows (Back says it in a toast). A load that
   * fails shows its card, like any load. After a switch or a create, one line
   * of model context names the path and the folder, never the file.
   * A gone file's card leads here too: its tree or name form shows over
   * the inert canvas without the rest of the chrome (#app[data-gone]), a
   * switch discards the canvas as the card said, and a close without one
   * brings the card back. So does the card of a load that failed over a
   * landed canvas (its Open another model): the card hid the menu, Open…
   * and Back with it, and comes back as it was on a close without a choice.
   */
  function mountModels(life: WidgetLifecycle<E>): {
    open(from?: StateCard): void;
    openAt(folder: string): void;
    create(): void;
    back(): void;
    host: SwitchHost;
  } {
    /** a failed load's card the tree was opened from (its Open another model): back on a close without a choice */
    let left: StateCard | undefined;
    /** the noun of the notation on screen: New <noun>…, the name form's heading */
    const noun = (): string => byId(shownNotation())?.noun.singular ?? shown?.noun ?? "model";
    const host: SwitchHost = {
      flushNow: () => life.flushNow(),
      state: () => life.state(),
      document: () => life.document(),
      draft: () => extrasNow?.unsaved?.(),
      load: (input, o) => {
        // the canvas is saved (or gone) and the load owns the widget from here
        gone = undefined;
        left = undefined;
        leaveGone();
        panel.close();
        // the user's own move: its landing is written as an open (Back's as a back), and a late open result
        // restores nothing over it
        memory?.navigated(o?.back ? "back" : "open");
        return life.load(input);
      },
    };
    /** the tree or the name form over a gone file's canvas, or over the canvas a failed load's card stood on */
    const enterGone = (): void => {
      chrome.showState(undefined);
      chrome.els.app.dataset.gone = "";
      chrome.els.canvas.inert = true;
    };
    const leaveGone = (): void => {
      if (chrome.els.app.dataset.gone === undefined) return;
      delete chrome.els.app.dataset.gone;
      chrome.els.canvas.inert = false;
    };
    const actions = modelsActions({
      app,
      notation: shownNotation,
      host,
      linkTarget: () => life.linkTarget(),
      lastInput: () => life.lastInput(),
      gone: () => gone !== undefined,
      loadFailed: (err) => showLoadFailure(chrome, err),
      toast: (t) => chrome.toast(t),
      ...(memory ? { memory } : {}),
    });
    const panel = mountModelsPanel({
      chrome,
      notation: shownNotation,
      noun,
      current: () => life.linkTarget()?.path,
      ...actions,
      // over a gone file's canvas, or a failed load's, the card takes the focus back
      returnFocus: () => (gone || left ? null : chrome.els.trigger),
      onClose: () => {
        if (left) {
          const card = left;
          left = undefined;
          leaveGone();
          chrome.showState(card);
          return;
        }
        if (!gone) return;
        leaveGone();
        life.fileGone(true);
      },
    });
    const show = (run: () => void, from?: StateCard): void => {
      if (gone) enterGone();
      else if (from) {
        left = from;
        enterGone();
      }
      run();
    };
    return {
      open: (from) => show(() => panel.showOpen(), from),
      openAt: (folder) => show(() => panel.showOpen(folder)),
      create: () => show(() => panel.showNew()),
      back: () => void actions.back(),
      host,
    };
  }

  /** designIQ local: the change probe found the file gone, or back */
  function fileGone(life: WidgetLifecycle<E>, doc: DocRef | undefined): void {
    gone = doc;
    if (!doc && chrome.els.app.dataset.gone !== undefined) {
      delete chrome.els.app.dataset.gone;
      chrome.els.canvas.inert = false;
    }
    life.fileGone(doc !== undefined);
  }

  /** designIQ local: reload a clean canvas whose file changed outside it */
  function probeChanges(): void {
    const version = ports.version;
    const life = lc;
    if (!version || !life) return;
    startChangeProbe({
      target: {
        doc: () => life.linkTarget(),
        state: () => life.state(),
        reload: () =>
          life.reload().then(
            () => true,
            (err: unknown) => {
              showLoadFailure(chrome, err);
              return false;
            },
          ),
      },
      version,
      signals: pageSignals(chrome.els.app),
      onGone: (doc) => fileGone(life, doc),
      onBack: () => fileGone(life, undefined),
      onReloaded: () =>
        chrome.toast({
          tone: "info",
          title: "Loaded the latest version",
          detail: "The file changed outside this widget.",
          key: "file-changed",
        }),
    });
  }

  const switcher = plan.models ? mountModels(lc) : undefined;
  if (switcher) models = switcher;
  // the menu's Back names the model before: an open menu follows each move
  memory?.onChange(() => chrome.refresh());

  /** designIQ local: the open gate and what it opens (core/open-gate.ts, core/restore.ts), and the origin line */
  function mountRestore(
    life: WidgetLifecycle<E>,
    mem: ModelerMemory,
    host: SwitchHost,
    version: (doc: DocRef) => Promise<string | null>,
  ) {
    const restore = createRestore({
      lifecycle: {
        load: (input) => life.load(input),
        bindRepo: (repo) => life.bindRepo(repo),
        document: () => life.document(),
        state: () => life.state(),
        settled: () => life.settled(),
      },
      state: (modeler) => widgetModelerState(app, { modeler }, { timeout: STATE_TIMEOUT_MS }),
      // the root id the view's process names a late result's folder by: a canvas read from it is not read again
      folderId: async (folder, path) =>
        (await modelVersion(app, { exactRoot: folder, path }, { timeout: STATE_TIMEOUT_MS })).repo,
      memory: mem,
      toast: (t) => chrome.toast(t),
      loadFailed: (err) => showLoadFailure(chrome, err),
      // the draft a switch waits for (the DMN Checks card's test case): a late result restores nothing over it
      draft: () => host.draft?.(),
    });
    originLine({
      memory: mem,
      document: () => life.document(),
      version,
      host,
      discard: () => gone !== undefined,
      toast: (t) => chrome.toast(t),
      loadFailed: (err) => showLoadFailure(chrome, err),
      switched: (doc) => reportSwitch(app, "opened", { path: doc.path }),
      show: (view) => chrome.setOrigin(view),
    });
    return openGate({ onOpen: restore.open, onJoin: restore.join, onLate: (r) => void restore.late(r) });
  }
  const gate = memory && switcher && ports.version ? mountRestore(lc, memory, switcher.host, ports.version) : undefined;

  // the renderer (when the spec needs one) before the handshake: a failure is
  // a state card with Try again, never a widget that connects without a canvas.
  // The kit prepares per load (the lifecycle's prepare), never here
  let wired = false;
  function start(): void {
    const ready = one?.prepare?.() ?? Promise.resolve();
    ready.then(
      () => {
        if (rendererFailed) chrome.showState(undefined);
        rendererFailed = false;
        if (wired) return;
        wired = true;
        wireApp(app, {
          chrome,
          hasLoaded: () => lc?.hasLoaded() ?? false,
          onToolArgs: (args) => lc?.load(args) ?? Promise.resolve(),
          ...(cfg.local
            ? {
                local: true,
                ...(gate ? { gate } : {}),
                onRefused: () => lc?.refuse(),
              }
            : {}),
        });
        if (plan.probe) probeChanges();
      },
      (err: unknown) => {
        rendererFailed = true;
        chrome.showState({ kind: "renderer-failed", error: err instanceof Error ? err.message : String(err) });
      },
    );
  }
  start();
}
