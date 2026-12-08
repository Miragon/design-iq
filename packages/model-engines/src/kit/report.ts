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

/** `text` in at most `cap` characters, on one line */
export function cut(text: string, cap: number = NAME_CAP): string {
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const line = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ");
  return line.length > cap ? `${line.slice(0, cap - 1)}…` : line;
}

/** a name in a line: quoted and cut */
export const quoted = (name: string): string => `"${cut(name)}"`;

/** `op 3 (connect)`: where a refusal or a note points */
export const opAt = (op: number, verb: string): string => `op ${op} (${cut(verb, WORD_CAP)})`;

/** "a", "a and b", "a, b and c" */
export function joinWords(words: readonly string[], last = "and"): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}

/** at most `max` ids, then how many more */
export function idList(ids: readonly string[], max = 10): string {
  const shown = ids.slice(0, max).map((id) => cut(id));
  return ids.length > max ? `${shown.join(", ")} and ${ids.length - max} more` : shown.join(", ");
}
