/**
 * The modelers' records (docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 * what designIQ local keeps on this computer of each modeler an open call mounted,
 * under the modeler id the open result names, so that the modeler, mounted again
 * after a chat reload and maybe in the host's other server process, shows what it
 * showed last. Paths and times only, one record per id (domain/modelers.ts). The
 * file-system adapter (adapters/fs/modelers.ts) implements it; only the mcpb kind
 * has one, since only it shows a modeler.
 *
 * A convenience, never a reason to fail a call: no method throws. A record that
 * cannot be read is unknown and is never written over (lookup tells one that cannot
 * be read just now apart), and a write that fails is one log line. An id that is no modeler id (isModelerId) is never joined into a
 * path.
 */
import type { ModelerVia } from "@designiq/contracts/modeler";

import type { ModelerRecord } from "../domain/modelers.ts";

export interface Modelers {
  /** where the records are kept (whereami shows it) */
  readonly dir: string;
  /**
   * A new modeler of `notation` that shows `path` of the folder `root`: its id, its record written
   * before this returns, or undefined when the record cannot be written or would hold what a record
   * never keeps (a control character in the root, a path a modeler does not keep). Prunes old records.
   */
  mint(o: { root: string; notation: string; path: string }): string | undefined;
  /** the record of `id`, read now; undefined when there is none or it cannot be read */
  get(id: string): ModelerRecord | undefined;
  /**
   * get for the modeler's own calls: "busy" when the record could not be read just now (another program holds it
   * on Windows, tried again for about 1.6 s first, or this process has too many files open), which is no reason for
   * the modeler to give up its id; undefined as for get
   */
  lookup(id: string): ModelerRecord | "busy" | undefined;
  /** the record of `id` after its modeler moved to `path`, written; undefined when it is unknown or not written */
  moved(id: string, move: { path: string; via: ModelerVia }): ModelerRecord | undefined;
  /**
   * the `limit` records changed most recently (by their file's mtime), newest first, the unreadable left out;
   * with `keep`, the `limit` most recent of those it keeps, read newest first past the others
   */
  latest(limit: number, keep?: (record: ModelerRecord) => boolean): ModelerRecord[];
  /** how many records the folder holds */
  count(): number;
}
