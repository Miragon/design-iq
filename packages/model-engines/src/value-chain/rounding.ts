/** What the write rounds of a value chain: the format keeps three decimals of a position, a size and a route. */
import { cut } from "@miragon/modeler-operations";
import type { ValueChainDocument } from "@miragon/value-chain-schema-model";

import { ChainRoute, ChainShape } from "./elements.ts";
import { FormatNumber } from "./format-number.ts";

export class Rounding {
  readonly #doc: ValueChainDocument;

  constructor(doc: ValueChainDocument) {
    this.#doc = doc;
  }

  /** a line for every element and connection whose numbers the write rounds, but for those `named` has: another line names them */
  lines(named: { has(id: string): boolean }): string[] {
    const lines: string[] = [];
    for (const { id, bounds } of [...this.#doc.elements].sort(ChainShape.byId)) {
      if (named.has(id)) continue;
      const position = Rounding.#isRounded(bounds.x, bounds.y);
      const size = Rounding.#isRounded(bounds.width, bounds.height);
      if (!position && !size) continue;
      const what = position && size ? "position and size" : position ? "position" : "size";
      lines.push(`rounded ${cut(id)}'s ${what} to three decimals, as the format writes it`);
    }
    for (const { id, waypoints } of [...this.#doc.connections].sort(ChainRoute.byId)) {
      if (named.has(id) || !waypoints.some((p) => Rounding.#isRounded(p.x, p.y))) continue;
      lines.push(`rounded ${cut(id)}'s route to three decimals, as the format writes it`);
    }
    return lines;
  }

  static #isRounded(...numbers: readonly number[]): boolean {
    return numbers.some((n) => new FormatNumber(n).isRounded);
  }
}
