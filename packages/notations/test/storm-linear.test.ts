/**
 * The Event Storming reader's comment and parenthesis passes (extract.ts): what
 * the old rebuild-and-rescan loop and `/\([^)]*\)/g` produced, in linear time
 * (review of H3).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { extractModelGraph, stormStripBlockComments, stormWithoutParens } from "../extract.ts";

/** the old loop, kept as the reference */
function reference(line: string): { kept: string; open: boolean } {
  const indexOutsideQuotes = (text: string): number => {
    let inQuote = false;
    for (let i = 0; i + 2 <= text.length; i++) {
      if (text[i] === "'") {
        inQuote = !inQuote;
        continue;
      }
      if (!inQuote && text.startsWith("/*", i)) return i;
    }
    return -1;
  };
  let working = line;
  let open = indexOutsideQuotes(working);
  while (open >= 0) {
    const close = working.indexOf("*/", open + 2);
    if (close < 0) return { kept: working.slice(0, open), open: true };
    working = `${working.slice(0, open)} ${working.slice(close + 2)}`;
    open = indexOutsideQuotes(working);
  }
  return { kept: working, open: false };
}

test("stormStripBlockComments and stormWithoutParens: the old results on random lines", () => {
  const pieces = ["/*", "*/", "/", "*", "'", "a", " ", "(", ")", "x)", "(on A)", "/**/"];
  let seed = 17;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let i = 0; i < 50_000; i++) {
    let line = "";
    for (let n = next(14); n > 0; n--) line += pieces[next(pieces.length)];
    assert.deepEqual(stormStripBlockComments(line), reference(line), JSON.stringify(line));
    assert.equal(stormWithoutParens(line), line.replace(/\([^)]*\)/g, " "), JSON.stringify(line));
  }
});

test("a long line of comments or open parentheses reads in linear time", () => {
  for (const board of ["title T\nevent A " + "/**/".repeat(100_000), "title T\nevent A " + "(".repeat(100_000)]) {
    const started = performance.now();
    extractModelGraph("board.storm", board);
    assert.ok(performance.now() - started < 1000, `${Math.round(performance.now() - started)} ms`);
  }
});
