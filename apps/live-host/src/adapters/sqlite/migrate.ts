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
 *    version kept in cleartext deleted).
 * 2. When a step took a credential out, live.db is rewritten once for all of them
 *    (scrub.ts), so no copy of the file taken afterwards holds its bytes.
 * 3. The schema the steps left is recorded (schema.ts).
 */
import type { DatabaseSync } from "node:sqlite";

import { recordSchema } from "./schema.ts";
import { scrubLiveDb } from "./scrub.ts";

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

/** run every step (an absent one is skipped), rewrite the file once if one took a credential out, record the schema */
export function migrateLiveDb(db: DatabaseSync, steps: ReadonlyArray<LiveDbMigration | undefined>): MigrationResult {
  const takenOut: string[] = [];
  for (const step of steps) {
    const what = step?.migrate();
    if (what !== undefined) takenOut.push(what);
  }
  if (takenOut.length > 0) scrubLiveDb(db, takenOut.join(", and "));
  return { ...recordSchema(db), takenOut };
}
