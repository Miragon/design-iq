/**
 * domain/content-parts.ts: how get_model_content cuts a model's text into parts
 * that each take at most a budget of bytes on the wire. An app-only answer is
 * JSON in a text block of the JSON-RPC message (mcp/results.ts appResult), so
 * the text is escaped twice; the count must match what JSON.stringify writes,
 * for every character a model file may hold.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_DOC_BYTES } from "../src/adapters/fs/store.ts";
import {
  APP_ANSWER_MAX_BYTES,
  CONTENT_PART_MAX_BYTES,
  entryBytes,
  keepWithin,
  partEnd,
  requestMaxBytes,
  twiceEscapedBytes,
} from "../src/domain/content-parts.ts";

/** what JSON.stringify writes for `text` inside a JSON string inside a JSON string, without the quotes of either */
const actual = (text: string): number => Buffer.byteLength(JSON.stringify(JSON.stringify(text))) - 6;

/** every kind of code unit: ASCII, the escaped ones, controls, DEL, two- and three-byte, a pair, lone surrogates */
const ALPHABET = [
  "a",
  " ",
  '"',
  "\\",
  "/",
  "\n",
  "\r",
  "\t",
  "\b",
  "\f",
  "\u0000",
  "\u0001",
  "\u001f",
  "\u007f",
  "é",
  "€",
  " ",
  "😀",
  "\ud800",
  "\udfff",
  "<",
  ">",
  "&",
  "'",
];

/** a seeded random text of `n` pieces of the alphabet */
function randomText(seed: number, n: number): string {
  let state = seed;
  const next = (): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state;
  };
  let text = "";
  for (let i = 0; i < n; i++) text += ALPHABET[next() % ALPHABET.length];
  return text;
}

test("twiceEscapedBytes counts what JSON.stringify writes, twice, for every kind of character", () => {
  for (const piece of ALPHABET) assert.equal(twiceEscapedBytes(piece), actual(piece), JSON.stringify(piece));
  // a pair cut in two is two lone surrogates
  for (let seed = 1; seed <= 50; seed++) {
    const text = randomText(seed, 400);
    assert.equal(twiceEscapedBytes(text), actual(text), `seed ${seed}`);
    assert.equal(twiceEscapedBytes(text, 7, 211), actual(text.slice(7, 211)), `seed ${seed}, a slice`);
  }
});

test("partEnd: the parts cover the text, each within the budget, never between the two halves of a pair", () => {
  for (const budget of [16, 40, 97]) {
    for (let seed = 1; seed <= 30; seed++) {
      const text = randomText(seed, 300);
      const parts: string[] = [];
      for (let from = 0; from < text.length;) {
        const end = partEnd(text, from, budget);
        assert.ok(end > from, `seed ${seed}, budget ${budget}: the part moves on`);
        assert.ok(twiceEscapedBytes(text, from, end) <= budget, `seed ${seed}, budget ${budget}: within the budget`);
        const last = text.charCodeAt(end - 1);
        const after = text.charCodeAt(end);
        assert.ok(
          !(last >= 0xd800 && last <= 0xdbff && after >= 0xdc00 && after <= 0xdfff),
          `seed ${seed}, budget ${budget}: not inside a pair`,
        );
        parts.push(text.slice(from, end));
        from = end;
      }
      assert.equal(parts.join(""), text);
    }
  }
});

test("partEnd: a text within the budget is one part; a budget below one character still moves on by one", () => {
  const text = 'a "quoted" text\n';
  assert.equal(partEnd(text, 0, twiceEscapedBytes(text)), text.length);
  assert.equal(partEnd(text, 0, 1_000_000), text.length);
  assert.equal(partEnd(text, 4, 1_000_000), text.length);
  assert.equal(partEnd('"x', 0, 1), 1, "a quote takes 4 bytes: one character all the same");
  assert.equal(partEnd("😀x", 0, 1), 2, "a pair is never cut");
  assert.equal(partEnd(text, text.length, 10), text.length, "nothing left");
});

test("the limits: a part well inside the 10 MiB of an SDK's stdio reader, every app-only answer inside it, and a request reader that takes any save within the cap", () => {
  const SDK_STDIO_LIMIT = 10 * 1024 * 1024;
  assert.ok(CONTENT_PART_MAX_BYTES <= SDK_STDIO_LIMIT / 2);
  assert.ok(APP_ANSWER_MAX_BYTES < SDK_STDIO_LIMIT);
  assert.ok(CONTENT_PART_MAX_BYTES < APP_ANSWER_MAX_BYTES);
  // a control character takes six bytes in a request's JSON, the most any byte of a text takes
  assert.equal(Buffer.byteLength(JSON.stringify("\u0001")) - 2, 6);
  assert.ok(requestMaxBytes(MAX_DOC_BYTES) >= 6 * MAX_DOC_BYTES + 64 * 1024);
});

/** what a list takes in an app-only answer: its JSON escaped once more, without the brackets' quotes */
const listBytes = (list: readonly unknown[]): number => Buffer.byteLength(JSON.stringify(JSON.stringify(list))) - 2;

test("entryBytes: an entry of a list as the answer's text block carries it, with its comma", () => {
  for (const entry of ['a "quoted" line\n', ...ALPHABET, { rule: "Rule_1", matchedBy: ['"x"'] }, 42, null]) {
    // [a] takes 2 bytes of brackets and the entry; [a,a] one more entry and its comma
    assert.equal(entryBytes(entry), listBytes([entry, entry]) - listBytes([entry]), JSON.stringify(entry));
  }
});

test("keepWithin: each list keeps its first entries within the budget, in the lists' order, and counts the rest", () => {
  const errors = ['e1 "quoted"', "e2", "e3"];
  const warnings = ["w1", "w2"];
  const all = keepWithin({ errors, warnings }, 1_000_000);
  assert.deepEqual(all.kept, { errors, warnings });
  assert.deepEqual(all.omitted, { errors: 0, warnings: 0 });

  const two = entryBytes(errors[0]) + entryBytes(errors[1]);
  const cut = keepWithin({ errors, warnings }, two + entryBytes("e3") - 1);
  assert.deepEqual(cut.kept, { errors: errors.slice(0, 2), warnings: [] }, "e3 and w1 take one byte more than is left");
  assert.deepEqual(cut.omitted, { errors: 1, warnings: 2 });

  // a list stops at its first entry that does not fit; the next list may still take a smaller one
  const long = "x".repeat(1_000);
  const next = keepWithin({ errors: ["e1", long, "e3"], warnings: ["w1"] }, entryBytes("e1") + entryBytes("w1"));
  assert.deepEqual(next.kept, { errors: ["e1"], warnings: ["w1"] });
  assert.deepEqual(next.omitted, { errors: 2, warnings: 0 });

  const none = keepWithin({ errors, warnings }, 0);
  assert.deepEqual(none.kept, { errors: [], warnings: [] });
  assert.deepEqual(none.omitted, { errors: 3, warnings: 2 });
});

test("keepWithin: what it keeps fits the budget on the wire, every kind of character included", () => {
  const lines = Array.from(
    { length: 400 },
    (_, i) => `${ALPHABET[i % ALPHABET.length]} line ${i} ${ALPHABET.join("")}`,
  );
  for (const budget of [0, 10, 1_000, 5_000, 50_000]) {
    const { kept, omitted } = keepWithin({ lines }, budget);
    assert.equal(kept.lines.length + omitted.lines, lines.length);
    assert.ok(listBytes(kept.lines) - 2 <= Math.max(0, budget - 1), `budget ${budget}: ${listBytes(kept.lines)}`);
  }
});
