/**
 * How the engine draws the connections of a value chain once its elements lie
 * where they stay: each route by the ported layouter (layout.ts), at the format's
 * three decimals and inside its bounds, and which routes a move of elements
 * touches, as the canvas draws them again when an element moves.
 */
import { cut, EngineRefusal, type Point, type ToolWords } from "@miragon/modeler-operations";

import type { ChainRoute, ChainShape } from "./elements.ts";
import { FormatNumber } from "./format-number.ts";
import { Layouter } from "./layout.ts";

/** one pass over the connections of a value chain whose elements move no more */
export class RoutePass {
  readonly #layouter = new Layouter();
  readonly #what: string;
  readonly #words: ToolWords;

  /** `what`: the layout mode or the op that draws, which a refusal points to */
  constructor(what: string, words: ToolWords) {
    this.#what = what;
    this.#words = words;
  }

  /** draws a route through the bendpoints it has; whether it runs elsewhere than before */
  again(route: ChainRoute): boolean {
    return this.#draw(route, route.bends);
  }

  /** draws a route from mid to mid, as the canvas draws a new one: any bendpoints it had go */
  anew(route: ChainRoute): boolean {
    return this.#draw(route, []);
  }

  #draw(route: ChainRoute, bends: readonly Point[]): boolean {
    const points = this.#settled(route, this.#layouter.layoutConnection(route, bends));
    const before = route.waypoints;
    const stays =
      points.length === before.length && points.every((p, i) => p.x === before[i]!.x && p.y === before[i]!.y);
    route.runAlong(points);
    return !stays;
  }

  /** a route at the format's three decimals, inside its bounds, else no-room in the caller's words */
  #settled(route: ChainRoute, points: readonly Point[]): Point[] {
    return points.map((p) => {
      const x = new FormatNumber(p.x);
      const y = new FormatNumber(p.y);
      if (!x.isCoordinate || !y.isCoordinate) throw this.#outside(route);
      return { x: x.written, y: y.written };
    });
  }

  #outside(route: ChainRoute): EngineRefusal {
    const [source, target] = [cut(route.source.id), cut(route.target.id)];
    return new EngineRefusal(
      "no-room",
      `${this.#what}: the route of ${cut(route.id)} would leave the value chain's bounds; move ${source} or ${target} ` +
        `with ${this.#words.edit} first`,
      "model",
      { ids: [cut(route.id), source, target] },
    );
  }
}

/**
 * The connections that elements which `moved` touch: every one on such an element,
 * and every hierarchy connection of a parent whose rake changed with them, that of
 * a moved child or a moved parent itself.
 */
export class TouchedRoutes {
  readonly #moved: ReadonlySet<ChainShape>;
  readonly #raked: ReadonlySet<ChainShape>;

  /** `raked`: the parents whose rakes change for another reason (a child came or went, a route missed its child) */
  constructor(moved: ReadonlySet<ChainShape>, raked: Iterable<ChainShape> = []) {
    this.#moved = moved;
    const parents = new Set(raked);
    for (const s of moved) for (const p of [s, ...s.parents]) parents.add(p);
    this.#raked = parents;
  }

  has(route: ChainRoute): boolean {
    return (
      this.#moved.has(route.source) ||
      this.#moved.has(route.target) ||
      (route.type === "hierarchy" && this.#raked.has(route.source))
    );
  }

  /** why a route it has was drawn again, in a line */
  line(route: ChainRoute): string {
    const ends = [route.source, route.target].filter((s) => this.#moved.has(s));
    return ends.length > 0
      ? `re-routed ${cut(route.id)}: ${ends.map((s) => cut(s.id)).join(" and ")} moved`
      : `re-routed ${cut(route.id)} with the rake under ${cut(route.source.id)}`;
  }
}
