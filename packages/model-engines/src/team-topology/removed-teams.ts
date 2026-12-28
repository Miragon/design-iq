/**
 * The teams a batch removed. Without them every other interaction has to connect
 * the teams it connected: one that overlapped such a team as a third, or lay in a
 * gap it closed, would connect a pair it did not.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import { cut } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { Connections } from "./connections.ts";
import { PairEnds } from "./ends.ts";
import { MODELER } from "./modeler.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class RemovedTeams {
  /** each with the op that removed it */
  readonly #teams = new Map<string, BatchOp>();

  add(team: string, op: BatchOp): void {
    this.#teams.set(team, op);
  }

  /** refuses the first interaction by id that would connect other teams, on the remove of the team that held it */
  check(draft: TopologyDraft, connections: Connections): void {
    if (this.#teams.size === 0) return;
    const now = new PairEnds(draft.doc, draft.fresh).byId;
    const [id] = [...connections.before]
      .filter(([id, was]) => draft.elements.has(id) && !PairEnds.same(was, now.get(id)))
      .map(([id]) => id)
      .sort();
    if (id !== undefined) this.#refuse(connections.before.get(id)!, id, now.get(id));
  }

  #refuse(was: InteractionEnds, id: string, is: InteractionEnds | undefined): never {
    const held = [...was.overlaps, ...(was.between ?? [])].find((team) => this.#teams.has(team));
    const team = held ?? [...this.#teams.keys()].at(-1)!;
    const would = is?.between ? `connect ${cut(is.between[0])} and ${cut(is.between[1])}` : "connect no pair of teams";
    const had = was.between ? `, not ${cut(was.between[0])} and ${cut(was.between[1])}` : ", which it did not connect";
    const what =
      `without ${cut(team)}, ${cut(id)} would ${would}${had}; remove ${cut(id)} too, or a person places it in ` +
      MODELER;
    throw this.#teams.get(team)!.refusal("pair-broken", what, "model", { ids: [id, team, ...(is?.between ?? [])] });
  }
}
