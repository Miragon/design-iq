/**
 * A board as the canvas draws it, kept current while a batch changes it: which
 * elements the outline shows (a node with a type, an arrow with two ends), which
 * nodes the canvas draws (isNodeAttrs: a known type, numbers for its box, a z
 * key), each drawn node's group as projectBoard resolves it (its `parent` where
 * that names a drawn node and closes no cycle) and its box, relative to that
 * group as the file stores it, or in board coordinates. Elements the outline
 * does not show stay untouched and unnamed; their ids stay taken.
 *
 * And the z keys of new nodes, as the canvas gives them: a node on top of every
 * node, a group behind every node (fractionalIndexBetween), with a key that
 * sorts there whatever keys the file holds.
 */
import { fractionalIndexBetween, isNodeAttrs } from "@miragon/board-schema-model";
import type { Rect } from "@miragon/modeler-operations";

import type { Attrs, Board } from "./read.ts";

/** a node's type as the canvas knows it */
export type NodeType = "model" | "text" | "image" | "group";

/** the kind words of a report line, by a node's type */
const TYPE_WORDS: Readonly<Record<string, string>> = {
  model: "model node",
  text: "note",
  image: "image",
  group: "group",
};

/** a node's kind in a report line, by its type */
export const typeWord = (type: string): string => (Object.hasOwn(TYPE_WORDS, type) ? TYPE_WORDS[type]! : "node");

/** the first line of a text that is not blank */
export const firstLine = (text: string): string | undefined => text.split("\n").find((line) => line.trim() !== "");

/** a drawn node that changes its group: the group (undefined: the top level) and its box's place in it */
export interface Regroup {
  readonly id: string;
  readonly parent: string | undefined;
  readonly x: number;
  readonly y: number;
}

/** an element an arrow index files: an arrow the outline shows, by its two ends */
const arrowEnds = (a: Attrs): [string, string] | undefined =>
  a.kind === "edge" && typeof a.source === "string" && typeof a.target === "string" ? [a.source, a.target] : undefined;

export class BoardDoc {
  readonly board: Board;
  #parents: Map<string, string> | undefined;
  #children: Map<string | undefined, string[]> | undefined;
  /** how many drawn nodes name an id as their parent, resolved or not: a node no one names leaves alone */
  #named: Map<string, number> | undefined;
  /** the arrows the outline shows, by each of their ends; built on first use */
  #ends: Map<string, Set<string>> | undefined;
  /** the boxes on the board of the nodes a change touched, as they were before it (moved) */
  readonly #was = new Map<string, Rect | undefined>();

  constructor(board: Board) {
    this.board = board;
  }

  get elements(): Map<string, Attrs> {
    return this.board.elements;
  }

  attrs(id: string): Attrs {
    const attrs = this.board.elements.get(id);
    if (attrs === undefined) throw new Error(`no element ${id}`);
    return attrs;
  }

  /** a node the outline shows: kind node with a type */
  isNode(id: string): boolean {
    const a = this.board.elements.get(id);
    return a !== undefined && a.kind === "node" && typeof a.type === "string";
  }

  /** an arrow the outline shows: kind edge with two ends */
  isArrow(id: string): boolean {
    const a = this.board.elements.get(id);
    return a !== undefined && a.kind === "edge" && typeof a.source === "string" && typeof a.target === "string";
  }

  /** a node the canvas draws */
  isDrawn(id: string): boolean {
    const a = this.board.elements.get(id);
    return a !== undefined && isNodeAttrs(a);
  }

  isGroup(id: string | undefined): boolean {
    return id !== undefined && this.isDrawn(id) && this.attrs(id).type === "group";
  }

  /** a node's or an arrow's kind in a report line */
  kindWord(id: string): string {
    if (this.isArrow(id)) return "arrow";
    const type = this.board.elements.get(id)?.type;
    return typeof type === "string" ? typeWord(type) : "node";
  }

  /**
   * A node's or an arrow's name as the board's outline shows it, by its type
   * (apps/local's boardModel): a model node or an image by its file only, a note
   * by its text's first line only, a group or a node of another type by its file
   * or else its text's first line (the board's graph name), an arrow by its label.
   * A key the outline does not show for the type (a note's file, a model node's
   * text) names nothing: no line shows it, no reference finds it.
   */
  nameOf(id: string): string | undefined {
    const a = this.attrs(id);
    const file = typeof a.file === "string" && a.file !== "" ? a.file : undefined;
    const line = typeof a.text === "string" ? firstLine(a.text) : undefined;
    if (this.isArrow(id)) return typeof a.label === "string" && a.label !== "" ? a.label : undefined;
    switch (a.type) {
      case "model":
      case "image":
        return file;
      case "text":
        return line;
      default:
        return file ?? line;
    }
  }

  /** the drawn nodes' groups and children, as projectBoard resolves a parent */
  #structure(): { parents: Map<string, string>; children: Map<string | undefined, string[]> } {
    if (this.#parents === undefined || this.#children === undefined || this.#named === undefined) {
      const elements = this.board.elements;
      const drawn = new Set<string>();
      for (const [id, a] of elements) if (isNodeAttrs(a)) drawn.add(id);
      const parents = new Map<string, string>();
      const named = new Map<string, number>();
      for (const id of drawn) {
        const parent = elements.get(id)?.parent;
        if (typeof parent === "string") named.set(parent, (named.get(parent) ?? 0) + 1);
        if (typeof parent !== "string" || !drawn.has(parent)) continue;
        const seen = new Set<string>();
        let onCycle = false;
        for (
          let at: unknown = parent;
          typeof at === "string" && drawn.has(at) && !seen.has(at);
          at = elements.get(at)?.parent
        ) {
          if (at === id) {
            onCycle = true;
            break;
          }
          seen.add(at);
        }
        if (!onCycle) parents.set(id, parent);
      }
      const children = new Map<string | undefined, string[]>();
      for (const id of drawn) {
        const parent = parents.get(id);
        const list = children.get(parent);
        if (list) list.push(id);
        else children.set(parent, [id]);
      }
      this.#parents = parents;
      this.#children = children;
      this.#named = named;
    }
    return { parents: this.#parents, children: this.#children };
  }

  /** a change of which nodes there are or where they belong */
  #changed(): void {
    this.#parents = undefined;
    this.#children = undefined;
    this.#named = undefined;
  }

  /** the arrows by their ends, built once and kept current by add and remove */
  #arrowIndex(): Map<string, Set<string>> {
    if (this.#ends === undefined) {
      const ends = new Map<string, Set<string>>();
      for (const [id, a] of this.board.elements) this.#file(ends, id, a);
      this.#ends = ends;
    }
    return this.#ends;
  }

  #file(ends: Map<string, Set<string>>, id: string, a: Attrs): void {
    for (const end of arrowEnds(a) ?? []) {
      const set = ends.get(end);
      if (set) set.add(id);
      else ends.set(end, new Set([id]));
    }
  }

  /** the arrows the outline shows that leave or reach `id`, by id */
  arrowsAt(id: string): string[] {
    return [...(this.#arrowIndex().get(id) ?? [])].sort();
  }

  /** a drawn node's group (or other parent the canvas resolves); undefined on the board's top level */
  parentOf(id: string): string | undefined {
    return this.#structure().parents.get(id);
  }

  /** every drawn node, in the order the file holds them */
  drawn(): string[] {
    return [...this.#structure().children.values()].flat();
  }

  /** the drawn nodes of a group, or of the top level (undefined), in the order the file holds them */
  childrenOf(parent: string | undefined): readonly string[] {
    return this.#structure().children.get(parent) ?? [];
  }

  /** the groups `id` lies in, the innermost first */
  ancestorsOf(id: string): string[] {
    const out: string[] = [];
    for (let at = this.parentOf(id); at !== undefined; at = this.parentOf(at)) out.push(at);
    return out;
  }

  /** a drawn node's box as the file stores it: relative to its group */
  rect(id: string): Rect {
    const a = this.attrs(id);
    return { x: a.x as number, y: a.y as number, width: a.width as number, height: a.height as number };
  }

  /** a drawn node's box in board coordinates */
  abs(id: string): Rect {
    const r = this.rect(id);
    const parent = this.parentOf(id);
    if (parent === undefined) return r;
    const p = this.abs(parent);
    return { ...r, x: r.x + p.x, y: r.y + p.y };
  }

  /**
   * A node about to change: its box on the board, and its members', as they are
   * before the change, the first time only; `moved` compares them after. A new
   * node has none.
   */
  #touch(id: string, fresh = false): void {
    const open = [id];
    while (open.length > 0) {
      const n = open.pop()!;
      if (this.#was.has(n)) continue;
      this.#was.set(n, fresh || !this.isDrawn(n) ? undefined : this.abs(n));
      if (!fresh) for (const child of this.childrenOf(n)) open.push(child);
    }
  }

  /** the drawn nodes whose box on the board the changes so far moved or resized, new ones included */
  moved(): Set<string> {
    const out = new Set<string>();
    for (const [id, before] of this.#was) {
      if (!this.isDrawn(id)) continue;
      const after = this.abs(id);
      if (
        before === undefined ||
        before.x !== after.x ||
        before.y !== after.y ||
        before.width !== after.width ||
        before.height !== after.height
      ) {
        out.add(id);
      }
    }
    return out;
  }

  /** a drawn node moved, in its group's coordinates; integers, as the canvas writes them */
  moveTo(id: string, x: number, y: number): void {
    this.#touch(id);
    const a = this.attrs(id);
    a.x = Math.round(x);
    a.y = Math.round(y);
  }

  resize(id: string, width: number, height: number): void {
    this.#touch(id);
    const a = this.attrs(id);
    a.width = Math.round(width);
    a.height = Math.round(height);
  }

  /** a drawn node into a group, or onto the top level (undefined); its box stays as stored */
  setParent(id: string, parent: string | undefined): void {
    this.#touch(id);
    const a = this.attrs(id);
    if (parent === undefined) delete a.parent;
    else a.parent = parent;
    this.#changed();
  }

  /**
   * Drawn nodes into other groups (or onto the top level), each at its box's new
   * place, rounded: one change of where they belong, however many there are, so
   * a group of thousands is ungrouped or made in one pass.
   */
  reparent(moves: readonly Regroup[]): void {
    if (moves.length === 0) return;
    for (const m of moves) this.#touch(m.id);
    for (const m of moves) {
      const a = this.attrs(m.id);
      if (m.parent === undefined) delete a.parent;
      else a.parent = m.parent;
      a.x = Math.round(m.x);
      a.y = Math.round(m.y);
    }
    this.#changed();
  }

  add(id: string, attrs: Attrs): void {
    this.#touch(id, true);
    this.board.elements.set(id, attrs);
    if (this.#ends) this.#file(this.#ends, id, attrs);
    // an element the canvas does not draw (an arrow) changes no node's group
    if (isNodeAttrs(attrs)) this.#changed();
  }

  /**
   * An element off the board. An arrow or a node the canvas does not draw changes
   * no node's group; nor does a drawn node no drawn node names as its parent,
   * which leaves its group's members as they are, without a new pass over the board.
   */
  remove(id: string): void {
    const a = this.board.elements.get(id);
    if (a === undefined) return;
    if (this.#ends) for (const end of arrowEnds(a) ?? []) this.#ends.get(end)?.delete(id);
    const drawn = isNodeAttrs(a);
    this.board.elements.delete(id);
    if (!drawn) return;
    if (this.#parents === undefined || this.#children === undefined || this.#named === undefined) return;
    if ((this.#named.get(id) ?? 0) > 0) {
      this.#changed();
      return;
    }
    const parent = this.#parents.get(id);
    const siblings = this.#children.get(parent);
    const at = siblings?.indexOf(id) ?? -1;
    if (at >= 0) siblings!.splice(at, 1);
    this.#parents.delete(id);
    if (typeof a.parent === "string") this.#named.set(a.parent, (this.#named.get(a.parent) ?? 1) - 1);
  }

  /** the z keys of the drawn nodes */
  #zKeys(): string[] {
    const out: string[] = [];
    for (const a of this.board.elements.values()) if (isNodeAttrs(a)) out.push(a.z);
    return out;
  }

  /** a z key on top of every drawn node (the canvas's zOnTop) */
  zOnTop(): string {
    const top = this.#zKeys().reduce((max, z) => (z > max ? z : max), "");
    try {
      const key = fractionalIndexBetween(top);
      if (key > top) return key;
    } catch {
      // a key the canvas would not have written: the fallback below sorts after it all the same
    }
    return `${top}i`;
  }

  /** a z key behind every drawn node (the canvas's key for a new group); a tie with the lowest where none sorts before it */
  zBehind(): string {
    const keys = this.#zKeys();
    if (keys.length === 0) return fractionalIndexBetween();
    const low = keys.reduce((min, z) => (z < min ? z : min));
    try {
      const key = fractionalIndexBetween(undefined, low);
      if (key < low) return key;
    } catch {
      // no key sorts before it: a tie, which the canvas breaks by element id
    }
    return low;
  }
}
