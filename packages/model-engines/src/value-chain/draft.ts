/**
 * The value chain a batch of operations works on: its shapes and routes with
 * every key the file holds of them, as the ops add, move, connect and remove them,
 * and the document they leave. What the ops say of it is report.ts's.
 */
import type { Point } from "@miragon/modeler-operations";
import type { ConnectionType, ValueChainDocument } from "@miragon/value-chain-schema-model";

import type { Chain } from "./chain.ts";
import type { ChainRoute, ChainShape } from "./elements.ts";
import { Pairs } from "./pairs.ts";

/** the keys of an element an op sets and removes */
type Field = "name" | "color" | "link";

export class ChainDraft {
  readonly #doc: ValueChainDocument;
  readonly #meta: Record<string, unknown>;
  readonly #shapes: Map<string, ChainShape>;
  readonly #routes: Map<string, ChainRoute>;
  /** every element's and connection's own keys, by id: what the write keeps of them */
  readonly #records = new Map<string, Record<string, unknown>>();
  readonly #pairs: Pairs;
  /** where an element was before the batch first moved it */
  readonly #from = new Map<ChainShape, Point>();
  #isChanged = false;

  constructor(chain: Chain) {
    this.#doc = chain.doc;
    this.#meta = { ...chain.doc.meta };
    this.#shapes = new Map(chain.shapes);
    this.#routes = new Map(chain.routes.map((r) => [r.id, r]));
    this.#pairs = new Pairs(chain.routes);
    for (const e of [...chain.doc.elements, ...chain.doc.connections]) this.#records.set(e.id, { ...e });
  }

  get shapes(): ReadonlyMap<string, ChainShape> {
    return this.#shapes;
  }

  get routes(): ReadonlyMap<string, ChainRoute> {
    return this.#routes;
  }

  /** whether an op changed anything the file holds */
  get isChanged(): boolean {
    return this.#isChanged;
  }

  /** whether an element or a connection has the id now */
  holds(id: string): boolean {
    return this.#records.has(id);
  }

  /** an element's name; a connection has none */
  nameOf(id: string): string | undefined {
    const name = this.#shapes.has(id) ? this.#records.get(id)?.name : undefined;
    return typeof name === "string" ? name : undefined;
  }

  /** the connections of `type` from `source` to `target`, by id */
  between(type: ConnectionType, source: ChainShape, target: ChainShape): readonly ChainRoute[] {
    return this.#pairs.between(type, source, target);
  }

  // ── elements ──

  /** a new element with the keys an op gives it, where its shape stands */
  add(shape: ChainShape, fields: Readonly<Record<string, unknown>>): void {
    this.#shapes.set(shape.id, shape);
    this.#records.set(shape.id, { id: shape.id, elementType: shape.type, ...fields });
    this.#isChanged = true;
  }

  /** sets an element's key; false where it has that value */
  setField(id: string, key: Field, value: string): boolean {
    const record = this.#records.get(id)!;
    if (record[key] === value) return false;
    record[key] = value;
    this.#isChanged = true;
    return true;
  }

  /** removes an element's key; false where it has none */
  removeField(id: string, key: Field): boolean {
    const record = this.#records.get(id)!;
    if (record[key] === undefined) return false;
    delete record[key];
    this.#isChanged = true;
    return true;
  }

  moveBy(shape: ChainShape, dx: number, dy: number): void {
    if (!this.#from.has(shape)) this.#from.set(shape, { x: shape.x, y: shape.y });
    shape.moveTo(shape.x + dx, shape.y + dy);
    this.#isChanged = true;
  }

  /** the elements that stand elsewhere than before the batch, of those it still holds */
  moved(): ReadonlySet<ChainShape> {
    const moved = new Set<ChainShape>();
    for (const [s, from] of this.#from) {
      if (this.#shapes.get(s.id) === s && (s.x !== from.x || s.y !== from.y)) moved.add(s);
    }
    return moved;
  }

  /** removes an element that has no connection left */
  remove(shape: ChainShape): void {
    this.#shapes.delete(shape.id);
    this.#records.delete(shape.id);
    this.#isChanged = true;
  }

  // ── connections ──

  connect(route: ChainRoute): void {
    const { id, type, source, target } = route;
    this.#records.set(id, { id, connectionType: type, source: source.id, target: target.id });
    this.#routes.set(id, route);
    this.#pairs.add(route);
    source.connect(route);
    target.connect(route);
    this.#isChanged = true;
  }

  /**
   * Removes connections at once: the lists of an element they leave are read once
   * each, so a step loses thousands of connections in one pass, not in one each.
   */
  disconnect(gone: ReadonlySet<ChainRoute>): void {
    const ends = new Set<ChainShape>();
    for (const route of gone) {
      this.#routes.delete(route.id);
      this.#records.delete(route.id);
      this.#pairs.delete(route);
      ends.add(route.source).add(route.target);
      this.#isChanged = true;
    }
    for (const s of ends) s.disconnect(gone);
  }

  // ── the value chain itself ──

  /** gives the value chain a name; false where it has that name */
  setTitle(name: string): boolean {
    if (this.#meta.name === name) return false;
    this.#meta.name = name;
    this.#isChanged = true;
    return true;
  }

  /** the document as it is now: the elements at their places, the connections on their routes, every other key kept */
  toDoc(): ValueChainDocument {
    const elements = [...this.#shapes.values()].map((s) => ({ ...this.#records.get(s.id), bounds: s.rect }));
    const connections = [...this.#routes.values()].map((r) => ({
      ...this.#records.get(r.id),
      waypoints: r.waypoints,
    }));
    return { ...this.#doc, meta: this.#meta, elements, connections } as unknown as ValueChainDocument;
  }
}
