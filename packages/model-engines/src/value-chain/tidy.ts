/**
 * The layout mode `tidy` (docs/local-designiq-phase-2.md, 3.5 and 4.3): in reading
 * order (top to bottom, then left to right), an element that overlaps one already
 * kept moves right or down past it, whichever is shorter, until it overlaps none;
 * then every connection on a moved element, and every rake under the parent of
 * one, is routed as the canvas routes it when an element moves (a sequence keeps
 * its bendpoints).
 */
import {
  cut,
  EngineRefusal,
  type Rect,
  Rectangle,
  TIDY_MOVES,
  type TidyMove,
  type ToolWords,
  walkApart,
} from "@miragon/modeler-operations";
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

import type { Chain } from "./chain.ts";
import { ChainShape } from "./elements.ts";
import { RoutePass, TouchedRoutes } from "./routes.ts";

/** the gap tidy leaves right of an element it moves past, and below one */
const GAP_RIGHT = 45;
const GAP_DOWN = 30;
/** the ways a move goes */
const RIGHT = 1;
const DOWN = 2;

/**
 * tidy, on the kit's walk (walkApart): an element moves at most TIDY_MOVES times
 * (3.5's bound on a sweep). One that still overlaps, or has no room right of or
 * below what it overlaps inside the format's bounds, is `no-room`, and the caller
 * moves it with an op first (`words`: the host's tools). A pile is taken apart in
 * one step an element (the kit's walk says how).
 */
export class Tidy {
  readonly #chain: Chain;
  readonly #words: ToolWords;

  constructor(chain: Chain, words: ToolWords) {
    this.#chain = chain;
    this.#words = words;
  }

  /** moves the elements and draws their routes; a line for each that changed, by its id */
  run(): ReadonlyMap<string, string> {
    const lines = new Map<string, string>();
    const moved = new Set<ChainShape>();
    const walked = walkApart([...this.#chain.shapes.values()].sort(ChainShape.byReadingOrder), {
      rectOf: (s) => s.rect,
      put: (s, r) => s.moveTo(r.x, r.y),
      move: (s, at, hit) => this.#move(s, at, hit),
      stuck: (s, hit) => this.#stuck(s, hit),
    });
    for (const { item, first, ways } of walked) {
      const where = ways === (RIGHT | DOWN) ? "right and down" : ways === RIGHT ? "right" : "down";
      lines.set(item.id, `moved ${cut(item.id)} ${where}, off its overlap with ${cut(first.id)}`);
      moved.add(item);
    }
    if (moved.size === 0) return lines;
    const touched = new TouchedRoutes(moved);
    const pass = new RoutePass("tidy", this.#words);
    for (const route of this.#chain.routes) {
      if (touched.has(route) && pass.again(route)) lines.set(route.id, touched.line(route));
    }
    return lines;
  }

  /** right or down past `hit`, whichever is shorter, or the other way where that leaves the format's bounds */
  #move(s: ChainShape, at: Rect, hit: ChainShape): TidyMove {
    const across = { ...at, x: Math.round(hit.x + hit.width + GAP_RIGHT) };
    const below = { ...at, y: Math.round(hit.y + hit.height + GAP_DOWN) };
    const options = across.x - at.x <= below.y - at.y ? [across, below] : [below, across];
    const to = options.find((r) => new Rectangle(r).within(COORDINATE_LIMIT));
    if (to === undefined) {
      const what = `no room right of or below ${cut(hit.id)} for ${cut(s.id)} inside the value chain's bounds`;
      throw this.#noRoom(what, s, hit);
    }
    return { to, ways: (to.x !== at.x ? RIGHT : 0) | (to.y !== at.y ? DOWN : 0) };
  }

  #stuck(s: ChainShape, hit: ChainShape): EngineRefusal {
    return this.#noRoom(`${cut(s.id)} still overlaps ${cut(hit.id)} after ${TIDY_MOVES} moves right or down`, s, hit);
  }

  #noRoom(what: string, s: ChainShape, hit: ChainShape): EngineRefusal {
    return new EngineRefusal(
      "no-room",
      `tidy: ${what}; move ${cut(s.id)} with ${this.#words.edit}, then tidy again`,
      "model",
      { ids: [cut(s.id), cut(hit.id)] },
    );
  }
}
