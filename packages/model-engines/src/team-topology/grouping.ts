/**
 * A team drawn around others: a platform drawn around the teams that make it up
 * (a platform grouping), or an enabling team inside a stream-aligned one. The
 * file has no key for it, it is read from where the teams lie (`surrounds`), so
 * what moves one of them alone takes the drawing's meaning away.
 *
 * The engine does not lay such a drawing out yet: `tidy` and `redraw` would set
 * the inner teams beside the outer one, so they refuse it (`grouping`), and the
 * placement pass keeps the inner teams where they are (place.ts). Pure.
 */
import { surrounds } from "@designiq/notations/team-topology";
import {
  cut,
  EngineRefusal,
  idList,
  type ModelLayoutMode,
  RectIndex,
  type ToolWords,
} from "@miragon/modeler-operations";
import type { TeamNode } from "@miragon/team-topologies-schema-model";

import { Box } from "./box.ts";
import { ById } from "./by-id.ts";
import { MODELER } from "./modeler.ts";

/** the ids a refusal's words name before they count the rest */
const FEW = 3;

export class Grouping {
  /** the team drawn around the others */
  readonly around: string;
  /** the teams inside it, by id, at least one */
  readonly inner: readonly string[];

  private constructor(around: string, inner: readonly string[]) {
    this.around = around;
    this.inner = inner;
  }

  /** the first of `teams`, by id, that is drawn around others; undefined where none is */
  static first(teams: readonly TeamNode[]): Grouping | undefined {
    const byId = new ById(teams);
    const index = new RectIndex<string>();
    for (const team of byId) index.add(Box.of(team), team.id);
    for (const team of byId) {
      const box = Box.of(team);
      const inner = index.all(box).filter((hit) => surrounds(box, hit.rect));
      if (inner.length > 0)
        return new Grouping(
          team.id,
          inner.map((hit) => hit.value),
        );
    }
    return undefined;
  }

  /** `grouping`: `mode` would take the inner teams out; with the way out where they lie there by mistake */
  refusal(mode: ModelLayoutMode, words: ToolWords): EngineRefusal {
    const them = this.inner.length === 1 ? "it" : "them";
    const they = this.inner.length === 1 ? "it lies" : "they lie";
    return new EngineRefusal(
      "grouping",
      `${mode}: ${cut(this.around)} is drawn around ${idList(this.inner, FEW, "and")}, and laying the teams out would ` +
        `take ${them} out of it; a person arranges the drawing in ${MODELER}, or, where ${they} there ` +
        `by mistake, move ${them} out with ${words.edit} first, then ${mode} again`,
      "model",
      { ids: [this.around, ...this.inner.slice(0, FEW)].map((id) => cut(id)) },
    );
  }
}
