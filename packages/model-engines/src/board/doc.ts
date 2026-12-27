/**
 * A board as the canvas draws it, kept current while a batch changes it: which
 * elements the outline shows (a node with a type, an arrow with two ends), which
 * nodes the canvas draws (isNodeAttrs: a known type, numbers for its box, a z
 * key), each drawn node's group (links.ts) and its box, relative to that group
 * as the file stores it, or in board coordinates. Elements the outline does not
 * show stay untouched and unnamed; their ids stay taken. Every change is a
 * method here: no one else writes an element.
 */
import { type facingSides, isEdgeAttrs, isNodeAttrs } from "@miragon/board-schema-model";
import type { Rect } from "@miragon/modeler-operations";

import { type Attrs, ElementWords } from "./elements.ts";
import { ArrowEnds, Nesting } from "./links.ts";

/** a drawn node that changes its group: the group (undefined: the top level) and its box's place in it */
export interface Regroup {
  readonly id: string;
  readonly parent: string | undefined;
  readonly x: number;
  readonly y: number;
}

export class BoardDoc {
  readonly #elements: Map<string, Record<string, unknown>>;
  readonly #meta: Record<string, unknown>;
  /** the drawn nodes' groups; none before the first use and after a change of which nodes there are or where they belong */
  #groups: Nesting | undefined;
  /** the arrows by their ends, built on first use and kept current by add and remove */
  #arrows: ArrowEnds | undefined;
  /** the boxes on the board of the nodes a change touched, as they were before it (moved) */
  readonly #was = new Map<string, Rect | undefined>();

  /** `elements` by id and the document's own values: this board's to change, held by nothing else */
  constructor(elements: Map<string, Record<string, unknown>>, meta: Record<string, unknown>) {
    this.#elements = elements;
    this.#meta = meta;
  }

  get elements(): ReadonlyMap<string, Attrs> {
    return this.#elements;
  }

  /** the document's own values: the title, the format's version */
  get meta(): Readonly<Record<string, unknown>> {
    return this.#meta;
  }

  attrs(id: string): Attrs {
    return this.#own(id);
  }

  /** a node or an arrow in the words of a report */
  words(id: string): ElementWords {
    return new ElementWords(this.#own(id));
  }

  /** a node the outline shows: kind node with a type */
  isNode(id: string): boolean {
    const a = this.#elements.get(id);
    return a !== undefined && a.kind === "node" && typeof a.type === "string";
  }

  /** an arrow the outline shows: kind edge with two ends */
  isArrow(id: string): boolean {
    const a = this.#elements.get(id);
    return a !== undefined && isEdgeAttrs(a);
  }

  /** a node the canvas draws */
  isDrawn(id: string): boolean {
    const a = this.#elements.get(id);
    return a !== undefined && isNodeAttrs(a);
  }

  isGroup(id: string | undefined): boolean {
    return id !== undefined && this.isDrawn(id) && this.#own(id).type === "group";
  }

  // ── where the drawn nodes lie ──

  /** a drawn node's group (or other parent the canvas resolves); undefined on the board's top level */
  parentOf(id: string): string | undefined {
    return this.#nesting().parentOf(id);
  }

  /** the drawn nodes of a group, or of the top level (undefined), in the order the file holds them */
  childrenOf(parent: string | undefined): readonly string[] {
    return this.#nesting().childrenOf(parent);
  }

  /** the groups `id` lies in, the innermost first */
  ancestorsOf(id: string): string[] {
    const out: string[] = [];
    for (let at = this.parentOf(id); at !== undefined; at = this.parentOf(at)) out.push(at);
    return out;
  }

  /** every drawn node, group by group */
  drawn(): string[] {
    return this.#nesting().all();
  }

  /** the arrows the outline shows that leave or reach `id`, by id */
  arrowsAt(id: string): string[] {
    this.#arrows ??= new ArrowEnds(this.#elements);
    return this.#arrows.at(id);
  }

  /** a drawn node's box as the file stores it: relative to its group */
  rect(id: string): Rect {
    const a = this.#own(id);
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

  // ── what a change does; one of a value answers whether the element held another ──

  setTitle(title: string): boolean {
    if (this.#meta.title === title) return false;
    this.#meta.title = title;
    return true;
  }

  /** a note's text or a group's name */
  setText(id: string, text: string): boolean {
    return this.#write(id, "text", text);
  }

  /** a note's colour; undefined for the note without one */
  setColor(id: string, color: string | undefined): boolean {
    return this.#write(id, "color", color);
  }

  /** an arrow's label; undefined for the arrow without one */
  setLabel(id: string, label: string | undefined): boolean {
    return this.#write(id, "label", label);
  }

  /** the file a model node shows */
  setFile(id: string, file: string): boolean {
    return this.#write(id, "file", file);
  }

  /** the sides an arrow leaves and reaches */
  setSides(id: string, sides: ReturnType<typeof facingSides>): boolean {
    const source = this.#write(id, "sourceHandle", sides.sourceHandle);
    const target = this.#write(id, "targetHandle", sides.targetHandle);
    return source || target;
  }

  /** a drawn node moved, in its group's coordinates; integers, as the canvas writes them */
  moveTo(id: string, x: number, y: number): void {
    this.#touch(id);
    const a = this.#own(id);
    a.x = Math.round(x);
    a.y = Math.round(y);
  }

  resize(id: string, width: number, height: number): void {
    this.#touch(id);
    const a = this.#own(id);
    a.width = Math.round(width);
    a.height = Math.round(height);
  }

  /** a drawn node into a group, or onto the top level (undefined); its box stays as stored */
  setParent(id: string, parent: string | undefined): void {
    this.#touch(id);
    this.#write(id, "parent", parent);
    this.#groups = undefined;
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
      this.#write(m.id, "parent", m.parent);
      const a = this.#own(m.id);
      a.x = Math.round(m.x);
      a.y = Math.round(m.y);
    }
    this.#groups = undefined;
  }

  add(id: string, attrs: Attrs): void {
    this.#touch(id, true);
    this.#elements.set(id, { ...attrs });
    this.#arrows?.add(id, attrs);
    // an element the canvas does not draw (an arrow) changes no node's group
    if (isNodeAttrs(attrs)) this.#groups = undefined;
  }

  /**
   * An element off the board. An arrow or a node the canvas does not draw changes
   * no node's group; nor does a drawn node no drawn node names as its parent
   * (Nesting.leave), which costs no new pass over the board.
   */
  remove(id: string): void {
    const a = this.#elements.get(id);
    if (a === undefined) return;
    this.#arrows?.remove(id, a);
    this.#elements.delete(id);
    if (isNodeAttrs(a) && this.#groups?.leave(id, a) === false) this.#groups = undefined;
  }

  #nesting(): Nesting {
    this.#groups ??= new Nesting(this.#elements);
    return this.#groups;
  }

  #own(id: string): Record<string, unknown> {
    const attrs = this.#elements.get(id);
    if (attrs === undefined) throw new Error(`no element ${id}`);
    return attrs;
  }

  /** an element's value of `key`, or none (undefined); whether it held another */
  #write(id: string, key: string, value: string | undefined): boolean {
    const a = this.#own(id);
    if (a[key] === value) return false;
    if (value === undefined) delete a[key];
    else a[key] = value;
    return true;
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
}
