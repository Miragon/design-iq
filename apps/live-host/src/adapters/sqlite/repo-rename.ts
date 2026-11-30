/**
 * A repository renamed or moved on its git host (review M9): its rows in live.db
 * move to the new name in one transaction, so its unreleased edits (the rooms'
 * lineages), its activity, the favorites and visits people keep of it, the last
 * access answers and its unfinished todo jobs follow it.
 *
 *   documents       name = <full name>/<path>: the prefix is rewritten
 *   repo_activity, favorites, repo_visits, access_answers, todo_jobs   repo
 *
 * A row the new name already has keeps it (UPDATE OR IGNORE): the old one stays
 * behind, reported by the boot like any repository's leftover data
 * (domain/orphaned-data.ts). A table this host never made (todo_jobs without a
 * tracker) is skipped.
 */
import type { DatabaseSync } from "node:sqlite";

/** the tables that name a repository in their `repo` column */
const REPO_TABLES = ["repo_activity", "favorites", "repo_visits", "access_answers", "todo_jobs"] as const;

export function moveRepoRows(db: DatabaseSync, from: string, to: string): { rooms: number; left: number } {
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
      (t) => t.name,
    ),
  );
  const prefix = `${from}/`;
  db.exec("BEGIN");
  try {
    let rooms = 0;
    let left = 0;
    if (tables.has("documents")) {
      rooms = Number(
        db
          .prepare("UPDATE OR IGNORE documents SET name = ? || substr(name, ?) WHERE substr(name, 1, ?) = ?")
          .run(`${to}/`, prefix.length + 1, prefix.length, prefix).changes,
      );
      left = Number(
        (
          db.prepare("SELECT count(*) AS n FROM documents WHERE substr(name, 1, ?) = ?").get(prefix.length, prefix) as {
            n: number | bigint;
          }
        ).n,
      );
    }
    for (const table of REPO_TABLES) {
      if (tables.has(table)) db.prepare(`UPDATE OR IGNORE ${table} SET repo = ? WHERE repo = ?`).run(to, from);
    }
    db.exec("COMMIT");
    return { rooms, left };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
