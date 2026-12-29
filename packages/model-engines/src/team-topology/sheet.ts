/** What a redraw has drawn so far, and the free slots beside it. */
import { cut, EngineRefusal, type Rect, RectIndex, SWEEP_TRIES } from "@miragon/modeler-operations";

import { Box } from "./box.ts";
import { type Direction, Sweep } from "./sweep.ts";

export class Sheet {
  /** where the teams and flows stood before the redraw */
  readonly #was: ReadonlyMap<string, Box>;
  /** where it drew them */
  readonly #boxes = new Map<string, Box>();
  /** every element that takes a slot, in the order it came */
  readonly #taken = new RectIndex<string>();
  readonly #sweep = new Sweep((slot) => this.#taken.all(slot).map((h) => h.rect));
  readonly #lines: string[] = [];

  constructor(was: ReadonlyMap<string, Box>) {
    this.#was = was;
  }

  /** the lines of what it drew elsewhere than before, and of what was said */
  get lines(): readonly string[] {
    return this.#lines;
  }

  /** where a team or a flow stood */
  was(id: string): Box {
    return this.#was.get(id)!;
  }

  /** where a team or a flow is drawn */
  at(id: string): Box {
    return this.#boxes.get(id)!;
  }

  /** draws a team or a flow; `where`: its place in a line, said where that is another than before */
  draw(id: string, rect: Rect, where: string): void {
    const box = new Box(rect);
    this.#boxes.set(id, box);
    this.take(id, box);
    const { x, y } = this.was(id);
    if (box.x !== x || box.y !== y) this.say(`redrew ${cut(id)} ${where}`);
  }

  say(line: string): void {
    this.#lines.push(line);
  }

  /** an element takes the slot it stands on */
  take(id: string, box: Rect): void {
    this.#taken.add(box, id);
  }

  /** the elements a rect covers, in the order they came */
  covered(rect: Rect): string[] {
    return this.#taken.all(rect).map((h) => h.value);
  }

  /** the first free slot from `start` toward `direction`, undefined where a sweep finds none */
  slot(start: Rect, direction: Direction, gap: number): Rect | undefined {
    return this.#sweep.from(start, direction, gap)?.rect;
  }

  /** the first free slot for `id`, or `no-room` */
  free(id: string, start: Rect, direction: Direction, gap: number): Box {
    const slot = this.slot(start, direction, gap);
    if (slot !== undefined) return new Box(slot);
    throw new EngineRefusal(
      "no-room",
      `redraw finds no room for ${cut(id)} within ${SWEEP_TRIES} slots of its place; tidy keeps the drawing instead`,
      "model",
      { ids: [cut(id)] },
    );
  }
}
