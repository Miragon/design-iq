/**
 * The most code units of a string V8 hashes whole (String::kMaxHashCalcLength):
 * it hashes a longer one by its length alone. Every lookup of a string in a
 * Map or a Set, as a property too, first finds it in V8's one table of strings
 * for the whole process, the first time that string is looked up anywhere,
 * and compares it there with every string of its hash: a string longer than
 * this, with every one as long. So 1,000 keys of 16,384 units that differ in
 * their last units took 1.4 seconds into a Map, where 1,000 of 16,383 took 7
 * milliseconds, and each new copy of such a text (a trim, a slice, a key built
 * of it) pays again.
 */
export const MAX_HASHED_UNITS = 16_383;

/**
 * A number for each distinct text, the same for equal texts and another for
 * each other one, counted from 0 in the order the texts are first numbered.
 * Exact: no hash of its own and nothing to collide. A text of at most
 * MAX_HASHED_UNITS code units is looked up as it is. A longer one is cut into
 * pieces of MAX_HASHED_UNITS units, each a string V8 hashes whole, and looked
 * up by the numbers of its pieces, so no string V8 hashes by its length alone
 * reaches a Map: one slice and one lookup per 16,383 units, linear in the
 * text. It keeps a copy of each distinct piece while it lives, so an analysis
 * keeps one for a table, a column or a variable at a time. Isomorphic.
 */
export class TextNumbers {
  /** the texts of at most MAX_HASHED_UNITS units, by themselves */
  readonly #numbers = new Map<string, number>();
  /** the longer texts, by the numbers of their pieces (#keyOf) */
  readonly #long = new Map<string, number>();
  /** each distinct piece of a longer text */
  readonly #pieces = new Map<string, number>();
  /** the pieces looked up, for the tests that count the work */
  pieceLookups = 0;

  /** how many distinct texts are numbered */
  get size(): number {
    return this.#numbers.size + this.#long.size;
  }

  /**
   * The key a text longer than MAX_HASHED_UNITS is looked up by: the numbers of its pieces, after the number of the
   * rounds that made it, so a key of one round and one of two never read the same. A key still longer than that is
   * cut into pieces again, which takes a text of tens of millions of units. Undefined where `add` is false and a piece
   * was never seen, so the text was never numbered.
   */
  #keyOf(text: string, add: boolean): string | undefined {
    let key = text;
    let rounds = 0;
    do {
      rounds++;
      const numbers: number[] = [];
      for (let at = 0; at < key.length; at += MAX_HASHED_UNITS) {
        const piece = key.slice(at, at + MAX_HASHED_UNITS);
        this.pieceLookups++;
        let number = this.#pieces.get(piece);
        if (number === undefined) {
          if (!add) return undefined;
          this.#pieces.set(piece, (number = this.#pieces.size));
        }
        numbers.push(number);
      }
      key = `${rounds}:${numbers.join(",")}`;
    } while (key.length > MAX_HASHED_UNITS);
    return key;
  }

  /** the number of `text`: the one it was given, else the next one */
  numberOf(text: string): number {
    const long = text.length > MAX_HASHED_UNITS;
    const numbers = long ? this.#long : this.#numbers;
    const key = long ? this.#keyOf(text, true)! : text;
    let number = numbers.get(key);
    if (number === undefined) numbers.set(key, (number = this.size));
    return number;
  }

  /** the number of `text` where it was numbered, else undefined; it numbers nothing */
  find(text: string): number | undefined {
    if (text.length <= MAX_HASHED_UNITS) return this.#numbers.get(text);
    const key = this.#keyOf(text, false);
    return key === undefined ? undefined : this.#long.get(key);
  }
}
