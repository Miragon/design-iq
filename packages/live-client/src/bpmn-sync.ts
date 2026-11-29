/**
 * Y.Text ↔ bpmn-js binding — the bpmn adapter for the shared sync engine
 * (model-sync.ts, the four rules from docs/platform-concept.md). bpmn-js is a
 * single-view modeler: one command stack on the modeler's event bus, one
 * diagram-js canvas whose viewbox survives a re-import.
 */
import type * as Y from "yjs";

import {
  bindModelSync,
  keepDiagramViewbox,
  looksWellFormedXml,
  moddleProblems,
  NOT_WELL_FORMED_XML,
  type SyncOptions,
} from "./model-sync.ts";
import { xmlLosses } from "./xml-losses.ts";

export type { SyncOptions, UndoOptions } from "./model-sync.ts";

interface ModelerLike {
  get(service: string): any;
  on(event: string, cb: () => void): void;
  off(event: string, cb: () => void): void;
  importXML(xml: string): Promise<unknown>;
  saveXML(options: { format: boolean }): Promise<{ xml?: string }>;
}

export function bindBpmn(
  modeler: ModelerLike,
  ytext: Y.Text,
  doc: Y.Doc,
  onConflict?: (message: string) => void,
  /** first import failed: the document is malformed, offer the XML view */
  onImportError?: (message: string) => void,
  sync?: SyncOptions,
): () => void {
  return bindModelSync(
    {
      importText: (xml) => modeler.importXML(xml),
      exportText: async () => (await modeler.saveXML({ format: true })).xml,
      looksRenderable: looksWellFormedXml,
      unrenderableReason: NOT_WELL_FORMED_XML,
      semanticProblems: (xml) => moddleProblems(modeler.get("moddle"), xml, "bpmn:Definitions"),
      // what bpmn-js / dmn-js could not read of the text would be gone after a canvas edit (review H17)
      exportLosses: xmlLosses,

      beforeImport: keepDiagramViewbox(modeler, sync?.fitInsets),

      observeModel(onChanged) {
        modeler.on("commandStack.changed", onChanged);
        return () => modeler.off("commandStack.changed", onChanged);
      },
    },
    ytext,
    doc,
    onConflict,
    onImportError,
    sync,
  );
}
