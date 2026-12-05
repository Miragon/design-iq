/**
 * markdownSections: the section tree designIQ local's outline and text lane
 * address a Markdown document by (ADR 0010).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { markdownSections } from "../markdown.ts";

test("headings make sections, each up to the next heading of any level, nested by level", () => {
  const doc = ["# Title", "intro", "## A", "a text", "### A.1", "deep", "## B", "b text"].join("\n");
  assert.deepEqual(markdownSections(doc), [
    { id: "s1", level: 1, heading: "Title", line: 1, endLine: 2 },
    { id: "s2", level: 2, heading: "A", line: 3, endLine: 4, parent: "s1" },
    { id: "s3", level: 3, heading: "A.1", line: 5, endLine: 6, parent: "s2" },
    { id: "s4", level: 2, heading: "B", line: 7, endLine: 8, parent: "s1" },
  ]);
});

test("text before the first heading is s0, but only when it is more than blank lines", () => {
  assert.deepEqual(
    markdownSections("lead\n\n# H\nx\n").map((s) => [s.id, s.line, s.endLine]),
    [
      ["s0", 1, 2],
      ["s1", 3, 4],
    ],
  );
  assert.deepEqual(
    markdownSections("\n\n# H\n").map((s) => s.id),
    ["s1"],
  );
  assert.deepEqual(
    markdownSections("no headings at all\n").map((s) => [s.id, s.endLine]),
    [["s0", 1]],
  );
  assert.deepEqual(markdownSections(""), []);
});

test("a heading inside a fence is no heading; a closing run of # is no part of the text", () => {
  const doc = ["# Real ##", "```md", "# not a heading", "```", "~~~", "## neither", "~~~", "##   Spaced   "].join("\n");
  assert.deepEqual(markdownSections(doc), [
    { id: "s1", level: 1, heading: "Real", line: 1, endLine: 7 },
    { id: "s2", level: 2, heading: "Spaced", line: 8, endLine: 8, parent: "s1" },
  ]);
});

test("not headings: #hashtag, seven #, four spaces of indent; an empty heading is one", () => {
  const doc = ["#hashtag", "####### seven", "    # code", "#", "after"].join("\n");
  assert.deepEqual(
    markdownSections(doc).map((s) => [s.id, s.level, s.heading, s.line]),
    [
      ["s0", 0, "", 1],
      ["s1", 1, "", 4],
    ],
  );
});

test("a shallower heading after a deeper one closes the deeper parent chain; CRLF counts like LF", () => {
  const doc = "### deep\r\n# top\r\n## child\r\n";
  assert.deepEqual(
    markdownSections(doc).map((s) => [s.id, s.parent ?? null]),
    [
      ["s1", null],
      ["s2", null],
      ["s3", "s2"],
    ],
  );
});
