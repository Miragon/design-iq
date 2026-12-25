/**
 * A Context Map's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/context-maps-schema-model, pinned with the renderer's):
 * parseDocumentText as the canvas opens a file (keys the model does not know stay
 * on the document and its elements) and serializeDocumentText, the canonical
 * text every write is. A text the schema model refuses is `parse`, without the
 * parser's message: it quotes the file (the hard rule of ADR 0010); a text the
 * engine wrote and the schema model refuses is the engine's bug.
 */
import {
  type CmDocument as MapDocument,
  parseDocumentText,
  serializeDocumentText,
} from "@miragon/context-maps-schema-model";
import { EngineRefusal, type ToolWords } from "@miragon/modeler-operations";

import type { CmDocument } from "./draft.ts";

/** the map a text holds, the batch's own to change, or the parse refusal, which points to the host's `words.validate` */
export function readMap(text: string, words: ToolWords): CmDocument {
  const parsed = parseDocumentText(text);
  if (!parsed.ok) {
    throw new EngineRefusal(
      "parse",
      `the file does not read as a Context Map (${words.validate} names the problem); nothing was changed`,
      "model",
    );
  }
  return parsed.document as CmDocument;
}

/** the canonical text of a map */
export const writeMap = (doc: MapDocument): string => serializeDocumentText(doc);

/**
 * The canonical text of a map the engine changed, read back as the canvas reads
 * it: a text the schema model refuses is an engine bug (a position past its
 * bounds, say), refused `unexpected-change` whatever lint says, never saved for
 * the canvas and the engine itself to fail on later.
 */
export function writeChanged(doc: MapDocument): string {
  const text = serializeDocumentText(doc);
  if (!parseDocumentText(text).ok) {
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a Context Map text the modeler would refuse; nothing was written",
      "internal",
    );
  }
  return text;
}
