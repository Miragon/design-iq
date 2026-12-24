/**
 * Where the Context Map engine puts a context (docs/local-designiq-phase-2.md,
 * 3.5 and 4.1): after the batch's model ops, one deterministic placement pass in
 * op order. A context with a hint goes 50 to that side of its neighbour, on its
 * centre line; one without goes right of its upstream (or its partner), the way
 * the modeler's autoPlace appends, else into the next free cell of the grid a CML
 * import lays out (3 columns, 320 by 220). A new context's taken slot sweeps on by
 * 30 (up for `above`, down otherwise); `near` takes the first side free as it is,
 * else the first side a sweep frees (right, below, left, above). A hint that finds
 * no room in SWEEP_TRIES slots, or none inside the schema model's bounds, is
 * `no-room`. A move never sweeps: past what lies next to the neighbour, the
 * context would stand next to that instead, so a taken slot is `no-room`, naming
 * what lies there (`near`: no side free as it is). The contexts of one move line
 * up, each next to the one before (apply.ts). A moved context that stands where
 * its hint puts it changes nothing and gets no line. Nothing else moves:
 * relationships store no geometry.
 *
 * And the two layout modes: `tidy` pushes overlapping contexts apart to the
 * right, in reading order, at most 50 moves a context; `redraw` lays the map out
 * anew in layers by upstream depth, left to right, partners in one layer. Every
 * context that moved is named in a format line, in words and ids cut as the
 * outline cuts them, never a number of the file; so is one whose position or
 * size the write rounds (the format keeps two decimals).
 */
import { isSymmetricPattern, MAX_COORDINATE } from "@miragon/context-maps-schema-model";

import { EngineRefusal, type ToolWords } from "../core/contract.ts";
import {
  NEAR,
  type Rect,
  Rectangle,
  type Side,
  SIDE_WORDS,
  type Size,
  TIDY_MOVES,
  walkApart,
} from "../kit/geometry.ts";
import { cut, idList, opAt, whole } from "../kit/report.ts";
import type { BoundedContext, CmDocument } from "./draft.ts";
import type { Hint } from "./ops.ts";

/** a new context's size: every subdomain type's default */
export const CONTEXT_SIZE = { width: 200, height: 110 } as const;
/** the gap to a neighbour, as the modeler's autoPlace keeps it */
const GAP = 50;
/** how far a sweep steps */
const STEP = 30;
/** the room a placed context keeps around it */
const MARGIN = 20;
/** the CML import's grid: columns, cell size, origin */
const GRID = { columns: 3, width: 320, height: 220, x: 60, y: 80 } as const;
/** the grid cells a default placement tries before it goes below everything */
const GRID_TRIES = 300;
/** the schema model's bound for a coordinate: no context of the engine's reaches past it, its far edges included */
const BOUND = MAX_COORDINATE;

/** a request of the placement pass: a new context to place, or one to move */
export interface PlaceRequest {
  readonly id: string;
  readonly op: number;
  readonly verb: "add" | "move";
  readonly hint?: { readonly kind: Hint; readonly anchor: string };
  /** the op skeleton a no-room refusal offers with another side; none where no op of one context would do */
  readonly skeleton?: Record<string, unknown>;
}

/** how many ids a refusal names of what lies in a slot before it counts the rest */
const FEW = 3;

const rectOf = (c: BoundedContext): Rect => ({ x: c.position.x, y: c.position.y, ...c.size });

const step = (side: Side): { dx: number; dy: number } => ({ dx: 0, dy: side === "above" ? -STEP : STEP });

/** a slot next to `anchor` on `side`, swept until free, inside the bounds */
const slot = (anchor: Rect, size: Size, side: Side, others: readonly Rect[]) =>
  new Rectangle(new Rectangle(anchor).beside(size, side, GAP)).sweep(others, {
    step: step(side),
    margin: MARGIN,
    limit: BOUND,
  });

/**
 * A move's slot: the one next to `anchor` on `side` as it is, never swept. Undefined
 * where a context lies there (`taken` gets its ids, in id order) or the slot lies
 * past the bounds (`taken` stays empty)
 */
function nextTo(
  anchor: Rect,
  size: Size,
  side: Side,
  others: readonly BoundedContext[],
  taken: string[],
): { rect: Rect; swept: boolean } | undefined {
  const rect = new Rectangle(anchor).beside(size, side, GAP);
  if (!new Rectangle(rect).within(BOUND)) return undefined;
  for (const o of others) if (new Rectangle(rect).overlaps(rectOf(o), MARGIN)) taken.push(o.id);
  taken.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return taken.length === 0 ? { rect, swept: false } : undefined;
}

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
 * The placement pass: every request in op order, a new context's anchor placed
 * before it where the anchor is new too. `fresh`: the contexts the batch added,
 * which have no place until the pass gives them one. Answers the format lines.
 */
export function placeAll(doc: CmDocument, requests: readonly PlaceRequest[], fresh: ReadonlySet<string>): string[] {
  const byId = new Map(doc.contexts.map((c) => [c.id, c]));
  const unplaced = new Set([...fresh].filter((id) => byId.has(id)));
  const inProgress = new Set<string>();
  const format: string[] = [];
  const pending = new Map(requests.filter((r) => r.verb === "add").map((r) => [r.id, r]));

  /** the contexts placed, but `except` */
  const placed = (except: string): BoundedContext[] =>
    doc.contexts.filter((c) => c.id !== except && !unplaced.has(c.id));
  const obstacles = (except: string): Rect[] => placed(except).map(rectOf);

  const put = (c: BoundedContext, rect: Rect): void => {
    c.position = { x: rect.x, y: rect.y };
    unplaced.delete(c.id);
  };

  /** a new context's default place: right of its upstream or partner, else the grid; a hint of the other wins */
  const placeDefault = (c: BoundedContext, request: PlaceRequest | undefined): void => {
    for (const anchor of defaultAnchors(doc, c.id)) {
      const a = byId.get(anchor);
      if (a === undefined) continue;
      if (unplaced.has(anchor)) {
        // a new anchor that names this context in its own hint goes next to it: its hint wins over this default
        if (inProgress.has(anchor) || pending.get(anchor)?.hint?.anchor === c.id) continue;
        place(anchor);
      }
      const found = slot(rectOf(a), c.size, "rightOf", obstacles(c.id));
      if (found) {
        put(c, found.rect);
        format.push(
          `placed ${cut(c.id)} right of ${cut(anchor)}${found.swept ? ", further along where it was free" : ""}`,
        );
        return;
      }
    }
    const cell = gridCell(obstacles(c.id), c.size);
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
      const cell = gridCell(obstacles(c.id), c.size);
      if (cell === undefined) throw noRoomOnMap(c, request);
      put(c, cell);
      format.push(`placed ${cut(c.id)} in the next free cell of the map's grid; ${cut(anchor)} had no place yet`);
      return;
    }
    const others = placed(c.id);
    const move = request.verb === "move";
    const swept = new Map<Side, ReturnType<typeof slot>>();
    /** what lies next to the anchor on a side, where a move would go */
    const lying = new Map<Side, string[]>();
    /** the slot on a side: a new context's swept until free, a moved one's as it is (each side looked at once) */
    const on = (s: Side): ReturnType<typeof slot> => {
      if (!swept.has(s)) {
        const taken: string[] = [];
        swept.set(
          s,
          move ? nextTo(rectOf(a), c.size, s, others, taken) : slot(rectOf(a), c.size, s, others.map(rectOf)),
        );
        lying.set(s, taken);
      }
      return swept.get(s);
    };
    // near: the first side free as it is, else the first side a sweep frees, in NEAR's order
    const side: Side | undefined =
      kind === "near" ? (NEAR.find((s) => on(s)?.swept === false) ?? NEAR.find((s) => on(s) !== undefined)) : kind;
    const found = side === undefined ? undefined : on(side);
    if (side === undefined || found === undefined) {
      // another side with room, for a hint that named one side
      const other = side === undefined ? undefined : NEAR.find((s) => s !== side && on(s) !== undefined);
      // the op to send instead names the anchor and the moved context: only ids a line shows whole
      const sendable = whole(anchor) && (request.verb === "add" || whole(c.id));
      const send = other && sendable && request.skeleton ? { ...request.skeleton, [other]: anchor } : undefined;
      const taken = side === undefined ? [] : (lying.get(side) ?? []);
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
    // a moved context that stands there already: nothing changes, and nothing is said
    if (request.verb === "move" && found.rect.x === c.position.x && found.rect.y === c.position.y) return;
    put(c, found.rect);
    const where =
      kind === "near" ? `near ${cut(anchor)}, ${SIDE_WORDS[side]} it` : `${SIDE_WORDS[side]} ${cut(anchor)}`;
    const verb = request.verb === "add" ? "placed" : "moved";
    format.push(`${verb} ${cut(c.id)} ${where}${found.swept ? ", further along where it was free" : ""}`);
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

/** the contexts a new context goes right of by default: its upstreams, then its symmetric partners, by relationship id */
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

/** the first grid cell free for `size`, or a place below everything; undefined when that lies past the bounds */
function gridCell(others: readonly Rect[], size: { width: number; height: number }): Rect | undefined {
  for (let i = 0; i < GRID_TRIES; i++) {
    const rect = {
      x: GRID.x + (i % GRID.columns) * GRID.width,
      y: GRID.y + Math.floor(i / GRID.columns) * GRID.height,
      ...size,
    };
    if (new Rectangle(rect).within(BOUND) && new Rectangle(rect).blocker(others, MARGIN) === undefined) return rect;
  }
  const bottom = others.reduce<number>((max, r) => Math.max(max, r.y + r.height), GRID.y);
  const below = { x: GRID.x, y: Math.round(bottom + GRID.height - size.height), ...size };
  return new Rectangle(below).within(BOUND) ? below : undefined;
}

const byReadingOrder = (a: BoundedContext, b: BoundedContext): number =>
  a.position.x - b.position.x || a.position.y - b.position.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * tidy: in reading order, a context that overlaps one already kept goes right
 * past it until it overlaps none, on the kit's walk (walkApart): at most
 * TIDY_MOVES moves a context (3.5's bound on a sweep), and a pile is taken apart
 * in one step a context. One that still overlaps after them, or would go past
 * the map's bounds, is `no-room`, and the caller moves it with an op first
 * (`words`: the host's tools). One still overlapping after its moves sits in a
 * pile too tight for tidy: its refusal offers redraw too, which lays such a map
 * out in one call.
 */
export function tidy(doc: CmDocument, words: ToolWords): string[] {
  const walked = walkApart([...doc.contexts].sort(byReadingOrder), {
    rectOf,
    put: (c, r) => {
      c.position = { x: r.x, y: r.y };
    },
    move: (c, at, hit) => {
      const to = { ...at, x: Math.round(hit.position.x + hit.size.width + GAP) };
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
