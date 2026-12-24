/**
 * The requirements diagram's DMNDI (docs/local-designiq-phase-2.md, 3.5 and PR
 * 11): the shapes and edges of a file's first DMNDiagram (dmn-js draws that one),
 * keyed by the element each draws, and the routes dmn-js gives a requirement.
 *
 * - An information requirement is routed as dmn-js-drd 18.1.0's
 *   LayoutConnectionBehavior and DrdLayouter route it: the requirements into a
 *   decision are grouped by where their source lies (getOrientation of diagram-js,
 *   its first word); in a group, sorted by their source's middle along the
 *   decision's side, each starts at the middle of its source's facing side and
 *   ends on the decision's facing side at an equal share of its width (or
 *   height), with a point 20 before the end, off the decision (the example
 *   file's shape: start, a point 20 before the end, end).
 * - Every other requirement and an association is a straight line between the
 *   middles of its two shapes, cut where it leaves each box.
 *
 * A point is rounded to an integer. Pure on the moddle tree it is handed.
 */
import type { Rect, Size } from "@miragon/modeler-operations";
import { getOrientation, midOf, type Point } from "@miragon/modeler-operations";

import type { DrgKind } from "./drd.ts";
import { diId } from "./ids.ts";
import type {
  BoundsElement,
  DefinitionsElement,
  DiagramElement,
  DmnDiagramElement,
  DmnDiElement,
  Moddle,
  ModdleElement,
  PointElement,
} from "./read.ts";

/** dmn-js's sizes of a new element (dmn-js-drd ElementFactory) */
export const SIZES: Readonly<Record<DrgKind, Size>> = {
  decision: { width: 180, height: 80 },
  inputData: { width: 125, height: 45 },
  knowledgeSource: { width: 100, height: 63 },
  businessKnowledgeModel: { width: 135, height: 46 },
};

/** dmn-js's distance of an information requirement's last bend from its end (DrdLayouter) */
const ADDITIONAL_WAYPOINT_DISTANCE = 20;

const round = Math.round;

/** a box's sides */
const trbl = (r: Rect) => ({ top: r.y, right: r.x + r.width, bottom: r.y + r.height, left: r.x });

/** where `source` lies from `target`, as dmn-js groups the requirements into a decision: its first word */
export const sideOf = (source: Rect, target: Rect): string => getOrientation(source, target).split("-")[0]!;

/**
 * The routes of the information requirements into `target` of one group
 * (sources on one side of it), as dmn-js routes them: `incoming` in any order,
 * each answered by its key.
 */
export function informationRoutes<K>(
  target: Rect,
  incoming: readonly { key: K; source: Rect }[],
  side: string,
): Map<K, Point[]> {
  const axis = side === "top" || side === "bottom" ? "x" : "y";
  const sorted = [...incoming].sort((a, b) => midOf(a.source)[axis] - midOf(b.source)[axis]);
  const t = trbl(target);
  const n = sorted.length;
  const out = new Map<K, Point[]>();
  for (const [i, { key, source }] of sorted.entries()) {
    const mid = midOf(source);
    const s = trbl(source);
    const share = (length: number): number => (length / (n + 1)) * (i + 1);
    let start: Point;
    let end: Point;
    let bend: Point;
    if (side === "bottom") {
      start = { x: mid.x, y: s.top };
      end = { x: t.left + share(target.width), y: t.bottom };
      bend = { x: end.x, y: end.y + ADDITIONAL_WAYPOINT_DISTANCE };
    } else if (side === "top") {
      start = { x: mid.x, y: s.bottom };
      end = { x: t.left + share(target.width), y: t.top };
      bend = { x: end.x, y: end.y - ADDITIONAL_WAYPOINT_DISTANCE };
    } else if (side === "right") {
      start = { x: s.left, y: mid.y };
      end = { x: t.right, y: t.top + share(target.height) };
      bend = { x: end.x + ADDITIONAL_WAYPOINT_DISTANCE, y: end.y };
    } else {
      start = { x: s.right, y: mid.y };
      end = { x: t.left, y: t.top + share(target.height) };
      bend = { x: end.x - ADDITIONAL_WAYPOINT_DISTANCE, y: end.y };
    }
    out.set(
      key,
      [start, bend, end].map((p) => ({ x: round(p.x), y: round(p.y) })),
    );
  }
  return out;
}

/** where the line from the middle of `box` towards `toward` leaves the box */
function exitOf(box: Rect, toward: Point): Point {
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const dx = toward.x - mid.x;
  const dy = toward.y - mid.y;
  if (dx === 0 && dy === 0) return mid;
  const tx = dx === 0 ? Number.POSITIVE_INFINITY : box.width / 2 / Math.abs(dx);
  const ty = dy === 0 ? Number.POSITIVE_INFINITY : box.height / 2 / Math.abs(dy);
  const t = Math.min(tx, ty, 1);
  return { x: mid.x + dx * t, y: mid.y + dy * t };
}

/**
 * A straight route between two boxes, middle to middle, cut at both boxes; a
 * route of an element to itself leaves its right side and comes back on its top
 */
export function straightRoute(source: Rect, target: Rect, self: boolean): Point[] {
  if (self) {
    const r = trbl(source);
    const mid = midOf(source);
    return [
      { x: r.right, y: mid.y },
      { x: r.right + 30, y: mid.y },
      { x: r.right + 30, y: r.top - 30 },
      { x: mid.x, y: r.top - 30 },
      { x: mid.x, y: r.top },
    ];
  }
  const a = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const b = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  return [exitOf(source, b), exitOf(target, a)].map((p) => ({ x: round(p.x), y: round(p.y) }));
}

/** a box of a shape's bounds */
const rectOfBounds = (b: BoundsElement): Rect => ({ x: b.x, y: b.y, width: b.width, height: b.height });

/**
 * A file's first DMNDiagram: its shapes by the element each draws, its edges by
 * the requirement or association each draws. A shape or an edge whose element
 * the file does not have (dmn-moddle leaves the reference out) is kept as it is.
 */
export class Drawing {
  readonly diagram: DmnDiagramElement;
  readonly #shapes = new Map<ModdleElement, DiagramElement>();
  readonly #edges = new Map<ModdleElement, DiagramElement>();
  readonly #moddle: Moddle;
  readonly #taken: Set<string>;

  private constructor(diagram: DmnDiagramElement, moddle: Moddle, taken: Set<string>) {
    this.diagram = diagram;
    this.#moddle = moddle;
    this.#taken = taken;
    for (const d of diagram.diagramElements ?? []) {
      const el = d.dmnElementRef;
      if (el === undefined) continue;
      if (d.$type === "dmndi:DMNShape" && d.bounds !== undefined && !this.#shapes.has(el)) this.#shapes.set(el, d);
      if (d.$type === "dmndi:DMNEdge" && !this.#edges.has(el)) this.#edges.set(el, d);
    }
  }

  /** the file's diagram, or undefined when it has none */
  static of(root: DefinitionsElement, moddle: Moddle, taken: Set<string>): Drawing | undefined {
    const diagram = root.dmnDI?.diagrams?.[0];
    return diagram === undefined ? undefined : new Drawing(diagram, moddle, taken);
  }

  /** the file's diagram, made (a DMNDI with one DMNDiagram) where it has none */
  static ensure(root: DefinitionsElement, moddle: Moddle, taken: Set<string>): Drawing {
    const found = Drawing.of(root, moddle, taken);
    if (found !== undefined) return found;
    const take = (id: string): string => {
      taken.add(id);
      return id;
    };
    const diagram = moddle.create<DmnDiagramElement>("dmndi:DMNDiagram", {
      id: take(diId("DMNDiagram_", root.id ?? "diagram", (id) => taken.has(id))),
      diagramElements: [],
    });
    const di = (root.dmnDI ??= moddle.create<DmnDiElement>("dmndi:DMNDI", { diagrams: [] }));
    (di.diagrams ??= []).push(diagram);
    return new Drawing(diagram, moddle, taken);
  }

  #take(prefix: "DMNShape_" | "DMNEdge_", of: string): string {
    const id = diId(prefix, of, (x) => this.#taken.has(x));
    this.#taken.add(id);
    return id;
  }

  /** whether the diagram draws any element at all */
  get drawsAny(): boolean {
    return this.#shapes.size > 0;
  }

  /** the box of the element's shape, or undefined when it has none */
  rectOf(el: ModdleElement): Rect | undefined {
    const b = this.#shapes.get(el)?.bounds;
    return b === undefined ? undefined : rectOfBounds(b);
  }

  /** every shape of the diagram with its box, the ones whose element the file lacks included; in the file's order */
  *shapes(): Generator<{ el: ModdleElement | undefined; rect: Rect }> {
    for (const d of this.diagram.diagramElements ?? []) {
      if (d.$type === "dmndi:DMNShape" && d.bounds !== undefined)
        yield { el: d.dmnElementRef, rect: rectOfBounds(d.bounds) };
    }
  }

  /** whether the requirement or association has an edge */
  hasEdge(el: ModdleElement): boolean {
    return this.#edges.has(el);
  }

  /** draws the element in `rect`, or moves its shape there; whether its box changed */
  place(el: ModdleElement, rect: Rect): boolean {
    const shape = this.#shapes.get(el);
    if (shape?.bounds !== undefined) {
      const b = shape.bounds;
      if (b.x === rect.x && b.y === rect.y && b.width === rect.width && b.height === rect.height) return false;
      b.x = rect.x;
      b.y = rect.y;
      b.width = rect.width;
      b.height = rect.height;
      return true;
    }
    const created = this.#moddle.create<DiagramElement>("dmndi:DMNShape", {
      id: this.#take("DMNShape_", el.id ?? "shape"),
      dmnElementRef: el,
      bounds: this.#moddle.create<BoundsElement>("dc:Bounds", { ...rect }),
    });
    (this.diagram.diagramElements ??= []).push(created);
    this.#shapes.set(el, created);
    return true;
  }

  /** draws the requirement or association along `points`, or re-routes its edge; whether its route changed */
  route(el: ModdleElement, points: readonly Point[]): boolean {
    const waypoint = points.map((p) => this.#moddle.create<PointElement>("dc:Point", { x: p.x, y: p.y }));
    const edge = this.#edges.get(el);
    if (edge !== undefined) {
      const was = edge.waypoint ?? [];
      if (was.length === points.length && was.every((p, i) => p.x === points[i]!.x && p.y === points[i]!.y)) {
        return false;
      }
      edge.waypoint = waypoint;
      return true;
    }
    const created = this.#moddle.create<DiagramElement>("dmndi:DMNEdge", {
      id: this.#take("DMNEdge_", el.id ?? "edge"),
      dmnElementRef: el,
      waypoint,
    });
    (this.diagram.diagramElements ??= []).push(created);
    this.#edges.set(el, created);
    return true;
  }

  /**
   * removes the shapes and edges that draw `elements`, in one pass over the
   * diagram whatever their number; the ids they free are released into `release`
   */
  erase(elements: Iterable<ModdleElement>, release: (id: string | undefined) => void): void {
    const gone = new Set<DiagramElement>();
    for (const el of elements) {
      for (const d of [this.#shapes.get(el), this.#edges.get(el)]) {
        if (d === undefined) continue;
        gone.add(d);
        release(d.id);
        release(d.bounds?.id);
      }
      this.#shapes.delete(el);
      this.#edges.delete(el);
    }
    if (gone.size > 0) this.diagram.diagramElements = (this.diagram.diagramElements ?? []).filter((d) => !gone.has(d));
  }
}
