/**
 * The BPMN widget engine: bpmn-js Modeler (editable) or NavigatedViewer
 * (readonly / the LIVE_MCP_READONLY surface) behind the widget-core engine
 * contract, plus what the BPMN extras need beyond it — the raw bpmn-js
 * instance for todos (todo-canvas), the t.BPM switch and the live binding.
 *
 * Stickies (#117): the editable widget gets the FULL module (workshop-gated
 * palette, n-key, persistence — identical to the web editor), the viewer the
 * render-only subset (the full set injects services a viewer does not
 * register and would fail DI on mount). Element colours (#189) likewise: the
 * brush only in the editable widget, the viewer renders the DI colours as is.
 * bpmn-js clears its command stack
 * SILENTLY on import, so no dirty suppression is needed here (contrast the
 * DSL engines). The zoom keys and ⇧1 on the canvas are the chrome's
 * (EngineOptions.chromeKeys), never bpmn-js's own zoom, and its wheel zoom
 * never turns around below 20 % (keepWheelZoomDirection). With a menu host
 * (EngineOptions.menuHost) it brings the SPA editor's menu content
 * (notations/bpmn-io-menu.ts): Export as PNG and SVG of bpmn-js's own SVG and
 * the Keyboard shortcuts… dialog, in the editor and the viewer.
 */
import { bindBpmn } from "@designiq/live-client/bpmn-sync";
import { xmlLosses } from "@designiq/live-client/xml-losses";
import Modeler from "bpmn-js/lib/Modeler";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import type * as Y from "yjs";

import { BPMN_CANVAS_OPTIONS } from "../../lib/canvas-theme.ts";
import { routeCanvasChromeKeys } from "../../lib/chrome-keys.ts";
import { attachPresenceCanvas } from "../../lib/presence-canvas.ts";
import { bpmnColorModule } from "../../notations/bpmn-color.ts";
import { bpmnIoMenu, bpmnShortcuts } from "../../notations/bpmn-io-menu.ts";
import { bpmnStickyModule, bpmnStickyViewModule, stickyModdle } from "../../notations/bpmn-sticky/index.ts";
import type { EngineFactory, LiveBindHooks, WidgetEngine } from "../core/engine.ts";
import { type DiagramView, diagramView, keepWheelZoomDirection, selectedElementOf } from "./diagram-js.ts";
import { type BpmnElementLike, bpmnIsEmpty } from "./empty.ts";
import { menuHostIn } from "./menu-host.ts";

export interface BpmnEngine extends WidgetEngine {
  /** the underlying bpmn-js instance — todos, the t.BPM switch and the live
   *  binding need it raw */
  raw: Modeler | NavigatedViewer;
  view: DiagramView;
}

interface BpmnRoot {
  $type: string;
  name?: string;
  participants?: Array<{ name?: string }>;
}

export const mountBpmnEngine: EngineFactory<BpmnEngine> = (container, readonly, opts) => {
  const instance = readonly
    ? new NavigatedViewer({
        container,
        // the CI canvas, exactly as the web editor renders it (lib/canvas-theme.ts)
        ...BPMN_CANVAS_OPTIONS,
        additionalModules: [bpmnStickyViewModule],
        moddleExtensions: { sticky: stickyModdle },
      })
    : new Modeler({
        container,
        ...BPMN_CANVAS_OPTIONS,
        additionalModules: [bpmnStickyModule, bpmnColorModule],
        moddleExtensions: { sticky: stickyModdle },
      });
  // every import re-fits while untouched (diagramView listens to import.done)
  // — the live re-imports (bindBpmn imports straight into bpmn-js) included
  const view = diagramView(instance as never, opts ? { insets: opts.insets } : {});
  const unrouteKeys = opts?.chromeKeys
    ? routeCanvasChromeKeys(instance as never, container.ownerDocument, opts.chromeKeys)
    : undefined;
  const unguardWheel = keepWheelZoomDirection(instance as never);
  // the picture is bpmn-js's own SVG of the canvas, in the editor and the viewer alike
  const menu = opts?.menuHost
    ? bpmnIoMenu(
        menuHostIn(opts.menuHost, container, readonly),
        async () => (await instance.saveSVG()).svg,
        bpmnShortcuts,
      )
    : undefined;
  const dirtyCbs = new Set<() => void>();
  if (!readonly) {
    // fires on every applied/undone command — exactly the web editor's signal
    (instance as Modeler).on("commandStack.changed", () => {
      for (const cb of dirtyCbs) cb();
    });
  }
  return {
    raw: instance,
    editable: !readonly,
    view,
    ...(menu ? { menu: menu.groups } : {}),
    async importText(xml: string): Promise<void> {
      await instance.importXML(xml);
      // with insets import.done has fitted already (diagramView)
      if (!opts) view.importFit();
    },
    async exportText(): Promise<string> {
      if (readonly) throw new Error("read-only view");
      const { xml } = await (instance as Modeler).saveXML({ format: true });
      if (!xml) throw new Error("empty model");
      return xml;
    },
    // what bpmn-js could not read of a text is not in its export (review H17)
    exportLosses: xmlLosses,
    onDirty(cb: () => void): () => void {
      dirtyCbs.add(cb);
      return () => dirtyCbs.delete(cb);
    },
    selectedElementId: () => selectedElementOf(instance as never),
    isEmpty: () => bpmnIsEmpty((instance.get("elementRegistry") as { getAll(): BpmnElementLike[] }).getAll()),
    // the menu header: the process name ("Order to Cash"), else the pool's
    displayName(): string | undefined {
      const roots = (instance.getDefinitions() as { rootElements?: BpmnRoot[] } | undefined)?.rootElements ?? [];
      const process = roots.find((r) => r.$type === "bpmn:Process" && r.name?.trim());
      const pool = roots.find((r) => r.$type === "bpmn:Collaboration")?.participants?.find((p) => p.name?.trim());
      return (process?.name ?? pool?.name)?.trim() || undefined;
    },
    bindLive(ytext: Y.Text, doc: Y.Doc, hooks: LiveBindHooks): () => void {
      const unbind = bindBpmn(instance as never, ytext, doc, hooks.onConflict, hooks.onImportError, {
        ...hooks.sync,
        canvasHost: container,
      });
      // live cursors + selection outlines, the SPA's controller unchanged
      const presence = hooks.presence ? attachPresenceCanvas(instance as never, hooks.presence) : undefined;
      return () => {
        presence?.destroy();
        unbind();
      };
    },
    destroy(): void {
      menu?.destroy();
      unrouteKeys?.();
      unguardWheel();
      view.destroy();
      instance.destroy();
    },
  };
};
