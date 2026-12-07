/**
 * A notation's label or noun in a sentence, with the article it is spoken with:
 * "an Event Storming board", "a Wardley Map", "a BPMN 2.0 process". Pure.
 */

/**
 * `phrase` with "a" or "an" before it, by its first letter: the registry's labels and
 * nouns start with a word, or with a letter spoken with a consonant (BPMN, DMN).
 */
export function withArticle(phrase: string): string {
  return `${/^[aeiou]/i.test(phrase) ? "an" : "a"} ${phrase}`;
}
