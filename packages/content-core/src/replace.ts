/**
 * Write `text` over the file at `disk` in one step: into a temp file beside it,
 * renamed over it. A file written in place is truncated before it is written: a
 * reader in between (a ws load seeding a room, git, a release, the validator) took
 * the empty or half-written text, and a host killed or a disk full in between left
 * it so (review M7, M18). Now a reader sees the old text or the whole new one. The
 * rename also replaces a symlink swapped in meanwhile instead of writing through
 * it. The temp file's name (replaceTempName, below) starts with "." so no room ever
 * maps to it (splitRoom), has a fixed length so a model of any name can be
 * replaced, and is recognisable, so a leftover of a host killed in between is
 * removed and never listed as a change; `wx` never opens anything already there,
 * and the temp file is removed when the write fails. The file keeps its
 * permission bits (git records the executable one); a file not there yet gets
 * 0644.
 */
import { randomUUID } from "node:crypto";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function replaceFile(disk: string, text: string): Promise<void> {
  const temp = join(dirname(disk), replaceTempName(randomUUID()));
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

/*
 * The name of the temp file replaceFile (above) writes beside a file before it
 * renames it over that file.
 *
 * Fixed length: `.designiq-<uuid>.tmp` is 50 bytes whatever the file is called.
 * A name built from the file's own (`.<basename>.<uuid>.tmp`, 42 bytes more than
 * the basename) went past the 255-byte limit of a file name for a model named
 * 214 bytes or more, and every write-through of that model failed with
 * ENAMETOOLONG although the model itself had been created without trouble.
 *
 * Recognisable: a host killed between the write and the rename leaves the temp
 * file behind in the models folder. The workspace removes such leftovers when it
 * is first ensured (the Live Host's repos/workspaces.ts), and the change lists (the
 * overview, the release pool, "Load latest") never show one, so nobody can release it.
 * The older name, `.<basename>.<uuid>.tmp`, is recognised too: a leftover of the
 * board repair that used it goes the same way.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** a temp file of replaceFile, by its basename: today's name or the older one */
const TEMP_NAME = new RegExp(`^\\.(?:designiq-|.+\\.)${UUID}\\.tmp$`);

/** the temp file name for one write (`uuid`: a fresh crypto.randomUUID()) */
export function replaceTempName(uuid: string): string {
  return `.designiq-${uuid}.tmp`;
}

/** whether the last segment of `path` (`/`-separated, a repo path or a basename)
 *  names a temp file of replaceFile */
export function isReplaceTemp(path: string): boolean {
  return TEMP_NAME.test(path.slice(path.lastIndexOf("/") + 1));
}
