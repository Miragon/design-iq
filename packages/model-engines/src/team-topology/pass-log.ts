/** What a placement pass did, in lines, and the request that put each element where it stands. */
import type { PlaceRequest } from "./requests.ts";

export class PassLog {
  readonly #lines: string[] = [];
  readonly #causes = new Map<string, PlaceRequest>();

  get lines(): string[] {
    return [...this.#lines];
  }

  /** `line` says what the pass did to `id` for `request` */
  did(id: string, line: string, request: PlaceRequest): void {
    this.#lines.push(line);
    this.#causes.set(id, request);
  }

  /** the last request that placed or moved an element: a pair the pass finds parted in the end is put on it */
  causeOf(id: string): PlaceRequest | undefined {
    return this.#causes.get(id);
  }
}
