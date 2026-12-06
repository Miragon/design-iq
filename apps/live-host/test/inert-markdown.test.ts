/**
 * A person's text in what designIQ writes to a git host (src/domain/inert-markdown.ts):
 * shown as written, never a mention, a reference or a closing keyword the host acts on.
 * What GitLab does with them was checked on a real GitLab 19.6: a `fixes #12` closed
 * #12 on merge from inside a code span, and not with a no-break space after `fixes`;
 * an `@max` in a code span, in a description and in a title, notified no one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { codeSpan, lineText, textBlock, titleText, withoutClosingKeywords } from "../src/domain/inert-markdown.ts";
import { cpuMs } from "./cpu-time.ts";

const NBSP = "\u00a0";

/** GitLab's default issue_closing_pattern (config/initializers/1_settings.rb), for `#<n>` */
const GITLAB_CLOSING =
  /\b(?:[Cc]los(?:e[sd]?|ing)|[Ff]ix(?:e[sd]|ing)?|[Rr]esolv(?:e[sd]?|ing)|[Ii]mplement(?:s|ed|ing)?):? +(?:issues? +)?#\d/;
/** GitHub's closing keywords, any case, a colon or not, then an ASCII blank (Ruby's `\s`;
 *  GitHub's own pattern is not public, and it links nothing in a code span either) */
const GITHUB_CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t\f\v]+#\d/i;

test("withoutClosingKeywords: no keyword of GitHub or GitLab is followed by the space either wants, every form and case", () => {
  const keywords = ["close", "closes", "closed", "closing", "fix", "fixes", "fixed", "fixing", "resolve", "resolves"];
  keywords.push("resolved", "resolving", "implement", "implements", "implemented", "implementing");
  for (const keyword of keywords) {
    for (const form of [keyword, keyword.toUpperCase(), `${keyword[0]!.toUpperCase()}${keyword.slice(1)}`]) {
      for (const text of [`${form} #12`, `${form}: #12`, `${form}   issue #12`, `x(${form}\t#12)`, `pre${form} #12`]) {
        const inert = withoutClosingKeywords(text);
        assert.doesNotMatch(inert, GITLAB_CLOSING, JSON.stringify(text));
        assert.doesNotMatch(inert, GITHUB_CLOSING, JSON.stringify(text));
        assert.equal(inert.replaceAll(NBSP, " "), text.replaceAll("\t", " "), `${JSON.stringify(text)} reads the same`);
      }
    }
  }
  assert.equal(withoutClosingKeywords("Order value fixed at 12"), `Order value fixed${NBSP}at 12`);
  assert.equal(withoutClosingKeywords("no keyword #12 here"), "no keyword #12 here");
  assert.equal(withoutClosingKeywords("fixes\n#12"), "fixes\n#12", "a line break is no space either host takes");
});

test("codeSpan: one line, a fence no backtick in the text closes, the text kept whole; empty is nothing", () => {
  assert.equal(codeSpan("order-to-cash"), "`order-to-cash`");
  assert.equal(codeSpan("a `b` c"), "``a `b` c``");
  assert.equal(codeSpan("``x"), "``` ``x ```", "a leading backtick behind a space");
  assert.equal(codeSpan(" both "), "`  both  `", "CommonMark strips one space at each end: two keep one");
  assert.equal(codeSpan("a\n\n/label ~x\r\n/merge\rend"), "`a  /label ~x /merge end`", "no line of its own");
  assert.equal(codeSpan("ask @max: fixes #12"), `\`ask @max: fixes${NBSP}#12\``);
  assert.equal(codeSpan(""), "");
});

test("codeSpan in a table cell: its pipes escaped, which GFM shows as pipes inside the span", () => {
  assert.equal(codeSpan("a | b", { cell: true }), "`a \\| b`");
  assert.equal(codeSpan("a\\|b", { cell: true }), "`a\\\\|b`", "a backslash of its own stays before the escape");
  assert.equal(codeSpan("a | b"), "`a | b`", "outside a table a pipe is a pipe");
  const row = `| ${codeSpan("x\n\n| y | z |\n/close", { cell: true })} | \`1\` |`;
  assert.equal(row.split("\n").length, 1, "one row");
  assert.equal(row.replaceAll("\\|", "").split("|").length - 1, 3, "three cell borders");
});

test("textBlock: a fence no line closes, each line's closing keywords inert, its lines' blanks kept", () => {
  assert.equal(textBlock(["ERROR a: b", "WARN c"]), "```text\nERROR a: b\nWARN c\n```");
  const block = textBlock(["x ``` y", "````", "fixes #12\n/close\r\nend", " indented"]);
  assert.equal(block, `\`\`\`\`\`text\nx \`\`\` y\n\`\`\`\`\nfixes${NBSP}#12\n/close\nend\n indented\n\`\`\`\`\``);
  // no line inside is as long a fence as the block's own
  const lines = block.split("\n");
  assert.ok(lines.slice(1, -1).every((line) => !line.trimStart().startsWith("`````")));
});

test("titleText: one line, closing keywords inert, a code span only when it mentions", () => {
  assert.equal(titleText("  Q3 credit rules  "), "Q3 credit rules");
  assert.equal(titleText("Credit check:\n closes #12\r\n/label ~x"), `Credit check: closes${NBSP}#12 /label ~x`);
  assert.equal(titleText("thanks @max, fixes #3"), `\`thanks @max, fixes${NBSP}#3\``);
  assert.equal(titleText("\n \n"), "");
  // a reference is as written (docs/extending/connectors.md says so): it links, it closes nothing
  assert.equal(titleText("Rabatt for #12, ~urgent and !3"), "Rabatt for #12, ~urgent and !3");
});

test("lineText: one line, closing keywords inert, never a code span (a name in a commit trailer)", () => {
  assert.equal(lineText("Petra Pilot, fixes #12\nCloses #13"), `Petra Pilot, fixes${NBSP}#12 Closes${NBSP}#13`);
  assert.equal(lineText("  Petra @max  "), "Petra @max");
  assert.equal(lineText(" \r\n "), "");
  assert.equal(titleText("Petra @max"), `\`${lineText("Petra @max")}\``, "a title of it is its code span");
});

test("each is linear in its text: a long line of backticks, blanks or keywords", () => {
  const long = (unit: string): string => unit.repeat(200_000);
  // CPU time, not the wall clock's (test/cpu-time.ts): a busy machine does not stretch it
  const took = cpuMs(() => {
    codeSpan(long("`"));
    codeSpan(long("fix "), { cell: true });
    textBlock([long("`"), long(" "), long("close")]);
    titleText(long("fixes\t"));
    lineText(long("fixes\n"));
    withoutClosingKeywords(`close${long(" ")}x`);
  });
  assert.ok(took < 2000, `${Math.round(took)} ms of CPU time`);
});
