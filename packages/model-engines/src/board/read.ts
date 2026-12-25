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

/** an element's attributes, as the file holds them (its id is the key it is filed under) */
export type Attrs = Record<string, unknown>;

/** a board as the engine changes it: its elements by id, and the document's own values (the title) */
export interface Board {
  readonly elements: Map<string, Attrs>;
  readonly meta: Record<string, unknown>;
}

/** the board a text holds, or the parse refusal, which points to the host's `words.validate` */
export function readBoard(text: string, words: ToolWords): Board {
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
  return { elements: new Map(Object.entries(parsed.snapshot.elements)), meta: parsed.snapshot.meta };
}

/** the canonical text of a board */
export const writeBoard = (board: Board): string =>
  encodeBoard({ elements: Object.fromEntries(board.elements), meta: board.meta });
