/**
 * The layout mode `tidy` (docs/local-designiq-phase-2.md, 3.5 and 4.2): it pushes
 * overlapping nodes apart to the right, the innermost groups first, and leaves
 * every other one where it is.
 */
import { cut, EngineRefusal, RectIndex } from "@miragon/modeler-operations";

import { Bounds } from "./bounds.ts";
import type { BoardDoc } from "./doc.ts";
import { GroupGrowth } from "./growth.ts";
import { CELL_GAP } from "./slots.ts";

/** the hops tidy may make, every node's together, before it is no room: a pile of thousands on one spot */
const HOPS = 1_000_000;

/**
 * tidy: the members of every group, the innermost groups first, then the top
 * level; in reading order a node that overlaps one already kept goes right past
 * it until it overlaps none, a group moving with its members; a group then grows
 * to hold its members.
 */
export class Tidy {
  readonly #doc: BoardDoc;
  readonly #format: string[] = [];
  #budget = HOPS;

  constructor(doc: BoardDoc) {
    this.#doc = doc;
  }

  /** moves the nodes and answers a line for each one that moved and each group that grew */
  run(): readonly string[] {
    for (const parent of this.#innermostFirst()) {
      this.#tidyMembers(parent);
      const growth = new GroupGrowth(this.#doc, parent).toHold(this.#doc.childrenOf(parent));
      if (growth !== undefined) this.#format.push(`grew ${cut(growth.group)} to hold its members`);
    }
    return this.#format;
  }

  /** what holds nodes, the deepest first, then by id; the top level (undefined) last */
  #innermostFirst(): (string | undefined)[] {
    const parents = new Set<string | undefined>([undefined]);
    for (const id of this.#doc.drawn()) {
      const parent = this.#doc.parentOf(id);
      if (parent !== undefined) parents.add(parent);
    }
    const depth = (id: string | undefined): number => (id === undefined ? 0 : 1 + this.#doc.ancestorsOf(id).length);
    return [...parents].sort((a, b) => depth(b) - depth(a) || Tidy.#byId(a ?? "", b ?? ""));
  }

  #tidyMembers(parent: string | undefined): void {
    const kept = new RectIndex<string>();
    const bounds = new Bounds(this.#doc, parent);
    for (const id of [...this.#doc.childrenOf(parent)].sort((a, b) => this.#byReadingOrder(a, b))) {
      // the hops on a box of its own, written once: integers, as moveTo writes them
      let rect = this.#doc.rect(id);
      let first: string | undefined;
      for (let hit = kept.first(rect); hit !== undefined; hit = kept.first(rect)) {
        if (--this.#budget < 0) throw Tidy.#tooManyHops(id);
        first ??= hit.value;
        rect = { ...rect, x: Math.round(hit.rect.x + hit.rect.width + CELL_GAP), y: Math.round(rect.y) };
        if (!bounds.hold(rect)) throw Bounds.noRoom(undefined, `to tidy ${cut(id)}`, id);
      }
      if (first !== undefined) {
        this.#doc.moveTo(id, rect.x, rect.y);
        this.#format.push(`moved ${cut(id)} right, off its overlap with ${cut(first)}`);
      }
      kept.add(rect, id);
    }
  }

  static #tooManyHops(id: string): EngineRefusal {
    return new EngineRefusal(
      "no-room",
      `too many overlaps to tidy in one pass (${cut(id)} among them); move nodes apart first`,
      "model",
      { ids: [cut(id)] },
    );
  }

  #byReadingOrder(a: string, b: string): number {
    const [ra, rb] = [this.#doc.rect(a), this.#doc.rect(b)];
    return ra.x - rb.x || ra.y - rb.y || Tidy.#byId(a, b);
  }

  static #byId(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
  }
}
