/**
 * The connections of a value chain by their type and their two ends, each list in
 * the canvas's order (by id): whether a pair has a connection of a type is one
 * look, never a scan of a step's connections, however many it has.
 */
import type { ConnectionType } from "@miragon/value-chain-schema-model";

import { type ChainRoute, type ChainShape, RouteList } from "./elements.ts";

export class Pairs {
  readonly #by = new Map<ConnectionType, Map<ChainShape, Map<ChainShape, RouteList>>>();

  constructor(routes: Iterable<ChainRoute>) {
    for (const r of routes) this.add(r);
  }

  add(route: ChainRoute): void {
    let sources = this.#by.get(route.type);
    if (sources === undefined) this.#by.set(route.type, (sources = new Map()));
    let targets = sources.get(route.source);
    if (targets === undefined) sources.set(route.source, (targets = new Map()));
    let list = targets.get(route.target);
    if (list === undefined) targets.set(route.target, (list = new RouteList()));
    list.add(route);
  }

  delete(route: ChainRoute): void {
    this.#by.get(route.type)?.get(route.source)?.get(route.target)?.delete(route);
  }

  /** the connections of `type` from `source` to `target`, by id */
  between(type: ConnectionType, source: ChainShape, target: ChainShape): readonly ChainRoute[] {
    return this.#by.get(type)?.get(source)?.get(target)?.routes ?? [];
  }
}
