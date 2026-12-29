/** The engine's bounds, and an element that lies outside them or would. */
import { cut, EngineRefusal, Rectangle } from "@miragon/modeler-operations";
import type { TtDocument } from "@miragon/team-topologies-schema-model";

import { Box } from "./box.ts";
import { MODELER } from "./modeler.ts";

/**
 * Every element the engine reads or writes lies within plus or minus this on
 * both axes, its far edges included. The Team Topology schema model takes any
 * finite coordinate; the engine keeps the bound the Context Map schema model
 * sets (MAX_COORDINATE), so its arithmetic stays exact in whole units and no
 * placement or layout runs out toward a number it cannot step past.
 */
export const BOUND = 1_000_000;

/** each of its refusals is `no-room` */
export class OutOfBounds {
  readonly #id: string;

  constructor(id: string) {
    this.#id = id;
  }

  /** the first element outside the bounds (teams, interactions, flows, annotations, each in the file's order) */
  static first(doc: TtDocument): OutOfBounds | undefined {
    for (const list of [doc.nodes, doc.interactions, doc.flows, doc.annotations]) {
      for (const e of list) if (!new Rectangle(Box.of(e)).within(BOUND)) return new OutOfBounds(e.id);
    }
    return undefined;
  }

  /** the file has the element there, so the engine places nothing in the topology and changes nothing in it */
  inTheFile(): EngineRefusal {
    return this.#refusal(
      `${cut(this.#id)} lies outside the area the engine works in, so it changes nothing in this topology; ` +
        `a person moves it in nearer the other elements in ${MODELER}, then this again`,
    );
  }

  /** `what` (a change, a layout mode) would put the element there */
  after(what: string): EngineRefusal {
    return this.#refusal(
      `${what} would put ${cut(this.#id)} outside the area the engine works in; nothing was changed`,
    );
  }

  /** a layout mode has no other place for the element */
  noRoomFor(mode: string): EngineRefusal {
    return this.#refusal(
      `${mode} finds no room for ${cut(this.#id)} inside the area the engine works in; a person moves the teams in ${MODELER}`,
    );
  }

  #refusal(message: string): EngineRefusal {
    return new EngineRefusal("no-room", message, "model", { ids: [cut(this.#id)] });
  }
}
