/**
 * Room migrations (#208) — the bookkeeping that lets a rename move an OPEN
 * model to a new file. Rooms are keyed by path, so a renamed document needs a
 * new room; the old one is closed for good:
 *
 *   retire(room)   the old room never writes through or persists again — its
 *                  debounced store (and the store Hocuspocus runs on unload)
 *                  would otherwise recreate the old file / lineage row
 *   hold(rooms)    loads of the NEW rooms wait until the rename has written
 *                  file + lineage — the notice sends the editors there at once,
 *                  and a reconnect must not seed from a file that is not yet
 *                  in place (a second, divergent CRDT history)
 *
 * The collab hooks consult it (isRetired, settled) and clean up on unload
 * (forget); server.ts retires a loaded room through retireRoom. A REST or MCP
 * write that reaches a retired room's document refuses (application/content.ts):
 * its state already went to the new room, the deleted file or the reset, and a
 * change applied now would be in none of them. In-memory on purpose: a restart
 * unloads every room anyway.
 */
import { parseMovedNotice } from "@designiq/contracts/live";
import * as Y from "yjs";

export class RoomMigrations {
  /** each retired room, with the path its model moved to (undefined: deleted or reset) */
  private readonly retired = new Map<string, string | undefined>();
  private readonly holds = new Map<string, Promise<void>>();

  /** the room's document must never persist again; `to`: the path its model moved to */
  retire(room: string, to?: string): void {
    this.retired.set(room, to);
  }

  isRetired(room: string): boolean {
    return this.retired.has(room);
  }

  /** where a retired room's model moved to: undefined when it is not retired, or was
   *  deleted or reset rather than moved */
  movedTo(room: string): string | undefined {
    return this.retired.get(room);
  }

  /** the retired room unloaded — a file created at its path later is a new room */
  forget(room: string): void {
    this.retired.delete(room);
  }

  /** block loads of `rooms` until the returned release() runs (idempotent) */
  hold(rooms: string[]): () => void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (const room of rooms) this.holds.set(room, held);
    return () => {
      release();
      for (const room of rooms) if (this.holds.get(room) === held) this.holds.delete(room);
    };
  }

  /** resolves once no migration holds the room */
  async settled(room: string): Promise<void> {
    await this.holds.get(room);
  }

  /** per room, the stores that wait for the checkout (collab.ts writeThrough) */
  private readonly checkouts = new Map<string, number>();

  /** a store of `room` waits for the checkout until the returned done() runs */
  awaitCheckout(room: string): () => void {
    this.checkouts.set(room, (this.checkouts.get(room) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.checkouts.get(room) ?? 1) - 1;
      if (left > 0) this.checkouts.set(room, left);
      else this.checkouts.delete(room);
    };
  }

  /**
   * Whether a store of `room` waits for the checkout now. It waits behind whatever
   * the repository's chain runs (WorkspaceManager.withRepo), a rename, a move or a
   * delete included, so a retire there must not wait for it: neither would ever go
   * on. Such a store writes nothing once it finds its room retired (collab.ts).
   */
  awaitsCheckout(room: string): boolean {
    return this.checkouts.has(room);
  }
}

/** the surface of a loaded Hocuspocus document a retire uses (Hocuspocus' Document) */
export interface RetiringDocument extends Y.Doc {
  getConnectionsCount(): number;
  broadcastStateless(payload: string): void;
  /** held while a store of the document runs (onStoreDocument and what follows it) */
  saveMutex: { isLocked(): boolean; waitForUnlock(): Promise<void> };
}

/** the surface of Hocuspocus a retire uses */
export interface RetiringHost<D extends RetiringDocument> {
  documents: Map<string, D>;
  closeConnections(room?: string): void;
  unloadDocument(document: D): Promise<unknown>;
}

/**
 * Retire a LOADED room (RenameDeps.rooms.retire, server.ts): its peers are told
 * where the document went (`notice`; a deleted file's room has none), their
 * connections close, so no edit lands any more, and its state is taken, all in
 * one go from the notice to the snapshot, so nothing slips between. Undefined
 * when the room is not loaded.
 *
 * The state is handed back once no store of the room is still on its way. A
 * store that began before the retire (its write-through waits for the checkout,
 * the file system) wrote its file AFTER the caller had moved, deleted or reset
 * it: a rename or a move left the old file behind beside the new one, a delete
 * brought the deleted file back. No store begins after the retire (collab.ts
 * onStoreDocument asks isRetired first), so the one that runs is the last. A store
 * that still waits for the checkout is not waited for: a rename, a move or a delete
 * retires in the repository's chain, which that store waits for, and it writes
 * nothing once it finds the room retired (collab.ts writeThrough).
 * `forget`: what the store health knows of the room goes, its state moves on
 * with the caller (a store that failed meanwhile included).
 */
export async function retireRoom<D extends RetiringDocument>(
  host: RetiringHost<D>,
  migrations: Pick<RoomMigrations, "retire"> & Partial<Pick<RoomMigrations, "awaitsCheckout">>,
  room: string,
  notice?: string,
  forget?: (room: string) => void,
): Promise<Uint8Array | undefined> {
  const doc = host.documents.get(room);
  if (!doc) return undefined;
  migrations.retire(room, notice === undefined ? undefined : parseMovedNotice(notice)?.to);
  forget?.(room);
  const unattended = doc.getConnectionsCount() === 0;
  if (notice !== undefined) doc.broadcastStateless(notice);
  host.closeConnections(room);
  const state = Y.encodeStateAsUpdate(doc);
  if (doc.saveMutex.isLocked() && migrations.awaitsCheckout?.(room) !== true) {
    await doc.saveMutex.waitForUnlock();
    forget?.(room);
  }
  // a room nobody is connected to (kept loaded while its store failed) has
  // no disconnect left to unload it
  if (unattended) void host.unloadDocument(doc);
  return state;
}

/** the surface of Hocuspocus a store of a loaded room goes through (storePending) */
export interface StoringHost<D extends Pick<RetiringDocument, "saveMutex">> {
  documents: Map<string, D>;
  /** Hocuspocus' store debounce: a store waits there under `onStoreDocument-<room>` */
  debouncer: { isDebounced(id: string): boolean };
}

/**
 * A loaded room's store that waits in Hocuspocus' debounce runs now (`store`:
 * server.ts storeAgain), and one under way is waited for: what the room took in
 * the last seconds is in its file then. "Load latest" asks first (sync.ts
 * flushStores): its list of what the reset discards is read from the checkout,
 * and an edit still in the debounce (a board's model edited, then Done, a moment
 * before) was in no file yet, so it was discarded without being named.
 */
export async function storePending<D extends Pick<RetiringDocument, "saveMutex">>(
  host: StoringHost<D>,
  room: string,
  store: (room: string) => Promise<unknown>,
): Promise<void> {
  const doc = host.documents.get(room);
  if (!doc) return;
  if (host.debouncer.isDebounced(`onStoreDocument-${room}`)) await store(room);
  else if (doc.saveMutex.isLocked()) await doc.saveMutex.waitForUnlock();
}
