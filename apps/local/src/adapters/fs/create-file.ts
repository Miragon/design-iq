/**
 * A new file, written whole or not at all and never over an existing one
 * (create_model, a decision's first test file, init_content_repo's designiq.yml).
 *
 * The text goes into a temp file beside the target (replaceTempName of
 * @designiq/content-core/replace: hidden, a fixed length, in the .gitignore
 * patterns, swept like a replace's), is synced, and is then hard-linked to the
 * target's name, which fails with EEXIST when anything is there. A write that
 * fails (ENOSPC, EDQUOT, EIO) or a crash leaves at most the temp file, never an
 * empty or half-written target that would block the retry. A file system without
 * hard links (FAT, some network shares) gets the target opened with O_EXCL, and a
 * write that fails there removes the half-written target before the error goes on.
 *
 * On Windows FAT and exFAT refuse a hard link with EISDIR, which counts as "no hard
 * links" there too. And a virus scan that holds the new temp file refuses its unlink
 * for a moment: the target would keep a second link, and the path gate refuses a
 * save of a file with two (a rename would split them), so on Windows the unlink is
 * tried again for up to 1 s (held-file.ts). A temp file that stays even so (a scan
 * that held it longer, a crash between the link and the unlink) is removed by the
 * path gate before the next write counts the links (ownTempLinksRemoved).
 */
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { replaceTempName } from "@designiq/content-core/replace";

import { unlinkSyncQuietly } from "./held-file.ts";

/** link() errors of a file system that has no hard links */
const NO_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"]);
/** what Windows' FAT and exFAT give for a hard link */
const NO_LINKS_ON_WINDOWS = "EISDIR";

/** write `text` to a new file opened with `wx`, synced; the half-written file is removed when the write fails */
function writeNew(abs: string, text: string, mode: number): void {
  const fd = openSync(abs, "wx", mode);
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    tryUnlink(abs);
    throw e;
  }
  closeSync(fd);
}

function tryUnlink(abs: string): void {
  try {
    unlinkSync(abs);
  } catch {
    /* gone already */
  }
}

/** the folder synced, so the new name survives a power cut (best effort: not every system syncs a folder) */
function syncFolder(dir: string): void {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* Windows, some network file systems */
  }
}

/**
 * Create `abs` holding `text`; false when something exists at that name already (it is
 * left as it is). `platform` (process.platform by default; tests inject it) decides
 * Windows' EISDIR and the retried unlink of the temp file.
 */
export function createExclusive(
  abs: string,
  text: string,
  mode = 0o644,
  { platform = process.platform }: { readonly platform?: string } = {},
): boolean {
  const dir = dirname(abs);
  const temp = join(dir, replaceTempName(randomUUID()));
  writeNew(temp, text, mode);
  try {
    linkSync(temp, abs);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "EEXIST") return false;
    if (!NO_LINKS.has(code) && !(platform === "win32" && code === NO_LINKS_ON_WINDOWS)) throw e;
    try {
      writeNew(abs, text, mode);
    } catch (again) {
      if ((again as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw again;
    }
  } finally {
    unlinkSyncQuietly(temp, platform);
  }
  syncFolder(dir);
  return true;
}
