/**
 * The Team Topology layout modes (docs/local-designiq-phase-2.md, 3.5): what
 * `layout_model` does to a topology. No mode resizes a team but a platform
 * redraw widens, and after each one every interaction connects the teams it
 * connected, in the same order, or the mode refuses `pair-broken` naming the
 * first it would part. Pure.
 *
 * - **repair** moves no team: it re-seats every seated or corridor interaction
 *   on its pair by the measured rule (arrange.ts seatOf), where the seat lies on
 *   those two teams and no third. One in a corridor it cannot seat stays, with a
 *   note; one seated where its teams do not face each other stays as it is. On a
 *   modeler-made file every interaction sits on its seat already, so `repair`
 *   writes the bytes it read (K-TT).
 * - **tidy** separates overlapping teams in reading order, each the smallest
 *   way off the teams it overlaps (right, down, left or up, the house gap
 *   apart: 60 beside, 54 below in columns, 30 in lanes) that keeps every pair
 *   of its own facing, covers no other interaction and runs into no team it
 *   did not overlap; where no way does, along the arrangement (columns:
 *   right; lanes: down), for the final check to refuse. Then an interaction
 *   moves with its teams when both moved alike, or is re-seated.
 * - **redraw** draws the detected arrangement again: the stream-aligned teams as
 *   columns or lanes from where the first one stands (in columns a team an
 *   enabling team works with first, one with a complicated-subsystem team last;
 *   in lanes one a platform serves last), the platforms in a row below them, the
 *   enabling teams left, the complicated-subsystem teams right, the flows above,
 *   every interaction seated again, every annotation with what it is on. Where
 *   that drawing, every team at its size, would part a pair in columns where a
 *   platform serves a column (an x-as-a-service), redraw draws once more with
 *   those platforms first in their row and each widened, in width only, to the
 *   far edge of every column it serves and would not reach at its width, where
 *   that width seats them (E19 (a)), so it lies under every column it serves
 *   (and those between them); a column left of where the row puts the platform
 *   (another platform lies below it) is `pair-broken`, naming both. A drawing
 *   that parts no pair is not drawn again.
 *
 * `tidy` and `redraw` refuse a topology in which a team is drawn around others
 * (`grouping`, grouping.ts): both would take the inner teams out.
 *
 * No mode puts an element outside the engine's bounds (arrange.ts BOUND): it
 * refuses `no-room` instead.
 */
import { type Arrangement, type InteractionEnds, partiesAmong } from "@designiq/notations/team-topology";
import {
  cut,
  EngineRefusal,
  idList,
  isEngineRefusal,
  type Rect,
  Rectangle,
  RectIndex,
  type Size,
  SWEEP_TRIES,
  type ToolWords,
} from "@miragon/modeler-operations";
import type { TeamType } from "@miragon/team-topologies-schema-model";

import {
  arrangementOf,
  bottom,
  BOUND,
  boundsOf,
  COLUMN_GAP,
  type Direction,
  endsOf,
  LANE_GAP,
  NOTE_GAP,
  ORIGIN,
  rectOf,
  right,
  roundedLine,
  sameEnds,
  seatOf,
  seatOn,
  SIDE_GAP,
  STACK_GAP,
  stepPast,
  teamSize,
} from "./arrange.ts";
import type { TeamNode, TtDocument } from "./draft.ts";
import { Grouping } from "./grouping.ts";

/** the modeler, where a person does what the engine does not */
const MODELER = "the Team Topology modeler";

export interface LayoutResult {
  readonly format: string[];
  readonly notes: string[];
}

const byIdOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: { id: string }, b: { id: string }): number => byIdOrder(a.id, b.id);

/** an index of the teams' boxes as they stand, and the teams it finds where a rect lies that can be a party to it */
function teamsIndex(teams: readonly TeamNode[]): (rect: Rect) => string[] {
  const index = new RectIndex<string>();
  for (const t of teams) index.add(rectOf(t), t.id);
  return (rect) =>
    partiesAmong(index.all(rect).map((hit) => ({ id: hit.value, box: hit.rect }))).map((team) => team.id);
}

const moveTo = (e: { position: { x: number; y: number } }, rect: Rect): void => {
  e.position = { x: rect.x, y: rect.y };
};

/**
 * The first interaction (by id) whose ends after a mode differ from `before`,
 * with every other one, or undefined when every pair is kept.
 */
function partedPairs(
  doc: TtDocument,
  before: ReadonlyMap<string, InteractionEnds>,
):
  | {
      first: string;
      pair: readonly [string, string] | undefined;
      now: readonly [string, string] | undefined;
      others: string[];
    }
  | undefined {
  const after = endsOf(doc);
  const broken = [...before.keys()].filter((id) => !sameEnds(before.get(id), after.get(id))).sort(byIdOrder);
  if (broken.length === 0) return undefined;
  const [first, ...others] = broken as [string, ...string[]];
  return { first, pair: before.get(first)?.between, now: after.get(first)?.between, others };
}

const pairWords = (pair: readonly [string, string] | undefined): string =>
  pair ? ` on ${cut(pair[0])} and ${cut(pair[1])}` : "";

/** what a mode would do to an interaction that connected no pair: connect it to `now`, which it did not connect */
const connectWords = (interaction: string, now: readonly [string, string] | undefined): string =>
  `connect ${cut(interaction)} to ${now ? `${cut(now[0])} and ${cut(now[1])}` : "two teams"}, which it did not connect`;
const alsoWords = (others: readonly string[]): string => (others.length > 0 ? `; so would ${idList(others, 3)}` : "");

/** `no-room`: `mode` would put `id` outside the engine's bounds */
const noRoomFor = (mode: string, id: string): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    `${mode} finds no room for ${cut(id)} inside the area the engine works in; a person moves the teams in ${MODELER}`,
    "model",
    { ids: [cut(id)] },
  );

// ── repair ──────────────────────────────────────────────────────────────────

/** repair: every seated or corridor interaction on its seat, where it can sit; no team moves */
export function repair(doc: TtDocument, before: ReadonlyMap<string, InteractionEnds>): LayoutResult {
  const teams = new Map(doc.nodes.map((t) => [t.id, t]));
  const teamsAt = teamsIndex(doc.nodes);
  const format: string[] = [];
  const notes: string[] = [];
  for (const i of [...doc.interactions].sort(byId)) {
    const ends = before.get(i.id);
    if (ends?.between === undefined) continue;
    const [a, b] = ends.between.map((id) => teams.get(id)!) as [TeamNode, TeamNode];
    const seat = seatOn({ id: a.id, box: rectOf(a) }, { id: b.id, box: rectOf(b) }, i.size, teamsAt, ends.arrangement);
    if (seat.ok) {
      if (seat.rect.x !== i.position.x || seat.rect.y !== i.position.y) {
        moveTo(i, seat.rect);
        format.push(`re-seated ${cut(i.id)} on ${cut(a.id)} and ${cut(b.id)}`);
      }
      continue;
    }
    // a seated one sits on both teams already: it stays as it is
    if (ends.seating !== "corridor") continue;
    const why =
      seat.why === "gap"
        ? `their gap is wider than it, so it cannot sit on both; a person moves them closer in ${MODELER}`
        : seat.why === "between"
          ? `${cut(seat.team)} lies where it would sit; a person moves one of the three in ${MODELER}`
          : `they do not face each other, so it cannot sit on both; a person moves one of them in ${MODELER}`;
    notes.push(`left ${cut(i.id)} between ${cut(a.id)} and ${cut(b.id)}: ${why}`);
  }
  const parted = partedPairs(doc, before);
  if (parted !== undefined) {
    throw new EngineRefusal(
      "unexpected-change",
      `repair would part ${cut(parted.first)}${pairWords(parted.pair)}; nothing was written`,
      "internal",
    );
  }
  return { format, notes };
}

// ── tidy ────────────────────────────────────────────────────────────────────

/**
 * What follows the teams a mode moved (`was`: the boxes of the teams and flows
 * before it). An interaction is re-seated on its pair where its teams moved
 * apart, or wherever it can be when `reseatAll`; one whose teams moved alike
 * that is not re-seated moves with them; any other stays, for the final check
 * to refuse. An annotation moves with what it is on.
 */
function follow(
  doc: TtDocument,
  before: ReadonlyMap<string, InteractionEnds>,
  was: ReadonlyMap<string, Rect>,
  reseatAll: boolean,
): string[] {
  const format: string[] = [];
  const teams = new Map(doc.nodes.map((t) => [t.id, t]));
  const teamsAt = teamsIndex(doc.nodes);
  const still = { dx: 0, dy: 0 };
  const moved = new Map<string, { dx: number; dy: number }>();
  for (const e of [...doc.nodes, ...doc.flows]) {
    const old = was.get(e.id);
    if (old && (old.x !== e.position.x || old.y !== e.position.y)) {
      moved.set(e.id, { dx: e.position.x - old.x, dy: e.position.y - old.y });
    }
  }
  for (const i of [...doc.interactions].sort(byId)) {
    const ends = before.get(i.id);
    const pair = ends?.between;
    if (pair === undefined) continue;
    const [da, db] = [moved.get(pair[0]) ?? still, moved.get(pair[1]) ?? still];
    const alike = da.dx === db.dx && da.dy === db.dy;
    const stays = alike && da.dx === 0 && da.dy === 0;
    if (stays && !reseatAll) continue;
    if (reseatAll || !alike) {
      const [a, b] = pair.map((id) => teams.get(id)!) as [TeamNode, TeamNode];
      const seat = seatOn(
        { id: a.id, box: rectOf(a) },
        { id: b.id, box: rectOf(b) },
        i.size,
        teamsAt,
        ends?.arrangement,
      );
      if (seat.ok) {
        const d = { dx: seat.rect.x - i.position.x, dy: seat.rect.y - i.position.y };
        if (d.dx !== 0 || d.dy !== 0) {
          moveTo(i, seat.rect);
          moved.set(i.id, d);
          format.push(`re-seated ${cut(i.id)} on ${cut(a.id)} and ${cut(b.id)}`);
        }
        continue;
      }
    }
    if (!alike || stays) continue;
    i.position = { x: i.position.x + da.dx, y: i.position.y + da.dy };
    moved.set(i.id, da);
    format.push(`moved ${cut(i.id)} with ${cut(pair[0])} and ${cut(pair[1])}`);
  }
  for (const n of [...doc.annotations].sort(byId)) {
    const on = n.attachedTo;
    const d = on === undefined ? undefined : moved.get(on);
    if (on === undefined || d === undefined) continue;
    n.position = { x: n.position.x + d.dx, y: n.position.y + d.dy };
    format.push(`moved ${cut(n.id)} with ${cut(on)}`);
  }
  return format;
}

/** the ways tidy tries to move a team off its overlaps, the arrangement's own first: the order breaks a tie */
const TIDY_WAYS: Readonly<Record<"columns" | "lanes", readonly Direction[]>> = {
  columns: ["right", "down", "left", "up"],
  lanes: ["down", "right", "up", "left"],
};

/**
 * tidy: overlapping teams apart in reading order, each the smallest way that
 * keeps its pairs (else along the arrangement); their interactions follow
 */
export function tidy(doc: TtDocument, before: ReadonlyMap<string, InteractionEnds>, words: ToolWords): LayoutResult {
  const grouping = Grouping.first(doc.nodes);
  if (grouping !== undefined) throw grouping.refusal("tidy", words);
  const orientation = arrangementOf(doc.nodes).orientation;
  const columns = orientation === "columns";
  const was = new Map(doc.nodes.map((t) => [t.id, rectOf(t)]));
  const reading = [...doc.nodes].sort((a, b) =>
    columns
      ? a.position.x - b.position.x || a.position.y - b.position.y || byId(a, b)
      : a.position.y - b.position.y || a.position.x - b.position.x || byId(a, b),
  );
  const teams = new Map(doc.nodes.map((t) => [t.id, t]));
  /** the teams separated so far, at their new places; the others wait where they were read */
  const kept = new RectIndex<TeamNode>();
  const waiting = new RectIndex<TeamNode>();
  for (const t of doc.nodes) waiting.add(rectOf(t), t);
  const done = new Set<string>();
  const interactions = new RectIndex<string>();
  for (const i of doc.interactions) interactions.add(rectOf(i), i.id);
  /** each team's interactions with a pair, as read */
  const own = new Map<string, { id: string; size: Rect; ends: InteractionEnds }[]>();
  for (const i of doc.interactions) {
    const ends = before.get(i.id);
    if (ends?.between === undefined) continue;
    for (const t of new Set(ends.between)) {
      const list = own.get(t) ?? [];
      list.push({ id: i.id, size: rectOf(i), ends });
      own.set(t, list);
    }
  }
  const boxNow = (id: string): Rect => rectOf(teams.get(id)!);
  const teamsOver = (rect: Rect, self: string): Set<string> => {
    const out = new Set<string>();
    for (const h of kept.all(rect)) if (h.value.id !== self) out.add(h.value.id);
    for (const h of waiting.all(rect)) if (!done.has(h.value.id) && h.value.id !== self) out.add(h.value.id);
    return out;
  };
  const gapOf = (dir: Direction): number =>
    dir === "right" || dir === "left" ? SIDE_GAP : columns ? STACK_GAP : LANE_GAP;

  /** `start` moved toward `dir` past every separated team it covers, or undefined where it leaves the bounds */
  const clear = (start: Rect, dir: Direction): Rect | undefined => {
    const gap = gapOf(dir);
    let rect = start;
    for (let n = 0; n <= doc.nodes.length; n++) {
      if (!new Rectangle(rect).within(BOUND)) return undefined;
      const hits = kept.all(rect).map((h) => h.rect);
      if (hits.length === 0) return rect;
      rect =
        dir === "right"
          ? { ...rect, x: Math.round(Math.max(...hits.map(right)) + gap) }
          : dir === "left"
            ? { ...rect, x: Math.round(Math.min(...hits.map((h) => h.x)) - gap - rect.width) }
            : dir === "down"
              ? { ...rect, y: Math.round(Math.max(...hits.map(bottom)) + gap) }
              : { ...rect, y: Math.round(Math.min(...hits.map((h) => h.y)) - gap - rect.height) };
    }
    return undefined;
  };

  /** whether `t` at `rect` keeps every pair of its own facing as it faced, near enough to seat on both */
  const keepsPairs = (t: TeamNode, rect: Rect): boolean =>
    (own.get(t.id) ?? []).every(({ size, ends }) => {
      const [a, b] = ends.between!.map((id) => (id === t.id ? rect : boxNow(id))) as [Rect, Rect];
      const seat = seatOf(a, b, size);
      return (
        seat !== undefined &&
        seat.facing.aFirst &&
        seat.facing.arrangement === ends.arrangement &&
        new Rectangle(seat).overlaps(a) &&
        new Rectangle(seat).overlaps(b)
      );
    });

  /** whether `t` at `rect` covers an interaction that is not its own and that its old box did not cover */
  const coversOther = (t: TeamNode, rect: Rect, old: Rect): boolean => {
    const mine = new Set((own.get(t.id) ?? []).map((i) => i.id));
    return interactions.all(rect).some((h) => !mine.has(h.value) && !new Rectangle(old).overlaps(h.rect));
  };

  const format: string[] = [];
  for (const t of reading) {
    const old = rectOf(t);
    const hit = kept.first(old)?.value;
    if (hit !== undefined) {
      const overlapped = teamsOver(old, t.id);
      const ways = TIDY_WAYS[orientation].map((dir) => ({ dir, rect: clear(old, dir) }));
      const fits = (rect: Rect): boolean =>
        [...teamsOver(rect, t.id)].every((id) => overlapped.has(id)) &&
        keepsPairs(t, rect) &&
        !coversOther(t, rect, old);
      const moved = (r: Rect): number => Math.abs(r.x - old.x) + Math.abs(r.y - old.y);
      const best = ways
        .filter((w): w is { dir: Direction; rect: Rect } => w.rect !== undefined && fits(w.rect))
        .sort((a, b) => moved(a.rect) - moved(b.rect))[0];
      // no way keeps every pair: along the arrangement, for the final check to name the pair it parts
      const chosen = best ?? ways[0]!;
      if (chosen.rect === undefined) throw noRoomFor("tidy", t.id);
      t.position = { x: chosen.rect.x, y: chosen.rect.y };
      format.push(`moved ${cut(t.id)} ${chosen.dir}, off its overlap with ${cut(hit.id)}`);
    }
    kept.add(rectOf(t), t);
    done.add(t.id);
  }
  if (format.length === 0) return { format, notes: [] };
  format.push(...follow(doc, before, was, false));
  const parted = partedPairs(doc, before);
  if (parted !== undefined) {
    const [a, b] = parted.pair ?? [];
    const what =
      a !== undefined && b !== undefined
        ? `part ${cut(parted.first)} from ${cut(a)} and ${cut(b)}; move ${cut(a)} or ${cut(b)} with ${words.edit} first`
        : `${connectWords(parted.first, parted.now)}; a person places it in ${MODELER}, or remove it with ` +
          `${words.edit} first`;
    throw new EngineRefusal(
      "pair-broken",
      `tidy: separating the teams would ${what}, then tidy again${alsoWords(parted.others)}`,
      "model",
      { ids: [parted.first, ...(parted.pair ?? parted.now ?? [])].map((id) => cut(id)) },
    );
  }
  return { format, notes: [] };
}

// ── redraw ──────────────────────────────────────────────────────────────────

/** an x-as-a-service from a platform to the column above it, as the ends before the mode read it */
interface ColumnWork {
  readonly interaction: string;
  readonly column: string;
  readonly size: Size;
  readonly arrangement: Arrangement | undefined;
}

/**
 * Each platform's x-as-a-service interactions with the stream-aligned teams
 * above it (the column first in their ends, the platform second, not side by
 * side), by the platform's id, in the order of the interactions' ids: the
 * columns it serves, toward which E19 (a) widens a platform, and no other
 * interaction (a collaboration or a facilitating one widens nothing)
 */
function columnWorks(doc: TtDocument, before: ReadonlyMap<string, InteractionEnds>): Map<string, ColumnWork[]> {
  const typeOf = new Map(doc.nodes.map((t) => [t.id, t.type]));
  const served = new Map(doc.interactions.filter((i) => i.mode === "x-as-a-service").map((i) => [i.id, i.size]));
  const out = new Map<string, ColumnWork[]>();
  for (const id of [...before.keys()].sort(byIdOrder)) {
    const e = before.get(id)!;
    const size = served.get(id);
    if (e.between === undefined || e.arrangement === "side-by-side" || size === undefined) continue;
    const [column, platform] = e.between;
    if (typeOf.get(column) !== "stream-aligned" || typeOf.get(platform) !== "platform") continue;
    const list = out.get(platform) ?? [];
    list.push({ interaction: id, column, size, arrangement: e.arrangement });
    out.set(platform, list);
  }
  return out;
}

/** every element's position and size, as references: no mode changes one in place, so they bring the element back */
function snapshot(doc: TtDocument): () => void {
  const kept: [{ position: { x: number; y: number }; size: Size }, { x: number; y: number }, Size][] = [];
  for (const list of [doc.nodes, doc.interactions, doc.flows, doc.annotations]) {
    for (const e of list) kept.push([e, e.position, e.size]);
  }
  return () => {
    for (const [e, position, size] of kept) {
      e.position = position;
      e.size = size;
    }
  };
}

/**
 * redraw: the detected arrangement drawn again, ordered so the pairs face each
 * other, every team at its size. Where that drawing would part a pair, and in
 * columns a platform serves a column, it is drawn once more with the platforms
 * that serve columns first in their row and each widened to seat the columns
 * it serves and would not reach at its width (`draw`); a drawing that seats
 * every pair at once is never drawn again, so it stays as it was.
 */
export function redraw(doc: TtDocument, before: ReadonlyMap<string, InteractionEnds>, words: ToolWords): LayoutResult {
  const grouping = Grouping.first(doc.nodes);
  if (grouping !== undefined) throw grouping.refusal("redraw", words);
  const restore = snapshot(doc);
  try {
    return draw(doc, before, false);
  } catch (e) {
    if (!isEngineRefusal(e) || e.code !== "pair-broken") throw e;
    restore();
    if (arrangementOf(doc.nodes).orientation !== "columns" || columnWorks(doc, before).size === 0) throw e;
    return draw(doc, before, true);
  }
}

/**
 * `pair-broken`: `platform` cannot grow under `work`'s column, which lies left
 * of where the row puts it; `under`: the platform that lies below that column
 */
const cannotReach = (work: ColumnWork, platform: string, under: string | undefined): EngineRefusal =>
  new EngineRefusal(
    "pair-broken",
    `redraw cannot seat ${cut(work.interaction)} on ${cut(work.column)} and ${cut(platform)}: ` +
      (under !== undefined
        ? `${cut(under)} lies below ${cut(work.column)} in the row of platforms, so ${cut(platform)} cannot reach it`
        : `the platforms before ${cut(platform)} in its row leave it no room below ${cut(work.column)}`) +
      `; a person moves the platforms in ${MODELER}; tidy keeps the drawing instead`,
    "model",
    { ids: [work.interaction, work.column, platform, ...(under !== undefined ? [under] : [])].map((id) => cut(id)) },
  );

/**
 * One drawing of redraw (see the header). `widen`, in columns: the platforms
 * that serve columns come first in their row, in the order of the first column
 * each serves. Where a platform's place in the row, at its width,
 * would not keep a pair with a column (seated, or carried along with both its
 * teams) and does not reach that column, which lies right of it, the platform
 * grows to the right, in width only, as far as the far edge of each such
 * column, where that width seats every one of those pairs (E19 (a), which
 * widens only toward a team it does not reach, to seat it); a pair it reaches
 * and cannot seat, or one no width seats (the gap below a taller column), is
 * left to the final check. A column that lies left of where the row puts the
 * platform cannot be reached: `pair-broken`, naming the platform below it.
 */
function draw(doc: TtDocument, before: ReadonlyMap<string, InteractionEnds>, widen: boolean): LayoutResult {
  const { orientation, gap } = arrangementOf(doc.nodes);
  const columns = orientation === "columns";
  const was = new Map<string, Rect>();
  for (const e of [...doc.nodes, ...doc.flows]) was.set(e.id, rectOf(e));
  const typeOf = new Map(doc.nodes.map((t) => [t.id, t.type]));
  /** the types of the teams each team has an interaction with */
  const partners = new Map<string, Set<TeamType>>();
  for (const e of before.values()) {
    if (e.between === undefined) continue;
    const [a, b] = e.between;
    if (!partners.has(a)) partners.set(a, new Set());
    if (!partners.has(b)) partners.set(b, new Set());
    partners.get(a)!.add(typeOf.get(b)!);
    partners.get(b)!.add(typeOf.get(a)!);
  }
  const works = (t: TeamNode, type: TeamType): boolean => partners.get(t.id)?.has(type) ?? false;
  const rank = (t: TeamNode): number =>
    columns ? (works(t, "enabling") ? 0 : works(t, "complicated-subsystem") ? 2 : 1) : works(t, "platform") ? 1 : 0;
  const along = (t: TeamNode): number => (columns ? t.position.x : t.position.y);
  const across = (t: TeamNode): number => (columns ? t.position.y : t.position.x);
  const ofType = (type: TeamType): TeamNode[] => doc.nodes.filter((t) => t.type === type);

  const placed = new RectIndex<string>();
  const boxes = new Map<string, Rect>();
  const put = (id: string, rect: Rect): void => {
    placed.add(rect, id);
    boxes.set(id, rect);
  };
  const sweep = (start: Rect, dir: Direction, step: number): Rect | undefined =>
    stepPast(start, dir, step, (rect) => placed.all(rect).map((h) => ({ id: h.value, box: h.rect })))?.rect;
  /** the first free slot from `start` toward `dir`, or `no-room` for `id` */
  const free = (id: string, start: Rect, dir: Direction, step: number): Rect => {
    const rect = sweep(start, dir, step);
    if (rect !== undefined) return rect;
    throw new EngineRefusal(
      "no-room",
      `redraw finds no room for ${cut(id)} within ${SWEEP_TRIES} slots of its place; tidy keeps the drawing instead`,
      "model",
      { ids: [cut(id)] },
    );
  };
  const format: string[] = [];
  const say = (e: { id: string }, line: string): void => {
    const old = was.get(e.id);
    const now = boxes.get(e.id);
    if (old && now && (old.x !== now.x || old.y !== now.y)) format.push(line);
  };

  // the stream-aligned teams, from where the first one stands
  const streams = ofType("stream-aligned").sort(
    (a, b) => rank(a) - rank(b) || along(a) - along(b) || across(a) - across(b) || byId(a, b),
  );
  const first = boundsOf(streams.map(rectOf));
  const origin = first ? { x: Math.round(first.x), y: Math.round(first.y) } : ORIGIN;
  let cursor = columns ? origin.x : origin.y;
  for (const [k, t] of streams.entries()) {
    const rect = columns ? { x: cursor, y: origin.y, ...t.size } : { x: origin.x, y: cursor, ...t.size };
    if (!new Rectangle(rect).within(BOUND)) throw noRoomFor("redraw", t.id);
    cursor = Math.round(columns ? right(rect) + gap : bottom(rect) + gap);
    put(t.id, rect);
    say(t, `redrew ${cut(t.id)} as ${columns ? "column" : "lane"} ${k + 1}`);
  }
  const band = boundsOf(streams.map((t) => boxes.get(t.id)!)) ?? { ...ORIGIN, ...teamSize("stream-aligned") };
  const byPlace = (a: TeamNode, b: TeamNode): number =>
    a.position.x - b.position.x || a.position.y - b.position.y || byId(a, b);
  const byHeight = (a: TeamNode, b: TeamNode): number =>
    a.position.y - b.position.y || a.position.x - b.position.x || byId(a, b);

  // the platforms in a row below them, left-aligned with the first column
  const withColumns = widen && columns ? columnWorks(doc, before) : new Map<string, ColumnWork[]>();
  const columnAt = new Map(streams.map((t, k) => [t.id, k]));
  const byColumn = (a: ColumnWork, b: ColumnWork): number =>
    columnAt.get(a.column)! - columnAt.get(b.column)! || byIdOrder(a.interaction, b.interaction);
  /** the first column each platform serves, in the order they are drawn; none: after every one that does */
  const firstColumn = new Map(
    [...withColumns].map(([id, list]) => [id, Math.min(...list.map((w) => columnAt.get(w.column)!))] as const),
  );
  const row = ofType("platform").sort((a, b) => {
    const [fa, fb] = [firstColumn.get(a.id) ?? Infinity, firstColumn.get(b.id) ?? Infinity];
    return fa === fb ? byPlace(a, b) : fa - fb;
  });
  /** whether `t` at `rect` keeps `w`: seated on its seat, or carried along because the column moved as `t` did */
  const keeps = (t: TeamNode, rect: Rect, w: ColumnWork): boolean => {
    const column = boxes.get(w.column)!;
    const [wasColumn, wasPlatform] = [was.get(w.column)!, was.get(t.id)!];
    const alike =
      column.x - wasColumn.x === rect.x - wasPlatform.x && column.y - wasColumn.y === rect.y - wasPlatform.y;
    if (alike) return true;
    const teamsAt = (r: Rect): string[] => [
      ...placed.all(r).map((h) => h.value),
      ...(new Rectangle(r).overlaps(rect) ? [t.id] : []),
    ];
    return seatOn({ id: w.column, box: column }, { id: t.id, box: rect }, w.size, teamsAt, w.arrangement).ok;
  };
  const laid: { id: string; rect: Rect }[] = [];
  let x = Math.round(band.x);
  for (const t of row) {
    let rect = free(t.id, { x, y: Math.round(bottom(band) + STACK_GAP), ...t.size }, "right", COLUMN_GAP);
    const far = (withColumns.get(t.id) ?? []).filter((w) => !keeps(t, rect, w)).sort(byColumn);
    // E19 (a): only toward a column it does not reach, right of it, as place.ts widens, and only to a width that
    // seats every pair it widens for, as place.ts seats the x-as-a-service it widened for or refuses; a column
    // it reaches but cannot seat, or one no width seats (the gap below a taller column), is the final check's
    let reached = [...new Set(far.map((w) => w.column))].filter((c) => boxes.get(c)!.x >= right(rect));
    if (reached.length > 0) {
      const wide = { ...rect, width: Math.max(...reached.map((c) => right(boxes.get(c)!))) - rect.x };
      const seats = far.filter((w) => reached.includes(w.column)).every((w) => keeps(t, wide, w));
      if (seats) rect = wide;
      else reached = [];
    }
    for (const w of far) {
      const column = boxes.get(w.column)!;
      if (right(column) > rect.x || keeps(t, rect, w)) continue;
      throw cannotReach(w, t.id, laid.find((q) => q.rect.x < right(column) && column.x < right(q.rect))?.id);
    }
    x = Math.round(right(rect) + COLUMN_GAP);
    put(t.id, rect);
    laid.push({ id: t.id, rect });
    say(t, `redrew ${cut(t.id)} below the stream-aligned teams`);
    if (reached.length > 0) {
      format.push(`widened ${cut(t.id)} to reach ${idList(reached, 3, "and")}`);
    }
  }
  const middle = (h: number): number => Math.round(band.y + band.height / 2 - h / 2);
  // the enabling teams left of them (beside the first lane in lanes), the complicated-subsystem teams right
  let left = band.x - SIDE_GAP;
  for (const t of ofType("enabling").sort(byHeight)) {
    const start = {
      x: Math.round(left - t.size.width),
      y: columns ? middle(t.size.height) : Math.round(band.y),
      ...t.size,
    };
    const rect = free(t.id, start, "left", SIDE_GAP);
    left = rect.x - SIDE_GAP;
    put(t.id, rect);
    say(t, `redrew ${cut(t.id)} left of the stream-aligned teams`);
  }
  let rightEdge = right(band) + SIDE_GAP;
  for (const t of ofType("complicated-subsystem").sort(byHeight)) {
    const rect = free(t.id, { x: Math.round(rightEdge), y: middle(t.size.height), ...t.size }, "right", SIDE_GAP);
    rightEdge = right(rect) + SIDE_GAP;
    put(t.id, rect);
    say(t, `redrew ${cut(t.id)} right of the stream-aligned teams`);
  }
  for (const t of doc.nodes) {
    const box = boxes.get(t.id) ?? rectOf(t);
    moveTo(t, box);
    // a platform redraw widened (only when `widen`)
    if (box.width !== t.size.width) t.size = { width: box.width, height: t.size.height };
  }

  // the flows above the teams, left-aligned with the leftmost one
  const teamsBox = boundsOf(doc.nodes.map(rectOf)) ?? band;
  let top = teamsBox.y - STACK_GAP;
  for (const f of [...doc.flows].sort((a, b) => b.position.y - a.position.y || byId(a, b))) {
    const rect = free(
      f.id,
      { x: Math.round(teamsBox.x), y: Math.round(top - f.size.height), ...f.size },
      "up",
      STACK_GAP,
    );
    top = rect.y - STACK_GAP;
    put(f.id, rect);
    moveTo(f, rect);
    say(f, `redrew ${cut(f.id)} above the teams`);
  }

  // every interaction seated again, every annotation with what it is on and off what it would cover
  format.push(...follow(doc, before, was, true));
  for (const i of doc.interactions) placed.add(rectOf(i), i.id);
  for (const n of [...doc.annotations].sort(byId)) {
    const box = rectOf(n);
    const hit = placed.first(box)?.value;
    // a note with no free slot below it stays where it is: it covers no team's place in the drawing
    const rect = hit === undefined ? undefined : sweep(box, "down", NOTE_GAP);
    if (hit !== undefined && rect !== undefined) {
      moveTo(n, rect);
      format.push(`moved ${cut(n.id)} down, off its overlap with ${cut(hit)}`);
    }
    placed.add(rectOf(n), n.id);
  }

  const parted = partedPairs(doc, before);
  if (parted !== undefined) {
    const what =
      parted.pair !== undefined
        ? `redraw cannot seat ${cut(parted.first)}${pairWords(parted.pair)} in the ${orientation} it draws`
        : `redraw would ${connectWords(parted.first, parted.now)}; a person places it in ${MODELER}`;
    throw new EngineRefusal(
      "pair-broken",
      `${what}${alsoWords(parted.others)}; tidy keeps the drawing instead`,
      "model",
      {
        ids: [parted.first, ...(parted.pair ?? parted.now ?? [])].map((id) => cut(id)),
      },
    );
  }
  return { format, notes: [] };
}

/** the format lines of the elements whose position or size the canonical text rounds */
export function rounded(doc: TtDocument): string[] {
  const out: string[] = [];
  for (const e of [...doc.nodes, ...doc.interactions, ...doc.flows, ...doc.annotations]) {
    const line = roundedLine(e, cut(e.id));
    if (line !== undefined) out.push(line);
  }
  return out;
}
