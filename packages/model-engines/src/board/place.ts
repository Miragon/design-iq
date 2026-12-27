/**
 * Where the Board engine puts a node (docs/local-designiq-phase-2.md, 3.5 and
 * 4.2), at the op that places it, on a slot of slots.ts: a new node without a
 * hint goes right of the board's top-level content, top-aligned, 80 away (the
 * first one at the board's origin); `in` a group takes the group's next cell, row
 * by row (three a row, from 32 in and 64 down, 32 apart); a neighbour hint puts
 * the node beside its neighbour, in the neighbour's group, 80 away and aligned
 * with it, a new node's taken slot swept on by 40 (up for `above`, down
 * otherwise), `near` taking the first side free as it is, else the first a sweep
 * frees (right, below, left, above). A move never sweeps past a neighbour: past
 * what lies there, the node would stand next to that instead, so a taken slot is
 * no room, naming what lies there. In a group a slot left of or above the group's
 * padding is no room: a group grows to the right and down only (growth.ts), and
 * pushes the nodes it grows into out of its way (settle.ts).
 *
 * A new node's size, a group's padding and the sides an arrow faces are the
 * canvas's own, the schema model's NEW_NODE, GROUP_PADDING and facingSides, so the
 * engine places a node as the canvas does. Every node whose box changes is named
 * in a format line, in ids and words, never a number of the file.
 *
 * A host may run the engine on the thread that answers its clients, so no step
 * scans every sibling once per node it moves: a cascade of pushes files the siblings in a
 * grid (siblings.ts), tidy's kept boxes are indexed (tidy.ts), and the budgets of
 * both end a pile in no-room.
 */
import {
  cut,
  type EngineRefusal,
  idList,
  NEAR,
  type Rect,
  type Side,
  SIDE_WORDS,
  whole,
} from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { BoardDoc } from "./doc.ts";
import { BoardContent, GroupCells, NeighbourSlots, type Slot, type SlotNode } from "./slots.ts";

/** where an op places or moves a node */
export type Where =
  | { readonly kind: "default" }
  | { readonly kind: "in"; readonly group: string }
  | { readonly kind: "out" }
  | { readonly kind: Side | "near"; readonly anchor: string };

/** a node an op places: a new one, or with its id one it moves, whose slot next to a neighbour is never swept */
interface PlaceRequest extends SlotNode {
  readonly op: BatchOp;
  readonly where: Where;
  /** the op a no-room refusal offers with another side; none where no op of one node would do */
  readonly skeleton?: Record<string, unknown> | undefined;
}

/** the place an op gives a node: its box, the group it goes to and the words of its line */
export interface Place {
  readonly rect: Rect;
  readonly parent: string | undefined;
  readonly words: string;
}

/** how many ids a refusal names of what lies in a slot before it counts the rest */
const FEW = 3;

/** the placement of one node on a board */
export class Placement {
  readonly #doc: BoardDoc;
  readonly #request: PlaceRequest;

  constructor(doc: BoardDoc, request: PlaceRequest) {
    this.#doc = doc;
    this.#request = request;
  }

  /** the node's place, or the no-room refusal that says what is in its way */
  find(): Place {
    const { where } = this.#request;
    switch (where.kind) {
      case "default":
        return this.#rightOfContent();
      case "in":
        return this.#inGroup(where.group);
      case "out":
        return this.#outOfGroup();
      default:
        return this.#beside(where.kind, where.anchor);
    }
  }

  #rightOfContent(): Place {
    const content = new BoardContent(this.#doc);
    return {
      rect: content.rightOf(this.#request.size),
      parent: undefined,
      words: content.isEmpty ? "on the empty board" : "right of the board's content",
    };
  }

  #inGroup(group: string): Place {
    const into = this.#request.id === undefined ? "in" : "into";
    return {
      rect: new GroupCells(this.#doc, group).next(this.#request),
      parent: group,
      words: `${into} ${cut(group)}, in its next cell`,
    };
  }

  /** right of the moved node's group, swept until free */
  #outOfGroup(): Place {
    const { op, id } = this.#request;
    const group = this.#doc.parentOf(id!)!;
    const slot = new NeighbourSlots(this.#doc, group, this.#request, true).on("rightOf");
    if (slot === undefined) {
      const what = `no room right of ${cut(group)}; move ${cut(id!)} next to a neighbour instead`;
      throw op.refusal("no-room", what, "model", { ids: [group] });
    }
    return {
      rect: slot.rect,
      parent: this.#doc.parentOf(group),
      words: `out of ${cut(group)}, right of it${Placement.#along(slot)}`,
    };
  }

  #beside(kind: Side | "near", anchor: string): Place {
    const slots = new NeighbourSlots(this.#doc, anchor, this.#request, this.#request.id === undefined);
    const side = kind === "near" ? slots.near() : kind;
    const slot = side && slots.on(side);
    if (side === undefined || slot === undefined) throw this.#noRoom(kind, anchor, slots);
    const words =
      kind === "near" ? `near ${cut(anchor)}, ${SIDE_WORDS[side]} it` : `${SIDE_WORDS[side]} ${cut(anchor)}`;
    return {
      rect: slot.rect,
      parent: this.#doc.parentOf(anchor),
      words: `${words}${Placement.#along(slot)}`,
    };
  }

  /** what a line adds for a slot a sweep moved on to */
  static #along(slot: Slot): string {
    return slot.swept ? ", further along where it was free" : "";
  }

  /** no slot beside the neighbour: what lies there, and the op to send instead where another side has room */
  #noRoom(kind: Side | "near", anchor: string, slots: NeighbourSlots): EngineRefusal {
    const { op, id, skeleton } = this.#request;
    const side = kind === "near" ? undefined : kind;
    // another side with room, for a hint that named one side
    const other = side === undefined ? undefined : NEAR.find((s) => s !== side && slots.on(s) !== undefined);
    // the op to send instead names the neighbour and the moved node: only ids a line shows whole
    const sendable = whole(anchor) && (id === undefined || whole(id));
    const send = other && sendable && skeleton ? { ...skeleton, [other]: anchor } : undefined;
    const instead = send && `send instead ${JSON.stringify(send)}`;
    const taken = side === undefined ? [] : slots.taken(side);
    if (side !== undefined && id !== undefined && taken.length > 0) {
      // a move: what lies next to the neighbour would still lie between the two past it
      const [lie, them] = taken.length === 1 ? ["lies", "it"] : ["lie", "them"];
      const what =
        `${idList(taken, FEW, "and")} ${lie} ${SIDE_WORDS[side]} ${cut(anchor)}, where ${cut(id)} would go; ` +
        (instead ?? `name another neighbour, or move ${them} first`);
      return op.refusal("no-room", what, "model", { ids: [id, anchor, ...taken.slice(0, FEW)], send });
    }
    const what =
      `no room ${side === undefined ? "near" : SIDE_WORDS[side]} ${cut(anchor)}; ` +
      (instead ?? "move a neighbour first, or name another one");
    return op.refusal("no-room", what, "model", { ids: [anchor], send });
  }
}
