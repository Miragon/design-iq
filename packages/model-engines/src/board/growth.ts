/**
 * How a group grows on the board: right and down only, to hold what it holds plus
 * its padding, so that no member of it moves.
 */
import { GROUP_PADDING } from "@miragon/board-schema-model";
import { type At, cut, type Rect } from "@miragon/modeler-operations";

import { Bounds } from "./bounds.ts";
import type { BoardDoc } from "./doc.ts";

/** a group that grew: its box before, and the first member it grew for */
interface Growth {
  readonly group: string;
  readonly before: Rect;
  readonly cause: string;
}

/** the node that nodes lie in, or the board's top level (undefined): only a group grows */
export class GroupGrowth {
  readonly #doc: BoardDoc;
  readonly #group: string | undefined;

  constructor(doc: BoardDoc, group: string | undefined) {
    this.#doc = doc;
    this.#group = group;
  }

  /**
   * Grows the group to hold `members`. Undefined when it holds them as it is (or
   * is no group); one that would grow past the board's bounds is no room.
   */
  toHold(members: Iterable<string>, at?: At): Growth | undefined {
    const [doc, group] = [this.#doc, this.#group];
    if (group === undefined || !doc.isGroup(group)) return undefined;
    const before = doc.rect(group);
    let { width, height } = before;
    let cause: string | undefined;
    for (const id of members) {
      const r = doc.rect(id);
      const [right, bottom] = [r.x + r.width + GROUP_PADDING.side, r.y + r.height + GROUP_PADDING.side];
      if (right > width || bottom > height) cause ??= id;
      width = Math.max(width, right);
      height = Math.max(height, bottom);
    }
    if (cause === undefined) return undefined;
    const grown = { ...before, width: Math.round(width), height: Math.round(height) };
    if (!new Bounds(doc, doc.parentOf(group)).hold(grown)) {
      throw Bounds.noRoom(at, `for ${cut(group)} to grow`, group);
    }
    doc.resize(group, width, height);
    return { group, before, cause };
  }
}
