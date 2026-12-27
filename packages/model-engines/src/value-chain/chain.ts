/**
 * A value chain as the layouter works on it: every element a shape with its
 * connections, every connection a route between two shapes, at the positions the
 * written file will hold (the serializer's three decimals), so that a route is
 * computed from what the canvas will read.
 */
import type { ChainConnection, DiagramElement, ValueChainDocument } from "@miragon/value-chain-schema-model";

import { ChainRoute, ChainShape } from "./elements.ts";
import { FormatNumber } from "./format-number.ts";

/** the shapes and routes of a document, which stays as it is while they move */
export class Chain {
  readonly doc: ValueChainDocument;
  /** every element by id, at the position and size the file will hold */
  readonly shapes: ReadonlyMap<string, ChainShape>;
  /** every connection in the serializer's order, the order the canvas imports them in */
  readonly routes: readonly ChainRoute[];

  constructor(doc: ValueChainDocument) {
    this.doc = doc;
    const shapes = new Map<string, ChainShape>();
    for (const e of doc.elements) {
      shapes.set(
        e.id,
        new ChainShape({
          id: e.id,
          type: e.elementType,
          x: new FormatNumber(e.bounds.x).written,
          y: new FormatNumber(e.bounds.y).written,
          width: new FormatNumber(e.bounds.width).written,
          height: new FormatNumber(e.bounds.height).written,
        }),
      );
    }
    this.shapes = shapes;
    this.routes = [...doc.connections].sort(ChainRoute.byId).map((c) => {
      // the schema model resolves every end: a document whose end it misses does not read
      const source = shapes.get(c.source)!;
      const target = shapes.get(c.target)!;
      const waypoints = c.waypoints.map((p) => ({
        x: new FormatNumber(p.x).written,
        y: new FormatNumber(p.y).written,
      }));
      const route = new ChainRoute({ id: c.id, type: c.connectionType, source, target, waypoints });
      source.connect(route);
      target.connect(route);
      return route;
    });
  }

  /** the document with the shapes' positions and the routes, every other key as it was */
  toDoc(): ValueChainDocument {
    const routes = new Map(this.routes.map((r) => [r.id, r]));
    return {
      ...this.doc,
      elements: this.doc.elements.map((e): DiagramElement => ({ ...e, bounds: this.shapes.get(e.id)!.rect })),
      connections: this.doc.connections.map((c): ChainConnection => ({
        ...c,
        waypoints: routes.get(c.id)!.waypoints,
      })),
    };
  }
}
