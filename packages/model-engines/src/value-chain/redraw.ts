/**
 * The Value Chain's `redraw` (docs/local-designiq-phase-2.md, 3.5's Value Chain
 * row): the value chain drawn anew from its connections, as the modeler's append
 * rules would have drawn it.
 *
 * - The sequence chain in a row: a top step (one under no parent) that no other
 *   top step precedes starts a row, in reading order, and the row goes on with
 *   its successor highest up (then furthest left), 45 right of it; every other
 *   successor starts a row of its own below, 45 right of the step it follows. A
 *   top step on no chain is a row of its own.
 * - Sub-steps under their parent: a column right of its middle (10 past it, as
 *   the modeler appends a first child), 45 below it and 30 apart, each with its
 *   own sub-steps and org units under it; the rake the canvas draws to a column
 *   runs down from the parent's middle.
 * - Org units under their step: one centred 45 below a step without sub-steps,
 *   more of them in a row 20 apart; at the head of the column under a step with
 *   sub-steps. An org unit no step is assigned is in a last row of its own.
 *
 * Rows lie 60 apart, every block of a row (a step with all it holds) clear of
 * the one before it by 45; the drawing keeps the top-left corner of the value
 * chain (rounded), moved inside the format's bounds where it would leave them,
 * and a drawing larger than the bounds is no-room. Every connection is routed
 * anew from mid to mid, by the ported layouter (layout.ts), as the canvas draws a
 * new connection. A step under several parents is drawn under the first one
 * reached, an org unit assigned to several steps under the first; a hierarchy
 * running in a circle (which the format reads) is drawn from the step that comes
 * first in reading order. Linear in the elements and connections, save the sorts.
 * Pure.
 */
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

import { EngineRefusal, type ToolWords } from "../core/contract.ts";
import { cut } from "../kit/report.ts";
import { layoutConnection, routing, type VcShape } from "./layout.ts";
import { APPEND_GAP, byReadingOrder, type Pass, samePoints, settled } from "./place.ts";
import type { Chain } from "./read.ts";

/** the gap between two rows, between a step's column members, and between org units in a row */
const ROW_GAP = 60;
const COLUMN_GAP = 30;
const ORG_GAP = 20;
/** how far right of its parent's middle a column of sub-steps starts (the modeler's first child) */
const COLUMN_OFFSET = 10;

/** where an element lies relative to the step it is drawn under */
interface Offset {
  readonly parent: VcShape;
  readonly dx: number;
  readonly dy: number;
}

/** what a step holds below it, relative to its corner: the left and right edge, the bottom */
interface Extent {
  readonly minX: number;
  readonly maxX: number;
  readonly bottom: number;
  /** whether anything lies below the step */
  readonly body: boolean;
}

const isStep = (s: VcShape): boolean => s.type === "step";

/** the steps and org units drawn under `s`, before any of them is laid out: its column, in reading order */
function heldBy(s: VcShape, claimed: Set<VcShape>): { kids: VcShape[]; orgs: VcShape[] } {
  const kids: VcShape[] = [];
  const orgs: VcShape[] = [];
  for (const r of s.outgoing) {
    if (r.type === "hierarchy" && isStep(r.target) && !claimed.has(r.target)) {
      claimed.add(r.target);
      kids.push(r.target);
    }
  }
  for (const r of [...s.outgoing, ...s.incoming]) {
    if (r.type !== "assignment") continue;
    const other = r.source === s ? r.target : r.source;
    if (other.type === "orgUnit" && !claimed.has(other)) {
      claimed.add(other);
      orgs.push(other);
    }
  }
  return { kids: kids.sort(byReadingOrder), orgs: orgs.sort(byReadingOrder) };
}

/**
 * The block of `head`: every step and org unit it holds claimed (pre-order: a
 * step takes what its parent did not), and each placed relative to the step it
 * is drawn under (post-order). `order`: every member, parents before children.
 */
function blockOf(head: VcShape, claimed: Set<VcShape>, offsets: Map<VcShape, Offset>, order: VcShape[]): Extent {
  claimed.add(head);
  const steps: VcShape[] = [head];
  const held = new Map<VcShape, { kids: VcShape[]; orgs: VcShape[] }>();
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const h = heldBy(s, claimed);
    held.set(s, h);
    steps.push(...h.kids);
  }
  const extents = new Map<VcShape, Extent>();
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]!;
    const { kids, orgs } = held.get(s)!;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let bottom = s.height;
    const top = Math.ceil(s.height + APPEND_GAP);
    if (kids.length === 0) {
      let x = Math.round(s.width / 2 - (orgs[0]?.width ?? 0) / 2);
      for (const o of orgs) {
        offsets.set(o, { parent: s, dx: x, dy: top });
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x + o.width);
        bottom = Math.max(bottom, top + o.height);
        x = Math.ceil(x + o.width + ORG_GAP);
      }
    } else {
      const column = Math.round(s.width / 2) + COLUMN_OFFSET;
      let y = top;
      for (const o of orgs) {
        offsets.set(o, { parent: s, dx: column, dy: y });
        minX = Math.min(minX, column);
        maxX = Math.max(maxX, column + o.width);
        bottom = Math.max(bottom, y + o.height);
        y = Math.ceil(y + o.height + COLUMN_GAP);
      }
      for (const k of kids) {
        const e = extents.get(k)!;
        const dx = column - Math.min(0, e.minX);
        offsets.set(k, { parent: s, dx, dy: y });
        minX = Math.min(minX, dx + e.minX);
        maxX = Math.max(maxX, dx + e.maxX);
        bottom = Math.max(bottom, y + e.bottom);
        y = Math.ceil(y + e.bottom + COLUMN_GAP);
      }
    }
    const body = orgs.length + kids.length > 0;
    extents.set(s, {
      minX: body ? Math.min(0, minX) : 0,
      maxX: body ? Math.max(s.width, maxX) : s.width,
      bottom,
      body,
    });
  }
  // every member after the step it is drawn under: the steps in pre-order, each followed by its org units
  for (const s of steps) {
    order.push(s);
    order.push(...held.get(s)!.orgs);
  }
  return extents.get(head)!;
}

/** redraw (see the header) */
export function redraw(chain: Chain, words: ToolWords): Pass {
  const format: string[] = [];
  const named = new Set<string>();
  const shapes = [...chain.shapes.values()];
  if (shapes.length === 0) return { format, named };

  const claimed = new Set<VcShape>();
  const offsets = new Map<VcShape, Offset>();
  const order: VcShape[] = [];
  const rowOf = new Map<VcShape, number>();
  /** where each element lies in the drawing, relative to its top-left corner */
  const at = new Map<VcShape, { x: number; y: number }>();
  /** how many rows are drawn, and where the next one goes */
  let rows = 0;
  let nextY = 0;

  const tops = shapes.filter((s) => isStep(s) && !s.incoming.some((r) => r.type === "hierarchy")).sort(byReadingOrder);
  const isTop = new Set(tops);
  /** the steps a row may go on with: top steps, or, for a hierarchy in a circle, any step not drawn yet */
  let free = (s: VcShape): boolean => isTop.has(s) && !claimed.has(s);

  /** a row from `first`, its left edge at `left`; its other successors start rows queued after it */
  const queue: { first: VcShape; after: VcShape }[] = [];
  const rowFrom = (first: VcShape, left: number): void => {
    const y = nextY;
    let heads = 0;
    let headRight = Number.NEGATIVE_INFINITY;
    let bodyRight = Number.NEGATIVE_INFINITY;
    let bodyTop = Number.POSITIVE_INFINITY;
    let height = 0;
    for (let s: VcShape | undefined = first; s !== undefined;) {
      const e = blockOf(s, claimed, offsets, order);
      let x = left - e.minX;
      if (heads > 0) {
        x = Math.max(x, Math.ceil(headRight + APPEND_GAP - e.minX));
        if (e.body && Number.isFinite(bodyRight)) x = Math.max(x, Math.ceil(bodyRight + APPEND_GAP - e.minX));
        if (s.height > bodyTop) x = Math.max(x, Math.ceil(bodyRight + APPEND_GAP));
      }
      heads++;
      at.set(s, { x, y });
      rowOf.set(s, rows + 1);
      headRight = Math.max(headRight, x + s.width);
      if (e.body) {
        bodyRight = Math.max(bodyRight, x + e.maxX);
        bodyTop = Math.min(bodyTop, s.height + APPEND_GAP);
      }
      height = Math.max(height, e.bottom);
      const next = s.outgoing
        .filter((r) => r.type === "sequence" && free(r.target))
        .map((r) => r.target)
        .sort(byReadingOrder);
      for (const branch of next.slice(1)) queue.push({ first: branch, after: s });
      s = next[0];
    }
    rows++;
    nextY = Math.ceil(y + height + ROW_GAP);
  };
  const drain = (): void => {
    while (queue.length > 0) {
      const { first, after } = queue.shift()!;
      if (!free(first)) continue;
      const pred = at.get(after)!;
      rowFrom(first, Math.ceil(pred.x + after.width + APPEND_GAP));
    }
  };

  const preceded = (s: VcShape): boolean => s.incoming.some((r) => r.type === "sequence" && isTop.has(r.source));
  for (const s of tops) {
    if (preceded(s) || !free(s)) continue;
    rowFrom(s, 0);
    drain();
  }
  for (const s of tops) {
    if (!free(s)) continue;
    rowFrom(s, 0);
    drain();
  }
  // a hierarchy in a circle: every step in it has a parent, so none is a top step
  free = (s: VcShape): boolean => isStep(s) && !claimed.has(s);
  for (const s of shapes.filter(isStep).sort(byReadingOrder)) {
    if (!free(s)) continue;
    rowFrom(s, 0);
    drain();
  }
  // the org units no step holds
  const loose = shapes.filter((s) => !claimed.has(s)).sort(byReadingOrder);
  if (loose.length > 0) {
    let x = 0;
    for (const o of loose) {
      at.set(o, { x, y: nextY });
      rowOf.set(o, rows + 1);
      x = Math.ceil(x + o.width + ORG_GAP);
    }
  }

  // every member at its parent's place plus its offset (parents come first in `order`)
  for (const s of order) {
    const o = offsets.get(s);
    if (o === undefined) continue;
    const p = at.get(o.parent)!;
    at.set(s, { x: p.x + o.dx, y: p.y + o.dy });
  }

  // the drawing at the value chain's top-left corner, inside the bounds
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let drawnLeft = Number.POSITIVE_INFINITY;
  let drawnTop = Number.POSITIVE_INFINITY;
  let drawnRight = Number.NEGATIVE_INFINITY;
  let drawnBottom = Number.NEGATIVE_INFINITY;
  for (const s of shapes) {
    x0 = Math.min(x0, s.x);
    y0 = Math.min(y0, s.y);
    const p = at.get(s)!;
    drawnLeft = Math.min(drawnLeft, p.x);
    drawnTop = Math.min(drawnTop, p.y);
    drawnRight = Math.max(drawnRight, p.x + s.width);
    drawnBottom = Math.max(drawnBottom, p.y + s.height);
  }
  const fit = (corner: number, low: number, high: number): number | undefined =>
    high - low > 2 * COORDINATE_LIMIT
      ? undefined
      : Math.min(Math.max(Math.round(corner), -COORDINATE_LIMIT), Math.floor(COORDINATE_LIMIT - (high - low))) - low;
  const dx = fit(x0, drawnLeft, drawnRight);
  const dy = fit(y0, drawnTop, drawnBottom);
  if (dx === undefined || dy === undefined) {
    throw new EngineRefusal(
      "no-room",
      `redraw: the value chain drawn anew would not fit inside the format's bounds; move elements with ${words.edit} ` +
        "or tidy instead",
      "model",
    );
  }

  const lines = (s: VcShape): void => {
    const p = at.get(s)!;
    const x = p.x + dx;
    const y = p.y + dy;
    if (x === s.x && y === s.y) return;
    s.x = x;
    s.y = y;
    named.add(s.id);
    const o = offsets.get(s);
    format.push(
      o === undefined
        ? `redrew ${cut(s.id)} in row ${rowOf.get(s)}`
        : `redrew ${cut(s.id)} ${s.type === "orgUnit" ? "below" : "under"} ${cut(o.parent.id)}`,
    );
  };
  for (const s of [...order, ...loose]) lines(s);

  // every connection from mid to mid, as the canvas draws a new one
  const pass = routing();
  for (const route of chain.routes) {
    const points = settled(route, layoutConnection(route, { waypoints: [] }, pass), "redraw", words);
    if (samePoints(points, route.waypoints)) continue;
    route.waypoints = points;
    named.add(route.id);
    format.push(`re-routed ${cut(route.id)} anew`);
  }
  return { format, named };
}
