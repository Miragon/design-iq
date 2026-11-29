/**
 * In-session document size guard (audit M3 residual). The persist path already
 * refuses to WRITE an oversized room, but a CRDT can't be un-grown: without an
 * ingest-side cap a collaborator could keep inflating the in-memory Y.Doc until
 * the cell OOMs. This guard bounds ingest — updates that would push a document
 * past the cap are rejected BEFORE they are applied (beforeHandleMessage).
 *
 * Cheap by design: it tracks an over-estimate (base size at load + raw bytes of
 * every message since), and only when that estimate crosses the cap does it
 * re-measure precisely via `measure()` (a full Y.encodeStateAsUpdate — the same
 * cost the store path pays anyway). Sync-protocol chatter counted into `pending`
 * only makes the estimate MORE conservative, never lets an oversized doc slip by.
 *
 * Measures are rate-limited per doc (`measureCooldownMs`): a full encode of an
 * 8 MB doc blocks the event loop ~10 ms, so an attacker parked just under the
 * cap must not be able to force one per message (CPU amplification). Within the
 * cooldown an over-the-cap ESTIMATE rejects conservatively — a legitimate client
 * caught by that reconnects a second later, after the cooldown, and the exact
 * re-measure re-anchors. The estimate can overshoot the true size by at most one
 * store-debounce window of in-flight bytes (admit runs before apply, the store
 * encode may miss the last messages) — the cap is "≈max", non-compounding.
 */
/** the share of the cap a room's own history must fill for a change refused at the cap
 *  to renew its lineage (blocked): below it, the change is what is large */
export const RENEW_AT_SHARE = 0.9;

export class DocSizeGuard {
  private readonly max: number;
  private readonly measureCooldownMs: number;
  private readonly sizes = new Map<string, { base: number; pending: number; measuredAt: number }>();
  /** the rooms whose next load renews their lineage (blocked), kept over the unload */
  private readonly renewals = new Set<string>();

  constructor(maxBytes: number, measureCooldownMs = 5_000) {
    this.max = maxBytes;
    this.measureCooldownMs = measureCooldownMs;
  }

  /** record a document's size when it is loaded (restored blob / seeded file) */
  load(name: string, baseBytes: number): void {
    this.sizes.set(name, { base: baseBytes, pending: 0, measuredAt: 0 });
  }

  /** re-anchor on the exact size the store path just encoded (free precision) */
  stored(name: string, baseBytes: number): void {
    const s = this.sizes.get(name);
    this.sizes.set(name, { base: baseBytes, pending: 0, measuredAt: s?.measuredAt ?? 0 });
  }

  /** forget an unloaded document (afterUnloadDocument) — the map must not grow */
  drop(name: string): void {
    this.sizes.delete(name);
  }

  /**
   * Admit or reject an incoming update. `measure` returns the document's exact
   * encoded size; it is only called when the running estimate crosses the cap
   * AND the per-doc cooldown has elapsed. false = the update must NOT be
   * applied (the doc would exceed the cap).
   */
  admit(name: string, updateBytes: number, measure: () => number, now: number = Date.now()): boolean {
    const s = this.sizes.get(name) ?? { base: 0, pending: 0, measuredAt: 0 };
    this.sizes.set(name, s);
    if (s.base + s.pending + updateBytes <= this.max) {
      s.pending += updateBytes;
      return true;
    }
    // estimate crossed the cap — re-anchor on the exact size before deciding,
    // unless a measure just ran (cooldown): then reject on the estimate alone
    if (now - s.measuredAt < this.measureCooldownMs) return false;
    s.base = measure();
    s.measuredAt = now;
    s.pending = 0;
    if (s.base + updateBytes > this.max) return false; // rejected — doc unchanged
    s.pending = updateBytes;
    return true;
  }

  /**
   * Admit or refuse a change of a direct connection (a REST or MCP write: no ws
   * message, so beforeHandleMessage never sees it, review M38). `bound` is at least
   * what the change adds to the document's encoded size (Infinity: not known). While
   * the estimate plus the bound stays under the cap the change is admitted on it; past
   * it, `sizeWith` (the exact size the document would have with the change) decides
   * and re-anchors the estimate. No cooldown: a write is no stream of messages, and its
   * refusal is final (413). A room the guard does not track is measured. false = the
   * change must NOT be applied.
   */
  admitChange(name: string, bound: number, sizeWith: () => number): boolean {
    const s = this.sizes.get(name);
    if (s && s.base + s.pending + bound <= this.max) {
      s.pending += bound;
      return true;
    }
    const size = sizeWith();
    if (size > this.max) return false;
    this.sizes.set(name, { base: size, pending: 0, measuredAt: s?.measuredAt ?? 0 });
    return true;
  }

  /**
   * The cap refused a change in `name` (a ws edit, a REST or MCP write), and the room is
   * `size` bytes now. When its own history fills RENEW_AT_SHARE of the cap or more, no
   * edit gets in any more: its next load renews the lineage (collab.ts renewLineage),
   * and true says so. A lineage below that is resumed at its load as it is (review M38).
   */
  blocked(name: string, size: number): boolean {
    if (size < this.max * RENEW_AT_SHARE) return false;
    this.renewals.add(name);
    return true;
  }

  /** whether the cap blocked `name` since its last load (blocked): asked once, at its load */
  renewsAtLoad(name: string): boolean {
    return this.renewals.delete(name);
  }

  /** current tracked rooms (introspection/tests) */
  get tracked(): number {
    return this.sizes.size;
  }
}
