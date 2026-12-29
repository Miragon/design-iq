/**
 * How a Team Topology is arranged (docs/local-designiq-phase-2.md, 4.4). Two or
 * more stream-aligned teams at one y are columns (sample.tt: side by side, each
 * over the platform), at one x lanes (ride-hailing.tt: stacked, only the lowest
 * over the platform). A topology with neither gets columns (decision E17 (a)): in
 * columns every stream-aligned team can sit over a platform that is wide enough.
 *
 * The gaps are those the fixtures keep; a platform 54 below the stream-aligned
 * teams lets an x-as-a-service glyph, 78 high, reach 12 into each. A new column
 * or lane keeps the gap the last two keep, and so does a stream-aligned team a
 * hint or a move puts along the arrangement (`along`), measured on the teams it
 * does not move.
 */
import type { TeamNode } from "@miragon/team-topologies-schema-model";

import { Box } from "./box.ts";
import { ById } from "./by-id.ts";

/** the gap between two columns, between two lanes, beside the stream-aligned teams, and above a platform */
export const COLUMN_GAP = 80;
export const LANE_GAP = 30;
export const SIDE_GAP = 60;
export const STACK_GAP = 54;
/** the gap of a note beside its target, and of whatever a push moves out of the way */
export const NOTE_GAP = 40;
/** where the first stream-aligned team of a topology goes */
export const ORIGIN = { x: 240, y: 200 } as const;

export type Orientation = "columns" | "lanes";

/** the gap of an arrangement whose teams keep none */
const DEFAULT_GAP: Readonly<Record<Orientation, number>> = { columns: COLUMN_GAP, lanes: LANE_GAP };

export class TeamArrangement {
  readonly orientation: Orientation;
  /** the stream-aligned teams the arrangement continues, in its order (left to right, or top to bottom) */
  readonly members: readonly TeamNode[];
  /** the gap between two of them */
  readonly gap: number;

  private constructor(orientation: Orientation, members: readonly TeamNode[], gap: number) {
    this.orientation = orientation;
    this.members = members;
    this.gap = gap;
  }

  /**
   * The arrangement of the stream-aligned teams among `teams`: columns where two
   * or more share a y (at least as many as share an x), lanes where two or more
   * share an x, else columns (E17 (a)) continued from the rightmost one.
   */
  static of(teams: readonly TeamNode[]): TeamArrangement {
    const streams = [...new ById(teams.filter((t) => t.type === "stream-aligned"))];
    const row = TeamArrangement.#largestGroup(streams, (t) => Math.round(t.position.y));
    const lane = TeamArrangement.#largestGroup(streams, (t) => Math.round(t.position.x));
    if (row.length >= 2 && row.length >= lane.length) return TeamArrangement.#standing("columns", row);
    if (lane.length >= 2) return TeamArrangement.#standing("lanes", lane);
    const rightmost = streams.sort((a, b) => Box.of(b).right - Box.of(a).right || ById.compare(a, b))[0];
    return new TeamArrangement("columns", rightmost ? [rightmost] : [], COLUMN_GAP);
  }

  /**
   * The arrangement the teams of `moving` are placed along by a neighbour hint (an
   * add's or a move's), as a new team sees it: the orientation and members of the
   * other stream-aligned teams among `teams`, with the gap the last two of them
   * keep that stand next to each other with `moving` where they are, as a new
   * column or lane measures it; where no two of them do, the narrowest gap of two
   * members next to each other; the default where there is none. So a team
   * moved where an add put it stays there, and so does a column moved next to the
   * one it stands next to in a row that keeps one gap, from the middle of it too;
   * in a row laid out by hand with gaps that differ, it takes the gap measured so
   * and moves. Where the teams of `moving` change what the arrangement is (a row
   * of two that is none without one of them), the others' arrangement as it is.
   */
  static along(teams: readonly TeamNode[], moving: ReadonlySet<string>): TeamArrangement {
    const others = TeamArrangement.of(teams.filter((t) => !moving.has(t.id)));
    const all = TeamArrangement.of(teams);
    const kept = all.members.filter((t) => !moving.has(t.id));
    const isChanged =
      all.orientation !== others.orientation ||
      kept.length !== others.members.length ||
      kept.some((t, i) => t.id !== others.members[i]!.id);
    if (isChanged) return others;
    const { orientation, members } = others;
    const neighbours = all.members.slice(1).map((b, i) => [all.members[i]!, b] as const);
    const staying = neighbours.filter(([a, b]) => !moving.has(a.id) && !moving.has(b.id)).at(-1);
    let gap = Infinity;
    for (const [a, b] of staying !== undefined ? [staying] : neighbours) {
      gap = Math.min(gap, TeamArrangement.#gapBetween(a, b, orientation) ?? Infinity);
    }
    return new TeamArrangement(orientation, members, gap === Infinity ? DEFAULT_GAP[orientation] : gap);
  }

  /** the reading order of the arrangement: along it, then across it */
  compare(a: TeamNode, b: TeamNode): number {
    const dx = a.position.x - b.position.x;
    const dy = a.position.y - b.position.y;
    return (this.orientation === "columns" ? dx || dy : dy || dx) || ById.compare(a, b);
  }

  /** the arrangement `group`, two or more in line, stands in */
  static #standing(orientation: Orientation, group: readonly TeamNode[]): TeamArrangement {
    const at = (t: TeamNode): number => (orientation === "columns" ? t.position.x : t.position.y);
    const members = [...group].sort((a, b) => at(a) - at(b) || ById.compare(a, b));
    const [a, b] = members.slice(-2) as [TeamNode, TeamNode];
    return new TeamArrangement(
      orientation,
      members,
      TeamArrangement.#gapBetween(a, b, orientation) ?? DEFAULT_GAP[orientation],
    );
  }

  /** the largest group of `teams` that share `key`, the one at the smallest key where two are as large */
  static #largestGroup(teams: readonly TeamNode[], key: (t: TeamNode) => number): readonly TeamNode[] {
    const groups = new Map<number, TeamNode[]>();
    for (const t of teams) {
      const at = key(t);
      const group = groups.get(at);
      if (group) group.push(t);
      else groups.set(at, [t]);
    }
    let largest: { readonly at: number; readonly group: readonly TeamNode[] } = { at: Infinity, group: [] };
    for (const [at, group] of groups) {
      const longer = group.length - largest.group.length;
      if (longer > 0 || (longer === 0 && at < largest.at)) largest = { at, group };
    }
    return largest.group;
  }

  /** the gap from `a` to `b` along the arrangement, or undefined where they keep none */
  static #gapBetween(a: TeamNode, b: TeamNode, orientation: Orientation): number | undefined {
    const gap = Math.round(
      orientation === "columns" ? b.position.x - Box.of(a).right : b.position.y - Box.of(a).bottom,
    );
    return gap > 0 ? gap : undefined;
  }
}
