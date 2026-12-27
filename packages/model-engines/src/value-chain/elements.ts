/**
 * What a value chain holds, as the layouter and the operations work on it: every
 * element a shape with its connections, every connection a route between two
 * shapes.
 */
import { cut, type Point, type Rect } from "@miragon/modeler-operations";
import type { ConnectionType, ElementType } from "@miragon/value-chain-schema-model";

/** an element or a connection, each known by its id */
class ChainItem {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  /** the serializer's order of ids, in which the canvas imports a file's connections */
  static byId(a: { readonly id: string }, b: { readonly id: string }): number {
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
}

/** a connection: its two shapes and the points it runs through */
export class ChainRoute extends ChainItem {
  readonly type: ConnectionType;
  readonly source: ChainShape;
  readonly target: ChainShape;
  #waypoints: readonly Point[];

  constructor(connection: {
    readonly id: string;
    readonly type: ConnectionType;
    readonly source: ChainShape;
    readonly target: ChainShape;
    readonly waypoints?: readonly Point[];
  }) {
    super(connection.id);
    this.type = connection.type;
    this.source = connection.source;
    this.target = connection.target;
    this.#waypoints = connection.waypoints ?? [];
  }

  get waypoints(): readonly Point[] {
    return this.#waypoints;
  }

  /** the points between its two ends */
  get bends(): readonly Point[] {
    return this.#waypoints.slice(1, -1);
  }

  /** its two ends in a line: `a -> b` */
  get ends(): string {
    return `${cut(this.source.id)} -> ${cut(this.target.id)}`;
  }

  runAlong(waypoints: readonly Point[]): void {
    this.#waypoints = waypoints;
  }
}

/** connections in the canvas's order (by id), however they come and go */
export class RouteList {
  readonly #routes: ChainRoute[] = [];

  get routes(): readonly ChainRoute[] {
    return this.#routes;
  }

  add(route: ChainRoute): void {
    let lo = 0;
    let hi = this.#routes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.#routes[mid]!.id < route.id) lo = mid + 1;
      else hi = mid;
    }
    this.#routes.splice(lo, 0, route);
  }

  delete(route: ChainRoute): void {
    const i = this.#routes.indexOf(route);
    if (i >= 0) this.#routes.splice(i, 1);
  }

  /** the routes in `gone` deleted in one pass, however many go */
  deleteAll(gone: ReadonlySet<ChainRoute>): void {
    let kept = 0;
    for (const route of this.#routes) if (!gone.has(route)) this.#routes[kept++] = route;
    this.#routes.length = kept;
  }
}

/** an element: its box and its connections */
export class ChainShape extends ChainItem implements Rect {
  readonly type: ElementType;
  readonly width: number;
  readonly height: number;
  #x: number;
  #y: number;
  readonly #outgoing = new RouteList();
  readonly #incoming = new RouteList();

  constructor(element: Rect & { readonly id: string; readonly type: ElementType }) {
    super(element.id);
    this.type = element.type;
    this.width = element.width;
    this.height = element.height;
    this.#x = element.x;
    this.#y = element.y;
  }

  get x(): number {
    return this.#x;
  }

  get y(): number {
    return this.#y;
  }

  /** its box as it is now: a copy, which stays when the shape moves on */
  get rect(): Rect {
    return { x: this.#x, y: this.#y, width: this.width, height: this.height };
  }

  /** the connections it is the source of, by id */
  get outgoing(): readonly ChainRoute[] {
    return this.#outgoing.routes;
  }

  /** the connections it is the target of, by id */
  get incoming(): readonly ChainRoute[] {
    return this.#incoming.routes;
  }

  /** the steps it lies under */
  get parents(): ChainShape[] {
    return this.incoming.filter((r) => r.type === "hierarchy" && r.source !== this).map((r) => r.source);
  }

  /** what it is in a line */
  get noun(): string {
    return this.type === "step" ? "step" : "org unit";
  }

  get aNoun(): string {
    return this.type === "step" ? "a step" : "an org unit";
  }

  moveTo(x: number, y: number): void {
    this.#x = x;
    this.#y = y;
  }

  /** takes a connection it is an end of */
  connect(route: ChainRoute): void {
    if (route.source === this) this.#outgoing.add(route);
    if (route.target === this) this.#incoming.add(route);
  }

  /** gives up the connections in `gone`, each of its two lists read once */
  disconnect(gone: ReadonlySet<ChainRoute>): void {
    this.#outgoing.deleteAll(gone);
    this.#incoming.deleteAll(gone);
  }

  /** top to bottom, then left to right */
  static byReadingOrder(a: ChainShape, b: ChainShape): number {
    return a.y - b.y || a.x - b.x || ChainItem.byId(a, b);
  }
}
