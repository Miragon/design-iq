/** Values in lists by a key, each list in the order its values came. */
export class ListsByKey<T> {
  readonly #lists = new Map<string, T[]>();

  add(key: string, value: T): void {
    const list = this.#lists.get(key);
    if (list === undefined) this.#lists.set(key, [value]);
    else list.push(value);
  }

  of(key: string): readonly T[] {
    return this.#lists.get(key) ?? [];
  }
}
