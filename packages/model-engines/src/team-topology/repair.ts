/**
 * The layout mode `repair` (docs/local-designiq-phase-2.md, 3.5), which moves no
 * team: every seated or corridor interaction goes back on its seat (seat.ts),
 * where that lies on its two teams and no third. One in a corridor that has no
 * such seat stays, with a note; one seated on teams that do not face each other
 * stays as it is. On a modeler-made file every interaction sits on its seat
 * already, so `repair` writes the bytes it read (K-TT).
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import { cut, EngineRefusal } from "@miragon/modeler-operations";

import { ById } from "./by-id.ts";
import type { InteractionShape, TtDocument } from "./draft.ts";
import { PairEnds } from "./ends.ts";
import type { LayoutResult } from "./layout.ts";
import { MODELER } from "./modeler.ts";
import { Parted } from "./parted.ts";
import type { Seat } from "./seat.ts";
import { StandingTeams } from "./standing-teams.ts";

export class Repair {
  readonly #doc: TtDocument;
  readonly #before: PairEnds;
  readonly #teams: StandingTeams;
  readonly #format: string[] = [];
  readonly #notes: string[] = [];

  constructor(doc: TtDocument) {
    this.#doc = doc;
    this.#before = new PairEnds(doc);
    this.#teams = new StandingTeams(doc.nodes);
  }

  /** seats the interactions; a line for each that moved, a note for each it left in a corridor */
  run(): LayoutResult {
    for (const i of new ById(this.#doc.interactions)) this.#repair(i, this.#before.byId.get(i.id));
    const parted = Parted.in(this.#doc, this.#before);
    if (parted !== undefined) throw Repair.#unexpectedChange(parted);
    return { format: this.#format, notes: this.#notes };
  }

  #repair(i: InteractionShape, ends: InteractionEnds | undefined): void {
    if (ends?.between === undefined) return;
    const seated = this.#teams.reseat(i, ends.between, ends.arrangement);
    if (seated.ok) {
      if (seated.line !== undefined) this.#format.push(seated.line);
      return;
    }
    // a seated one sits on both teams already: it stays as it is
    if (ends.seating !== "corridor") return;
    const [a, b] = ends.between;
    this.#notes.push(`left ${cut(i.id)} between ${cut(a)} and ${cut(b)}: ${Repair.#why(seated)}`);
  }

  static #why(seat: Exclude<Seat, { readonly ok: true }>): string {
    switch (seat.why) {
      case "gap":
        return `their gap is wider than it, so it cannot sit on both; a person moves them closer in ${MODELER}`;
      case "between":
        return `${cut(seat.team)} lies where it would sit; a person moves one of the three in ${MODELER}`;
      case "not-facing":
        return `they do not face each other, so it cannot sit on both; a person moves one of them in ${MODELER}`;
    }
  }

  /** a net: a seat it gives an interaction lies on the two teams it connected and no third */
  static #unexpectedChange({ first, pair }: Parted): EngineRefusal {
    const teams = pair ? ` on ${cut(pair[0])} and ${cut(pair[1])}` : "";
    return new EngineRefusal(
      "unexpected-change",
      `repair would part ${cut(first)}${teams}; nothing was written`,
      "internal",
    );
  }
}
