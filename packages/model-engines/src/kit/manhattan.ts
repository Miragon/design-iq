/*!
 * kit/manhattan.ts ports lib/layout/ManhattanLayout.js, LayoutUtil.js,
 * CroppingConnectionDocking.js and lib/util/Geometry.js of diagram-js 15.30.1
 * (https://github.com/bpmn-io/diagram-js), which carries this license:
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2014-present Camunda Services GmbH
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
/**
 * The routes diagram-js draws (docs/local-designiq-phase-2.md, 4.3 and E21 (c)):
 * a port of the layout utilities of diagram-js 15.30.1, the version the Miragon
 * renderers of apps/web resolve, so that an engine routes a connection to the
 * pixel the way the canvas does. Line for line, names kept where they help a
 * reader compare: `lib/layout/ManhattanLayout.js` (connectPoints,
 * connectRectangles, withoutRedundantPoints), `lib/layout/LayoutUtil.js`
 * (getMid of a shape, getOrientation, getElementLineIntersection),
 * `lib/util/Geometry.js` (pointDistance, pointsOnLine) and
 * `lib/layout/CroppingConnectionDocking.js` (getCroppedWaypoints). The
 * intersection of a shape's outline with a route is path-intersection's, the
 * library diagram-js computes it with, pinned at the version diagram-js resolves
 * (the validator's schema-model-pins test): it intersects a curve piecewise, so
 * only the library itself gives the canvas's own rounding.
 *
 * diagram-js itself is a DOM library the engines may not load (pnpm arch,
 * model-engines-stay-host-agnostic); a renderer's layouter is checked against
 * this port in the browser (apps/web's engine-output.browser.test.ts). Pure.
 */
import intersectPaths, { parsePath, type Path } from "path-intersection";

import type { Rect } from "./geometry.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** a point or a rect: getOrientation takes either */
type Box = Point & { readonly width?: number; readonly height?: number };

type Directions = string;

const round = Math.round;

/** LayoutUtil roundPoint */
export const roundPoint = (point: Point): Point => ({ x: round(point.x), y: round(point.y) });

/** LayoutUtil getMid of a shape (getBoundsMid): its centre, rounded */
export const midOf = (bounds: Rect): Point =>
  roundPoint({ x: bounds.x + (bounds.width || 0) / 2, y: bounds.y + (bounds.height || 0) / 2 });

/** Geometry pointDistance */
export function pointDistance(a: Point | undefined, b: Point | undefined): number {
  if (!a || !b) return -1;
  return Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2));
}

/** Geometry pointsOnLine: whether r lies on the line through p and q, within `accuracy` */
export function pointsOnLine(p: Point | undefined, q: Point | undefined, r: Point | undefined, accuracy = 5): boolean {
  if (!p || !q || !r) return false;
  const val = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const dist = pointDistance(p, q);
  return Math.abs(val / dist) <= accuracy;
}

/**
 * The edges of a box (LayoutUtil asTRBL): its top, right, bottom and left,
 * a point's all at the point
 */
class Trbl {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;

  constructor(bounds: Box) {
    this.top = bounds.y;
    this.right = bounds.x + (bounds.width || 0);
    this.bottom = bounds.y + (bounds.height || 0);
    this.left = bounds.x;
  }
}

/**
 * LayoutUtil getOrientation: where `rect` lies with respect to `reference`
 * ("top", "top-left", ..., "intersect"), a padding widening or narrowing the gap
 */
export function getOrientation(rect: Box, reference: Box, padding: number | Point = 0): string {
  const pad = typeof padding === "object" ? padding : { x: padding || 0, y: padding || 0 };
  const r = new Trbl(rect);
  const ref = new Trbl(reference);
  const top = r.bottom + pad.y <= ref.top;
  const right = r.left - pad.x >= ref.right;
  const bottom = r.top - pad.y >= ref.bottom;
  const left = r.right + pad.x <= ref.left;
  const vertical = top ? "top" : bottom ? "bottom" : null;
  const horizontal = left ? "left" : right ? "right" : null;
  if (horizontal && vertical) return `${vertical}-${horizontal}`;
  return horizontal ?? vertical ?? "intersect";
}

// ── ManhattanLayout ─────────────────────────────────────────────────────────

const MIN_SEGMENT_LENGTH = 20;
const POINT_ORIENTATION_PADDING = 5;
const ORIENTATION_THRESHOLD: Readonly<Record<string, number>> = { "h:h": 20, "v:v": 20, "h:v": -10, "v:h": -10 };

const TURN: Readonly<Record<string, RegExp>> = { t: /top/, r: /right/, b: /bottom/, l: /left/, h: /./, v: /./ };
const STRAIGHT: Readonly<Record<string, RegExp>> = {
  t: /top/,
  r: /right/,
  b: /bottom/,
  l: /left/,
  h: /left|right/,
  v: /top|bottom/,
};

interface Segment {
  readonly waypoints: Point[];
  readonly directions: Directions;
  readonly turnNextDirections: boolean;
}

/**
 * The bendpoints of a manhattan connection from point `a` to point `b`
 * (ManhattanLayout getBendpoints and the segments it joins)
 */
class Bendpoints {
  readonly #a: Point;
  readonly #b: Point;

  constructor(a: Point, b: Point) {
    this.#a = a;
    this.#b = b;
  }

  /** a RegExp test as diagram-js runs it: on the value as a string, `undefined` included */
  static matches(pattern: RegExp, value: string | undefined): boolean {
    return pattern.test(String(value));
  }

  static #needsTurn(orientation: string, startDirection: string): boolean {
    return !Bendpoints.matches(TURN[startDirection]!, orientation);
  }

  static #canLayoutStraight(direction: string, targetOrientation: string): boolean {
    return Bendpoints.matches(STRAIGHT[direction]!, targetOrientation);
  }

  static #invertDirections(directions: Directions): Directions {
    return directions.split(":").reverse().join(":");
  }

  static isExplicitDirections(directions: Directions): boolean {
    return /t|r|b|l/.test(directions);
  }

  /** ManhattanLayout getSegmentBendpoints: the segment that leaves `a` */
  #segment(directions: Directions): Segment {
    const a = this.#a;
    const b = this.#b;
    const orientation = getOrientation(b, a, POINT_ORIENTATION_PADDING);
    const startDirection = directions.split(":")[0]!;
    const xmid = round((b.x - a.x) / 2 + a.x);
    const ymid = round((b.y - a.y) / 2 + a.y);
    let segmentEnd: Point;
    let segmentDirections: Directions;
    const layoutStraight = Bendpoints.#canLayoutStraight(startDirection, orientation);
    const layoutHorizontal = /h|r|l/.test(startDirection);
    let turnNextDirections = false;
    if (layoutStraight) {
      segmentEnd = layoutHorizontal ? { x: xmid, y: a.y } : { x: a.x, y: ymid };
      segmentDirections = layoutHorizontal ? "h:h" : "v:v";
    } else {
      const layoutTurn = Bendpoints.#needsTurn(orientation, startDirection);
      segmentDirections = layoutHorizontal ? "h:v" : "v:h";
      if (layoutTurn) {
        if (layoutHorizontal) {
          turnNextDirections = ymid === a.y;
          segmentEnd = {
            x: a.x + MIN_SEGMENT_LENGTH * (/l/.test(startDirection) ? -1 : 1),
            y: turnNextDirections ? ymid + MIN_SEGMENT_LENGTH : ymid,
          };
        } else {
          turnNextDirections = xmid === a.x;
          segmentEnd = {
            x: turnNextDirections ? xmid + MIN_SEGMENT_LENGTH : xmid,
            y: a.y + MIN_SEGMENT_LENGTH * (/t/.test(startDirection) ? -1 : 1),
          };
        }
      } else {
        segmentEnd = { x: xmid, y: ymid };
      }
    }
    return {
      waypoints: [...new Bendpoints(a, segmentEnd).between(segmentDirections), segmentEnd],
      directions: segmentDirections,
      turnNextDirections,
    };
  }

  /** ManhattanLayout getEndSegment: the segment that comes into `b` */
  #endSegment(directions: Directions): Segment {
    const inverted = new Bendpoints(this.#b, this.#a).#segment(Bendpoints.#invertDirections(directions));
    return {
      waypoints: inverted.waypoints.slice().reverse(),
      directions: Bendpoints.#invertDirections(inverted.directions),
      turnNextDirections: inverted.turnNextDirections,
    };
  }

  /** ManhattanLayout getMidSegment: what joins the start and the end segment */
  static #midSegment(startSegment: Segment, endSegment: Segment): Point[] {
    let startDirection = startSegment.directions.split(":")[1]!;
    let endDirection = endSegment.directions.split(":")[0]!;
    if (startSegment.turnNextDirections) startDirection = startDirection === "h" ? "v" : "h";
    if (endSegment.turnNextDirections) endDirection = endDirection === "h" ? "v" : "h";
    return new Bendpoints(startSegment.waypoints[startSegment.waypoints.length - 1]!, endSegment.waypoints[0]!).between(
      `${startDirection}:${endDirection}`,
    );
  }

  /** ManhattanLayout getSimpleBendpoints: layouts with at most two bendpoints */
  #simple(directions: Directions): Point[] {
    const a = this.#a;
    const b = this.#b;
    const xmid = round((b.x - a.x) / 2 + a.x);
    const ymid = round((b.y - a.y) / 2 + a.y);
    if (directions === "h:v") return [{ x: b.x, y: a.y }];
    if (directions === "v:h") return [{ x: a.x, y: b.y }];
    if (directions === "h:h") {
      return [
        { x: xmid, y: a.y },
        { x: xmid, y: b.y },
      ];
    }
    if (directions === "v:v") {
      return [
        { x: a.x, y: ymid },
        { x: b.x, y: ymid },
      ];
    }
    throw new Error("invalid directions: can only handle varians of [hv]:[hv]");
  }

  /** ManhattanLayout getBendpoints: the bendpoints of a manhattan connection between the two points */
  between(directions: Directions = "h:h"): Point[] {
    if (Bendpoints.isExplicitDirections(directions)) {
      const startSegment = this.#segment(directions);
      const endSegment = this.#endSegment(directions);
      return [...startSegment.waypoints, ...Bendpoints.#midSegment(startSegment, endSegment), ...endSegment.waypoints];
    }
    return this.#simple(directions);
  }
}

/** ManhattanLayout connectPoints: a and b joined by horizontal and vertical segments */
export function connectPoints(a: Point, b: Point, directions?: Directions): Point[] {
  return withoutRedundantPoints([a, ...new Bendpoints(a, b).between(directions), b]);
}

const INVERTED: Readonly<Record<string, string>> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
  "top-left": "bottom-right",
  "bottom-right": "top-left",
  "top-right": "bottom-left",
  "bottom-left": "top-right",
};

/** where a route between two rectangles starts and ends: a rectangle's centre where it names none */
export interface RouteEnds {
  readonly start?: Point | undefined;
  readonly end?: Point | undefined;
}

/**
 * A manhattan route from a source rectangle to a target rectangle, docked at
 * their sides (ManhattanLayout connectRectangles)
 */
export class RectanglesRoute {
  readonly #source: Rect;
  readonly #target: Rect;

  constructor(source: Rect, target: Rect) {
    this.#source = source;
    this.#target = target;
  }

  /** ManhattanLayout getDirections */
  static #directions(orientation: string, defaultLayout: Directions): Directions {
    if (Bendpoints.isExplicitDirections(defaultLayout)) return defaultLayout;
    switch (orientation) {
      case "intersect":
        return "t:t";
      case "top":
      case "bottom":
        return "v:v";
      case "left":
      case "right":
        return "h:h";
      default:
        return defaultLayout;
    }
  }

  /** ManhattanLayout getDockingPoint */
  static #dockingPoint(point: Point, rectangle: Rect, dockingDirection: string, targetOrientation?: string): Point {
    let direction = dockingDirection;
    if (direction === "h") direction = Bendpoints.matches(/left/, targetOrientation) ? "l" : "r";
    if (direction === "v") direction = Bendpoints.matches(/top/, targetOrientation) ? "t" : "b";
    if (direction === "t") return { x: point.x, y: rectangle.y };
    if (direction === "r") return { x: rectangle.x + rectangle.width, y: point.y };
    if (direction === "b") return { x: point.x, y: rectangle.y + rectangle.height };
    if (direction === "l") return { x: rectangle.x, y: point.y };
    throw new Error(`unexpected dockingDirection: <${direction}>`);
  }

  /** ManhattanLayout connectRectangles: the two rectangles joined by a manhattan route between their dockings */
  connect(ends: RouteEnds = {}, hints: { readonly preferredLayouts?: readonly string[] } = {}): Point[] {
    const source = this.#source;
    const target = this.#target;
    const { start, end } = ends;
    const preferredLayout = (hints.preferredLayouts ?? []).filter((l) => l !== "straight")[0] || "h:h";
    const threshold = ORIENTATION_THRESHOLD[preferredLayout] || 0;
    const orientation = getOrientation(source, target, threshold);
    const directions = RectanglesRoute.#directions(orientation, preferredLayout);
    const from = start ?? midOf(source);
    const to = end ?? midOf(target);
    const [startDirection, endDirection] = directions.split(":") as [string, string];
    const startDocking = RectanglesRoute.#dockingPoint(from, source, startDirection, INVERTED[orientation]);
    const endDocking = RectanglesRoute.#dockingPoint(to, target, endDirection, orientation);
    return connectPoints(startDocking, endDocking, directions);
  }
}

/** ManhattanLayout withoutRedundantPoints: the waypoints without those on the line through their neighbours */
export function withoutRedundantPoints(waypoints: readonly Point[]): Point[] {
  return waypoints.reduce<Point[]>((points, p, idx) => {
    const previous = points[points.length - 1];
    const next = waypoints[idx + 1];
    if (!pointsOnLine(previous, next, p, 0)) points.push(p);
    return points;
  }, []);
}

// ── CroppingConnectionDocking ───────────────────────────────────────────────

/**
 * Items in min-dash sortBy's order: a stable insertion by a key, compared as
 * strings
 */
class SortedBy<T> {
  readonly #items: readonly T[];

  constructor(items: readonly T[]) {
    this.#items = items;
  }

  /** min-dash sortBy: a stable insertion by the key, compared as strings */
  key(key: (item: T) => string): T[] {
    const sorted: { d: string; v: T }[] = [];
    for (const v of this.#items) {
      const d = key(v);
      const at = sorted.findIndex((entry) => d < entry.d);
      if (at === -1) sorted.push({ d, v });
      else sorted.splice(at, 0, { d, v });
    }
    return sorted.map((entry) => entry.v);
  }
}

/**
 * An SVG path for path-intersection: its text, the commands it parses that text
 * into, or those turned into curves once (`outlineOf`), which it takes as they
 * are. It answers the same for each: an outline that several routes are cropped
 * at is parsed once.
 */
export type Outline = Path;

/** an SVG path turned into the curves path-intersection intersects, as it does on every call itself */
export const outlineOf = (path: Outline): Outline => parsePath(path);

/**
 * LayoutUtil getElementLineIntersection: where a route's path leaves (cropStart)
 * or enters a shape's outline, rounded; null where it does not cross it
 */
export function elementLineIntersection(elementPath: Outline, linePath: Outline, cropStart: boolean): Point | null {
  let intersections = intersectPaths(elementPath, linePath);
  if (intersections.length === 1) return roundPoint(intersections[0]!);
  if (intersections.length === 2 && pointDistance(intersections[0], intersections[1]) < 1) {
    return roundPoint(intersections[0]!);
  }
  if (intersections.length > 1) {
    intersections = new SortedBy(intersections).key((i) => {
      let distance: number | string = Math.floor(i.t2 * 100) || 1;
      distance = 100 - distance;
      distance = (distance < 10 ? "0" : "") + distance;
      return `${i.segment2}#${distance}`;
    });
    return roundPoint(intersections[cropStart ? 0 : intersections.length - 1]!);
  }
  return null;
}

/**
 * CroppingConnectionDocking getCroppedWaypoints: a route's ends moved to where
 * its path (`linePath`, the route as the renderer draws it) crosses the outlines
 * of its source and target; an end that crosses none stays where it is
 */
export function croppedWaypoints(
  waypoints: readonly Point[],
  sourcePath: Outline,
  targetPath: Outline,
  linePath: Outline,
): Point[] {
  const last = waypoints.length - 1;
  const line = outlineOf(linePath);
  const start = elementLineIntersection(sourcePath, line, true) ?? waypoints[0]!;
  const end = elementLineIntersection(targetPath, line, false) ?? waypoints[last]!;
  return [
    { x: start.x, y: start.y },
    ...waypoints.slice(1, last).map((p) => ({ x: p.x, y: p.y })),
    { x: end.x, y: end.y },
  ];
}
