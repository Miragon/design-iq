/**
 * Where a new element goes that no hint places: a first stream-aligned team above
 * the first platform there is, an enabling team left of the stream-aligned teams, a
 * complicated-subsystem team right of them, a platform below them left-aligned with
 * the first column, a flow above the teams, a note right of its target. The next
 * stream-aligned team goes on with the arrangement (next-stream.ts).
 */
import { cut, type Rect, Rectangle } from "@miragon/modeler-operations";
import { TEAM_TYPE_SPECS } from "@miragon/team-topologies-schema-model";

import { COLUMN_GAP, NOTE_GAP, ORIGIN, SIDE_GAP, STACK_GAP, TeamArrangement } from "./arrangement.ts";
import { Box } from "./box.ts";
import { ById } from "./by-id.ts";
import type { TeamNode } from "./draft.ts";
import type { Scene } from "./scene.ts";
import type { Direction } from "./sweep.ts";

/** where a sweep to a free slot starts and how it goes on */
export interface Place {
  readonly start: Rect;
  readonly direction: Direction;
  readonly gap: number;
  /** the place in words, a line's and a refusal's */
  readonly where: string;
  /** what the line says of it after that */
  readonly detail?: string;
  /** where the sweep went, in the line's words, when it had to leave the start */
  readonly further: string;
}

export class DefaultPlaces {
  readonly #scene: Scene;

  constructor(scene: Scene) {
    this.#scene = scene;
  }

  /** a team's place by its type, a stream-aligned one's as the first of a topology */
  team(team: TeamNode): Place {
    switch (team.type) {
      case "stream-aligned":
        return this.#firstStream(team);
      case "enabling":
        return this.#enabling(team);
      case "complicated-subsystem":
        return this.#complicatedSubsystem(team);
      case "platform":
        return this.#platform(team);
    }
  }

  /** a flow's place: above everything, left-aligned with the teams */
  flow(id: string): Place {
    const { width, height } = this.#scene.box(id);
    const shapes = Box.around(this.#scene.shapes());
    const teams = Box.around(this.#scene.teams().map((t) => Box.of(t)));
    const x = Math.round(teams?.x ?? ORIGIN.x);
    const y = Math.round((shapes?.y ?? ORIGIN.y) - STACK_GAP - height);
    return {
      start: { x, y, width, height },
      direction: "up",
      gap: STACK_GAP,
      where: "above the teams",
      further: "further up",
    };
  }

  /** a note's place: right of its target, or of everything where it has none that stands somewhere */
  note(id: string, target: string | undefined): Place {
    const sweep = { direction: "down", gap: NOTE_GAP, further: "further down" } as const;
    const { size } = this.#scene.box(id);
    if (target !== undefined && this.#scene.isPlaced(target)) {
      const start = new Rectangle(this.#scene.box(target)).beside(size, "rightOf", NOTE_GAP);
      return { ...sweep, start, where: `right of ${cut(target)}` };
    }
    const all = Box.around(this.#scene.shapes()) ?? new Box({ ...ORIGIN, width: 0, height: 0 });
    const start = { x: Math.round(all.right + NOTE_GAP), y: Math.round(all.y), ...size };
    return { ...sweep, start, where: "right of the teams" };
  }

  #firstStream({ size }: TeamNode): Place {
    const [platform] = [...new ById(this.#scene.teams().filter((t) => t.type === "platform"))].sort(
      (a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
    );
    const corner = platform
      ? { x: Math.round(platform.position.x), y: Math.round(platform.position.y - STACK_GAP - size.height) }
      : ORIGIN;
    return {
      start: { ...corner, ...size },
      direction: "right",
      gap: COLUMN_GAP,
      where: "as the first stream-aligned team",
      ...(platform ? { detail: `, above ${cut(platform.id)}` } : {}),
      further: "further right",
    };
  }

  #enabling({ size }: TeamNode): Place {
    const streams = this.#streams();
    const isLanes = TeamArrangement.of(this.#scene.teams()).orientation === "lanes";
    const y = isLanes ? Math.round(streams.y) : DefaultPlaces.#centredOn(streams, size.height);
    return {
      start: { x: Math.round(streams.x - SIDE_GAP - size.width), y, ...size },
      direction: "left",
      gap: SIDE_GAP,
      where: "left of the stream-aligned teams",
      further: "further left",
    };
  }

  #complicatedSubsystem({ size }: TeamNode): Place {
    const streams = this.#streams();
    const y = DefaultPlaces.#centredOn(streams, size.height);
    return {
      start: { x: Math.round(streams.right + SIDE_GAP), y, ...size },
      direction: "right",
      gap: SIDE_GAP,
      where: "right of the stream-aligned teams",
      further: "further right",
    };
  }

  #platform({ size }: TeamNode): Place {
    const streams = this.#streams();
    return {
      start: { x: Math.round(streams.x), y: Math.round(streams.bottom + STACK_GAP), ...size },
      direction: "down",
      gap: STACK_GAP,
      where: "below the stream-aligned teams",
      further: "further down",
    };
  }

  /** the box around the stream-aligned teams, or where the first one would go when there is none */
  #streams(): Box {
    const streams = this.#scene.teams().filter((t) => t.type === "stream-aligned");
    return (
      Box.around(streams.map((t) => Box.of(t))) ??
      new Box({ ...ORIGIN, ...TEAM_TYPE_SPECS["stream-aligned"].defaultSize })
    );
  }

  static #centredOn(box: Box, height: number): number {
    return Math.round(box.y + box.height / 2 - height / 2);
  }
}
