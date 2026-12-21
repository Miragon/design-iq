/**
 * A batch of Value Chain operations on a chain (docs/local-designiq-phase-2.md,
 * 4.3): the ops in their order, each placed where it runs (3.5's Value Chain
 * row), then every route the batch touched drawn as the canvas draws it
 * (`finish`). Every op reports in lines of ids (cut as the outline cuts them),
 * kind words, names and key names; every element and connection it creates,
 * changes or removes is declared, whole, for the gate's safety net. An id never
 * changes: a rename is a name, and a splice replaces a connection (connections
 * are no todo anchors) and says so.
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
 * the step's parents, and every element that starts right of the slot's line
 * moves right by the room the slot needs (a push to the right adds no overlap
 * with what stays). `under` and `for` place by the modeler's append rules for a
 * sub-step and an org unit. A slot still taken sweeps down by 30, at most 50
 * slots, else `no-room`; nothing goes past the format's bounds. `move` takes a
 * step with its sub-steps and the org units only they are assigned to, leaves
 * its chain (bridged) and goes in by the same rules (a step spliced in where it
 * stands is "put" there, not "moved"); `remove` with `bridge`
 * joins a removed step's predecessors and successors and closes its gap by
 * moving what starts right of it left, where that puts nothing on anything.
 *
 * No step scans every element more than a few times an op, whether a pair has a
 * connection is one look, a batch moves at most MOVE_BUDGET elements in all and
 * its bridges add at most BRIDGE_CAP sequences, counted before any is made: past
 * either, `no-room`, not a long wait. Pure.
 */
import {
  connectionAllowed,
  type ConnectionType,
  COORDINATE_LIMIT,
  DEFAULT_ORG_UNIT_SIZE,
  DEFAULT_STEP_SIZE,
  type ElementType,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { EngineRefusal, isEngineRefusal, type ToolWords } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import { type Rect, Rectangle, RectIndex } from "../kit/geometry.ts";
import { explicitIdProblem } from "../kit/ids.ts";
import type { Point } from "../kit/manhattan.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, idList, joinWords, opAt, quoted, whole } from "../kit/report.ts";
import { connectionId, elementId, isReservedId } from "./ids.ts";
import { layoutConnection, routing, type VcRoute, type VcShape } from "./layout.ts";
import { CATALOG, STEP_HINTS, type StepHint } from "./ops.ts";
import {
  APPEND_GAP,
  appendMiddle,
  rectOf,
  samePoints,
  settled,
  SWEEP_MARGIN,
  SWEEP_STEP,
  SWEEP_TRIES,
} from "./place.ts";
import { byId, type Chain, type Culprit } from "./read.ts";

/** the op a line or a refusal points to */
interface At {
  readonly op: number;
  readonly verb: string;
}

/** what a batch did, in lines, and the ids it declares */
export interface BatchResult {
  created: string[];
  changed: string[];
  removed: string[];
  notes: string[];
  aliases: Record<string, string>;
  ids: { created: string[]; changed: string[]; removed: string[] };
}

type Item = { kind: "element"; shape: VcShape } | { kind: "connection"; route: VcRoute };

/** the corner of the first element of an empty value chain */
const ORIGIN: Point = { x: 40, y: 40 };
/** the element moves a batch may make in all, pushes and gaps together */
export const MOVE_BUDGET = 1_000_000;
/** a group this large or larger is swept with an index of the other elements, a smaller one by a scan */
const INDEXED_GROUP = 8;
/** the most ids an op to send instead may add */
const SEND_CAP = 20;
/**
 * the most sequences the bridges of a batch may add (a remove with bridge, a step
 * a move takes out of its chain): a bridge joins every step before a step to
 * every step after it, so a step between many grows the file by their product
 */
export const BRIDGE_CAP = 2_000;

const kindWords = (type: ElementType): string => (type === "step" ? "step" : "org unit");
const withArticle = (type: ConnectionType): string => `${type === "assignment" ? "an" : "a"} ${type}`;
/** 1000000 as "1,000,000" */
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** at most three names, then how many more */
const causeWords = (causes: readonly string[]): string =>
  causes.length <= 3
    ? joinWords(causes.map((c) => cut(c)))
    : `${causes
        .slice(0, 2)
        .map((c) => cut(c))
        .join(", ")} and ${causes.length - 2} more`;

/** the bounding box of shapes */
function boxOf(shapes: readonly VcShape[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const s of shapes) {
    x0 = Math.min(x0, s.x);
    y0 = Math.min(y0, s.y);
    x1 = Math.max(x1, s.x + s.width);
    y1 = Math.max(y1, s.y + s.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** `route` into a list of routes kept in the canvas's order, by id */
function insertById(list: VcRoute[], route: VcRoute): void {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.id < route.id) lo = mid + 1;
    else hi = mid;
  }
  list.splice(lo, 0, route);
}

function removeFrom(list: VcRoute[], route: VcRoute): void {
  const i = list.indexOf(route);
  if (i >= 0) list.splice(i, 1);
}

/** `list` without the routes in `gone`, in place and in its order: one pass however many go */
function keep(list: VcRoute[], gone: ReadonlySet<VcRoute>): void {
  let kept = 0;
  for (const r of list) if (!gone.has(r)) list[kept++] = r;
  list.length = kept;
}

/**
 * The connections of a batch by their type and their two ends, each list in the
 * canvas's order (by id): whether a pair has a connection of a type is one look,
 * never a scan of a step's connections, however many it has.
 */
class Pairs {
  readonly #by = new Map<ConnectionType, Map<VcShape, Map<VcShape, VcRoute[]>>>();

  constructor(routes: Iterable<VcRoute>) {
    for (const r of routes) this.add(r);
  }

  add(r: VcRoute): void {
    let sources = this.#by.get(r.type);
    if (sources === undefined) this.#by.set(r.type, (sources = new Map()));
    let targets = sources.get(r.source);
    if (targets === undefined) sources.set(r.source, (targets = new Map()));
    const list = targets.get(r.target);
    if (list === undefined) targets.set(r.target, [r]);
    else insertById(list, r);
  }

  delete(r: VcRoute): void {
    const targets = this.#by.get(r.type)?.get(r.source);
    const list = targets?.get(r.target);
    if (list === undefined) return;
    removeFrom(list, r);
    if (list.length === 0) targets!.delete(r.target);
  }

  /** the connections of `type` from `source` to `target`, by id */
  between(type: ConnectionType, source: VcShape, target: VcShape): readonly VcRoute[] {
    return this.#by.get(type)?.get(source)?.get(target) ?? [];
  }
}

/** a format line, its words settled when the batch is done: a push collects every cause */
interface Line {
  text: string | (() => string);
}

export class ChainBatch implements AddressSpace<Named> {
  readonly aliases = new Map<string, string>();
  readonly what = "element or connection";
  readonly newIds = CATALOG.ids;
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    notes: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };
  /** the ids a format line names, and the ids that are gone: the rounding notes leave them out */
  readonly named = new Set<string>();
  readonly #doc: ValueChainDocument;
  readonly #meta: Record<string, unknown>;
  readonly #words: ToolWords;
  readonly #passes: ((send: Record<string, unknown>, op: number) => boolean) | undefined;
  readonly #shapes = new Map<string, VcShape>();
  readonly #routes = new Map<string, VcRoute>();
  /** every element's and connection's own keys, by id: what the write keeps of them */
  readonly #records = new Map<string, Record<string, unknown>>();
  readonly #lines: Line[] = [];
  /** where an element was before the batch first moved it */
  readonly #from = new Map<VcShape, Point>();
  /** the causes of an element's pushes, by element and way */
  readonly #pushes = new Map<string, string[]>();
  /** the connections the batch made: drawn anew from mid to mid */
  readonly #fresh = new Set<string>();
  /** the elements the batch made: placed, never moved */
  readonly #added = new Set<VcShape>();
  /** the parents whose rakes change with the batch: their hierarchy connections are drawn anew */
  readonly #raked = new Set<VcShape>();
  /** the op that made an element or a connection: what a finding on the output names */
  readonly #made = new Map<string, At>();
  /** every connection by its type and ends */
  readonly #pairs: Pairs;
  #moves = 0;
  /** the sequences the batch's bridges add */
  #bridged = 0;
  #last: At = { op: 0, verb: "batch" };
  #dirty = false;

  constructor(chain: Chain, words: ToolWords, passes?: (send: Record<string, unknown>, op: number) => boolean) {
    this.#doc = chain.doc;
    this.#meta = { ...chain.doc.meta };
    this.#words = words;
    this.#passes = passes;
    for (const [id, s] of chain.shapes) this.#shapes.set(id, s);
    for (const r of chain.routes) this.#routes.set(r.id, r);
    this.#pairs = new Pairs(chain.routes);
    for (const e of chain.doc.elements) this.#records.set(e.id, { ...e });
    for (const c of chain.doc.connections) this.#records.set(c.id, { ...c });
  }

  /** whether the batch changed anything the file holds */
  get changed(): boolean {
    return this.#dirty;
  }

  /** the op that made `id`, for a finding on the output */
  readonly culprit: Culprit = (id) => this.#made.get(id);

  // ── addresses ───────────────────────────────────────────────────────────────

  #nameOf(id: string): string | undefined {
    const name = this.#records.get(id)?.name;
    return typeof name === "string" ? name : undefined;
  }

  byId(id: string): Named | undefined {
    if (this.#shapes.has(id)) return { id, name: this.#nameOf(id) };
    return this.#routes.has(id) ? { id } : undefined;
  }

  *all(): Iterable<Named> {
    for (const id of this.#shapes.keys()) yield { id, name: this.#nameOf(id) };
    for (const id of this.#routes.keys()) yield { id };
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.out.ids.removed.includes(id);
  }

  #item(ref: string, at: At): Item {
    const { element, note } = resolve(ref, at, this);
    if (note !== undefined) this.out.notes.push(note);
    const shape = this.#shapes.get(element.id);
    return shape ? { kind: "element", shape } : { kind: "connection", route: this.#routes.get(element.id)! };
  }

  /** the element `ref` names; a connection is usage, `does` saying why */
  #element(ref: string, at: At, does: string): VcShape {
    const item = this.#item(ref, at);
    if (item.kind === "connection") throw this.#usage(at, `${cut(item.route.id)} is a connection; ${does}`);
    return item.shape;
  }

  /** the step `ref` names for the key `key` */
  #step(ref: string, at: At, key: string): VcShape {
    const item = this.#item(ref, at);
    if (item.kind === "connection") throw this.#usage(at, `${key} names a step; ${cut(item.route.id)} is a connection`);
    if (item.shape.type !== "step") throw this.#usage(at, `${key} names a step; ${cut(item.shape.id)} is an org unit`);
    return item.shape;
  }

  #usage(at: At, what: string): EngineRefusal {
    return new EngineRefusal("usage", `${opAt(at.op, at.verb)}: ${what}`, "usage", { op: at.op });
  }

  #refusal(code: string, at: At, what: string, ids: readonly string[]): EngineRefusal {
    return new EngineRefusal(code, `${opAt(at.op, at.verb)}: ${what}`, "model", {
      op: at.op,
      ids: ids.map((id) => cut(id)),
    });
  }

  #alias(op: ParsedOp, id: string): void {
    const as = op.value.as;
    if (typeof as !== "string") return;
    this.aliases.set(as, id);
    this.out.aliases[as] = cut(id);
  }

  /** an explicit id: one a later op can name, free and not reserved by the canvas */
  #explicitId(at: At, id: string): string {
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw this.#usage(at, problem);
    if (isReservedId(id)) throw this.#usage(at, `the id ${cut(id)} is reserved by the modeler`);
    if (this.#records.has(id)) {
      throw new EngineRefusal(
        "exists",
        `${opAt(at.op, at.verb)}: ${cut(id)} is taken; name another id or none`,
        "usage",
        {
          op: at.op,
          ids: [cut(id)],
        },
      );
    }
    return id;
  }

  readonly #taken = (id: string): boolean => this.#records.has(id);

  // ── lines ───────────────────────────────────────────────────────────────────

  #line(text: string): void {
    this.#lines.push({ text });
  }

  /** a line whose words are set once the op knows them, in the place of the op's first line */
  #slot(): Line {
    const line: Line = { text: "" };
    this.#lines.push(line);
    return line;
  }

  /** every format line, in the order the batch wrote them */
  format(): string[] {
    return this.#lines.map((l) => (typeof l.text === "string" ? l.text : l.text())).filter((t) => t !== "");
  }

  // ── geometry ────────────────────────────────────────────────────────────────

  #moveBy(s: VcShape, dx: number, dy: number): void {
    if (!this.#from.has(s)) this.#from.set(s, { x: s.x, y: s.y });
    s.x += dx;
    s.y += dy;
    this.#dirty = true;
  }

  /** an element pushed `way`, for `cause`: one line an element and way, naming every cause */
  #pushed(s: VcShape, way: "right" | "left", cause: string): void {
    const key = `${way} ${s.id}`;
    const causes = this.#pushes.get(key);
    if (causes !== undefined) {
      if (!causes.includes(cause)) causes.push(cause);
      return;
    }
    const list = [cause];
    this.#pushes.set(key, list);
    this.#lines.push({
      text: () =>
        way === "right"
          ? `moved ${cut(s.id)} right to make room for ${causeWords(list)}`
          : `moved ${cut(s.id)} left to close the ${list.length === 1 ? "gap" : "gaps"} ${causeWords(list)} left`,
    });
  }

  /** `n` more moves for the batch, or no-room past the budget */
  #spend(at: At, n: number, what: string): void {
    this.#moves += n;
    if (this.#moves > MOVE_BUDGET) {
      throw new EngineRefusal(
        "no-room",
        `${opAt(at.op, at.verb)}: ${what} would move more than ${thousands(MOVE_BUDGET)} elements in this batch; ` +
          "split the batch or move elements apart first",
        "model",
        { op: at.op },
      );
    }
  }

  #outside(at: At, id: string, where: string, move: string): EngineRefusal {
    return this.#refusal(
      "no-room",
      at,
      `${cut(id)} would leave the value chain's bounds ${where}; move ${cut(move)} with ${this.#words.edit} first`,
      [id, move],
    );
  }

  /**
   * Room right of `line` for `box` (`cause` the element that needs it): the
   * elements that start at or right of the line and lie in the box's band (its
   * height and the sweep's margin) need to start 45 right of it; if one does not,
   * every element that starts at or right of the line moves right by as much as
   * the first of them needs. Nothing that stays is left of an element it was not
   * left of before, so the push adds no overlap. `group`: what moves to the box
   * itself, never pushed.
   */
  #push(at: At, line: number, box: Rect, cause: string, group: ReadonlySet<VcShape>): void {
    let need = 0;
    const top = box.y - SWEEP_MARGIN;
    const bottom = box.y + box.height + SWEEP_MARGIN;
    for (const s of this.#shapes.values()) {
      if (group.has(s) || s.x < line || s.y >= bottom || s.y + s.height <= top) continue;
      need = Math.max(need, box.x + box.width + APPEND_GAP - s.x);
    }
    if (need <= 0) return;
    const d = Math.ceil(need);
    // in the chain's order (the file's, by id, then the batch's new ones): the lines' order, no sort a push
    const moving = [...this.#shapes.values()].filter((s) => !group.has(s) && s.x >= line);
    this.#spend(at, moving.length, `making room for ${cut(cause)}`);
    const past = moving.find((s) => s.x + s.width + d > COORDINATE_LIMIT);
    if (past !== undefined) {
      throw this.#refusal(
        "no-room",
        at,
        `making room for ${cut(cause)} would push ${cut(past.id)} past the value chain's bounds; ` +
          `move ${cut(past.id)} with ${this.#words.edit} first`,
        [cause, past.id],
      );
    }
    for (const s of moving) {
      this.#moveBy(s, d, 0);
      this.#pushed(s, "right", cause);
    }
  }

  /**
   * The group at its slot, or swept down by 30 until it keeps the sweep's margin
   * from every other element (50 slots at most, the modeler's deconflict); the
   * last slot must at least overlap nothing, and every slot lies inside the
   * format's bounds, else no-room. Whether it had to move.
   */
  #settle(at: At, group: readonly VcShape[], where: string): boolean {
    const inGroup = new Set(group);
    const others = [...this.#shapes.values()].filter((s) => !inGroup.has(s));
    let index: RectIndex<VcShape> | undefined;
    if (group.length >= INDEXED_GROUP) {
      index = new RectIndex<VcShape>();
      for (const s of others) index.add(rectOf(s), s);
    }
    const hit = (m: VcShape, margin: number): VcShape | undefined => {
      if (index !== undefined) return index.first(rectOf(m), margin)?.value;
      const r = rectOf(m);
      return others.find((s) => new Rectangle(r).overlaps(rectOf(s), margin));
    };
    let swept = false;
    for (let i = 1; i < SWEEP_TRIES && group.some((m) => hit(m, SWEEP_MARGIN) !== undefined); i++) {
      for (const m of group) {
        m.y += SWEEP_STEP;
        if (!this.#from.has(m) && !this.#added.has(m)) this.#from.set(m, { x: m.x, y: m.y - SWEEP_STEP });
      }
      swept = true;
    }
    const head = group[0]!;
    for (const m of group) {
      const on = hit(m, 0);
      if (on !== undefined) {
        throw this.#refusal(
          "no-room",
          at,
          `no free place for ${cut(head.id)} ${where} within ${SWEEP_TRIES} slots down: ${cut(m.id)} would lie on ` +
            `${cut(on.id)}; move ${cut(on.id)} with ${this.#words.edit} first`,
          [head.id, on.id],
        );
      }
      if (!new Rectangle(rectOf(m)).within(COORDINATE_LIMIT)) throw this.#outside(at, m.id, where, head.id);
    }
    if (swept) this.#dirty = true;
    return swept;
  }

  // ── connections ─────────────────────────────────────────────────────────────

  /** a new connection of `type` from `source` to `target`, its route drawn when the batch is done */
  #link(at: At, type: ConnectionType, source: VcShape, target: VcShape, how = "", id?: string): VcRoute {
    const cid = id ?? connectionId(type, source.id, target.id, this.#taken);
    const route: VcRoute = { id: cid, type, source, target, waypoints: [] };
    this.#records.set(cid, { id: cid, connectionType: type, source: source.id, target: target.id, waypoints: [] });
    this.#routes.set(cid, route);
    this.#pairs.add(route);
    insertById(source.outgoing, route);
    insertById(target.incoming, route);
    this.#fresh.add(cid);
    this.#made.set(cid, at);
    if (type === "hierarchy") this.#raked.add(source);
    this.out.created.push(`${type} ${cut(cid)}: ${cut(source.id)} -> ${cut(target.id)}${how}`);
    this.out.ids.created.push(cid);
    this.#dirty = true;
    return route;
  }

  #unlink(route: VcRoute, line: string): void {
    this.#unlinkAll([[route, line]]);
  }

  /**
   * connections gone at once, each with its line, in their order: every list of
   * a shape they leave is filtered once, so a step loses thousands of
   * connections in one pass, not in a splice each
   */
  #unlinkAll(gone: readonly (readonly [VcRoute, string])[]): void {
    if (gone.length === 0) return;
    const routes = new Set<VcRoute>();
    const sources = new Set<VcShape>();
    const targets = new Set<VcShape>();
    for (const [route, line] of gone) {
      this.#routes.delete(route.id);
      this.#records.delete(route.id);
      this.#pairs.delete(route);
      if (route.type === "hierarchy") this.#raked.add(route.source);
      this.named.add(route.id);
      this.out.removed.push(line);
      this.out.ids.removed.push(route.id);
      routes.add(route);
      sources.add(route.source);
      targets.add(route.target);
    }
    for (const s of sources) keep(s.outgoing, routes);
    for (const t of targets) keep(t.incoming, routes);
    this.#dirty = true;
  }

  /** `a -> b` of a connection */
  #ends = (r: VcRoute): string => `${cut(r.source.id)} -> ${cut(r.target.id)}`;

  /**
   * the connection of `type` on the pair that the renderer's VcRules counts as
   * the same one: from `a` to `b`, an assignment either way (`a`'s first)
   */
  #existing(type: ConnectionType, a: VcShape, b: VcShape): VcRoute | undefined {
    return (
      this.#pairs.between(type, a, b)[0] ?? (type === "assignment" ? this.#pairs.between(type, b, a)[0] : undefined)
    );
  }

  /** whether a sequence from `p` to `q` stays when the connections `goes` are gone */
  #stays(p: VcShape, q: VcShape, goes: ReadonlySet<VcRoute>): boolean {
    return this.#pairs.between("sequence", p, q).some((r) => !goes.has(r));
  }

  /**
   * one more bridge for the batch: past BRIDGE_CAP, `refusal`, before any of the
   * op's bridges is made
   */
  #bridge(refusal: () => EngineRefusal): void {
    if (++this.#bridged > BRIDGE_CAP) throw refusal();
  }

  #parentsOf(s: VcShape): VcShape[] {
    return s.incoming.filter((r) => r.type === "hierarchy" && r.source !== s).map((r) => r.source);
  }

  /** whether `upper` lies above `lower` in the hierarchy, or is it */
  #above(upper: VcShape, lower: VcShape): boolean {
    const seen = new Set<VcShape>([lower]);
    const stack = [lower];
    while (stack.length > 0) {
      const s = stack.pop()!;
      if (s === upper) return true;
      for (const r of s.incoming) {
        if (r.type !== "hierarchy" || seen.has(r.source)) continue;
        seen.add(r.source);
        stack.push(r.source);
      }
    }
    return false;
  }

  /** a step with its sub-steps, at every depth, and the org units only they are assigned to */
  #group(s: VcShape): VcShape[] {
    const steps = [s];
    const inGroup = new Set<VcShape>(steps);
    for (let i = 0; i < steps.length; i++) {
      for (const r of steps[i]!.outgoing) {
        if (r.type !== "hierarchy" || r.target.type !== "step" || inGroup.has(r.target)) continue;
        inGroup.add(r.target);
        steps.push(r.target);
      }
    }
    const orgs: VcShape[] = [];
    const other = (r: VcRoute, end: VcShape): VcShape => (r.source === end ? r.target : r.source);
    const assignments = (e: VcShape): VcRoute[] =>
      [...e.outgoing, ...e.incoming].filter((r) => r.type === "assignment");
    // each org unit judged once: one assigned to thousands of the steps is not read again for each of them
    const judged = new Set<VcShape>();
    for (const st of steps) {
      for (const r of assignments(st)) {
        const o = other(r, st);
        if (o.type !== "orgUnit" || judged.has(o)) continue;
        judged.add(o);
        if (assignments(o).every((q) => inGroup.has(other(q, o)))) {
          inGroup.add(o);
          orgs.push(o);
        }
      }
    }
    return [...steps, ...orgs];
  }

  /**
   * `n` spliced after `x`: `x`'s sequences to its successors replaced through
   * `n`, and `n` under `x`'s parents
   */
  #spliceAfter(at: At, x: VcShape, n: VcShape): void {
    const outs = x.outgoing.filter((r) => r.type === "sequence" && r.target !== n);
    const first = this.#existing("sequence", x, n) ?? this.#link(at, "sequence", x, n);
    const replaced = outs.map(
      (o) => [o, this.#existing("sequence", n, o.target) ?? this.#link(at, "sequence", n, o.target)] as const,
    );
    this.#unlinkAll(
      replaced.map(
        ([o, r]) =>
          [o, `sequence ${cut(o.id)}: ${this.#ends(o)}, replaced by ${cut(first.id)} and ${cut(r.id)}`] as const,
      ),
    );
    this.#adopt(at, n, this.#parentsOf(x));
  }

  /**
   * `n` spliced before `y`: `y`'s sequences from its predecessors replaced
   * through `n`, and `n` under `y`'s parents
   */
  #spliceBefore(at: At, y: VcShape, n: VcShape): void {
    const ins = y.incoming.filter((r) => r.type === "sequence" && r.source !== n);
    const replaced = ins.map(
      (i) => [i, this.#existing("sequence", i.source, n) ?? this.#link(at, "sequence", i.source, n)] as const,
    );
    const last = this.#existing("sequence", n, y) ?? this.#link(at, "sequence", n, y);
    this.#unlinkAll(
      replaced.map(
        ([i, r]) =>
          [i, `sequence ${cut(i.id)}: ${this.#ends(i)}, replaced by ${cut(r.id)} and ${cut(last.id)}`] as const,
      ),
    );
    this.#adopt(at, n, this.#parentsOf(y));
  }

  /** `s` under exactly `parents`: hierarchy connections from others removed, from new ones made */
  #adopt(at: At, s: VcShape, parents: readonly VcShape[], why = ""): void {
    const wanted = new Set(parents);
    this.#unlinkAll(
      s.incoming
        .filter((r) => r.type === "hierarchy" && !wanted.has(r.source))
        .map((r) => [r, `hierarchy ${cut(r.id)}: ${this.#ends(r)}${why}`] as const),
    );
    for (const p of parents) {
      if (this.#existing("hierarchy", p, s) === undefined) this.#link(at, "hierarchy", p, s);
    }
  }

  /**
   * `s` out of its sequences, its predecessors joined to its successors; the
   * bridges counted against the batch's cap before any is made
   */
  #cut(at: At, s: VcShape): void {
    const ins = s.incoming.filter((r) => r.type === "sequence");
    const outs = s.outgoing.filter((r) => r.type === "sequence");
    const preds = ins.map((r) => r.source).filter((p) => p !== s);
    const succs = outs.map((r) => r.target).filter((q) => q !== s);
    const goes = new Set([...ins, ...outs]);
    const bridges: [VcShape, VcShape][] = [];
    const joined = new Map<VcShape, Set<VcShape>>();
    for (const p of preds) {
      for (const q of succs) {
        if (p === q || joined.get(p)?.has(q) || this.#stays(p, q, goes)) continue;
        this.#bridge(() =>
          this.#refusal(
            "no-room",
            at,
            `moving ${cut(s.id)} would add more than ${thousands(BRIDGE_CAP)} sequences in this batch to bridge the ` +
              "chain it leaves; remove its sequences first and connect the steps that need it yourself",
            [s.id],
          ),
        );
        let to = joined.get(p);
        if (to === undefined) joined.set(p, (to = new Set()));
        to.add(q);
        bridges.push([p, q]);
      }
    }
    this.#unlinkAll(
      [...goes]
        .filter((r) => this.#routes.get(r.id) === r)
        .map((r) => [r, `sequence ${cut(r.id)}: ${this.#ends(r)}, as ${cut(s.id)} moves`] as const),
    );
    for (const [p, q] of bridges) this.#link(at, "sequence", p, q, `, bridging ${cut(s.id)}`);
  }

  // ── the operations ──────────────────────────────────────────────────────────

  apply(ops: readonly ParsedOp[]): void {
    for (const op of ops) {
      const at = { op: op.index, verb: op.verb };
      this.#last = at;
      switch (op.verb) {
        case "add":
          this.#add(op, at);
          break;
        case "connect":
          this.#connect(op, at);
          break;
        case "set":
          this.#set(op, at);
          break;
        case "retype":
          this.#retype(op, at);
          break;
        case "move":
          this.#move(op, at);
          break;
        case "remove":
          this.#remove(op, at);
          break;
        case "title":
          this.#title(op);
          break;
      }
    }
  }

  #add(op: ParsedOp, at: At): void {
    const v = op.value;
    const kind = v.kind as ElementType;
    const name = v.name as string;
    const set = (v.set ?? {}) as { color?: string; link?: string };
    const given = STEP_HINTS.filter((h) => typeof v[h] === "string");
    let hint: { kind: StepHint | "for"; anchor: VcShape } | undefined;
    if (kind === "orgUnit") {
      if (given.length > 0) throw this.#usage(at, `an org unit goes below a step: for names it, not ${given[0]}`);
      if (typeof v.for !== "string") throw this.#usage(at, "an org unit goes below a step: for names it");
      if (set.link !== undefined) throw this.#usage(at, "link is a step's; an org unit has none");
      hint = { kind: "for", anchor: this.#step(v.for, at, "for") };
    } else {
      if (v.for !== undefined)
        throw this.#usage(at, "for places an org unit; a step goes after, before or under a step");
      if (given.length > 1) throw this.#usage(at, `one placement hint at most (${joinWords(STEP_HINTS, "or")})`);
      const h = given[0];
      if (h !== undefined) hint = { kind: h, anchor: this.#step(v[h] as string, at, h) };
    }
    const id = typeof v.id === "string" ? this.#explicitId(at, v.id) : elementId(kind, name, this.#taken);
    const size = kind === "step" ? DEFAULT_STEP_SIZE : DEFAULT_ORG_UNIT_SIZE;
    const record: Record<string, unknown> = { id, elementType: kind, name };
    if (set.color) record.color = set.color;
    if (set.link) record.link = set.link;
    const shape: VcShape = {
      id,
      type: kind,
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
      outgoing: [],
      incoming: [],
    };
    const line = this.#slot();

    // the slot, before the element joins the chain
    let corner: Point;
    let where: string;
    if (hint === undefined) {
      if (this.#shapes.size === 0) {
        corner = ORIGIN;
        where = "at the value chain's origin";
      } else {
        let right = Number.NEGATIVE_INFINITY;
        let top = Number.POSITIVE_INFINITY;
        for (const s of this.#shapes.values()) {
          right = Math.max(right, s.x + s.width);
          top = Math.min(top, s.y);
        }
        corner = { x: Math.round(right + APPEND_GAP), y: top };
        where = "right of the value chain";
      }
    } else if (hint.kind === "before") {
      const y = hint.anchor;
      corner = { x: y.x, y: y.y + y.height / 2 - Math.round(size.height / 2) };
      where = `before ${cut(y.id)}`;
    } else {
      const type: ConnectionType =
        hint.kind === "after" ? "sequence" : hint.kind === "under" ? "hierarchy" : "assignment";
      const middle = appendMiddle(hint.anchor, type, size);
      corner = { x: middle.x - Math.round(size.width / 2), y: middle.y - Math.round(size.height / 2) };
      where = `${hint.kind === "for" ? "below" : hint.kind} ${cut(hint.anchor.id)}`;
    }
    const box = { ...corner, ...size };
    if (!new Rectangle(box).within(COORDINATE_LIMIT)) throw this.#outside(at, id, where, hint?.anchor.id ?? id);
    if (hint?.kind === "after") this.#push(at, hint.anchor.x + hint.anchor.width, box, id, new Set());
    if (hint?.kind === "before") this.#push(at, hint.anchor.x, box, id, new Set());
    shape.x = corner.x;
    shape.y = corner.y;
    this.#shapes.set(id, shape);
    this.#added.add(shape);
    this.#records.set(id, record);
    this.#made.set(id, at);
    this.#dirty = true;
    this.out.created.push(`${kindWords(kind)} ${cut(id)} ${quoted(name)}`);
    this.out.ids.created.push(id);
    this.#alias(op, id);
    const swept = this.#settle(at, [shape], where);
    line.text = `placed ${cut(id)} ${where}${swept ? ", further down where it was free" : ""}`;

    if (hint?.kind === "after") this.#spliceAfter(at, hint.anchor, shape);
    else if (hint?.kind === "before") this.#spliceBefore(at, hint.anchor, shape);
    else if (hint?.kind === "under") this.#link(at, "hierarchy", hint.anchor, shape);
    else if (hint?.kind === "for") this.#link(at, "assignment", hint.anchor, shape);
  }

  #connect(op: ParsedOp, at: At): void {
    const v = op.value;
    const does = "connect joins elements";
    const a = this.#element(v.source as string, at, does);
    const b = this.#element(v.target as string, at, does);
    if (a === b) throw this.#refusal("not-allowed", at, `${cut(a.id)} is not connected to itself`, [a.id]);
    const type =
      (v.type as ConnectionType | undefined) ??
      (a.type === "step" && b.type === "step" ? "sequence" : a.type !== b.type ? "assignment" : undefined);
    if (type === undefined) {
      throw this.#refusal("not-allowed", at, "two org units are not connected; an org unit is assigned to a step", [
        a.id,
        b.id,
      ]);
    }
    if (!connectionAllowed(type, a.type, b.type)) {
      const what =
        type === "assignment"
          ? `an assignment connects a step and an org unit; ${cut(a.id)} and ${cut(b.id)} are ` +
            `${a.type === "step" ? "two steps" : "two org units"}`
          : `${withArticle(type)} connects two steps; ${cut((a.type === "orgUnit" ? a : b).id)} is an org unit`;
      throw this.#refusal("not-allowed", at, what, [a.id, b.id]);
    }
    const existing = this.#existing(type, a, b);
    if (existing !== undefined) {
      if (v.ifAbsent === true) {
        this.#alias(op, existing.id);
        this.out.notes.push(
          `${cut(existing.id)} already connects ${cut(a.id)} and ${cut(b.id)} as ${withArticle(type)}; ` +
            "connect added none (ifAbsent)",
        );
        return;
      }
      throw this.#refusal(
        "not-allowed",
        at,
        `${cut(existing.source.id)} and ${cut(existing.target.id)} have ${withArticle(type)} already ` +
          `(${cut(existing.id)}); a pair takes one connection of a type`,
        [existing.id, a.id, b.id],
      );
    }
    if (type === "hierarchy" && this.#above(b, a)) {
      throw this.#refusal(
        "cycle",
        at,
        `${cut(b.id)} is above ${cut(a.id)} in the hierarchy already; a hierarchy does not run in a circle`,
        [b.id, a.id],
      );
    }
    const id = typeof v.id === "string" ? this.#explicitId(at, v.id) : undefined;
    const route = this.#link(at, type, a, b, "", id);
    this.#alias(op, route.id);
  }

  #set(op: ParsedOp, at: At): void {
    const v = op.value;
    const item = this.#item(v.id as string, at);
    if (item.kind === "connection") {
      throw this.#usage(at, `${cut(item.route.id)} is a connection; set takes an element's name, color and link`);
    }
    const s = item.shape;
    const set = (v.set ?? {}) as Record<string, string | undefined>;
    const unset = (v.unset ?? []) as string[];
    if (s.type === "orgUnit" && (set.link !== undefined || unset.includes("link"))) {
      throw this.#usage(at, "link is a step's; an org unit has none");
    }
    const record = this.#records.get(s.id)!;
    const parts: string[] = [];
    const setKeys: string[] = [];
    const removed: string[] = [];
    for (const key of ["name", "color", "link"] as const) {
      const value = set[key];
      if (value === undefined) continue;
      if (value === "") {
        if (record[key] !== undefined) {
          delete record[key];
          removed.push(key);
        }
        continue;
      }
      if (record[key] === value) continue;
      record[key] = value;
      if (key === "name") parts.push(`name ${quoted(value)}`);
      else setKeys.push(key);
    }
    for (const key of unset) {
      if (record[key] === undefined || removed.includes(key)) continue;
      delete record[key];
      removed.push(key);
    }
    if (setKeys.length > 0) parts.push(`set ${setKeys.join(", ")}`);
    if (removed.length > 0) parts.push(`removed ${removed.join(", ")}`);
    if (parts.length === 0) return;
    this.#dirty = true;
    this.out.changed.push(`${kindWords(s.type)} ${cut(s.id)}: ${parts.join("; ")}`);
    this.out.ids.changed.push(s.id);
  }

  #retype(op: ParsedOp, at: At): void {
    const item = this.#item(op.value.id as string, at);
    if (item.kind === "connection")
      throw this.#usage(at, `${cut(item.route.id)} is a connection; retype takes an element`);
    const s = item.shape;
    if (s.type === op.value.kind) return;
    throw this.#refusal(
      "kind",
      at,
      `${cut(s.id)} is ${s.type === "step" ? "a step" : "an org unit"}; a step never becomes an org unit, nor an ` +
        "org unit a step: remove it and add one of the other kind",
      [s.id],
    );
  }

  #title(op: ParsedOp): void {
    const name = op.value.name as string;
    if (this.#meta.name === name) return;
    this.#meta.name = name;
    this.#dirty = true;
    this.out.changed.push(`title ${quoted(name)}`);
  }

  #move(op: ParsedOp, at: At): void {
    const v = op.value;
    const given = STEP_HINTS.filter((h) => typeof v[h] === "string");
    if (given.length === 0) throw this.#usage(at, `move names where, with one of ${joinWords(STEP_HINTS, "or")}`);
    if (given.length > 1) throw this.#usage(at, `one placement hint at most (${joinWords(STEP_HINTS, "or")})`);
    const hint = given[0]!;
    let anchor = this.#step(v[hint] as string, at, hint);
    for (const ref of v.ids as string[]) {
      const item = this.#item(ref, at);
      if (item.kind === "connection") {
        throw this.#usage(at, `${cut(item.route.id)} is a connection; move takes steps (connect it anew instead)`);
      }
      const s = item.shape;
      if (s.type !== "step") {
        throw this.#usage(at, `${cut(s.id)} is an org unit; move takes steps, and an org unit moves with its step`);
      }
      const group = this.#group(s);
      const inGroup = new Set(group);
      if (hint === "under" && inGroup.has(anchor)) {
        throw this.#refusal(
          "cycle",
          at,
          `${anchor === s ? "" : `${cut(anchor.id)} is under ${cut(s.id)}; `}a step does not go under itself or its ` +
            "own sub-steps",
          [s.id, anchor.id],
        );
      }
      if (anchor === s) throw this.#usage(at, `${cut(s.id)} is not placed next to itself`);
      if (inGroup.has(anchor)) {
        throw this.#usage(at, `${cut(anchor.id)} moves with ${cut(s.id)} (it lies under it); name a step outside it`);
      }
      this.#moveStep(at, s, group, hint, anchor);
      if (hint === "after") anchor = s;
    }
  }

  #moveStep(at: At, s: VcShape, group: readonly VcShape[], hint: StepHint, anchor: VcShape): void {
    const has = (from: VcShape, type: ConnectionType, to: VcShape): boolean =>
      from.outgoing.some((r) => r.type === type && r.target === to);
    const already =
      hint === "after"
        ? has(anchor, "sequence", s) && `${cut(s.id)} follows ${cut(anchor.id)} already`
        : hint === "before"
          ? has(s, "sequence", anchor) && `${cut(s.id)} comes before ${cut(anchor.id)} already`
          : has(anchor, "hierarchy", s) && `${cut(s.id)} lies under ${cut(anchor.id)} already`;
    if (already !== false) {
      this.out.notes.push(`${opAt(at.op, at.verb)}: ${already}; nothing moved`);
      return;
    }
    const line = this.#slot();
    // the slot of its new place, read before anything changes: a new parent's rake without it
    const middle =
      hint === "under"
        ? appendMiddle(anchor, "hierarchy", s)
        : hint === "after"
          ? appendMiddle(anchor, "sequence", s)
          : undefined;
    const corner =
      middle !== undefined
        ? { x: middle.x - Math.round(s.width / 2), y: middle.y - Math.round(s.height / 2) }
        : { x: anchor.x, y: anchor.y + anchor.height / 2 - Math.round(s.height / 2) };
    const dx = corner.x - s.x;
    const dy = corner.y - s.y;
    const where = `${hint} ${cut(anchor.id)}`;
    const whole = boxOf(group);
    const box = { ...whole, x: whole.x + dx, y: whole.y + dy };
    if (!new Rectangle(box).within(COORDINATE_LIMIT)) throw this.#outside(at, s.id, where, anchor.id);

    // out of its chain, bridged, and under its new parents
    this.#cut(at, s);
    this.#adopt(at, s, hint === "under" ? [anchor] : this.#parentsOf(anchor), `, as ${cut(s.id)} moves`);

    const inGroup = new Set(group);
    if (hint !== "under") this.#push(at, hint === "after" ? anchor.x + anchor.width : anchor.x, box, s.id, inGroup);
    this.#spend(at, group.length, `moving ${cut(s.id)}`);
    const was = { x: s.x, y: s.y };
    for (const m of group) this.#moveBy(m, dx, dy);
    const swept = this.#settle(at, group, where);
    if (s.x === was.x && s.y === was.y) {
      // spliced in where it stands (its group moves as one): no line says it moved
      line.text = `put ${cut(s.id)} ${where}, where it was`;
    } else {
      line.text = `moved ${cut(s.id)} ${where}${swept ? ", further down where it was free" : ""}`;
      for (const m of group) if (m !== s) this.#line(`moved ${cut(m.id)} along with ${cut(s.id)}`);
    }

    if (hint === "after") this.#spliceAfter(at, anchor, s);
    else if (hint === "before") this.#spliceBefore(at, anchor, s);
  }

  #remove(op: ParsedOp, at: At): void {
    const v = op.value;
    const bridge = v.bridge === true;
    const elements: VcShape[] = [];
    const connections: VcRoute[] = [];
    for (const ref of v.ids as string[]) {
      let item: Item;
      try {
        item = this.#item(ref, at);
      } catch (e) {
        if (isEngineRefusal(e) && e.code === "not-found" && v.ifExists === true) continue;
        throw e;
      }
      if (item.kind === "element" && !elements.includes(item.shape)) elements.push(item.shape);
      if (item.kind === "connection" && !connections.includes(item.route)) connections.push(item.route);
    }
    const doomed = new Set(elements);
    for (const s of elements) {
      const kids = s.outgoing.filter((r) => r.type === "hierarchy" && !doomed.has(r.target)).map((r) => r.target);
      if (kids.length > 0) throw this.#hasSubSteps(op, at, s, kids, doomed);
    }
    // the bridges, read before anything goes and counted against the batch's cap; then the gaps the steps leave
    const steps = elements.filter((s) => s.type === "step");
    const bridges: [VcShape, VcShape, VcShape][] = [];
    if (bridge) {
      const goes = new Set(connections);
      const joined = new Map<VcShape, Set<VcShape>>();
      for (const r of steps) {
        const back = this.#walk(r, "back", doomed);
        if (back.length === 0) continue;
        const forward = this.#walk(r, "forward", doomed);
        for (const p of back) {
          for (const q of forward) {
            if (p === q || joined.get(p)?.has(q) || this.#stays(p, q, goes)) continue;
            this.#bridge(() =>
              this.#refusal(
                "no-room",
                at,
                `bridging ${cut(r.id)} would add more than ${thousands(BRIDGE_CAP)} sequences in this batch; ` +
                  `remove ${cut(r.id)} without bridge and connect the steps that need it yourself`,
                [r.id],
              ),
            );
            let to = joined.get(p);
            if (to === undefined) joined.set(p, (to = new Set()));
            to.add(q);
            bridges.push([p, q, r]);
          }
        }
      }
      // right to left: a gap closed moves nothing a gap further left is measured from
      for (const r of [...steps].sort((a, b) => b.x - a.x || byId(a, b))) this.#closeGap(at, r, doomed);
    }
    for (const s of elements) this.#drop(s);
    for (const r of connections) {
      if (this.#routes.get(r.id) === r) this.#unlink(r, `${r.type} ${cut(r.id)}: ${this.#ends(r)}`);
    }
    for (const [p, q, r] of bridges) {
      if (this.#existing("sequence", p, q) === undefined) this.#link(at, "sequence", p, q, `, bridging ${cut(r.id)}`);
    }
  }

  /** the steps before (`back`) or after `s` in its sequences, past the ones going with it */
  #walk(s: VcShape, way: "back" | "forward", doomed: ReadonlySet<VcShape>): VcShape[] {
    const out: VcShape[] = [];
    const seen = new Set<VcShape>([s]);
    const stack = [s];
    while (stack.length > 0) {
      const x = stack.pop()!;
      for (const r of way === "back" ? x.incoming : x.outgoing) {
        if (r.type !== "sequence") continue;
        const y = way === "back" ? r.source : r.target;
        if (seen.has(y)) continue;
        seen.add(y);
        if (doomed.has(y)) stack.push(y);
        else out.push(y);
      }
    }
    return out;
  }

  /** the refusal of a step removed without its sub-steps, with the remove that takes them along, where it passes */
  #hasSubSteps(
    op: ParsedOp,
    at: At,
    s: VcShape,
    kids: readonly VcShape[],
    doomed: ReadonlySet<VcShape>,
  ): EngineRefusal {
    const missing: VcShape[] = [];
    const seen = new Set<VcShape>(doomed);
    const queue = [s];
    for (let i = 0; i < queue.length; i++) {
      for (const r of queue[i]!.outgoing) {
        if (r.type !== "hierarchy" || seen.has(r.target)) continue;
        seen.add(r.target);
        missing.push(r.target);
        queue.push(r.target);
      }
    }
    const send = { ...op.value, ids: [...(op.value.ids as string[]), ...missing.map((m) => m.id)] };
    const offered =
      missing.length <= SEND_CAP &&
      missing.every((m) => whole(m.id)) &&
      (op.value.ids as string[]).every((ref) => whole(ref)) &&
      this.#passes?.(send, at.op) === true;
    return new EngineRefusal(
      "has-sub-steps",
      `${opAt(at.op, at.verb)}: ${cut(s.id)} has sub-steps (${idList(kids.map((k) => k.id))}); remove them with it` +
        `${offered ? `; send instead ${JSON.stringify(send)}` : ""}`,
      "model",
      { op: at.op, ids: [s, ...kids].slice(0, 10).map((k) => cut(k.id)), ...(offered ? { send } : {}) },
    );
  }

  /**
   * The gap a removed step leaves in its row, closed: what starts right of it
   * moves left until the first of them in its band starts where it started,
   * unless that puts an element on one that stays (a note says so)
   */
  #closeGap(at: At, r: VcShape, doomed: ReadonlySet<VcShape>): void {
    const line = r.x + r.width;
    let next = Number.POSITIVE_INFINITY;
    for (const s of this.#shapes.values()) {
      if (doomed.has(s) || s.x < line || s.y >= r.y + r.height || s.y + s.height <= r.y) continue;
      next = Math.min(next, s.x);
    }
    if (!Number.isFinite(next)) return;
    const d = next - r.x;
    const moving = [...this.#shapes.values()].filter((s) => !doomed.has(s) && s.x >= line);
    const kept = new RectIndex<VcShape>();
    for (const s of this.#shapes.values()) if (!doomed.has(s) && s.x < line) kept.add(rectOf(s), s);
    for (const s of moving) {
      const on = kept.first({ ...rectOf(s), x: s.x - d });
      if (on !== undefined) {
        this.out.notes.push(
          `${opAt(at.op, at.verb)}: the gap ${cut(r.id)} leaves stays open: closing it would put ${cut(s.id)} on ` +
            `${cut(on.value.id)}`,
        );
        return;
      }
    }
    this.#spend(at, moving.length, `closing the gap ${cut(r.id)} leaves`);
    for (const s of moving) {
      this.#moveBy(s, -d, 0);
      this.#pushed(s, "left", r.id);
    }
  }

  /** an element and its connections, gone */
  #drop(s: VcShape): void {
    this.out.removed.push(`${kindWords(s.type)} ${cut(s.id)} ${quoted(this.#nameOf(s.id) ?? "")}`);
    this.out.ids.removed.push(s.id);
    const routes = [...new Set([...s.outgoing, ...s.incoming])].sort(byId);
    this.#unlinkAll(routes.map((r) => [r, `${r.type} ${cut(r.id)}, with ${cut(s.id)}`] as const));
    this.#shapes.delete(s.id);
    this.#records.delete(s.id);
    this.#raked.delete(s);
    this.named.add(s.id);
    this.#dirty = true;
  }

  // ── the routes ──────────────────────────────────────────────────────────────

  /**
   * Every connection the batch made, every one on an element that moved and
   * every hierarchy connection of a parent whose rake changed (a child moved,
   * came or went, or the parent moved), drawn as the canvas draws it: a new
   * one from mid to mid, a moved one through the bendpoints it has.
   */
  finish(): void {
    const moved = new Set<VcShape>();
    for (const [s, from] of this.#from) {
      if (this.#shapes.get(s.id) === s && (s.x !== from.x || s.y !== from.y)) moved.add(s);
    }
    for (const s of moved) {
      this.#raked.add(s);
      for (const p of this.#parentsOf(s)) this.#raked.add(p);
      this.named.add(s.id);
    }
    if (moved.size === 0 && this.#fresh.size === 0 && this.#raked.size === 0) return;
    const where = opAt(this.#last.op, this.#last.verb);
    const pass = routing();
    for (const route of [...this.#routes.values()].sort(byId)) {
      const fresh = this.#fresh.has(route.id);
      const ends = [route.source, route.target].filter((s) => moved.has(s));
      const raked = route.type === "hierarchy" && this.#raked.has(route.source);
      if (!fresh && ends.length === 0 && !raked) continue;
      const points = settled(route, layoutConnection(route, fresh ? { waypoints: [] } : {}, pass), where, this.#words);
      if (!fresh && samePoints(points, route.waypoints)) continue;
      route.waypoints = points;
      this.#dirty = true;
      if (fresh) continue;
      this.named.add(route.id);
      this.#line(
        ends.length > 0
          ? `re-routed ${cut(route.id)}: ${ends.map((s) => cut(s.id)).join(" and ")} moved`
          : `re-routed ${cut(route.id)} with the rake under ${cut(route.source.id)}`,
      );
    }
  }

  /** the document the batch leaves: the elements at their places, the connections on their routes, every other key kept */
  toDoc(): ValueChainDocument {
    const elements = [...this.#shapes.values()].map((s) => ({
      ...this.#records.get(s.id),
      bounds: { x: s.x, y: s.y, width: s.width, height: s.height },
    }));
    const connections = [...this.#routes.values()].map((r) => ({
      ...this.#records.get(r.id),
      waypoints: r.waypoints.map((p) => ({ x: p.x, y: p.y })),
    }));
    return { ...this.#doc, meta: this.#meta, elements, connections } as unknown as ValueChainDocument;
  }
}
