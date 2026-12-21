/**
 * The view a notation's reading derives from its graph, and the stats prose its summary line is
 * written in (ADR 0011, S1: the reading kit). @designiq/notations/derive re-exports the view and
 * writes its other notations' summaries with `counted`. Pure and browser-safe (the SPA loads it
 * eagerly through derive.ts): imports nothing.
 */

/**
 * The common core every notation's derived view shares: what listings and
 * generic tools consume. The rich, notation-typed payload (DerivedProcess,
 * DerivedDecision, …) rides in `detail` for consumers that know the notation.
 */
export interface DerivedView {
  notation: string;
  /**
   * the model's own title (pool name, definitions name, …); null when the
   *  file carries none (the file stem is the id the caller already has)
   */
  name: string | null;
  /** one deterministic sentence for humans and agents */
  summary: string;
  /** listing badges and counts, e.g. { steps: 7, gateways: 2 } */
  stats: Record<string, number>;
  detail?: unknown;
}

/** "3 steps, 1 gateway": deterministic stats prose for the summary line */
export const counted = (stats: Record<string, number>): string =>
  Object.entries(stats)
    .map(([k, v]) => `${v} ${v === 1 ? k.replace(/ies$/, "y").replace(/s$/, "") : k}`)
    .join(", ");
