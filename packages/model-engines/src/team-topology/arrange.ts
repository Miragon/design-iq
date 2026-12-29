/**
 * How a Team Topology is arranged (docs/local-designiq-phase-2.md, 4.4): what the
 * placement pass (place.ts) and the layout modes (layout.ts) read before they
 * move anything. Pure.
 *
 * - **The arrangement.** Two or more stream-aligned teams at one y are columns
 *   (sample.tt: side by side, each over the platform), at one x lanes
 *   (ride-hailing.tt: stacked, only the lowest over the platform). A topology
 *   with neither gets columns (decision E17 (a)): in columns every stream-aligned
 *   team can sit over a platform that is wide enough.
 * - **The ends of the interactions.** A file names none: @designiq/notations'
 *   interactionEnds reads them from where each interaction sits (seated on two
 *   teams, in the corridor between two, or unresolved). The engine's one import
 *   of designIQ, here and in place.ts, layout.ts and apply.ts: ADR 0011's S1
 *   moves it into @miragon/team-topologies-schema-model first (decision 6), and
 *   until then it is the named exception of the fence that keeps the engines
 *   free of designIQ (pnpm arch: suite-set-imports-nothing-of-designiq).
 * - **The seat.** An interaction sits by the rule every modeler-made fixture
 *   follows (sample.tt, ride-hailing.tt, online-shop.tt, measured): centred on the
 *   middle of the gap between the two teams' facing edges and on the middle of
 *   the extent both teams share across it.
 * - **The gaps** the fixtures keep: columns 80 apart, lanes 30, an enabling or
 *   complicated-subsystem team 60 beside the stream-aligned teams, a platform 54
 *   below them (an x-as-a-service glyph, 78 high, then reaches 12 into each). A
 *   new column or lane keeps the gap the last two keep (gapOf), and so does a
 *   stream-aligned team a hint or a move puts along the arrangement
 *   (arrangementAlong), measured on the teams it does not move.
 */
import {
  type Arrangement as PairArrangement,
  type Facing,
  facing,
  type InteractionEnds,
  interactionEnds,
} from "@designiq/notations/team-topology";
import { type Rect, Rectangle, type Size, SWEEP_TRIES } from "@miragon/modeler-operations";
import {
  ANNOTATION_SPEC,
  FLOW_SPEC,
  INTERACTION_MODE_SPECS,
  type InteractionMode,
  TEAM_TYPE_SPECS,
  type TeamNode,
  type TeamType,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";

/** the gap between two columns, between two lanes, beside the stream-aligned teams, and above a platform */
export const COLUMN_GAP = 80;
export const LANE_GAP = 30;
export const SIDE_GAP = 60;
export const STACK_GAP = 54;
/** the gap of a note beside its target, and of whatever a push moves out of the way */
export const NOTE_GAP = 40;
/** where the first stream-aligned team of a topology goes */
export const ORIGIN = { x: 240, y: 200 } as const;
/**
 * The engine's bounds: every element it reads or writes lies within plus or minus
 * this on both axes, its far edges included. The Team Topology schema model takes
 * any finite coordinate; the engine keeps the bound the Context Map schema model
 * sets (MAX_COORDINATE), so its arithmetic stays exact in whole units and no
 * placement or layout runs out toward a number it cannot step past.
 */
export const BOUND = 1_000_000;

export type Orientation = "columns" | "lanes";

export interface Arrangement {
  readonly orientation: Orientation;
  /** the stream-aligned teams the arrangement continues, in its order (left to right, or top to bottom) */
  readonly members: readonly TeamNode[];
  /** the gap between two of them */
  readonly gap: number;
}

/** an element's box */
export const rectOf = (e: { position: { x: number; y: number }; size: Size }): Rect => ({
  x: e.position.x,
  y: e.position.y,
  width: e.size.width,
  height: e.size.height,
});

export const right = (r: Rect): number => r.x + r.width;
export const bottom = (r: Rect): number => r.y + r.height;

/** the box around `rects`, or undefined for none */
export function boundsOf(rects: Iterable<Rect>): Rect | undefined {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, right(r));
    y1 = Math.max(y1, bottom(r));
  }
  return x0 === Infinity ? undefined : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** the groups of `teams` that share `key`, the largest first, then the one at the smallest key */
function largestGroup(teams: readonly TeamNode[], key: (t: TeamNode) => number): TeamNode[] {
  const groups = new Map<number, TeamNode[]>();
  for (const t of teams) {
    const k = key(t);
    const group = groups.get(k);
    if (group) group.push(t);
    else groups.set(k, [t]);
  }
  let best: [number, TeamNode[]] | undefined;
  for (const entry of groups) {
    if (!best || entry[1].length > best[1].length || (entry[1].length === best[1].length && entry[0] < best[0])) {
      best = entry;
    }
  }
  return best?.[1] ?? [];
}

/** the gap between the last two of `members` along the arrangement, or `fallback` when they do not keep one */
function gapOf(members: readonly TeamNode[], orientation: Orientation, fallback: number): number {
  if (members.length < 2) return fallback;
  const [a, b] = members.slice(-2).map(rectOf) as [Rect, Rect];
  const gap = Math.round(orientation === "columns" ? b.x - right(a) : b.y - bottom(a));
  return gap > 0 ? gap : fallback;
}

/**
 * The arrangement of the stream-aligned teams among `teams`: columns where two
 * or more share a y (at least as many as share an x), lanes where two or more
 * share an x, else columns (E17 (a)) continued from the rightmost one.
 */
export function arrangementOf(teams: readonly TeamNode[]): Arrangement {
  const streams = teams.filter((t) => t.type === "stream-aligned").sort(byId);
  const row = largestGroup(streams, (t) => Math.round(t.position.y));
  const lane = largestGroup(streams, (t) => Math.round(t.position.x));
  const byX = (a: TeamNode, b: TeamNode): number => a.position.x - b.position.x || byId(a, b);
  const byY = (a: TeamNode, b: TeamNode): number => a.position.y - b.position.y || byId(a, b);
  if (row.length >= 2 && row.length >= lane.length) {
    const members = [...row].sort(byX);
    return { orientation: "columns", members, gap: gapOf(members, "columns", COLUMN_GAP) };
  }
  if (lane.length >= 2) {
    const members = [...lane].sort(byY);
    return { orientation: "lanes", members, gap: gapOf(members, "lanes", LANE_GAP) };
  }
  const rightmost = [...streams].sort((a, b) => right(rectOf(b)) - right(rectOf(a)) || byId(a, b))[0];
  return { orientation: "columns", members: rightmost ? [rightmost] : [], gap: COLUMN_GAP };
}

/**
 * The arrangement the teams of `moving` are placed along by a neighbour hint (an
 * add's or a move's), as a new team sees it: the orientation and members of the
 * other stream-aligned teams among `teams`, with the gap the last two of them
 * keep that stand next to each other with `moving` where they are, as a new
 * column or lane measures it (gapOf); where no two of them do, the narrowest gap
 * of two members next to each other; the default where there is none. So a team
 * moved where an add put it stays there, and so does a column moved next to the
 * one it stands next to in a row that keeps one gap, from the middle of it too;
 * in a row laid out by hand with gaps that differ, it takes the gap measured so
 * and moves. Where the teams of `moving` change what the arrangement is (a row
 * of two that is none without one of them), the others' arrangement as it is.
 */
export function arrangementAlong(teams: readonly TeamNode[], moving: ReadonlySet<string>): Arrangement {
  const others = arrangementOf(teams.filter((t) => !moving.has(t.id)));
  const all = arrangementOf(teams);
  const kept = all.members.filter((t) => !moving.has(t.id));
  if (
    all.orientation !== others.orientation ||
    kept.length !== others.members.length ||
    kept.some((t, i) => t.id !== others.members[i]!.id)
  ) {
    return others;
  }
  const fallback = others.orientation === "columns" ? COLUMN_GAP : LANE_GAP;
  const pairs = all.members.slice(1).map((b, i) => [all.members[i]!, b] as const);
  const stay = pairs.filter(([a, b]) => !moving.has(a.id) && !moving.has(b.id)).at(-1);
  if (stay !== undefined) return { ...others, gap: gapOf(stay, others.orientation, fallback) };
  const narrowest = pairs.reduce((min, pair) => {
    const gap = gapOf(pair, others.orientation, 0);
    return gap > 0 && gap < min ? gap : min;
  }, Number.POSITIVE_INFINITY);
  return { ...others, gap: Number.isFinite(narrowest) ? narrowest : fallback };
}

/** the first element of `doc` (teams, interactions, flows, annotations, each in the file's order) outside BOUND, or undefined */
export function outside(doc: TtDocument): string | undefined {
  for (const list of [doc.nodes, doc.interactions, doc.flows, doc.annotations]) {
    for (const e of list) if (!new Rectangle(rectOf(e)).within(BOUND)) return e.id;
  }
  return undefined;
}

/** the size a new team, interaction, flow or annotation gets: the schema model's default */
export const teamSize = (type: TeamType): Size => ({ ...TEAM_TYPE_SPECS[type].defaultSize });
export const interactionSize = (mode: InteractionMode): Size => ({ ...INTERACTION_MODE_SPECS[mode].defaultSize });
export const flowSize = (): Size => ({ ...FLOW_SPEC.defaultSize });
export const annotationSize = (): Size => ({ ...ANNOTATION_SPEC.defaultSize });

/**
 * The ends of the interactions of `doc` by id, read without the elements of
 * `without` (those a batch added and has not placed yet: they have no place to
 * read from). An interaction without a string id has no entry.
 */
export function endsOf(doc: TtDocument, without: ReadonlySet<string> = new Set()): Map<string, InteractionEnds> {
  const view =
    without.size === 0
      ? doc
      : {
          ...doc,
          nodes: doc.nodes.filter((t) => !without.has(t.id)),
          interactions: doc.interactions.filter((i) => !without.has(i.id)),
        };
  const out = new Map<string, InteractionEnds>();
  for (const ends of interactionEnds(view)) if (ends.id !== undefined) out.set(ends.id, ends);
  return out;
}

/** a pair of teams as a key, whatever their order */
export const pairKey = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a]);

/** whether two ends name the same teams in the same order (both resolving to no pair included) */
export const sameEnds = (a: InteractionEnds | undefined, b: InteractionEnds | undefined): boolean =>
  a?.between?.[0] === b?.between?.[0] && a?.between?.[1] === b?.between?.[1];

/**
 * The seat of an interaction of `size` on the teams `a` and `b`: centred on the
 * middle of the gap between their facing edges and on the middle of the extent
 * they share, in whole units; undefined when they do not face each other.
 */
export function seatOf(a: Rect, b: Rect, size: Size): (Rect & { readonly facing: Facing }) | undefined {
  const face = facing(a, b);
  if (face === undefined) return undefined;
  const along = (face.gap[0] + face.gap[1]) / 2;
  const across = (face.overlap[0] + face.overlap[1]) / 2;
  const [cx, cy] = face.arrangement === "stacked" ? [across, along] : [along, across];
  return {
    x: Math.round(cx - size.width / 2),
    y: Math.round(cy - size.height / 2),
    width: size.width,
    height: size.height,
    facing: face,
  };
}

/**
 * The seat of an interaction of `size` on `upper` and `lower` (the upper or
 * left team first), checked against the teams `teamsAt` finds where it would
 * sit (without a team drawn around another there, as interactionEnds reads it):
 * it must overlap those two and no third, with `upper` first along the way they
 * face each other, the same way (`stacked` or `side-by-side`) as `arrangement`
 * when it is given. `why`: what keeps it from sitting there.
 */
export type Seat =
  | { readonly ok: true; readonly rect: Rect; readonly facing: Facing }
  | { readonly ok: false; readonly why: "not-facing" | "gap" }
  | { readonly ok: false; readonly why: "between"; readonly team: string };

export function seatOn(
  upper: { readonly id: string; readonly box: Rect },
  lower: { readonly id: string; readonly box: Rect },
  size: Size,
  teamsAt: (rect: Rect) => readonly string[],
  arrangement?: PairArrangement,
): Seat {
  const seat = seatOf(upper.box, lower.box, size);
  if (seat === undefined || !seat.facing.aFirst) return { ok: false, why: "not-facing" };
  if (arrangement !== undefined && seat.facing.arrangement !== arrangement) return { ok: false, why: "not-facing" };
  const rect = { x: seat.x, y: seat.y, width: seat.width, height: seat.height };
  const teams = teamsAt(rect);
  const third = teams.find((t) => t !== upper.id && t !== lower.id);
  if (third !== undefined) return { ok: false, why: "between", team: third };
  if (!teams.includes(upper.id) || !teams.includes(lower.id)) return { ok: false, why: "gap" };
  return { ok: true, rect, facing: seat.facing };
}

export type Direction = "right" | "left" | "down" | "up";

/**
 * `start`, or the first slot after it toward `dir` that `hits` finds free:
 * each next slot lies `gap` past the far edge of what covered the last one,
 * at most SWEEP_TRIES slots, none past BOUND (each next slot lies further out).
 * `swept`: whether it had to move; `past`: what covered the last slot it left.
 */
export function stepPast<T>(
  start: Rect,
  dir: Direction,
  gap: number,
  hits: (rect: Rect) => readonly { readonly id: T; readonly box: Rect }[],
): { rect: Rect; swept: boolean; past?: T } | undefined {
  let rect = start;
  let past: T | undefined;
  for (let i = 0; i < SWEEP_TRIES; i++) {
    if (!new Rectangle(rect).within(BOUND)) return undefined;
    const found = hits(rect);
    if (found.length === 0) return { rect, swept: i > 0, ...(past !== undefined ? { past } : {}) };
    const far = (b: Rect): number =>
      dir === "right" ? right(b) : dir === "left" ? -b.x : dir === "down" ? bottom(b) : -b.y;
    const edge = found.reduce((best, h) => (far(h.box) > far(best.box) ? h : best));
    past = edge.id;
    rect =
      dir === "right"
        ? { ...rect, x: Math.round(right(edge.box) + gap) }
        : dir === "left"
          ? { ...rect, x: Math.round(edge.box.x - gap - rect.width) }
          : dir === "down"
            ? { ...rect, y: Math.round(bottom(edge.box) + gap) }
            : { ...rect, y: Math.round(edge.box.y - gap - rect.height) };
  }
  return undefined;
}

/** the format line of an element (`shown`: its id as a line shows it) whose position or size the format rounds to two decimals, or none */
export function roundedLine(e: { position: { x: number; y: number }; size: Size }, shown: string): string | undefined {
  const twoDecimals = (n: number): number => Math.round(n * 100) / 100;
  const moved = [e.position.x, e.position.y].some((n) => twoDecimals(n) !== n);
  const sized = [e.size.width, e.size.height].some((n) => twoDecimals(n) !== n);
  if (!moved && !sized) return undefined;
  return `rounded ${shown}'s ${moved && sized ? "position and size" : moved ? "position" : "size"} to two decimals, as the format writes it`;
}
