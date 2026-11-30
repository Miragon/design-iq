/**
 * Y.Text ↔ dmn-js binding — the dmn adapter for the shared sync engine
 * (model-sync.ts, same four rules as bpmn-sync). What dmn-js does differently:
 *
 *  - it is MULTI-VIEW (DRD, decision table, literal/boxed expression), each
 *    view backed by its own viewer with its own command stack. Change events
 *    do not reach the manager's event bus, so the binding subscribes to every
 *    viewer the modeler creates (`viewer.created`) and — in case a viewer
 *    existed before binding — to the active viewer on `views.changed`.
 *  - only the DRD view is a diagram-js canvas; viewbox capture/restore applies
 *    there. Table/expression views manage their own scroll state.
 *  - importXML re-opens the previously active view (dmn-js Manager behavior),
 *    so remote re-imports keep the user's current view.
 *  - the decision table and the literal expression take Cmd/Ctrl+Z in their
 *    cells for their command stack (SyncAdapter.undoKeysIn): after a peer's
 *    change the undo keys there reach back as on the DRD.
 */
import type * as Y from "yjs";

import {
  bindModelSync,
  type FitCanvas,
  fitDiagram,
  looksWellFormedXml,
  moddleProblems,
  NOT_WELL_FORMED_XML,
  type SyncOptions,
} from "./model-sync.ts";
import { xmlLosses } from "./xml-losses.ts";

export type { SyncOptions, UndoOptions } from "./model-sync.ts";

interface DrdViewbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** the DRD's diagram-js canvas: what the view recipe reads and writes (FitCanvas for the first fit) */
type DrdCanvasLike = FitCanvas & { viewbox(): DrdViewbox };

interface DmnViewerLike {
  get(service: string, strict?: boolean): unknown;
  on(event: string, cb: () => void): void;
  off(event: string, cb: () => void): void;
}

interface DmnView {
  type: string;
  id?: string;
}

interface DmnModelerLike {
  getActiveView(): DmnView | null | undefined;
  getActiveViewer(): DmnViewerLike | null | undefined;
  getViews(): DmnView[];
  open(view: DmnView): Promise<unknown>;
  on(event: string, cb: (event: never) => void): void;
  off(event: string, cb: (event: never) => void): void;
  importXML(xml: string): Promise<unknown>;
  saveXML(options: { format: boolean }): Promise<{ xml?: string }>;
  /** dmn-js's moddle (its Manager's), for the parse a crossing is judged by */
  _moddle?: { fromXML(xml: string, root: string): Promise<unknown> };
}

export function bindDmn(
  modeler: DmnModelerLike,
  ytext: Y.Text,
  doc: Y.Doc,
  onConflict?: (message: string) => void,
  /** first import failed — the document is malformed, offer the XML view */
  onImportError?: (message: string) => void,
  sync?: SyncOptions,
): () => void {
  // the DRD viewer's canvas, or undefined in table/expression views
  const drdCanvas = (): DrdCanvasLike | undefined =>
    modeler.getActiveView()?.type === "drd"
      ? (modeler.getActiveViewer()?.get("canvas", false) as DrdCanvasLike | undefined)
      : undefined;

  // dmn-js clears the stage BEFORE parsing (Manager#importXML), so a failed
  // re-import would blank the visual editor — unlike bpmn-js, which keeps the
  // old canvas. Track the last good XML and restore its render on failure; the
  // engine still treats the import as failed (lastExport unchanged, heals later).
  let lastGoodXml: string | undefined;

  return bindModelSync(
    {
      importText: async (xml) => {
        // the failing import nulls the active view BEFORE parsing, so the
        // recovery import would fall back to the default view — capture the
        // user's view now and re-open it after the recovery render
        const activeView = modeler.getActiveView();
        try {
          await modeler.importXML(xml);
          lastGoodXml = xml;
        } catch (err) {
          if (lastGoodXml !== undefined) {
            await modeler
              .importXML(lastGoodXml)
              .then(() => {
                const view =
                  activeView &&
                  modeler
                    .getViews()
                    .find((v) => (activeView.id !== undefined ? v.id === activeView.id : v.type === activeView.type));
                return view ? modeler.open(view) : undefined;
              })
              .catch(() => undefined);
          }
          throw err;
        }
      },
      exportText: async () => (await modeler.saveXML({ format: true })).xml,
      looksRenderable: looksWellFormedXml,
      unrenderableReason: NOT_WELL_FORMED_XML,
      // what bpmn-js / dmn-js could not read of the text would be gone after a canvas edit (review H17)
      exportLosses: xmlLosses,
      // the decision table and the literal expression bind the undo keys on
      // their container, ahead of their cells, and undo their own command
      // stack: a cell never undoes its typing itself (review M71)
      undoKeysIn: ".dmn-decision-table-container, .dmn-literal-expression-container",
      ...(modeler._moddle
        ? { semanticProblems: (xml: string) => moddleProblems(modeler._moddle!, xml, "dmn:Definitions") }
        : {}),

      beforeImport(isFirstImport) {
        let viewbox: DrdViewbox | undefined;
        try {
          viewbox = drdCanvas()?.viewbox();
        } catch {
          /* no DRD open yet */
        }
        return () => {
          // re-resolve: the import re-opened a view, possibly not the DRD
          const canvas = drdCanvas();
          if (!canvas) return;
          if (viewbox && viewbox.width > 0 && !isFirstImport) canvas.viewbox(viewbox);
          else fitDiagram(canvas, sync?.fitInsets?.());
        };
      },

      observeModel(onChanged) {
        // one subscription per viewer for its whole lifetime — dmn-js caches
        // viewers per view type, and an inactive viewer's stack never fires
        const subscribed = new Set<DmnViewerLike>();
        const subscribe = (viewer: DmnViewerLike | null | undefined): void => {
          if (!viewer || subscribed.has(viewer)) return;
          subscribed.add(viewer);
          viewer.on("commandStack.changed", onChanged);
        };
        const onViewerCreated = ({ viewer }: { viewer: DmnViewerLike }) => subscribe(viewer);
        const onViewsChanged = () => subscribe(modeler.getActiveViewer());
        modeler.on("viewer.created", onViewerCreated);
        modeler.on("views.changed", onViewsChanged);
        subscribe(modeler.getActiveViewer());
        return () => {
          modeler.off("viewer.created", onViewerCreated);
          modeler.off("views.changed", onViewsChanged);
          for (const viewer of subscribed) viewer.off("commandStack.changed", onChanged);
        };
      },
    },
    ytext,
    doc,
    onConflict,
    onImportError,
    sync,
  );
}
