/**
 * Write `text` over the file at `disk` in one step: into a temp file beside it,
 * renamed over it. A file written in place is truncated before it is written: a
 * reader in between (a ws load seeding a room, git, a release, the validator) took
 * the empty or half-written text, and a host killed or a disk full in between left
 * it so (review M7, M18). Now a reader sees the old text or the whole new one. The
 * rename also replaces a symlink swapped in meanwhile instead of writing through
 * it. The temp file's name starts with "." so no room ever maps to it
 * (splitRoom), and `wx` never opens anything already there; it is removed when
 * the write fails. The file keeps its permission bits (git records the executable
 * one); a file not there yet gets 0644.
 */
import { randomUUID } from "node:crypto";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export async function replaceFile(disk: string, text: string): Promise<void> {
  const temp = join(dirname(disk), `.${basename(disk)}.${randomUUID()}.tmp`);
  const mode = await stat(disk).then(
    (s) => s.mode & 0o777,
    () => 0o644,
  );
  try {
    await writeFile(temp, text, { flag: "wx", mode });
    await rename(temp, disk);
  } catch (e) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw e;
  }
}
