/**
 * The layout mode `redraw` (docs/local-designiq-phase-2.md, 3.5 and 4.1): it lays the
 * whole map out anew in layers by upstream depth, left to right, partners in one layer.
 */
import { isSymmetricPattern } from "@miragon/context-maps-schema-model";
import { cut, EngineRefusal, Rectangle } from "@miragon/modeler-operations";

import type { BoundedContext, CmDocument } from "./draft.ts";
import { BOUND, GRID } from "./slots.ts";

/**
 * the horizontal gap between two layers of a redraw, the vertical one between two
 * contexts of a layer, and the horizontal one between two columns of a layer
 * that is taller than the map's bounds
 */
const LAYER_GAP = 120;
const ROW_GAP = 60;
const COLUMN_GAP = 60;

/** the contexts a redraw keeps together: symmetric partners, one group (union-find, the smallest id names it) */
class PartnerGroups {
  readonly #ids: readonly string[];
  readonly #parent: Map<string, string>;

  constructor(ids: readonly string[]) {
    this.#ids = ids;
    this.#parent = new Map(ids.map((id) => [id, id]));
  }

  /** the name of a context's group */
  of(id: string): string {
    let root = id;
    while (this.#parent.get(root) !== root) root = this.#parent.get(root)!;
    this.#parent.set(id, root);
    return root;
  }

  join(one: string, other: string): void {
    const [a, b] = [this.of(one), this.of(other)].sort() as [string, string];
    if (a !== b) this.#parent.set(b, a);
  }

  /** each group's contexts, in the order of the ids */
  members(): ReadonlyMap<string, readonly string[]> {
    const groups = new Map<string, string[]>();
    for (const id of this.#ids) {
      const group = groups.get(this.of(id));
      if (group) group.push(id);
      else groups.set(this.of(id), [id]);
    }
    return groups;
  }
}

/** how deep each group stands below its upstreams (Kahn; a cycle broken at its smallest key) */
class LayerDepths {
  readonly #keys: readonly string[];
  readonly #preds: ReadonlyMap<string, ReadonlySet<string>>;
  readonly #succs: ReadonlyMap<string, readonly string[]>;
  /** how many of a group's upstreams have no depth yet */
  readonly #waiting: Map<string, number>;
  readonly #depth = new Map<string, number>();

  /** `keys`, sorted, and the upstream groups of each */
  constructor(keys: readonly string[], preds: ReadonlyMap<string, ReadonlySet<string>>) {
    this.#keys = keys;
    this.#preds = preds;
    const succs = new Map(keys.map((k) => [k, [] as string[]]));
    for (const [k, ps] of preds) for (const p of ps) succs.get(p)!.push(k);
    this.#succs = succs;
    this.#waiting = new Map(keys.map((k) => [k, preds.get(k)!.size]));
  }

  /** the groups of each layer, left to right, by key */
  layers(): string[][] {
    let frontier = this.#keys.filter((k) => this.#waiting.get(k) === 0);
    let smallest = 0;
    while (this.#depth.size < this.#keys.length) {
      if (frontier.length === 0) {
        // a cycle: broken at its smallest key not yet placed
        while (this.#depth.has(this.#keys[smallest]!)) smallest++;
        frontier = [this.#keys[smallest]!];
      }
      frontier = frontier.sort().flatMap((k) => this.#settle(k));
    }
    const layers: string[][] = [];
    for (const k of this.#keys) (layers[this.#depth.get(k)!] ??= []).push(k);
    return layers;
  }

  /** gives a group its depth and answers the groups that waited on it alone */
  #settle(k: string): string[] {
    if (this.#depth.has(k)) return [];
    let d = 0;
    for (const p of this.#preds.get(k)!) if (this.#depth.has(p)) d = Math.max(d, this.#depth.get(p)! + 1);
    this.#depth.set(k, d);
    const next: string[] = [];
    for (const s of this.#succs.get(k)!) {
      const n = this.#waiting.get(s)! - 1;
      this.#waiting.set(s, n);
      if (n === 0 && !this.#depth.has(s)) next.push(s);
    }
    return next;
  }
}

/**
 * redraw: partners (partnership, shared kernel) form one group; separate ways
 * ties none; groups take layers by the depth of their upstreams (a cycle broken
 * at its smallest id), left to right; in a layer, groups by the rows of their
 * upstreams, then by id, one above the other, in further columns where a layer
 * would reach past the map's bounds. A map wider than the bounds is `no-room`.
 */
export class Redraw {
  readonly #byId: ReadonlyMap<string, BoundedContext>;
  readonly #groups: ReadonlyMap<string, readonly string[]>;
  readonly #keys: readonly string[];
  /** the upstream groups of each group */
  readonly #preds: ReadonlyMap<string, ReadonlySet<string>>;
  /** the row each group took in its layer */
  readonly #row = new Map<string, number>();
  readonly #format: string[] = [];
  /** where the next layer, or the next column of one, begins */
  #x: number = GRID.x;

  constructor(doc: CmDocument) {
    this.#byId = new Map(doc.contexts.map((c) => [c.id, c]));
    const ids = doc.contexts.map((c) => c.id).sort();
    const known = new Set(ids);
    const groups = new PartnerGroups(ids);
    const asymmetric: [string, string][] = [];
    for (const r of doc.relationships) {
      // separate ways: no integration, so no tie between the two either
      if (!known.has(r.from) || !known.has(r.to) || r.from === r.to || r.pattern === "separate-ways") continue;
      if (isSymmetricPattern(r.pattern)) groups.join(r.from, r.to);
      else asymmetric.push([r.from, r.to]);
    }
    this.#groups = groups.members();
    this.#keys = [...this.#groups.keys()].sort();
    const preds = new Map(this.#keys.map((k) => [k, new Set<string>()]));
    for (const [from, to] of asymmetric) {
      const [a, b] = [groups.of(from), groups.of(to)];
      if (a !== b) preds.get(b)!.add(a);
    }
    this.#preds = preds;
  }

  /** moves the contexts and answers a line for each one that moved */
  run(): string[] {
    const layers = new LayerDepths(this.#keys, this.#preds).layers();
    for (const [l, layer] of layers.entries()) {
      if (layer !== undefined) this.#lay(layer, l + 1);
    }
    return this.#format;
  }

  /** the groups of a layer by the rows of their upstreams, then by key, one above the other */
  #lay(layer: readonly string[], number: number): void {
    const ordered = [...layer].sort((a, b) => this.#rank(a) - this.#rank(b) || (a < b ? -1 : 1));
    let y: number = GRID.y;
    let width = 0;
    for (const [i, k] of ordered.entries()) {
      this.#row.set(k, i);
      for (const id of this.#groups.get(k)!) {
        const c = this.#byId.get(id)!;
        if (y > GRID.y && y + c.size.height > BOUND) {
          // the column is full: the layer goes on in a column to its right
          this.#x = Math.round(this.#x + width + COLUMN_GAP);
          y = GRID.y;
          width = 0;
        }
        this.#put(c, y, number);
        y = Math.round(y + c.size.height + ROW_GAP);
        width = Math.max(width, c.size.width);
      }
    }
    this.#x = Math.round(this.#x + width + LAYER_GAP);
  }

  /** the middle of the rows a group's upstreams took; after every other where it has none */
  #rank(k: string): number {
    const rows = [...this.#preds.get(k)!].map((p) => this.#row.get(p)).filter((r): r is number => r !== undefined);
    return rows.length > 0 ? rows.reduce((s, r) => s + r, 0) / rows.length : Number.POSITIVE_INFINITY;
  }

  #put(c: BoundedContext, y: number, layer: number): void {
    const x = this.#x;
    if (!new Rectangle({ x, y, ...c.size }).within(BOUND)) {
      throw new EngineRefusal(
        "no-room",
        "redraw: the map does not fit inside its bounds in layers; tidy keeps the drawing instead",
        "model",
      );
    }
    const moved = c.position.x !== x || c.position.y !== y;
    c.position = { x, y };
    if (moved) this.#format.push(`redrew ${cut(c.id)} in layer ${layer}`);
  }
}
