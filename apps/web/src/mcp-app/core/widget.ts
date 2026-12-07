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
 * tool result (Claude Desktop strips structuredContent, ext-apps #696), and
 * never a payload big enough to trip the hosts' ~150k-char result limit.
 *
 * designIQ local (ADR 0010; the boot's `local`) composes the same widget with
 * the plan of core/local.ts: no live upgrade, no Todos card, no deep link (its
 * boot has no publicUrl), the change probe (core/change-probe.ts) and its own
 * "Ask the assistant" text. Everything else is the Live Host's path.
 * Bundle-only (imports the App and the DOM): never loaded by a test.
 */
import { fileDeepLink, repoDeepLink } from "@designiq/contracts/deep-link";
import { modelStem } from "@designiq/notations";
import type { App } from "@modelcontextprotocol/ext-apps";

import { bootConfig, claimDocument, makeApp } from "../bridge.ts";
import type { WidgetChrome } from "../chrome/contracts.ts";
import { pageSignals } from "../chrome/visibility.ts";
import { loadInlinedFont, WIDGET_FONT } from "../font.ts";
import { downloadExport, mountChrome, openExternal, showLoadFailure, wireApp } from "../shell.ts";
import { startChangeProbe } from "./change-probe.ts";
import type { DecisionViews, EngineFactory, WidgetEngine } from "./engine.ts";
import { elsewhereDetail } from "./feedback.ts";
import { createWidgetLifecycle, type DocRef, type WidgetExtras, type WidgetLifecycle } from "./lifecycle.ts";
import { localAskText, widgetPlan } from "./local.ts";
import { widgetPorts } from "./ports.ts";

export interface ExtrasContext<E extends WidgetEngine> {
  app: App;
  engine: E;
  readonly: boolean;
  /** toasts, the panels, the Workshop chip, the view switch, the host context */
  chrome: WidgetChrome;
  /** mount the Todos card: false in designIQ local, which has no tracker */
  withTodos: boolean;
}

export interface WidgetSpec<E extends WidgetEngine = WidgetEngine> {
  /** registry notation id — rides in get_model_content so an `id` resolves
   *  to THIS notation's file on a stem shared with a .bpmn */
  notation: string;
  /** chrome copy ("Loading model…", the Open button title); bpmn passes
   *  "model" to keep today's strings, the others the descriptor's noun */
  noun: string;
  /** mounted with the chrome's fit insets (EngineOptions) */
  engine: EngineFactory<E>;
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

const hasViews = <E extends WidgetEngine>(engine: E): engine is E & DecisionViews =>
  typeof (engine as Partial<DecisionViews>).views === "function";

const defaultDeepLink = (publicUrl: string, doc: DocRef): string => fileDeepLink(publicUrl, doc.repo, doc.path);

export function bootWidget<E extends WidgetEngine>(spec: WidgetSpec<E>): void {
  // kick off immediately — the chrome and the palette icons need them; a
  // failed rescue degrades Geist to the system sans and the icons to tofu,
  // the modeler itself is unaffected (allSettled: never a rejection)
  const fontsReady = Promise.allSettled([WIDGET_FONT, ...(spec.fonts ?? [])].map(loadInlinedFont));
  const cfg = bootConfig();
  const plan = widgetPlan(cfg);
  const app = makeApp(cfg);
  const ports = widgetPorts(app, cfg, { notation: spec.notation, ready: fontsReady });
  // assigned right after the chrome it needs — the chrome's actions read it
  // lazily (the layout asks for the state while it mounts, before it exists)
  let lc: WidgetLifecycle<E> | undefined = undefined;
  let rendererFailed = false;
  /** the decision view on screen (dmn) — the superseded freeze re-imports
   *  into a fresh viewer, which opens on the DRD, and the extras that open
   *  the table are gone by then: the composition puts the user's view back */
  let lastView: string | undefined;

  /** the deep link: the document the widget shows (its own builder), else —
   *  a load that failed before or at the read — the file or the repo route */
  const linkFor = (): string | undefined => {
    if (!cfg.publicUrl || !lc) return undefined;
    const doc = lc.linkTarget();
    const engine = lc.engine();
    if (doc && engine) return (spec.deepLink ?? defaultDeepLink)(cfg.publicUrl, doc, engine);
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
    notation: spec.notation,
    noun: spec.noun,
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
        const where = doc
          ? `${doc.path} in ${doc.repo}`
          : `${input?.path ?? input?.id ?? "the model"} in ${input?.repo ?? "this repository"}`;
        // designIQ local: no parser message (it quotes the file) and no "fix
        // the file", which would send the model to the file it must not read
        const text = cfg.local
          ? localAskText(spec.noun, doc?.path ?? input?.path ?? "the model", error)
          : `The ${spec.noun} ${where} could not be displayed in the modeler widget. The parser reported: ${error}\nPlease fix the file so it opens again.`;
        app.sendMessage({ role: "user", content: [{ type: "text", text }] }).then(
          (result) => {
            if (result.isError) {
              chrome.toast({
                tone: "danger",
                title: "Your client refused the prompt",
                detail: elsewhereDetail("fix", cfg.local === true),
              });
            }
          },
          (err: unknown) =>
            chrome.toast({ tone: "danger", title: "Could not ask the assistant", detail: (err as Error).message }),
        );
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
    },
  });

  lc = createWidgetLifecycle<E>({
    readonly: cfg.readonly,
    noun: spec.noun,
    local: cfg.local === true,
    // the editor (or the boot-flag viewer) first; a viewer for the superseded freeze
    mountEngine: (readonly) =>
      spec.engine(chrome.els.canvas, readonly, {
        insets: () => chrome.fitInsets(),
        chromeKeys: chrome.canvasKeys,
        menuHost: {
          trigger: chrome.els.trigger,
          fileStem: () => {
            const doc = lc?.linkTarget();
            return doc ? modelStem(doc.path) : spec.notation;
          },
          download: (build) => downloadExport(app, build, (t) => chrome.toast(t), cfg.local === true),
        },
      }),
    bridge: ports.bridge,
    // absent in local mode (widgetPlan): no upgrade is attempted
    ...(plan.live && ports.live ? { live: ports.live } : {}),
    claim: claimDocument,
    chrome,
    openInDesignIQ: { available: () => linkFor() !== undefined, run: openInDesignIQ },
    extras:
      spec.extras && ((engine) => spec.extras!({ app, engine, readonly: cfg.readonly, chrome, withTodos: plan.todos })),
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
      onReloaded: () =>
        chrome.toast({
          tone: "info",
          title: "Loaded the latest version",
          detail: "The file changed outside this widget.",
          key: "file-changed",
        }),
    });
  }

  // the renderer (when the spec needs one) before the handshake: a failure is
  // a state card with Try again, never a widget that connects without a canvas
  let wired = false;
  function start(): void {
    const ready = spec.prepare?.() ?? Promise.resolve();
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
                onOpened: (repo: string) => lc?.bindRepo(repo) ?? Promise.resolve(),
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
