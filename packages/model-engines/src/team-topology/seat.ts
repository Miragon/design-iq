/**
 * Where an interaction sits, by the rule every modeler-made fixture follows
 * (sample.tt, ride-hailing.tt, online-shop.tt, measured): centred on the middle
 * of the gap between the two teams' facing edges and on the middle of the extent
 * both teams share across it.
 */
import { type Arrangement, type Facing, facing } from "@designiq/notations/team-topology";
import type { Rect, Size } from "@miragon/modeler-operations";

import { Box } from "./box.ts";

/** a team to sit on, where it stands */
export interface StandingTeam {
  readonly id: string;
  readonly box: Rect;
}

/** `why`: what keeps an interaction from its seat; `team`: the third one that lies there */
export type Seat =
  | { readonly ok: true; readonly box: Box }
  | { readonly ok: false; readonly why: "not-facing" | "gap" }
  | { readonly ok: false; readonly why: "between"; readonly team: string };

export class Seats {
  readonly #teamsAt: (rect: Rect) => readonly string[];

  /**
   * `teamsAt`: the teams that can be a party to an interaction where a rect lies
   * (none drawn around another there, as interactionEnds reads it), in the order
   * a third one is named in
   */
  constructor(teamsAt: (rect: Rect) => readonly string[]) {
    this.#teamsAt = teamsAt;
  }

  /**
   * The seat of an interaction of `size` on two teams, `first` the upper or left
   * one: it overlaps those two and no third, and they face each other in that
   * order, the way `arrangement` says where it is given.
   */
  on(first: StandingTeam, second: StandingTeam, size: Size, arrangement?: Arrangement): Seat {
    const seat = Seats.between(first.box, second.box, size);
    if (seat === undefined || !seat.facing.aFirst) return { ok: false, why: "not-facing" };
    if (arrangement !== undefined && seat.facing.arrangement !== arrangement) return { ok: false, why: "not-facing" };
    const teams = this.#teamsAt(seat.box);
    const third = teams.find((t) => t !== first.id && t !== second.id);
    if (third !== undefined) return { ok: false, why: "between", team: third };
    if (!teams.includes(first.id) || !teams.includes(second.id)) return { ok: false, why: "gap" };
    return { ok: true, box: seat.box };
  }

  /** the seat between two boxes, in whole units, whatever lies there; undefined when they do not face each other */
  static between(a: Rect, b: Rect, size: Size): { readonly box: Box; readonly facing: Facing } | undefined {
    const face = facing(a, b);
    if (face === undefined) return undefined;
    const along = (face.gap[0] + face.gap[1]) / 2;
    const across = (face.overlap[0] + face.overlap[1]) / 2;
    const [cx, cy] = face.arrangement === "stacked" ? [across, along] : [along, across];
    const { width, height } = size;
    // the finished difference is rounded, not its parts
    const box = new Box({ x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height });
    return { box, facing: face };
  }
}
