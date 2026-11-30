/**
 * The BPMN editor ENGINE — loaded on demand by the manifest (bpmn.tsx). One
 * bpmn-js modeler bound to the shared Y.Text (bindBpmn), with the todo canvas
 * attached for EVERY bpmn file, not only process members: the selection feeds
 * the todo buttons AND the Analyse-with-AI handover (a sub-process has no
 * process id, but its selection matters just the same). Badges re-attach on
 * every import.done (bindBpmn re-imports remote changes); without todos the
 * list stays empty and no badge ever renders. The canvas wears the CI
 * (lib/canvas-theme.ts) and waits for its font before the first import, which
 * fits the diagram where ⇧1 puts it. Its zoom keys, ⇧1 and wheel zoom follow
 * guide §5.8 (bpmn-io-keys.ts); its ⋯ menu brings Export as PNG and SVG and
 * Keyboard shortcuts…, as every Miragon notation's does (bpmn-io-menu.ts).
 */
import { bindBpmn } from "@designiq/live-client/bpmn-sync";
import { modelStem } from "@designiq/notations";
import BpmnModeler from "bpmn-js/lib/Modeler";
import type Canvas from "diagram-js/lib/core/Canvas";

import { BPMN_CANVAS_OPTIONS, canvasFontReady } from "@/lib/canvas-theme";
import { attachPresenceCanvas } from "@/lib/presence-canvas";
import { saveFile } from "@/lib/save-file";
import { attachTodoCanvas } from "@/lib/todo-canvas";

import { bpmnColorModule } from "./bpmn-color";
import { bindBpmnIoZoom, bpmnIoFirstFit } from "./bpmn-io-keys";
import { bpmnIoMenu, bpmnShortcuts } from "./bpmn-io-menu";
import { bpmnStickyModule, stickyModdle, tbpmToggleAction } from "./bpmn-sticky";
import type { EditorContext, MountedEditor } from "./registry";

export async function mountBpmnEditor(container: HTMLElement, ctx: EditorContext): Promise<MountedEditor> {
  // bindBpmn imports right away — labels must be measured in Geist
  await canvasFontReady();
  const modeler = new BpmnModeler({
    container,
    ...BPMN_CANVAS_OPTIONS,
    // stickies (#117): discussion artifacts as bpmiq:sticky extension elements (legacy-name-ok);
    // element colours (#189): the context-pad brush
    additionalModules: [bpmnStickyModule, bpmnColorModule],
    moddleExtensions: { sticky: stickyModdle },
  });
  const unbindZoom = bindBpmnIoZoom(modeler as never, container, ctx);
  const unbind = bindBpmn(
    modeler as never,
    ctx.ytext,
    ctx.doc,
    ctx.onSyncError,
    // malformed from the start: nothing to render, so surface the error and
    // fall back to the XML view, where the document stays editable
    ctx.onImportFailed,
    {
      ...ctx.sync,
      canvasHost: container,
      fitInsets: ctx.sync?.fitInsets ?? bpmnIoFirstFit(container, ctx),
      // the undo keys on the canvas reach back across a peer's change (review M71)
      ...(ctx.sync?.undo ? { undo: { ...ctx.sync.undo, host: container } } : {}),
    },
  );
  const menu = bpmnIoMenu(
    {
      root: container,
      readOnly: false,
      get trigger(): HTMLElement {
        return ctx.menuTrigger?.() ?? container;
      },
      fileStem: () => modelStem(ctx.docPath),
      download: (build) => saveFile(container.ownerDocument, build, ctx.onActionFailed),
      revealCanvas: async () => ctx.revealCanvas?.(),
    },
    async () => (await modeler.saveSVG()).svg,
    bpmnShortcuts,
  );
  const todoCanvas = attachTodoCanvas(modeler as never, {
    onBadgeClick: ctx.onBadgeClick,
    onSelectionChanged: ctx.onSelectionChanged,
  });
  const presenceCanvas = ctx.presence ? attachPresenceCanvas(modeler as never, ctx.presence) : undefined;
  return {
    elements: todoCanvas,
    actions: [tbpmToggleAction(modeler as never)],
    menu: menu.groups,
    focus: () => modeler.get<Canvas>("canvas").focus(),
    destroy: () => {
      menu.destroy();
      presenceCanvas?.destroy();
      todoCanvas.destroy();
      unbind();
      unbindZoom();
      modeler.destroy();
    },
  };
}
