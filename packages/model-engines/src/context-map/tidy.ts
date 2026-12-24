/**
 * The layout mode `tidy` (docs/local-designiq-phase-2.md, 3.5 and 4.1): it pushes
 * overlapping contexts apart to the right and leaves every other one where it is.
 */
import { cut, EngineRefusal, Rectangle, TIDY_MOVES, type ToolWords, walkApart } from "@miragon/modeler-operations";

import type { BoundedContext, CmDocument } from "./draft.ts";
import { MapRoom } from "./room.ts";
import { BOUND, CLOSE, GAP } from "./slots.ts";

/**
 * tidy: in reading order, a context that overlaps one already kept goes right
 * past it until it overlaps none, on the kit's walk (walkApart): by GAP off one it
 * is related to, since the two then stand next to each other and the line between
 * them needs the same room for its letters and chips, else by CLOSE, so that it
 * runs into no more of its row than it has to. A context the walk takes along to
 * where another ended leaves that one by the gap of the two, so the gaps differ
 * within a pile and none is left overlapping. At most TIDY_MOVES moves a context
 * (3.5's bound on a sweep), and a pile is taken apart in one step a context. One
 * that still overlaps after them, or would go past the map's bounds, with CLOSE
 * for every gap too (MapRoom.layOut), is `no-room`, and the caller moves it with an
 * op first (`words`: the host's tools). One still overlapping after its moves sits in
 * a pile too tight for tidy: its refusal offers redraw too, which lays such a map
 * out in one call.
 */
export class Tidy {
  readonly #doc: CmDocument;
  readonly #words: ToolWords;
  /** the contexts each one has a relationship with */
  readonly #related: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(doc: CmDocument, words: ToolWords) {
    this.#doc = doc;
    this.#words = words;
    const related = new Map(doc.contexts.map((c) => [c.id, new Set<string>()]));
    for (const { from, to } of doc.relationships) {
      related.get(from)?.add(to);
      related.get(to)?.add(from);
    }
    this.#related = related;
  }

  /** moves the contexts and answers a line for each one that moved */
  run(): string[] {
    return new MapRoom(this.#doc).layOut((wide) => this.#walk(wide));
  }

  #walk(wide: boolean): string[] {
    const walked = walkApart([...this.#doc.contexts].sort(Tidy.#byReadingOrder), {
      rectOf: MapRoom.rectOf,
      put: (c, r) => {
        c.position = { x: r.x, y: r.y };
      },
      move: (c, at, hit) => {
        const gap = wide && this.#related.get(c.id)!.has(hit.id) ? GAP : CLOSE;
        const to = { ...at, x: Math.round(hit.position.x + hit.size.width + gap) };
        if (!new Rectangle(to).within(BOUND)) throw this.#pastTheBounds(c, hit);
        return { to, ways: 0 };
      },
      // a context moves only right: it keeps its row
      lane: (r) => String(r.y),
      stuck: (c, hit) => this.#stuck(c, hit),
    });
    return walked.map(({ item, first }) => `moved ${cut(item.id)} right, off its overlap with ${cut(first.id)}`);
  }

  #pastTheBounds(c: BoundedContext, hit: BoundedContext): EngineRefusal {
    return new EngineRefusal(
      "no-room",
      `tidy: no room right of ${cut(hit.id)} for ${cut(c.id)} inside the map's bounds; move ${cut(c.id)} ` +
        `with ${this.#words.edit} (below or above a neighbour), then tidy again`,
      "model",
      { ids: [cut(c.id), cut(hit.id)] },
    );
  }

  #stuck(c: BoundedContext, hit: BoundedContext): EngineRefusal {
    return new EngineRefusal(
      "no-room",
      `tidy: ${cut(c.id)} still overlaps ${cut(hit.id)} after ${TIDY_MOVES} moves right; move ${cut(c.id)} ` +
        `with ${this.#words.edit} (below or above a neighbour), then tidy again, or lay the whole map out anew with ` +
        `${this.#words.layout} in mode redraw`,
      "model",
      { ids: [cut(c.id), cut(hit.id)] },
    );
  }

  static #byReadingOrder(a: BoundedContext, b: BoundedContext): number {
    return a.position.x - b.position.x || a.position.y - b.position.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
}
