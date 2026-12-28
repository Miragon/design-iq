/**
 * The layout mode `repair` (docs/local-designiq-phase-2.md, 3.5 and 4.3), which
 * moves nothing: a connection whose route reaches its two elements keeps it, as a
 * modeler-made file keeps its bytes; one whose route does not (it was moved
 * off, or never drawn) is routed anew from mid to mid, and the rake its parent
 * draws with it is drawn as one.
 */
import { cut, type Point, type ToolWords } from "@miragon/modeler-operations";

import type { Chain } from "./chain.ts";
import type { ChainRoute, ChainShape } from "./elements.ts";
import { RoutePass, TouchedRoutes } from "./routes.ts";

/** how far outside its element a route's end may lie and still reach it */
const REACH = 1;

export class Repair {
  readonly #chain: Chain;
  readonly #words: ToolWords;

  constructor(chain: Chain, words: ToolWords) {
    this.#chain = chain;
    this.#words = words;
  }

  /** draws the routes that miss their elements; a line for each that changed, by its id */
  run(): ReadonlyMap<string, string> {
    const lines = new Map<string, string>();
    const detached = this.#detached();
    // a hierarchy connection is drawn with its parent's rake: its siblings are drawn with it
    const parents = [...detached.keys()].filter((r) => r.type === "hierarchy").map((r) => r.source);
    const touched = new TouchedRoutes(new Set(), parents);
    const pass = new RoutePass("repair", this.#words);
    for (const route of this.#chain.routes) {
      const why = detached.get(route);
      if (why !== undefined) {
        // the bendpoints it had were drawn for where its elements were
        pass.anew(route);
        lines.set(route.id, `routed ${cut(route.id)} anew between ${this.#ends(route)}: ${why}`);
      } else if (touched.has(route) && pass.again(route)) {
        lines.set(route.id, touched.line(route));
      }
    }
    return lines;
  }

  /** the connections whose routes do not reach their two elements, each with what it misses */
  #detached(): ReadonlyMap<ChainRoute, string> {
    const detached = new Map<ChainRoute, string>();
    for (const route of this.#chain.routes) {
      const leaves = Repair.#reaches(route.waypoints[0], route.source);
      const arrives = Repair.#reaches(route.waypoints.at(-1), route.target);
      if (leaves && arrives) continue;
      if (leaves) detached.set(route, `its route did not reach ${cut(route.target.id)}`);
      else if (arrives) detached.set(route, `its route did not leave ${cut(route.source.id)}`);
      else detached.set(route, "its route reached neither");
    }
    return detached;
  }

  #ends(route: ChainRoute): string {
    return `${cut(route.source.id)} and ${cut(route.target.id)}`;
  }

  /** whether `p` lies on the box of `s`, give or take REACH */
  static #reaches(p: Point | undefined, s: ChainShape): boolean {
    return (
      p !== undefined &&
      p.x >= s.x - REACH &&
      p.x <= s.x + s.width + REACH &&
      p.y >= s.y - REACH &&
      p.y <= s.y + s.height + REACH
    );
  }
}
