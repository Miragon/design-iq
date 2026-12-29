/** What follows the teams and flows a layout mode moved: their interactions, then the annotations on any of them. */
import { cut, type Rect } from "@miragon/modeler-operations";

import { ById } from "./by-id.ts";
import type { InteractionShape, TtDocument } from "./draft.ts";
import type { PairEnds } from "./ends.ts";
import { StandingTeams } from "./standing-teams.ts";

interface Shift {
  readonly dx: number;
  readonly dy: number;
}

const STILL: Shift = { dx: 0, dy: 0 };

export class Followers {
  readonly #doc: TtDocument;
  readonly #before: PairEnds;
  readonly #teams: StandingTeams;
  /** how far each element moved, by its id: the teams and flows, then the interactions as they follow */
  readonly #shifts = new Map<string, Shift>();
  readonly #format: string[] = [];

  /** made once the teams and flows of `doc` stand where they stay; `was`: their boxes before the mode */
  constructor(doc: TtDocument, before: PairEnds, was: ReadonlyMap<string, Rect>) {
    this.#doc = doc;
    this.#before = before;
    this.#teams = new StandingTeams(doc.nodes);
    for (const { id, position } of [...doc.nodes, ...doc.flows]) {
      const old = was.get(id);
      if (old !== undefined) this.#shift(id, { dx: position.x - old.x, dy: position.y - old.y });
    }
  }

  /**
   * Moves what follows; a line for each that moved. An interaction is re-seated on
   * its pair where its teams moved apart, or wherever it can be when `reseatAll`;
   * one whose teams moved alike that is not re-seated moves with them; any other
   * stays, for the mode's final check to refuse.
   */
  run(reseatAll: boolean): string[] {
    for (const i of new ById(this.#doc.interactions)) this.#interaction(i, reseatAll);
    for (const n of new ById(this.#doc.annotations)) {
      const on = n.attachedTo;
      const by = on === undefined ? undefined : this.#shifts.get(on);
      if (on === undefined || by === undefined) continue;
      n.position = { x: n.position.x + by.dx, y: n.position.y + by.dy };
      this.#format.push(`moved ${cut(n.id)} with ${cut(on)}`);
    }
    return this.#format;
  }

  #interaction(i: InteractionShape, reseatAll: boolean): void {
    const { between: pair, arrangement } = this.#before.byId.get(i.id) ?? {};
    if (pair === undefined) return;
    const [a, b] = pair.map((id) => this.#shifts.get(id) ?? STILL) as [Shift, Shift];
    const isAlike = a.dx === b.dx && a.dy === b.dy;
    if (reseatAll || !isAlike) {
      const { x, y } = i.position;
      const seated = this.#teams.reseat(i, pair, arrangement);
      if (seated.ok) {
        if (seated.line !== undefined) this.#format.push(seated.line);
        this.#shift(i.id, { dx: i.position.x - x, dy: i.position.y - y });
        return;
      }
    }
    if (!isAlike || (a.dx === 0 && a.dy === 0)) return;
    i.position = { x: i.position.x + a.dx, y: i.position.y + a.dy };
    this.#shift(i.id, a);
    this.#format.push(`moved ${cut(i.id)} with ${cut(pair[0])} and ${cut(pair[1])}`);
  }

  #shift(id: string, by: Shift): void {
    if (by.dx !== 0 || by.dy !== 0) this.#shifts.set(id, by);
  }
}
