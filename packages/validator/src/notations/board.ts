/**
 * Board (`.board`): the findings of its reading (BoardFindings of @designiq/notations, ADR 0011, S1)
 * under the validator's rule ids. The strict reader's refusal is an ERROR `board/parse`, a model node
 * that shows a board a WARN `board/nested-board`, each in the reading's own words. Such a node is no
 * "shows" reference either (@designiq/notations/refs); the models a board shows are references,
 * resolved by the folder (../folder.ts). The rule ids stay literals here, where rule-ids.test.ts
 * finds them.
 */
import { MODEL_FILES } from "@designiq/notations/model-files";
import { type BoardFindingCode, BoardFindings } from "@designiq/notations/reading/board/findings";

import type { Finding } from "../finding.ts";

const RULES: Readonly<Record<BoardFindingCode, string>> = {
  "document-unreadable": "board/parse",
  "nested-board-not-allowed": "board/nested-board",
};

export function checkBoard(raw: string, file: string): Finding[] {
  return new BoardFindings(raw, MODEL_FILES).all().map((finding): Finding => ({
    severity: finding.severity,
    ruleId: RULES[finding.code],
    file,
    message: finding.message,
  }));
}
