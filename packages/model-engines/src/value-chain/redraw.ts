/**
 * The layout mode `redraw` (docs/local-designiq-phase-2.md, 3.5's Value Chain row):
 * the value chain drawn anew from its connections, as the modeler's append rules
 * would have drawn it: its sequence chains in rows (rows.ts), the sub-steps and org
 * units of a step below it (blocks.ts).
 *
 * The drawing keeps the top-left corner of the value chain (rounded), moved inside
 * the format's bounds where it would leave them, and a drawing larger than the
 * bounds is no-room. Every connection is routed anew from mid to mid, by the ported
 * layouter (layout.ts), as the canvas draws a new connection.
 */
import { cut, EngineRefusal, type ToolWords } from "@miragon/modeler-operations";
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

import type { Chain } from "./chain.ts";
import type { ChainShape } from "./elements.ts";
import { Extent } from "./extent.ts";
import { RoutePass } from "./routes.ts";
import { Rows } from "./rows.ts";

export class Redraw {
  readonly #chain: Chain;
  readonly #words: ToolWords;

  constructor(chain: Chain, words: ToolWords) {
    this.#chain = chain;
    this.#words = words;
  }

  /** moves the elements and draws every route; a line for each that changed, by its id */
  run(): ReadonlyMap<string, string> {
    const lines = new Map<string, string>();
    if (this.#chain.shapes.size === 0) return lines;
    const rows = new Rows(this.#chain.shapes.values());
    const { dx, dy } = this.#shift(rows);
    for (const s of rows.members) {
      const at = rows.at(s);
      const [x, y] = [at.x + dx, at.y + dy];
      if (x === s.x && y === s.y) continue;
      s.moveTo(x, y);
      lines.set(s.id, `redrew ${cut(s.id)} ${Redraw.#where(rows, s)}`);
    }
    const pass = new RoutePass("redraw", this.#words);
    for (const route of this.#chain.routes) {
      if (pass.anew(route)) lines.set(route.id, `re-routed ${cut(route.id)} anew`);
    }
    return lines;
  }

  /** what puts the drawing at the value chain's top-left corner, inside the bounds, or no-room where it fits none */
  #shift(rows: Rows): { readonly dx: number; readonly dy: number } {
    const now = new Extent(this.#chain.shapes.values());
    const drawn = new Extent(rows.members.map((s) => ({ ...rows.at(s), width: s.width, height: s.height })));
    const dx = Redraw.#fit(now.left, drawn.left, drawn.right);
    const dy = Redraw.#fit(now.top, drawn.top, drawn.bottom);
    if (dx !== undefined && dy !== undefined) return { dx, dy };
    throw new EngineRefusal(
      "no-room",
      "redraw: the value chain drawn anew would not fit inside the format's bounds; move elements with " +
        `${this.#words.edit} or tidy instead`,
      "model",
    );
  }

  /** how far a drawing from `low` to `high` moves for its near edge to lie at `corner`, or as close as the bounds allow */
  static #fit(corner: number, low: number, high: number): number | undefined {
    if (high - low > 2 * COORDINATE_LIMIT) return undefined;
    const near = Math.max(Math.round(corner), -COORDINATE_LIMIT);
    return Math.min(near, Math.floor(COORDINATE_LIMIT - (high - low))) - low;
  }

  /** where an element is drawn, in a line */
  static #where(rows: Rows, s: ChainShape): string {
    const parent = rows.parentOf(s);
    if (parent === undefined) return `in row ${rows.rowOf(s)}`;
    return `${s.type === "orgUnit" ? "below" : "under"} ${cut(parent.id)}`;
  }
}
