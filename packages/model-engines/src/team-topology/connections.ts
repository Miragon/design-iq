/**
 * The two teams each interaction of a batch connects: as the topology had them, or
 * as a connect of the batch named them.
 *
 * The topology's are read when they are first needed, on the topology as it is by
 * then: an interaction an op removed earlier holds no pair any more, so what it
 * overlapped may be read otherwise. They are read before a team goes (`on`), so no
 * removal of a team changes them.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";

import { type Pair, PairEnds } from "./ends.ts";
import type { Connection } from "./kept-pairs.ts";
import { ListsByKey } from "./lists-by-key.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class Connections {
  readonly #draft: TopologyDraft;
  #before: ReadonlyMap<string, InteractionEnds> | undefined;
  /** the interactions the topology had on each team */
  #onTeam: ListsByKey<string> | undefined;
  /** the teams the batch's connects named, by the interaction */
  readonly #made = new Map<string, Pair>();

  constructor(draft: TopologyDraft) {
    this.#draft = draft;
  }

  /** the ends of the interactions the topology had, without what the batch added */
  get before(): ReadonlyMap<string, InteractionEnds> {
    this.#before ??= new PairEnds(this.#draft.doc, this.#draft.fresh).byId;
    return this.#before;
  }

  made(interaction: string, pair: Pair): void {
    this.#made.set(interaction, pair);
  }

  forget(interaction: string): void {
    this.#made.delete(interaction);
  }

  /** the interactions of the topology on a team, by id */
  on(team: string): string[] {
    this.#onTeam ??= this.#readOnTeams();
    const ids = new Set(this.#onTeam.of(team));
    for (const [id, pair] of this.#made) if (pair.includes(team)) ids.add(id);
    return [...ids].filter((id) => this.#draft.elements.has(id)).sort();
  }

  /** the interaction on a pair, if any: the first by id of those the topology had, else the first the batch connected */
  between(a: string, b: string): Connection | undefined {
    const key = PairEnds.keyOf(a, b);
    const isThere = (id: string, pair: Pair): boolean =>
      this.#draft.elements.has(id) && PairEnds.keyOf(...pair) === key;
    let had: Connection | undefined;
    for (const [id, { between: pair }] of this.before) {
      if (pair !== undefined && isThere(id, pair) && (had === undefined || id < had.id)) had = { id, pair };
    }
    if (had !== undefined) return had;
    for (const [id, pair] of this.#made) if (isThere(id, pair)) return { id, pair };
    return undefined;
  }

  #readOnTeams(): ListsByKey<string> {
    const onTeam = new ListsByKey<string>();
    for (const [id, { between }] of this.before) for (const team of between ?? []) onTeam.add(team, id);
    return onTeam;
  }
}
