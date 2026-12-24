/**
 * Where the Context Map engine puts a context (docs/local-designiq-phase-2.md,
 * 3.5 and 4.1): after the batch's model ops, one deterministic placement pass in
 * op order, each context on a slot of slots.ts. A context with a hint goes the gap
 * (GAP) to that side of its neighbour, on its centre line; one without goes right
 * of its upstream (or its partner), the way the modeler's autoPlace appends, or
 * around it where another side has the better slot, else into the grid a CML import
 * lays out (3 columns, 320 by 220). A new context's slot sweeps on by 30 (up for
 * `above`, down otherwise) to one off every relationship's line, as long as it
 * still faces the neighbour; where there is none it takes the slot at GAP, whatever
 * line runs there, then the one at CLOSE, then the first free one a sweep comes to
 * from there. `near` takes the best of the four sides (right, below, left, above).
 * A hint that finds no room in SWEEP_TRIES slots, or none inside the schema model's
 * bounds, is `no-room`; a line in the way or the wider gap never is (withRoom). A
 * move never sweeps: past what lies next to the neighbour, the context would stand
 * next to that instead, so a slot taken at GAP and at CLOSE is `no-room`, naming
 * what lies there (`near`: no side free as it is). The contexts of one move line
 * up, each next to the one before (apply.ts), and none keeps clear of where a later
 * one still stands. A moved context that stands where its hint puts it changes
 * nothing and gets no line. Nothing else moves: relationships store no geometry.
 *
 * And the two layout modes: `tidy` pushes overlapping contexts apart to the
 * right, in reading order, at most 50 moves a context, by GAP off a context it is
 * related to and by CLOSE off any other; `redraw` lays the map out
 * anew in layers by upstream depth, left to right, partners in one layer. Every
 * context that moved is named in a format line, in words and ids cut as the
 * outline cuts them, never a number of the file; so is one whose position or
 * size the write rounds (the format keeps two decimals).
 */
import { isSymmetricPattern } from "@miragon/context-maps-schema-model";

import { EngineRefusal, isEngineRefusal, type ToolWords } from "../core/contract.ts";
import { NEAR, type Rect, Rectangle, SIDE_WORDS, TIDY_MOVES, walkApart } from "../kit/geometry.ts";
import { cut, idList, opAt, whole } from "../kit/report.ts";
import type { BoundedContext, CmDocument } from "./draft.ts";
import { Scene } from "./lines.ts";
import type { Hint } from "./ops.ts";
import { BOUND, CLOSE, type Found, GAP, GRID, GridCells, NeighbourSlots } from "./slots.ts";

/** a new context's size: every subdomain type's default */
export const CONTEXT_SIZE = { width: 200, height: 110 } as const;

/** a request of the placement pass: a new context to place, or one to move */
export interface PlaceRequest {
  readonly id: string;
  readonly op: number;
  readonly verb: "add" | "move";
  readonly hint?: { readonly kind: Hint; readonly anchor: string };
  /** the op skeleton a no-room refusal offers with another side; none where no op of one context would do */
  readonly skeleton?: Record<string, unknown>;
}

/** what a line adds for a slot a sweep moved on to */
const along = (found: Found): string => (found.swept ? ", further along where it was free" : "");

/** how many ids a refusal names of what lies in a slot before it counts the rest */
const FEW = 3;

const rectOf = (c: BoundedContext): Rect => ({ x: c.position.x, y: c.position.y, ...c.size });

/** no free place on the whole map inside its bounds for a context of a request */
const noRoomOnMap = (c: BoundedContext, request: PlaceRequest | undefined): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    `${request ? `${opAt(request.op, request.verb)}: ` : ""}no room for ${cut(c.id)} inside the map's bounds; ` +
      "remove or move a context first",
    "model",
    { ...(request ? { op: request.op } : {}), ids: [cut(c.id)] },
  );

/**
 * Runs `lay` with the gap that has room for a relationship's marks, and where that
 * is `no-room` once more from where the contexts stood, by the rule that looks at
 * the contexts alone, at the gap of CLOSE. So neither the wider gap nor a line ever
 * refuses a batch or a tidy, not even through where it puts the contexts before the
 * one without room, and what is refused is refused by that rule.
 */
function withRoom(doc: CmDocument, lay: (wide: boolean) => string[]): string[] {
  const stood = doc.contexts.map((c) => c.position);
  try {
    return lay(true);
  } catch (e) {
    if (!isEngineRefusal(e) || e.code !== "no-room") throw e;
  }
  for (const [i, c] of doc.contexts.entries()) c.position = stood[i]!;
  return lay(false);
}

/**
 * The placement pass: every request in op order, a new context's anchor placed
 * before it where the anchor is new too. `fresh`: the contexts the batch added,
 * which have no place until the pass gives them one. Answers the format lines.
 */
export const placeAll = (doc: CmDocument, requests: readonly PlaceRequest[], fresh: ReadonlySet<string>): string[] =>
  withRoom(doc, (wide) => placementPass(doc, requests, fresh, wide));

function placementPass(
  doc: CmDocument,
  requests: readonly PlaceRequest[],
  fresh: ReadonlySet<string>,
  wide: boolean,
): string[] {
  const byId = new Map(doc.contexts.map((c) => [c.id, c]));
  const unplaced = new Set([...fresh].filter((id) => byId.has(id)));
  const inProgress = new Set<string>();
  const format: string[] = [];
  const pending = new Map(requests.filter((r) => r.verb === "add").map((r) => [r.id, r]));

  /**
   * The contexts still waiting for their move: nothing keeps clear of where they and their lines are, since they are
   * gone from there when the batch is done. So a move looks only at what stays and at the contexts moved before it, and
   * the same move sent again finds every context where it puts it. A batch that later moves the neighbour an earlier
   * move named says no such thing: the earlier one goes by where that neighbour stood.
   */
  const waiting = new Set(
    requests.filter((r) => wide && r.verb === "move" && byId.has(r.hint!.anchor)).map((r) => r.id),
  );
  /** the contexts that have a place, and the map's relationships */
  const boxes = new Map(
    doc.contexts.filter((c) => !unplaced.has(c.id) && !waiting.has(c.id)).map((c) => [c.id, rectOf(c)]),
  );
  const scene = new Scene(boxes, wide ? doc.relationships : undefined);

  const put = (c: BoundedContext, rect: Rect): void => {
    c.position = { x: rect.x, y: rect.y };
    unplaced.delete(c.id);
    scene.place(c.id, rectOf(c));
  };

  /** a new context's default place: next to its upstream or partner, else the grid; a hint of the other wins */
  const placeDefault = (c: BoundedContext, request: PlaceRequest | undefined): void => {
    for (const anchor of defaultAnchors(doc, c.id)) {
      const a = byId.get(anchor);
      if (a === undefined) continue;
      if (unplaced.has(anchor)) {
        // a new anchor that names this context in its own hint goes next to it: its hint wins over this default
        if (inProgress.has(anchor) || pending.get(anchor)?.hint?.anchor === c.id) continue;
        place(anchor);
      }
      const slots = new NeighbourSlots(scene, c, { id: anchor, rect: rectOf(a) }, "add");
      const found = slots.byDefault();
      if (found) {
        put(c, found.rect);
        format.push(`placed ${cut(c.id)} ${SIDE_WORDS[found.side]} ${cut(anchor)}${along(found)}`);
        return;
      }
    }
    const cell = new GridCells(scene, c).next();
    if (cell === undefined) throw noRoomOnMap(c, request);
    put(c, cell);
    format.push(`placed ${cut(c.id)} in the next free cell of the map's grid`);
  };

  /** a request with a hint: next to its anchor, a new context swept until free, else no-room */
  const placeHinted = (request: PlaceRequest, c: BoundedContext): void => {
    const { kind, anchor } = request.hint!;
    const a = byId.get(anchor);
    if (a === undefined) {
      // a later op removed the anchor: a new context goes where it would without a hint, a moved one stays
      if (request.verb === "add") placeDefault(c, request);
      return;
    }
    if (unplaced.has(anchor) && !inProgress.has(anchor)) place(anchor);
    if (unplaced.has(anchor)) {
      // the anchor waits on this context: it has no place yet to be next to
      const cell = new GridCells(scene, c).next();
      if (cell === undefined) throw noRoomOnMap(c, request);
      put(c, cell);
      format.push(`placed ${cut(c.id)} in the next free cell of the map's grid; ${cut(anchor)} had no place yet`);
      return;
    }
    const slots = new NeighbourSlots(scene, c, { id: anchor, rect: rectOf(a) }, request.verb);
    const found = kind === "near" ? slots.near() : slots.on(kind);
    if (found === undefined) {
      const side = kind === "near" ? undefined : kind;
      // another side with room, for a hint that named one side
      const other = side === undefined ? undefined : NEAR.find((s) => s !== side && slots.on(s) !== undefined);
      // the op to send instead names the anchor and the moved context: only ids a line shows whole
      const sendable = whole(anchor) && (request.verb === "add" || whole(c.id));
      const send = other && sendable && request.skeleton ? { ...request.skeleton, [other]: anchor } : undefined;
      const taken = side === undefined ? [] : slots.taken(side);
      if (side !== undefined && taken.length > 0) {
        // a move: what lies next to the neighbour would still lie between the two past it
        const them = taken.length === 1 ? "it" : "them";
        throw new EngineRefusal(
          "no-room",
          `${opAt(request.op, request.verb)}: ${idList(taken, FEW, "and")} ${taken.length === 1 ? "lies" : "lie"} ` +
            `${SIDE_WORDS[side]} ${cut(anchor)}, where ${cut(c.id)} would go; ` +
            (send ? `send instead ${JSON.stringify(send)}` : `name another neighbour, or move ${them} first`),
          "model",
          {
            op: request.op,
            ids: [c.id, anchor, ...taken.slice(0, FEW)].map((id) => cut(id)),
            ...(send ? { send } : {}),
          },
        );
      }
      throw new EngineRefusal(
        "no-room",
        `${opAt(request.op, request.verb)}: no room ${side === undefined ? "near" : SIDE_WORDS[side]} ${cut(anchor)}; ` +
          (send ? `send instead ${JSON.stringify(send)}` : "move a neighbour first, or name another one"),
        "model",
        { op: request.op, ids: [cut(anchor)], ...(send ? { send } : {}) },
      );
    }
    const stands = found.rect.x === c.position.x && found.rect.y === c.position.y;
    put(c, found.rect);
    // a moved context that stands there already: nothing changes, and nothing is said
    if (request.verb === "move" && stands) return;
    const where =
      kind === "near" ? `near ${cut(anchor)}, ${SIDE_WORDS[found.side]} it` : `${SIDE_WORDS[kind]} ${cut(anchor)}`;
    const verb = request.verb === "add" ? "placed" : "moved";
    format.push(`${verb} ${cut(c.id)} ${where}${along(found)}`);
  };

  function place(id: string, request = pending.get(id)): void {
    const c = byId.get(id);
    if (c === undefined) return;
    if (request?.verb === "add" && !unplaced.has(id)) return;
    inProgress.add(id);
    try {
      if (request?.hint) placeHinted(request, c);
      else placeDefault(c, request);
    } finally {
      inProgress.delete(id);
    }
  }

  for (const request of requests) {
    if (request.verb === "move") {
      const c = byId.get(request.id);
      if (c !== undefined && !unplaced.has(request.id)) placeHinted(request, c);
      else if (c !== undefined) place(request.id, request);
    } else {
      place(request.id, request);
    }
  }
  // a context the batch added with no request of its own (none today), placed by default
  for (const id of [...unplaced]) place(id);
  return format;
}

/** the contexts a new context goes next to by default: its upstreams, then its symmetric partners, by relationship id */
function defaultAnchors(doc: CmDocument, id: string): string[] {
  const rels = [...doc.relationships].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const upstreams = rels
    .filter((r) => !isSymmetricPattern(r.pattern) && r.to === id && r.from !== id)
    .map((r) => r.from);
  const partners = rels
    .filter((r) => isSymmetricPattern(r.pattern) && (r.from === id || r.to === id) && r.from !== r.to)
    .map((r) => (r.from === id ? r.to : r.from));
  return [...new Set([...upstreams, ...partners])];
}

const byReadingOrder = (a: BoundedContext, b: BoundedContext): number =>
  a.position.x - b.position.x || a.position.y - b.position.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** the contexts each one has a relationship with */
function relatedTo(doc: CmDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const related = new Map(doc.contexts.map((c) => [c.id, new Set<string>()]));
  for (const { from, to } of doc.relationships) {
    related.get(from)?.add(to);
    related.get(to)?.add(from);
  }
  return related;
}

/**
 * tidy: in reading order, a context that overlaps one already kept goes right
 * past it until it overlaps none, on the kit's walk (walkApart): by GAP off one it
 * is related to, since the two then stand next to each other and the line between
 * them needs the same room for its letters and chips, else by CLOSE, so that it
 * runs into no more of its row than it has to. A context the walk takes along to
 * where another ended leaves that one by the gap of the two, so the gaps differ
 * within a pile and none is left overlapping. At most TIDY_MOVES moves a context
 * (3.5's bound on a sweep), and a pile is taken apart in one step a context. One
 * that still overlaps after them, or would go past the map's bounds, with CLOSE
 * for every gap too (withRoom), is `no-room`, and the caller moves it with an op
 * first (`words`: the host's tools). One still overlapping after its moves sits in
 * a pile too tight for tidy: its refusal offers redraw too, which lays such a map
 * out in one call.
 */
export function tidy(doc: CmDocument, words: ToolWords): string[] {
  const related = relatedTo(doc);
  return withRoom(doc, (wide) =>
    tidyWalk(doc, words, (c, hit) => (wide && related.get(c.id)!.has(hit.id) ? GAP : CLOSE)),
  );
}

function tidyWalk(
  doc: CmDocument,
  words: ToolWords,
  gap: (c: BoundedContext, hit: BoundedContext) => number,
): string[] {
  const walked = walkApart([...doc.contexts].sort(byReadingOrder), {
    rectOf,
    put: (c, r) => {
      c.position = { x: r.x, y: r.y };
    },
    move: (c, at, hit) => {
      const to = { ...at, x: Math.round(hit.position.x + hit.size.width + gap(c, hit)) };
      if (!new Rectangle(to).within(BOUND)) {
        throw new EngineRefusal(
          "no-room",
          `tidy: no room right of ${cut(hit.id)} for ${cut(c.id)} inside the map's bounds; move ${cut(c.id)} ` +
            `with ${words.edit} (below or above a neighbour), then tidy again`,
          "model",
          { ids: [cut(c.id), cut(hit.id)] },
        );
      }
      return { to, ways: 0 };
    },
    // a context moves only right: it keeps its row
    lane: (r) => String(r.y),
    stuck: (c, hit) =>
      new EngineRefusal(
        "no-room",
        `tidy: ${cut(c.id)} still overlaps ${cut(hit.id)} after ${TIDY_MOVES} moves right; move ${cut(c.id)} ` +
          `with ${words.edit} (below or above a neighbour), then tidy again, or lay the whole map out anew with ` +
          `${words.layout} in mode redraw`,
        "model",
        { ids: [cut(c.id), cut(hit.id)] },
      ),
  });
  return walked.map(({ item, first }) => `moved ${cut(item.id)} right, off its overlap with ${cut(first.id)}`);
}

/**
 * the horizontal gap between two layers of a redraw, the vertical one between two
 * contexts of a layer, and the horizontal one between two columns of a layer
 * that is taller than the map's bounds
 */
const LAYER_GAP = 120;
const ROW_GAP = 60;
const COLUMN_GAP = 60;

/**
 * redraw: partners (partnership, shared kernel) form one group; separate ways
 * ties none; groups take layers by the depth of their upstreams (a cycle broken
 * at its smallest id), left to right; in a layer, groups by the rows of their
 * upstreams, then by id, one above the other, in further columns where a layer
 * would reach past the map's bounds. A map wider than the bounds is `no-room`.
 */
export function redraw(doc: CmDocument): string[] {
  const ids = doc.contexts.map((c) => c.id).sort();
  const known = new Set(ids);
  // symmetric partners: one group (union-find, the smallest id names it)
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const asymmetric: [string, string][] = [];
  for (const r of doc.relationships) {
    // separate ways: no integration, so no tie between the two either
    if (!known.has(r.from) || !known.has(r.to) || r.from === r.to || r.pattern === "separate-ways") continue;
    if (isSymmetricPattern(r.pattern)) {
      const [a, b] = [find(r.from), find(r.to)].sort() as [string, string];
      if (a !== b) parent.set(b, a);
    } else {
      asymmetric.push([r.from, r.to]);
    }
  }
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const group = groups.get(find(id));
    if (group) group.push(id);
    else groups.set(find(id), [id]);
  }
  const keys = [...groups.keys()].sort();
  // the groups' upstream edges, and their depths (Kahn; a cycle broken at its smallest key)
  const preds = new Map(keys.map((k) => [k, new Set<string>()]));
  for (const [from, to] of asymmetric) {
    const [a, b] = [find(from), find(to)];
    if (a !== b) preds.get(b)!.add(a);
  }
  const succs = new Map(keys.map((k) => [k, [] as string[]]));
  for (const [k, ps] of preds) for (const p of ps) succs.get(p)!.push(k);
  const waiting = new Map(keys.map((k) => [k, preds.get(k)!.size]));
  const depth = new Map<string, number>();
  let frontier = keys.filter((k) => waiting.get(k) === 0);
  let smallest = 0;
  while (depth.size < keys.length) {
    if (frontier.length === 0) {
      // a cycle: broken at its smallest key not yet placed
      while (depth.has(keys[smallest]!)) smallest++;
      frontier = [keys[smallest]!];
    }
    const next: string[] = [];
    for (const k of frontier.sort()) {
      if (depth.has(k)) continue;
      let d = 0;
      for (const p of preds.get(k)!) if (depth.has(p)) d = Math.max(d, depth.get(p)! + 1);
      depth.set(k, d);
      for (const s of succs.get(k)!) {
        const n = waiting.get(s)! - 1;
        waiting.set(s, n);
        if (n === 0 && !depth.has(s)) next.push(s);
      }
    }
    frontier = next;
  }
  // layers, left to right; in a layer the groups by their upstreams' rows, then by key
  const layers: string[][] = [];
  for (const k of keys) (layers[depth.get(k)!] ??= []).push(k);
  const byId = new Map(doc.contexts.map((c) => [c.id, c]));
  const row = new Map<string, number>();
  const format: string[] = [];
  let x: number = GRID.x;
  for (const [l, layer] of layers.entries()) {
    if (layer === undefined) continue;
    const rank = (k: string): number => {
      const rows = [...preds.get(k)!].map((p) => row.get(p)).filter((r): r is number => r !== undefined);
      return rows.length > 0 ? rows.reduce((s, r) => s + r, 0) / rows.length : Number.POSITIVE_INFINITY;
    };
    const ordered = [...layer].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
    let y: number = GRID.y;
    let width = 0;
    for (const [i, k] of ordered.entries()) {
      row.set(k, i);
      for (const id of groups.get(k)!) {
        const c = byId.get(id)!;
        if (y > GRID.y && y + c.size.height > BOUND) {
          // the column is full: the layer goes on in a column to its right
          x = Math.round(x + width + COLUMN_GAP);
          y = GRID.y;
          width = 0;
        }
        if (!new Rectangle({ x, y, ...c.size }).within(BOUND)) {
          throw new EngineRefusal(
            "no-room",
            "redraw: the map does not fit inside its bounds in layers; tidy keeps the drawing instead",
            "model",
          );
        }
        const moved = c.position.x !== x || c.position.y !== y;
        c.position = { x, y };
        if (moved) format.push(`redrew ${cut(id)} in layer ${l + 1}`);
        y = Math.round(y + c.size.height + ROW_GAP);
        width = Math.max(width, c.size.width);
      }
    }
    x = Math.round(x + width + LAYER_GAP);
  }
  return format;
}

/** a value as the format writes it: two decimals (the schema model's serializer) */
const twoDecimals = (n: number): number => Math.round(n * 100) / 100;

/** a line for every context whose position or size the write rounds to the format's two decimals */
export function rounded(doc: CmDocument): string[] {
  const format: string[] = [];
  for (const c of doc.contexts) {
    const moved = [c.position.x, c.position.y].some((n) => twoDecimals(n) !== n);
    const sized = [c.size.width, c.size.height].some((n) => twoDecimals(n) !== n);
    if (!moved && !sized) continue;
    const what = moved && sized ? "position and size" : moved ? "position" : "size";
    format.push(`rounded ${cut(c.id)}'s ${what} to two decimals, as the format writes it`);
  }
  return format;
}
