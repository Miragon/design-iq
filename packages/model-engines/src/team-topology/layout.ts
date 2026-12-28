/**
 * What the layout modes of a Team Topology keep (docs/local-designiq-phase-2.md,
 * 3.5), which `layout_model` runs: `repair` (repair.ts), `tidy` (tidy.ts) and
 * `redraw` (redraw.ts).
 *
 * - No mode resizes a team but a platform redraw widens.
 * - After each one every interaction connects the teams it connected, in the
 *   same order, or the mode refuses `pair-broken` naming the first it would part
 *   (parted.ts).
 * - `tidy` and `redraw` refuse a topology in which a team is drawn around others
 *   (`grouping`, grouping.ts): both would take the inner teams out.
 * - No mode puts an element outside the engine's bounds (bounds.ts): it refuses
 *   `no-room` instead.
 */

/** the lines of a mode for its report */
export interface LayoutResult {
  readonly format: readonly string[];
  readonly notes: readonly string[];
}
