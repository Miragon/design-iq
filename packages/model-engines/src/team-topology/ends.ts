/**
 * The teams each interaction of a topology connects. The file names none:
 * interactionEnds reads them from where an interaction sits (seated on two teams,
 * in the corridor between two, or unresolved). With it come the engine's few
 * imports of designIQ, all of @designiq/notations/team-topology: ADR 0011's S1
 * moves that module into @miragon/team-topologies-schema-model first (decision
 * 6), and until then it is the named exception of the fence that keeps the
 * engines free of designIQ (pnpm arch: suite-set-imports-nothing-of-designiq).
 */
import { type InteractionEnds, interactionEnds } from "@designiq/notations/team-topology";
import type { TtDocument } from "@miragon/team-topologies-schema-model";

/** the two teams an interaction connects, the upper or left one first */
export type Pair = readonly [string, string];

export class PairEnds {
  /** the ends of every interaction with a string id, in the file's order */
  readonly byId: ReadonlyMap<string, InteractionEnds>;

  /** `without`: the elements a batch added and has not placed yet, which have no place to read from */
  constructor(doc: TtDocument, without: ReadonlySet<string> = new Set()) {
    const placed =
      without.size === 0
        ? doc
        : {
            ...doc,
            nodes: doc.nodes.filter((t) => !without.has(t.id)),
            interactions: doc.interactions.filter((i) => !without.has(i.id)),
          };
    const byId = new Map<string, InteractionEnds>();
    for (const ends of interactionEnds(placed)) if (ends.id !== undefined) byId.set(ends.id, ends);
    this.byId = byId;
  }

  /** whether two ends name the same teams in the same order, or neither names a pair */
  static same(a: InteractionEnds | undefined, b: InteractionEnds | undefined): boolean {
    return a?.between?.[0] === b?.between?.[0] && a?.between?.[1] === b?.between?.[1];
  }

  /** two teams as a key, whatever their order */
  static keyOf(a: string, b: string): string {
    return JSON.stringify(a < b ? [a, b] : [b, a]);
  }
}
