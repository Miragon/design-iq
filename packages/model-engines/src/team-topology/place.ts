/**
 * Where the Team Topology engine puts what a batch adds or moves
 * (docs/local-designiq-phase-2.md, 3.5 and 4.4): after the batch's model
 * operations, one deterministic placement pass in op order. A request's
 * neighbour is placed first where it is new too. Pure.
 *
 * - **A new team** goes by its type: a stream-aligned team continues the
 *   arrangement (arrangement.ts: the next column, or the next lane), an enabling
 *   team left of the stream-aligned teams, a complicated-subsystem team right of
 *   them, a platform below them at its default size, left-aligned with the first
 *   column; a flow goes above the teams, a note right of its target. A team is
 *   never resized: it keeps the schema model's default size.
 * - **A stream-aligned team pushes** what lies where it goes (along the
 *   arrangement, everything it then covers in turn), never through a seated
 *   pair: a push that would move one team of a seated pair and not the other is
 *   no candidate, and the team goes on to the next slot past what is in the way.
 *   Every other placement, and every neighbour hint (below, above, leftOf,
 *   rightOf) of an add, sweeps on past what is in the way instead; after
 *   SWEEP_TRIES slots it is `no-room`.
 * - **A move** shifts its elements as one into the slot next to the neighbour
 *   it names, never past it: what lies there would still lie between the two
 *   (no line could say the move did what it asked), so it is `no-room`, naming
 *   what lies there and, to send instead, the first other side where the move
 *   would itself pass and move its elements (sendSide), as an add whose hint
 *   finds no room does. So for a note or a flow as for a team: a note moved
 *   below a team is about that team, and past a platform under it would sit
 *   next to the platform. A move into the place the elements have already
 *   changes nothing and says nothing. An interaction seated on two of them
 *   follows, one seated on one of them is re-seated on its pair where the two
 *   still face each other, else the move is `pair-broken`.
 * - **The slot next to a neighbour** is one for an add's hint and a move's
 *   (slotBeside): stream-aligned teams along their arrangement keep the
 *   arrangement's gap (TeamArrangement.along, the one a new column or lane
 *   keeps) next to another stream-aligned team and next to a neighbour at or
 *   past the arrangement's end, where a new column or lane goes on past what is
 *   in the way, and stay in line with it where they then still face the
 *   neighbour; the only stream-aligned team goes above a platform left-aligned
 *   with it, as the first one does; notes keep NOTE_GAP beside a neighbour, as
 *   a new note keeps it right of its target; everything else keeps STACK_GAP
 *   below or above a neighbour and SIDE_GAP beside it, centred on it. So a move
 *   to where an add put an element changes nothing: N4's Payments, 80 right of
 *   Fraud Detection, stays there, a new lane below the platform too, the first
 *   stream-aligned team above the platform, and a note 40 right of the team it
 *   notes.
 * - **A new interaction** is seated on its two teams by the measured rule
 *   (seat.ts). It must sit on exactly those two (`not-facing`), on a
 *   pair no interaction connects yet (`pair-exists`); an x-as-a-service's
 *   provider sits below the team it serves, and no platform above it
 *   (`direction`). Each refusal offers a move that would itself pass, or says
 *   that a person resizes or moves one of the teams in the modeler.
 * - **E19 (a): a platform may widen**, only a team of type platform, only in
 *   width, only as far as under the stream-aligned team an x-as-a-service of
 *   the same batch connects it to, and only when it lies wholly below that team
 *   without reaching it. What the wider platform then covers is pushed below it
 *   as any other push (never through a seated pair, else `pair-broken`).
 * - **The pair invariant:** after the pass every interaction the topology had
 *   connects the teams it connected, in the same order, or the batch is
 *   `pair-broken`; the gate's safety net checks the same on the model graph.
 *   Where an add or a move next to a neighbour put the element that comes
 *   between the two, the refusal offers the op with the first other side where
 *   the whole batch, run again from its start, passes (sendBatch).
 *
 * - **A team drawn around others keeps them** (grouping.ts): a push moves shapes
 *   one by one, which parts such teams, so one that meets them is no candidate,
 *   and a platform that is one of them does not widen (`grouping`). Nor does the
 *   outer team move without the teams inside it. Only a move that names an inner
 *   team takes it out, and no refusal offers one that does.
 *
 * Nothing goes outside the engine's bounds (bounds.ts): a slot past them
 * is no slot, a push past them no candidate.
 *
 * Every line names ids cut as the outline cuts them, never a number of the file.
 */
import { facing, type InteractionEnds, partiesAmong, surrounds } from "@designiq/notations/team-topology";
import {
  cut,
  EngineRefusal,
  idList,
  isEngineRefusal,
  NEAR,
  opAt,
  type Rect,
  Rectangle,
  RectIndex,
  type RefusalDetails,
  type Side,
  SIDE_WORDS,
  type Size,
  SWEEP_TRIES,
  whole,
} from "@miragon/modeler-operations";
import {
  ANNOTATION_SPEC,
  FLOW_SPEC,
  INTERACTION_MODE_SPECS,
  type InteractionMode,
  TEAM_TYPE_SPECS,
  type TeamType,
} from "@miragon/team-topologies-schema-model";

import { NOTE_GAP, type Orientation, ORIGIN, SIDE_GAP, STACK_GAP, TeamArrangement } from "./arrangement.ts";
import { BOUND, OutOfBounds } from "./bounds.ts";
import { Box } from "./box.ts";
import type { FlowShape, InteractionShape, TeamNode, TextAnnotation, TtDocument } from "./draft.ts";
import { PairEnds } from "./ends.ts";
import { MODELER } from "./modeler.ts";
import { Seats } from "./seat.ts";
import { type Direction, Sweep } from "./sweep.ts";

/** a neighbour hint: the side, and the element it names */
export interface Anchor {
  readonly side: Side;
  readonly anchor: string;
}

/**
 * A request of the placement pass. `add`: an element the batch added (a team,
 * a flow or an annotation, already in the document at its default size), to
 * place, and the op without its hint (`skeleton`), which a no-room refusal
 * offers with another side to send instead; `move`: elements to move next to a
 * neighbour; `connect`: an interaction the batch added, to seat on its two
 * teams (an x-as-a-service's provider first, then the team it serves).
 */
export type PlaceRequest =
  | {
      readonly kind: "add";
      readonly id: string;
      readonly op: number;
      readonly hint?: Anchor;
      readonly skeleton?: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "move"; readonly ids: readonly string[]; readonly op: number; readonly hint: Anchor }
  | { readonly kind: "connect"; readonly id: string; readonly op: number; readonly ends: readonly [string, string] };

export interface PlaceOptions {
  /** the ids the batch added: they have no place until the pass gives them one */
  readonly fresh: ReadonlySet<string>;
  /** the interactions' ends before the batch (default: read from the document without `fresh`) */
  readonly before?: ReadonlyMap<string, InteractionEnds>;
  /** whether a refusal may offer an op to send instead (checked by running the pass again with it): default true */
  readonly hints?: boolean;
  /**
   * whether the requests run alone: an element the batch added without a request
   * among them keeps no place, where the pass otherwise places it by its kind
   * (default false). A refusal's op to send instead is tried so, in place of
   * the request it refuses.
   */
  readonly alone?: boolean;
}

/** how many elements one push may move before it is no candidate, and how many steps it may take */
const MAX_PUSHED = 2_000;
const MAX_PUSH_STEPS = 4 * MAX_PUSHED;

// ── what a batch adds: the schema model's defaults, placed by the pass ──────

/** a new team, at the schema model's default size, not placed yet */
export const freshTeam = (id: string, type: TeamType, label: string): TeamNode => ({
  id,
  type,
  label,
  position: { x: 0, y: 0 },
  size: { ...TEAM_TYPE_SPECS[type].defaultSize },
});

/** a new interaction, at its mode's default size, not seated yet */
export const freshInteraction = (id: string, mode: InteractionMode): InteractionShape => ({
  id,
  mode,
  position: { x: 0, y: 0 },
  size: { ...INTERACTION_MODE_SPECS[mode].defaultSize },
});

/** a new flow of change, not placed yet */
export const freshFlow = (id: string, label: string = FLOW_SPEC.label): FlowShape => ({
  id,
  label,
  position: { x: 0, y: 0 },
  size: { ...FLOW_SPEC.defaultSize },
});

/** a new annotation on `on` (a team, an interaction or a flow), not placed yet */
export const freshAnnotation = (id: string, text: string, on?: string): TextAnnotation => ({
  id,
  text: text === "" ? ANNOTATION_SPEC.label : text,
  position: { x: 0, y: 0 },
  size: { ...ANNOTATION_SPEC.defaultSize },
  ...(on !== undefined ? { attachedTo: on } : {}),
});

// ── the scene: every element's box, and which ones cover a rect ─────────────

type Kind = "team" | "interaction" | "flow" | "annotation";
type Element = TeamNode | InteractionShape | FlowShape | TextAnnotation;

const byIdOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** an element of the scene, and its kind */
interface Entry {
  readonly kind: Kind;
  readonly e: Element;
}

/**
 * The elements of a topology and their boxes. The boxes at the start sit in a
 * RectIndex; an element that moves (or is placed) is kept apart, so a query
 * looks at the index and at the few that moved. The pass changes no element:
 * the boxes it gives sit in the scene until `commit` writes them, so a fork
 * (sharing the elements and the index, keeping boxes of its own) tries a
 * request without copying the topology.
 */
class Scene {
  readonly #elements: ReadonlyMap<string, Entry>;
  readonly #index: RectIndex<string>;
  readonly #changed: Map<string, Box>;
  readonly unplaced: Set<string>;

  constructor(
    elements: ReadonlyMap<string, Entry>,
    index: RectIndex<string>,
    changed: Map<string, Box>,
    unplaced: Set<string>,
  ) {
    this.#elements = elements;
    this.#index = index;
    this.#changed = changed;
    this.unplaced = unplaced;
  }

  /** the scene of `doc`, where the elements of `fresh` have no place yet */
  static of(doc: TtDocument, fresh: ReadonlySet<string>): Scene {
    const elements = new Map<string, Entry>();
    const add = (kind: Kind, list: readonly Element[]): void => {
      for (const e of list) elements.set(e.id, { kind, e });
    };
    add("team", doc.nodes);
    add("interaction", doc.interactions);
    add("flow", doc.flows);
    add("annotation", doc.annotations);
    const unplaced = new Set([...fresh].filter((id) => elements.has(id)));
    const index = new RectIndex<string>();
    for (const [id, { e }] of elements) if (!unplaced.has(id)) index.add(Box.of(e), id);
    return new Scene(elements, index, new Map(), unplaced);
  }

  /** a scene to try requests in: the same elements and index, a copy of the boxes given so far */
  fork(): Scene {
    return new Scene(this.#elements, this.#index, new Map(this.#changed), new Set(this.unplaced));
  }

  has(id: string): boolean {
    return this.#elements.has(id);
  }

  kind(id: string): Kind | undefined {
    return this.#elements.get(id)?.kind;
  }

  /** the element as the file has it (its box: `box`) */
  element(id: string): Element | undefined {
    return this.#elements.get(id)?.e;
  }

  /** a team with the box the pass gave it */
  team(id: string): TeamNode | undefined {
    const found = this.#elements.get(id);
    return found?.kind === "team" ? this.#view(found.e as TeamNode) : undefined;
  }

  #view<T extends Element>(e: T): T {
    const box = this.#changed.get(e.id);
    return box === undefined
      ? e
      : { ...e, position: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } };
  }

  box(id: string): Box {
    return this.#changed.get(id) ?? Box.of(this.#elements.get(id)!.e);
  }

  placed(id: string): boolean {
    return this.#elements.has(id) && !this.unplaced.has(id);
  }

  /** the placed elements whose box overlaps `rect` and that `accept` takes, by id */
  hits(rect: Rect, accept: (id: string, kind: Kind) => boolean = () => true): string[] {
    const out = new Set<string>();
    for (const { value: id } of this.#index.all(rect)) {
      if (!this.#changed.has(id) && accept(id, this.#elements.get(id)!.kind)) out.add(id);
    }
    for (const [id, box] of this.#changed) {
      if (!this.unplaced.has(id) && new Rectangle(rect).overlaps(box) && accept(id, this.#elements.get(id)!.kind))
        out.add(id);
    }
    return [...out].sort(byIdOrder);
  }

  /** the placed teams that lie in or around the team `id`, by id, as `which` takes the two boxes */
  #nested(id: string, which: (other: Rect, box: Rect) => boolean): string[] {
    if (!this.placed(id) || this.kind(id) !== "team") return [];
    const box = this.box(id);
    return this.hits(box, (other, kind) => kind === "team" && other !== id && which(this.box(other), box));
  }

  /** the placed teams drawn around the team `id`, by id */
  around(id: string): string[] {
    return this.#nested(id, surrounds);
  }

  /** the placed teams inside the team `id`, by id */
  inside(id: string): string[] {
    return this.#nested(id, (other, box) => surrounds(box, other));
  }

  /** gives `id` the box `rect` (a place, a move, a platform's new width) */
  set(id: string, rect: Rect): void {
    this.#changed.set(id, new Box(rect));
    this.unplaced.delete(id);
  }

  /** the elements the pass gave a box, with it */
  changed(): ReadonlyMap<string, Box> {
    return this.#changed;
  }

  /** the placed teams, with their boxes */
  teams(): TeamNode[] {
    const out: TeamNode[] = [];
    for (const [id, { kind, e }] of this.#elements)
      if (kind === "team" && !this.unplaced.has(id)) out.push(this.#view(e as TeamNode));
    return out;
  }

  /** the boxes of the placed elements that are no interaction (teams, flows, annotations) */
  shapes(): Rect[] {
    const out: Rect[] = [];
    for (const [id, { kind }] of this.#elements)
      if (kind !== "interaction" && !this.unplaced.has(id)) out.push(this.box(id));
    return out;
  }

  /** writes every box the pass gave into its element */
  commit(): void {
    for (const [id, box] of this.#changed) {
      const { e } = this.#elements.get(id)!;
      e.position = { x: box.x, y: box.y };
      e.size = { width: box.width, height: box.height };
    }
  }
}

/**
 * Whether an extent crosses any of `intervals` with some width: a union of
 * them, sorted, looked up by binary search. A pair of intervals that only
 * touch merges, so an extent of no width on the seam crosses it too: more to
 * look at, never less.
 */
function crossesAny(intervals: (readonly [number, number])[]): (from: number, to: number) => boolean {
  const merged: [number, number][] = [];
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return (from, to) => {
    let lo = 0;
    let hi = merged.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (merged[mid]![1] > from) hi = mid;
      else lo = mid + 1;
    }
    return lo < merged.length && merged[lo]![0] < to;
  };
}

/**
 * The ends, after the pass, of the interactions among `ids` whose ends it may
 * have changed: those it gave a box, and those whose extent across or along
 * crosses a team it placed or moved, where the team stood or stands now.
 * interactionEnds reads an interaction's ends from the teams crossing those
 * two extents alone, so every other interaction keeps the ends it had. Those
 * are read on the teams as the pass leaves them, the others are not read.
 */
function endsAfter(doc: TtDocument, scene: Scene, ids: ReadonlySet<string>): ReadonlyMap<string, InteractionEnds> {
  const changed = scene.changed();
  const xs: (readonly [number, number])[] = [];
  const ys: (readonly [number, number])[] = [];
  for (const t of doc.nodes) {
    const now = changed.get(t.id);
    if (now === undefined) continue;
    for (const r of [now, Box.of(t)]) {
      xs.push([r.x, r.right]);
      ys.push([r.y, r.bottom]);
    }
  }
  const across = crossesAny(xs);
  const along = crossesAny(ys);
  const affected = doc.interactions.filter((i) => {
    if (!ids.has(i.id)) return false;
    const box = scene.box(i.id);
    return changed.has(i.id) || across(box.x, box.right) || along(box.y, box.bottom);
  });
  const view = <T extends TeamNode | InteractionShape>(e: T): T => {
    const box = scene.box(e.id);
    return { ...e, position: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } };
  };
  return new PairEnds({
    ...doc,
    nodes: doc.nodes.filter((t) => scene.placed(t.id)).map(view),
    interactions: affected.map(view),
  }).byId;
}

const sideOf = (side: Side): Direction =>
  side === "rightOf" ? "right" : side === "leftOf" ? "left" : side === "below" ? "down" : "up";

/** the gap a hint keeps to its neighbour: a stack's, or a side's */
const hintGap = (side: Side): number => (side === "below" || side === "above" ? STACK_GAP : SIDE_GAP);

/** whether `side` runs along an arrangement of `orientation`: right or left in columns, below or above in lanes */
const along = (orientation: Orientation, side: Side): boolean =>
  orientation === "columns" ? side === "rightOf" || side === "leftOf" : side === "below" || side === "above";

const shifted = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });

/** a box's size alone: the kit's `beside` spreads what it is given over the slot it computes */
const sizeOf = (r: Rect): Size => ({ width: r.width, height: r.height });

/** where a line points: `op 3 (connect): `, or nothing for an element the batch added with no request of its own */
const at = (r: { readonly op: number; readonly kind: string }): string => (r.op >= 0 ? `${opAt(r.op, r.kind)}: ` : "");
const opOf = (r: { readonly op: number }): { op?: number } => (r.op >= 0 ? { op: r.op } : {});

/** how many ids a line names before it counts the rest ("a, b and c", "a, b, c and 2 more") */
const FEW = 3;
/** how many teams left behind a refused move names: enough to send the move again with all of them */
const NAMED = 12;

/**
 * The placement pass: every request in op order. Answers the format lines;
 * changes `doc` (positions, a platform's width) once every request is placed.
 * Throws the EngineRefusal of the first request it cannot place, `doc` as it
 * was.
 */
export function placeAll(doc: TtDocument, requests: readonly PlaceRequest[], options: PlaceOptions): string[] {
  const scene = Scene.of(doc, options.fresh);
  const format = pass(doc, scene, requests, options);
  scene.commit();
  return format;
}

/** the pass on `scene` (the boxes of `doc`'s elements, given or not yet): what placeAll answers, `doc` unchanged */
function pass(doc: TtDocument, scene: Scene, requests: readonly PlaceRequest[], options: PlaceOptions): string[] {
  const before = options.before ?? new PairEnds(doc, options.fresh).byId;
  const hints = options.hints ?? true;
  /** the scene as the pass found it, where a refusal may offer an op to send instead: sendBatch tries its sides from here */
  const atStart = hints ? scene.fork() : undefined;
  const format: string[] = [];
  /** the new interactions seated so far, by id: their pair in reading order */
  const seated = new Map<string, readonly [string, string]>();
  const pending = new Map<string, PlaceRequest & { kind: "add" }>();
  for (const r of requests) if (r.kind === "add" && !pending.has(r.id)) pending.set(r.id, r);
  const inProgress = new Set<string>();
  /** the last request that placed or moved each element: a pair the final check finds broken is put on it */
  const touched = new Map<string, PlaceRequest>();

  /** the interactions the topology had, by the teams they connected, and the first by id on each pair */
  let byTeam: Map<string, string[]> | undefined;
  let byPair: Map<string, string> | undefined;
  function indexBefore(): { byTeam: Map<string, string[]>; byPair: Map<string, string> } {
    if (byTeam === undefined || byPair === undefined) {
      byTeam = new Map();
      byPair = new Map();
      for (const [id, e] of before) {
        if (!scene.has(id) || e.between === undefined) continue;
        for (const team of new Set(e.between)) {
          const list = byTeam.get(team);
          if (list) list.push(id);
          else byTeam.set(team, [id]);
        }
        const key = PairEnds.keyOf(...e.between);
        const first = byPair.get(key);
        if (first === undefined || byIdOrder(id, first) < 0) byPair.set(key, id);
      }
    }
    return { byTeam, byPair };
  }

  /** the interactions with ends, by the teams they sit on: the old ones and the new ones seated */
  const interactionsOf = (team: string): string[] => {
    const out = [...(indexBefore().byTeam.get(team) ?? [])];
    for (const [id, pair] of seated) if (pair.includes(team)) out.push(id);
    return out.sort(byIdOrder);
  };
  const pairOf = (interaction: string): readonly [string, string] | undefined =>
    seated.get(interaction) ?? before.get(interaction)?.between;

  /** `start`, or the first slot after it toward `dir` that nothing placed covers but what `skip` names */
  const sweepPast = (start: Rect, dir: Direction, gap: number, skip: ReadonlySet<string> = new Set()) =>
    new Sweep((rect) => scene.hits(rect, (id) => !skip.has(id)).map((id) => scene.box(id))).from(start, dir, gap);

  const noRoom = (r: PlaceRequest, id: string, where: string, send?: Record<string, unknown>): EngineRefusal =>
    new EngineRefusal(
      "no-room",
      `${at(r)}no room for ${cut(id)} ${where} within ${SWEEP_TRIES} slots; ` +
        (send ? `send instead ${JSON.stringify(send)}` : "name another neighbour"),
      "model",
      { ...opOf(r), ids: [cut(id)], ...(send ? { send } : {}) },
    );

  /**
   * `skeleton` (an op without its hint) with the first side other than `side`,
   * in a Context Map's `near` order, where `tried` (a copy of the pass with the
   * op on that side of `anchor`, on a fork of `from`) passes and places or moves
   * what the op names (`moving`). None where no side does, where the op names an
   * id a line cuts or takes a team out of the one around it, or in a copy of the
   * pass itself.
   */
  function firstSide(
    moving: readonly string[],
    side: Side,
    anchor: string,
    skeleton: Readonly<Record<string, unknown>> | undefined,
    from: Scene | undefined,
    tried: (fork: Scene, other: Side) => void,
  ): Record<string, unknown> | undefined {
    if (!hints || from === undefined || skeleton === undefined || !whole(anchor)) return undefined;
    if (moving.some((id) => from.around(id).some((outer) => !moving.includes(outer)))) return undefined;
    const named = Array.isArray(skeleton.ids) ? (skeleton.ids as unknown[]) : [];
    if (!named.every((id) => typeof id === "string" && whole(id))) return undefined;
    for (const other of NEAR) {
      if (other === side) continue;
      const fork = from.fork();
      try {
        tried(fork, other);
      } catch (e) {
        if (isEngineRefusal(e)) continue;
        throw e;
      }
      // a side where what it moves stands already changes nothing
      const stays = (id: string): boolean => {
        const [was, is] = [from.box(id), fork.box(id)];
        return from.placed(id) && was.x === is.x && was.y === is.y;
      };
      if (moving.every(stays)) continue;
      return { ...skeleton, [other]: anchor };
    }
    return undefined;
  }

  /**
   * The op to send instead of `r`, refused on `side` of `anchor` where it finds
   * no room: `skeleton` (the op without its hint) with the first other side
   * where the request would itself pass, tried alone in a copy of the pass
   * (firstSide).
   */
  function sendSide(
    r: PlaceRequest & { kind: "add" | "move" },
    side: Side,
    anchor: string,
    skeleton: Readonly<Record<string, unknown>> | undefined,
  ): Record<string, unknown> | undefined {
    let ends: Map<string, InteractionEnds> | undefined;
    return firstSide(r.kind === "move" ? r.ids : [r.id], side, anchor, skeleton, scene, (fork, other) => {
      ends ??= new Map([...before, ...endsOfSeated()]);
      pass(doc, fork, [{ ...r, hint: { side: other, anchor } }], {
        fresh: new Set(fork.unplaced),
        before: ends,
        hints: false,
        alone: true,
      });
    });
  }

  /**
   * The op to send instead of the add or move `r`, whose element would come
   * between the two teams of an interaction (brokenPair): `skeleton` (the op
   * without its hint) with the first other side where the whole batch would
   * pass, run again from where the pass started with that side in place of the
   * op's hint (firstSide). None for an add without a hint.
   */
  function sendBatch(
    r: PlaceRequest & { kind: "add" | "move" },
    moving: readonly string[],
    skeleton: Readonly<Record<string, unknown>> | undefined,
  ): Record<string, unknown> | undefined {
    const hint = r.hint;
    // the request of the op itself: a move of one element the batch added is placed as an add of it
    const index = requests.findIndex((q) => q.op === r.op && q.kind !== "connect");
    if (hint === undefined || r.op < 0 || index < 0) return undefined;
    const { side, anchor } = hint;
    return firstSide(moving, side, anchor, skeleton, atStart, (fork, other) => {
      const swapped = requests.map((q, i) =>
        i === index && q.kind !== "connect" ? { ...q, hint: { side: other, anchor } } : q,
      );
      pass(doc, fork, swapped, { ...options, before, hints: false });
    });
  }

  /** the box around the stream-aligned teams placed, or the first one's place when there is none */
  function band(): Box {
    const streams = scene.teams().filter((t) => t.type === "stream-aligned");
    return new Box(
      Box.around(streams.map((t) => Box.of(t))) ?? { ...ORIGIN, ...TEAM_TYPE_SPECS["stream-aligned"].defaultSize },
    );
  }

  /** an element whose request names it, or one the batch added that has none, placed if it is not yet */
  function ensurePlaced(id: string): void {
    if (!scene.unplaced.has(id) || inProgress.has(id)) return;
    const r = pending.get(id);
    placeAdd(r ?? { kind: "add", id, op: -1 });
  }

  // ── pushes ──────────────────────────────────────────────────────────────

  interface Push {
    readonly moves: Map<string, Rect>;
    readonly by: Map<string, string>;
    readonly follows: Map<string, Rect>;
  }

  /**
   * What making room for `room` (the box of `cause`) toward `dir` would move:
   * every shape it covers, pushed past it, then whatever those cover in turn; an
   * interaction follows when both its teams move alike. A pair it would part,
   * or an interaction it would cover, answers the interaction and its teams; a
   * team drawn around others, which it would part from them, a push past the
   * bounds, or one that moves too much, answers why.
   */
  function push(
    room: Rect,
    cause: string,
    dir: "right" | "down",
  ):
    | { ok: true; push: Push }
    | { ok: false; why: "bound" | "count" | "grouping" }
    | { ok: false; why: "pair"; interaction: string; pair: readonly [string, string] | undefined } {
    const moves = new Map<string, Rect>();
    const by = new Map<string, string>();
    const boxNow = (id: string): Rect => moves.get(id) ?? scene.box(id);
    const shapesOver = (rect: Rect, self: string): string[] => {
      const out = new Set(
        scene.hits(rect, (id, kind) => kind !== "interaction" && id !== self && id !== cause && !moves.has(id)),
      );
      for (const [id, box] of moves) if (id !== self && new Rectangle(rect).overlaps(box)) out.add(id);
      return [...out].sort(byIdOrder);
    };
    const queue: { id: string; room: Rect; cause: string }[] = shapesOver(room, cause).map((id) => ({
      id,
      room,
      cause,
    }));
    let steps = 0;
    while (queue.length > 0) {
      const next = queue.shift()!;
      const current = boxNow(next.id);
      if (!new Rectangle(current).overlaps(next.room)) continue;
      // what meets a team inside another meets that one too
      if (scene.inside(next.id).length > 0) return { ok: false, why: "grouping" };
      const moved =
        dir === "right"
          ? { ...current, x: Math.round(new Box(next.room).right + NOTE_GAP) }
          : { ...current, y: Math.round(new Box(next.room).bottom + NOTE_GAP) };
      if (!new Rectangle(moved).within(BOUND)) return { ok: false, why: "bound" };
      moves.set(next.id, moved);
      by.set(next.id, next.cause);
      if (moves.size > MAX_PUSHED || ++steps > MAX_PUSH_STEPS) return { ok: false, why: "count" };
      // an interaction the moved shape would cover, other than its own, would change its ends
      const own = new Set(scene.kind(next.id) === "team" ? interactionsOf(next.id) : []);
      for (const i of scene.hits(moved, (id, kind) => kind === "interaction" && !own.has(id))) {
        return { ok: false, why: "pair", interaction: i, pair: pairOf(i) };
      }
      for (const id of shapesOver(moved, next.id)) queue.push({ id, room: moved, cause: next.id });
    }
    // the interactions on the teams that moved: they follow both, or the pair would part
    const follows = new Map<string, Rect>();
    const teamsMoved = [...moves.keys()].filter((id) => scene.kind(id) === "team");
    for (const team of teamsMoved) {
      for (const i of interactionsOf(team)) {
        if (follows.has(i)) continue;
        const pair = pairOf(i)!;
        const [a, b] = pair.map((t) => moves.get(t)) as [Rect | undefined, Rect | undefined];
        const delta = (t: string, m: Rect | undefined) =>
          m ? { dx: m.x - scene.box(t).x, dy: m.y - scene.box(t).y } : { dx: 0, dy: 0 };
        const [da, db] = [delta(pair[0], a), delta(pair[1], b)];
        if (!a || !b || da.dx !== db.dx || da.dy !== db.dy) return { ok: false, why: "pair", interaction: i, pair };
        follows.set(i, shifted(scene.box(i), da.dx, da.dy));
      }
    }
    return { ok: true, push: { moves, by, follows } };
  }

  /** gives every element a push moves its new box, and says so */
  function commit(p: Push, dir: "right" | "down", r: PlaceRequest): void {
    for (const [id, box] of p.moves) {
      scene.set(id, box);
      touched.set(id, r);
      format.push(`pushed ${cut(id)} ${dir === "right" ? "right of" : "below"} ${cut(p.by.get(id)!)}`);
    }
    for (const [id, box] of p.follows) {
      scene.set(id, box);
      touched.set(id, r);
      const [a, b] = pairOf(id)!;
      format.push(`moved ${cut(id)} with ${cut(a)} and ${cut(b)}`);
    }
  }

  // ── adds ────────────────────────────────────────────────────────────────

  function placeAdd(r: PlaceRequest & { kind: "add" }): void {
    const kind = scene.kind(r.id);
    if (kind === undefined || !scene.unplaced.has(r.id)) return;
    if (kind === "interaction") {
      throw new EngineRefusal(
        "unexpected-change",
        `${at(r)}${cut(r.id)} is an interaction the batch did not connect; nothing was written`,
        "internal",
      );
    }
    inProgress.add(r.id);
    try {
      const anchor = r.hint?.anchor;
      if (anchor !== undefined) ensurePlaced(anchor);
      if (r.hint && anchor !== undefined && scene.placed(anchor)) placeBeside(r, r.id, r.hint);
      else if (kind === "team") placeTeam(r, scene.team(r.id)!);
      else if (kind === "flow") placeFlow(r);
      else placeAnnotation(r);
      touched.set(r.id, r);
    } finally {
      inProgress.delete(r.id);
    }
  }

  /**
   * The slot `ids` (their box `size`) take on `side` of `anchor`, the neighbour
   * a hint names, an add's and a move's alike, and the gap a sweep past what is
   * in the way keeps. Stream-aligned teams along their arrangement keep the
   * arrangement's gap (TeamArrangement.along), the one a new column or lane keeps,
   * next to another stream-aligned team and next to a neighbour at or past the
   * end of the arrangement, where a new column or lane goes on past what is in
   * the way; and they stay in line with it (the columns' top, the lanes' left
   * edge, as a new column or lane does) where they then still face the
   * neighbour. The only stream-aligned team goes above a platform left-aligned
   * with it, as the first one does. Notes keep NOTE_GAP beside a neighbour, as
   * a new note keeps it right of its target. Everything else keeps the hint's
   * gap (a stack's, a side's), a column next to an enabling team inside the row
   * too, centred on the neighbour.
   */
  function slotBeside(ids: readonly string[], size: Size, side: Side, anchor: string): { rect: Rect; gap: number } {
    const a = scene.box(anchor);
    const centred = (gap: number) => ({ rect: new Rectangle(a).beside(size, side, gap), gap });
    const shapes = ids.filter((id) => scene.kind(id) !== "interaction");
    if (shapes.length === 0) return centred(hintGap(side));
    if (shapes.every((id) => scene.kind(id) === "annotation")) {
      return centred(side === "rightOf" || side === "leftOf" ? NOTE_GAP : hintGap(side));
    }
    if (!shapes.every((id) => scene.team(id)?.type === "stream-aligned")) return centred(hintGap(side));
    const arrangement = TeamArrangement.along(scene.teams(), new Set(ids));
    const { members, orientation, gap } = arrangement;
    const last = members.at(-1);
    if (last === undefined && side === "above" && scene.team(anchor)?.type === "platform") {
      // the first stream-aligned team: above the platform, left-aligned with it, as placeStream puts it
      return { rect: { ...new Rectangle(a).beside(size, side, STACK_GAP), x: Math.round(a.x) }, gap: STACK_GAP };
    }
    if (!along(orientation, side) || last === undefined) return centred(hintGap(side));
    if (scene.team(anchor)?.type !== "stream-aligned") {
      // the arrangement's extent along `side`, and the anchor's far edge that way, as numbers that grow that way
      const far = (r: Box): number =>
        side === "rightOf" ? r.right : side === "leftOf" ? -r.x : side === "below" ? r.bottom : -r.y;
      const end = members.reduce((max, t) => Math.max(max, far(Box.of(t))), Number.NEGATIVE_INFINITY);
      if (far(a) < end) return centred(hintGap(side));
    }
    const rect = new Rectangle(a).beside(size, side, gap);
    const lined = new Box(
      orientation === "columns"
        ? { ...rect, y: Math.round(last.position.y) }
        : { ...rect, x: Math.round(last.position.x) },
    );
    const faces =
      orientation === "columns" ? lined.y < a.bottom && a.y < lined.bottom : lined.x < a.right && a.x < lined.right;
    return { rect: faces ? lined : rect, gap };
  }

  /** an element next to its hint's neighbour, swept on past what is in the way */
  function placeBeside(r: PlaceRequest, id: string, hint: Anchor): void {
    const { rect: start, gap } = slotBeside([id], sizeOf(scene.box(id)), hint.side, hint.anchor);
    const found = sweepPast(start, sideOf(hint.side), gap);
    if (found === undefined) {
      const send = r.kind === "add" ? sendSide(r, hint.side, hint.anchor, r.skeleton) : undefined;
      throw noRoom(r, id, `${SIDE_WORDS[hint.side]} ${cut(hint.anchor)}`, send);
    }
    scene.set(id, found.rect);
    format.push(
      `placed ${cut(id)} ${SIDE_WORDS[hint.side]} ${cut(hint.anchor)}${found.swept ? ", further along where it was free" : ""}`,
    );
  }

  /** a team by its type */
  function placeTeam(r: PlaceRequest, team: TeamNode): void {
    if (team.type === "stream-aligned") return placeStream(r, team);
    const b = band();
    const { width: w, height: h } = team.size;
    const lanes = TeamArrangement.of(scene.teams()).orientation === "lanes";
    const centred = Math.round(b.y + b.height / 2 - h / 2);
    const [start, dir, gap, where, further] =
      team.type === "enabling"
        ? ([
            { x: Math.round(b.x - SIDE_GAP - w), y: lanes ? Math.round(b.y) : centred },
            "left",
            SIDE_GAP,
            "left of the stream-aligned teams",
            "further left",
          ] as const)
        : team.type === "complicated-subsystem"
          ? ([
              { x: Math.round(b.right + SIDE_GAP), y: centred },
              "right",
              SIDE_GAP,
              "right of the stream-aligned teams",
              "further right",
            ] as const)
          : ([
              { x: Math.round(b.x), y: Math.round(b.bottom + STACK_GAP) },
              "down",
              STACK_GAP,
              "below the stream-aligned teams",
              "further down",
            ] as const);
    const found = sweepPast({ ...start, width: w, height: h }, dir, gap);
    if (found === undefined) throw noRoom(r, team.id, where);
    scene.set(team.id, found.rect);
    format.push(`placed ${cut(team.id)} ${where}${found.swept ? `, ${further} where it was free` : ""}`);
  }

  /** a stream-aligned team: the next column or lane, pushing what lies there, never through a seated pair or a grouping */
  function placeStream(r: PlaceRequest, team: TeamNode): void {
    const { width: w, height: h } = team.size;
    const arrangement = TeamArrangement.of(scene.teams());
    const last = arrangement.members.at(-1);
    if (last === undefined) {
      // the first: above the first platform there is, else at the origin
      const platform = scene
        .teams()
        .filter((t) => t.type === "platform")
        .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y || byIdOrder(a.id, b.id))[0];
      const start = platform
        ? { x: Math.round(platform.position.x), y: Math.round(platform.position.y - STACK_GAP - h) }
        : ORIGIN;
      const found = sweepPast({ ...start, width: w, height: h }, "right", arrangement.gap);
      if (found === undefined) throw noRoom(r, team.id, "as the first stream-aligned team");
      scene.set(team.id, found.rect);
      const over = platform ? `, above ${cut(platform.id)}` : "";
      format.push(
        `placed ${cut(team.id)} as the first stream-aligned team${over}${found.swept ? ", further right where it was free" : ""}`,
      );
      return;
    }
    const columns = arrangement.orientation === "columns";
    const lastBox = Box.of(last);
    let slot: Rect = columns
      ? { x: Math.round(lastBox.right + arrangement.gap), y: Math.round(lastBox.y), width: w, height: h }
      : { x: Math.round(lastBox.x), y: Math.round(lastBox.bottom + arrangement.gap), width: w, height: h };
    const what = columns ? "the next column" : "the next lane";
    let past: string | undefined;
    let first = "the first slot that parts no seated pair";
    for (let i = 0; i < SWEEP_TRIES && new Rectangle(slot).within(BOUND); i++) {
      const hits = scene.hits(slot);
      const tail = past === undefined ? "" : `, ${columns ? "right of" : "below"} ${cut(past)}, ${first}`;
      if (hits.length === 0) {
        scene.set(team.id, slot);
        format.push(`placed ${cut(team.id)} as ${what}${tail}`);
        return;
      }
      if (!hits.some((id) => scene.kind(id) === "interaction")) {
        const tried = push(slot, team.id, columns ? "right" : "down");
        if (tried.ok) {
          scene.set(team.id, slot);
          format.push(`placed ${cut(team.id)} as ${what}${tail}`);
          commit(tried.push, columns ? "right" : "down", r);
          return;
        }
        if (tried.why === "grouping")
          first = "the first slot that parts no seated pair and takes no team out of another";
      }
      // past what is in the way, along the arrangement
      const far = (id: string): number => (columns ? scene.box(id).right : scene.box(id).bottom);
      past = hits.reduce((best, id) => (far(id) > far(best) ? id : best));
      slot = columns
        ? { ...slot, x: Math.round(far(past) + arrangement.gap) }
        : { ...slot, y: Math.round(far(past) + arrangement.gap) };
    }
    throw noRoom(r, team.id, `as ${what}`);
  }

  /** a flow of change: above everything, left-aligned with the teams */
  function placeFlow(r: PlaceRequest & { kind: "add" }): void {
    const size = scene.box(r.id);
    const shapes = Box.around(scene.shapes());
    const teams = Box.around(scene.teams().map((t) => Box.of(t)));
    const start = {
      x: Math.round(teams?.x ?? ORIGIN.x),
      y: Math.round((shapes?.y ?? ORIGIN.y) - STACK_GAP - size.height),
      width: size.width,
      height: size.height,
    };
    const found = sweepPast(start, "up", STACK_GAP);
    if (found === undefined) throw noRoom(r, r.id, "above the teams");
    scene.set(r.id, found.rect);
    format.push(`placed ${cut(r.id)} above the teams${found.swept ? ", further up where it was free" : ""}`);
  }

  /** an annotation: right of its target, swept down; one without a target right of everything */
  function placeAnnotation(r: PlaceRequest & { kind: "add" }): void {
    const note = scene.element(r.id) as TextAnnotation;
    const size = scene.box(r.id);
    const target = note.attachedTo;
    if (target !== undefined) ensurePlaced(target);
    const on = target !== undefined && scene.placed(target) ? target : undefined;
    const all = new Box(Box.around(scene.shapes()) ?? { ...ORIGIN, width: 0, height: 0 });
    const start = on
      ? new Rectangle(scene.box(on)).beside(sizeOf(size), "rightOf", NOTE_GAP)
      : { x: Math.round(all.right + NOTE_GAP), y: Math.round(all.y), width: size.width, height: size.height };
    const found = sweepPast(start, "down", NOTE_GAP);
    const where = on ? `right of ${cut(on)}` : "right of the teams";
    if (found === undefined) throw noRoom(r, r.id, where);
    scene.set(r.id, found.rect);
    format.push(`placed ${cut(r.id)} ${where}${found.swept ? ", further down where it was free" : ""}`);
  }

  // ── moves ───────────────────────────────────────────────────────────────

  function placeMove(r: PlaceRequest & { kind: "move" }): void {
    const ids = [...new Set(r.ids)].filter((id) => scene.has(id));
    const fresh = ids.filter((id) => scene.unplaced.has(id));
    if (fresh.length === 1 && ids.length === 1) {
      // a move of what the batch added is where it goes
      placeAdd({ kind: "add", id: fresh[0]!, op: r.op, hint: r.hint, skeleton: { op: "move", ids } });
      return;
    }
    for (const id of fresh) ensurePlaced(id);
    const { side, anchor } = r.hint;
    if (ids.includes(anchor)) {
      throw new EngineRefusal(
        "usage",
        `${at(r)}${cut(anchor)} cannot move ${SIDE_WORDS[side]} itself; name a neighbour that stays`,
        "usage",
        { ...opOf(r), ids: [cut(anchor)] },
      );
    }
    ensurePlaced(anchor);
    const moving = new Set(ids);
    // an interaction moves only with both its teams; one on no pair only by hand
    for (const id of ids) {
      if (scene.kind(id) !== "interaction") continue;
      const pair = pairOf(id);
      if (!pair) {
        throw new EngineRefusal(
          "pair-broken",
          `${at(r)}${cut(id)} sits on no pair of teams, so the engine does not move it; a person places it in ` +
            `${MODELER}, or remove it first`,
          "model",
          { ...opOf(r), ids: [cut(id)] },
        );
      }
      if (!moving.has(pair[0]) || !moving.has(pair[1])) throw parted(r, id, pair, "the move");
    }
    const teams = ids.filter((id) => scene.kind(id) === "team");
    for (const outer of teams) {
      const behind = scene.inside(outer).filter((id) => !moving.has(id));
      if (behind.length > 0) throw leftBehind(r, outer, behind);
    }
    const follow = new Set<string>();
    const reseat = new Set<string>();
    for (const t of teams) {
      for (const i of interactionsOf(t)) {
        const pair = pairOf(i)!;
        if (moving.has(pair[0]) && moving.has(pair[1])) follow.add(i);
        else reseat.add(i);
      }
    }
    const group = Box.around(ids.map((id) => scene.box(id)))!;
    const skip = new Set([...ids, ...follow, ...reseat]);
    // next to the neighbour or nowhere: past what lies there, it would still lie between the two
    const slot = slotBeside(ids, sizeOf(group), side, anchor).rect;
    if (!new Rectangle(slot).within(BOUND)) {
      const send = sendSide({ ...r, ids }, side, anchor, { op: "move", ids });
      throw new EngineRefusal(
        "no-room",
        `${at(r)}no room for ${idList(ids, FEW, "and")} ${SIDE_WORDS[side]} ${cut(anchor)} inside the area the engine works ` +
          `in; ${send ? `send instead ${JSON.stringify(send)}` : "name another neighbour"}`,
        "model",
        { ...opOf(r), ids: [...ids, anchor].map((id) => cut(id)), ...(send ? { send } : {}) },
      );
    }
    const taken = scene.hits(slot, (id) => !skip.has(id));
    if (taken.length > 0)
      throw liesThere(r, ids, side, anchor, taken, sendSide({ ...r, ids }, side, anchor, { op: "move", ids }));
    const dx = slot.x - group.x;
    const dy = slot.y - group.y;
    // where it stands already: nothing changes, and nothing is said
    if (dx === 0 && dy === 0) return;
    for (const id of ids) {
      if (follow.has(id)) continue;
      scene.set(id, shifted(scene.box(id), dx, dy));
      touched.set(id, r);
      format.push(`moved ${cut(id)} ${SIDE_WORDS[side]} ${cut(anchor)}`);
    }
    for (const i of [...follow].sort(byIdOrder)) {
      scene.set(i, shifted(scene.box(i), dx, dy));
      touched.set(i, r);
      const [a, b] = pairOf(i)!;
      format.push(`moved ${cut(i)} with ${cut(a)} and ${cut(b)}`);
    }
    for (const i of [...reseat].sort(byIdOrder)) {
      const pair = pairOf(i)!;
      const seat = seatOnPair(pair, scene.box(i), before.get(i)?.arrangement);
      if (!seat.ok) throw parted(r, i, pair, "the move");
      if (seat.box.x !== scene.box(i).x || seat.box.y !== scene.box(i).y) {
        scene.set(i, seat.box);
        touched.set(i, r);
        format.push(`re-seated ${cut(i)} on ${cut(pair[0])} and ${cut(pair[1])}`);
      }
    }
  }

  /** `grouping`: the move names `outer`, which is drawn around `behind`, but not those */
  function leftBehind(r: PlaceRequest, outer: string, behind: readonly string[]): EngineRefusal {
    const them = behind.length === 1 ? "it" : "them";
    return new EngineRefusal(
      "grouping",
      `${at(r)}${cut(outer)} is drawn around ${idList(behind, NAMED, "and")}, and the move would leave ${them} behind; ` +
        `name ${them} in the move too, or a person moves them in ${MODELER}`,
      "model",
      { ...opOf(r), ids: [outer, ...behind.slice(0, NAMED)].map((id) => cut(id)) },
    );
  }

  /**
   * `no-room`: `taken` lies on `side` of `anchor`, where the move would put
   * `ids`; named by its teams, flows and notes, or by its interactions when
   * nothing else lies there; with the op to send instead where another side
   * passes (`send`)
   */
  function liesThere(
    r: PlaceRequest,
    ids: readonly string[],
    side: Side,
    anchor: string,
    taken: readonly string[],
    send: Record<string, unknown> | undefined,
  ): EngineRefusal {
    const shapes = taken.filter((id) => scene.kind(id) !== "interaction");
    const named = shapes.length > 0 ? shapes : taken;
    return new EngineRefusal(
      "no-room",
      `${at(r)}${idList(named, FEW, "and")} ${named.length === 1 ? "lies" : "lie"} ${SIDE_WORDS[side]} ${cut(anchor)}, where ` +
        `${idList(ids, FEW, "and")} would go; ` +
        (send
          ? `send instead ${JSON.stringify(send)}`
          : `name another neighbour, or a person makes room in ${MODELER}`),
      "model",
      { ...opOf(r), ids: [...ids, anchor, ...named.slice(0, FEW)].map((id) => cut(id)), ...(send ? { send } : {}) },
    );
  }

  /** the teams placed where `rect` lies that can be a party to an interaction there */
  const teamsAt = (rect: Rect): string[] =>
    partiesAmong(scene.hits(rect, (_, kind) => kind === "team").map((id) => ({ id, box: scene.box(id) }))).map(
      (team) => team.id,
    );

  const seats = new Seats(teamsAt);
  /** the seat of an interaction of `size` on `pair` (in reading order) as the teams stand, the way they faced */
  const seatOnPair = (pair: readonly [string, string], size: Size, arrangement?: "stacked" | "side-by-side") =>
    seats.on({ id: pair[0], box: scene.box(pair[0]) }, { id: pair[1], box: scene.box(pair[1]) }, size, arrangement);

  /**
   * `pair-broken`: the change would part `interaction` from its teams, or, for
   * one that connected no pair (`pair` undefined), connect it to the teams `now`
   * names, or change where it sits. Moving the pair together is a way out only
   * where that takes neither team out of one drawn around it.
   */
  function parted(
    r: { readonly op: number; readonly kind: string } | undefined,
    interaction: string,
    pair: readonly [string, string] | undefined,
    what: string,
    now?: readonly [string, string],
  ): EngineRefusal {
    const i = cut(interaction);
    const teams = pair && `${cut(pair[0])} and ${cut(pair[1])}`;
    const nested = pair?.some((id) => scene.around(id).some((outer) => !pair.includes(outer)));
    const message = pair
      ? `${what} would part ${i} from ${teams}; ${nested ? "" : `move ${teams} together, or `}remove ${i} first`
      : `${what} would ${now ? `connect ${i} to ${cut(now[0])} and ${cut(now[1])}, which it did not connect` : `change the teams ${i} sits on, and it connects no pair`}; ` +
        `a person places it in ${MODELER}, or remove it first`;
    return new EngineRefusal("pair-broken", `${r ? at(r) : ""}${message}`, "model", {
      ...(r ? opOf(r) : {}),
      ids: [interaction, ...(pair ?? now ?? [])].map((id) => cut(id)),
    });
  }

  // ── connects ────────────────────────────────────────────────────────────

  function connect(r: PlaceRequest & { kind: "connect" }): void {
    const interaction = scene.element(r.id) as InteractionShape | undefined;
    // an interaction that has a place already (one the batch did not add) is the operations' business, not the pass's
    if (!interaction || scene.kind(r.id) !== "interaction" || !scene.unplaced.has(r.id)) return;
    const [p, q] = r.ends;
    ensurePlaced(p);
    ensurePlaced(q);
    const a = scene.team(p);
    const b = scene.team(q);
    const xaas = interaction.mode === "x-as-a-service";
    if (!a || !b || p === q) {
      throw new EngineRefusal(
        "not-facing",
        `${at(r)}an interaction sits between two teams; ${cut(p)} and ${cut(q)} are not two teams`,
        "model",
        { ...opOf(r), ids: [cut(p), cut(q)] },
      );
    }
    // a second interaction on a pair
    const key = PairEnds.keyOf(p, q);
    const existing = indexBefore().byPair.get(key);
    if (existing !== undefined) throw pairExists(r, existing, before.get(existing)!.between!, interaction.mode);
    for (const [id, pair] of seated)
      if (PairEnds.keyOf(...pair) === key) throw pairExists(r, id, pair, interaction.mode);

    // E19 (a): a platform below a stream-aligned team it does not reach widens toward it
    if (xaas && a.type === "platform" && b.type === "stream-aligned") widen(r, a, b);

    const face = facing(scene.box(p), scene.box(q));
    if (face === undefined) throw notFacing(r, p, q, interaction.mode, "do not face each other");
    const [upper, lower] = face.aFirst ? [a, b] : [b, a];
    if (xaas && face.arrangement === "side-by-side") {
      throw notFacing(
        r,
        p,
        q,
        interaction.mode,
        "sit side by side",
        "an x-as-a-service needs its provider below the team it serves, and",
      );
    }
    if (xaas && upper.type === "platform") {
      throw direction(
        r,
        `the platform ${cut(upper.id)} sits above ${cut(lower.id)}, so the x-as-a-service would read as ` +
          `${cut(lower.id)} providing to a platform; a platform provides from below the team it serves`,
      );
    }
    if (xaas && upper.id === p) {
      throw direction(
        r,
        `${cut(p)} sits above ${cut(q)}, so the x-as-a-service would read as ${cut(q)} providing to ${cut(p)}; ` +
          "the provider sits below the team it serves",
      );
    }
    const seat = seatOnPair([upper.id, lower.id], interaction.size);
    if (!seat.ok) {
      const why =
        seat.why === "between"
          ? `: ${cut(seat.team)} lies between them`
          : seat.why === "gap"
            ? ": their gap is wider than the interaction"
            : "";
      throw notFacing(r, p, q, interaction.mode, `do not face each other${why}`);
    }
    const other = scene.hits(seat.box, (id, kind) => kind === "interaction" && id !== r.id)[0];
    if (other !== undefined) {
      throw new EngineRefusal(
        "no-room",
        `${at(r)}${cut(other)} already sits where ${cut(r.id)} would sit between ${cut(p)} and ${cut(q)}; ` +
          `move one of the teams first, or a person moves ${cut(other)} in ${MODELER}`,
        "model",
        { ...opOf(r), ids: [cut(other), cut(p), cut(q)] },
      );
    }
    scene.set(r.id, seat.box);
    touched.set(r.id, r);
    seated.set(r.id, [upper.id, lower.id]);
    format.push(`seated ${cut(r.id)} on ${cut(upper.id)} and ${cut(lower.id)}`);
  }

  /** E19 (a): `platform` grows in width only, to reach `team` above it; what it then covers is pushed below it */
  function widen(r: PlaceRequest, platform: TeamNode, team: TeamNode): void {
    const p = Box.of(platform);
    const t = Box.of(team);
    if (p.y < t.bottom) return; // not wholly below: no width makes them face
    if (p.x < t.right && t.x < p.right) return; // it reaches already
    const x0 = Math.min(p.x, t.x);
    const wide = { x: x0, y: p.y, width: Math.max(p.right, t.right) - x0, height: p.height };
    const own = new Set(interactionsOf(platform.id));
    const what = `widening ${cut(platform.id)} to reach ${cut(team.id)}`;
    const [outer] = scene.around(platform.id);
    const inner = outer === undefined ? scene.inside(platform.id) : [platform.id];
    if (inner.length > 0) {
      throw new EngineRefusal(
        "grouping",
        `${at(r)}${cut(outer ?? platform.id)} is drawn around ${idList(inner, FEW, "and")}, and ${what} would take ` +
          `${inner.length === 1 ? "it" : "them"} out; a person resizes it in ${MODELER}`,
        "model",
        { ...opOf(r), ids: [outer ?? platform.id, ...inner.slice(0, FEW)].map((id) => cut(id)) },
      );
    }
    const covered = scene.hits(wide, (id, kind) => kind === "interaction" && !own.has(id))[0];
    if (covered !== undefined) throw parted(r, covered, pairOf(covered), what);
    const tried = push(wide, platform.id, "down");
    if (!tried.ok && tried.why !== "pair") {
      const much = {
        bound: "would push what it covers outside the area the engine works in",
        count: `would push more than ${MAX_PUSHED} elements below it`,
        grouping: "would push a team out of the one drawn around it",
      }[tried.why];
      const code = tried.why === "grouping" ? "grouping" : "no-room";
      throw new EngineRefusal(code, `${at(r)}${what} ${much}; a person resizes it in ${MODELER}`, "model", {
        ...opOf(r),
        ids: [cut(platform.id), cut(team.id)],
      });
    }
    if (!tried.ok) throw parted(r, tried.interaction, tried.pair, what);
    scene.set(platform.id, wide);
    touched.set(platform.id, r);
    format.push(`widened ${cut(platform.id)} to reach ${cut(team.id)}`);
    commit(tried.push, "down", r);
  }

  /**
   * Why the interaction on `pair` (in reading order) cannot become `mode` with
   * `ends` (an x-as-a-service's provider first) the way it sits, by the rules a
   * connect keeps; undefined when it can. Only then is its `set` offered.
   */
  function cannotBecome(
    existing: string,
    pair: readonly [string, string],
    mode: InteractionMode,
    ends: readonly [string, string],
  ): string | undefined {
    if (mode !== "x-as-a-service") return undefined;
    const [upper, lower] = pair;
    const face = facing(scene.box(upper), scene.box(lower));
    const arrangement = face?.arrangement ?? before.get(existing)?.arrangement;
    const cannot = `it cannot become an x-as-a-service`;
    if (arrangement !== "stacked") {
      return `${cannot}: ${cut(upper)} and ${cut(lower)} sit side by side, and an x-as-a-service needs its provider below the team it serves`;
    }
    if (scene.team(upper)?.type === "platform") {
      return `${cannot}: the platform ${cut(upper)} sits above ${cut(lower)}, and a platform provides from below the team it serves`;
    }
    if (ends[0] !== lower) {
      return `${cannot} from ${cut(ends[0])} to ${cut(ends[1])}: ${cut(upper)} sits above ${cut(lower)}, and the provider sits below the team it serves`;
    }
    return undefined;
  }

  const pairExists = (
    r: PlaceRequest & { kind: "connect" },
    existing: string,
    pair: readonly [string, string],
    mode: InteractionMode,
  ): EngineRefusal => {
    const current = (scene.element(existing) as InteractionShape).mode;
    const cannot = cannotBecome(existing, pair, mode, r.ends);
    const send =
      cannot === undefined && current !== mode && whole(existing)
        ? { op: "set", id: existing, set: { mode } }
        : undefined;
    const tail =
      cannot !== undefined
        ? `; ${cannot}; a person moves one of them in ${MODELER}`
        : send
          ? `; send instead ${JSON.stringify(send)}`
          : current === mode
            ? mode === "x-as-a-service"
              ? `; it is an x-as-a-service from ${cut(pair[1])} already`
              : `; it is ${mode} already`
            : "";
    return new EngineRefusal(
      "pair-exists",
      `${at(r)}${cut(existing)} already connects ${cut(pair[0])} and ${cut(pair[1])}${tail}`,
      "model",
      { ...opOf(r), ids: [cut(existing), cut(pair[0]), cut(pair[1])], ...(send ? { send } : {}) },
    );
  };

  /**
   * The move to send first that would itself pass, and the connect after it:
   * tried in a copy of the pass. Never one of a team drawn inside another: it
   * would take the team out.
   */
  function sendFirst(
    r: PlaceRequest & { kind: "connect" },
    mode: InteractionMode,
  ): Record<string, unknown> | undefined {
    if (!hints) return undefined;
    const [p, q] = r.ends;
    const tries: [string, Side, string][] =
      mode === "x-as-a-service"
        ? [
            [p, "below", q],
            [q, "above", p],
          ]
        : [
            [q, "rightOf", p],
            [q, "below", p],
            [q, "leftOf", p],
            [q, "above", p],
            [p, "rightOf", q],
            [p, "below", q],
            [p, "leftOf", q],
            [p, "above", q],
          ];
    const ends = new Map([...before, ...endsOfSeated()]);
    for (const [mover, side, anchor] of tries) {
      if (!whole(mover) || !whole(anchor) || scene.around(mover).length > 0) continue;
      try {
        pass(
          doc,
          scene.fork(),
          [
            { kind: "move", ids: [mover], op: 0, hint: { side, anchor } },
            { kind: "connect", id: r.id, op: 1, ends: r.ends },
          ],
          { fresh: new Set(scene.unplaced), before: ends, hints: false },
        );
        return { op: "move", ids: [mover], [side]: anchor };
      } catch {
        // not this one
      }
    }
    return undefined;
  }

  /** the new interactions seated so far, as ends */
  function endsOfSeated(): [string, InteractionEnds][] {
    return [...seated].map(([id, between]) => [
      id,
      { index: -1, id, seating: "seated", between, overlaps: [...between] } as InteractionEnds,
    ]);
  }

  function withSend(
    r: PlaceRequest & { kind: "connect" },
    code: string,
    what: string,
    mode: InteractionMode,
  ): EngineRefusal {
    const send = sendFirst(r, mode);
    const [p, q] = r.ends;
    const details: RefusalDetails = { ...opOf(r), ids: [cut(p), cut(q)], ...(send ? { send } : {}) };
    const tail = send
      ? `; send instead ${JSON.stringify(send)}, then this connect again`
      : `; a person resizes or moves one of them in ${MODELER}`;
    return new EngineRefusal(code, `${at(r)}${what}${tail}`, "model", details);
  }

  const notFacing = (
    r: PlaceRequest & { kind: "connect" },
    p: string,
    q: string,
    mode: InteractionMode,
    how: string,
    lead?: string,
  ): EngineRefusal => withSend(r, "not-facing", `${lead ? `${lead} ` : ""}${cut(p)} and ${cut(q)} ${how}`, mode);

  const direction = (r: PlaceRequest & { kind: "connect" }, what: string): EngineRefusal =>
    withSend(r, "direction", what, "x-as-a-service");

  // ── the pass ────────────────────────────────────────────────────────────

  for (const r of requests) {
    if (r.kind === "add") placeAdd(r);
    else if (r.kind === "move") placeMove(r);
    else connect(r);
  }
  // an element the batch added without a request of its own goes by its default
  if (!options.alone) for (const id of [...scene.unplaced].sort(byIdOrder)) placeAdd({ kind: "add", id, op: -1 });

  // nothing outside the bounds: every slot and push above stops short of them, so this is a net
  const changed = scene.changed();
  for (const list of [doc.nodes, doc.interactions, doc.flows, doc.annotations]) {
    for (const e of list) {
      const box = changed.get(e.id);
      if (box !== undefined && !new Rectangle(box).within(BOUND)) throw new OutOfBounds(e.id).after("the placement");
    }
  }

  // the pair invariant: every interaction connects what it connected, in the same order
  const after = endsAfter(doc, scene, new Set([...[...before.keys()].filter((id) => scene.has(id)), ...seated.keys()]));
  const broken: string[] = [];
  for (const [id, e] of before) if (after.has(id) && !PairEnds.same(e, after.get(id))) broken.push(id);
  for (const [id, between] of seated) {
    const e = after.get(id);
    if (e?.seating !== "seated" || e.between?.[0] !== between[0] || e.between?.[1] !== between[1]) broken.push(id);
  }
  if (broken.length > 0) {
    const first = broken.sort(byIdOrder)[0]!;
    const e = brokenPair(first, pairOf(first), after.get(first));
    const more = broken.length > 1 ? `; it would part ${idList(broken.slice(1), 3)} as well` : "";
    throw new EngineRefusal(e.code, `${e.message}${more}`, e.category, e.details);
  }
  return format;

  /**
   * `pair-broken` for `interaction`, which connected `pair` and would connect
   * what `now` says, put on the request that caused it: the one that placed or
   * moved an element that would come between the two (named, with a way out
   * for that request: for an add or move next to a neighbour the op to send
   * instead where the batch passes with another side, sendBatch), else the one
   * that moved the interaction or one of its teams.
   */
  function brokenPair(
    interaction: string,
    pair: readonly [string, string] | undefined,
    now: InteractionEnds | undefined,
  ): EngineRefusal {
    const come = [...(now?.between ?? []), ...(now?.overlaps ?? [])].filter(
      (id) => !pair?.includes(id) && touched.has(id),
    );
    const intruder = come[0];
    if (intruder !== undefined) {
      const r = touched.get(intruder)!;
      const moving = r.kind === "move" ? [...new Set(r.ids)].filter((id) => scene.has(id)) : [];
      const send =
        r.kind === "add"
          ? sendBatch(r, [r.id], r.skeleton)
          : r.kind === "move"
            ? sendBatch(r, moving, { op: "move", ids: moving })
            : undefined;
      const way = send
        ? `send instead ${JSON.stringify(send)}`
        : r.kind === "add"
          ? `name another neighbour for ${cut(r.id)}`
          : r.kind === "move"
            ? "name another neighbour for the move"
            : `a person places the teams in ${MODELER}`;
      const i = cut(interaction);
      const message =
        pair !== undefined
          ? `${cut(intruder)} would come between ${cut(pair[0])} and ${cut(pair[1])} and part ${i} from them; ${way}`
          : `with ${cut(intruder)} where the placement puts it, ${i} would connect ` +
            `${now?.between ? `${cut(now.between[0])} and ${cut(now.between[1])}` : "teams"}, which it did not ` +
            `connect; ${send ? way : `${way}, or a person places ${i} in ${MODELER}`}`;
      return new EngineRefusal("pair-broken", `${at(r)}${message}`, "model", {
        ...opOf(r),
        ids: [interaction, ...(pair ?? now?.between ?? []), intruder].map((id) => cut(id)),
        ...(send ? { send } : {}),
      });
    }
    const by = [interaction, ...(pair ?? [])].map((id) => touched.get(id)).find((t) => t !== undefined);
    return parted(by, interaction, pair, "the placement", now?.between);
  }
}
