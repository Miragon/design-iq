/**
 * Where the requirements diagram draws what a batch adds (docs/local-designiq-phase-2.md,
 * 3.5 and PR 11), and the routes of the requirements a batch adds or removes.
 *
 * - A new element is drawn in the row below its first reader (the first element
 *   of the file that requires it); `near` names the element instead, and the
 *   row is above it where the new element requires it. Without either, an
 *   element it requires anchors it (the row above), else it goes into the top
 *   row, right of what is there. A row below an anchor is the row of the
 *   anchor's drawn elements of the new one's kind below it, else 80 below the
 *   anchor; above, likewise.
 * - The slot starts centred on the anchor, then a sideways search in steps of
 *   the element's width plus 60, right and left in turn, SWEEP_TRIES slots at
 *   most, each at least 20 off every shape; none free is `no-room`. Nothing
 *   else moves.
 * - The requirements into a decision are routed as dmn-js routes them on a
 *   connection's create and delete (diagram.ts): each one added or removed
 *   re-routes the information requirements into its target from the same side,
 *   every other requirement is a straight line. A route of a requirement the
 *   batch did not add that changes is named in `format`.
 *
 * A file without a diagram gets no shapes and no edges from an edit (a partial
 * diagram would make every element without a shape a `dmn/di` ERROR), and a
 * note that names the layout mode that draws one. So does a file whose diagram
 * draws none of its elements, which the validator reads as one without DMNDI
 * (tidy and repair read it so too); one whose elements the batch removed all
 * has none left for a shape to leave out.
 */
import type { ToolWords } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { type Rect, RectIndex, SWEEP_TRIES } from "../kit/geometry.ts";
import type { Point } from "../kit/manhattan.ts";
import { cut, opAt } from "../kit/report.ts";
import { Drawing, informationRoutes, sideOf, SIZES, straightRoute } from "./diagram.ts";
import { DRG_TYPES, type DrgKind, type Requirement, type RequirementKind, requirementsOf } from "./drd.ts";
import type { DefinitionsElement, Moddle, ModdleElement } from "./read.ts";

/** the gap between two shapes of a row, and between a row and the next */
export const GAP = 60;
export const ROW_GAP = 80;
/** how far a new shape keeps off every other */
const MARGIN = 20;

/** how a line names a requirement: by its ends */
export const ends = (from: string, to: string): string => `${cut(from)} -> ${cut(to)}`;

/**
 * The file's DRG elements and requirements after the batch, by id, and the
 * diagram that draws them: what placement and routing read.
 */
export class Router {
  readonly drawing: Drawing;
  readonly elements = new Map<string, { el: ModdleElement; kind: DrgKind; order: number }>();
  readonly requirements: Requirement[];
  /** the requirements into an element, by its id */
  readonly into = new Map<string, Requirement[]>();
  /** the requirements from an element, by its id */
  readonly from = new Map<string, Requirement[]>();
  /** each requirement by its element */
  readonly byElement = new Map<ModdleElement, Requirement>();

  constructor(root: DefinitionsElement, drawing: Drawing) {
    this.drawing = drawing;
    for (const [order, el] of (root.drgElement ?? []).entries()) {
      const kind = DRG_TYPES[el.$type];
      if (kind !== undefined && el.id && !this.elements.has(el.id)) this.elements.set(el.id, { el, kind, order });
    }
    this.requirements = requirementsOf(root).filter((r) => this.elements.has(r.from));
    for (const r of this.requirements) {
      this.byElement.set(r.el, r);
      let into = this.into.get(r.to);
      if (into === undefined) this.into.set(r.to, (into = []));
      into.push(r);
      let out = this.from.get(r.from);
      if (out === undefined) this.from.set(r.from, (out = []));
      out.push(r);
    }
  }

  /** the box of the element `id`'s shape */
  rect(id: string): Rect | undefined {
    const e = this.elements.get(id);
    return e === undefined ? undefined : this.drawing.rectOf(e.el);
  }

  /**
   * Routes the information requirements into `to` whose source lies on one of
   * `sides` of it (every side for "all"); answers each requirement routed, and
   * whether its edge is new or its route changed.
   */
  routeInto(to: string, sides: ReadonlySet<string> | "all"): { r: Requirement; drawn: boolean; changed: boolean }[] {
    const target = this.rect(to);
    if (target === undefined) return [];
    const groups = new Map<string, { key: Requirement; source: Rect }[]>();
    const out: { r: Requirement; drawn: boolean; changed: boolean }[] = [];
    for (const r of this.into.get(to) ?? []) {
      if (r.kind !== "information" || !r.el.id) continue;
      const source = this.rect(r.from);
      if (source === undefined) continue;
      if (r.from === r.to) {
        if (sides === "all" || !this.drawing.hasEdge(r.el))
          out.push(this.#draw(r, straightRoute(source, target, true)));
        continue;
      }
      const side = sideOf(source, target);
      if (sides !== "all" && !sides.has(side)) continue;
      let group = groups.get(side);
      if (group === undefined) groups.set(side, (group = []));
      group.push({ key: r, source });
    }
    for (const [side, group] of groups) {
      for (const [r, points] of informationRoutes(target, group, side)) out.push(this.#draw(r, points));
    }
    return out;
  }

  /** routes a knowledge or an authority requirement (or any requirement to itself): a straight line */
  routeStraight(r: Requirement): { r: Requirement; drawn: boolean; changed: boolean } | undefined {
    const source = this.rect(r.from);
    const target = this.rect(r.to);
    if (source === undefined || target === undefined || !r.el.id) return undefined;
    return this.#draw(r, straightRoute(source, target, r.from === r.to));
  }

  #draw(r: Requirement, points: readonly Point[]): { r: Requirement; drawn: boolean; changed: boolean } {
    const had = this.drawing.hasEdge(r.el);
    const changed = this.drawing.route(r.el, points);
    return { r, drawn: !had, changed: had && changed };
  }
}

/** an element that has no shape yet: one a batch added, or one repair draws */
export interface Pending {
  readonly el: ModdleElement;
  readonly id: string;
  readonly kind: DrgKind;
  /** the element `near` named */
  readonly near?: string;
  /** the op that added it: a refusal names it */
  readonly op?: { readonly index: number; readonly verb: string };
}

/** where a pending element is drawn from: an anchor and the side of it, or the top row */
interface Anchor {
  readonly id: string;
  readonly side: "below" | "above";
}

/** a min-heap of numbers: the pending elements to draw, by their place in the batch */
class Queue {
  readonly #items: number[] = [];

  get size(): number {
    return this.#items.length;
  }

  push(n: number): void {
    const a = this.#items;
    let i = a.push(n) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent]! <= n) break;
      a[i] = a[parent]!;
      i = parent;
    }
    a[i] = n;
  }

  pop(): number | undefined {
    const a = this.#items;
    const first = a[0];
    const last = a.pop();
    if (last === undefined || a.length === 0) return first;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= a.length) break;
      const c = l + 1 < a.length && a[l + 1]! < a[l]! ? l + 1 : l;
      if (a[c]! >= last) break;
      a[i] = a[c]!;
      i = c;
    }
    a[i] = last;
    return first;
  }
}

/**
 * Draws every pending element (see the header) in rounds: each round in the
 * order given, an element whose first anchor is drawn when its turn comes,
 * the others in a later round. Where a round draws nothing (every one waits for
 * another), the first that no waiting element reads goes first, at its first
 * drawn anchor. Each element is looked at when its anchor is drawn, never
 * again for every other one drawn (a queue of the waiting ones), so a diagram
 * repair draws whole near the size cap takes one pass. Answers the format
 * lines; `refusal` words the no-room of an element.
 */
export function placeAll(
  router: Router,
  pending: readonly Pending[],
  refusal: (p: Pending, where: string, anchor: string | undefined) => EngineRefusal,
): string[] {
  const format: string[] = [];
  const obstacles = new RectIndex<string>();
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  for (const { el, rect } of router.drawing.shapes()) {
    obstacles.add(rect, el?.id ?? "");
    if (el !== undefined && DRG_TYPES[el.$type] !== undefined) top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
  }
  const waiting = new Set(pending.map((p) => p.id));
  const drawn = (id: string): boolean => !waiting.has(id) && router.rect(id) !== undefined;
  const requires = (a: string, b: string): boolean => (router.into.get(a) ?? []).some((r) => r.from === b);
  // the anchors each pending element may take, in order: near, its first reader, the first element it requires;
  // each one waits or has a shape, so the list holds while the pass draws
  const anchors = pending.map((p): Anchor[] => {
    const out: Anchor[] = [];
    if (p.near !== undefined) {
      out.push({ id: p.near, side: requires(p.id, p.near) && !requires(p.near, p.id) ? "above" : "below" });
    }
    const reader = (router.from.get(p.id) ?? []).find((r) => r.to !== p.id)?.to;
    if (reader !== undefined) out.push({ id: reader, side: "below" });
    const required = (router.into.get(p.id) ?? []).find((r) => r.from !== p.id)?.from;
    if (required !== undefined) out.push({ id: required, side: "above" });
    return out.filter((a) => waiting.has(a.id) || router.rect(a.id) !== undefined);
  });
  const place = (p: Pending, anchor: Anchor | undefined): void => {
    const size = SIZES[p.kind];
    let found: { rect: Rect; swept: boolean } | undefined;
    let where: string;
    if (anchor === undefined) {
      where = "in the top row";
      const y = Number.isFinite(top) ? top : 80;
      const x = Number.isFinite(right) ? right + GAP : 160;
      for (let i = 0; i < SWEEP_TRIES && found === undefined; i++) {
        const rect = { x: x + i * (size.width + GAP), y, ...size };
        if (obstacles.first(rect, MARGIN) === undefined) found = { rect, swept: i > 0 };
      }
    } else {
      where = `${anchor.side} ${cut(anchor.id)}`;
      const a = router.rect(anchor.id)!;
      const below = anchor.side === "below";
      // the row: the first element of the new one's kind drawn on that side of the anchor, among its kin
      let row: Rect | undefined;
      for (const r of (below ? router.into.get(anchor.id) : router.from.get(anchor.id)) ?? []) {
        const id = below ? r.from : r.to;
        if (id === p.id || router.elements.get(id)?.kind !== p.kind || !drawn(id)) continue;
        const rect = router.rect(id)!;
        if (below ? rect.y >= a.y + a.height : rect.y + rect.height <= a.y) {
          row = rect;
          break;
        }
      }
      const y = row?.y ?? (below ? a.y + a.height + ROW_GAP : a.y - ROW_GAP - size.height);
      const x0 = Math.round(a.x + a.width / 2 - size.width / 2);
      for (let i = 0; i < SWEEP_TRIES && found === undefined; i++) {
        const step = Math.ceil(i / 2) * (i % 2 === 1 ? 1 : -1);
        const rect = { x: x0 + step * (size.width + GAP), y, ...size };
        if (obstacles.first(rect, MARGIN) === undefined) found = { rect, swept: i > 0 };
      }
    }
    if (found === undefined) throw refusal(p, where, anchor?.id);
    router.drawing.place(p.el, found.rect);
    obstacles.add(found.rect, p.id);
    top = Math.min(top, found.rect.y);
    right = Math.max(right, found.rect.x + found.rect.width);
    waiting.delete(p.id);
    format.push(`drew ${cut(p.id)} ${where}${found.swept ? ", further along where it was free" : ""}`);
  };

  const index = new Map(pending.map((p, i) => [p.id, i]));
  const done = pending.map(() => false);
  let left = pending.length;
  /** the pending elements that wait for an element to be drawn, by its id: each on its first anchor */
  const waiters = new Map<string, number[]>();
  /** how many requirements lead from each pending element to another that waits: its waiting readers */
  const readers = pending.map(
    (p) => (router.from.get(p.id) ?? []).filter((r) => r.to !== p.id && waiting.has(r.to)).length,
  );
  /** the pending elements no waiting element reads: the first of them goes first where every one waits */
  const unread = new Queue();
  for (const [i, n] of readers.entries()) if (n === 0) unread.push(i);
  /** this round's elements to draw, and the next round's: those whose anchor is drawn after their turn */
  let round = new Queue();
  let later = new Queue();
  for (const [i, list] of anchors.entries()) {
    const first = list[0];
    if (first === undefined || drawn(first.id)) {
      round.push(i);
      continue;
    }
    let wait = waiters.get(first.id);
    if (wait === undefined) waiters.set(first.id, (wait = []));
    wait.push(i);
  }
  /** draws element `i` at `anchor` on the turn `turn` of its round (-1: before the round's first) */
  const draw = (i: number, anchor: Anchor | undefined, turn: number): void => {
    const p = pending[i]!;
    place(p, anchor);
    done[i] = true;
    left--;
    for (const r of router.into.get(p.id) ?? []) {
      const j = r.from === p.id ? undefined : index.get(r.from);
      if (j !== undefined && !done[j] && --readers[j]! === 0) unread.push(j);
    }
    for (const w of waiters.get(p.id) ?? []) if (!done[w]) (w > turn ? round : later).push(w);
    waiters.delete(p.id);
  };
  let lowest = 0;
  while (left > 0) {
    const i = round.pop();
    if (i !== undefined) {
      if (!done[i]) draw(i, anchors[i]![0], i);
      continue;
    }
    if (later.size > 0) {
      [round, later] = [later, round];
      continue;
    }
    // every one waits for another: the first that no waiting element reads goes first, at its first drawn anchor
    let first = unread.pop();
    while (first !== undefined && done[first]) first = unread.pop();
    if (first === undefined) {
      while (done[lowest]) lowest++;
      first = lowest;
    }
    draw(
      first,
      anchors[first]!.find((a) => drawn(a.id)),
      -1,
    );
  }
  return format;
}

/** a requirement a batch added or removed: its element and its two ends as they were */
export interface Link {
  readonly el: ModdleElement;
  readonly kind: RequirementKind;
  readonly source: ModdleElement;
  readonly target: ModdleElement;
}

/** what a batch changed of the requirements diagram, for the drawing pass */
export interface DrdChanges {
  readonly added: Pending[];
  readonly linked: Link[];
  readonly unlinked: Link[];
  /** removed elements, requirements and associations whose shapes and edges go */
  readonly erased: ModdleElement[];
}

/**
 * The drawing pass of an edit (see the header): erases what the batch removed,
 * draws what it added, routes the requirements it added and re-routes the ones
 * beside those it added or removed. Answers the format lines and notes.
 */
export function drawChanges(
  root: DefinitionsElement,
  moddle: Moddle,
  taken: Set<string>,
  changes: DrdChanges,
  words: ToolWords,
): { format: string[]; notes: string[] } {
  const drawing = Drawing.of(root, moddle, taken);
  const added = new Set(changes.added.map((p) => p.el));
  const older = (root.drgElement ?? []).some((el) => DRG_TYPES[el.$type] !== undefined && !added.has(el));
  if (drawing === undefined || (!drawing.drawsAny && older)) {
    const drew = changes.added.length + changes.linked.length > 0;
    return {
      format: [],
      notes: drew ? [`the file has no diagram, so nothing new is drawn; ${words.layout} repair draws a diagram`] : [],
    };
  }
  const release = (id: string | undefined): void => {
    if (id) taken.delete(id);
  };
  // the side of each removed requirement, from its ends as they were drawn: the requirements beside it are re-routed
  const sides = new Map<string, Set<string>>();
  for (const l of changes.unlinked) {
    const source = drawing.rectOf(l.source);
    const target = drawing.rectOf(l.target);
    if (l.kind !== "information" || source === undefined || target === undefined || !l.target.id) continue;
    let set = sides.get(l.target.id);
    if (set === undefined) sides.set(l.target.id, (set = new Set()));
    set.add(sideOf(source, target));
  }
  drawing.erase([...changes.erased, ...changes.unlinked.map((l) => l.el)], release);
  const router = new Router(root, drawing);
  const format = placeAll(router, changes.added, (p, where, anchor) => {
    const op = p.op ?? { index: 0, verb: "add" };
    return new EngineRefusal(
      "no-room",
      `${opAt(op.index, op.verb)}: no free place for ${cut(p.id)} ${where} within ${SWEEP_TRIES} slots; name ` +
        `another element in near, or make room with ${words.layout} tidy or redraw first`,
      "model",
      { op: op.index, ids: [cut(p.id), ...(anchor !== undefined ? [cut(anchor)] : [])] },
    );
  });
  const notes: string[] = [];
  const linked = new Set(changes.linked.map((l) => l.el));
  for (const l of changes.linked) {
    const r = router.byElement.get(l.el);
    if (r === undefined) continue;
    const missing = [r.from, r.to].find((id) => router.rect(id) === undefined);
    if (missing !== undefined) {
      notes.push(
        `requirement ${ends(r.from, r.to)} is not drawn: ${cut(missing)} has no shape; ${words.layout} repair draws both`,
      );
      continue;
    }
    if (r.kind !== "information" || r.from === r.to) {
      router.routeStraight(r);
      continue;
    }
    let set = sides.get(r.to);
    if (set === undefined) sides.set(r.to, (set = new Set()));
    set.add(sideOf(router.rect(r.from)!, router.rect(r.to)!));
  }
  for (const [to, set] of sides) {
    for (const { r, changed } of router.routeInto(to, set)) {
      if (changed && !linked.has(r.el)) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
    }
  }
  return { format, notes };
}
