/**
 * The Value Chain layouter (docs/local-designiq-phase-2.md, 4.3): a port of
 * @miragon/value-chain-renderer's VcLayouter (src/modeling/VcLayouter.ts,
 * `layoutConnection`) with the outlines its renderer crops a route at
 * (`getShapePath`, `getConnectionPath`, src/draw/geometry.ts's chevron and ellipse),
 * so that a route the engine writes is the route the canvas draws:
 *
 * - a sequence or an assignment runs from mid to mid, through the bendpoints it
 *   has, cropped where it leaves its source's outline and enters its target's
 *   (a step's chevron, its notch included; an org unit's ellipse);
 * - a hierarchy connection to a child below its parent is a rake from the
 *   parent's bottom: straight down to children in a row (two or more at one
 *   height, or one under the parent's body), else down to a bar and along it
 *   left of the children; a child that is not below its parent gets a manhattan
 *   route between the two (diagram-js's, as kit/manhattan.ts of the kit,
 *   @miragon/modeler-operations, ports it).
 *
 * The renderer's layouter cannot load here (diagram-js, a DOM library; pnpm arch,
 * model-engines-stay-host-agnostic): apps/web's engine-output.browser.test.ts
 * holds the engine's routes to it in the browser.
 */
import {
  connectPoints,
  croppedWaypoints,
  midOf,
  type Outline,
  outlineOf,
  type Point,
  type Rect,
  RectanglesRoute,
  withoutRedundantPoints,
} from "@miragon/modeler-operations";

import type { ChainRoute, ChainShape } from "./elements.ts";

/** how far left of its children a rake's bar turns down, where the parent's middle is not left of them */
const RAKE_INSET = 25;
/** how far left of its children the parent's middle lies at least for the bar to turn down under it */
const RAKE_CLEARANCE = 10;
/** the least a rake's bar lies below its parent */
const RAKE_DROP = 10;
/** the margin of a step's body on either side, inside the notch and the tip */
const BODY_MARGIN = 10;
/** children whose tops lie this close together sit in a row */
const ROW_TOLERANCE = 10;

/**
 * An SVG path of the renderer's as the commands path-intersection parses its text
 * into (a number survives its shortest text unchanged): the crop is the same, only
 * the parse is saved.
 */
class SvgPath {
  readonly #commands: [string, ...number[]][] = [];

  /** one more command; a negative zero is written "0" in a path's text, so it is read back as zero */
  add(name: string, ...numbers: readonly number[]): this {
    this.#commands.push([name, ...numbers.map((n) => (n === 0 ? 0 : n))]);
    return this;
  }

  get outline(): Outline {
    return this.#commands;
  }
}

/** the renderer's chevron of a step (draw/geometry.ts) */
class Chevron {
  readonly #box: Rect;

  constructor(box: Rect) {
    this.#box = box;
  }

  /** notchDepth: how deep the notch cuts in, and how far the tip reaches out */
  get #notch(): number {
    return Math.min(this.#box.height / 2, 0.4 * this.#box.width);
  }

  /** chevronPathAt: `M x,y L ... Z` */
  get outline(): Outline {
    const { x, y, width, height } = this.#box;
    const notch = this.#notch;
    const middle = y + height / 2;
    return new SvgPath()
      .add("M", x, y)
      .add("L", x + width - notch, y)
      .add("L", x + width, middle)
      .add("L", x + width - notch, y + height)
      .add("L", x, y + height)
      .add("L", x + notch, middle)
      .add("Z").outline;
  }

  /** whether `x` lies over the step's body, between its notch and its tip, inset on both sides */
  isBodyAt(x: number): boolean {
    const box = this.#box;
    return x >= box.x + BODY_MARGIN && x <= box.x + box.width - this.#notch - BODY_MARGIN;
  }
}

/** the renderer's ellipse of an org unit (draw/geometry.ts) */
class Ellipse {
  readonly #box: Rect;

  constructor(box: Rect) {
    this.#box = box;
  }

  /** ellipsePathAt: `M cx,y A rx,ry 0 0 1 cx,y+h A rx,ry 0 0 1 cx,y Z` */
  get outline(): Outline {
    const { x, y, width, height } = this.#box;
    const rx = width / 2;
    const ry = height / 2;
    const cx = x + rx;
    return new SvgPath()
      .add("M", cx, y)
      .add("A", rx, ry, 0, 0, 1, cx, y + height)
      .add("A", rx, ry, 0, 0, 1, cx, y)
      .add("Z").outline;
  }
}

/** the children of a parent as they lie when this is made: what a rake under it is drawn from */
export class Rake {
  /** the targets of the parent's hierarchy connections, in the canvas's order */
  readonly children: readonly ChainShape[];
  /** whether they sit in a row: two or more at one height, or one under the parent's body */
  readonly isRow: boolean;
  /** the top and the left edge of the children together: where a rake's bar runs */
  readonly top: number;
  readonly left: number;

  constructor(parent: ChainShape) {
    const children = parent.outgoing.filter((r) => r.type === "hierarchy").map((r) => r.target);
    let top = Number.POSITIVE_INFINITY;
    let lowestTop = Number.NEGATIVE_INFINITY;
    let left = Number.POSITIVE_INFINITY;
    for (const c of children) {
      top = Math.min(top, c.y);
      lowestTop = Math.max(lowestTop, c.y);
      left = Math.min(left, c.x);
    }
    this.children = children;
    this.top = top;
    this.left = left;
    const [first] = children;
    this.isRow =
      children.length === 1
        ? new Chevron(parent).isBodyAt(first!.x + first!.width / 2)
        : children.length > 1 && lowestTop - top <= ROW_TOLERANCE;
  }
}

/**
 * The renderer's layouter for one pass over a value chain whose elements move no
 * more: what it reads of an element it reads once (a parent's rake, however many
 * children it has, and the outline routes are cropped at).
 */
export class Layouter {
  readonly #rakes = new Map<ChainShape, Rake>();
  readonly #outlines = new Map<ChainShape, Outline>();

  /** the points `route` runs through, a sequence or an assignment through `bends` (VcLayouter.layoutConnection) */
  layoutConnection(route: ChainRoute, bends: readonly Point[]): readonly Point[] {
    const { source, target } = route;
    const waypoints =
      route.type === "hierarchy" ? this.#hierarchyWaypoints(source, target) : [midOf(source), ...bends, midOf(target)];
    let cropped = waypoints;
    try {
      cropped = croppedWaypoints(
        waypoints,
        this.#outline(source),
        this.#outline(target),
        Layouter.#connectionPath(waypoints),
      );
    } catch {
      // the renderer keeps the route uncropped where the docking throws
    }
    if (Layouter.#isFinite(cropped)) return cropped;
    const mids = [midOf(source), midOf(target)];
    return Layouter.#isFinite(mids) ? mids : [];
  }

  /** a hierarchy connection: the rake under the parent, or a manhattan route to a child beside or above it */
  #hierarchyWaypoints(parent: ChainShape, child: ChainShape): Point[] {
    const from = midOf(parent);
    const to = midOf(child);
    const bottom = parent.y + parent.height;
    if (child.y < bottom) {
      const between = new RectanglesRoute(parent.rect, child.rect);
      return withoutRedundantPoints(between.connect({ start: from, end: to }, { preferredLayouts: ["v:v"] }));
    }
    const { isRow, top, left } = this.#rake(parent);
    if (isRow) return withoutRedundantPoints(connectPoints(from, to, "v:v"));
    const bar = Math.max(bottom + RAKE_DROP, (bottom + top) / 2);
    const turn = from.x <= left - RAKE_CLEARANCE ? from.x : left - RAKE_INSET;
    return withoutRedundantPoints([from, { x: from.x, y: bar }, { x: turn, y: bar }, { x: turn, y: to.y }, to]);
  }

  #rake(parent: ChainShape): Rake {
    let rake = this.#rakes.get(parent);
    if (rake === undefined) {
      rake = new Rake(parent);
      this.#rakes.set(parent, rake);
    }
    return rake;
  }

  /** the outline a route is cropped at (VcRenderer.getShapePath) */
  #outline(shape: ChainShape): Outline {
    let outline = this.#outlines.get(shape);
    if (outline === undefined) {
      const drawn = shape.type === "orgUnit" ? new Ellipse(shape) : new Chevron(shape);
      outline = outlineOf(drawn.outline);
      this.#outlines.set(shape, outline);
    }
    return outline;
  }

  /** a route as the renderer draws it (VcRenderer.getConnectionPath): `M x,y L x,y ...` */
  static #connectionPath(points: readonly Point[]): Outline {
    const path = new SvgPath();
    for (const [i, p] of points.entries()) path.add(i === 0 ? "M" : "L", p.x, p.y);
    return path.outline;
  }

  static #isFinite(points: readonly Point[]): boolean {
    return points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  }
}
