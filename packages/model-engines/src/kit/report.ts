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
 * cuts a name or an id (apps/local/src/domain/outline/budget.ts): white space
 * folded to one space, then the first `cap - 1` code points and "…". So a line
 * shows of an id read from a file what the outline shows of it, never its tail;
 * a control character left after the cut becomes a space, one for one.
 */
export function cut(text: string, cap: number = NAME_CAP): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const points = Array.from(flat);
  const shown = points.length <= cap ? flat : `${points.slice(0, Math.max(1, cap - 1)).join("")}…`;
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  return shown.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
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
