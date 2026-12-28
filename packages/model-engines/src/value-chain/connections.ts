/**
 * The connections of a batch, as its ops make and remove them: a step spliced into
 * the sequence next to another, the parents it takes, the chain it leaves, and in
 * the end every route the batch touched, drawn as the canvas draws it. An id never
 * changes, so a splice replaces a connection by new ones (a host anchors nothing at
 * a connection) and says so. The order in which connections are made decides their
 * ids and the lines, so it is part of what an op answers.
 */
import { type At, cut, opAt, type ToolWords } from "@miragon/modeler-operations";
import type { ConnectionType } from "@miragon/value-chain-schema-model";

import type { BatchOp } from "./batch-op.ts";
import { BRIDGE_CAP, BridgeBudget, Bridges } from "./bridges.ts";
import type { ChainDraft } from "./draft.ts";
import { ChainRoute, type ChainShape } from "./elements.ts";
import type { NewIds } from "./ids.ts";
import type { BatchReport } from "./report.ts";
import { RoutePass, TouchedRoutes } from "./routes.ts";

/** a connection to make; without an `id` it gets a new one, of its type and both its ends' ids */
interface NewConnection {
  readonly type: ConnectionType;
  readonly source: ChainShape;
  readonly target: ChainShape;
  readonly id?: string | undefined;
  /** what its line says after its ends */
  readonly why?: string;
}

export class BatchConnections {
  readonly #draft: ChainDraft;
  readonly #ids: NewIds;
  readonly #report: BatchReport;
  /** the connections the batch made: drawn anew from mid to mid */
  readonly #fresh = new Set<ChainRoute>();
  /** the parents a child came to or left: their hierarchy connections are drawn again */
  readonly #raked = new Set<ChainShape>();
  readonly #budget = new BridgeBudget();

  constructor(draft: ChainDraft, ids: NewIds, report: BatchReport) {
    this.#draft = draft;
    this.#ids = ids;
    this.#report = report;
  }

  /** a new connection, its route drawn when the batch is done */
  link(op: BatchOp, { type, source, target, id, why = "" }: NewConnection): ChainRoute {
    const own = id ?? this.#ids.connection(type, source.id, target.id);
    const route = new ChainRoute({ id: own, type, source, target });
    this.#draft.connect(route);
    this.#fresh.add(route);
    if (type === "hierarchy") this.#raked.add(source);
    this.#report.created(own, `${type} ${cut(own)}: ${route.ends}${why}`, op.at);
    return route;
  }

  /** connections gone at once, each with its line, in their order */
  unlink(gone: ReadonlyMap<ChainRoute, string>): void {
    for (const [route, line] of gone) {
      if (route.type === "hierarchy") this.#raked.add(route.source);
      this.#report.removed(route.id, line);
    }
    this.#draft.disconnect(new Set(gone.keys()));
  }

  /**
   * the connection of `type` on the pair that the renderer's VcRules counts as
   * the same one: from `a` to `b`, an assignment either way (`a`'s first)
   */
  existing(type: ConnectionType, a: ChainShape, b: ChainShape): ChainRoute | undefined {
    const [there] = this.#draft.between(type, a, b);
    return there ?? (type === "assignment" ? this.#draft.between(type, b, a)[0] : undefined);
  }

  // ── a step's place in the sequence and in the hierarchy ──

  /**
   * `n` spliced after `x`: `x`'s sequences to its successors replaced through
   * `n`, and `n` under `x`'s parents
   */
  spliceAfter(op: BatchOp, x: ChainShape, n: ChainShape): void {
    const outs = x.outgoing.filter((r) => r.type === "sequence" && r.target !== n);
    const first = this.#sequence(op, x, n);
    const replaced = outs.map((o) => [o, this.#sequence(op, n, o.target)] as const);
    this.unlink(new Map(replaced.map(([o, r]) => [o, BatchConnections.#replaced(o, first, r)])));
    this.adopt(op, n, x.parents);
  }

  /**
   * `n` spliced before `y`: `y`'s sequences from its predecessors replaced
   * through `n`, and `n` under `y`'s parents
   */
  spliceBefore(op: BatchOp, y: ChainShape, n: ChainShape): void {
    const ins = y.incoming.filter((r) => r.type === "sequence" && r.source !== n);
    const replaced = ins.map((i) => [i, this.#sequence(op, i.source, n)] as const);
    const last = this.#sequence(op, n, y);
    this.unlink(new Map(replaced.map(([i, r]) => [i, BatchConnections.#replaced(i, r, last)])));
    this.adopt(op, n, y.parents);
  }

  /** `s` under exactly `parents`: hierarchy connections from others removed, from new ones made */
  adopt(op: BatchOp, s: ChainShape, parents: readonly ChainShape[], why = ""): void {
    const wanted = new Set(parents);
    const others = s.incoming.filter((r) => r.type === "hierarchy" && !wanted.has(r.source));
    this.unlink(new Map(others.map((r) => [r, `hierarchy ${cut(r.id)}: ${r.ends}${why}`])));
    for (const p of parents) {
      if (this.existing("hierarchy", p, s) === undefined) this.link(op, { type: "hierarchy", source: p, target: s });
    }
  }

  /** `s` out of its sequences, its predecessors joined to its successors */
  cutOut(op: BatchOp, s: ChainShape): void {
    const ins = s.incoming.filter((r) => r.type === "sequence");
    const outs = s.outgoing.filter((r) => r.type === "sequence");
    const goes = new Set([...ins, ...outs]);
    const before = ins.map((r) => r.source).filter((p) => p !== s);
    const after = outs.map((r) => r.target).filter((q) => q !== s);
    const bridges = this.bridges(goes);
    bridges.plan(s, before, after, () => {
      const what =
        `moving ${cut(s.id)} would add more than ${BRIDGE_CAP.toLocaleString("en-US")} sequences in this batch to ` +
        "bridge the chain it leaves; remove its sequences first and connect the steps that need it yourself";
      return op.refusal("no-room", what, "model", { ids: [s.id] });
    });
    this.unlink(new Map([...goes].map((r) => [r, `sequence ${cut(r.id)}: ${r.ends}, as ${cut(s.id)} moves`])));
    this.build(op, bridges);
  }

  /** the bridges of an op that removes the connections `goes`, on the batch's budget: planned first, then built */
  bridges(goes: ReadonlySet<ChainRoute>): Bridges {
    return new Bridges(this.#draft, goes, this.#budget);
  }

  /** makes the bridges an op planned, once what they bridge is gone */
  build(op: BatchOp, bridges: Bridges): void {
    for (const { source, target, around } of bridges.planned) {
      this.link(op, { type: "sequence", source, target, why: `, bridging ${cut(around.id)}` });
    }
  }

  // ── the routes ──

  /**
   * Every connection the batch made, every one on an element that moved and every
   * hierarchy connection of a parent whose rake changed (a child moved, came or
   * went, or the parent moved), drawn as the canvas draws it: a new one from mid to
   * mid, a moved one through the bendpoints it has. `last`: the batch's last op,
   * which a refusal points to.
   */
  draw(last: At, words: ToolWords): void {
    const moved = this.#draft.moved();
    for (const s of moved) this.#report.names(s.id);
    if (moved.size === 0 && this.#fresh.size === 0 && this.#raked.size === 0) return;
    const touched = new TouchedRoutes(moved, this.#raked);
    const pass = new RoutePass(opAt(last.op, last.verb), words);
    for (const route of [...this.#draft.routes.values()].sort(ChainRoute.byId)) {
      if (this.#fresh.has(route)) pass.anew(route);
      else if (touched.has(route) && pass.again(route)) {
        this.#report.names(route.id);
        this.#report.drew(touched.line(route));
      }
    }
  }

  /** the sequence from `source` to `target`, made where there is none */
  #sequence(op: BatchOp, source: ChainShape, target: ChainShape): ChainRoute {
    return this.existing("sequence", source, target) ?? this.link(op, { type: "sequence", source, target });
  }

  /** the line of a sequence a splice replaced by two */
  static #replaced(route: ChainRoute, first: ChainRoute, last: ChainRoute): string {
    return `sequence ${cut(route.id)}: ${route.ends}, replaced by ${cut(first.id)} and ${cut(last.id)}`;
  }
}
