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
 * seconds for a large live.db. Under WAL the rewrite first writes a copy of every page into
 * the WAL, beside live.db: it needs about the size of live.db free on its file system. A
 * volume with less is not rewritten: the boot logs what the rewrite needs and goes on
 * (a VACUUM into a full disk would fail anyway, and leave its WAL holding what was left).
 * Before the rewrite a checkpoint takes the steps' committed pages into live.db, so a
 * VACUUM that fails after all (another process holding live.db, no writable temporary
 * directory for SQLite's copy, a disk that filled up meanwhile) leaves nothing committed
 * in the WAL, and the checkpoint after it truncates the WAL to nothing: the room it took
 * comes back. Either way the credential is out of every table, but its bytes stay in the
 * file, and a session id there still signs in for the rest of its 12 hours. migrate.ts
 * keeps a note of it in live.db, written with the step that took the credential out, so
 * the next boot rewrites the file again, as it does after a boot that died before its
 * rewrite; the note goes once a rewrite succeeded.
 */
import { statfsSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** bytes free for an unprivileged writer on the file system of the directory `dir` */
export type FreeBytes = (dir: string) => number;

const freeBytesOf: FreeBytes = (dir) => {
  const fs = statfsSync(dir);
  return fs.bavail * fs.bsize;
};

/** the room the rewrite takes beside live.db: a copy of every page in the WAL, and a tenth more for its frames */
export function rewriteNeeds(db: DatabaseSync): number {
  const { page_count } = db.prepare("PRAGMA page_count").get() as { page_count: number };
  const { page_size } = db.prepare("PRAGMA page_size").get() as { page_size: number };
  return Math.ceil(page_count * page_size * 1.1);
}

/** the directory live.db is in; undefined for a database without a file */
function directoryOf(db: DatabaseSync): string | undefined {
  const main = (db.prepare("PRAGMA database_list").all() as Array<{ name: string; file: string }>).find(
    (d) => d.name === "main",
  );
  return main?.file ? dirname(main.file) : undefined;
}

function truncateWal(db: DatabaseSync): void {
  const { busy } = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number };
  if (busy !== 0) throw new Error("a reader held the write-ahead log");
}

const mb = (bytes: number): string => `${Math.ceil(bytes / 1024 / 1024)} MB`;

/** rewrite live.db after `what` left the tables; true when no byte of it is left */
export function scrubLiveDb(db: DatabaseSync, what: string, freeBytes: FreeBytes = freeBytesOf): boolean {
  const notRewritten = (why: string): false => {
    console.warn(
      `live.db: ${what} left the tables, but the file could not be rewritten (${why}): ` +
        "a copy of live.db taken now can still hold them, and the next start rewrites it again",
    );
    return false;
  };
  try {
    // the steps' pages into live.db first: after it the WAL holds nothing a failed VACUUM needs kept
    truncateWal(db);
    const dir = directoryOf(db);
    if (dir !== undefined) {
      const needs = rewriteNeeds(db);
      const free = freeBytes(dir);
      if (free < needs) {
        return notRewritten(
          `the rewrite needs ${needs} bytes (${mb(needs)}) free beside live.db in ${dir}, ${free} bytes (${mb(free)}) are; ` +
            "free that much or grow the volume",
        );
      }
    }
  } catch (e) {
    return notRewritten((e as Error).message);
  }
  try {
    db.exec("VACUUM");
    truncateWal(db);
    return true;
  } catch (e) {
    try {
      // what the failed VACUUM wrote into the WAL was never committed: the checkpoint only truncates
      truncateWal(db);
    } catch {
      // the WAL keeps its size until a later checkpoint; the warning below stands for both
    }
    return notRewritten((e as Error).message);
  }
}
