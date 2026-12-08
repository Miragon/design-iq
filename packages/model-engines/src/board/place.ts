/**
 * Where the Board engine puts a node (docs/local-designiq-phase-2.md, 3.5 and
 * 4.2), at the op that places it: a new node without a hint goes right of the
 * board's top-level content, top-aligned, 80 away (the first one at the board's
 * origin); `in` a group takes the group's next cell, row by row (three a row,
 * from 32 in and 64 down, 32 apart); a neighbour hint puts the node beside its
 * neighbour, in the neighbour's group, 80 away and aligned with it, a taken slot
 * swept on by 40 (up for `above`, down otherwise), `near` taking the first side
 * free as it is, else the first a sweep frees (right, below, left, above). In a
 * group a slot left of or above the group's padding is no room: a group grows to
 * the right and down only, to hold what it holds plus 32, and pushes the nodes
 * it grows into out of its way (right, or down), which may grow their own group
 * in turn. Sizes are the canvas's defaults (model 800x540, note 280x160, group
 * 640x420); padding and the facing sides of an arrow are the canvas's
 * (board-renderer's helpers import yjs and React, F32, so they are ported).
 *
 * The two layout modes: `tidy` removes the overlaps among siblings, the innermost
 * groups first, pushing a node right of the one it overlaps in reading order, a
 * group grown to hold its members; `repair` turns every arrow to the sides its
 * ends face. Every node whose box changes is named in a format line, in ids and
 * words, never a number of the file.
 */
import { EngineRefusal } from "../core/contract.ts";
import { blocker, overlaps, type Rect, RectIndex, type Size } from "../kit/geometry.ts";
import { cut } from "../kit/report.ts";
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

/** the order `near` tries the sides in */
export const NEAR: readonly SideHint[] = ["rightOf", "below", "leftOf", "above"];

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
  const lastTop = Math.max(...members.map((m) => m.y));
  const row = members.filter((m) => m.y < lastTop + size.height && m.y + m.height > lastTop);
  if (row.length < COLUMNS) {
    const beside = { x: Math.max(...row.map((m) => m.x + m.width)) + CELL_GAP, y: lastTop, ...size };
    if (blocker(beside, members) === undefined) return beside;
  }
  return { x: PAD.side, y: Math.max(...members.map((m) => m.y + m.height)) + CELL_GAP, ...size };
}

/** a slot on `side` of `anchor` in the anchor's group, swept until free; undefined when no slot of TRIES is */
export function sideSlot(
  doc: BoardDoc,
  anchor: string,
  size: Size,
  side: SideHint,
  except?: string,
): { rect: Rect; swept: boolean } | undefined {
  const a = doc.rect(anchor);
  const parent = doc.parentOf(anchor);
  const others = siblings(doc, parent, except);
  const start: Rect =
    side === "rightOf"
      ? { x: a.x + a.width + GAP, y: a.y, ...size }
      : side === "leftOf"
        ? { x: a.x - GAP - size.width, y: a.y, ...size }
        : side === "below"
          ? { x: a.x, y: a.y + a.height + GAP, ...size }
          : { x: a.x, y: a.y - GAP - size.height, ...size };
  const dy = side === "above" ? -STEP : STEP;
  // in a group, a slot in its padding on the left or on top is no room: a group grows right and down only
  const inside = (r: Rect): boolean =>
    parent === undefined || !doc.isGroup(parent) || (r.x >= PAD.side && r.y >= PAD.top);
  for (let i = 0; i < TRIES; i++) {
    const rect = { ...start, y: start.y + i * dy };
    if (inside(rect) && blocker(rect, others, MARGIN) === undefined) return { rect, swept: i > 0 };
  }
  return undefined;
}

/** no room to grow a group or push a node: a change that would push without end */
const noRoomToGrow = (op: number | undefined, verb: string, group: string): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    `${op !== undefined ? `op ${op} (${verb}): ` : ""}no room for ${cut(group)} to grow; move nodes apart first`,
    "model",
    { ...(op !== undefined ? { op } : {}), ids: [cut(group)] },
  );

/**
 * After nodes of one group (or of the top level) moved or grew, from the boxes in
 * `before` (none for a node that is new there): the siblings they newly overlap
 * pushed out of their way (right where a sibling lay right of the old box, else
 * down), the group grown to hold every node that moved in it, and so on up to the
 * top level. Format lines for every push and every growth.
 */
export function settle(
  doc: BoardDoc,
  before: ReadonlyMap<string, Rect | undefined>,
  format: string[],
  at: { op?: number; verb: string },
): void {
  let movers = new Map(before);
  let budget = PUSHES;
  for (;;) {
    const first = movers.keys().next().value;
    if (first === undefined) return;
    const parent = doc.parentOf(first);
    const queue = [...movers.keys()];
    const was = new Map(movers);
    const moved = new Set(movers.keys());
    while (queue.length > 0) {
      const m = queue.shift()!;
      const mr = doc.rect(m);
      const mb = was.get(m);
      for (const s of [...doc.childrenOf(parent)].sort()) {
        if (s === m) continue;
        const sr = doc.rect(s);
        if (!overlaps(mr, sr) || (mb !== undefined && overlaps(mb, sr))) continue;
        if (--budget < 0) throw noRoomToGrow(at.op, at.verb, parent ?? m);
        const right = mb === undefined ? sr.x >= mr.x : sr.x >= mb.x + mb.width;
        if (right) doc.moveTo(s, mr.x + mr.width + CELL_GAP, sr.y);
        else doc.moveTo(s, sr.x, mr.y + mr.height + CELL_GAP);
        format.push(`moved ${cut(s)} ${right ? "right" : "down"} to make room for ${cut(m)}`);
        was.set(s, sr);
        moved.add(s);
        queue.push(s);
      }
    }
    if (parent === undefined || !doc.isGroup(parent)) return;
    const box = doc.rect(parent);
    let width = box.width;
    let height = box.height;
    let cause: string | undefined;
    for (const id of moved) {
      const r = doc.rect(id);
      if (r.x + r.width + PAD.side > width || r.y + r.height + PAD.side > height) cause ??= id;
      width = Math.max(width, r.x + r.width + PAD.side);
      height = Math.max(height, r.y + r.height + PAD.side);
    }
    if (cause === undefined) return;
    doc.resize(parent, width, height);
    format.push(`grew ${cut(parent)} to hold ${cut(cause)}`);
    movers = new Map([[parent, box]]);
  }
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
    for (const id of [...doc.childrenOf(parent)].sort(byReadingOrder(doc))) {
      let first: string | undefined;
      for (;;) {
        const hit = kept.first(doc.rect(id))?.value;
        if (hit === undefined) break;
        first ??= hit;
        const h = doc.rect(hit);
        doc.moveTo(id, h.x + h.width + CELL_GAP, doc.rect(id).y);
      }
      if (first !== undefined) format.push(`moved ${cut(id)} right, off its overlap with ${cut(first)}`);
      kept.add(doc.rect(id), id);
    }
    if (parent === undefined || !doc.isGroup(parent)) continue;
    const box = doc.rect(parent);
    let width = box.width;
    let height = box.height;
    for (const id of doc.childrenOf(parent)) {
      const r = doc.rect(id);
      width = Math.max(width, r.x + r.width + PAD.side);
      height = Math.max(height, r.y + r.height + PAD.side);
    }
    if (width === box.width && height === box.height) continue;
    doc.resize(parent, width, height);
    format.push(`grew ${cut(parent)} to hold its members`);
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
