/**
 * Where an edit lies in lines: the text lane maps every untouched line of the
 * text before to its line after, so a parse problem, a fence or a heading
 * outside the edit is compared with itself (src/domain/text-edit/region.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { afterLineOf, editRegion, inAfterRegion, lineAt, lineStarts } from "../src/domain/text-edit/region.ts";

/** the region of replacing the one `find` in `text`, and the text after */
function region(text: string, find: string, replace: string, markdown = false) {
  const at = text.indexOf(find);
  assert.ok(at >= 0 && text.indexOf(find, at + 1) < 0, "the fixture's find is unique");
  const after = text.slice(0, at) + replace + text.slice(at + find.length);
  return { ...editRegion(text, at, find, replace, markdown, lineStarts(after, markdown).length), after };
}

/** every untouched line keeps its text: the mapping the comparisons rely on */
function assertUntouchedLinesMap(text: string, find: string, replace: string, markdown = false): void {
  const r = region(text, find, replace, markdown);
  const split = (s: string): string[] => s.split(markdown ? /\r\n|\r|\n/ : "\n");
  const before = split(text);
  const after = split(r.after);
  before.forEach((line, i) => {
    const then = afterLineOf(r, i + 1);
    if (then !== undefined) assert.equal(after[then - 1], line, `line ${i + 1} maps to ${then}`);
  });
  after.forEach((_, i) => {
    const mapped = before.some((__, j) => afterLineOf(r, j + 1) === i + 1);
    assert.equal(mapped, !inAfterRegion(r, i + 1), `after line ${i + 1}: in the region or mapped, never both`);
  });
}

test("lineAt: a line break belongs to the line it ends", () => {
  const starts = lineStarts("ab\ncd\n", false);
  assert.deepEqual(starts, [0, 3, 6]);
  assert.equal(lineAt(starts, 0), 1);
  assert.equal(lineAt(starts, 2), 1);
  assert.equal(lineAt(starts, 3), 2);
  assert.equal(lineAt(starts, 6), 3);
  // Markdown also breaks at a lone carriage return, and once at CRLF
  assert.deepEqual(lineStarts("a\rb\r\nc", true), [0, 2, 5]);
  assert.deepEqual(lineStarts("a\rb\r\nc", false), [0, 5]);
});

test("a replacement inside one line touches that line only", () => {
  assert.deepEqual(
    { ...region("a\nbXb\nc", "X", "Y"), after: undefined },
    { start: 2, end: 2, afterEnd: 2, delta: 0, after: undefined },
  );
  assertUntouchedLinesMap("a\nbXb\nc", "X", "Y");
});

test("lines added or removed shift the lines below", () => {
  const added = region("a\nb\nc\nd", "b", "b1\nb2\nb3");
  assert.deepEqual([added.start, added.end, added.afterEnd, added.delta], [2, 2, 4, 2]);
  assert.equal(afterLineOf(added, 3), 5);
  assertUntouchedLinesMap("a\nb\nc\nd", "b", "b1\nb2\nb3");

  // a whole line deleted with its line break: the replacement covers no line
  const deleted = region("a\nb\nc", "b\n", "");
  assert.deepEqual([deleted.start, deleted.end, deleted.afterEnd, deleted.delta], [2, 2, 1, -1]);
  assert.equal(afterLineOf(deleted, 3), 2);
  assertUntouchedLinesMap("a\nb\nc", "b\n", "");
});

test("a replacement that drops the match's last line break joins the next line to the edit", () => {
  const joined = region("a\nb\nc", "b\n", "x");
  assert.deepEqual([joined.start, joined.end, joined.afterEnd, joined.delta], [2, 3, 2, -1]);
  assert.equal(afterLineOf(joined, 3), undefined);
  assertUntouchedLinesMap("a\nb\nc", "b\n", "x");
  // a match that starts with the line break before it touches that line too
  const before = region("a\nb\nc", "\nb", "");
  assert.deepEqual([before.start, before.end, before.afterEnd], [1, 2, 1]);
  assertUntouchedLinesMap("a\nb\nc", "\nb", "");
});

test("the first and the last line, with and without a final line break", () => {
  for (const [text, find, replace] of [
    ["a\nb\n", "a", "x\ny"],
    ["a\nb\n", "a\n", ""],
    ["a\nb\n", "b\n", "c\nd\n"],
    ["a\nb", "b", ""],
    ["a\nb\n", "b\n", "c"],
    ["a", "a", "b\n"],
  ] as const) {
    assertUntouchedLinesMap(text, find, replace);
  }
});

test("Markdown line breaks: CRLF and a lone CR count once each", () => {
  assertUntouchedLinesMap("# A\r\n\r\ntext\r\n## B\r\nmore\r\n", "text", "one\r\ntwo", true);
  assertUntouchedLinesMap("# A\rtext\r## B\rmore", "text\r", "", true);
});
