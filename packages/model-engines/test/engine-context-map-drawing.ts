/**
 * A Context Map as @miragon/context-maps-renderer draws it (0.10.1), for the
 * placement tests (engine-context-map-place.test.ts): every box, and of every
 * relationship its line, from the middle of one box to the middle of the other
 * and cropped at both borders, with the marks on it, which are the letter and the
 * role chips at each end (the renderer's endRoleChips.ts) or a symmetric
 * pattern's chip in the middle. Boxes are drawn over lines, so a box on a line or
 * a mark hides it.
 *
 * Written apart from the engine's src/context-map/lines.ts, which judges a slot:
 * a line is walked here point by point, not cut with a box, so that the two agree
 * only where both are right. The browser test of the engine's output (apps/web's
 * engine-output.browser.test.ts) holds the placed goldens to the renderer itself.
 * Not a test file itself.
 */
import { type CmDocument, isSymmetricPattern, type Relationship } from "@miragon/context-maps-schema-model";
import type { Rect } from "@miragon/modeler-operations";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** how far apart the points of a line are looked at */
const STRIDE = 0.5;
/** the middle of the widest frame of role chips stands this far from its border: letter, space, half of OHS and PL */
const WIDEST_AT = 57.62;
/** half the widest frame of an end's role chips, and half a symmetric pattern's chip, borders included */
const WIDEST = { dx: 35.6, dy: 13 };
const CHIP = { dx: 13.54, dy: 10 };

/** a letter, a frame of role chips or a pattern's chip, by the relationship it belongs to */
interface Mark {
  readonly of: string;
  readonly what: string;
  readonly rect: Rect;
}

export class DrawnMap {
  readonly #boxes: ReadonlyMap<string, Rect>;
  readonly #relationships: readonly Relationship[];

  constructor(doc: CmDocument) {
    this.#boxes = new Map(doc.contexts.map((c) => [c.id, { x: c.position.x, y: c.position.y, ...c.size }]));
    this.#relationships = doc.relationships.filter((r) => r.from !== r.to);
  }

  box(id: string): Rect {
    return this.#boxes.get(id)!;
  }

  /** whether two rects overlap, or come closer than `margin` */
  overlap(a: Rect, b: Rect, margin = 0): boolean {
    return (
      a.x < b.x + b.width + margin &&
      b.x < a.x + a.width + margin &&
      a.y < b.y + b.height + margin &&
      b.y < a.y + a.height + margin
    );
  }

  /** the points of what shows of a line between two boxes, from the one border to the other */
  #points(from: Rect, to: Rect): Point[] {
    const a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STRIDE));
    const all = Array.from({ length: steps + 1 }, (_, i) => ({
      x: a.x + ((b.x - a.x) * i) / steps,
      y: a.y + ((b.y - a.y) * i) / steps,
    }));
    return all.filter((p) => !this.#within(p, from) && !this.#within(p, to));
  }

  #within(p: Point, r: Rect, { dx, dy } = { dx: 0, dy: 0 }): boolean {
    return p.x > r.x - dx && p.x < r.x + r.width + dx && p.y > r.y - dy && p.y < r.y + r.height + dy;
  }

  #centred(at: Point, width: number, height: number): Rect {
    return { x: at.x - width / 2, y: at.y - height / 2, width, height };
  }

  /** the marks of a relationship, where the renderer draws them */
  #marks(r: Relationship): Mark[] {
    const points = this.#points(this.box(r.from), this.box(r.to));
    if (points.length === 0) return [];
    const [start, end] = [points[0]!, points.at(-1)!];
    if (isSymmetricPattern(r.pattern)) {
      const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      return [{ of: r.id, what: "pattern", rect: this.#centred(middle, 2 * CHIP.dx, 2 * CHIP.dy) }];
    }
    return [
      ...this.#endMarks(r.id, "upstream", [start, end], r.upstreamRoles ?? []),
      ...this.#endMarks(r.id, "downstream", [end, start], r.downstreamRoles ?? []),
    ];
  }

  #endMarks(of: string, side: string, [at, toward]: readonly [Point, Point], roles: readonly string[]): Mark[] {
    const length = Math.hypot(toward.x - at.x, toward.y - at.y) || 1;
    const along = (by: number): Point => ({
      x: at.x + ((toward.x - at.x) / length) * by,
      y: at.y + ((toward.y - at.y) / length) * by,
    });
    const letter = { of, what: `${side} letter`, rect: this.#centred(along(11), 9, 9) };
    if (roles.length === 0) return [letter];
    const width = roles.reduce((sum, role) => sum + role.length * 7.04 + 12, 3 * (roles.length - 1) + 8);
    return [letter, { of, what: `${side} roles`, rect: this.#centred(along(22.52 + width / 2), width, 25) }];
  }

  /** what a person would see wrong around a context: a box or a line in the way of another, a mark covered */
  problems(id: string): string[] {
    const own = this.box(id);
    const found: string[] = [];
    for (const [other, rect] of this.#boxes) {
      if (other !== id && this.overlap(own, rect)) found.push(`${other} overlaps it`);
    }
    for (const r of this.#relationships) {
      const [from, to] = [this.#boxes.get(r.from), this.#boxes.get(r.to)];
      if (from === undefined || to === undefined) continue;
      const mine = r.from === id || r.to === id;
      const points = this.#points(from, to);
      const marks = this.#marks(r);
      for (const [other, rect] of mine ? this.#boxes : [[id, own] as const]) {
        if (other !== r.from && other !== r.to && points.some((p) => this.#within(p, rect))) {
          found.push(`${r.id} runs under ${other}`);
        }
        for (const m of marks) if (this.overlap(m.rect, rect)) found.push(`${other} covers ${r.id}'s ${m.what}`);
      }
      if (!mine) continue;
      for (const [i, m] of marks.entries()) {
        for (const n of marks.slice(i + 1)) {
          if (this.overlap(m.rect, n.rect)) found.push(`${r.id}'s ${n.what} covers its ${m.what}`);
        }
      }
    }
    return found;
  }

  /**
   * Whether `slot` would be clean for context `id`: no line between two others
   * comes as close as a mark on it reaches, nor does a line from it to one of
   * `ends` to another box. `slack` widens (or with a minus narrows) that reach.
   */
  clean(id: string, slot: Rect, ends: readonly string[], slack = 0): boolean {
    for (const r of this.#relationships) {
      const [from, to] = [this.#boxes.get(r.from), this.#boxes.get(r.to)];
      if (from === undefined || to === undefined || r.from === id || r.to === id) continue;
      if (this.#reaches(from, to, slot, slack)) return false;
    }
    return ends.every((end) =>
      [...this.#boxes].every(
        ([other, rect]) => other === id || other === end || !this.#reaches(slot, this.box(end), rect, slack),
      ),
    );
  }

  /** whether a mark that could stand on the line between two boxes would touch `rect` */
  #reaches(from: Rect, to: Rect, rect: Rect, slack: number): boolean {
    // a line that passes far from the rect needs no walk: nothing of it reaches past the box around both its ends
    const [x, y] = [Math.min(from.x, to.x), Math.min(from.y, to.y)];
    const [right, bottom] = [
      Math.max(from.x + from.width, to.x + to.width),
      Math.max(from.y + from.height, to.y + to.height),
    ];
    if (!this.overlap({ x, y, width: right - x, height: bottom - y }, rect, WIDEST.dx + slack)) return false;
    const points = this.#points(from, to);
    if (points.length === 0) return false;
    const [start, end] = [points[0]!, points.at(-1)!];
    const wide = { dx: WIDEST.dx + slack, dy: WIDEST.dy + slack };
    const narrow = { dx: CHIP.dx + slack, dy: CHIP.dy + slack };
    return points.some((p) => {
      const near = Math.min(Math.hypot(p.x - start.x, p.y - start.y), Math.hypot(p.x - end.x, p.y - end.y));
      return this.#within(p, rect, near <= WIDEST_AT + slack ? wide : narrow);
    });
  }

  /** the marks of every relationship, for the comparison with the renderer */
  marks(): Mark[] {
    return this.#relationships.flatMap((r) => (this.#boxes.has(r.from) && this.#boxes.has(r.to) ? this.#marks(r) : []));
  }
}
