/**
 * The ends of a Team Topology's interactions, read from where they sit.
 *
 * A `.tt` file names no ends for an interaction: per the Team Topologies
 * notation it is a shape placed on the boundary between the teams it relates
 * (@miragon/team-topologies-schema-model InteractionShape, position and size,
 * no source or target). So the ends come from the canvas geometry:
 *
 *  - **seated**: its box overlaps exactly two teams (every interaction the
 *    modeler places, in every modeler-made fixture);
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
 * without a string id or finite, non-negative geometry is no box. Sorted
 * windows keep a large file from comparing every interaction with every team.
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
  /** the facing edges along the arrangement's axis, the first box's edge first; equal when they touch */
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
  /** the teams its box overlaps, in the file's order */
  readonly overlaps: readonly string[];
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
 * The teams whose extent on one axis overlaps (from, to) with some width,
 * found in the teams sorted by where they start on that axis: a team that
 * starts at or before `from` minus the longest extent ends before `from`.
 */
function crossingOn(
  teams: readonly Team[],
  start: (b: Box) => number,
  length: (b: Box) => number,
): (from: number, to: number) => Team[] {
  const sorted = [...teams].sort((p, q) => start(p.box) - start(q.box));
  const longest = teams.reduce((max, t) => Math.max(max, length(t.box)), 0);
  return (from, to) => {
    const floor = from - longest;
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (start(sorted[mid]!.box) <= floor) lo = mid + 1;
      else hi = mid;
    }
    const found: Team[] = [];
    for (let i = lo; i < sorted.length; i++) {
      const team = sorted[i]!;
      const begin = start(team.box);
      if (begin >= to) break;
      if (begin + length(team.box) > from) found.push(team);
    }
    return found;
  };
}

/** a corridor pair on one axis and how far apart its facing edges are */
interface Gap {
  readonly pair: readonly [Team, Team];
  readonly width: number;
}

/** the nearest team before and after `box` on one axis, among those crossing its extent; one each or none */
function nearestPair(
  box: Box,
  crossing: readonly Team[],
  start: (b: Box) => number,
  end: (b: Box) => number,
): Gap | undefined {
  let before: Team[] = [];
  let after: Team[] = [];
  let beforeEdge = -Infinity;
  let afterEdge = Infinity;
  for (const team of crossing) {
    if (end(team.box) <= start(box)) {
      const edge = end(team.box);
      if (edge > beforeEdge) [before, beforeEdge] = [[team], edge];
      else if (edge === beforeEdge) before.push(team);
    } else if (start(team.box) >= end(box)) {
      const edge = start(team.box);
      if (edge < afterEdge) [after, afterEdge] = [[team], edge];
      else if (edge === afterEdge) after.push(team);
    }
  }
  return before.length === 1 && after.length === 1
    ? { pair: [before[0]!, after[0]!], width: afterEdge - beforeEdge }
    : undefined;
}

const byOrder = (p: Team, q: Team): number => p.order - q.order;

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
  const acrossX = crossingOn(
    teams,
    (b) => b.x,
    (b) => b.width,
  );
  const acrossY = crossingOn(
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
    // teams crossing its horizontal extent: those it overlaps, and those above or below it
    const column = acrossX(box.x, right(box));
    const overlaps = column.filter((t) => t.box.y < bottom(box) && bottom(t.box) > box.y).sort(byOrder);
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
      const vertical = nearestPair(box, column, (b) => b.y, bottom);
      const horizontal = nearestPair(box, acrossY(box.y, bottom(box)), (b) => b.x, right);
      // in a gap on both axes, the narrower one holds it: the pair whose facing edges are closer
      if (vertical && (!horizontal || vertical.width < horizontal.width))
        return resolved("corridor", vertical.pair, "stacked");
      if (horizontal && (!vertical || horizontal.width < vertical.width))
        return resolved("corridor", horizontal.pair, "side-by-side");
    }
    ends.push({ index, id, seating: "unresolved", overlaps: overlaps.map((t) => t.id) });
  });
  return ends;
}
