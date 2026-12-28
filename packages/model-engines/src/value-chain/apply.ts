/**
 * A batch of Value Chain operations on a chain (docs/local-designiq-phase-2.md,
 * 4.3): the ops in their order, each placed where it runs (3.5's Value Chain
 * row), then every route the batch touched drawn as the canvas draws it
 * (connections.ts). Every op reports in lines of ids (cut as the outline cuts
 * them), kind words, names and key names; every element and connection it creates,
 * changes or removes is declared, whole, for the gate's safety net (report.ts). An
 * id never changes: a rename is a name.
 *
 * The rules are held where an op would break them, and the refusal names that
 * op: `not-allowed` for what connectionAllowed refuses, a self connection or a
 * second connection of one type on a pair (the renderer's VcRules), `cycle` for
 * a hierarchy that would run in a circle, `has-sub-steps` for a step removed
 * without its sub-steps (with the remove to send instead, where it passes),
 * `kind` for a retype across kinds.
 *
 * Placement (3.5): a step `after` a step goes right of it on its centre line,
 * 45 away, as the modeler appends one; `before` a step takes that step's place;
 * either way it is spliced into the sequence (the connections to the step's
 * successors, or from its predecessors, replaced through the new one) and takes
 * the step's parents. `under` and `for` place by the modeler's append rules for a
 * sub-step and an org unit (place.ts), and the chain makes room (room.ts).
 */
import { cut, explicitIdProblem, type ParsedOp, quoted, type ToolWords } from "@miragon/modeler-operations";
import {
  connectionAllowed,
  type ConnectionType,
  DEFAULT_ORG_UNIT_SIZE,
  DEFAULT_STEP_SIZE,
  type ElementType,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { BatchOp } from "./batch-op.ts";
import type { Chain } from "./chain.ts";
import { ChainShape } from "./elements.ts";
import { NewIds } from "./ids.ts";
import { Move } from "./move.ts";
import { STEP_HINTS } from "./ops.ts";
import { BatchParts } from "./parts.ts";
import { ChainEnd, HintedPlace } from "./place.ts";
import { type Passes, Removal } from "./remove.ts";
import type { BatchReport } from "./report.ts";

export class ChainBatch {
  readonly #parts: BatchParts;
  readonly #words: ToolWords;
  readonly #passes: Passes | undefined;

  /**
   * `passes`: tells whether the batch passes with another op in place of the one it
   * refuses; without it, a refusal offers no op to send instead
   */
  constructor(chain: Chain, words: ToolWords, passes?: Passes) {
    this.#parts = new BatchParts(chain, words);
    this.#words = words;
    this.#passes = passes;
  }

  /** what the ops did */
  get report(): Pick<BatchReport, "result" | "named" | "makerOf"> {
    return this.#parts.report;
  }

  /** whether the batch changed anything the file holds */
  get isChanged(): boolean {
    return this.#parts.draft.isChanged;
  }

  /** the document the batch leaves */
  toDoc(): ValueChainDocument {
    return this.#parts.draft.toDoc();
  }

  /** the ops in their order, then the routes they touched */
  apply(ops: readonly ParsedOp[]): void {
    let last: BatchOp | undefined;
    for (const parsed of ops) {
      last = new BatchOp(parsed);
      this.#run(parsed.verb, last);
    }
    if (last !== undefined) this.#parts.connections.draw(last.at, this.#words);
  }

  #run(verb: string, op: BatchOp): void {
    switch (verb) {
      case "add":
        this.#add(op);
        break;
      case "connect":
        this.#connect(op);
        break;
      case "set":
        this.#set(op);
        break;
      case "retype":
        this.#retype(op);
        break;
      case "move":
        new Move(this.#parts, op).run();
        break;
      case "remove":
        new Removal(this.#parts, op, this.#passes).run();
        break;
      case "title":
        this.#title(op);
        break;
    }
  }

  // ── new elements ──

  #add(op: BatchOp): void {
    const { draft, report, refs, ids, room } = this.#parts;
    const kind = op.value.kind as ElementType;
    const name = op.value.name as string;
    const { color, link } = (op.value.set ?? {}) as { color?: string; link?: string };
    const hinted = kind === "step" ? this.#stepPlace(op) : this.#unitPlace(op);
    const id = this.#explicitId(op) ?? ids.element(kind, name);
    const place = hinted ?? new ChainEnd(draft.shapes);
    const size = kind === "step" ? DEFAULT_STEP_SIZE : DEFAULT_ORG_UNIT_SIZE;
    const shape = new ChainShape({ id, type: kind, ...place.corner(size), ...size });
    const box = shape.rect;
    const line = report.later();
    room.insideBounds(op, id, { box, where: place.words, anchor: hinted?.anchor.id ?? id });
    if (hinted?.line !== undefined) room.push(op, hinted.line, box, [shape]);
    draft.add(shape, { name, ...(color ? { color } : {}), ...(link ? { link } : {}) });
    report.created(id, `${shape.noun} ${cut(id)} ${quoted(name)}`, op.at);
    refs.alias(id, op);
    const swept = room.settle(op, [shape], place.words);
    line.say(`placed ${cut(id)} ${place.words}${swept ? ", further down where it was free" : ""}`);
    if (hinted !== undefined) this.#connectAt(op, hinted, shape);
  }

  /** where a new org unit goes: below the step its op names */
  #unitPlace(op: BatchOp): HintedPlace {
    const given = STEP_HINTS.find((h) => typeof op.value[h] === "string");
    if (given !== undefined) throw op.usage(`an org unit goes below a step: for names it, not ${given}`);
    if (typeof op.value.for !== "string") throw op.usage("an org unit goes below a step: for names it");
    ChainBatch.#refuseUnitLink(op);
    return new HintedPlace("for", this.#parts.refs.step("for", op));
  }

  /** where a new step goes, if its op says */
  #stepPlace(op: BatchOp): HintedPlace | undefined {
    if (op.value.for !== undefined) {
      throw op.usage("for places an org unit; a step goes after, before or under a step");
    }
    const hint = op.stepHint();
    return hint === undefined ? undefined : new HintedPlace(hint, this.#parts.refs.step(hint, op));
  }

  /** the connections a new element's place gives it */
  #connectAt(op: BatchOp, { hint, anchor }: HintedPlace, shape: ChainShape): void {
    const { connections } = this.#parts;
    switch (hint) {
      case "after":
        connections.spliceAfter(op, anchor, shape);
        break;
      case "before":
        connections.spliceBefore(op, anchor, shape);
        break;
      case "under":
        connections.link(op, { type: "hierarchy", source: anchor, target: shape });
        break;
      case "for":
        connections.link(op, { type: "assignment", source: anchor, target: shape });
        break;
    }
  }

  /** an id an op names: one a later op can name, free and not reserved by the canvas */
  #explicitId(op: BatchOp): string | undefined {
    const { id } = op.value;
    if (typeof id !== "string") return undefined;
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw op.usage(problem);
    if (NewIds.isReserved(id)) throw op.usage(`the id ${cut(id)} is reserved by the modeler`);
    if (this.#parts.draft.holds(id)) {
      throw op.refusal("exists", `${cut(id)} is taken; name another id or none`, "usage", { ids: [id] });
    }
    return id;
  }

  // ── new connections ──

  #connect(op: BatchOp): void {
    const { report, refs, connections } = this.#parts;
    const does = "connect joins elements";
    const a = refs.element(op.value.source as string, op, does);
    const b = refs.element(op.value.target as string, op, does);
    const type = ChainBatch.#typeBetween(op, a, b);
    const existing = connections.existing(type, a, b);
    if (existing !== undefined && op.value.ifAbsent === true) {
      refs.alias(existing.id, op);
      report.note(
        `${cut(existing.id)} already connects ${cut(a.id)} and ${cut(b.id)} as ${ChainBatch.#withArticle(type)}; ` +
          "connect added none (ifAbsent)",
      );
      return;
    }
    if (existing !== undefined) {
      const what =
        `${cut(existing.source.id)} and ${cut(existing.target.id)} have ${ChainBatch.#withArticle(type)} already ` +
        `(${cut(existing.id)}); a pair takes one connection of a type`;
      throw op.refusal("not-allowed", what, "model", { ids: [existing.id, a.id, b.id] });
    }
    if (type === "hierarchy" && ChainBatch.#isAbove(b, a)) {
      const what = `${cut(b.id)} is above ${cut(a.id)} in the hierarchy already; a hierarchy does not run in a circle`;
      throw op.refusal("cycle", what, "model", { ids: [b.id, a.id] });
    }
    const route = connections.link(op, { type, source: a, target: b, id: this.#explicitId(op) });
    refs.alias(route.id, op);
  }

  /** the type of a new connection from `a` to `b`, the op's or the one the two take, where the format allows it */
  static #typeBetween(op: BatchOp, a: ChainShape, b: ChainShape): ConnectionType {
    if (a === b) throw op.refusal("not-allowed", `${cut(a.id)} is not connected to itself`, "model", { ids: [a.id] });
    const ids = [a.id, b.id];
    const own = op.value.type as ConnectionType | undefined;
    if (own === undefined && a.type === "orgUnit" && b.type === "orgUnit") {
      const what = "two org units are not connected; an org unit is assigned to a step";
      throw op.refusal("not-allowed", what, "model", { ids });
    }
    const type = own ?? (a.type === b.type ? "sequence" : "assignment");
    if (connectionAllowed(type, a.type, b.type)) return type;
    const what =
      type === "assignment"
        ? `an assignment connects a step and an org unit; ${cut(a.id)} and ${cut(b.id)} are two ${a.noun}s`
        : `${ChainBatch.#withArticle(type)} connects two steps; ${cut((a.type === "orgUnit" ? a : b).id)} is an org unit`;
    throw op.refusal("not-allowed", what, "model", { ids });
  }

  static #withArticle(type: ConnectionType): string {
    return `${type === "assignment" ? "an" : "a"} ${type}`;
  }

  /** whether `upper` lies above `lower` in the hierarchy, or is it */
  static #isAbove(upper: ChainShape, lower: ChainShape): boolean {
    const reached = new Set([lower]);
    // a set's walk comes to what is added on the way: the parents of parents
    for (const s of reached) for (const p of s.parents) reached.add(p);
    return reached.has(upper);
  }

  // ── what elements hold ──

  #set(op: BatchOp): void {
    const { draft, report, refs } = this.#parts;
    const s = refs.element(op.value.id as string, op, "set takes an element's name, color and link");
    const set = (op.value.set ?? {}) as Partial<Record<"name" | "color" | "link", string>>;
    const unset = (op.value.unset ?? []) as ("color" | "link")[];
    if (s.type === "orgUnit") ChainBatch.#refuseUnitLink(op);
    const parts: string[] = [];
    const setKeys: string[] = [];
    const removed: string[] = [];
    for (const key of ["name", "color", "link"] as const) {
      const value = set[key];
      if (value === undefined) continue;
      if (value === "") {
        if (draft.removeField(s.id, key)) removed.push(key);
      } else if (draft.setField(s.id, key, value)) {
        if (key === "name") parts.push(`name ${quoted(value)}`);
        else setKeys.push(key);
      }
    }
    for (const key of unset) if (draft.removeField(s.id, key)) removed.push(key);
    if (setKeys.length > 0) parts.push(`set ${setKeys.join(", ")}`);
    if (removed.length > 0) parts.push(`removed ${removed.join(", ")}`);
    if (parts.length > 0) report.changed(s.id, `${s.noun} ${cut(s.id)}: ${parts.join("; ")}`);
  }

  /** refuses an op on an org unit that sets or removes a link */
  static #refuseUnitLink(op: BatchOp): void {
    const { set, unset } = op.value as { set?: { link?: string }; unset?: string[] };
    if (set?.link === undefined && !unset?.includes("link")) return;
    throw op.usage("link is a step's; an org unit has none");
  }

  #retype(op: BatchOp): void {
    const s = this.#parts.refs.element(op.value.id as string, op, "retype takes an element");
    if (s.type === op.value.kind) return;
    const what =
      `${cut(s.id)} is ${s.aNoun}; a step never becomes an org unit, nor an org unit a step: remove it and add one ` +
      "of the other kind";
    throw op.refusal("kind", what, "model", { ids: [s.id] });
  }

  #title(op: BatchOp): void {
    const name = op.value.name as string;
    if (this.#parts.draft.setTitle(name)) this.#parts.report.changedChain(`title ${quoted(name)}`);
  }
}
