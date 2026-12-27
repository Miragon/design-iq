/**
 * A board's text in and out, with the schema model its canvas reads and writes
 * it with (@miragon/board-schema-model, pinned with the renderer's):
 * parseBoardText, the strict reader (a text it refuses is never edited, since
 * what it would skip the write would drop) and encodeBoard, the canonical text
 * every write is: a header, then one line per element sorted by id, keys sorted.
 * Every key and every element kind the engine does not know stays as it is and
 * is written back.
 *
 * A text the strict reader refuses is `parse` with the line it names and nothing
 * of its reason, which can quote a repeated id, a header's version or its keys
 * (F33 of docs/local-designiq-phase-2.md), as the board's outline passes it on.
 */
import { encodeBoard, parseBoardText } from "@miragon/board-schema-model";
import { EngineRefusal, type ToolWords } from "@miragon/modeler-operations";

import { BoardDoc } from "./doc.ts";

/** a board as the text of its file */
export class BoardText {
  readonly #doc: BoardDoc;

  constructor(doc: BoardDoc) {
    this.#doc = doc;
  }

  /** the board a text holds, the batch's own to change, or the parse refusal, which points to the host's `words.validate` */
  static read(text: string, words: ToolWords): BoardDoc {
    const parsed = parseBoardText(text);
    if (!parsed.ok) {
      const line = /^line (\d+) /.exec(parsed.reason)?.[1];
      throw new EngineRefusal(
        "parse",
        `the file does not read as a board${line ? ` (line ${line})` : ""}; ${words.validate} names the problem, ` +
          "nothing was changed",
        "model",
      );
    }
    // the reader's objects are the engine's own: nothing else holds them
    return new BoardDoc(new Map(Object.entries(parsed.snapshot.elements)), parsed.snapshot.meta);
  }

  /** the canonical text */
  canonical(): string {
    return encodeBoard({ elements: Object.fromEntries(this.#doc.elements), meta: this.#doc.meta });
  }
}
