/**
 * ContextNames (context-names.ts): for a FEEL text, the names of a context it could read,
 * by the pieces of each name (split at white space and the symbols feelin spaces out), with
 * `?` and the names that start with `date and time` kept for any text that could need them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ContextNames } from "../context-names.ts";

const kept = (names: string[], text: string): string[] => new ContextNames(names).in(text).sort();

test("a name is kept where the text holds each of its pieces, however it spaces them", () => {
  const names = ["customer age", "customer", "age group", "a-b", "a.b", "x", "x1"];
  assert.deepEqual(kept(names, "customer   age * 2"), ["customer", "customer age"]);
  assert.deepEqual(kept(names, "customer age"), ["customer", "customer age"]);
  assert.deepEqual(kept(names, "a - b + 1"), ["a-b", "a.b"], "`a.b` has the pieces of `a - b` too: kept, never read");
  assert.deepEqual(kept(names, "x1 > 3"), ["x", "x1"], "a piece is found inside a longer word");
  assert.deepEqual(kept(names, "if age then group else y"), ["age group"]);
  assert.deepEqual(kept(names, '"literal"'), []);
  assert.deepEqual(kept(names, ""), []);
});

test("`?`, a name of white space and a name that starts with `date and time` are kept where they could matter", () => {
  assert.deepEqual(kept(["?", "x"], "x in (true)"), ["?", "x"]);
  assert.deepEqual(kept(["?", " ", ""], "1"), ["", " ", "?"]);
  const dates = ["date", "date and time x", "date and timex", "date and", "time x"];
  assert.deepEqual(kept(dates, 'date and time("2020-01-01T00:00:00")'), [
    "date",
    "date and",
    "date and time x",
    "date and timex",
  ]);
  assert.deepEqual(kept(dates, 'date("2020-01-01")'), ["date"]);
  assert.deepEqual(kept(["-", "+ -"], "a - 1"), ["-"], "a name of symbols is kept where the text holds them");
});

test("a name is kept only where the text is as long as its pieces together, each as often as the name holds it", () => {
  // feelin reads a name from tokens of the text, one for each of its pieces
  assert.deepEqual(kept(["a b a b", "a b", "ab ab"], "a b"), ["a b"]);
  assert.deepEqual(kept(["a b a b", "a b", "ab ab"], "aba"), ["a b"]);
  assert.deepEqual(kept(["a b a b", "a b", "ab ab"], "abab"), ["a b", "a b a b", "ab ab"], "kept, never read");
  assert.deepEqual(kept(["customer age", "age"], "customer age"), ["age", "customer age"]);
  // a name longer than every text of the index is left out of it
  const index = new ContextNames(["q".repeat(1_000), "x"], 10);
  assert.deepEqual(index.in("x * 2"), ["x"]);
  assert.deepEqual(index.in("q".repeat(1_000)), [], "a text longer than the index was told of");
});

test("each name once, for each of many texts, whichever piece a name shares with others", () => {
  const names = Array.from({ length: 1_000 }, (_, i) => `shared word${i}`);
  const index = new ContextNames([...names, ...names]);
  assert.deepEqual(index.in("shared word7"), ["shared word7"]);
  assert.deepEqual(index.in("shared"), []);
  assert.deepEqual(
    index.in("word999 shared word999").sort(),
    ["shared word99", "shared word999", "shared word9"].sort(),
  );
  assert.deepEqual(index.in("nothing here"), []);
});
