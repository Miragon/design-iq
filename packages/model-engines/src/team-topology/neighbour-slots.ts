/**
 * The slot next to a neighbour, one for an add's hint and a move's, so a move to
 * where an add put an element changes nothing.
 *
 * - **Stream-aligned teams along their arrangement** keep the arrangement's gap
 *   (TeamArrangement.along, the one a new column or lane keeps) next to another
 *   stream-aligned team, and next to a neighbour at or past the arrangement's end,
 *   where a new column or lane goes on past what is in the way. They stay in line
 *   with it (the columns' top, the lanes' left edge) where they then still face the
 *   neighbour. A column next to an enabling team inside the row keeps the side's gap.
 * - **The only stream-aligned team** goes above a platform left-aligned with it, as
 *   the first one does (default-places.ts).
 * - **Notes** keep NOTE_GAP beside a neighbour, as a new note keeps it right of its
 *   target.
 * - **Everything else** keeps STACK_GAP below or above a neighbour and SIDE_GAP
 *   beside it, centred on it.
 */
import { type Rect, Rectangle, type Side, type Size } from "@miragon/modeler-operations";

import { NOTE_GAP, SIDE_GAP, STACK_GAP, TeamArrangement } from "./arrangement.ts";
import { Box } from "./box.ts";
import type { Anchor } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** `gap`: what a sweep past what is in the way keeps */
interface NeighbourSlot {
  readonly rect: Rect;
  readonly gap: number;
}

export class NeighbourSlots {
  readonly #scene: Scene;

  constructor(scene: Scene) {
    this.#scene = scene;
  }

  /** the slot of `ids`, whose box has `size` */
  of(ids: readonly string[], size: Size, hint: Anchor): NeighbourSlot {
    const shapes = ids.filter((id) => this.#scene.kindOf(id) !== "interaction");
    if (shapes.length > 0 && shapes.every((id) => this.#scene.team(id)?.type === "stream-aligned")) {
      return this.#ofStreams(new Set(ids), size, hint);
    }
    const areNotes = shapes.length > 0 && shapes.every((id) => this.#scene.kindOf(id) === "annotation");
    const isBeside = hint.side === "leftOf" || hint.side === "rightOf";
    return this.#centred(size, hint, areNotes && isBeside ? NOTE_GAP : undefined);
  }

  #ofStreams(ids: ReadonlySet<string>, size: Size, hint: Anchor): NeighbourSlot {
    const { side, anchor } = hint;
    const arrangement = TeamArrangement.along(this.#scene.teams(), ids);
    const last = arrangement.members.at(-1);
    if (last === undefined) {
      return side === "above" && this.#scene.team(anchor)?.type === "platform"
        ? this.#aboveLeftAligned(size, anchor)
        : this.#centred(size, hint);
    }
    const isColumns = arrangement.orientation === "columns";
    const isAlong = (side === "leftOf" || side === "rightOf") === isColumns;
    if (!isAlong || !this.#continues(arrangement, hint)) return this.#centred(size, hint);
    const slot = this.#centred(size, hint, arrangement.gap);
    const neighbour = this.#scene.box(anchor);
    const lined = new Box(
      isColumns ? { ...slot.rect, y: Math.round(last.position.y) } : { ...slot.rect, x: Math.round(last.position.x) },
    );
    const isFacing = isColumns
      ? lined.y < neighbour.bottom && neighbour.y < lined.bottom
      : lined.x < neighbour.right && neighbour.x < lined.right;
    return isFacing ? { rect: lined, gap: arrangement.gap } : slot;
  }

  /** whether a team next to the neighbour goes on with the arrangement: next to one of its kind, or at its end */
  #continues({ members }: TeamArrangement, { side, anchor }: Anchor): boolean {
    if (this.#scene.team(anchor)?.type === "stream-aligned") return true;
    // the far edge toward the side, as a number that grows that way
    const far = (box: Box): number =>
      side === "rightOf" ? box.right : side === "leftOf" ? -box.x : side === "below" ? box.bottom : -box.y;
    const end = members.reduce((max, team) => Math.max(max, far(Box.of(team))), Number.NEGATIVE_INFINITY);
    return far(this.#scene.box(anchor)) >= end;
  }

  #aboveLeftAligned(size: Size, platform: string): NeighbourSlot {
    const box = this.#scene.box(platform);
    const rect = new Rectangle(box).beside(size, "above", STACK_GAP);
    return { rect: { ...rect, x: Math.round(box.x) }, gap: STACK_GAP };
  }

  #centred(size: Size, { side, anchor }: Anchor, gap: number = NeighbourSlots.#gapOn(side)): NeighbourSlot {
    return { rect: new Rectangle(this.#scene.box(anchor)).beside(size, side, gap), gap };
  }

  /** a stack's gap, or a side's */
  static #gapOn(side: Side): number {
    return side === "below" || side === "above" ? STACK_GAP : SIDE_GAP;
  }
}
