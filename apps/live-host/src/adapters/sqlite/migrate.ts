/**
 * The boot's irreversible steps on live.db, in one place. server.ts runs them once
 * every boot gate has passed, the instance lock is held and checkSchema found a schema
 * this Live Host can run on: a boot refused before them leaves live.db exactly as the
 * previous image left it, so a rollback keeps working (docs/on-prem/README.md, Rolling
 * back).
 *
 * 1. Each store's own migration, by inspection, at every boot: it does what the file
 *    still needs, also after an older image ran on it again (SessionStore.migrate: the
 *    columns of a stored grant dropped, the ids an earlier version kept as they were
 *    replaced by their hash; TokenService.migrate: the installation tokens an earlier
 *    version kept in cleartext deleted). The steps commit together, and with them a
 *    note in `meta` (PENDING_KEY) of what they took out.
 * 2. While that note is there, live.db is rewritten once for all of it (scrub.ts), so no
 *    copy of the file taken afterwards holds its bytes, and the note goes only once the
 *    rewrite succeeded. A boot that dies between the steps and the rewrite (a kill, a
 *    crash), whose rewrite fails (a full disk) or that does not start it (less room
 *    beside live.db than the rewrite takes) leaves the note, and the next boot rewrites
 *    the file though its steps find nothing left to take out: the steps cannot see what
 *    is only in the file's free space, the note can.
 * 3. The schema the steps left is recorded (schema.ts).
 */
import type { DatabaseSync } from "node:sqlite";

import { recordSchema } from "./schema.ts";
import { type FreeBytes, scrubLiveDb } from "./scrub.ts";

/** a store's migration of live.db: what credential it took out of the file, if any */
export interface LiveDbMigration {
  migrate(): string | undefined;
}

export interface MigrationResult {
  /** the schema live.db had before, and has now (schema.ts recordSchema) */
  from: number;
  to: number;
  /** what the steps took out (each step's own words); empty when nothing */
  takenOut: string[];
}

/** meta's note of what the steps took out of the tables while the file still holds its bytes */
export const PENDING_KEY = "scrub_pending";

/** what the note says is still in the file's bytes; empty without one */
function pendingOf(db: DatabaseSync): string[] {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(PENDING_KEY) as { value: string } | undefined;
  if (row === undefined) return [];
  try {
    const what: unknown = JSON.parse(row.value);
    if (Array.isArray(what) && what.every((w) => typeof w === "string")) return what;
  } catch {
    // a note in another shape still says the file needs its rewrite
  }
  return [row.value];
}

/**
 * run every step (an absent one is skipped), rewrite the file once while one took a credential out, record the schema;
 * `freeBytes` reads the room left beside live.db (default: the file system's own figure)
 */
export function migrateLiveDb(
  db: DatabaseSync,
  steps: ReadonlyArray<LiveDbMigration | undefined>,
  options: { freeBytes?: FreeBytes } = {},
): MigrationResult {
  const takenOut: string[] = [];
  let pending: string[];
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const step of steps) {
      const what = step?.migrate();
      if (what !== undefined) takenOut.push(what);
    }
    const earlier = pendingOf(db);
    pending = [...new Set([...earlier, ...takenOut])];
    if (takenOut.length > 0) {
      db.prepare(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(PENDING_KEY, JSON.stringify(pending));
    } else if (earlier.length > 0) {
      console.log(
        `live.db: an earlier start took ${earlier.join(", and ")} out of the tables, but did not rewrite the file: ` +
          "rewriting it now",
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  if (pending.length > 0 && scrubLiveDb(db, pending.join(", and "), options.freeBytes)) {
    // the note names what was taken out, never a credential: its own bytes may stay
    db.prepare("DELETE FROM meta WHERE key = ?").run(PENDING_KEY);
  }
  return { ...recordSchema(db), takenOut };
}
