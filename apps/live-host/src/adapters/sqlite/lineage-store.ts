/**
 * Yjs lineage persistence, SQLite-backed (same .live/live.db as the sessions).
 *
 * The SAME document lineage must survive restarts, otherwise reconnecting
 * clients merge their old history into a freshly seeded doc and every
 * character duplicates (observed live — see apps/live-host/README.md).
 * Extracted from server.ts; the original SQL (tables, migration, statements)
 * is unchanged so existing live.db files keep working as-is — the `seed`
 * column (#103) is additive, backfilled as 0 (= treated as edited, never
 * dropped: the pre-#103 restore semantics).
 *
 * `seed = 1` marks a row whose WORKSPACE FILE IS AUTHORITATIVE: written by
 * onLoadDocument's eager persist, set again when the file was rewritten out of
 * band (a catch-up, "Load latest", a conflict kept as main: markFileAuthoritative),
 * cleared by the first real store. If the file differs from such a row at the next
 * load, the lineage takes the file in as an edit and goes on; it is never dropped,
 * since a client that still holds its history would merge that history into a
 * fresh seed and every character would stand twice. A row with edits (seed = 0)
 * anchors client history that exists nowhere else: it is resumed as it is. The flag lives IN the documents row
 * so every mutation is ONE autocommitted statement — a crash can never leave
 * flag and state out of sync (with a separate marker table, a host dying
 * between the two statements of the first real store left the edited row still
 * seed-marked, and the next load dropped irreplaceable client history —
 * adversarial review, major).
 *
 * `written` (schema 3, review L30) is the SHA-256 of the text the room last wrote
 * to its file or found there: a file that no longer hashes to it at the next load
 * was changed outside designIQ, and the lineage takes it in instead of writing its
 * own state back over it. NULL where nothing was written since (older rows).
 */
import type { DatabaseSync, StatementSync } from "node:sqlite";

export class LineageStore {
  private readonly loadState: StatementSync;
  private readonly saveState: StatementSync;
  private readonly saveSeedState: StatementSync;
  private readonly isSeedState: StatementSync;
  private readonly dropState: StatementSync;
  private readonly markState: StatementSync;
  private readonly editedState: StatementSync;
  private readonly renameState: StatementSync;
  private readonly roomsState: StatementSync;
  private readonly writtenState: StatementSync;
  private readonly markWrittenState: StatementSync;

  constructor(db: DatabaseSync, hostRepo: string) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, state BLOB, seed INTEGER NOT NULL DEFAULT 0)",
    );
    db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
    // additive migration for pre-seed-flag live.db files (idempotent by inspection)
    const cols = db.prepare("PRAGMA table_info(documents)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "seed")) {
      db.exec("ALTER TABLE documents ADD COLUMN seed INTEGER NOT NULL DEFAULT 0");
    }
    if (!cols.some((c) => c.name === "written")) db.exec("ALTER TABLE documents ADD COLUMN written TEXT");
    // ONE-TIME migration: pre-multi-repo rows used bare repo-relative paths — they
    // all belonged to the host repo; prefix once so their lineage survives. Guarded
    // by a flag so it NEVER runs twice: re-running would re-prefix legitimate
    // multi-repo rooms whose owner happens to be "processes"/"landscape"/"docs" and
    // eventually crash on the PRIMARY KEY (adversarial review, critical).
    if (!db.prepare("SELECT value FROM meta WHERE key = 'multirepo_migration'").get()) {
      db.prepare(
        "UPDATE documents SET name = ? || '/' || name WHERE name LIKE 'processes/%' OR name LIKE 'landscape/%' OR name LIKE 'docs/%'",
      ).run(hostRepo);
      db.prepare("INSERT INTO meta (key, value) VALUES ('multirepo_migration', '1')").run();
    }
    this.loadState = db.prepare("SELECT state FROM documents WHERE name = ?");
    this.saveState = db.prepare(
      "INSERT INTO documents (name, state, seed) VALUES (?, ?, 0) ON CONFLICT(name) DO UPDATE SET state = excluded.state, seed = 0",
    );
    this.saveSeedState = db.prepare(
      "INSERT INTO documents (name, state, seed) VALUES (?, ?, 1) ON CONFLICT(name) DO UPDATE SET state = excluded.state, seed = 1",
    );
    this.isSeedState = db.prepare("SELECT seed FROM documents WHERE name = ?");
    this.dropState = db.prepare("DELETE FROM documents WHERE name = ?");
    this.markState = db.prepare("UPDATE documents SET seed = 1 WHERE name = ?");
    // the rows whose history holds edits (seed = 0) under a room prefix: LIKE with
    // the prefix escaped, so a "_" or "%" in a repo name matches only itself
    this.editedState = db.prepare("SELECT name FROM documents WHERE seed = 0 AND name LIKE ? ESCAPE '\\'");
    // OR REPLACE: a stale row under the new name (a file that once lived
    // there) gives way in the SAME statement — never a half-moved state
    this.renameState = db.prepare("UPDATE OR REPLACE documents SET name = ? WHERE name = ?");
    this.roomsState = db.prepare("SELECT name, seed FROM documents ORDER BY name");
    this.writtenState = db.prepare("SELECT written FROM documents WHERE name = ?");
    this.markWrittenState = db.prepare("UPDATE documents SET written = ? WHERE name = ?");
  }

  /** the hash of the text the room last wrote to its file or found there (undefined: none known) */
  written(name: string): string | undefined {
    const row = this.writtenState.get(name) as { written?: string | null } | undefined;
    return row?.written ?? undefined;
  }

  /** the room's file holds the text of this hash now (no row: nothing to note) */
  markWritten(name: string, hash: string): void {
    this.markWrittenState.run(hash, name);
  }

  /** the persisted Yjs update blob for a room, or undefined if never stored */
  load(name: string): Uint8Array | undefined {
    const row = this.loadState.get(name) as { state?: Uint8Array } | undefined;
    return row?.state ?? undefined;
  }

  /** a real store: the row now anchors client history — the seed flag goes */
  save(name: string, state: Uint8Array): void {
    this.saveState.run(name, Buffer.from(state));
  }

  /** the eager seed persist (#103): same row, but flagged replaceable */
  saveSeed(name: string, state: Uint8Array): void {
    this.saveSeedState.run(name, Buffer.from(state));
  }

  /** true while the row is a pure seed no client has ever edited */
  isSeed(name: string): boolean {
    const row = this.isSeedState.get(name) as { seed?: number | bigint } | undefined;
    return Number(row?.seed ?? 0) === 1;
  }

  /** the room's file was rewritten out of band: the next load takes it in as an
   *  edit of this lineage (no row: nothing to do, the next load seeds) */
  markFileAuthoritative(name: string): void {
    this.markState.run(name);
  }

  /** the room's history ends (its file was deleted): a file created later under
   *  the name is another document, with a lineage of its own */
  drop(name: string): void {
    this.dropState.run(name);
  }

  /** the rooms under `prefix` whose history holds edits (not file-authoritative) */
  editedRooms(prefix: string): string[] {
    const pattern = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return (this.editedState.all(pattern) as Array<{ name: string }>).map((row) => row.name);
  }

  /** every stored room, and whether its history holds edits (not file-authoritative) */
  rooms(): Array<{ name: string; edited: boolean }> {
    return (this.roomsState.all() as Array<{ name: string; seed: number | bigint }>).map((row) => ({
      name: row.name,
      edited: Number(row.seed) === 0,
    }));
  }

  /** a moved file (#182): its lineage follows it to the new room name — seed
   *  flag and all — so unreleased history is never re-seeded or lost */
  rename(from: string, to: string): void {
    this.renameState.run(to, from);
  }
}
