/**
 * live.db, opened the way the Live Host and its tools share it (review H19, M34):
 * write-ahead logging, so a reader (a backup's VACUUM INTO, an operator's query)
 * never blocks the host's writes and a writer never blocks the reader; a short
 * busy timeout, so a moment of contention waits instead of failing the store at
 * once (node:sqlite is synchronous: a long wait would stall every socket);
 * synchronous=NORMAL, which is durable across a process crash under WAL.
 */
import { DatabaseSync } from "node:sqlite";

export const BUSY_TIMEOUT_MS = 1000;

export function openLiveDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  return db;
}
