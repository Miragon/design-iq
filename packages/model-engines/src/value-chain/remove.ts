/**
 * A `remove` of a batch: elements with their connections, or connections. A step
 * goes only with its sub-steps; with `bridge` a removed step's predecessors and
 * successors are joined and the gap it leaves in its row closes.
 */
import { cut, type EngineRefusal, idList, isEngineRefusal, quoted, whole } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import { BRIDGE_CAP, type Bridges } from "./bridges.ts";
import { ChainRoute, ChainShape } from "./elements.ts";
import type { BatchParts } from "./parts.ts";

/** the most ids an op to send instead may add */
const SEND_CAP = 20;
/** the most ids a refusal's details name */
const FEW_IDS = 10;

/** whether a batch passes with an op to send instead in place of the op of that index */
export type Passes = (send: Record<string, unknown>, op: number) => boolean;

export class Removal {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;
  readonly #passes: Passes | undefined;
  readonly #elements = new Set<ChainShape>();
  readonly #connections = new Set<ChainRoute>();

  /** `passes`: without it, a refusal offers no op to send instead */
  constructor(parts: BatchParts, op: BatchOp, passes: Passes | undefined) {
    this.#parts = parts;
    this.#op = op;
    this.#passes = passes;
  }

  run(): void {
    const { draft, connections } = this.#parts;
    this.#collect();
    this.#refuseLeftSubSteps();
    const bridges = connections.bridges(this.#connections);
    if (this.#op.value.bridge === true) this.#closeUp(bridges);
    for (const s of this.#elements) this.#drop(s);
    // a connection named beside an element of its own went with that one
    const left = [...this.#connections].filter((r) => draft.routes.get(r.id) === r);
    connections.unlink(new Map(left.map((r) => [r, `${r.type} ${cut(r.id)}: ${r.ends}`])));
    connections.build(this.#op, bridges);
  }

  /** what the op names, each once; with `ifExists` past what is not there */
  #collect(): void {
    for (const ref of this.#op.value.ids as string[]) {
      try {
        const item = this.#parts.refs.item(ref, this.#op);
        if (item instanceof ChainShape) this.#elements.add(item);
        else this.#connections.add(item);
      } catch (e) {
        if (!(isEngineRefusal(e) && e.code === "not-found" && this.#op.value.ifExists === true)) throw e;
      }
    }
  }

  // ── bridges and gaps ──

  /** plans the bridges around the steps, before anything goes, then closes the gaps they leave */
  #closeUp(bridges: Bridges): void {
    const steps = [...this.#elements].filter((s) => s.type === "step");
    for (const s of steps) {
      const before = this.#neighbours(s, "before");
      if (before.length > 0) bridges.plan(s, before, this.#neighbours(s, "after"), () => this.#tooManyBridges(s));
    }
    // right to left: a gap closed moves nothing a gap further left is measured from
    steps.sort((a, b) => b.x - a.x || ChainShape.byId(a, b));
    for (const s of steps) this.#parts.room.closeGap(this.#op, s, this.#elements);
  }

  /** the steps before or after `s` in its sequences, past the ones going with it */
  #neighbours(s: ChainShape, way: "before" | "after"): ChainShape[] {
    const found: ChainShape[] = [];
    const seen = new Set<ChainShape>([s]);
    const stack = [s];
    while (stack.length > 0) {
      const x = stack.pop()!;
      for (const r of way === "before" ? x.incoming : x.outgoing) {
        if (r.type !== "sequence") continue;
        const y = way === "before" ? r.source : r.target;
        if (seen.has(y)) continue;
        seen.add(y);
        if (this.#elements.has(y)) stack.push(y);
        else found.push(y);
      }
    }
    return found;
  }

  #tooManyBridges(s: ChainShape): EngineRefusal {
    const what =
      `bridging ${cut(s.id)} would add more than ${BRIDGE_CAP.toLocaleString("en-US")} sequences in this batch; ` +
      `remove ${cut(s.id)} without bridge and connect the steps that need it yourself`;
    return this.#op.refusal("no-room", what, "model", { ids: [s.id] });
  }

  // ── sub-steps ──

  /** refuses a step whose sub-steps the op does not name */
  #refuseLeftSubSteps(): void {
    for (const s of this.#elements) {
      const left = s.outgoing.filter((r) => r.type === "hierarchy" && !this.#elements.has(r.target));
      const kids = left.map((r) => r.target.id);
      if (kids.length > 0) throw this.#subStepsRefusal(s, kids);
    }
  }

  /** the refusal of a step without its sub-steps `kids`, with the remove that takes them along, where it passes */
  #subStepsRefusal(s: ChainShape, kids: readonly string[]): EngineRefusal {
    const send = this.#sendInstead(s);
    const what =
      `${cut(s.id)} has sub-steps (${idList(kids)}); remove them with it` +
      (send === undefined ? "" : `; send instead ${JSON.stringify(send)}`);
    return this.#op.refusal("has-sub-steps", what, "model", { ids: [s.id, ...kids].slice(0, FEW_IDS), send });
  }

  /** the op with every sub-step under `s` named too, of ids a line shows whole; undefined where the batch refuses it */
  #sendInstead(s: ChainShape): Record<string, unknown> | undefined {
    const named = this.#op.value.ids as string[];
    const missing = this.#missingUnder(s);
    const send = { ...this.#op.value, ids: [...named, ...missing] };
    const isOffered = missing.length <= SEND_CAP && [...missing, ...named].every((id) => whole(id));
    return isOffered && this.#passes?.(send, this.#op.at.op) === true ? send : undefined;
  }

  /** the ids of the sub-steps under `s`, at every depth, that the op does not name */
  #missingUnder(s: ChainShape): string[] {
    const missing: string[] = [];
    const seen = new Set<ChainShape>(this.#elements);
    const queue = [s];
    for (const step of queue) {
      for (const r of step.outgoing) {
        if (r.type !== "hierarchy" || seen.has(r.target)) continue;
        seen.add(r.target);
        missing.push(r.target.id);
        queue.push(r.target);
      }
    }
    return missing;
  }

  // ── what goes ──

  /** an element and its connections, gone */
  #drop(s: ChainShape): void {
    const { draft, report, connections } = this.#parts;
    report.removed(s.id, `${s.noun} ${cut(s.id)} ${quoted(draft.nameOf(s.id) ?? "")}`);
    const routes = [...new Set([...s.outgoing, ...s.incoming])].sort(ChainRoute.byId);
    connections.unlink(new Map(routes.map((r) => [r, `${r.type} ${cut(r.id)}, with ${cut(s.id)}`])));
    draft.remove(s);
  }
}
