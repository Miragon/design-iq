/**
 * A person's text in what designIQ writes to a git host (a release's pull or merge
 * request, its title, its commit), as Markdown the host shows and never acts on.
 * Names in a model, test case names, paths, validation messages and a release's
 * title are all a person's text here, and both hosts act on text:
 *
 *   - a mention (`@max`, `@all`, a team) notifies people
 *   - a reference (`#12`, `!3`, `~label`) links what it names and leaves a note there
 *   - a closing keyword (`fixes #12`) closes that issue once the request merges
 *
 * In an inline code span or a code block, GitHub and GitLab link no mention and no
 * reference. GitLab still reads closing keywords there: it scans the raw text of the
 * title, the description and the commits (Gitlab::ClosingIssueExtractor), so a
 * `fixes #12` in a code span closed #12 on a real GitLab 19.6. The spaces after a
 * closing keyword become no-break spaces, which read the same and which no host's
 * pattern takes for the space it wants. GitLab's quick actions are the GitLab
 * adapter's to escape (adapters/gitlab/quick-actions.ts): they are GitLab's alone.
 */

const NBSP = "\u00a0";

/**
 * The closing keywords of GitHub (close, fix, resolve and their forms) and of GitLab's
 * default issue_closing_pattern (implement as well), in any case, an optional colon,
 * then the blanks before the issue. No word boundary is asked for, so this finds more
 * than either host does and never less. Linear: every alternative starts with a letter.
 */
const CLOSING = /(?:clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?):?([^\S\r\n]+)/gi;

/** where Markdown ends a line (and GitLab, which drops a carriage return) */
const LINE_BREAK = /\r\n?|\n/;
const LINE_BREAKS = new RegExp(LINE_BREAK.source, "g");

/** `text` whose closing keywords close nothing: the blanks after each one are no-break spaces */
export function withoutClosingKeywords(text: string): string {
  return text.replace(
    CLOSING,
    (match, blanks: string) => match.slice(0, match.length - blanks.length) + NBSP.repeat(blanks.length),
  );
}

/** the longest run of backticks in `text` (a loop: a spread of every run overflowed the stack on a long one) */
function longestBackticks(text: string): number {
  let longest = 0;
  let run = 0;
  for (const char of text) {
    run = char === "`" ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

/**
 * `text` as one inline code span: on one line (a code span shows a line break as a
 * space anyway), in a fence no backtick in it can close, its closing keywords inert.
 * In a table cell (`cell`) its pipes are escaped, which GitHub and GitLab show as pipes
 * there. An empty text is nothing at all.
 */
export function codeSpan(text: string, { cell = false }: { cell?: boolean } = {}): string {
  let inner = withoutClosingKeywords(text.replace(LINE_BREAKS, " "));
  if (cell) inner = inner.replaceAll("|", "\\|");
  if (inner === "") return "";
  const fence = "`".repeat(longestBackticks(inner) + 1);
  // CommonMark strips one space at each end of a span that has one at both: a span
  // that starts or ends with a backtick, or a space, keeps its text behind a space each
  const pad =
    inner.startsWith("`") ||
    inner.endsWith("`") ||
    (inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() !== "")
      ? " "
      : "";
  return `${fence}${pad}${inner}${pad}${fence}`;
}

/**
 * `lines` as one fenced text block no line of it can close, each line's closing
 * keywords inert. A line the GitLab adapter escapes keeps its word joiner, which a
 * code block shows as nothing.
 */
export function textBlock(lines: readonly string[]): string {
  const all = lines.flatMap((line) => line.split(LINE_BREAK)).map(withoutClosingKeywords);
  const fence = "`".repeat(all.reduce((n, line) => Math.max(n, longestBackticks(line) + 1), 3));
  return [`${fence}text`, ...all, fence].join("\n");
}

/**
 * A person's text on one line (its line breaks and the blanks around them one space),
 * its closing keywords inert: what a commit message may quote of it, a name in a
 * trailer too. Its references (`#12`, `!3`, `~label`) and mentions stay as written.
 */
export function lineText(text: string): string {
  return withoutClosingKeywords(
    text
      .split(LINE_BREAK)
      .map((part) => part.trim())
      .filter(Boolean)
      .join(" "),
  );
}

/**
 * A person's text in a title or a commit subject: one line, its closing keywords
 * inert (lineText), and a code span when it has an `@` (GitLab notifies a mention in a
 * merge request's title, and none in a code span there). A title without one reads as
 * written, and a reference in it (`#12`, `!3`, `~label`) links what it names.
 */
export function titleText(text: string): string {
  const line = lineText(text);
  return line.includes("@") ? codeSpan(line) : line;
}
