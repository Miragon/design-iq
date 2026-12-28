/**
 * The layout mode `tidy` (docs/local-designiq-phase-2.md, 3.5): overlapping teams
 * apart in reading order, each the shortest way off the teams it overlaps (right,
 * down, left or up, the house gap apart: 60 beside, 54 below in columns, 30 in
 * lanes) that keeps every pair of its own facing, covers no other interaction and
 * runs into no team it did not overlap; where no way does, along the arrangement
 * (columns: right; lanes: down), for the final check to refuse. Then an
 * interaction moves with its teams when both moved alike, or is re-seated.
 */
import { cut, EngineRefusal, type Rect, type ToolWords } from "@miragon/modeler-operations";

import { LANE_GAP, type Orientation, SIDE_GAP, STACK_GAP, TeamArrangement } from "./arrangement.ts";
import { OutOfBounds } from "./bounds.ts";
import { Box } from "./box.ts";
import type { TeamNode, TtDocument } from "./draft.ts";
import { PairEnds } from "./ends.ts";
import { Followers } from "./follow.ts";
import { Grouping } from "./grouping.ts";
import type { LayoutResult } from "./layout.ts";
import { MODELER } from "./modeler.ts";
import { Parted } from "./parted.ts";
import { Separation } from "./separation.ts";
import type { Direction } from "./sweep.ts";

/** the ways off an overlap, the arrangement's own first: the order breaks a tie */
const WAYS: Readonly<Record<Orientation, readonly Direction[]>> = {
  columns: ["right", "down", "left", "up"],
  lanes: ["down", "right", "up", "left"],
};

/** a way off an overlap: `place` undefined where it leaves the engine's bounds */
interface Way {
  readonly direction: Direction;
  readonly place: Rect | undefined;
}

export class Tidy {
  readonly #doc: TtDocument;
  readonly #words: ToolWords;

  constructor(doc: TtDocument, words: ToolWords) {
    this.#doc = doc;
    this.#words = words;
  }

  /** moves the teams and what follows them; a line for each that moved */
  run(): LayoutResult {
    const grouping = Grouping.first(this.#doc.nodes);
    if (grouping !== undefined) throw grouping.refusal("tidy", this.#words);
    const before = new PairEnds(this.#doc);
    const was = new Map(this.#doc.nodes.map((t) => [t.id, Box.of(t)]));
    const format = this.#separate(new Separation(this.#doc, before));
    if (format.length === 0) return { format, notes: [] };
    format.push(...new Followers(this.#doc, before, was).run(false));
    const parted = Parted.in(this.#doc, before);
    if (parted !== undefined) throw this.#pairBroken(parted);
    return { format, notes: [] };
  }

  #separate(teams: Separation): string[] {
    const arrangement = TeamArrangement.of(this.#doc.nodes);
    const format: string[] = [];
    for (const t of [...this.#doc.nodes].sort((a, b) => arrangement.compare(a, b))) {
      const under = teams.under(t);
      if (under !== undefined) {
        const { direction, place } = Tidy.#wayOff(t, teams, arrangement.orientation);
        if (place === undefined) throw new OutOfBounds(t.id).noRoomFor("tidy");
        t.position = { x: place.x, y: place.y };
        format.push(`moved ${cut(t.id)} ${direction}, off its overlap with ${cut(under.id)}`);
      }
      teams.settle(t);
    }
    return format;
  }

  static #wayOff(t: TeamNode, teams: Separation, orientation: Orientation): Way {
    const ways = WAYS[orientation].map((direction): Way => ({
      direction,
      place: teams.wayOff(t, direction, Tidy.#gap(direction, orientation)),
    }));
    const fits = teams.fits(t);
    const length = (place: Rect): number => Math.abs(place.x - t.position.x) + Math.abs(place.y - t.position.y);
    const [shortest] = ways
      .filter((w): w is Way & { readonly place: Rect } => w.place !== undefined && fits(w.place))
      .sort((a, b) => length(a.place) - length(b.place));
    // no way keeps every pair: along the arrangement, for the final check to name the pair it parts
    return shortest ?? ways[0]!;
  }

  /** the gap a way off keeps to the team it passes */
  static #gap(direction: Direction, orientation: Orientation): number {
    if (direction === "right" || direction === "left") return SIDE_GAP;
    return orientation === "columns" ? STACK_GAP : LANE_GAP;
  }

  #pairBroken(parted: Parted): EngineRefusal {
    const { edit } = this.#words;
    const [a, b] = (parted.pair ?? []).map((id) => cut(id));
    const what = parted.pair
      ? `part ${cut(parted.first)} from ${a} and ${b}; move ${a} or ${b} with ${edit} first`
      : `${parted.connecting}; a person places it in ${MODELER}, or remove it with ${edit} first`;
    return new EngineRefusal(
      "pair-broken",
      `tidy: separating the teams would ${what}, then tidy again${parted.soWould}`,
      "model",
      { ids: parted.ids },
    );
  }
}
