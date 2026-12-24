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
 * bounds, is `no-room`; a line in the way or the wider gap never is (MapRoom.layOut). A
 * move never sweeps: past what lies next to the neighbour, the context would stand
 * next to that instead, so a slot taken at GAP and at CLOSE is `no-room`, naming
 * what lies there (`near`: no side free as it is). The contexts of one move line
 * up, each next to the one before (apply.ts), and none keeps clear of where a later
 * one still stands. A moved context that stands where its hint puts it changes
 * nothing and gets no line. Nothing else moves: relationships store no geometry.
 * Every context that moved is named in a format line, in words and ids cut as the
 * outline cuts them, never a number of the file. The two layout modes are tidy.ts's
 * and redraw.ts's.
 */
import { isSymmetricPattern } from "@miragon/context-maps-schema-model";
import { cut, EngineRefusal, idList, NEAR, opAt, type Rect, SIDE_WORDS, whole } from "@miragon/modeler-operations";

import type { BoundedContext, CmDocument } from "./draft.ts";
import { Scene } from "./lines.ts";
import type { Hint } from "./ops.ts";
import { MapRoom } from "./room.ts";
import { type Found, GridCells, NeighbourSlots } from "./slots.ts";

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

/** how many ids a refusal names of what lies in a slot before it counts the rest */
const FEW = 3;

/** what a placement pass places on a map */
interface Batch {
  readonly requests: readonly PlaceRequest[];
  /** the contexts the batch added, which have no place until the pass gives them one */
  readonly fresh: ReadonlySet<string>;
}

/**
 * The placement pass: every request in op order, a new context's anchor placed
 * before it where the anchor is new too.
 */
export class Placement {
  readonly #doc: CmDocument;
  readonly #batch: Batch;

  constructor(doc: CmDocument, batch: Batch) {
    this.#doc = doc;
    this.#batch = batch;
  }

  /** places the contexts and answers the format lines */
  run(): string[] {
    return new MapRoom(this.#doc).layOut((wide) => new PlacementPass(this.#doc, this.#batch, wide).run());
  }
}

/** one run of the placement pass, with the wide gap and the map's lines or without them */
class PlacementPass {
  readonly #doc: CmDocument;
  readonly #requests: readonly PlaceRequest[];
  readonly #byId: ReadonlyMap<string, BoundedContext>;
  /** the new contexts without a place yet, and the ones a place is being looked for right now */
  readonly #unplaced: Set<string>;
  readonly #inProgress = new Set<string>();
  /** the requests of the new contexts */
  readonly #pending: ReadonlyMap<string, PlaceRequest>;
  /** the contexts that have a place, and the map's relationships */
  readonly #scene: Scene;
  readonly #format: string[] = [];

  constructor(doc: CmDocument, { requests, fresh }: Batch, wide: boolean) {
    this.#doc = doc;
    this.#requests = requests;
    const byId = new Map(doc.contexts.map((c) => [c.id, c]));
    this.#byId = byId;
    this.#unplaced = new Set([...fresh].filter((id) => byId.has(id)));
    this.#pending = new Map(requests.filter((r) => r.verb === "add").map((r) => [r.id, r]));
    /**
     * The contexts still waiting for their move: nothing keeps clear of where they and their lines are, since they are
     * gone from there when the batch is done. So a move looks only at what stays and at the contexts moved before it, and
     * the same move sent again finds every context where it puts it. A batch that later moves the neighbour an earlier
     * move named says no such thing: the earlier one goes by where that neighbour stood.
     */
    const waiting = new Set(
      requests.filter((r) => wide && r.verb === "move" && byId.has(r.hint!.anchor)).map((r) => r.id),
    );
    const boxes = new Map(
      doc.contexts.filter((c) => !this.#unplaced.has(c.id) && !waiting.has(c.id)).map((c) => [c.id, MapRoom.rectOf(c)]),
    );
    this.#scene = new Scene(boxes, wide ? doc.relationships : undefined);
  }

  run(): string[] {
    for (const request of this.#requests) {
      const c = this.#byId.get(request.id);
      if (request.verb === "move" && c !== undefined && !this.#unplaced.has(request.id)) this.#placeHinted(request, c);
      else this.#place(request.id, request);
    }
    // a context the batch added with no request of its own (none today), placed by default
    for (const id of [...this.#unplaced]) this.#place(id);
    return this.#format;
  }

  #place(id: string, request = this.#pending.get(id)): void {
    const c = this.#byId.get(id);
    if (c === undefined) return;
    if (request?.verb === "add" && !this.#unplaced.has(id)) return;
    this.#inProgress.add(id);
    try {
      if (request?.hint) this.#placeHinted(request, c);
      else this.#placeDefault(c, request);
    } finally {
      this.#inProgress.delete(id);
    }
  }

  /** a new context's default place: next to its upstream or partner, else the grid; a hint of the other wins */
  #placeDefault(c: BoundedContext, request: PlaceRequest | undefined): void {
    for (const anchor of this.#defaultAnchors(c.id)) {
      const a = this.#byId.get(anchor);
      if (a === undefined) continue;
      if (this.#unplaced.has(anchor)) {
        // a new anchor that names this context in its own hint goes next to it: its hint wins over this default
        if (this.#inProgress.has(anchor) || this.#pending.get(anchor)?.hint?.anchor === c.id) continue;
        this.#place(anchor);
      }
      const found = new NeighbourSlots(this.#scene, c, { id: anchor, rect: MapRoom.rectOf(a) }, "add").byDefault();
      if (found) {
        this.#put(c, found.rect);
        const where = `${SIDE_WORDS[found.side]} ${cut(anchor)}`;
        this.#format.push(`placed ${cut(c.id)} ${where}${PlacementPass.#along(found)}`);
        return;
      }
    }
    this.#placeOnGrid(c, request);
  }

  /** the next cell of the grid; `why`: what the line adds where the context's hint names another place */
  #placeOnGrid(c: BoundedContext, request: PlaceRequest | undefined, why = ""): void {
    const cell = new GridCells(this.#scene, c).next();
    if (cell === undefined) {
      throw new EngineRefusal(
        "no-room",
        `${request ? `${opAt(request.op, request.verb)}: ` : ""}no room for ${cut(c.id)} inside the map's bounds; ` +
          "remove or move a context first",
        "model",
        { ...(request ? { op: request.op } : {}), ids: [cut(c.id)] },
      );
    }
    this.#put(c, cell);
    this.#format.push(`placed ${cut(c.id)} in the next free cell of the map's grid${why}`);
  }

  /** a request with a hint: next to its anchor, a new context swept until free, else no-room */
  #placeHinted(request: PlaceRequest, c: BoundedContext): void {
    const { kind, anchor } = request.hint!;
    const a = this.#byId.get(anchor);
    if (a === undefined) {
      // a later op removed the anchor: a new context goes where it would without a hint, a moved one stays
      if (request.verb === "add") this.#placeDefault(c, request);
      return;
    }
    if (this.#unplaced.has(anchor) && !this.#inProgress.has(anchor)) this.#place(anchor);
    if (this.#unplaced.has(anchor)) {
      // the anchor waits on this context: it has no place yet to be next to
      this.#placeOnGrid(c, request, `; ${cut(anchor)} had no place yet`);
      return;
    }
    const slots = new NeighbourSlots(this.#scene, c, { id: anchor, rect: MapRoom.rectOf(a) }, request.verb);
    const found = kind === "near" ? slots.near() : slots.on(kind);
    if (found === undefined) throw PlacementPass.#noRoom(request, c, slots);
    const stands = found.rect.x === c.position.x && found.rect.y === c.position.y;
    this.#put(c, found.rect);
    // a moved context that stands there already: nothing changes, and nothing is said
    if (request.verb === "move" && stands) return;
    const where =
      kind === "near" ? `near ${cut(anchor)}, ${SIDE_WORDS[found.side]} it` : `${SIDE_WORDS[kind]} ${cut(anchor)}`;
    const verb = request.verb === "add" ? "placed" : "moved";
    this.#format.push(`${verb} ${cut(c.id)} ${where}${PlacementPass.#along(found)}`);
  }

  /** what a line adds for a slot a sweep moved on to */
  static #along(found: Found): string {
    return found.swept ? ", further along where it was free" : "";
  }

  /** no slot next to the neighbour a hint names: what lies there, and the op to send instead where another side has room */
  static #noRoom(request: PlaceRequest, c: BoundedContext, slots: NeighbourSlots): EngineRefusal {
    const { kind, anchor } = request.hint!;
    const where = opAt(request.op, request.verb);
    const side = kind === "near" ? undefined : kind;
    // another side with room, for a hint that named one side
    const other = side === undefined ? undefined : NEAR.find((s) => s !== side && slots.on(s) !== undefined);
    // the op to send instead names the anchor and the moved context: only ids a line shows whole
    const sendable = whole(anchor) && (request.verb === "add" || whole(c.id));
    const send = other && sendable && request.skeleton ? { ...request.skeleton, [other]: anchor } : undefined;
    const instead = send ? `send instead ${JSON.stringify(send)}` : undefined;
    const taken = side === undefined ? [] : slots.taken(side);
    if (side !== undefined && taken.length > 0) {
      // a move: what lies next to the neighbour would still lie between the two past it
      const [lie, them] = taken.length === 1 ? ["lies", "it"] : ["lie", "them"];
      return new EngineRefusal(
        "no-room",
        `${where}: ${idList(taken, FEW, "and")} ${lie} ${SIDE_WORDS[side]} ${cut(anchor)}, where ${cut(c.id)} would go; ` +
          (instead ?? `name another neighbour, or move ${them} first`),
        "model",
        {
          op: request.op,
          ids: [c.id, anchor, ...taken.slice(0, FEW)].map((id) => cut(id)),
          ...(send ? { send } : {}),
        },
      );
    }
    return new EngineRefusal(
      "no-room",
      `${where}: no room ${side === undefined ? "near" : SIDE_WORDS[side]} ${cut(anchor)}; ` +
        (instead ?? "move a neighbour first, or name another one"),
      "model",
      { op: request.op, ids: [cut(anchor)], ...(send ? { send } : {}) },
    );
  }

  #put(c: BoundedContext, rect: Rect): void {
    c.position = { x: rect.x, y: rect.y };
    this.#unplaced.delete(c.id);
    this.#scene.place(c.id, MapRoom.rectOf(c));
  }

  /** the contexts a new context goes next to by default: its upstreams, then its symmetric partners, by relationship id */
  #defaultAnchors(id: string): string[] {
    const rels = [...this.#doc.relationships].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const upstreams = rels
      .filter((r) => !isSymmetricPattern(r.pattern) && r.to === id && r.from !== id)
      .map((r) => r.from);
    const partners = rels
      .filter((r) => isSymmetricPattern(r.pattern) && (r.from === id || r.to === id) && r.from !== r.to)
      .map((r) => (r.from === id ? r.to : r.from));
    return [...new Set([...upstreams, ...partners])];
  }
}
