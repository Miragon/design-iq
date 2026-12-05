/**
 * Where an edit lies, in lines: the text lane compares what the lines outside
 * it mean before and after (parse diagnostics, fences, headings), so it maps
 * every untouched line of the text before to its line after. Pure.
 */

/** the lines one exact replacement touches, 1-based and inclusive */
export interface EditRegion {
  /** the first line the match touches (the same line before and after) */
  readonly start: number;
  /** the last line it touches before the edit: the line after it is untouched */
  readonly end: number;
  /** the last line the replacement covers after the edit; below `start` when it left no line of its own */
  readonly afterEnd: number;
  /** lines the edit added (negative: removed) */
  readonly delta: number;
}

/** the offset each line starts at: a line ends at "\n", in Markdown also at a lone "\r" (CommonMark) */
export function lineStarts(text: string, markdown: boolean): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || (markdown && ch === "\r" && text[i + 1] !== "\n")) starts.push(i + 1);
  }
  return starts;
}

/** the 1-based line `offset` lies in (a line break belongs to the line it ends) */
export function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * The region of replacing `find` at `at` with `replace`. A line before the
 * match is untouched when its line break lies before it; a line after it when
 * it starts after the match and, starting right at its end, still starts a
 * line after the edit (a replacement that drops the match's last line break
 * joins that line to the edited one).
 */
export function editRegion(
  text: string,
  at: number,
  find: string,
  replace: string,
  markdown: boolean,
  afterLineCount: number,
): EditRegion {
  const starts = lineStarts(text, markdown);
  const start = lineAt(starts, at);
  const matchEnd = at + find.length;
  const breaks = (ch: string | undefined): boolean => ch === "\n" || (markdown && ch === "\r");
  const lineAtEnd = lineAt(starts, matchEnd);
  const startsLineAfter = replace.length > 0 ? breaks(replace[replace.length - 1]) : at === 0 || breaks(text[at - 1]);
  const firstUntouched = starts[lineAtEnd - 1] === matchEnd && startsLineAfter ? lineAtEnd : lineAtEnd + 1;
  const end = Math.max(start, firstUntouched - 1);
  const delta = afterLineCount - starts.length;
  return { start, end, afterEnd: end + delta, delta };
}

/** the line an untouched line of the text before has after the edit; undefined inside the region */
export function afterLineOf(region: EditRegion, line: number): number | undefined {
  if (line < region.start) return line;
  if (line > region.end) return line + region.delta;
  return undefined;
}

/** whether a line of the text after the edit lies in what the replacement covers */
export function inAfterRegion(region: EditRegion, line: number): boolean {
  return line >= region.start && line <= region.afterEnd;
}

/** `text` with lines `from` to `to` emptied (their line breaks kept) */
export function blankLines(text: string, from: number, to: number): string {
  const lines = text.split("\n");
  for (let i = from - 1; i < to && i < lines.length; i++) lines[i] = "";
  return lines.join("\n");
}
