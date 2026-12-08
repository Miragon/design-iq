/**
 * A Context Map's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/context-maps-schema-model, pinned with the renderer's):
 * parseDocumentText as the canvas opens a file (keys the model does not know stay
 * on the document and its elements) and serializeDocumentText, the canonical
 * text every write is. A text the schema model refuses is `parse`, without the
 * parser's message: it quotes the file (the hard rule of ADR 0010).
 */
import { type CmDocument, parseDocumentText, serializeDocumentText } from "@miragon/context-maps-schema-model";

import { EngineRefusal } from "../core/contract.ts";

/** the map a text holds, or the parse refusal */
export function readMap(text: string): CmDocument {
  const parsed = parseDocumentText(text);
  if (!parsed.ok) {
    throw new EngineRefusal(
      "parse",
      "the file does not read as a Context Map (validate names the problem); nothing was changed",
      "model",
    );
  }
  return parsed.document;
}

/** the canonical text of a map */
export const writeMap = (doc: CmDocument): string => serializeDocumentText(doc);
