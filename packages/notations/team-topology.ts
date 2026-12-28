/**
 * The ends of a Team Topology's interactions, read from where they sit.
 *
 * A `.tt` file names no ends for an interaction: per the Team Topologies
 * notation it is a shape placed on the boundary between the teams it relates
 * (@miragon/team-topologies-schema-model InteractionShape, position and size,
 * no source or target). So the ends come from the canvas geometry:
 *
 *  - **seated**: its box overlaps exactly two teams (every interaction the
 *    modeler places, in every modeler-made fixture). A team drawn around
 *    another one it overlaps is no party to it: a platform drawn around the
 *    teams that make it up (a platform grouping) lies under every interaction
 *    between two of them, which connects those two;
 *  - **corridor**: it overlaps no team and lies in the gap between two teams
 *    that face each other across it: the nearest team on each side within the
 *    interaction's OWN extent. The interaction's extent, not the two teams',
 *    because two teams whose extents only touch can still hold an interaction
 *    between them (the validator fixture's `int-payments-cx` did). When it lies
 *    in a gap on both axes, the narrower gap holds it, the one whose facing
 *    edges are closer: in the standard layout an interaction dropped between
 *    the stream-aligned row and the platform also has the enabling team on its
 *    left and a complicated-subsystem team on its right, far apart;
 *  - **unresolved**: anything else (one team, three or more, no gap, or two
 *    gaps of the same width).
 *
 * `between` names the two teams in reading order, the upper one first when
 * they are stacked, the left one first when they sit side by side. The
 * renderer draws the x-as-a-service glyph apex up and stores no rotation, so
 * the provider of an x-as-a-service on a stacked pair is the lower team; one
 * between teams side by side names no provider.
 *
 * Pure and lenient: it takes any JSON value, and a team or interaction
 * without a string id or finite, non-negative geometry is no box. The teams
 * are sorted on both axes, so each search looks at the teams near an
 * interaction on the axis where fewer lie, and at the ceil(sqrt(n)) longest
 * teams: columns over one platform as wide as the canvas and lanes stacked
 * over one another, their interactions seated or loose, cost about as much
 * as columns over their own platforms. Only a layout crowded on both axes
 * around many interactions still makes each of them look at many teams.
 */

/**
 * The notation's interaction modes, as `@miragon/team-topologies-schema-model`
 * lists them (INTERACTION_MODES; the tests hold this copy to it).
 */
export const INTERACTION_MODES = ["collaboration", "x-as-a-service", "facilitating"] as const;

export type InteractionMode = (typeof INTERACTION_MODES)[number];

/** a value as one of the notation's interaction modes, or undefined for anything else */
export function interactionMode(value: unknown): InteractionMode | undefined {
  return INTERACTION_MODES.find((mode) => mode === value);
}

/** a box on the canvas, as a shape's position and size give it */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type Arrangement = "stacked" | "side-by-side";

/** how two boxes face each other: across a gap on one axis, sharing an extent on the other */
export interface Facing {
  /** "stacked": one above the other; "side-by-side": one left of the other */
  readonly arrangement: Arrangement;
  /** whether the first box given is the upper (stacked) or the left (side by side) one */
  readonly aFirst: boolean;
  /**
   * the facing edges along the arrangement's axis, in reading order: the upper
   * (stacked) or left (side by side) box's edge first, whichever box was given
   * first; equal when they touch
   */
  readonly gap: readonly [number, number];
  /** the extent both boxes share across that axis, never empty */
  readonly overlap: readonly [number, number];
}

export type Seating = "seated" | "corridor" | "unresolved";

export interface InteractionEnds {
  /** its index in the file's `interactions` */
  readonly index: number;
  /** its id, when the file gives it one as a string */
  readonly id: string | undefined;
  readonly seating: Seating;
  /** the two teams it connects, in reading order (seated and corridor only) */
  readonly between?: readonly [string, string];
  readonly arrangement?: Arrangement;
  /** the lower team of a stacked x-as-a-service, the one that provides */
  readonly provider?: string;
  /** the teams its box overlaps, in the file's order, without one drawn around another of them (`surrounds`) */
  readonly overlaps: readonly string[];
  /** the teams its box overlaps that are drawn around another of them, when there are any: no party to it */
  readonly around?: readonly string[];
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object";

/** the box of a shape with finite position and a size of no negative side; undefined otherwise */
function boxOf(shape: Record<string, unknown>): Box | undefined {
  const { position, size } = shape;
  if (!isObject(position) || !isObject(size)) return undefined;
  const { x, y } = position;
  const { width, height } = size;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width < 0 || height < 0) return undefined;
  return { x, y, width, height };
}

const right = (b: Box): number => b.x + b.width;
const bottom = (b: Box): number => b.y + b.height;

/** an edge in hundredths, the two decimals the format keeps: the sum x + width can be off in its last bit */
const hundredths = (edge: number): number => Math.round(edge * 100);

/**
 * Whether `outer` is drawn around `inner`: it holds it whole, edges may meet,
 * and is larger. Two equal boxes are not drawn around each other.
 */
export function surrounds(outer: Box, inner: Box): boolean {
  const left = hundredths(inner.x) - hundredths(outer.x);
  const above = hundredths(inner.y) - hundredths(outer.y);
  const after = hundredths(right(outer)) - hundredths(right(inner));
  const below = hundredths(bottom(outer)) - hundredths(bottom(inner));
  return left >= 0 && above >= 0 && after >= 0 && below >= 0 && left + above + after + below > 0;
}

/** the gap between two boxes on each axis: negative where their extents overlap, 0 where they touch */
function gaps(a: Box, b: Box): { dx: number; dy: number } {
  return {
    dx: Math.max(a.x, b.x) - Math.min(right(a), right(b)),
    dy: Math.max(a.y, b.y) - Math.min(bottom(a), bottom(b)),
  };
}

/**
 * How `a` and `b` face each other: separated (or touching) on one axis and
 * sharing an extent of some width on the other. Undefined when they overlap,
 * sit diagonally, or share an extent of no width.
 */
export function facing(a: Box, b: Box): Facing | undefined {
  const { dx, dy } = gaps(a, b);
  if (dy >= 0 && dx < 0) {
    const aFirst = a.y <= b.y;
    const [upper, lower] = aFirst ? [a, b] : [b, a];
    return {
      arrangement: "stacked",
      aFirst,
      gap: [bottom(upper), lower.y],
      overlap: [Math.max(a.x, b.x), Math.min(right(a), right(b))],
    };
  }
  if (dx >= 0 && dy < 0) {
    const aFirst = a.x <= b.x;
    const [left, next] = aFirst ? [a, b] : [b, a];
    return {
      arrangement: "side-by-side",
      aFirst,
      gap: [right(left), next.x],
      overlap: [Math.max(a.y, b.y), Math.min(bottom(a), bottom(b))],
    };
  }
  return undefined;
}

/** how a seated pair sits: as `facing` says, else by the axis they are further apart on */
function arrangementOf(a: Box, b: Box): Arrangement {
  const face = facing(a, b);
  if (face) return face.arrangement;
  const { dx, dy } = gaps(a, b);
  return dy >= dx ? "stacked" : "side-by-side";
}

const centre = (b: Box): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

interface Team {
  readonly id: string;
  readonly box: Box;
  /** its index among the teams, for the file's order */
  readonly order: number;
}

/**
 * The teams on one axis. To find those whose extent on it crosses (from, to)
 * with some width: `sorted` by where they start, the longest kept apart. A
 * team that starts at or before `from` minus `reach` (the longest of the
 * sorted ones) ends before `from`, so the sorted teams that can cross lie in
 * one window, found by binary search; the long ones are looked at every time.
 * Keeping the ceil(sqrt(n)) longest apart stops one team as wide as the canvas
 * (a platform under every column) from stretching every window to the start.
 * To find the nearest team before or after an interaction: every team by
 * where it starts and by where it ends.
 */
interface Axis {
  readonly sorted: readonly Team[];
  readonly long: readonly Team[];
  readonly reach: number;
  readonly byStart: readonly Team[];
  readonly byEnd: readonly Team[];
  readonly start: (b: Box) => number;
  readonly end: (b: Box) => number;
}

function axisOf(teams: readonly Team[], start: (b: Box) => number, length: (b: Box) => number): Axis {
  const end = (b: Box): number => start(b) + length(b);
  const byLength = [...teams].sort((p, q) => length(q.box) - length(p.box));
  const apart = Math.ceil(Math.sqrt(teams.length));
  const byStart = (p: Team, q: Team): number => start(p.box) - start(q.box);
  return {
    sorted: byLength.slice(apart).sort(byStart),
    long: byLength.slice(0, apart),
    reach: apart < byLength.length ? length(byLength[apart]!.box) : 0,
    byStart: [...teams].sort(byStart),
    byEnd: [...teams].sort((p, q) => end(p.box) - end(q.box)),
    start,
    end,
  };
}

/** the first index of `order` whose team's `edge` lies past `at` (or on it, when `onIt`) */
function firstPast(order: readonly Team[], edge: (b: Box) => number, at: number, onIt: boolean): number {
  let lo = 0;
  let hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const e = edge(order[mid]!.box);
    if (e < at || (e === at && !onIt)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** the index range of the sorted teams of `axis` that can cross (from, to) */
function windowOf(axis: Axis, from: number, to: number): readonly [number, number] {
  const lo = firstPast(axis.sorted, axis.start, from - axis.reach, false);
  return [lo, Math.max(lo, firstPast(axis.sorted, axis.start, to, true))];
}

/** the teams of `axis` whose extent on it crosses (from, to) with some width and that `keep` takes */
function crossing(
  axis: Axis,
  [lo, hi]: readonly [number, number],
  from: number,
  to: number,
  keep: (team: Team) => boolean = () => true,
): Team[] {
  const found: Team[] = [];
  const take = (team: Team): void => {
    if (axis.start(team.box) < to && axis.end(team.box) > from && keep(team)) found.push(team);
  };
  for (let i = lo; i < hi; i++) take(axis.sorted[i]!);
  for (const team of axis.long) take(team);
  return found;
}

/** a corridor pair on one axis and how far apart its facing edges are */
interface Gap {
  readonly pair: readonly [Team, Team];
  readonly width: number;
}

/** the one team before and the one after, at their nearest edges; anything else is no pair */
function pairOf(
  before: readonly Team[],
  beforeEdge: number,
  after: readonly Team[],
  afterEdge: number,
): Gap | undefined {
  return before.length === 1 && after.length === 1
    ? { pair: [before[0]!, after[0]!], width: afterEdge - beforeEdge }
    : undefined;
}

/** the nearest team before and after `box` on `axis`, among the teams given (those crossing its other extent) */
function nearestAmong(box: Box, candidates: readonly Team[], axis: Axis): Gap | undefined {
  let before: Team[] = [];
  let after: Team[] = [];
  let beforeEdge = -Infinity;
  let afterEdge = Infinity;
  for (const team of candidates) {
    if (axis.end(team.box) <= axis.start(box)) {
      const edge = axis.end(team.box);
      if (edge > beforeEdge) [before, beforeEdge] = [[team], edge];
      else if (edge === beforeEdge) before.push(team);
    } else if (axis.start(team.box) >= axis.end(box)) {
      const edge = axis.start(team.box);
      if (edge < afterEdge) [after, afterEdge] = [[team], edge];
      else if (edge === afterEdge) after.push(team);
    }
  }
  return pairOf(before, beforeEdge, after, afterEdge);
}

/**
 * Walks `order` from index `from` by `step`, past the teams `keep` refuses, to
 * the first it takes and every other at the same edge. Null when there is
 * none; undefined when more than `budget` teams lie on the way.
 */
function walk(
  order: readonly Team[],
  from: number,
  step: 1 | -1,
  edgeOf: (b: Box) => number,
  keep: (team: Team) => boolean,
  budget: number,
): { readonly edge: number; readonly teams: readonly Team[] } | null | undefined {
  const teams: Team[] = [];
  let edge = 0;
  let walked = 0;
  for (let i = from; i >= 0 && i < order.length; i += step) {
    const team = order[i]!;
    const e = edgeOf(team.box);
    if (teams.length > 0 && e !== edge) break;
    if (++walked > budget) return undefined;
    if (!keep(team)) continue;
    if (teams.length === 0) edge = e;
    teams.push(team);
  }
  return teams.length > 0 ? { edge, teams } : null;
}

/**
 * The nearest team before and after `box` on `axis` among those crossing its
 * extent on `other`, one each or none. Two ways find them: walking `axis` out
 * from the box (quick where the nearest team on each side is near, as in
 * stacked lanes), or looking at every team in the box's window on `other`
 * (quick where few teams cross that extent, as in columns). The walk gives up
 * once it has passed as many teams as the window holds.
 */
function nearestPair(box: Box, axis: Axis, other: Axis): Gap | undefined {
  const [from, to] = [other.start(box), other.end(box)];
  const keep = (team: Team): boolean => other.start(team.box) < to && other.end(team.box) > from;
  const span = windowOf(other, from, to);
  const budget = span[1] - span[0] + other.long.length;
  const before = walk(
    axis.byEnd,
    firstPast(axis.byEnd, axis.end, axis.start(box), false) - 1,
    -1,
    axis.end,
    keep,
    budget,
  );
  if (before === null) return undefined;
  const after =
    before && walk(axis.byStart, firstPast(axis.byStart, axis.start, axis.end(box), true), 1, axis.start, keep, budget);
  if (after === null) return undefined;
  if (!before || !after) return nearestAmong(box, crossing(other, span, from, to), axis);
  return pairOf(before.teams, before.edge, after.teams, after.edge);
}

const byOrder = (p: Team, q: Team): number => p.order - q.order;

/**
 * Over more teams than this an interaction is read as it lies, whatever is
 * drawn around what: each of them is compared with each, and a file may lay
 * thousands under one interaction.
 */
const CROWD = 16;

/**
 * The teams among `overlapped`, those an interaction lies over, that can be a
 * party to it: all but the ones drawn around another of them (`surrounds`).
 */
export function partiesAmong<T extends { readonly box: Box }>(overlapped: readonly T[]): readonly T[] {
  if (overlapped.length > CROWD) return overlapped;
  return overlapped.filter((team) => !overlapped.some((other) => surrounds(team.box, other.box)));
}

/**
 * The ends of every interaction of a Team Topology document (any JSON value;
 * a parsed TtDocument as well as a file's raw JSON), one per interaction that
 * is an object, in the file's order.
 */
export function interactionEnds(doc: unknown): InteractionEnds[] {
  if (!isObject(doc) || !Array.isArray(doc["interactions"])) return [];
  const teams: Team[] = [];
  for (const node of Array.isArray(doc["nodes"]) ? doc["nodes"] : []) {
    if (!isObject(node) || typeof node["id"] !== "string") continue;
    const box = boxOf(node);
    if (box) teams.push({ id: node["id"], box, order: teams.length });
  }
  const xAxis = axisOf(
    teams,
    (b) => b.x,
    (b) => b.width,
  );
  const yAxis = axisOf(
    teams,
    (b) => b.y,
    (b) => b.height,
  );

  const ends: InteractionEnds[] = [];
  doc["interactions"].forEach((interaction: unknown, index: number) => {
    if (!isObject(interaction)) return;
    const id = typeof interaction["id"] === "string" ? interaction["id"] : undefined;
    const box = boxOf(interaction);
    if (!box) {
      ends.push({ index, id, seating: "unresolved", overlaps: [] });
      return;
    }
    // the teams it overlaps cross both its extents: look through the axis with the narrower window
    // (stacked lanes all cross its horizontal extent, columns all cross its vertical one)
    const across = windowOf(xAxis, box.x, right(box));
    const along = windowOf(yAxis, box.y, bottom(box));
    const overlapped = (
      across[1] - across[0] <= along[1] - along[0]
        ? crossing(xAxis, across, box.x, right(box), (t) => t.box.y < bottom(box) && bottom(t.box) > box.y)
        : crossing(yAxis, along, box.y, bottom(box), (t) => t.box.x < right(box) && right(t.box) > box.x)
    ).sort(byOrder);
    const overlaps = partiesAmong(overlapped);
    const outside =
      overlaps.length < overlapped.length
        ? { around: overlapped.filter((t) => !overlaps.includes(t)).map((t) => t.id) }
        : {};
    const resolved = (seating: Seating, pair: readonly [Team, Team], arrangement: Arrangement): void => {
      const between = [pair[0].id, pair[1].id] as const;
      const xaas = interaction["mode"] === "x-as-a-service" && arrangement === "stacked";
      ends.push({
        index,
        id,
        seating,
        between,
        arrangement,
        ...(xaas ? { provider: between[1] } : {}),
        overlaps: overlaps.map((t) => t.id),
        ...outside,
      });
    };
    if (overlaps.length === 2) {
      const [a, b] = overlaps as [Team, Team];
      const arrangement = arrangementOf(a.box, b.box);
      const [ca, cb] = [centre(a.box), centre(b.box)];
      const aFirst =
        arrangement === "stacked"
          ? ca.y < cb.y || (ca.y === cb.y && ca.x <= cb.x)
          : ca.x < cb.x || (ca.x === cb.x && ca.y <= cb.y);
      resolved("seated", aFirst ? [a, b] : [b, a], arrangement);
      return;
    }
    if (overlaps.length === 0) {
      const vertical = nearestPair(box, yAxis, xAxis);
      const horizontal = nearestPair(box, xAxis, yAxis);
      // in a gap on both axes, the narrower one holds it: the pair whose facing edges are closer
      if (vertical && (!horizontal || vertical.width < horizontal.width))
        return resolved("corridor", vertical.pair, "stacked");
      if (horizontal && (!vertical || horizontal.width < vertical.width))
        return resolved("corridor", horizontal.pair, "side-by-side");
    }
    ends.push({ index, id, seating: "unresolved", overlaps: overlaps.map((t) => t.id), ...outside });
  });
  return ends;
}
