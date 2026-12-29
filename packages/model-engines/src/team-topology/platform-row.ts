/**
 * The platforms of a redraw: a row below the stream-aligned teams, left-aligned
 * with the first. A drawing that seats the columns they serve (E19 (a)) has those
 * that serve one first, in the order of the first column each serves. Where a
 * platform's place in the row, at its width, would not keep a pair with a column
 * (seated, or carried along with both its teams) and does not reach that column,
 * which lies right of it, the platform grows to the right, in width only, as far
 * as the far edge of each such column, where that width seats every one of those
 * pairs. A column that lies left of where the row puts the platform cannot be
 * reached: `pair-broken`, naming the platform below it.
 */
import { cut, EngineRefusal, idList, type Point, type Rect, Rectangle } from "@miragon/modeler-operations";
import type { TeamNode } from "@miragon/team-topologies-schema-model";

import { COLUMN_GAP } from "./arrangement.ts";
import { Box } from "./box.ts";
import { ById } from "./by-id.ts";
import { MODELER } from "./modeler.ts";
import { Seats } from "./seat.ts";
import type { ServedColumn, ServedColumns } from "./served-columns.ts";
import type { Sheet } from "./sheet.ts";

/** how many columns a line names before it counts the rest */
const FEW = 3;

export class PlatformRow {
  readonly #sheet: Sheet;
  /** the place of each stream-aligned team among them */
  readonly #columnAt: ReadonlyMap<string, number>;
  readonly #served: ServedColumns | undefined;
  /** the platforms drawn so far, left to right */
  readonly #drawn: { readonly id: string; readonly box: Box }[] = [];

  /** `streams`: the stream-aligned teams as the sheet has them drawn; `served`: the columns to seat, undefined where none is */
  constructor(sheet: Sheet, streams: readonly TeamNode[], served: ServedColumns | undefined) {
    this.#sheet = sheet;
    this.#columnAt = new Map(streams.map((t, k) => [t.id, k]));
    this.#served = served;
  }

  draw(platforms: readonly TeamNode[], corner: Point): void {
    let { x } = corner;
    for (const t of this.#inOrder(platforms)) {
      const slot = this.#sheet.free(t.id, { x, y: corner.y, ...t.size }, "right", COLUMN_GAP);
      const unseated = this.#servedBy(t).filter((s) => !this.#keeps(t, slot, s));
      const wide = this.#widened(t, slot, unseated);
      const box = wide?.box ?? slot;
      for (const s of unseated) this.#refuseLeftOf(t, box, s);
      this.#sheet.draw(t.id, box, "below the stream-aligned teams");
      if (wide !== undefined) this.#sheet.say(`widened ${cut(t.id)} to reach ${idList(wide.columns, FEW, "and")}`);
      this.#drawn.push({ id: t.id, box });
      x = Math.round(box.right + COLUMN_GAP);
    }
  }

  #inOrder(platforms: readonly TeamNode[]): TeamNode[] {
    const first = new Map(platforms.map((t) => [t, Math.min(...this.#servedBy(t).map((s) => this.#place(s)))]));
    return [...platforms].sort((a, b) => {
      const [fa, fb] = [first.get(a)!, first.get(b)!];
      if (fa !== fb) return fa - fb;
      return a.position.x - b.position.x || a.position.y - b.position.y || ById.compare(a, b);
    });
  }

  /** the columns a platform serves, left to right, those of one column by the interactions' ids */
  #servedBy(t: TeamNode): ServedColumn[] {
    return [...(this.#served?.of(t.id) ?? [])].sort((a, b) => this.#place(a) - this.#place(b));
  }

  #place({ column }: ServedColumn): number {
    return this.#columnAt.get(column)!;
  }

  /**
   * `t` at `slot` as wide as it takes to reach the columns of `unseated` right of
   * it: only toward a column it does not reach, as widening.ts widens, and only where
   * that seats every pair it widens for. One it reaches and cannot seat, or one no
   * width seats (the gap below a taller column), is the final check's.
   */
  #widened(t: TeamNode, slot: Box, unseated: readonly ServedColumn[]): { box: Box; columns: string[] } | undefined {
    const beyond = unseated.filter((s) => this.#sheet.at(s.column).x >= slot.right);
    if (beyond.length === 0) return undefined;
    const right = Math.max(...beyond.map((s) => this.#sheet.at(s.column).right));
    const box = new Box({ ...slot, width: right - slot.x });
    return beyond.every((s) => this.#keeps(t, box, s))
      ? { box, columns: [...new Set(beyond.map((s) => s.column))] }
      : undefined;
  }

  /** whether `t` at `box` keeps a pair: seated on its seat, or carried along because the column moved as `t` did */
  #keeps(t: TeamNode, box: Box, { column: id, size, arrangement }: ServedColumn): boolean {
    const column = this.#sheet.at(id);
    const [columnWas, platformWas] = [this.#sheet.was(id), this.#sheet.was(t.id)];
    if (column.x - columnWas.x === box.x - platformWas.x && column.y - columnWas.y === box.y - platformWas.y)
      return true;
    const teamsAt = (rect: Rect): string[] => [
      ...this.#sheet.covered(rect),
      ...(new Rectangle(rect).overlaps(box) ? [t.id] : []),
    ];
    return new Seats(teamsAt).on({ id, box: column }, { id: t.id, box }, size, arrangement).ok;
  }

  /** `pair-broken` where the column lies left of `t`, which grows to the right alone, and its pair is not kept */
  #refuseLeftOf(t: TeamNode, box: Box, served: ServedColumn): void {
    const column = this.#sheet.at(served.column);
    if (column.right > box.x || this.#keeps(t, box, served)) return;
    const under = this.#drawn.find((p) => p.box.x < column.right && column.x < p.box.right)?.id;
    const [platform, name] = [cut(t.id), cut(served.column)];
    throw new EngineRefusal(
      "pair-broken",
      `redraw cannot seat ${cut(served.interaction)} on ${name} and ${platform}: ` +
        (under !== undefined
          ? `${cut(under)} lies below ${name} in the row of platforms, so ${platform} cannot reach it`
          : `the platforms before ${platform} in its row leave it no room below ${name}`) +
        `; a person moves the platforms in ${MODELER}; tidy keeps the drawing instead`,
      "model",
      { ids: [served.interaction, served.column, t.id, ...(under !== undefined ? [under] : [])].map((id) => cut(id)) },
    );
  }
}
