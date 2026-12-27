/**
 * How the board makes room after an op placed, moved or grew nodes
 * (docs/local-designiq-phase-2.md, 3.5 and 4.2): the nodes they newly overlap go
 * out of their way, their group grows to hold them (growth.ts), and makes room in
 * its own group in turn, up to the top level.
 */
import { cut, type EngineRefusal, type Rect, Rectangle } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import { Bounds } from "./bounds.ts";
import type { BoardDoc } from "./doc.ts";
import { GroupGrowth } from "./growth.ts";
import { Siblings } from "./siblings.ts";
import { CELL_GAP } from "./slots.ts";

/** the pushes one change may make before it is no room */
const PUSHES = 2_000;

/** nodes of one group (or of the top level) that moved or grew, each with its box before, none for one that is new there */
type Movers = ReadonlyMap<string, Rect | undefined>;

/** the room one change of an op makes */
export class Settling {
  readonly #doc: BoardDoc;
  readonly #op: BatchOp;
  readonly #format: string[] = [];
  #budget = PUSHES;

  constructor(doc: BoardDoc, op: BatchOp) {
    this.#doc = doc;
    this.#op = op;
  }

  /** settles `movers` and answers a format line for every push and every growth */
  settle(movers: Movers): readonly string[] {
    let level: Movers | undefined = movers;
    while (level !== undefined) level = this.#settleLevel(level);
    return this.#format;
  }

  /**
   * After nodes joined `group` where they lie on the board (an ungroup or a removed
   * group gave them to it): nothing is pushed, since they stay where they were, but
   * the group grows to hold them, and settles as any group that grew.
   */
  hold(group: string | undefined, members: readonly string[]): readonly string[] {
    const grown = this.#grow(group, members);
    return grown === undefined ? this.#format : this.settle(grown);
  }

  /**
   * The siblings the movers newly overlap pushed out of their way (right where a
   * sibling lay right of the old box, else down), and the siblings those overlap
   * then, and so on; the group grown to hold every node that moved in it, which is
   * the next level's mover.
   */
  #settleLevel(movers: Movers): Movers | undefined {
    const [doc, queue] = [this.#doc, [...movers.keys()]];
    if (queue.length === 0) return undefined;
    const parent = doc.parentOf(queue[0]!);
    const siblings = new Siblings(doc, parent, movers.size);
    const bounds = new Bounds(doc, parent);
    /** the nodes that moved, each with its box before */
    const moved = new Map(movers);
    // the mover each pushed node makes room for, at the cascade's start: what a refusal names
    const cause = new Map(queue.map((m) => [m, m]));
    // the pushed nodes queue up behind the movers; an index, since a cascade can queue thousands
    for (let next = 0; next < queue.length; next++) {
      const m = queue[next]!;
      const [box, before] = [doc.rect(m), moved.get(m)];
      // a push moves a sibling off `box`, so the siblings `box` overlaps stay those it overlaps now
      for (const s of siblings.overlapping(box)) {
        if (s === m) continue;
        const was = doc.rect(s);
        if (before !== undefined && new Rectangle(before).overlaps(was)) continue;
        if (--this.#budget < 0) throw this.#tooManyPushes(cause.get(m)!);
        const right = before === undefined ? was.x >= box.x : was.x >= before.x + before.width;
        const x = Math.round(right ? box.x + box.width + CELL_GAP : was.x);
        const y = Math.round(right ? was.y : box.y + box.height + CELL_GAP);
        if (!bounds.hold({ ...was, x, y })) throw Bounds.noRoom(this.#op.at, `to push ${cut(s)} aside`, s);
        doc.moveTo(s, x, y);
        siblings.moved(s);
        this.#format.push(`moved ${cut(s)} ${right ? "right" : "down"} to make room for ${cut(m)}`);
        moved.set(s, was);
        cause.set(s, cause.get(m)!);
        queue.push(s);
      }
    }
    return this.#grow(parent, moved.keys());
  }

  #grow(group: string | undefined, members: Iterable<string>): Movers | undefined {
    const growth = new GroupGrowth(this.#doc, group).toHold(members, this.#op.at);
    if (growth === undefined) return undefined;
    this.#format.push(`grew ${cut(growth.group)} to hold ${cut(growth.cause)}`);
    return new Map([[growth.group, growth.before]]);
  }

  /**
   * No room for `cause`, the mover a cascade of pushes began with (a new node, a
   * moved one, a group that grew), when making room for it would take more than
   * PUSHES pushes: it names the node the caller can move, never a pushed one.
   */
  #tooManyPushes(cause: string): EngineRefusal {
    const what =
      `no room for ${cut(cause)}: making room for it would push more than ${PUSHES.toLocaleString("en-US")} ` +
      "nodes aside; move nodes apart first";
    return this.#op.refusal("no-room", what, "model", { ids: [cause] });
  }
}
