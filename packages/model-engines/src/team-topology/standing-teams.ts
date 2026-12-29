/** The teams of a topology where they stand, to seat its interactions on again. */
import { type InteractionEnds, partiesAmong } from "@designiq/notations/team-topology";
import { cut, RectIndex } from "@miragon/modeler-operations";
import type { TeamNode } from "@miragon/team-topologies-schema-model";

import { Box } from "./box.ts";
import type { InteractionShape } from "./draft.ts";
import type { Pair } from "./ends.ts";
import { type Seat, Seats, type StandingTeam } from "./seat.ts";

/** `line`: what a mode says of an interaction it seated, undefined where that sat on its seat already */
type Reseated = { readonly ok: true; readonly line: string | undefined } | Exclude<Seat, { readonly ok: true }>;

export class StandingTeams {
  readonly #boxes: ReadonlyMap<string, Box>;
  readonly #seats: Seats;

  constructor(teams: readonly TeamNode[]) {
    this.#boxes = new Map(teams.map((t) => [t.id, Box.of(t)]));
    const index = new RectIndex<StandingTeam>();
    for (const [id, box] of this.#boxes) index.add(box, { id, box });
    // in the file's order, in which repair's note names the team in the way; the placement pass goes by id
    this.#seats = new Seats((rect) => partiesAmong(index.all(rect).map((hit) => hit.value)).map((team) => team.id));
  }

  /** seats `i` on the pair it connected, facing the way it did; where it has no seat there it stays, and why */
  reseat(i: InteractionShape, [a, b]: Pair, arrangement: InteractionEnds["arrangement"]): Reseated {
    const seat = this.#seats.on(this.#standing(a), this.#standing(b), i.size, arrangement);
    if (!seat.ok) return seat;
    const { x, y } = seat.box;
    if (x === i.position.x && y === i.position.y) return { ok: true, line: undefined };
    i.position = { x, y };
    return { ok: true, line: `re-seated ${cut(i.id)} on ${cut(a)} and ${cut(b)}` };
  }

  #standing(id: string): StandingTeam {
    return { id, box: this.#boxes.get(id)! };
  }
}
