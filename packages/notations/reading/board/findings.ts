/**
 * The Board's findings (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/board-operations): a `.board` text read with the strict reader of its schema model, the
 * one its canvas opens a board with. The reader's refusal is one ERROR `document-unreadable` about the
 * whole document, in the reader's own words, which name the line where there is one ("line 3 is no
 * JSON"). On a board it takes, each model node that shows a board is a WARN `nested-board-not-allowed`.
 * The host gives them its rule ids (designIQ's validator: packages/validator/src/notations/board.ts).
 * It loads the schema model, so it is a module of its own, which the SPA does not load.
 */
import { parseBoardText } from "@miragon/board-schema-model";
import type { ReadingFinding } from "@miragon/modeler-operations";

import { BoardElements } from "./extract.ts";
import type { ModelFiles } from "./files.ts";

/** the codes of this reading's findings, in the suite's grammar `<subject>-<problem>` */
export const BOARD_FINDING_CODES = ["document-unreadable", "nested-board-not-allowed"] as const;
export type BoardFindingCode = (typeof BOARD_FINDING_CODES)[number];

/** a finding on a board; it names the node it is about, when it is about one */
export interface BoardFinding extends ReadingFinding {
  readonly code: BoardFindingCode;
  readonly nodeId?: string;
}

/** what is wrong with a `.board` text */
export class BoardFindings {
  readonly #raw: string;
  readonly #files: ModelFiles;

  constructor(raw: string, files: ModelFiles) {
    this.#raw = raw;
    this.#files = files;
  }

  /**
   * A board shows the repository's models, never another board: its canvas has no editor for one and
   * draws the node as a file it cannot show. A WARN, as everything else on the board opens and saves.
   */
  all(): BoardFinding[] {
    const parsed = parseBoardText(this.#raw);
    if (!parsed.ok) {
      return [{ severity: "ERROR", code: "document-unreadable", message: parsed.reason, path: [] }];
    }
    const { nodes } = new BoardElements(parsed.snapshot, this.#files).graph();
    return nodes
      .filter((n) => n.extra?.notation === "board")
      .map((n): BoardFinding => ({
        severity: "WARN",
        code: "nested-board-not-allowed",
        message: `board node ${n.id} shows the board '${String(n.extra?.file)}', and a board cannot be shown on a board`,
        nodeId: n.id,
      }));
  }
}
