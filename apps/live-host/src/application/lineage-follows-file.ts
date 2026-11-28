/**
 * A room's file was rewritten out of band (a catch-up, "Load latest from main", a
 * conflict kept as main). Its lineage follows the file: marked file-authoritative,
 * the next load takes the file in as an edit and goes on (collab.ts
 * continueWithFile), so a client that still holds the old history merges into it
 * instead of into a fresh seed (review H8, H13). Where the rewrite removed the file,
 * the lineage ends: a model created later under the name is another document, and
 * a client that still holds the old one is refused (STALE_HISTORY) instead of
 * merging the deleted model into it.
 */
import { existsSync } from "node:fs";

import type { LineageStore } from "../adapters/sqlite/lineage-store.ts";

export function lineageFollowsFile(
  lineage: Pick<LineageStore, "markFileAuthoritative" | "drop">,
  exists: (path: string) => boolean = existsSync,
): (room: string, disk: string) => "follows" | "ends" {
  return (room, disk) => {
    if (exists(disk)) {
      lineage.markFileAuthoritative(room);
      return "follows";
    }
    lineage.drop(room);
    return "ends";
  };
}
