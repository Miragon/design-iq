/**
 * The columns the platforms of a topology serve: an x-as-a-service from a platform
 * to the stream-aligned team above it, as the ends before a redraw read it. Toward
 * them a redraw widens a platform (E19 (a)), toward no other team: a collaboration
 * or a facilitating interaction widens nothing.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import type { Size } from "@miragon/modeler-operations";
import type { TtDocument } from "@miragon/team-topologies-schema-model";

import type { PairEnds } from "./ends.ts";

export interface ServedColumn {
  readonly interaction: string;
  readonly column: string;
  /** the interaction's size, and how its teams faced each other */
  readonly size: Size;
  readonly arrangement: InteractionEnds["arrangement"];
}

export class ServedColumns {
  /** by the platform's id, in the order of the interactions' ids */
  readonly #byPlatform = new Map<string, ServedColumn[]>();

  constructor(doc: TtDocument, before: PairEnds) {
    const typeOf = new Map(doc.nodes.map((t) => [t.id, t.type]));
    const sizes = new Map(doc.interactions.filter((i) => i.mode === "x-as-a-service").map((i) => [i.id, i.size]));
    for (const id of [...before.byId.keys()].sort()) {
      const { between, arrangement } = before.byId.get(id)!;
      const size = sizes.get(id);
      if (between === undefined || arrangement === "side-by-side" || size === undefined) continue;
      const [column, platform] = between;
      if (typeOf.get(column) !== "stream-aligned" || typeOf.get(platform) !== "platform") continue;
      const served = this.#byPlatform.get(platform) ?? [];
      served.push({ interaction: id, column, size, arrangement });
      this.#byPlatform.set(platform, served);
    }
  }

  get isEmpty(): boolean {
    return this.#byPlatform.size === 0;
  }

  of(platform: string): readonly ServedColumn[] {
    return this.#byPlatform.get(platform) ?? [];
  }
}
