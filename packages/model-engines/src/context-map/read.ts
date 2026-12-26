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
import { cut, EngineRefusal, type ToolWords } from "@miragon/modeler-operations";

import type { CmDocument } from "./draft.ts";

/** a map as the text of its file */
export class MapText {
  readonly #doc: MapDocument;

  constructor(doc: MapDocument) {
    this.#doc = doc;
  }

  /** the map a text holds, the batch's own to change, or the parse refusal, which points to the host's `words.validate` */
  static read(text: string, words: ToolWords): CmDocument {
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

  /** the canonical text */
  canonical(): string {
    return serializeDocumentText(this.#doc);
  }

  /**
   * The canonical text of a map the engine changed, read back as the canvas reads
   * it: a text the schema model refuses is an engine bug (a position past its
   * bounds, say), refused `unexpected-change` whatever lint says, never saved for
   * the canvas and the engine itself to fail on later.
   */
  changed(): string {
    const text = this.canonical();
    if (!parseDocumentText(text).ok) {
      throw new EngineRefusal(
        "unexpected-change",
        "the engine wrote a Context Map text the modeler would refuse; nothing was written",
        "internal",
      );
    }
    return text;
  }

  /** a line for every context whose position or size the write rounds to the format's two decimals */
  rounded(): string[] {
    const format: string[] = [];
    for (const c of this.#doc.contexts) {
      const moved = [c.position.x, c.position.y].some((n) => MapText.#twoDecimals(n) !== n);
      const sized = [c.size.width, c.size.height].some((n) => MapText.#twoDecimals(n) !== n);
      if (!moved && !sized) continue;
      const what = moved && sized ? "position and size" : moved ? "position" : "size";
      format.push(`rounded ${cut(c.id)}'s ${what} to two decimals, as the format writes it`);
    }
    return format;
  }

  /** a value as the format writes it: two decimals (the schema model's serializer) */
  static #twoDecimals(n: number): number {
    return Math.round(n * 100) / 100;
  }
}
