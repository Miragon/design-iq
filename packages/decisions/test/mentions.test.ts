/**
 * MentionIndex (mentions.ts) against the search of every occurrence it
 * replaces, kept here word for word: random texts and names of letters of
 * several scripts, digits, marks, spaces, punctuation, surrogate pairs and lone
 * halves of them, where names recur as themselves, inside longer names and as
 * a prefix or a suffix of each other. Each shape of name is asked often enough,
 * and with both answers, that a path of the index cannot go unasked; the
 * search of a name of several words also turns to its words' runs at once
 * (failedMax 0) and after one failed place.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MentionIndex, nameShape } from "../mentions.ts";
import { longKeys } from "./long-keys.ts";

/** a letter, a digit or `_` of any script: a character a FEEL name runs on with */
const NAME_CHAR = /[\p{L}\p{N}_]/u;

/** the character before `at` and the one at `at`, by code point (a letter
 *  beyond the BMP is two UTF-16 units) */
const charBefore = (text: string, at: number): string =>
  at > 0 ? (Array.from(text.slice(Math.max(0, at - 2), at)).pop() ?? "") : "";
const charAt = (text: string, at: number): string => String.fromCodePoint(text.codePointAt(at) ?? 32);

/** the search of analyze.ts at 47a6b702, word for word */
function mentions(text: string, name: string): boolean {
  if (name === "") return false;
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const end = at + name.length;
    const before = charBefore(text, at);
    const after = end < text.length ? charAt(text, end) : "";
    if (!(before !== "" && NAME_CHAR.test(before)) && !(after !== "" && NAME_CHAR.test(after))) return true;
  }
  return false;
}

const ALPHABET = [
  ...["x", "x", "x", " ", " ", " ", "y", "X", "é", "é", "Ü", "ß", "ǅ", "ʰ", "a", "w"],
  ...["1", "٣", "Ⅻ", "²", "_", " ", ".", "?", "'", "’", '"', "(", "[", "-", "\n"],
  ...["𝔸", "😀", "\uD835", "\uDD38"],
];

/** what a name is to the index, by the reference's reading of it */
function kindOf(name: string, text: string): string {
  if (name === "" || name.length > text.length) return "never";
  return nameShape(name).kind;
}

test("the index finds a name on its own exactly where a search of every occurrence does", () => {
  let seed = 11;
  const rand = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
  const word = (n: number): string => Array.from({ length: n }, () => pick(ALPHABET)).join("");
  const asked = new Map<string, number>();
  for (let c = 0; c < 40_000; c++) {
    const pieces = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => word(1 + Math.floor(rand() * 4)));
    const text = Array.from({ length: Math.floor(rand() * 12) }, () => (rand() < 0.7 ? pick(pieces) : word(1))).join(
      pick(["", "", " ", ".", "x"]),
    );
    const names = ["", "x", "xx", "xxx", ".x", ".x.x"];
    for (let i = 0; i < 8; i++) {
      const r = rand();
      if (r < 0.45 && text.length > 0) {
        // a piece of the text, which may cut a surrogate pair
        const from = Math.floor(rand() * text.length);
        names.push(text.slice(from, from + 1 + Math.floor(rand() * Math.min(8, text.length - from))));
      } else if (r < 0.7) names.push(pick(pieces));
      else if (r < 0.85) names.push(pick(pieces) + pick(ALPHABET));
      else names.push(word(1 + Math.floor(rand() * 3)));
    }
    const indexes = [
      new MentionIndex(text),
      new MentionIndex(text, { failedMax: 0 }),
      new MentionIndex(text, { failedMax: 1 }),
    ];
    for (const name of names) {
      const want = mentions(text, name);
      const shape = nameShape(name);
      for (const index of indexes) {
        assert.equal(index.mentions(shape), want, JSON.stringify({ text, name }));
      }
      const key = `${kindOf(name, text)} ${want}`;
      asked.set(key, (asked.get(key) ?? 0) + 1);
    }
  }
  // every shape with both answers, many times over
  for (const kind of ["word", "words", "others", "edge"]) {
    for (const answer of [true, false]) {
      assert.ok((asked.get(`${kind} ${answer}`) ?? 0) >= 1_000, `${kind} ${answer}: ${asked.get(`${kind} ${answer}`)}`);
    }
  }
  assert.ok((asked.get("never false") ?? 0) >= 40_000);
});

test("a name of several words turns to its words' runs after the failed places, and finds a later mention there", () => {
  // `.x` occurs after a name character at each of 1,000 places before the one where it stands on its own
  const text = `${"a.x".repeat(1_000)} .x`;
  const index = new MentionIndex(text);
  assert.equal(index.mentions(nameShape(".x")), true);
  assert.equal(index.work.occurrences, 33);
  assert.equal(index.work.candidates, 2);
  // a name of one word reads the text into its runs once, however often it is asked
  for (const name of ["a", "x", "ax", "x.x"]) index.mentions(nameShape(name));
  assert.equal(index.work.runs, 1);
});

test("the empty name, and one longer than the text, are mentioned nowhere", () => {
  const index = new MentionIndex("x");
  assert.equal(index.mentions(nameShape("")), false);
  assert.equal(index.mentions(nameShape("xx")), false);
  assert.equal(index.work.runs, 0);
});

test("runs longer than 16,383 code units are looked up by the numbers of their pieces, not as Map keys", () => {
  // V8 hashes a longer string by its length alone, so each one a Map looks up is compared with every one as long
  const runs = Array.from({ length: 6 }, (_, k) => `${"y".repeat(16_400)}${100 + k}`);
  const text = `${runs.join(" ")} .${runs[3]}`;
  const names = [
    runs[5]!,
    `${runs[5]!}0`,
    `${"y".repeat(16_400)}999`,
    `${runs[2]!} ${runs[3]!}`,
    `.${runs[3]!}`,
    `${runs[4]!} y`,
  ];
  for (const failedMax of [32, 0]) {
    const index = new MentionIndex(text, { failedMax });
    let answers: boolean[] = [];
    assert.deepEqual(
      longKeys(() => (answers = names.map((name) => index.mentions(nameShape(name))))),
      {},
    );
    assert.deepEqual(
      answers,
      names.map((name) => mentions(text, name)),
    );
    assert.deepEqual(answers, [true, false, false, true, true, false]);
  }
});
