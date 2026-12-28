/** Elements of a topology in the order of their ids. */

interface Identified {
  readonly id: string;
}

/** ids compare by code unit, as the format's text orders them, never by a locale */
export class ById<T extends Identified> implements Iterable<T> {
  readonly #elements: readonly T[];

  constructor(elements: Iterable<T>) {
    this.#elements = [...elements].sort(ById.compare);
  }

  [Symbol.iterator](): Iterator<T> {
    return this.#elements[Symbol.iterator]();
  }

  static compare(a: Identified, b: Identified): number {
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
}
