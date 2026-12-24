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
import { type Rect, Rectangle } from "@miragon/modeler-operations";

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

/** a part of a line, each end a fraction of the way along it */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** the values between two, neither of them included */
interface Range {
  readonly low: number;
  readonly high: number;
}

/** a straight line between two points */
class Segment {
  readonly #from: Point;
  readonly #to: Point;

  constructor(from: Point, to: Point) {
    this.#from = from;
    this.#to = to;
  }

  /** the part of a line on which one coordinate, `at` where it starts and `by` more where it ends, lies in `range` */
  static #while(at: number, by: number, { low, high }: Range): Span | undefined {
    if (by === 0) return at > low && at < high ? { start: 0, end: 1 } : undefined;
    const [a, b] = [(low - at) / by, (high - at) / by];
    const [start, end] = [Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))];
    return start < end ? { start, end } : undefined;
  }

  get length(): number {
    return Math.hypot(this.#to.x - this.#from.x, this.#to.y - this.#from.y);
  }

  part({ start, end }: Span): Segment {
    return new Segment(this.#at(start), this.#at(end));
  }

  /** the part of the line inside `rect`, or undefined where it passes it by or only touches its border */
  inside(rect: Rect): Span | undefined {
    const [from, to] = [this.#from, this.#to];
    const x = Segment.#while(from.x, to.x - from.x, { low: rect.x, high: rect.x + rect.width });
    const y = x && Segment.#while(from.y, to.y - from.y, { low: rect.y, high: rect.y + rect.height });
    if (x === undefined || y === undefined) return undefined;
    const [start, end] = [Math.max(x.start, y.start), Math.min(x.end, y.end)];
    return start < end ? { start, end } : undefined;
  }

  /** from the line's highest point to its lowest while its x lies in `range`; undefined where it never does */
  heights(range: Range): Range | undefined {
    const span = Segment.#while(this.#from.x, this.#to.x - this.#from.x, range);
    if (span === undefined) return undefined;
    const [a, b] = [this.#at(span.start).y, this.#at(span.end).y];
    return { low: Math.min(a, b), high: Math.max(a, b) };
  }

  #at(t: number): Point {
    return {
      x: this.#from.x + (this.#to.x - this.#from.x) * t,
      y: this.#from.y + (this.#to.y - this.#from.y) * t,
    };
  }
}

/** where a box lies across and how high it is, wherever it stands up or down there */
type Column = Omit<Rect, "y">;

/** a relationship between two boxes, as the renderer draws it */
export class RelationshipLine {
  /**
   * what shows of the line, and its two ends, where role chips stand, each with the reach of what stands on it; none
   * where the boxes overlap or touch
   */
  readonly #parts: readonly { readonly line: Segment; readonly reach: Reach }[];

  constructor(from: Rect, to: Rect) {
    const middles = new Segment(
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    );
    const start = middles.inside(from)?.end ?? 0;
    const end = middles.inside(to)?.start ?? 1;
    if (start >= end) {
      this.#parts = [];
      return;
    }
    const drawn = middles.part({ start, end });
    const near = Math.min(1, END / drawn.length);
    this.#parts = [
      { line: drawn, reach: ALONG },
      { line: drawn.part({ start: 0, end: near }), reach: AT_AN_END },
      { line: drawn.part({ start: 1 - near, end: 1 }), reach: AT_AN_END },
    ];
  }

  /** whether the letters and chips of both ends fit on the line, the widest the rules allow */
  get holdsMarks(): boolean {
    return this.#parts.length > 0 && this.#parts[0]!.line.length >= BOTH_ENDS;
  }

  /** the heights of the line where anything on it could reach into a column; undefined where it runs past that */
  #beside({ x, width }: Column): Range | undefined {
    return this.#parts[0]?.line.heights({ low: x - AT_AN_END.dx, high: x + width + AT_AN_END.dx });
  }

  /**
   * the ranges of y at which a box in `column` meets the line, added to `ranges`: one test for every slot of a sweep,
   * which differ in nothing else
   */
  blocks(column: Column, ranges: Range[]): Range[] {
    if (this.#beside(column) === undefined) return ranges;
    const { x, width, height } = column;
    for (const { line, reach } of this.#parts) {
      const at = line.heights({ low: x - reach.dx, high: x + width + reach.dx });
      if (at !== undefined) ranges.push({ low: at.low - reach.dy - height, high: at.high + reach.dy });
    }
    return ranges;
  }

  /** whether a box inside `region` can lie on the line: a quick no for most lines of a large map */
  comesNear(region: Rect): boolean {
    const at = this.#beside(region);
    return at !== undefined && at.high + AT_AN_END.dy > region.y && at.low - AT_AN_END.dy < region.y + region.height;
  }

  /** whether `box` lies on the line, or so close that it could cover a letter or a chip on it */
  meets(box: Rect): boolean {
    return this.blocks(box, []).some(({ low, high }) => box.y > low && box.y < high);
  }
}

/** a context that has a place */
export interface Placed {
  readonly id: string;
  readonly rect: Rect;
}

/** a relationship and its line, drawn once both its contexts have a place */
interface Drawn {
  readonly from: string;
  readonly to: string;
  line?: RelationshipLine;
}

/**
 * What a slot is looked for in: the contexts that have a place, not those whose
 * place is still to be found or about to change, and the lines between them, each
 * drawn once however many contexts are placed. Without relationships it is the
 * scene of the rule that looks at the contexts alone.
 */
export class Scene {
  readonly #boxes: Map<string, Rect>;
  readonly #lines: readonly Drawn[];
  /** the relationships of each context */
  readonly #of = new Map<string, Drawn[]>();
  readonly judgesLines: boolean;

  constructor(boxes: Map<string, Rect>, relationships: readonly Relationship[] | undefined) {
    this.#boxes = boxes;
    this.judgesLines = relationships !== undefined;
    this.#lines = (relationships ?? []).filter((r) => r.from !== r.to).map(({ from, to }) => ({ from, to }));
    for (const drawn of this.#lines) {
      for (const id of [drawn.from, drawn.to]) {
        const of = this.#of.get(id);
        if (of) of.push(drawn);
        else this.#of.set(id, [drawn]);
      }
      this.#draw(drawn);
    }
  }

  get boxes(): ReadonlyMap<string, Rect> {
    return this.#boxes;
  }

  place(id: string, rect: Rect): void {
    this.#boxes.set(id, rect);
    for (const drawn of this.#of.get(id) ?? []) this.#draw(drawn);
  }

  /** the lines between two contexts other than `id` that come near `region` */
  linesPast(id: string, region: Rect): RelationshipLine[] {
    const lines: RelationshipLine[] = [];
    for (const { from, to, line } of this.#lines) {
      if (line?.comesNear(region) && from !== id && to !== id) lines.push(line);
    }
    return lines;
  }

  /** the contexts with a place that `id` is related to, in file order */
  relatedTo(id: string): Placed[] {
    const ends = (this.#of.get(id) ?? []).map(({ from, to }) => (from === id ? to : from));
    return [...new Set(ends)].flatMap((end) => {
      const rect = this.#boxes.get(end);
      return rect ? [{ id: end, rect }] : [];
    });
  }

  #draw(drawn: Drawn): void {
    const [from, to] = [this.#boxes.get(drawn.from), this.#boxes.get(drawn.to)];
    if (from !== undefined && to !== undefined) drawn.line = new RelationshipLine(from, to);
  }
}

/** how many of its own lines a context's slot is judged by, in file order, so that a hub of thousands costs no more */
const OWN_LINES = 50;

/** The contexts but `except` within `reach` of `region`, looked up once for every slot tried there */
export class Boxes {
  readonly #boxes: readonly Placed[];

  constructor(all: ReadonlyMap<string, Rect>, except: string, region: Rect, reach: number) {
    const around = new Rectangle(region);
    this.#boxes = [...all]
      .filter(([id, rect]) => id !== except && around.overlaps(rect, reach))
      .map(([id, rect]) => ({ id, rect }));
  }

  /** the smallest rect around some */
  static around(rects: readonly Rect[]): Rect {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rects) {
      left = Math.min(left, r.x);
      top = Math.min(top, r.y);
      right = Math.max(right, r.x + r.width);
      bottom = Math.max(bottom, r.y + r.height);
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** the ids of those `slot` would overlap, or come closer to than `margin` */
  blockers(slot: Rect, margin: number): string[] {
    const box = new Rectangle(slot);
    return this.#boxes.filter((o) => box.overlaps(o.rect, margin)).map((o) => o.id);
  }

  /** whether `slot` keeps `margin` to every one */
  free(slot: Rect, margin: number): boolean {
    const box = new Rectangle(slot);
    return !this.#boxes.some((o) => box.overlaps(o.rect, margin));
  }

  /** whether a line to the context `end` passes every other one by */
  passedBy(line: RelationshipLine, end: string): boolean {
    return !this.#boxes.some((o) => o.id !== end && line.meets(o.rect));
  }
}

/**
 * The lines around the slots tried for one context, which lie in `region` and all
 * have its size: those between two others, and its own, to `neighbour`, which the
 * slots are next to, and to the others it is related to.
 */
export class Lines {
  readonly #past: readonly RelationshipLine[];
  /** by the x of a slot, the ranges of its y at which one of those lines meets it */
  readonly #blocked = new Map<number, Range[]>();
  readonly #neighbour: Placed | undefined;
  readonly #others: readonly Placed[];
  readonly #boxes: Boxes;

  constructor(scene: Scene, id: string, region: Rect, neighbour?: Placed) {
    this.#past = scene.linesPast(id, region);
    this.#neighbour = neighbour;
    this.#others = scene
      .relatedTo(id)
      .filter((o) => o.id !== neighbour?.id)
      .slice(0, OWN_LINES);
    const ends = [...(neighbour ? [neighbour] : []), ...this.#others];
    this.#boxes = new Boxes(scene.boxes, id, Boxes.around([region, ...ends.map((o) => o.rect)]), AT_AN_END.dx);
  }

  /** whether no line between two others runs through `slot` */
  clear(slot: Rect): boolean {
    let blocked = this.#blocked.get(slot.x);
    if (blocked === undefined) {
      blocked = [];
      for (const line of this.#past) line.blocks(slot, blocked);
      this.#blocked.set(slot.x, blocked);
    }
    return !blocked.some(({ low, high }) => slot.y > low && slot.y < high);
  }

  /**
   * whether a line from `slot` to the neighbour holds its marks and runs through no other context, so that the slot
   * stands next to it, not behind another. Asked of a neighbour it is not related to as well: a later connect draws
   * that line without placing anything anew
   */
  sees(slot: Rect): boolean {
    return this.#neighbour === undefined || this.#reaches(slot, this.#neighbour);
  }

  /** the same of every other context it is related to */
  seesOthers(slot: Rect): boolean {
    return this.#others.every((end) => this.#reaches(slot, end));
  }

  #reaches(slot: Rect, end: Placed): boolean {
    const own = new RelationshipLine(slot, end.rect);
    return own.holdsMarks && this.#boxes.passedBy(own, end.id);
  }
}
