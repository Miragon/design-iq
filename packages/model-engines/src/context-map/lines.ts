/**
 * The lines of a Context Map's relationships, and what a slot for a context has
 * to keep clear of (docs/local-designiq-phase-2.md, 3.5). A relationship stores
 * no geometry: @miragon/context-maps-renderer draws a straight line from the
 * middle of one context to the middle of the other, cropped at the borders of
 * both and under every box. So a box on its way hides it, and whatever stands
 * on it there: at each end the direction letter, then the chips of that end's
 * roles side by side in one frame, and in the middle a symmetric pattern's chip.
 *
 * A line is judged with room for every mark it could carry, not for the ones it
 * has: a later `set` gives it a role without placing anything anew. The sizes
 * are the renderer's (its endRoleChips.ts and ContextMapsRenderer.ts, 0.10.1),
 * measured in Chromium on every pattern with every set of roles.
 */
import type { Relationship } from "@miragon/context-maps-schema-model";

import { type Rect, Rectangle } from "../kit/geometry.ts";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** how far a mark reaches to each side of the point of the line it stands on: half its box, rounded up */
interface Reach {
  readonly dx: number;
  readonly dy: number;
}

/** the letter and a symmetric pattern's chip (26 by 19), wherever they stand on the line */
const ALONG: Reach = { dx: 14, dy: 10 };
/** the frame of an end's role chips: OHS and PL side by side (71 by 26 with its border), the widest the rules allow */
const AT_AN_END: Reach = { dx: 36, dy: 13 };
/** how far from a border the middle of the widest frame stands on the line, past the letter */
const END = 58;
/** how long a line has to show to hold the marks of both ends side by side: OHS and PL facing an ACL, on a level line */
const BOTH_ENDS = 157;

/** the part of a line between two of its points, each a fraction of the way along it */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** a straight line between two points */
class Segment {
  readonly #from: Point;
  readonly #to: Point;

  constructor(from: Point, to: Point) {
    this.#from = from;
    this.#to = to;
  }

  get length(): number {
    return Math.hypot(this.#to.x - this.#from.x, this.#to.y - this.#from.y);
  }

  /** the part of the line from `start` to `end`, each a fraction of the way along it */
  part({ start, end }: Span): Segment {
    return new Segment(this.#at(start), this.#at(end));
  }

  /** the part of the line inside `rect`, or undefined where it passes it by or only touches its border */
  inside(rect: Rect): Span | undefined {
    let start = 0;
    let end = 1;
    for (const [at, by, low, high] of [
      [this.#from.x, this.#to.x - this.#from.x, rect.x, rect.x + rect.width],
      [this.#from.y, this.#to.y - this.#from.y, rect.y, rect.y + rect.height],
    ] as const) {
      if (by === 0) {
        if (at <= low || at >= high) return undefined;
        continue;
      }
      start = Math.max(start, Math.min((low - at) / by, (high - at) / by));
      end = Math.min(end, Math.max((low - at) / by, (high - at) / by));
    }
    return start < end ? { start, end } : undefined;
  }

  /** whether a mark of `reach` standing anywhere on the line would overlap `rect` */
  meets(rect: Rect, { dx, dy }: Reach): boolean {
    return (
      this.inside({ x: rect.x - dx, y: rect.y - dy, width: rect.width + 2 * dx, height: rect.height + 2 * dy }) !==
      undefined
    );
  }

  #at(t: number): Point {
    return {
      x: this.#from.x + (this.#to.x - this.#from.x) * t,
      y: this.#from.y + (this.#to.y - this.#from.y) * t,
    };
  }
}

/** a relationship between two boxes, as the renderer draws it */
export class RelationshipLine {
  /** what shows of the line, and its two ends, where role chips stand; none where the boxes overlap or touch */
  readonly #drawn: Segment | undefined;
  readonly #ends: readonly Segment[];

  constructor(from: Rect, to: Rect) {
    const middles = new Segment(
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    );
    const start = middles.inside(from)?.end ?? 0;
    const end = middles.inside(to)?.start ?? 1;
    if (start >= end) {
      this.#ends = [];
      return;
    }
    this.#drawn = middles.part({ start, end });
    const near = Math.min(1, END / this.#drawn.length);
    this.#ends = [this.#drawn.part({ start: 0, end: near }), this.#drawn.part({ start: 1 - near, end: 1 })];
  }

  /** whether the letters and chips of both ends fit on the line, the widest the rules allow */
  get holdsMarks(): boolean {
    return this.#drawn !== undefined && this.#drawn.length >= BOTH_ENDS;
  }

  /** whether `box` lies on the line, or so close that it could cover a letter or a chip on it */
  meets(box: Rect): boolean {
    return (this.#drawn?.meets(box, ALONG) ?? false) || this.#ends.some((end) => end.meets(box, AT_AN_END));
  }
}

/** what a slot is looked for in: the contexts that have a place, by id, and the map's relationships */
export interface Scene {
  readonly boxes: ReadonlyMap<string, Rect>;
  readonly relationships: readonly Relationship[];
}

/** a context that has a place */
interface Placed {
  readonly id: string;
  readonly rect: Rect;
}

/**
 * What lies around the slots tried for one context: the other contexts, the lines
 * between two of them, and the contexts its own lines run to. Those are looked up
 * once for the `region` the slots lie in, so that a sweep over a large map checks
 * the few boxes and lines around it.
 */
export class Surroundings {
  readonly #boxes: readonly Placed[];
  readonly #lines: readonly RelationshipLine[];
  /** where the context's own lines run to: the neighbour its slots are next to, or without one every context it is related to */
  readonly #ends: readonly Placed[];

  constructor({ boxes, relationships }: Scene, id: string, region: Rect, neighbour?: string) {
    const slots = new Rectangle(region);
    const lines: RelationshipLine[] = [];
    const ends = new Map<string, Rect>();
    for (const { from, to } of relationships) {
      if (from === to) continue;
      const a = boxes.get(from);
      const b = boxes.get(to);
      if (from === id || to === id) {
        const [end, rect] = from === id ? [to, b] : [from, a];
        if (rect !== undefined && (neighbour === undefined || end === neighbour)) ends.set(end, rect);
      } else if (a !== undefined && b !== undefined && slots.overlaps(this.#around([a, b]), AT_AN_END.dx)) {
        lines.push(new RelationshipLine(a, b));
      }
    }
    this.#lines = lines;
    this.#ends = [...ends].map(([end, rect]) => ({ id: end, rect }));
    const seen = new Rectangle(this.#around([region, ...ends.values()]));
    this.#boxes = [...boxes]
      .filter(([other, rect]) => other !== id && seen.overlaps(rect, AT_AN_END.dx))
      .map(([other, rect]) => ({ id: other, rect }));
  }

  /** the smallest rect around some */
  #around(rects: readonly Rect[]): Rect {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rects) {
      left = Math.min(left, r.x);
      top = Math.min(top, r.y);
      right = Math.max(right, r.x + r.width);
      bottom = Math.max(bottom, r.y + r.height);
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** the ids of the contexts `slot` would overlap, or come closer to than `margin` (at most the reach of a mark) */
  blockers(slot: Rect, margin: number): string[] {
    const box = new Rectangle(slot);
    return this.#boxes.filter((o) => box.overlaps(o.rect, margin)).map((o) => o.id);
  }

  /** whether `slot` keeps `margin` to every other context */
  free(slot: Rect, margin: number): boolean {
    const box = new Rectangle(slot);
    return !this.#boxes.some((o) => box.overlaps(o.rect, margin));
  }

  /** whether no line between two other contexts runs through `slot` */
  clear(slot: Rect): boolean {
    return !this.#lines.some((line) => line.meets(slot));
  }

  /** whether the context's own lines, drawn from `slot`, hold their marks and run through no other context */
  reaches(slot: Rect): boolean {
    return this.#ends.every((end) => {
      const own = new RelationshipLine(slot, end.rect);
      return own.holdsMarks && !this.#boxes.some((o) => o.id !== end.id && own.meets(o.rect));
    });
  }
}
