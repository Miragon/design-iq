/**
 * What the elements of a board say of each other, as the canvas resolves it: the
 * group each drawn node lies in (Nesting) and the arrows at each node
 * (ArrowEnds). Both are built in one pass over the board and kept by BoardDoc
 * while a batch changes it, so that no op passes over the board once a node.
 */
import { isEdgeAttrs, isNodeAttrs } from "@miragon/board-schema-model";

import type { Attrs } from "./elements.ts";

/**
 * The drawn nodes' groups and children, as projectBoard resolves a parent: a
 * node's `parent` where that names a drawn node and closes no cycle.
 */
export class Nesting {
  readonly #parents = new Map<string, string>();
  readonly #children = new Map<string | undefined, string[]>();
  /** how many drawn nodes name an id as their parent, resolved or not: a node no one names leaves alone */
  readonly #named = new Map<string, number>();

  constructor(elements: ReadonlyMap<string, Attrs>) {
    const drawn = new Set<string>();
    for (const [id, a] of elements) if (isNodeAttrs(a)) drawn.add(id);
    for (const id of drawn) {
      const parent = elements.get(id)?.parent;
      if (typeof parent !== "string") continue;
      this.#named.set(parent, (this.#named.get(parent) ?? 0) + 1);
      if (drawn.has(parent) && !Nesting.#onCycle(id, parent, elements, drawn)) this.#parents.set(id, parent);
    }
    for (const id of drawn) {
      const parent = this.#parents.get(id);
      const list = this.#children.get(parent);
      if (list) list.push(id);
      else this.#children.set(parent, [id]);
    }
  }

  /** whether the way up from `parent` comes back to `id` */
  static #onCycle(
    id: string,
    parent: string,
    elements: ReadonlyMap<string, Attrs>,
    drawn: ReadonlySet<string>,
  ): boolean {
    const seen = new Set<string>();
    let at: unknown = parent;
    while (typeof at === "string" && drawn.has(at) && !seen.has(at)) {
      if (at === id) return true;
      seen.add(at);
      at = elements.get(at)?.parent;
    }
    return false;
  }

  /** a drawn node's group (or other parent the canvas resolves); undefined on the board's top level */
  parentOf(id: string): string | undefined {
    return this.#parents.get(id);
  }

  /** the drawn nodes of a group, or of the top level (undefined), in the order the file holds them */
  childrenOf(parent: string | undefined): readonly string[] {
    return this.#children.get(parent) ?? [];
  }

  /** every drawn node, group by group, each group's in the order the file holds them */
  all(): string[] {
    return [...this.#children.values()].flat();
  }

  /**
   * Takes a drawn node that left the board out, where no other names it as its
   * parent: its group's members stay as they are. False where one does, and what
   * lies in what is to be read anew.
   */
  leave(id: string, attrs: Attrs): boolean {
    if ((this.#named.get(id) ?? 0) > 0) return false;
    const siblings = this.#children.get(this.#parents.get(id));
    const at = siblings?.indexOf(id) ?? -1;
    if (at >= 0) siblings!.splice(at, 1);
    this.#parents.delete(id);
    if (typeof attrs.parent === "string") {
      this.#named.set(attrs.parent, (this.#named.get(attrs.parent) ?? 1) - 1);
    }
    return true;
  }
}

/** the arrows the outline shows, by each of their two ends */
export class ArrowEnds {
  readonly #arrows = new Map<string, Set<string>>();

  constructor(elements: ReadonlyMap<string, Attrs>) {
    for (const [id, a] of elements) this.add(id, a);
  }

  add(id: string, attrs: Attrs): void {
    if (!isEdgeAttrs(attrs)) return;
    for (const end of [attrs.source, attrs.target]) {
      const arrows = this.#arrows.get(end);
      if (arrows) arrows.add(id);
      else this.#arrows.set(end, new Set([id]));
    }
  }

  remove(id: string, attrs: Attrs): void {
    if (!isEdgeAttrs(attrs)) return;
    for (const end of [attrs.source, attrs.target]) this.#arrows.get(end)?.delete(id);
  }

  /** the arrows that leave or reach `id`, by id */
  at(id: string): string[] {
    return [...(this.#arrows.get(id) ?? [])].sort();
  }
}
