/**
 * Which rooms the Live Host could not store, and why: live.db refused the lineage
 * (a full or read-only disk), the file refused the write-through (a permission, a
 * full disk), or the document grew past LIVE_MAX_DOC_BYTES. Hocuspocus catches a
 * failed store, logs it and keeps the document in memory; nothing else heard of
 * it, so a REST or MCP save answered 200 for a change that was gone at the next
 * restart, and /healthz said ok (review H14, M4). Now a save asks here after its
 * store (content.ts) and answers 503, and /healthz reports the rooms.
 */
export interface StoreFailure {
  reason: string;
  /** epoch ms of the first failure since the room last stored */
  since: number;
}

export class StoreHealth {
  private readonly failing = new Map<string, StoreFailure>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  failed(room: string, reason: string): void {
    const known = this.failing.get(room);
    this.failing.set(room, { reason, since: known?.since ?? this.now() });
  }

  stored(room: string): void {
    this.failing.delete(room);
  }

  /** why the room's last store failed; undefined when it stored */
  problem(room: string): string | undefined {
    return this.failing.get(room)?.reason;
  }

  /** the rooms whose last store failed, for /healthz */
  failures(): Array<{ room: string } & StoreFailure> {
    return [...this.failing].map(([room, failure]) => ({ room, ...failure }));
  }
}
