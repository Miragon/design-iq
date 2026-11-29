/**
 * What a table of live.db no longer holds, the file still can: SQLite leaves the bytes of
 * a deleted or rewritten row in the space it freed, in a page another table reuses and in
 * the WAL, where a file copy (a volume snapshot) finds them though no query does. After a
 * step that took a credential out of live.db (a session id an earlier version kept as it
 * was, a cleartext installation token), VACUUM writes every page anew and a checkpoint
 * that truncates the WAL takes those pages into live.db: no copy taken afterwards holds
 * what was taken out (review of L80). secure_delete alone would not do: it clears what it
 * frees itself, not the copies an earlier rewrite left in a page that is in use again.
 *
 * It runs at the boot that took a credential out and rewrites the whole file, which takes
 * seconds for a large live.db. A failure (another process holding live.db, no writable
 * temporary directory for SQLite's copy, a full disk) is logged and the boot goes on: the
 * credential is out of every table, but its bytes stay in the file, and a session id
 * there still signs in for the rest of its 12 hours. migrate.ts keeps a note of it in
 * live.db, written with the step that took the credential out, so the next boot rewrites
 * the file again, as it does after a boot that died before its rewrite; the note goes
 * once a rewrite succeeded.
 */
import type { DatabaseSync } from "node:sqlite";

/** rewrite live.db after `what` left the tables; true when no byte of it is left */
export function scrubLiveDb(db: DatabaseSync, what: string): boolean {
  try {
    db.exec("VACUUM");
    const { busy } = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number };
    if (busy !== 0) throw new Error("a reader held the write-ahead log");
    return true;
  } catch (e) {
    console.warn(
      `live.db: ${what} left the tables, but the file could not be rewritten (${(e as Error).message}): ` +
        "a copy of live.db taken now can still hold them, and the next start rewrites it again",
    );
    return false;
  }
}
