/**
 * Where the Value Chain engine puts an element and what its layout modes do
 * (docs/local-designiq-phase-2.md, 3.5 and 4.3, PR 7a):
 *
 * - `appendSlot`: the append rules of @miragon/value-chain-renderer 0.11.1
 *   (VcAutoPlaceBehavior): a step in sequence goes right of its source, an org
 *   unit below it, a sub-step below its parent, right of the last child where the
 *   children sit in a row, else below the lowest; past what is in the way it
 *   sweeps down by 30. PR 7b's operations place with it.
 * - `tidy`: in reading order (top to bottom, then left to right), an element that
 *   overlaps one already kept moves right or down past it, whichever is shorter,
 *   until it overlaps none, at most 50 times (else no-room; a pile is taken apart
 *   in one step an element); then every connection on a moved element, and every
 *   rake under the parent of one, is routed as the canvas routes it when an
 *   element moves (a sequence keeps its bendpoints).
 * - `repair`: moves nothing. A connection whose route reaches its two elements
 *   keeps it, as a modeler-made file keeps its bytes (K-VC); one whose route does
 *   not (it was moved off, or never drawn) is routed anew from mid to mid, and the
 *   rake its parent draws with it is drawn as one.
 *
 * Every element that moved and every connection that was routed is named in a
 * format line, in ids cut as the outline cuts them, never a number of the file;
 * so is one whose position, size or route the write rounds (the format keeps
 * three decimals). Pure.
 */
import { type ConnectionType, COORDINATE_LIMIT, type ValueChainDocument } from "@miragon/value-chain-schema-model";

import { EngineRefusal, type ToolWords } from "../core/contract.ts";
import { type Rect, RectIndex, type Size, SWEEP_TRIES as KIT_SWEEP_TRIES, within } from "../kit/geometry.ts";
import type { Point } from "../kit/manhattan.ts";
import { cut } from "../kit/report.ts";
import { inRow, layoutConnection, rakeOf, routing, type VcRoute, type VcShape } from "./layout.ts";
import { byId, type Chain, threeDecimals } from "./read.ts";

// ── the append rules ────────────────────────────────────────────────────────

/** the gap after a step in sequence, and below a step to its org unit or first child */
const APPEND_GAP = 45;
/** how far right of its parent's middle a first child's middle goes, past half their widths */
const FIRST_CHILD_OFFSET = 10;
/** the gap after the last child of a row */
const ROW_GAP = 20;
/** the gap below the lowest child of a stack */
const STACK_GAP = 30;
/** how far a taken slot sweeps down, how many slots it tries, and the room it keeps around it */
const SWEEP_STEP = 30;
const SWEEP_TRIES = 50;
const SWEEP_MARGIN = 10;

/** the child that reaches furthest right: the first of them where several do */
function rightmost(children: readonly VcShape[]): VcShape {
  let best = children[0]!;
  for (const c of children) if (c.x + c.width > best.x + best.width) best = c;
  return best;
}

/** the child that reaches furthest down: the first of them where several do */
function lowest(children: readonly VcShape[]): VcShape {
  let best = children[0]!;
  for (const c of children) if (c.y + c.height > best.y + best.height) best = c;
  return best;
}

/** where the new element's middle goes before a sweep (desiredPosition) */
function desired(source: VcShape, type: ConnectionType, size: Size): { x: number; y: number } {
  if (type === "sequence") {
    return { x: source.x + source.width + APPEND_GAP + size.width / 2, y: source.y + source.height / 2 };
  }
  if (type === "assignment") {
    return { x: source.x + source.width / 2, y: source.y + source.height + APPEND_GAP + size.height / 2 };
  }
  const children = rakeOf(source).children;
  if (children.length === 0) {
    return {
      x: source.x + source.width / 2 + FIRST_CHILD_OFFSET + size.width / 2,
      y: source.y + source.height + APPEND_GAP + size.height / 2,
    };
  }
  if (inRow(children, source)) {
    const last = rightmost(children);
    return { x: last.x + last.width + ROW_GAP + size.width / 2, y: last.y + size.height / 2 };
  }
  const bottom = lowest(children);
  return { x: bottom.x + size.width / 2, y: bottom.y + bottom.height + STACK_GAP + size.height / 2 };
}

/**
 * The top-left corner the modeler gives a new element of `size` appended to
 * `source` with a connection of `type`: its middle where the append rules put
 * it, swept down past every element closer than the margin (deconflict, which
 * after its last try keeps the last slot), the corner as the canvas creates a
 * shape at a middle (half the size rounded).
 */
export function appendSlot(chain: Chain, source: VcShape, type: ConnectionType, size: Size): Point {
  const middle = desired(source, type, size);
  const shapes = [...chain.shapes.values()];
  for (let i = 0; i < SWEEP_TRIES; i++) {
    const box = {
      x: middle.x - size.width / 2 - SWEEP_MARGIN,
      y: middle.y - size.height / 2 - SWEEP_MARGIN,
      width: size.width + 2 * SWEEP_MARGIN,
      height: size.height + 2 * SWEEP_MARGIN,
    };
    const taken = shapes.some(
      (s) => s.x < box.x + box.width && s.x + s.width > box.x && s.y < box.y + box.height && s.y + s.height > box.y,
    );
    if (!taken) break;
    middle.y += SWEEP_STEP;
  }
  return { x: middle.x - Math.round(size.width / 2), y: middle.y - Math.round(size.height / 2) };
}

// ── routing ─────────────────────────────────────────────────────────────────

/** how far outside its element a route's end may lie and still reach it */
const REACH = 1;

const rectOf = (s: VcShape): Rect => ({ x: s.x, y: s.y, width: s.width, height: s.height });

/** whether `p` lies on `s`'s box, give or take REACH */
const reaches = (p: Point | undefined, s: VcShape): boolean =>
  p !== undefined &&
  p.x >= s.x - REACH &&
  p.x <= s.x + s.width + REACH &&
  p.y >= s.y - REACH &&
  p.y <= s.y + s.height + REACH;

const samePoints = (a: readonly Point[], b: readonly Point[]): boolean =>
  a.length === b.length && a.every((p, i) => p.x === b[i]!.x && p.y === b[i]!.y);

/** a route at the format's three decimals, inside its bounds, else no-room in the caller's words */
function settled(route: VcRoute, points: readonly Point[], mode: string, words: ToolWords): Point[] {
  const out = points.map((p) => ({ x: threeDecimals(p.x), y: threeDecimals(p.y) }));
  if (out.some((p) => Math.abs(p.x) > COORDINATE_LIMIT || Math.abs(p.y) > COORDINATE_LIMIT)) {
    const [source, target] = [cut(route.source.id), cut(route.target.id)];
    throw new EngineRefusal(
      "no-room",
      `${mode}: the route of ${cut(route.id)} would leave the value chain's bounds; move ${source} or ${target} ` +
        `with ${words.edit} first`,
      "model",
      { ids: [cut(route.id), source, target] },
    );
  }
  return out;
}

/** the outcome of a layout mode: its format lines and the ids they name */
export interface Pass {
  readonly format: string[];
  readonly named: Set<string>;
}

/** the hierarchy connections under the parents of `shapes`, and under `shapes` themselves: the rakes they are in */
function rakesOf(shapes: Iterable<VcShape>): Set<VcRoute> {
  const out = new Set<VcRoute>();
  const under = (parent: VcShape): void => {
    for (const r of parent.outgoing) if (r.type === "hierarchy") out.add(r);
  };
  for (const s of shapes) {
    under(s);
    for (const r of s.incoming) if (r.type === "hierarchy") under(r.source);
  }
  return out;
}

// ── tidy ────────────────────────────────────────────────────────────────────

/** the gap tidy leaves right of an element it moves past, and below one */
const TIDY_GAP_RIGHT = 45;
const TIDY_GAP_DOWN = 30;
/** the moves tidy gives one element at most: 3.5's bound on a sweep, the kit's */
const TIDY_MOVES = KIT_SWEEP_TRIES;

const byReadingOrder = (a: VcShape, b: VcShape): number => a.y - b.y || a.x - b.x || byId(a, b);

/** where the walk of an element went on from a box it passed: where it ended, and how it got there */
interface Walk {
  readonly x: number;
  readonly y: number;
  /** the element it overlapped at that box */
  readonly hit: string;
  /** whether it moved right, or down, from that box on */
  readonly right: boolean;
  readonly down: boolean;
}

/** a box as a walk passes it: the position and the size of the element */
const boxOf = (s: VcShape): string => `${s.x},${s.y},${s.width},${s.height}`;

/**
 * tidy (see the header). An element moves at most TIDY_MOVES times (3.5's bound
 * on a sweep): one that still overlaps, or has no room right of or below what it
 * overlaps inside the format's bounds, is `no-room`, and the caller moves it with
 * an op first (`words`: the host's tools).
 *
 * An element that comes to a box an earlier element of its size passed takes
 * that element's walk on from there in one step: the elements kept before that
 * one were added first, so each of them is still the first an element on that
 * walk overlaps, and the walk is the same up to where that one ended, where it
 * overlaps that one. So a pile (every element at one spot, or a column drawn too
 * tight) is taken apart in one step an element, with the result of moving one box
 * at a time; those steps are not counted as its moves.
 */
export function tidy(chain: Chain, words: ToolWords): Pass {
  const kept = new RectIndex<VcShape>();
  const walks = new Map<string, Walk>();
  const format: string[] = [];
  const named = new Set<string>();
  const moved = new Set<VcShape>();
  for (const s of [...chain.shapes.values()].sort(byReadingOrder)) {
    let first: string | undefined;
    let right = false;
    let down = false;
    let moves = 0;
    /** the boxes s passed, the element it overlapped at each and the way it went on */
    const passed: { box: string; hit: string; right: boolean; down: boolean }[] = [];
    for (;;) {
      const walk = walks.get(boxOf(s));
      if (walk !== undefined) {
        passed.push({ box: boxOf(s), hit: walk.hit, right: walk.right, down: walk.down });
        first ??= walk.hit;
        right ||= walk.right;
        down ||= walk.down;
        s.x = walk.x;
        s.y = walk.y;
      }
      const hit = kept.first(rectOf(s))?.value;
      if (hit === undefined) break;
      first ??= hit.id;
      if (moves === TIDY_MOVES) {
        throw new EngineRefusal(
          "no-room",
          `tidy: ${cut(s.id)} still overlaps ${cut(hit.id)} after ${TIDY_MOVES} moves right or down; ` +
            `move ${cut(s.id)} with ${words.edit}, then tidy again`,
          "model",
          { ids: [cut(s.id), cut(hit.id)] },
        );
      }
      const across = { ...rectOf(s), x: Math.round(hit.x + hit.width + TIDY_GAP_RIGHT) };
      const below = { ...rectOf(s), y: Math.round(hit.y + hit.height + TIDY_GAP_DOWN) };
      const options = across.x - s.x <= below.y - s.y ? [across, below] : [below, across];
      const to = options.find((r) => within(r, COORDINATE_LIMIT));
      if (to === undefined) {
        throw new EngineRefusal(
          "no-room",
          `tidy: no room right of or below ${cut(hit.id)} for ${cut(s.id)} inside the value chain's bounds; ` +
            `move ${cut(s.id)} with ${words.edit}, then tidy again`,
          "model",
          { ids: [cut(s.id), cut(hit.id)] },
        );
      }
      const step = { box: boxOf(s), hit: hit.id, right: to.x !== s.x, down: to.y !== s.y };
      passed.push(step);
      right ||= step.right;
      down ||= step.down;
      s.x = to.x;
      s.y = to.y;
      moves++;
    }
    // every box s passed leads to where s ended, with the ways s went from there on
    let onRight = false;
    let onDown = false;
    for (let i = passed.length - 1; i >= 0; i--) {
      const p = passed[i]!;
      onRight ||= p.right;
      onDown ||= p.down;
      walks.set(p.box, { x: s.x, y: s.y, hit: p.hit, right: onRight, down: onDown });
    }
    if (first !== undefined) {
      const where = right && down ? "right and down" : right ? "right" : "down";
      format.push(`moved ${cut(s.id)} ${where}, off its overlap with ${cut(first)}`);
      named.add(s.id);
      moved.add(s);
    }
    kept.add(rectOf(s), s);
  }
  if (moved.size === 0) return { format, named };

  // every connection on a moved element, and every rake under the parent of one, as the canvas routes them now
  const raked = rakesOf(moved);
  const pass = routing();
  for (const route of chain.routes) {
    const ends = [route.source, route.target].filter((s) => moved.has(s));
    if (ends.length === 0 && !raked.has(route)) continue;
    const points = settled(route, layoutConnection(route, {}, pass), "tidy", words);
    if (samePoints(points, route.waypoints)) continue;
    route.waypoints = points;
    named.add(route.id);
    format.push(
      ends.length > 0
        ? `re-routed ${cut(route.id)}: ${ends.map((s) => cut(s.id)).join(" and ")} moved`
        : `re-routed ${cut(route.id)} with the rake under ${cut(route.source.id)}`,
    );
  }
  return { format, named };
}

// ── repair ──────────────────────────────────────────────────────────────────

/** why a route does not reach its elements, or undefined where it does */
function detachment(route: VcRoute): string | undefined {
  const leaves = reaches(route.waypoints[0], route.source);
  const arrives = reaches(route.waypoints.at(-1), route.target);
  if (leaves && arrives) return undefined;
  if (!leaves && !arrives) return "its route reached neither";
  return leaves ? `its route did not reach ${cut(route.target.id)}` : `its route did not leave ${cut(route.source.id)}`;
}

/** repair (see the header): routes what does not reach its elements, moves nothing */
export function repair(chain: Chain, words: ToolWords): Pass {
  const format: string[] = [];
  const named = new Set<string>();
  const detached = new Map<VcRoute, string>();
  for (const route of chain.routes) {
    const why = detachment(route);
    if (why !== undefined) detached.set(route, why);
  }
  if (detached.size === 0) return { format, named };

  // a hierarchy connection is drawn with its parent's rake: its siblings are drawn with it
  const parents = new Set([...detached.keys()].filter((r) => r.type === "hierarchy").map((r) => r.source));
  const pass = routing();
  const next = new Map<VcRoute, Point[]>();
  for (const route of chain.routes) {
    const why = detached.get(route);
    if (why === undefined && !(route.type === "hierarchy" && parents.has(route.source))) continue;
    // a route anew drops the bendpoints it had: they were drawn for where its elements were
    const hints = why === undefined ? {} : { waypoints: [] };
    const points = settled(route, layoutConnection(route, hints, pass), "repair", words);
    if (why === undefined && samePoints(points, route.waypoints)) continue;
    next.set(route, points);
    named.add(route.id);
    format.push(
      why === undefined
        ? `re-routed ${cut(route.id)} with the rake under ${cut(route.source.id)}`
        : `routed ${cut(route.id)} anew between ${cut(route.source.id)} and ${cut(route.target.id)}: ${why}`,
    );
  }
  for (const [route, points] of next) route.waypoints = points;
  return { format, named };
}

// ── rounding ────────────────────────────────────────────────────────────────

const loose = (n: number): boolean => threeDecimals(n) !== n;

/** a line for every element and connection that no other line names and whose numbers the write rounds */
export function rounded(doc: ValueChainDocument, named: ReadonlySet<string>): string[] {
  const format: string[] = [];
  for (const e of [...doc.elements].sort(byId)) {
    if (named.has(e.id)) continue;
    const position = loose(e.bounds.x) || loose(e.bounds.y);
    const size = loose(e.bounds.width) || loose(e.bounds.height);
    if (!position && !size) continue;
    const what = position && size ? "position and size" : position ? "position" : "size";
    format.push(`rounded ${cut(e.id)}'s ${what} to three decimals, as the format writes it`);
  }
  for (const c of [...doc.connections].sort(byId)) {
    if (named.has(c.id) || !c.waypoints.some((p) => loose(p.x) || loose(p.y))) continue;
    format.push(`rounded ${cut(c.id)}'s route to three decimals, as the format writes it`);
  }
  return format;
}
