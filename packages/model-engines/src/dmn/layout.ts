/**
 * The requirements diagram's layout modes (docs/local-designiq-phase-2.md, 3.5
 * and PR 11):
 *
 * - `tidy` removes shape overlaps: the shapes in reading order, each kept where
 *   it is unless it overlaps one kept before it, then moved right of that one
 *   (60 apart, in its row) until it overlaps none (kit/geometry.ts walkApart);
 *   the requirements of what moved are re-routed as dmn-js re-routes them on a
 *   move. A file without a diagram is left as it is, with a note.
 * - `redraw` lays the diagram out anew by requirement depth: the elements no
 *   other element requires in the top row, every other element one row below
 *   the lowest element that requires it (a cycle broken at its smallest id);
 *   in a row, in the order of the elements that require them, each centred over
 *   what it requires where the row leaves room; every requirement routed anew.
 *   An element keeps the size its shape has; one without a shape gets dmn-js's.
 * - `repair` moves nothing that has a place: it draws every decision, input
 *   data, knowledge source and business knowledge model without a shape (as an
 *   edit draws a new one, place.ts) and every requirement without an edge, and
 *   re-routes the requirements beside a requirement it draws. An edge or an
 *   association's edge that joins an element repair draws is routed again, so
 *   it reaches the shape the element now has. A file without a diagram, or one
 *   that draws nothing, gets a whole diagram (redraw's).
 * - `redraw` and `repair` give a requirement without an id one (dmn-js gives
 *   none on import, and an edge names its requirement by id): the safety net's
 *   place ids of the requirements (`req-<n>`) are declared, with the new ids.
 *
 * A file with a decision service is refused (`unsupported`): its shape holds
 * decisions, which none of these modes keeps inside it.
 */
import type { ToolWords } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { type Rect, SWEEP_TRIES, TIDY_MOVES, walkApart } from "../kit/geometry.ts";
import { cut } from "../kit/report.ts";
import { Drawing, sideOf, SIZES, straightRoute } from "./diagram.ts";
import { DRG_TYPES } from "./drd.ts";
import { requirementId } from "./ids.ts";
import { ends, GAP, type Pending, placeAll, Router, ROW_GAP } from "./place.ts";
import type { AssociationElement, DefinitionsElement, Moddle, ModdleElement } from "./read.ts";

/** where a laid-out diagram starts: the top row's y, the leftmost shape's x */
const TOP = 80;
const LEFT = 160;

/** the refusal of a file with a decision service */
function refuseServices(root: DefinitionsElement): void {
  if ((root.drgElement ?? []).some((el) => el.$type === "dmn:DecisionService")) {
    throw new EngineRefusal(
      "unsupported",
      "the file has a decision service, whose shape holds decisions; this version lays out no diagram with one, " +
        "so the decision modeler is where to arrange it; nothing was changed",
      "model",
    );
  }
}

/** a line's name for a shape: its element's id when the outline shows it, else what it draws */
const shapeWords = (el: ModdleElement): string =>
  DRG_TYPES[el.$type] !== undefined && el.id
    ? cut(el.id)
    : el.$type === "dmn:TextAnnotation"
      ? "a text annotation"
      : "a shape";

/** the associations of the file and the elements they join, by id */
function associations(root: DefinitionsElement): { el: AssociationElement; from?: string; to?: string }[] {
  const id = (href: string | undefined): string | undefined => (href?.startsWith("#") ? href.slice(1) : undefined);
  return (root.artifact ?? [])
    .filter((a) => a.$type === "dmn:Association")
    .map((a) => {
      const el = a as AssociationElement;
      return { el, from: id(el.sourceRef?.href), to: id(el.targetRef?.href) };
    });
}

/** the shapes of the file by the id of what they draw, the artifacts' included */
function byId(root: DefinitionsElement): Map<string, ModdleElement> {
  const out = new Map<string, ModdleElement>();
  for (const el of [...(root.drgElement ?? []), ...(root.artifact ?? [])])
    if (el.id && !out.has(el.id)) out.set(el.id, el);
  return out;
}

/** routes the associations whose ends `moved` names (every one for undefined); answers how many changed */
function routeAssociations(root: DefinitionsElement, drawing: Drawing, moved?: ReadonlySet<string>): number {
  const elements = byId(root);
  let n = 0;
  for (const a of associations(root)) {
    if (a.from === undefined || a.to === undefined || !a.el.id) continue;
    if (moved !== undefined && !moved.has(a.from) && !moved.has(a.to)) continue;
    const from = elements.get(a.from);
    const to = elements.get(a.to);
    const source = from && drawing.rectOf(from);
    const target = to && drawing.rectOf(to);
    if (!source || !target || !drawing.hasEdge(a.el)) continue;
    if (drawing.route(a.el, straightRoute(source, target, a.from === a.to))) n++;
  }
  return n;
}

const associationLine = (n: number): string[] =>
  n === 0
    ? []
    : [n === 1 ? "re-routed 1 association of a text annotation" : `re-routed ${n} associations of text annotations`];

/** what a layout mode did: its format lines and notes, and the ids the safety net reads as changed */
export interface Laid {
  readonly format: string[];
  readonly notes: string[];
  readonly ids?: { readonly created: string[]; readonly changed: string[] };
}

/**
 * Gives each requirement without an id one (`<kind>Requirement_<from>_<to>`),
 * so an edge can draw it; answers its note and ids. The model graph names such
 * a requirement by its place among the requirements (`req-<n>`), so every place
 * id is declared changed, as an edit that adds or removes one declares them
 * (apply.ts `fallbackIds`).
 */
function giveIds(router: Router, taken: Set<string>): Pick<Laid, "notes" | "ids"> {
  const created: string[] = [];
  for (const r of router.requirements) {
    if (r.el.id) continue;
    const id = requirementId(r.kind, r.from, r.to, (x) => taken.has(x));
    taken.add(id);
    r.el.id = id;
    created.push(id);
  }
  if (created.length === 0) return { notes: [] };
  return {
    notes: [
      created.length === 1
        ? "gave 1 requirement an id, so the diagram can draw it"
        : `gave ${created.length} requirements an id each, so the diagram can draw them`,
    ],
    ids: { created, changed: router.requirements.map((_, i) => `req-${i}`) },
  };
}

export function tidy(root: DefinitionsElement, moddle: Moddle, taken: Set<string>, words: ToolWords): Laid {
  refuseServices(root);
  const drawing = Drawing.of(root, moddle, taken);
  if (drawing === undefined || !drawing.drawsAny) {
    return { format: [], notes: [`the file has no diagram to tidy; ${words.layout} repair draws a diagram`] };
  }
  const items: { el: ModdleElement; rect: Rect }[] = [];
  for (const { el, rect } of drawing.shapes()) if (el !== undefined) items.push({ el, rect });
  items.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.el.id ?? "").localeCompare(b.el.id ?? ""));
  const walked = walkApart(items, {
    rectOf: (item) => item.rect,
    put: (item, r) => {
      item.rect = { ...item.rect, x: r.x, y: r.y };
    },
    move: (_item, at, hit) => ({ to: { ...at, x: Math.round(hit.rect.x + hit.rect.width + GAP) }, ways: 0 }),
    lane: (r) => String(r.y),
    stuck: (item, hit) =>
      new EngineRefusal(
        "no-room",
        `tidy: ${shapeWords(item.el)} still overlaps ${shapeWords(hit.el)} after ${TIDY_MOVES} moves right; lay the ` +
          `diagram out anew with ${words.layout} in mode redraw`,
        "model",
        { ids: [item.el, hit.el].filter((e) => DRG_TYPES[e.$type] && e.id).map((e) => cut(e.id!)) },
      ),
  });
  const format = walked.map(
    ({ item, first }) => `moved ${shapeWords(item.el)} right, off its overlap with ${shapeWords(first.el)}`,
  );
  const moved = new Set<string>();
  for (const { item } of walked) {
    drawing.place(item.el, item.rect);
    if (item.el.id) moved.add(item.el.id);
  }
  const router = new Router(root, drawing);
  // dmn-js on a move: the requirements into a moved element and into the targets of those that leave it
  const targets = new Set<string>();
  for (const id of moved) {
    targets.add(id);
    for (const r of router.from.get(id) ?? []) if (r.kind === "information") targets.add(r.to);
  }
  for (const to of [...targets].sort()) {
    for (const { r, changed } of router.routeInto(to, "all"))
      if (changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
  }
  for (const r of router.requirements) {
    if (r.kind === "information" || (!moved.has(r.from) && !moved.has(r.to))) continue;
    if (router.routeStraight(r)?.changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
  }
  format.push(...associationLine(routeAssociations(root, drawing, moved)));
  return { format, notes: [] };
}

/** the rows of a redraw: each element's depth, the elements no other requires at 0 (see the header) */
function depths(router: Router): Map<string, number> {
  const readers = new Map<string, Set<string>>();
  const required = new Map<string, Set<string>>();
  for (const id of router.elements.keys()) {
    readers.set(id, new Set());
    required.set(id, new Set());
  }
  for (const r of router.requirements) {
    if (r.from === r.to || !router.elements.has(r.to)) continue;
    readers.get(r.from)!.add(r.to);
    required.get(r.to)!.add(r.from);
  }
  const depth = new Map<string, number>();
  const waiting = new Map<string, number>();
  for (const [id, set] of readers) waiting.set(id, set.size);
  const order = [...router.elements.keys()];
  let ready = order.filter((id) => waiting.get(id) === 0);
  const left = new Set(order);
  // the ids sorted once: a cycle is broken at the first of them still left, never by sorting what is left again
  const byId = [...order].sort();
  let smallest = 0;
  while (left.size > 0) {
    if (ready.length === 0) {
      // a cycle: broken at its smallest id
      while (!left.has(byId[smallest]!)) smallest++;
      ready = [byId[smallest]!];
    }
    const next: string[] = [];
    for (const id of ready) {
      if (!left.delete(id)) continue;
      const d = depth.get(id) ?? 0;
      depth.set(id, d);
      for (const m of required.get(id)!) {
        if (!left.has(m)) continue;
        depth.set(m, Math.max(depth.get(m) ?? 0, d + 1));
        const w = waiting.get(m)! - 1;
        waiting.set(m, w);
        if (w === 0) next.push(m);
      }
    }
    ready = next;
  }
  return depth;
}

export function redraw(root: DefinitionsElement, moddle: Moddle, taken: Set<string>): Laid {
  refuseServices(root);
  const drawing = Drawing.ensure(root, moddle, taken);
  const router = new Router(root, drawing);
  const given = giveIds(router, taken);
  const depth = depths(router);
  const rows: string[][] = [];
  for (const id of router.elements.keys()) (rows[depth.get(id) ?? 0] ??= []).push(id);
  const size = (id: string): { width: number; height: number } => {
    const r = router.rect(id);
    return r ?? SIZES[router.elements.get(id)!.kind];
  };
  // the order in a row: by where the elements that require it stand in theirs
  const rank = new Map<string, number>();
  for (const [d, row] of rows.entries()) {
    if (row === undefined) continue;
    if (d > 0) {
      const key = (id: string): number => {
        const ranks = (router.from.get(id) ?? [])
          .map((r) => rank.get(r.to))
          .filter((x): x is number => x !== undefined);
        return ranks.length === 0 ? Number.POSITIVE_INFINITY : ranks.reduce((a, b) => a + b, 0) / ranks.length;
      };
      const keys = new Map(row.map((id) => [id, key(id)]));
      row.sort((a, b) => keys.get(a)! - keys.get(b)! || router.elements.get(a)!.order - router.elements.get(b)!.order);
    }
    for (const [i, id] of row.entries()) rank.set(id, (i + 0.5) / row.length);
  }
  // x bottom up: a row's elements centred over what they require, where the row leaves room
  const rects = new Map<string, Rect>();
  let y = TOP;
  const tops: number[] = [];
  const heights: number[] = [];
  for (const [d, row] of rows.entries()) {
    tops[d] = y;
    // a loop, not a spread: a row of 150,000 shapes is more arguments than one call takes
    let height = 0;
    for (const id of row ?? []) height = Math.max(height, size(id).height);
    heights[d] = height;
    y += height + ROW_GAP;
  }
  for (let d = rows.length - 1; d >= 0; d--) {
    let right = Number.NEGATIVE_INFINITY;
    for (const id of rows[d] ?? []) {
      const { width, height } = size(id);
      const below = (router.into.get(id) ?? [])
        .map((r) => rects.get(r.from))
        .filter((r): r is Rect => r !== undefined && r.y > tops[d]!);
      const desired =
        below.length === 0 ? undefined : below.reduce((a, r) => a + r.x + r.width / 2, 0) / below.length - width / 2;
      const x = Number.isFinite(right)
        ? Math.max(Math.round(desired ?? -Infinity), right + GAP)
        : Math.round(desired ?? 0);
      rects.set(id, { x, y: tops[d]! + Math.floor((heights[d]! - height) / 2), width, height });
      right = x + width;
    }
  }
  let leftmost = Number.POSITIVE_INFINITY;
  for (const r of rects.values()) leftmost = Math.min(leftmost, r.x);
  const shift = LEFT - leftmost;
  const format: string[] = [];
  for (const [d, row] of rows.entries()) {
    for (const id of row ?? []) {
      const r = rects.get(id)!;
      const el = router.elements.get(id)!.el;
      const had = drawing.rectOf(el) !== undefined;
      if (drawing.place(el, { ...r, x: r.x + shift }))
        format.push(`${had ? "redrew" : "drew"} ${cut(id)} in row ${d + 1}`);
    }
  }
  // what else the diagram draws (text annotations): a row below the diagram
  let bottom = TOP;
  for (const r of rects.values()) bottom = Math.max(bottom, r.y + r.height);
  let x = LEFT;
  const others: { el: ModdleElement; rect: Rect }[] = [];
  for (const { el, rect } of drawing.shapes())
    if (el !== undefined && !router.elements.has(el.id ?? "")) others.push({ el, rect });
  bottom += ROW_GAP;
  for (const o of others) {
    if (drawing.place(o.el, { ...o.rect, x, y: bottom })) format.push(`redrew ${shapeWords(o.el)} below the diagram`);
    x += o.rect.width + GAP;
  }
  for (const to of router.elements.keys()) {
    for (const { r, drawn, changed } of router.routeInto(to, "all")) {
      if (drawn) format.push(`drew requirement ${ends(r.from, r.to)}`);
      else if (changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
    }
  }
  for (const r of router.requirements) {
    if (r.kind === "information") continue;
    const routed = router.routeStraight(r);
    if (routed?.drawn) format.push(`drew requirement ${ends(r.from, r.to)}`);
    else if (routed?.changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
  }
  format.push(...associationLine(routeAssociations(root, drawing)));
  return { format, ...given };
}

export function repair(root: DefinitionsElement, moddle: Moddle, taken: Set<string>, words: ToolWords): Laid {
  refuseServices(root);
  const drawing = Drawing.of(root, moddle, taken);
  if (drawing === undefined || !drawing.drawsAny) return redraw(root, moddle, taken);
  const router = new Router(root, drawing);
  const given = giveIds(router, taken);
  const pending: Pending[] = [];
  for (const [id, { el, kind }] of router.elements)
    if (drawing.rectOf(el) === undefined) pending.push({ el, id, kind });
  const format = placeAll(
    router,
    pending,
    (p, where, anchor) =>
      new EngineRefusal(
        "no-room",
        `repair: no free place for ${cut(p.id)} ${where} within ${SWEEP_TRIES} slots; lay the diagram out anew with ` +
          `${words.layout} in mode redraw`,
        "model",
        { ids: [cut(p.id), ...(anchor !== undefined ? [cut(anchor)] : [])] },
      ),
  );
  // every requirement without an edge, and every one that joins an element repair drew: its edge, if it has one,
  // ends where that element was not
  const drew = new Set(pending.map((p) => p.id));
  const sides = new Map<string, Set<string> | "all">();
  for (const r of router.requirements) {
    if (!r.el.id || (drawing.hasEdge(r.el) && !drew.has(r.from) && !drew.has(r.to))) continue;
    const source = router.rect(r.from);
    const target = router.rect(r.to);
    if (source === undefined || target === undefined) continue;
    if (r.kind !== "information" || r.from === r.to) {
      const routed = router.routeStraight(r);
      if (routed?.drawn) format.push(`drew requirement ${ends(r.from, r.to)}`);
      else if (routed?.changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
      continue;
    }
    // into an element repair drew: every side of it; else the side the source lies on
    const set = sides.get(r.to);
    if (drew.has(r.to)) sides.set(r.to, "all");
    else if (set === undefined) sides.set(r.to, new Set([sideOf(source, target)]));
    else if (set !== "all") set.add(sideOf(source, target));
  }
  for (const [to, set] of sides) {
    for (const { r, drawn, changed } of router.routeInto(to, set)) {
      if (drawn) format.push(`drew requirement ${ends(r.from, r.to)}`);
      else if (changed) format.push(`re-routed requirement ${ends(r.from, r.to)}`);
    }
  }
  format.push(...associationLine(routeAssociations(root, drawing, drew)));
  return { format, ...given };
}
