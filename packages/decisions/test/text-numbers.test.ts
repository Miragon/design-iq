/**
 * TextNumbers (text-numbers.ts): one number per distinct text, the same for
 * equal texts handed over as other strings, around the length V8 hashes a
 * string whole up to (16,383 code units) and well past it, of one-byte and
 * two-byte strings; and no Map or Set is ever asked about a longer key.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_HASHED_UNITS, TextNumbers } from "../text-numbers.ts";
import { longKeys } from "./long-keys.ts";

const LENGTHS = [2, 16_382, 16_383, 16_384, 16_385, 32_766, 32_767, 32_768, 100_000];

/** a new string of `length` units of `unit` that ends in `end` (no string another call returned) */
const textOf = (unit: string, length: number, end = ""): string =>
  `${unit.repeat(length - end.length)}${end}`.split("").join("");

test("equal texts get one number and others their own, around and past the length V8 hashes whole", () => {
  for (const unit of ["a", "ā"]) {
    const numbers = new TextNumbers();
    const asked = longKeys(() => {
      for (const length of LENGTHS) {
        const number = numbers.numberOf(textOf(unit, length));
        assert.equal(numbers.numberOf(textOf(unit, length)), number, `${length} units of ${unit}`);
        assert.equal(numbers.find(textOf(unit, length)), number);
        // a text that differs in its last unit, or in its first, is another one
        const last = numbers.numberOf(textOf(unit, length, "b"));
        assert.notEqual(last, number);
        const first = numbers.numberOf(`b${textOf(unit, length - 1)}`);
        assert.ok(first !== number && first !== last, `${length} units of ${unit}`);
      }
    });
    assert.deepEqual(asked, {});
    // three distinct texts per length, numbered from 0 in the order they came
    assert.equal(numbers.size, 3 * LENGTHS.length);
  }
});

test("a short text never takes a long text's number: the two are looked up apart", () => {
  const numbers = new TextNumbers();
  const long = numbers.numberOf(textOf("a", 2 * MAX_HASHED_UNITS));
  // the key the long text is looked up by, as a text of its own
  const short = numbers.numberOf("1:0,0");
  assert.equal(long, 0);
  assert.equal(short, 1);
  assert.equal(numbers.find("1:0,0"), 1);
});

test("find numbers nothing: a long text never numbered is unknown, and stays so", () => {
  const numbers = new TextNumbers();
  numbers.numberOf(textOf("a", 40_000));
  assert.equal(numbers.find(textOf("a", 40_000, "b")), undefined);
  assert.equal(numbers.find(textOf("b", 40_000)), undefined);
  assert.equal(numbers.find("a"), undefined);
  assert.equal(numbers.size, 1);
});

test("a long text is looked up by one piece per 16,383 units", () => {
  const numbers = new TextNumbers();
  numbers.numberOf(textOf("a", 100_000));
  assert.equal(numbers.pieceLookups, Math.ceil(100_000 / MAX_HASHED_UNITS));
  numbers.numberOf("short");
  assert.equal(numbers.pieceLookups, 7);
});
