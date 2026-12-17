/**
 * Board (`.board`): what a board shows that its canvas cannot. The strict read of its text (the
 * board codec's check, @designiq/notations/codecs from @miragon/board-schema-model) is the
 * baseline every structured notation gets (check.ts), and the models it shows are references,
 * resolved by the folder (../folder.ts).
 */
import { extractModelGraph } from "@designiq/notations/extract";

import type { Finding } from "../finding.ts";

/**
 * A board shows the repository's models, never another board: the board
 * renderer has no editor for one and draws the node as a file it cannot
 * show. A WARN, as everything else on the board opens and saves; such a
 * node is no "shows" reference either (@designiq/notations/refs).
 */
export function checkBoardNodes(raw: string, file: string): Finding[] {
  const graph = extractModelGraph("board", raw);
  return (graph?.nodes ?? [])
    .filter((n) => n.type === "model" && n.extra?.notation === "board")
    .map((n) => ({
      severity: "WARN",
      ruleId: "board/nested-board",
      file,
      message: `board node ${n.id} shows the board '${String(n.extra?.file)}', and a board cannot be shown on a board`,
    }));
}
