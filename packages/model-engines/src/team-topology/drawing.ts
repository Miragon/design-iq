/**
 * One drawing of a redraw: the stream-aligned teams as columns or lanes from
 * where the first one stands, the platforms in a row below them, the enabling
 * teams left, the complicated-subsystem teams right, the flows above, every
 * interaction seated again, every annotation with what it is on.
 */
import { cut, EngineRefusal, Rectangle } from "@miragon/modeler-operations";
import { TEAM_TYPE_SPECS, type TeamType } from "@miragon/team-topologies-schema-model";

import { NOTE_GAP, ORIGIN, SIDE_GAP, STACK_GAP, TeamArrangement } from "./arrangement.ts";
import { BOUND, OutOfBounds } from "./bounds.ts";
import { Box } from "./box.ts";
import { ById } from "./by-id.ts";
import type { TeamNode, TtDocument } from "./draft.ts";
import type { PairEnds } from "./ends.ts";
import { Followers } from "./follow.ts";
import { MODELER } from "./modeler.ts";
import { Parted } from "./parted.ts";
import { PlatformRow } from "./platform-row.ts";
import type { ServedColumns } from "./served-columns.ts";
import { Sheet } from "./sheet.ts";
import { StreamOrder } from "./stream-order.ts";

export class Drawing {
  readonly #doc: TtDocument;
  readonly #before: PairEnds;
  readonly #served: ServedColumns | undefined;
  readonly #arrangement: TeamArrangement;
  readonly #was: ReadonlyMap<string, Box>;
  readonly #sheet: Sheet;

  /** `served`: the columns the drawing widens a platform for, undefined where every team keeps its size */
  constructor(doc: TtDocument, before: PairEnds, served?: ServedColumns) {
    this.#doc = doc;
    this.#before = before;
    this.#served = served;
    this.#arrangement = TeamArrangement.of(doc.nodes);
    this.#was = new Map([...doc.nodes, ...doc.flows].map((e) => [e.id, Box.of(e)]));
    this.#sheet = new Sheet(this.#was);
  }

  /** moves every element to its place in the drawing; the lines for the report */
  run(): string[] {
    const streams = this.#drawStreams();
    const band = new Box(
      Box.around(streams.map((t) => this.#sheet.at(t.id))) ?? {
        ...ORIGIN,
        ...TEAM_TYPE_SPECS["stream-aligned"].defaultSize,
      },
    );
    const corner = { x: Math.round(band.x), y: Math.round(band.bottom + STACK_GAP) };
    new PlatformRow(this.#sheet, streams, this.#served).draw(this.#ofType("platform"), corner);
    this.#drawEnabling(band);
    this.#drawSubsystems(band);
    this.#moveTeams();
    this.#drawFlows(Box.around(this.#doc.nodes.map((t) => Box.of(t))) ?? band);
    const followed = new Followers(this.#doc, this.#before, this.#was).run(true);
    const cleared = this.#clearNotes();
    const parted = Parted.in(this.#doc, this.#before);
    if (parted !== undefined) throw this.#pairBroken(parted);
    return [...this.#sheet.lines, ...followed, ...cleared];
  }

  /** the stream-aligned teams, drawn in the order it answers them */
  #drawStreams(): TeamNode[] {
    const { orientation, gap } = this.#arrangement;
    const order = new StreamOrder(this.#doc, this.#before, this.#arrangement);
    const streams = this.#ofType("stream-aligned").sort((a, b) => order.compare(a, b));
    const first = Box.around(streams.map((t) => Box.of(t)));
    let { x, y } = first ? { x: Math.round(first.x), y: Math.round(first.y) } : ORIGIN;
    for (const [k, t] of streams.entries()) {
      const box = new Box({ x, y, ...t.size });
      if (!new Rectangle(box).within(BOUND)) throw new OutOfBounds(t.id).noRoomFor("redraw");
      if (orientation === "columns") x = Math.round(box.right + gap);
      else y = Math.round(box.bottom + gap);
      this.#sheet.draw(t.id, box, `as ${orientation === "columns" ? "column" : "lane"} ${k + 1}`);
    }
    return streams;
  }

  /** left of the stream-aligned teams `band` is around, beside the first lane in lanes */
  #drawEnabling(band: Box): void {
    let { x } = band;
    for (const t of this.#topDown("enabling")) {
      const y = this.#arrangement.orientation === "columns" ? Drawing.#middle(band, t) : Math.round(band.y);
      const start = { x: Math.round(x - SIDE_GAP - t.size.width), y, ...t.size };
      const box = this.#sheet.free(t.id, start, "left", SIDE_GAP);
      this.#sheet.draw(t.id, box, "left of the stream-aligned teams");
      ({ x } = box);
    }
  }

  #drawSubsystems(band: Box): void {
    let { right } = band;
    for (const t of this.#topDown("complicated-subsystem")) {
      const start = { x: Math.round(right + SIDE_GAP), y: Drawing.#middle(band, t), ...t.size };
      const box = this.#sheet.free(t.id, start, "right", SIDE_GAP);
      this.#sheet.draw(t.id, box, "right of the stream-aligned teams");
      ({ right } = box);
    }
  }

  /** the teams where the sheet has them, a platform it widened at its new width */
  #moveTeams(): void {
    for (const t of this.#doc.nodes) {
      const { position, width } = this.#sheet.at(t.id);
      t.position = position;
      if (width !== t.size.width) t.size = { width, height: t.size.height };
    }
  }

  /** the flows above the teams, left-aligned with the leftmost one, the lowest first */
  #drawFlows(teams: Box): void {
    let { y } = teams;
    for (const f of [...this.#doc.flows].sort((a, b) => b.position.y - a.position.y || ById.compare(a, b))) {
      const start = { x: Math.round(teams.x), y: Math.round(y - STACK_GAP - f.size.height), ...f.size };
      const box = this.#sheet.free(f.id, start, "up", STACK_GAP);
      this.#sheet.draw(f.id, box, "above the teams");
      f.position = box.position;
      ({ y } = box);
    }
  }

  /** every annotation off what it would cover; one with no free slot below it stays: it covers no team's place in the drawing */
  #clearNotes(): string[] {
    const lines: string[] = [];
    for (const i of this.#doc.interactions) this.#sheet.take(i.id, Box.of(i));
    for (const n of new ById(this.#doc.annotations)) {
      const box = Box.of(n);
      const [under] = this.#sheet.covered(box);
      const slot = under === undefined ? undefined : this.#sheet.slot(box, "down", NOTE_GAP);
      if (under !== undefined && slot !== undefined) {
        n.position = { x: slot.x, y: slot.y };
        lines.push(`moved ${cut(n.id)} down, off its overlap with ${cut(under)}`);
      }
      this.#sheet.take(n.id, Box.of(n));
    }
    return lines;
  }

  #ofType(type: TeamType): TeamNode[] {
    return this.#doc.nodes.filter((t) => t.type === type);
  }

  #topDown(type: TeamType): TeamNode[] {
    return this.#ofType(type).sort(
      (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || ById.compare(a, b),
    );
  }

  /** the y at which a team stands centred beside `band` */
  static #middle(band: Box, { size }: TeamNode): number {
    return Math.round(band.y + band.height / 2 - size.height / 2);
  }

  #pairBroken(parted: Parted): EngineRefusal {
    const { first, pair, connecting, soWould, ids } = parted;
    const what = pair
      ? `redraw cannot seat ${cut(first)} on ${cut(pair[0])} and ${cut(pair[1])} in the ${this.#arrangement.orientation} it draws`
      : `redraw would ${connecting}; a person places it in ${MODELER}`;
    return new EngineRefusal("pair-broken", `${what}${soWould}; tidy keeps the drawing instead`, "model", { ids });
  }
}
