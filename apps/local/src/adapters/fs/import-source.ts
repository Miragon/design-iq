/**
 * The source of import_model on disk (ports/import-source.ts): stat for what a
 * path names, and a read that cannot block. A named pipe opened for reading waits
 * for a writer, so the file is opened with O_NONBLOCK where the platform has it
 * (a pipe then opens at once), the open descriptor is fstat'ed, and at most the
 * size cap and one byte are read from that descriptor: a file larger than the cap
 * is never read whole. Windows has no named pipes in the file system and no
 * O_NONBLOCK; its devices (NUL, CON) are refused by the stat and the fstat alike.
 *
 * The file read is the file that was checked: another process may rename a file
 * over the path or re-point a link between the look and the read. `inspect` takes
 * the identity (device and inode) of the real path's own entry, lstat'ed so a link
 * put there after the realpath is not followed, and the read refuses a descriptor
 * whose fstat names another file. So the bytes read are those of the file whose
 * names (the path as given, the real path) the caller checked, or none.
 */
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type Stats,
  statSync,
} from "node:fs";

import type { ImportSource, SourceBytes, SourceEntry, SourceKind } from "../../ports/import-source.ts";
import { MAX_DOC_BYTES } from "./store.ts";

export interface ImportSourceOptions {
  /** the size cap in bytes; MAX_DOC_BYTES by default */
  readonly maxBytes?: number;
  /** the file system compares names without case: the server says so for macOS and Windows */
  readonly caseInsensitive?: boolean;
}

/** what a stat says a path is */
function kindOf(stats: Stats | BigIntStats): SourceKind {
  if (stats.isFile()) return "file";
  if (stats.isDirectory()) return "folder";
  if (stats.isFIFO()) return "fifo";
  if (stats.isCharacterDevice() || stats.isBlockDevice()) return "device";
  if (stats.isSocket()) return "socket";
  return "other";
}

/** a file's identity: the device and the inode (on Windows the volume's serial number and the file index) */
const idOf = (stats: BigIntStats): string => `${stats.dev}:${stats.ino}`;

const errnoOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "EIO";
};

/** an open for reading that never waits for a pipe's writer */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

export function fsImportSource(options: ImportSourceOptions = {}): ImportSource {
  const maxBytes = options.maxBytes ?? MAX_DOC_BYTES;
  return {
    maxBytes,
    caseInsensitive: options.caseInsensitive ?? false,
    inspect(path: string): SourceEntry {
      let stats: BigIntStats;
      let real: string;
      let own: BigIntStats;
      try {
        stats = statSync(path, { bigint: true });
        real = realpathSync.native(path);
        // the real path's own entry: a link put there since the realpath names itself, never the file it leads to
        own = lstatSync(real, { bigint: true });
      } catch (e) {
        return { found: false, errno: errnoOf(e) };
      }
      return {
        found: true,
        kind: kindOf(stats),
        real,
        size: Number(stats.size),
        id: idOf(own),
        links: Number(own.nlink),
      };
    },
    canonical(path: string): string | undefined {
      try {
        return realpathSync.native(path);
      } catch {
        return undefined;
      }
    },
    read(path: string, id: string): SourceBytes {
      let fd: number;
      try {
        fd = openSync(path, OPEN_FLAGS);
      } catch (e) {
        return { ok: false, reason: "unreadable", errno: errnoOf(e) };
      }
      try {
        const stats = fstatSync(fd, { bigint: true });
        const kind = kindOf(stats);
        if (kind !== "file") return { ok: false, reason: "not-a-file", kind };
        // another file than the one inspect saw: renamed over the path, or a link re-pointed since
        if (idOf(stats) !== id) return { ok: false, reason: "changed" };
        if (stats.size > BigInt(maxBytes)) return { ok: false, reason: "too-large", size: Number(stats.size) };
        // up to the cap and one byte: a file that grew past the cap since the fstat is refused, never read whole
        const buffer = Buffer.allocUnsafe(maxBytes + 1);
        let length = 0;
        while (length < buffer.length) {
          const n = readSync(fd, buffer, length, buffer.length - length, null);
          if (n === 0) break;
          length += n;
        }
        if (length > maxBytes) return { ok: false, reason: "too-large", size: length };
        return { ok: true, bytes: Uint8Array.prototype.slice.call(buffer, 0, length) };
      } catch (e) {
        return { ok: false, reason: "unreadable", errno: errnoOf(e) };
      } finally {
        closeSync(fd);
      }
    },
  };
}
