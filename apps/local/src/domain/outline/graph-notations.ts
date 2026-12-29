/**
 * The Board's outline with designIQ's note on a text its strict reader refuses. The outline itself is its
 * reading's (@miragon/board-operations/reading, ADR 0011, S1), as Context Map's is
 * (@miragon/context-maps-operations/reading), Value Chain's (@miragon/value-chain-operations/reading) and Team
 * Topology's (@designiq/notations/reading/team-topology/outline), which outline.ts takes as they are.
 */
import type { ModelGraph } from "@designiq/notations/extract";
import { BoardOutline } from "@miragon/board-operations/reading";
import type { NotationOutline } from "@miragon/modeler-operations";

/**
 * The Board's outline is its reading's (BoardOutline); what designIQ does with a text the strict
 * reader refuses is said here, as the model's note. `strictProblem`: why it refuses the text (the
 * line only, never the reason's words, which can quote the file), undefined when it reads.
 */
export function boardModel(graph: ModelGraph, strictProblem: string | undefined): NotationOutline {
  const board = new BoardOutline(graph).model();
  if (!strictProblem) return board;
  const notes = [
    `! board/parse ${strictProblem}: the board does not read strictly, so designIQ refuses to save it as it is (validate).`,
  ];
  return { ...board, model: { ...board.model, notes } };
}
