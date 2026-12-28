/** What the write rounds of a topology: the format keeps two decimals of a position and a size. */
import { cut } from "@miragon/modeler-operations";
import type { TtDocument } from "@miragon/team-topologies-schema-model";

export class Rounding {
  readonly #doc: TtDocument;

  constructor(doc: TtDocument) {
    this.#doc = doc;
  }

  /** a line for every element whose numbers the write rounds: teams, interactions, flows, annotations, each in the file's order */
  lines(): string[] {
    const lines: string[] = [];
    const { nodes, interactions, flows, annotations } = this.#doc;
    for (const { id, position, size } of [...nodes, ...interactions, ...flows, ...annotations]) {
      const moved = Rounding.#isRounded(position.x, position.y);
      const sized = Rounding.#isRounded(size.width, size.height);
      if (!moved && !sized) continue;
      const what = moved && sized ? "position and size" : moved ? "position" : "size";
      lines.push(`rounded ${cut(id)}'s ${what} to two decimals, as the format writes it`);
    }
    return lines;
  }

  static #isRounded(...numbers: readonly number[]): boolean {
    return numbers.some((n) => Math.round(n * 100) / 100 !== n);
  }
}
