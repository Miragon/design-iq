/**
 * The words of an engine's report and refusals (docs/local-designiq-phase-2.md,
 * 3.4): op indexes, verbs, ids, kind words, names and key names, nothing read
 * from a file but a name. A name is cut at NAME_CAP characters, so a report line
 * stays short; an id list at a few ids, then how many more. Pure.
 */

/** the longest name a line carries; longer ones end in "…" */
export const NAME_CAP = 120;

/** a caller's free word (an unknown verb or key) in a refusal: cut short, one line */
export const WORD_CAP = 40;

/**
 * `text` in at most `cap` characters, on one line, cut as designIQ local's outline
 * cuts a name or an id (cutText of the reading kit,
 * packages/notations/reading/kit/outline.ts, the outline's `cut`): white space
 * folded to one space, then the first `cap - 1` code points and "…". So a line
 * shows of an id read from a file what the outline shows of it, never its tail;
 * a control character left after the cut becomes a space, one for one.
 */
export function cut(text: string, cap: number = NAME_CAP): string {
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  return folded(text, cap).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

/** one character of white space as `\s` and trim know it: the regex decides for the few above Latin-1 */
const SPACE = /^\s$/;

/**
 * The fold of a text longer than its cap (folded): the code points kept so far,
 * and where the cut falls
 */
class Folding {
  readonly #text: string;
  readonly #cap: number;
  readonly #keep: number;
  #out = "";
  #points = 0;
  // the length of `out` when it held `keep` code points
  #kept = 0;

  constructor(text: string, cap: number) {
    this.#text = text;
    this.#cap = cap;
    this.#keep = Math.max(1, cap - 1);
  }

  static #isSpace(code: number): boolean {
    return (
      code === 0x20 ||
      (code >= 0x09 && code <= 0x0d) ||
      ((code === 0xa0 || code >= 0x1680) && SPACE.test(String.fromCharCode(code)))
    );
  }

  #add(part: string): void {
    this.#out += part;
    this.#points++;
    if (this.#points === this.#keep) this.#kept = this.#out.length;
  }

  /** the text folded, cut after its first `keep` code points and "…" where it has more than `cap` */
  fold(): string {
    const text = this.#text;
    const cap = this.#cap;
    // white space after a code point: one space, if a code point follows it
    let space = false;
    for (let i = 0; i < text.length && this.#points <= cap;) {
      const code = text.charCodeAt(i);
      if (Folding.#isSpace(code)) {
        space = this.#points > 0;
        i++;
        continue;
      }
      if (space) {
        this.#add(" ");
        space = false;
        if (this.#points > cap) break;
      }
      // a surrogate pair is one code point, a lone surrogate one of its own
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      const width = code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
      this.#add(text.slice(i, i + width));
      i += width;
    }
    return this.#points <= cap ? this.#out : `${this.#out.slice(0, this.#kept)}…`;
  }
}

/**
 * `text` with its white space folded to one space and trimmed, whole if that
 * has at most `cap` code points, else its first `cap - 1` (at least one) and
 * "…"; control characters stay. It reads `text` only as far as the code points
 * it keeps and the white space before them: a cut of an id of 1,000,000 letters
 * reads 120 of them, where folding and splitting all of it took about 10 ms.
 */
export function folded(text: string, cap: number): string {
  // no more characters than cap: no more code points either, so nothing to cut
  if (text.length <= cap) return text.replace(/\s+/g, " ").trim();
  return new Folding(text, cap).fold();
}

/** whether a line shows `id` whole: only then may an op skeleton a refusal offers name it */
export const whole = (id: string): boolean => cut(id) === id;

/** a name in a line: quoted and cut */
export const quoted = (name: string): string => `"${cut(name)}"`;

/** `op 3 (connect)`: where a refusal or a note points */
export const opAt = (op: number, verb: string): string => `op ${op} (${cut(verb, WORD_CAP)})`;

/** "a", "a and b", "a, b and c" */
export function joinWords(words: readonly string[], last = "and"): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}

/**
 * At most `max` ids, then how many more ("a, b, c and 2 more"). With `last`, a
 * list that names them all joins its last id with that word ("a, b and c"),
 * as a sentence does; without, with a comma ("a, b, c")
 */
export function idList(ids: readonly string[], max = 10, last?: string): string {
  const shown = ids.slice(0, max).map((id) => cut(id));
  if (ids.length > max) return `${shown.join(", ")} and ${ids.length - max} more`;
  return last === undefined ? shown.join(", ") : joinWords(shown, last);
}
