/**
 * The Value Chain layouter (docs/local-designiq-phase-2.md, 4.3, PR 7a, E21 (c)):
 * a port of @miragon/value-chain-renderer 0.11.1's VcLayouter (`layoutConnection`,
 * dist/index.js:953) with the outlines its renderer crops a route at
 * (`getShapePath`, `getConnectionPath`, draw/geometry.ts's chevron and ellipse),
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
 * holds the engine's routes to it in the browser. Pure.
 */
import {
  connectPoints,
  croppedWaypoints,
  midOf,
  type Outline,
  outlineOf,
  type Point,
  RectanglesRoute,
  withoutRedundantPoints,
} from "@miragon/modeler-operations";
import type { ConnectionType, ElementType } from "@miragon/value-chain-schema-model";

/** an element on the layouter's canvas: its box and its connections */
export interface VcShape {
  readonly id: string;
  readonly type: ElementType;
  x: number;
  y: number;
  readonly width: number;
  readonly height: number;
  /** the connections it is the source of, in the order the canvas imports them (by id) */
  readonly outgoing: VcRoute[];
  readonly incoming: VcRoute[];
}

/** a connection on the layouter's canvas */
export interface VcRoute {
  readonly id: string;
  readonly type: ConnectionType;
  readonly source: VcShape;
  readonly target: VcShape;
  waypoints: Point[];
}

/** draw/geometry.ts notchDepth: how deep a step's notch cuts in, and how far its tip reaches out */
export const notchDepth = (width: number, height: number): number => Math.min(height / 2, 0.4 * width);

/** a number as path-intersection reads it back from a path's text: a negative zero is written "0" */
const asWritten = (n: number): number => (n === 0 ? 0 : n);

type Command = [string, ...number[]];

/** an SVG path command with its numbers, as path-intersection parses its text */
const command = (name: string, ...numbers: number[]): Command => [name, ...numbers.map(asWritten)];

/*
 * The outlines and routes below are the renderer's SVG paths handed to
 * path-intersection as the commands it parses their text into (a number survives
 * its shortest text unchanged): the crop is the same, only the parse is saved.
 */

/** the renderer's chevron of a step (chevronPathAt): `M x,y L ... Z` */
function chevron(x: number, y: number, width: number, height: number): Outline {
  const notch = notchDepth(width, height);
  const middle = y + height / 2;
  return [
    command("M", x, y),
    command("L", x + width - notch, y),
    command("L", x + width, middle),
    command("L", x + width - notch, y + height),
    command("L", x, y + height),
    command("L", x + notch, middle),
    command("Z"),
  ];
}

/** the renderer's ellipse of an org unit (ellipsePathAt): `M cx,y A rx,ry 0 0 1 cx,y+h A rx,ry 0 0 1 cx,y Z` */
function ellipse(x: number, y: number, width: number, height: number): Outline {
  const rx = width / 2;
  const ry = height / 2;
  const cx = x + rx;
  return [
    command("M", cx, y),
    command("A", rx, ry, 0, 0, 1, cx, y + height),
    command("A", rx, ry, 0, 0, 1, cx, y),
    command("Z"),
  ];
}

/** the outline a route is cropped at (VcRenderer.getShapePath) */
export const shapePath = (s: VcShape): Outline =>
  s.type === "orgUnit" ? ellipse(s.x, s.y, s.width, s.height) : chevron(s.x, s.y, s.width, s.height);

/** a route as the renderer draws it (VcRenderer.getConnectionPath): `M x,y L x,y ...` */
const connectionPath = (points: readonly Point[]): Outline =>
  points.map((p, i) => command(i === 0 ? "M" : "L", p.x, p.y));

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

/** the children of a parent and where they lie: what a rake under it is drawn from */
export interface Rake {
  /** the targets of the parent's hierarchy connections, in the canvas's order */
  readonly children: readonly VcShape[];
  /** whether they sit in a row: two or more at one height, or one under the parent's body */
  readonly inRow: boolean;
  /** the top and the left edge of the children together: where a rake's bar runs, read once a parent */
  readonly top: number;
  readonly left: number;
}

/** the x range of a step's body, between its notch and its tip, inset on both sides */
function body(step: VcShape): { min: number; max: number } {
  return { min: step.x + BODY_MARGIN, max: step.x + step.width - notchDepth(step.width, step.height) - BODY_MARGIN };
}

/** whether `children` sit in a row under `parent` (the renderer's rake test) */
export function inRow(children: readonly VcShape[], parent: VcShape): boolean {
  if (children.length === 0) return false;
  if (children.length >= 2) {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const c of children) {
      min = Math.min(min, c.y);
      max = Math.max(max, c.y);
    }
    return max - min <= ROW_TOLERANCE;
  }
  const only = children[0]!;
  const middle = only.x + only.width / 2;
  const { min, max } = body(parent);
  return middle >= min && middle <= max;
}

/** the rake under `parent`, read from its connections */
export function rakeOf(parent: VcShape): Rake {
  const children = parent.outgoing.filter((c) => c.type === "hierarchy").map((c) => c.target);
  return { children, inRow: inRow(children, parent), ...corner(children) };
}

/** the top and the left edge of `children` together */
function corner(children: readonly VcShape[]): { top: number; left: number } {
  let top = Number.POSITIVE_INFINITY;
  let left = Number.POSITIVE_INFINITY;
  for (const c of children) {
    top = Math.min(top, c.y);
    left = Math.min(left, c.x);
  }
  return { top, left };
}

/**
 * What one pass routes with, read once per element: the rake under a parent and
 * the outline a route is cropped at. Only for a pass whose positions no longer
 * change (a parent of many children is read once, an outline parsed once).
 */
export interface Routing {
  rake(parent: VcShape): Rake;
  outline(shape: VcShape): Outline;
}

/** a Routing for one pass, its reads kept */
export function routing(): Routing {
  const rakes = new Map<VcShape, Rake>();
  const outlines = new Map<VcShape, Outline>();
  return {
    rake: (parent) => {
      let rake = rakes.get(parent);
      if (rake === undefined) {
        rake = rakeOf(parent);
        rakes.set(parent, rake);
      }
      return rake;
    },
    outline: (shape) => {
      let outline = outlines.get(shape);
      if (outline === undefined) {
        outline = outlineOf(shapePath(shape));
        outlines.set(shape, outline);
      }
      return outline;
    },
  };
}

/** a Routing that keeps nothing: the canvas's reads, for one route */
const FRESH: Routing = { rake: rakeOf, outline: shapePath };

/** a sequence or an assignment: mid to mid through its bendpoints (the hint's, else its own) */
function sequenceWaypoints(route: VcRoute, hints: { readonly waypoints?: readonly Point[] }): Point[] {
  const bends = (hints.waypoints ?? route.waypoints).slice(1, -1).map((p) => ({ x: p.x, y: p.y }));
  return [midOf(route.source), ...bends, midOf(route.target)];
}

/** a hierarchy connection: the rake under the parent, or a manhattan route to a child beside or above it */
function hierarchyWaypoints(parent: VcShape, child: VcShape, rake: Routing["rake"]): Point[] {
  const from = midOf(parent);
  const to = midOf(child);
  if (child.y >= parent.y + parent.height) {
    const own = rake(parent);
    // the rake as the parent's connections draw it, else the child's own (a connection not on the parent yet)
    const {
      inRow: row,
      top,
      left,
    } = own.children.length > 0 ? own : { inRow: inRow([child], parent), ...corner([child]) };
    if (row) return withoutRedundantPoints(connectPoints(from, to, "v:v"));
    const bottom = parent.y + parent.height;
    const bar = Math.max(bottom + RAKE_DROP, (bottom + top) / 2);
    const turn = from.x <= left - RAKE_CLEARANCE ? from.x : left - RAKE_INSET;
    return withoutRedundantPoints([from, { x: from.x, y: bar }, { x: turn, y: bar }, { x: turn, y: to.y }, to]);
  }
  return withoutRedundantPoints(
    new RectanglesRoute(parent, child).connect({ start: from, end: to }, { preferredLayouts: ["v:v"] }),
  );
}

const finite = (points: readonly Point[]): boolean => points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

/**
 * The route of `route` as the renderer's layouter computes it. `hints.waypoints`:
 * the bendpoints a sequence or an assignment keeps (its own when absent; an
 * empty list for none); `pass`: the reads of one pass (`routing()`), else none kept.
 */
export function layoutConnection(
  route: VcRoute,
  hints: { readonly waypoints?: readonly Point[] } = {},
  pass: Routing = FRESH,
): Point[] {
  const { source, target } = route;
  const waypoints =
    route.type === "hierarchy" ? hierarchyWaypoints(source, target, pass.rake) : sequenceWaypoints(route, hints);
  let cropped = waypoints;
  try {
    cropped = croppedWaypoints(waypoints, pass.outline(source), pass.outline(target), connectionPath(waypoints));
  } catch {
    // the renderer keeps the route uncropped where the docking throws
  }
  if (!finite(cropped)) {
    const mids = [midOf(source), midOf(target)];
    return finite(mids) ? mids : [];
  }
  return cropped;
}
