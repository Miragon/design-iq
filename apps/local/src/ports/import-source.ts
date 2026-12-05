/**
 * The source side of import_model (docs/local-designiq-design.md#import): a file
 * anywhere on this computer, named by an absolute path, read once and never
 * written. The file-system adapter (adapters/fs/import-source.ts) implements it;
 * application/import.ts gets it injected and decides, from what it answers, what
 * is refused and in which words.
 *
 * Nothing here blocks: what a path names is told by stat alone, and a file is
 * opened without waiting for a writer (a named pipe answers at once), its open
 * descriptor checked to be a regular file and the very file the look at the path
 * saw (`id`: another process may rename a file over the path or re-point a link
 * in between), and at most the size cap read from it.
 * No method throws for a refused or missing file: that is data.
 */

/** what a path names */
export type SourceKind = "file" | "folder" | "fifo" | "device" | "socket" | "other";

/** what stat tells of a path, nothing opened and nothing read */
export type SourceEntry =
  | {
      readonly found: false;
      /** the errno of the stat (ENOENT, EACCES, ...) */
      readonly errno: string;
    }
  | {
      readonly found: true;
      readonly kind: SourceKind;
      /** the real path (symlinks resolved, the disk's own spelling) */
      readonly real: string;
      /** its size in bytes (a regular file's) */
      readonly size: number;
      /**
       * The file's identity (device and inode) as the real path's own entry has
       * it, a link there not followed: the file whose name was checked. `read`
       * reads only that file.
       */
      readonly id: string;
      /** how many names the file has: with more than one (a hard link) it may be a model under another name */
      readonly links: number;
    };

/** a regular file's bytes, or why they were not read */
export type SourceBytes =
  | { readonly ok: true; readonly bytes: Uint8Array }
  /** the open descriptor is no regular file (the path changed after the stat) */
  | { readonly ok: false; readonly reason: "not-a-file"; readonly kind: SourceKind }
  /** the open descriptor is another file than `inspect` saw: the path was changed in between */
  | { readonly ok: false; readonly reason: "changed" }
  /** larger than the size cap: no more than the cap and one byte was read */
  | { readonly ok: false; readonly reason: "too-large"; readonly size: number }
  /** the open or the read failed */
  | { readonly ok: false; readonly reason: "unreadable"; readonly errno: string };

export interface ImportSource {
  /** the size cap of a source in bytes (MAX_DOC_BYTES, the save path's own) */
  readonly maxBytes: number;
  /** the file system compares names without regard to letter case (macOS, Windows) */
  readonly caseInsensitive: boolean;
  /** what `path` (absolute) names: stat only, never an open */
  inspect(path: string): SourceEntry;
  /** the real path of an existing file or folder; undefined when it cannot be resolved */
  canonical(path: string): string | undefined;
  /**
   * The bytes of the regular file at `path`: opened without waiting, the open
   * descriptor stat'ed (a regular file only, and the file `id` names: inspect's
   * `id` of the path), at most `maxBytes` read from it.
   */
  read(path: string, id: string): SourceBytes;
}
