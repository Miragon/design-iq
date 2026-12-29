/** The teams of a topology while tidy takes them off each other, one after another. */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import { type Rect, Rectangle, RectIndex, type Size } from "@miragon/modeler-operations";
import type { TeamNode, TtDocument } from "@miragon/team-topologies-schema-model";

import { Box } from "./box.ts";
import type { Pair, PairEnds } from "./ends.ts";
import { Seats } from "./seat.ts";
import { type Direction, Sweep } from "./sweep.ts";

/** an interaction that connects two teams, as the file has it */
interface Connection {
  readonly id: string;
  readonly size: Size;
  readonly pair: Pair;
  readonly arrangement: InteractionEnds["arrangement"];
}

export class Separation {
  readonly #teams: ReadonlyMap<string, TeamNode>;
  /** every team where the file has it: it counts until it is separated */
  readonly #waiting = new RectIndex<TeamNode>();
  /** the teams separated so far, where they stay */
  readonly #separated = new RectIndex<TeamNode>();
  readonly #isSeparated = new Set<TeamNode>();
  readonly #interactions = new RectIndex<string>();
  /** the connections of each team, by its id */
  readonly #connections: ReadonlyMap<string, readonly Connection[]>;
  readonly #sweep: Sweep;

  constructor(doc: TtDocument, before: PairEnds) {
    this.#teams = new Map(doc.nodes.map((t) => [t.id, t]));
    for (const t of doc.nodes) this.#waiting.add(Box.of(t), t);
    for (const i of doc.interactions) this.#interactions.add(Box.of(i), i.id);
    this.#connections = Separation.#connectionsOf(doc, before);
    // no slot meets a team it has passed, so there are no more slots than teams, and the free one
    this.#sweep = new Sweep((slot) => this.#separated.all(slot).map((h) => h.rect), doc.nodes.length + 1);
  }

  /** the first of the separated teams that `t` overlaps where it stands, undefined where it overlaps none */
  under(t: TeamNode): TeamNode | undefined {
    return this.#separated.first(Box.of(t))?.value;
  }

  /** `t` moved toward `direction` past every separated team it covers, or undefined where it leaves the bounds */
  wayOff(t: TeamNode, direction: Direction, gap: number): Rect | undefined {
    return this.#sweep.from(Box.of(t), direction, gap)?.rect;
  }

  /**
   * Whether `t` may go from where it stands to a place: it keeps every pair of its
   * own facing there, covers no other interaction it does not cover now and runs
   * into no team it does not overlap now.
   */
  fits(t: TeamNode): (place: Rect) => boolean {
    const now = Box.of(t);
    const overlapped = this.#teamsOver(now, t);
    const connections = this.#connections.get(t.id) ?? [];
    const own = new Set(connections.map((c) => c.id));
    return (place) =>
      [...this.#teamsOver(place, t)].every((team) => overlapped.has(team)) &&
      connections.every((c) => this.#keeps(c, t, place)) &&
      this.#interactions.all(place).every((h) => own.has(h.value) || new Rectangle(now).overlaps(h.rect));
  }

  /** `t` stays where it stands now */
  settle(t: TeamNode): void {
    this.#separated.add(Box.of(t), t);
    this.#isSeparated.add(t);
  }

  #teamsOver(place: Rect, self: TeamNode): ReadonlySet<TeamNode> {
    const waiting = this.#waiting.all(place).filter((h) => !this.#isSeparated.has(h.value));
    const teams = new Set([...this.#separated.all(place), ...waiting].map((h) => h.value));
    teams.delete(self);
    return teams;
  }

  /** whether a connection's two teams, `t` at `place`, face each other as they did, near enough to seat it on both */
  #keeps({ pair, size, arrangement }: Connection, t: TeamNode, place: Rect): boolean {
    const [a, b] = pair.map((id) => (id === t.id ? place : Box.of(this.#teams.get(id)!))) as [Rect, Rect];
    const seat = Seats.between(a, b, size);
    if (seat === undefined || !seat.facing.aFirst || seat.facing.arrangement !== arrangement) return false;
    const box = new Rectangle(seat.box);
    return box.overlaps(a) && box.overlaps(b);
  }

  static #connectionsOf(doc: TtDocument, before: PairEnds): Map<string, Connection[]> {
    const byTeam = new Map<string, Connection[]>();
    for (const { id, size } of doc.interactions) {
      const { between: pair, arrangement } = before.byId.get(id) ?? {};
      if (pair === undefined) continue;
      for (const team of pair) {
        const connections = byTeam.get(team) ?? [];
        connections.push({ id, size, pair, arrangement });
        byTeam.set(team, connections);
      }
    }
    return byTeam;
  }
}
