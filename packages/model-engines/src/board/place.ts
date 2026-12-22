/**
 * Where the Board engine puts a node (docs/local-designiq-phase-2.md, 3.5 and
 * 4.2), at the op that places it: a new node without a hint goes right of the
 * board's top-level content, top-aligned, 80 away (the first one at the board's
 * origin); `in` a group takes the group's next cell, row by row (three a row,
 * from 32 in and 64 down, 32 apart); a neighbour hint puts the node beside its
 * neighbour, in the neighbour's group, 80 away and aligned with it, a new node's
 * taken slot swept on by 40 (up for `above`, down otherwise), `near` taking the
 * first side free as it is, else the first a sweep frees (right, below, left,
 * above). A move never sweeps past a neighbour (nextTo): past what lies there, the
 * node would stand next to that instead, so a taken slot is no room, naming what
 * lies there. In a
 * group a slot left of or above the group's padding is no room: a group grows to
 * the right and down only, to hold what it holds plus 32, and pushes the nodes
 * it grows into out of its way (right, or down), which may grow their own group
 * in turn, up to PUSHES pushes a change. Sizes are the canvas's defaults (model
 * 800x540, note 280x160, group 640x420); padding and the facing sides of an
 * arrow are the canvas's, ported from when only board-renderer had them, whose
 * helpers import yjs and React (F32); @miragon/board-schema-model exports them
 * since 0.3.0 (NEW_NODE, GROUP_PADDING, facingSides).
 *
 * The two layout modes: `tidy` removes the overlaps among siblings, the innermost
 * groups first, pushing a node right of the one it overlaps in reading order, a
 * group grown to hold its members, up to HOPS hops in all; `repair` turns every
 * arrow to the sides its ends face. Every node whose box changes is named in a
 * format line, in ids and words, never a number of the file.
 *
 * The engine runs on the stdio server's own thread, so no step scans every
 * sibling once per node it moves: a cascade of pushes files the siblings in a
 * grid, tidy's kept boxes are indexed, and the budgets end a pile in no-room.
 *
 * No node goes past BOUND on either axis, as the Context Map's schema model
 * bounds its map: a slot past it is taken, and a placement, push, growth or hop
 * that would cross it is no room, so the engine never writes a number the canvas
 * would not draw (a sum past what JSON keeps is written as null).
 */
import { EngineRefusal } from "../core/contract.ts";
import { type Rect, Rectangle, RectIndex, type Size } from "../kit/geometry.ts";
import { cut, opAt } from "../kit/report.ts";
import type { BoardDoc } from "./doc.ts";
import type { SideHint } from "./ops.ts";

/** a new node's size by its type, the canvas's defaults */
export const SIZES: Readonly<Record<"model" | "text" | "group", Size>> = {
  model: { width: 800, height: 540 },
  text: { width: 280, height: 160 },
  group: { width: 640, height: 420 },
};
/** a group's room around its members: at the sides and below, and on top (its label) */
export const PAD = { side: 32, top: 64 } as const;
/** the gap to a neighbour and to the board's content */
const GAP = 80;
/** the gap between a group's cells, and between a node and one it pushes or tidies off */
const CELL_GAP = 32;
/** how far a sweep steps, and the slots it tries at most */
const STEP = 40;
const TRIES = 50;
/** the room a slot beside a neighbour keeps from the other nodes */
const MARGIN = 32;
/** the cells of a group's row */
const COLUMNS = 3;
/** the pushes one change may make before it is no room */
const PUSHES = 2_000;
/** the hops tidy may make, every node's together, before it is no room: a pile of thousands on one spot */
const HOPS = 1_000_000;

/** the board's bounds: every node's box lies within plus or minus this on both axes, its far edges included */
export const BOUND = 1_000_000;

/** where an op places or moves a node, as a refusal names it; none for a layout */
export interface At {
  readonly op?: number;
  readonly verb: string;
}

/** the origin of a group's coordinates on the board: the top level's is the board's own */
const originOf = (doc: BoardDoc, parent: string | undefined): { x: number; y: number } =>
  parent === undefined ? { x: 0, y: 0 } : doc.abs(parent);

/** whether a box in coordinates with origin `o` lies inside the board's bounds (NaN and Infinity do not) */
const insideAt = (o: { x: number; y: number }, r: Rect): boolean =>
  new Rectangle({ ...r, x: o.x + r.x, y: o.y + r.y }).within(BOUND);

/** whether a box in `parent`'s coordinates lies inside the board's bounds */
export const inBounds = (doc: BoardDoc, parent: string | undefined, r: Rect): boolean =>
  insideAt(originOf(doc, parent), r);

/** no room inside the board's bounds: `what` for what ("for n_x", "to push n_x aside"), `id` the node it names */
export const outOfBounds = (at: At | undefined, what: string, id: string): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    `${at?.op !== undefined ? `${opAt(at.op, at.verb)}: ` : ""}no room ${what} inside the board's bounds; move nodes ` +
      "apart first",
    "model",
    { ...(at?.op !== undefined ? { op: at.op } : {}), ids: [cut(id)] },
  );

/** a side in a report line */
export const SIDE_WORDS: Readonly<Record<SideHint, string>> = {
  rightOf: "right of",
  leftOf: "left of",
  below: "below",
  above: "above",
};

/** an arrow's ends, by the sides the canvas offers */
export type Handle = "top" | "right" | "bottom" | "left";

const centre = (r: Rect): { x: number; y: number } => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** the largest of `values` (a loop: a group's members can outnumber what a spread call takes) */
export function maxOf(values: Iterable<number>): number {
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) if (v > max) max = v;
  return max;
}

/** the smallest of `values` */
export function minOf(values: Iterable<number>): number {
  let min = Number.POSITIVE_INFINITY;
  for (const v of values) if (v < min) min = v;
  return min;
}

/** the sides two boxes face, as the canvas draws an arrow it derives: across where the distance is longer */
export function facing(source: Rect, target: Rect): { sourceHandle: Handle; targetHandle: Handle } {
  const a = centre(source);
  const b = centre(target);
  if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) {
    return b.x >= a.x
      ? { sourceHandle: "right", targetHandle: "left" }
      : { sourceHandle: "left", targetHandle: "right" };
  }
  return b.y >= a.y ? { sourceHandle: "bottom", targetHandle: "top" } : { sourceHandle: "top", targetHandle: "bottom" };
}

/** the boxes of a group's members (or of the top level), but `except` */
const siblings = (doc: BoardDoc, parent: string | undefined, except?: string): Rect[] =>
  doc.childrenOf(parent).flatMap((id) => (id === except ? [] : [doc.rect(id)]));

/** where a new node goes without a hint: right of the top-level content, top-aligned; the origin of an empty board */
export function contentSlot(doc: BoardDoc, size: Size, except?: string): { rect: Rect; empty: boolean } {
  let right = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  for (const id of doc.childrenOf(undefined)) {
    if (id === except) continue;
    const r = doc.rect(id);
    right = Math.max(right, r.x + r.width);
    top = Math.min(top, r.y);
  }
  if (!Number.isFinite(right)) return { rect: { x: 0, y: 0, ...size }, empty: true };
  return { rect: { x: Math.round(right + GAP), y: Math.round(top), ...size }, empty: false };
}

/** a group's next cell for a box of `size`: right of its last row while the row has room, else a new row below */
export function cellSlot(doc: BoardDoc, group: string, size: Size, except?: string): Rect {
  const members = siblings(doc, group, except);
  if (members.length === 0) return { x: PAD.side, y: PAD.top, ...size };
  const lastTop = maxOf(members.map((m) => m.y));
  const row = members.filter((m) => m.y < lastTop + size.height && m.y + m.height > lastTop);
  if (row.length < COLUMNS) {
    const beside = { x: maxOf(row.map((m) => m.x + m.width)) + CELL_GAP, y: lastTop, ...size };
    if (new Rectangle(beside).blocker(members) === undefined) return beside;
  }
  return { x: PAD.side, y: maxOf(members.map((m) => m.y + m.height)) + CELL_GAP, ...size };
}

/** the slot on `side` of `anchor`'s box, GAP away and aligned with it */
function besideOf(a: Rect, size: Size, side: SideHint): Rect {
  return side === "rightOf"
    ? { x: a.x + a.width + GAP, y: a.y, ...size }
    : side === "leftOf"
      ? { x: a.x - GAP - size.width, y: a.y, ...size }
      : side === "below"
        ? { x: a.x, y: a.y + a.height + GAP, ...size }
        : { x: a.x, y: a.y - GAP - size.height, ...size };
}

/**
 * Whether a box in `parent`'s coordinates is a place for a node: inside the
 * board's bounds, and in a group not in its padding on the left or on top (a
 * group grows right and down only)
 */
function placeIn(doc: BoardDoc, parent: string | undefined): (r: Rect) => boolean {
  const origin = originOf(doc, parent);
  const group = parent !== undefined && doc.isGroup(parent);
  return (r) => (!group || (r.x >= PAD.side && r.y >= PAD.top)) && insideAt(origin, r);
}

/**
 * A slot on `side` of `anchor` in the anchor's group, swept until free; a slot
 * past the board's bounds is taken. Undefined when no slot of TRIES is free.
 */
export function sideSlot(
  doc: BoardDoc,
  anchor: string,
  size: Size,
  side: SideHint,
  except?: string,
): { rect: Rect; swept: boolean } | undefined {
  const parent = doc.parentOf(anchor);
  const others = siblings(doc, parent, except);
  const start = besideOf(doc.rect(anchor), size, side);
  const dy = side === "above" ? -STEP : STEP;
  const fits = placeIn(doc, parent);
  for (let i = 0; i < TRIES; i++) {
    const rect = { ...start, y: start.y + i * dy };
    if (fits(rect) && new Rectangle(rect).blocker(others, MARGIN) === undefined) return { rect, swept: i > 0 };
  }
  return undefined;
}

/**
 * A move's slot on `side` of `anchor` in the anchor's group: the one next to it
 * as it is, never swept. Undefined where a node lies there (`taken` gets the ids,
 * in id order), or where the slot is no place (past the bounds, in a group's
 * padding: `taken` stays empty).
 */
export function nextTo(
  doc: BoardDoc,
  anchor: string,
  size: Size,
  side: SideHint,
  except: string,
  taken: string[],
): { rect: Rect; swept: boolean } | undefined {
  const parent = doc.parentOf(anchor);
  const rect = besideOf(doc.rect(anchor), size, side);
  if (!placeIn(doc, parent)(rect)) return undefined;
  for (const id of doc.childrenOf(parent)) {
    if (id !== except && new Rectangle(rect).overlaps(doc.rect(id), MARGIN)) taken.push(id);
  }
  taken.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  return taken.length === 0 ? { rect, swept: false } : undefined;
}

/**
 * No room for `cause`, the mover a cascade of pushes began with (a new node, a
 * moved one, a group that grew), when making room for it would take more than
 * PUSHES pushes: it names the node the caller can move, never a pushed one.
 */
const tooManyPushes = (at: At, cause: string): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    `${at.op !== undefined ? `${opAt(at.op, at.verb)}: ` : ""}no room for ${cut(cause)}: making room for it would ` +
      `push more than ${PUSHES.toLocaleString("en-US")} nodes aside; move nodes apart first`,
    "model",
    { ...(at.op !== undefined ? { op: at.op } : {}), ids: [cut(cause)] },
  );

/** the cell size of a sibling grid, and the most cells a box is filed under before every query checks it */
const GRID_CELL = 512;
const GRID_MAX_CELLS = 256;

/**
 * The members of one group (or of the top level), filed by the grid cells their
 * boxes cover, so that a cascade of pushes looks at each pushed node's
 * neighbourhood, not at every sibling. Kept current as a sibling moves.
 */
class SiblingGrid {
  readonly #cells = new Map<string, Set<string>>();
  readonly #oversized = new Set<string>();
  readonly #boxes = new Map<string, Rect>();

  constructor(doc: BoardDoc, parent: string | undefined) {
    for (const id of doc.childrenOf(parent)) this.set(id, doc.rect(id));
  }

  /** the cells a box covers, or undefined for a box too large (or not finite) to file */
  #keys(r: Rect): string[] | undefined {
    const [x0, x1] = [Math.floor(r.x / GRID_CELL), Math.floor((r.x + r.width) / GRID_CELL)];
    const [y0, y1] = [Math.floor(r.y / GRID_CELL), Math.floor((r.y + r.height) / GRID_CELL)];
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= GRID_MAX_CELLS)) return undefined;
    // a negative size (a board file may hold one) can leave a box no column or no row of cells, however many of the
    // other: it lies under none, and its count of none passed the check above
    if (x1 < x0 || y1 < y0) return [];
    const keys: string[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x},${y}`);
    return keys;
  }

  set(id: string, r: Rect): void {
    const old = this.#boxes.get(id);
    if (old !== undefined) {
      this.#oversized.delete(id);
      for (const key of this.#keys(old) ?? []) this.#cells.get(key)?.delete(id);
    }
    this.#boxes.set(id, r);
    const keys = this.#keys(r);
    if (keys === undefined) {
      this.#oversized.add(id);
      return;
    }
    for (const key of keys) {
      const cell = this.#cells.get(key);
      if (cell) cell.add(id);
      else this.#cells.set(key, new Set([id]));
    }
  }

  /** the siblings whose boxes overlap `r`, by id */
  overlapping(r: Rect): string[] {
    const found = new Set<string>();
    const check = (id: string): void => {
      if (!found.has(id) && new Rectangle(r).overlaps(this.#boxes.get(id)!)) found.add(id);
    };
    for (const id of this.#oversized) check(id);
    const keys = this.#keys(r);
    if (keys === undefined) for (const id of this.#boxes.keys()) check(id);
    else for (const key of keys) for (const id of this.#cells.get(key) ?? []) check(id);
    return [...found].sort();
  }
}

/**
 * The siblings a mover overlaps, by id: a scan of the group's members while a
 * level has a node or two to settle, a SiblingGrid once a cascade of pushes
 * begins (or a level starts with many movers), so that no change scans every
 * sibling once per pushed node.
 */
class Siblings {
  readonly #doc: BoardDoc;
  readonly #parent: string | undefined;
  #grid: SiblingGrid | undefined;

  constructor(doc: BoardDoc, parent: string | undefined, movers: number) {
    this.#doc = doc;
    this.#parent = parent;
    if (movers > 4) this.#grid = new SiblingGrid(doc, parent);
  }

  overlapping(r: Rect): string[] {
    if (this.#grid) return this.#grid.overlapping(r);
    return this.#doc
      .childrenOf(this.#parent)
      .filter((id) => new Rectangle(r).overlaps(this.#doc.rect(id)))
      .sort();
  }

  /** a sibling pushed to its new box */
  moved(id: string): void {
    this.#grid ??= new SiblingGrid(this.#doc, this.#parent);
    this.#grid.set(id, this.#doc.rect(id));
  }
}

/**
 * After nodes of one group (or of the top level) moved or grew, from the boxes in
 * `before` (none for a node that is new there): the siblings they newly overlap
 * pushed out of their way (right where a sibling lay right of the old box, else
 * down), the group grown to hold every node that moved in it, and so on up to the
 * top level. Format lines for every push and every growth.
 */
export function settle(doc: BoardDoc, before: ReadonlyMap<string, Rect | undefined>, format: string[], at: At): void {
  let movers = new Map(before);
  let budget = PUSHES;
  for (;;) {
    const first = movers.keys().next().value;
    if (first === undefined) return;
    const parent = doc.parentOf(first);
    const siblings = new Siblings(doc, parent, movers.size);
    const origin = originOf(doc, parent);
    const queue = [...movers.keys()];
    const was = new Map(movers);
    const moved = new Set(movers.keys());
    // the mover each pushed node makes room for, at the cascade's start: what a refusal names
    const cause = new Map(queue.map((m) => [m, m]));
    // the pushed nodes queue up behind the movers; an index, since a cascade can queue thousands
    for (let next = 0; next < queue.length; next++) {
      const m = queue[next]!;
      const mr = doc.rect(m);
      const mb = was.get(m);
      // a push moves a sibling off `mr`, so the siblings `mr` overlaps stay those it overlaps now
      for (const s of siblings.overlapping(mr)) {
        if (s === m) continue;
        const sr = doc.rect(s);
        if (mb !== undefined && new Rectangle(mb).overlaps(sr)) continue;
        if (--budget < 0) throw tooManyPushes(at, cause.get(m)!);
        const right = mb === undefined ? sr.x >= mr.x : sr.x >= mb.x + mb.width;
        const x = Math.round(right ? mr.x + mr.width + CELL_GAP : sr.x);
        const y = Math.round(right ? sr.y : mr.y + mr.height + CELL_GAP);
        if (!insideAt(origin, { ...sr, x, y })) throw outOfBounds(at, `to push ${cut(s)} aside`, s);
        doc.moveTo(s, x, y);
        siblings.moved(s);
        format.push(`moved ${cut(s)} ${right ? "right" : "down"} to make room for ${cut(m)}`);
        was.set(s, sr);
        moved.add(s);
        cause.set(s, cause.get(m)!);
        queue.push(s);
      }
    }
    const grown = grow(doc, parent, moved, format, (cause) => `grew ${cut(parent!)} to hold ${cut(cause)}`, at);
    if (grown === undefined) return;
    movers = new Map([[parent!, grown]]);
  }
}

/**
 * A group grown, right and down only, to hold `members` plus its padding; the
 * format line names the first member it grows for. Answers the group's box
 * before it grew, or undefined when it holds them as it is (or is no group). A
 * group that would grow past the board's bounds is no room.
 */
function grow(
  doc: BoardDoc,
  group: string | undefined,
  members: Iterable<string>,
  format: string[],
  line: (cause: string) => string,
  at: At | undefined,
): Rect | undefined {
  if (group === undefined || !doc.isGroup(group)) return undefined;
  const box = doc.rect(group);
  let width = box.width;
  let height = box.height;
  let cause: string | undefined;
  for (const id of members) {
    const r = doc.rect(id);
    if (r.x + r.width + PAD.side > width || r.y + r.height + PAD.side > height) cause ??= id;
    width = Math.max(width, r.x + r.width + PAD.side);
    height = Math.max(height, r.y + r.height + PAD.side);
  }
  if (cause === undefined) return undefined;
  const grown = { ...box, width: Math.round(width), height: Math.round(height) };
  if (!inBounds(doc, doc.parentOf(group), grown)) throw outOfBounds(at, `for ${cut(group)} to grow`, group);
  doc.resize(group, width, height);
  format.push(line(cause));
  return box;
}

/**
 * After nodes joined `group` where they lie on the board (an ungroup or a removed
 * group gave them to it): nothing is pushed, since they stay where they were, but
 * the group grows to hold them, and settles as any group that grew.
 */
export function hold(
  doc: BoardDoc,
  group: string | undefined,
  members: readonly string[],
  format: string[],
  at: At,
): void {
  const grown = grow(doc, group, members, format, (cause) => `grew ${cut(group!)} to hold ${cut(cause)}`, at);
  if (grown !== undefined) settle(doc, new Map([[group!, grown]]), format, at);
}

const byReadingOrder =
  (doc: BoardDoc) =>
  (a: string, b: string): number => {
    const ra = doc.rect(a);
    const rb = doc.rect(b);
    return ra.x - rb.x || ra.y - rb.y || (a < b ? -1 : a > b ? 1 : 0);
  };

/**
 * tidy: the members of every group, the innermost groups first, then the top
 * level; in reading order a node that overlaps one already kept goes right past
 * it until it overlaps none, a group moving with its members; a group then grows
 * to hold its members.
 */
export function tidy(doc: BoardDoc): string[] {
  const format: string[] = [];
  let budget = HOPS;
  const depth = (id: string | undefined): number => (id === undefined ? 0 : 1 + doc.ancestorsOf(id).length);
  const parents = new Set<string | undefined>([undefined]);
  for (const id of doc.drawn()) {
    const parent = doc.parentOf(id);
    if (parent !== undefined) parents.add(parent);
  }
  const ordered = [...parents].sort(
    (a, b) => depth(b) - depth(a) || ((a ?? "") < (b ?? "") ? -1 : (a ?? "") > (b ?? "") ? 1 : 0),
  );
  for (const parent of ordered) {
    const kept = new RectIndex<string>();
    const origin = originOf(doc, parent);
    for (const id of [...doc.childrenOf(parent)].sort(byReadingOrder(doc))) {
      // the hops on a box of its own, written once: integers, as moveTo writes them
      let rect = doc.rect(id);
      let first: string | undefined;
      for (;;) {
        const hit = kept.first(rect);
        if (hit === undefined) break;
        if (--budget < 0) {
          throw new EngineRefusal(
            "no-room",
            `too many overlaps to tidy in one pass (${cut(id)} among them); move nodes apart first`,
            "model",
            { ids: [cut(id)] },
          );
        }
        first ??= hit.value;
        rect = { ...rect, x: Math.round(hit.rect.x + hit.rect.width + CELL_GAP), y: Math.round(rect.y) };
        if (!insideAt(origin, rect)) throw outOfBounds(undefined, `to tidy ${cut(id)}`, id);
      }
      if (first !== undefined) {
        doc.moveTo(id, rect.x, rect.y);
        format.push(`moved ${cut(id)} right, off its overlap with ${cut(first)}`);
      }
      kept.add(rect, id);
    }
    grow(doc, parent, doc.childrenOf(parent), format, () => `grew ${cut(parent!)} to hold its members`, undefined);
  }
  return format;
}

/**
 * The arrows whose ends face other sides than they leave and reach: every arrow
 * between two drawn nodes when `ends` is undefined (repair), else those with an
 * end in `ends` (the nodes a change moved); `fresh` arrows are turned without a
 * line (their created line says enough). Answers the format lines.
 */
export function turnArrows(doc: BoardDoc, ends: ReadonlySet<string> | undefined, fresh: ReadonlySet<string>): string[] {
  const format: string[] = [];
  if (ends !== undefined && ends.size === 0 && fresh.size === 0) return format;
  for (const [id, a] of doc.elements) {
    if (!doc.isArrow(id)) continue;
    const source = a.source as string;
    const target = a.target as string;
    if (source === target || !doc.isDrawn(source) || !doc.isDrawn(target)) continue;
    if (ends !== undefined && !fresh.has(id) && !ends.has(source) && !ends.has(target)) continue;
    const sides = facing(doc.abs(source), doc.abs(target));
    if (a.sourceHandle === sides.sourceHandle && a.targetHandle === sides.targetHandle) continue;
    a.sourceHandle = sides.sourceHandle;
    a.targetHandle = sides.targetHandle;
    if (!fresh.has(id))
      format.push(`turned ${cut(id)} to face its ends: ${sides.sourceHandle} to ${sides.targetHandle}`);
  }
  return format;
}
