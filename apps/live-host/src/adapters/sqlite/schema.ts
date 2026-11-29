/**
 * live.db's schema version (review M32, L35). The tables migrate themselves by
 * inspection (PRAGMA table_info) and additively wherever they can, so an older
 * image still runs on a live.db a newer one migrated: a rollback within 5.x works.
 * Two migrations in the past were not like that (4.0 dropped the sessions' token
 * columns, 5.10 rebuilt todo_jobs), and an image older than them failed at its
 * first login or todo job, at runtime, instead of refusing to start.
 *
 * PRAGMA user_version now says which schema the newest Live Host that ran on the
 * file migrated it to, and `meta.schema_readable_from` the oldest schema a Live
 * Host must know to run on it. Only a migration that older images cannot run on
 * (a dropped or renamed column, a rebuilt table) raises READABLE_FROM; an additive
 * one raises SCHEMA_VERSION alone, and the image before it keeps starting. A Live
 * Host that knows less than `schema_readable_from` does not start, and names both
 * numbers, before it writes anything to the file.
 *
 *   1  the first numbered schema: documents (with seed), meta, sessions (identity
 *      only), repos, installation_tokens, todo_jobs (with notation), favorites,
 *      repo_visits, repo_activity, access_answers, health
 *   2  no credential at rest (review L60, L80): sessions keep the SHA-256 of their id,
 *      never the id; installation_tokens holds a token only encrypted, so a host
 *      without CELL_TOKEN_KEY or CELL_SECRET (every on-prem host) keeps none and has
 *      no such table any more. Readable from 1: no column or table an older image
 *      needs went, and the older image runs on it. It finds none of the sessions
 *      (everyone signs in again) and stores the ids and tokens it makes as they are,
 *      which the next boot of a schema-2 host takes out again (migrate.ts).
 *   3  documents.written (review L30): the hash of the text each room last wrote to its
 *      file, so a file changed outside designIQ is taken in at the room's next load
 *      instead of written over; repos_gone (review M9): the rename-stable id of each
 *      repository a sync disconnected, so one that comes back under another name takes
 *      its checkout and lineages along. Additive, readable from 1: an older host leaves
 *      the column and the table alone, and a hash it left stale only makes the next
 *      load compare the file.
 */
import type { DatabaseSync } from "node:sqlite";

/** the schema this Live Host migrates live.db to */
export const SCHEMA_VERSION = 3;
/** the oldest schema a Live Host must know to run on a live.db of SCHEMA_VERSION */
export const READABLE_FROM = 1;

const READABLE_KEY = "schema_readable_from";

export interface SchemaState {
  /** PRAGMA user_version: 0 for a live.db no Live Host with a schema version ran on */
  version: number;
  /** the oldest schema a Live Host must know to run on it */
  readableFrom: number;
}

/** a live.db a newer Live Host migrated past what this one can run on */
export class SchemaTooNew extends Error {
  constructor(state: SchemaState, known: number, hostVersion: string | undefined) {
    super(
      `live.db is at schema ${state.version} and needs a Live Host that knows schema ${state.readableFrom} or newer; ` +
        `this one${hostVersion ? ` (${hostVersion})` : ""} knows schema ${known}. Run the image that last ran on it, ` +
        "or restore the backup taken before the upgrade (docs/on-prem/README.md, Upgrades). Nothing was written to it.",
    );
    this.name = "SchemaTooNew";
  }
}

/** live.db's schema as the file says; writes nothing */
export function schemaOf(db: DatabaseSync): SchemaState {
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number | bigint }).user_version);
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get() !== undefined;
  const row = hasMeta
    ? (db.prepare("SELECT value FROM meta WHERE key = ?").get(READABLE_KEY) as { value: string } | undefined)
    : undefined;
  const readableFrom = row ? Number(row.value) : 0;
  return { version, readableFrom: Number.isInteger(readableFrom) ? readableFrom : 0 };
}

/** before anything touches live.db: refuse one this Live Host cannot run on */
export function checkSchema(db: DatabaseSync, hostVersion?: string, known = SCHEMA_VERSION): SchemaState {
  const state = schemaOf(db);
  if (state.readableFrom > known) throw new SchemaTooNew(state, known, hostVersion);
  return state;
}

/**
 * After every migration ran: record the schema they left. A live.db a newer Live
 * Host migrated (and this one may still run on) keeps its numbers.
 */
export function recordSchema(
  db: DatabaseSync,
  known = SCHEMA_VERSION,
  readableFrom = READABLE_FROM,
): { from: number; to: number } {
  const state = schemaOf(db);
  if (state.version >= known) return { from: state.version, to: state.version };
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
      READABLE_KEY,
      String(Math.max(state.readableFrom, readableFrom)),
    );
    // a pragma takes no parameter: `known` is this module's number, never input
    db.exec(`PRAGMA user_version = ${Math.trunc(known)}`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { from: state.version, to: known };
}
