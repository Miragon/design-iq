/**
 * Minimal-diff text writing — sync rule 2 from docs/platform-concept.md:
 * clients write minimal diffs into the shared Y.Text, never replace-all.
 * A full replace turns every concurrent remote edit into a conflict and
 * destroys remote cursor/selection positions; a minimal diff merges cleanly.
 */
import type * as Y from "yjs";

/** trim common prefix/suffix between two strings → the changed middle */
export function diffRegion(prev: string, next: string): { start: number; endPrev: number; endNext: number } {
  let start = 0;
  const minLen = Math.min(prev.length, next.length);
  while (start < minLen && prev[start] === next[start]) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev--;
    endNext--;
  }
  return { start, endPrev, endNext };
}

/** where the line breaks that close the text begin (its length when none do) */
export function closingBreaksAt(text: string): number {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--;
  return end;
}

/** one replacement in a text: `deleteCount` characters at `at`, `insert` in their place */
export interface Hunk {
  at: number;
  deleteCount: number;
  insert: string;
}

/**
 * The minimal edit from `prev` to `next` as hunks, last first, so each one
 * applies at its own `at`: the changed middle, and apart from it a change
 * to the line breaks that close the text. A writer that adds the closing
 * line break a file lacks (or drops one) leaves the two texts no common
 * suffix, and one changed middle would run from the edit to the end of the
 * text. Two peers' concurrent edits would each replace that whole tail, and
 * the merge keeps both tails.
 */
export function diffHunks(prev: string, next: string): Hunk[] {
  const prevBody = closingBreaksAt(prev);
  const nextBody = closingBreaksAt(next);
  const prevClosing = prev.slice(prevBody);
  const nextClosing = next.slice(nextBody);
  const hunks: Hunk[] = [];
  const push = (at: number, deleteCount: number, insert: string): void => {
    if (deleteCount > 0 || insert !== "") hunks.push({ at, deleteCount, insert });
  };
  if (prevClosing === nextClosing) {
    const { start, endPrev, endNext } = diffRegion(prev, next);
    push(start, endPrev - start, next.slice(start, endNext));
    return hunks;
  }
  const closing = diffRegion(prevClosing, nextClosing);
  push(prevBody + closing.start, closing.endPrev - closing.start, nextClosing.slice(closing.start, closing.endNext));
  const { start, endPrev, endNext } = diffRegion(prev.slice(0, prevBody), next.slice(0, nextBody));
  push(start, endPrev - start, next.slice(start, endNext));
  return hunks;
}

/** writes hunks (as diffHunks orders them) into `ytext` — inside the caller's transaction */
export function applyHunks(ytext: Y.Text, hunks: readonly Hunk[]): void {
  for (const { at, deleteCount, insert } of hunks) {
    if (deleteCount > 0) ytext.delete(at, deleteCount);
    if (insert !== "") ytext.insert(at, insert);
  }
}

/** `text` with hunks (as diffHunks orders them) applied, as applyHunks writes them */
export function patchText(text: string, hunks: readonly Hunk[]): string {
  let patched = text;
  for (const { at, deleteCount, insert } of hunks) {
    patched = patched.slice(0, at) + insert + patched.slice(at + deleteCount);
  }
  return patched;
}

/** the most lines a merge's diffs may change: a larger edit gives way rather than stall the canvas that drops it */
const MAX_LINE_EDITS = 1000;

/**
 * The text cut into lines, each led by the line break before it (CRLF or
 * LF). Without its closing line breaks (closingBreaksAt), the text then ends
 * on a line boundary: a line appended after the last one is an insertion,
 * not a change of that line.
 */
function linesOf(text: string): string[] {
  const lines: string[] = [];
  let from = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) {
    const lineBreak = text[at - 1] === "\r" ? at - 1 : at;
    if (lineBreak === 0) continue;
    lines.push(text.slice(from, lineBreak));
    from = lineBreak;
  }
  if (from < text.length) lines.push(text.slice(from));
  return lines;
}

/** a changed run of a base text's lines, `start` up to `end` (equal: an insertion), and the lines in its place */
interface LineHunk {
  start: number;
  end: number;
  lines: readonly string[];
}

/**
 * Myers' O(ND) diff of two texts' lines (as ids), the common lines at both
 * ends trimmed first: the changed runs of `from`, in order, each with the
 * lines of `to` in its place. Undefined past MAX_LINE_EDITS changed lines.
 */
function lineHunks(from: readonly number[], to: readonly number[], toLines: readonly string[]): LineHunk[] | undefined {
  let head = 0;
  while (head < from.length && head < to.length && from[head] === to[head]) head++;
  let tail = 0;
  while (
    tail < from.length - head &&
    tail < to.length - head &&
    from[from.length - 1 - tail] === to[to.length - 1 - tail]
  ) {
    tail++;
  }
  const a = from.slice(head, from.length - tail);
  const b = to.slice(head, to.length - tail);
  const limit = Math.min(a.length + b.length, MAX_LINE_EDITS);
  const furthestXOnDiagonal = new Int32Array(2 * limit + 3).fill(-1);
  const center = limit + 1;
  furthestXOnDiagonal[center + 1] = 0;
  // a round overwrites the diagonals it reads, and the backtrack needs them as that round found them
  const diagonalsBeforeRound: Int32Array[] = [];
  const predecessorOffset = (furthestX: (k: number) => number, k: number): 1 | -1 | 0 => {
    const insertingFrom = furthestX(k + 1);
    const deletingFrom = furthestX(k - 1);
    const insertionFits = insertingFrom >= 0 && insertingFrom - k <= b.length;
    const deletionFits = deletingFrom >= 0 && deletingFrom + 1 <= a.length;
    if (insertionFits && (!deletionFits || insertingFrom >= deletingFrom + 1)) return 1;
    return deletionFits ? -1 : 0;
  };
  let edits = -1;
  for (let d = 0; d <= limit && edits < 0; d++) {
    diagonalsBeforeRound.push(furthestXOnDiagonal.slice(center - d - 1, center + d + 2));
    const furthestX = (k: number): number => furthestXOnDiagonal[center + k]!;
    for (let k = -d; k <= d; k += 2) {
      const offset = predecessorOffset(furthestX, k);
      if (offset === 0) {
        furthestXOnDiagonal[center + k] = -1;
        continue;
      }
      let x = offset === 1 ? furthestX(k + 1) : furthestX(k - 1) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      furthestXOnDiagonal[center + k] = x;
      if (x === a.length && y === b.length) {
        edits = d;
        break;
      }
    }
  }
  if (edits < 0) return undefined;

  const sharedLines: Array<[number, number]> = [];
  let x = a.length;
  let y = b.length;
  for (let d = edits; d > 0; d--) {
    const round = diagonalsBeforeRound[d]!;
    const furthestX = (k: number): number => round[k + d + 1]!;
    const k = x - y;
    const offset = predecessorOffset(furthestX, k);
    const fromX = furthestX(k + offset);
    const fromY = fromX - (k + offset);
    const snakeStartX = offset === 1 ? fromX : fromX + 1;
    for (; x > snakeStartX; x--, y--) sharedLines.push([x - 1, y - 1]);
    x = fromX;
    y = fromY;
  }
  for (; x > 0; x--, y--) sharedLines.push([x - 1, y - 1]);
  sharedLines.reverse().push([a.length, b.length]);

  const hunks: LineHunk[] = [];
  let lastA = -1;
  let lastB = -1;
  for (const [atA, atB] of sharedLines) {
    if (atA > lastA + 1 || atB > lastB + 1) {
      hunks.push({ start: head + lastA + 1, end: head + atA, lines: toLines.slice(head + lastB + 1, head + atB) });
    }
    lastA = atA;
    lastB = atB;
  }
  return hunks;
}

/** one changed run of lines between two texts (lineChanges) */
export interface LineChange {
  /** the first line of the run in the first text, from 1 */
  line: number;
  /** its lines in the first text */
  removed: string[];
  /** the lines in their place in the second text */
  added: string[];
}

/**
 * What differs between two texts, line by line, for a person to read (the release
 * dialog's two versions of a file in conflict): each changed run of lines, in order.
 * Undefined past the diff's size bound (MAX_LINE_EDITS changed lines).
 */
export function lineChanges(prev: string, next: string): LineChange[] | undefined {
  const before = prev.split(/\r?\n/);
  const after = next.split(/\r?\n/);
  const ids = new Map<string, number>();
  const idsOf = (lines: readonly string[]): number[] =>
    lines.map((line) => {
      let id = ids.get(line);
      if (id === undefined) ids.set(line, (id = ids.size));
      return id;
    });
  const hunks = lineHunks(idsOf(before), idsOf(after), after);
  return hunks?.map((h) => ({ line: h.start + 1, removed: before.slice(h.start, h.end), added: [...h.lines] }));
}

/**
 * A three-way merge by lines: the changes `base` → `next` (a local edit)
 * placed into `current` (`base` with the changes that arrived meanwhile), as
 * hunks against `current`, last first (applyHunks). A change of the same
 * lines as one that arrived, or an insertion strictly inside one, is a
 * conflict (undefined); an insertion at its edge merges, and insertions at
 * the same point both go in, the arrived one first. A change both made alike
 * conflicts too: two moves of one shape delete the same line, and each
 * inserts its own. So do two changes that both start at the first line, an
 * empty text's included: no line break leads that line, so the change placed
 * second would run into the last line of the first. The local edit merges
 * whole or not at all: half of a canvas operation (a moved shape deleted
 * where it was, not inserted where it goes) is a model nobody made. Lines are
 * compared with the break before them, so `base`, `current` and `next` are
 * texts without their closing line breaks.
 */
export function mergeLines(
  base: string,
  current: string,
  next: string,
  opts: {
    /** a change both made alike goes in once (a retried save), not as a conflict or twice */
    sameOnce?: boolean;
    /** an insertion at either edge of a change of lines the other made is a conflict, as
     *  in git: the lines around a deleted block are ambiguous anchors (a save's) */
    edgesClash?: boolean;
  } = {},
): Hunk[] | undefined {
  const ids = new Map<string, number>();
  const idsOf = (lines: readonly string[]): number[] =>
    lines.map((line) => {
      let id = ids.get(line);
      if (id === undefined) ids.set(line, (id = ids.size));
      return id;
    });
  const currentLines = linesOf(current);
  const nextLines = linesOf(next);
  const baseIds = idsOf(linesOf(base));
  const arrived = lineHunks(baseIds, idsOf(currentLines), currentLines);
  const local = lineHunks(baseIds, idsOf(nextLines), nextLines);
  if (!arrived || !local) return undefined;

  const lineAt = [0];
  for (const line of currentLines) lineAt.push(lineAt.at(-1)! + line.length);
  const hunks: Hunk[] = [];
  let before = 0;
  let shift = 0;
  const clash = (hunk: LineHunk, other: LineHunk): boolean =>
    (hunk.start < other.end && other.start < hunk.end) || (hunk.start === 0 && other.start === 0);
  const same = (hunk: LineHunk, other: LineHunk): boolean =>
    hunk.start === other.start &&
    hunk.end === other.end &&
    hunk.lines.length === other.lines.length &&
    hunk.lines.every((line, i) => line === other.lines[i]);
  const atEdge = (insert: LineHunk, change: LineHunk): boolean =>
    insert.start === insert.end &&
    change.end > change.start &&
    (insert.start === change.start || insert.start === change.end);
  for (const hunk of local) {
    if (opts.sameOnce && arrived.some((other) => same(hunk, other))) continue;
    if (arrived.some((other) => clash(hunk, other))) return undefined;
    if (opts.edgesClash && arrived.some((other) => atEdge(hunk, other) || atEdge(other, hunk))) return undefined;
    for (; before < arrived.length && arrived[before]!.end <= hunk.start; before++) {
      const other = arrived[before]!;
      shift += other.lines.length - (other.end - other.start);
    }
    const from = hunk.start + shift;
    const at = lineAt[from]!;
    hunks.push({ at, deleteCount: lineAt[from + hunk.end - hunk.start]! - at, insert: hunk.lines.join("") });
  }
  return hunks.reverse();
}

/**
 * The change `prev` → `next` as one hunk per changed run of lines (the closing
 * line breaks apart, as in diffHunks), in the order applyHunks writes them.
 * One hunk from the first to the last changed character (diffHunks) is the
 * smallest change, but a model edit touches places far apart: a BPMN create
 * changes the lane's flowNodeRef near the top, the process in the middle and
 * the diagram at the end, and that one hunk deletes and re-inserts nearly the
 * whole file. An edit of other lines crossing it (a shape moved meanwhile, a
 * colleague's create) then lands inside text that is gone: a broken model, or
 * the edit lost. Line by line, only the changed lines are rewritten and the
 * crossing edit merges. A hunk that replaces one line by one line is the changed
 * characters only, unless `shrink` is false: a canvas writes whole lines, so two
 * canvases that change one line always delete the same characters, which the
 * merge safety net sees as the conflict it is (model-sync.ts). Past mergeLines'
 * size bound, the single hunk.
 */
export function lineDiffHunks(prev: string, next: string, opts: { shrink?: boolean } = {}): Hunk[] {
  const prevBody = closingBreaksAt(prev);
  const nextBody = closingBreaksAt(next);
  const body = prev.slice(0, prevBody);
  const merged = mergeLines(body, body, next.slice(0, nextBody));
  if (merged === undefined) return diffHunks(prev, next);
  // a hunk that replaces one line by one line shrinks to the characters that
  // change: an attribute edited in place, a one-line text (a hand-written JSON
  // file) keep what they share. A hunk of several lines stays whole lines
  const oneLine = (text: string): boolean => !text.slice(1).includes("\n");
  const lines = merged.map((hunk) => {
    const old = prev.slice(hunk.at, hunk.at + hunk.deleteCount);
    if (opts.shrink === false) return hunk;
    if (old === "" || hunk.insert === "" || !oneLine(old) || !oneLine(hunk.insert)) return hunk;
    const region = diffRegion(old, hunk.insert);
    return {
      at: hunk.at + region.start,
      deleteCount: region.endPrev - region.start,
      insert: hunk.insert.slice(region.start, region.endNext),
    };
  });
  const hunks: Hunk[] = [];
  const prevClosing = prev.slice(prevBody);
  const nextClosing = next.slice(nextBody);
  if (prevClosing !== nextClosing) {
    const closing = diffRegion(prevClosing, nextClosing);
    hunks.push({
      at: prevBody + closing.start,
      deleteCount: closing.endPrev - closing.start,
      insert: nextClosing.slice(closing.start, closing.endNext),
    });
  }
  return [...hunks, ...lines];
}

/**
 * A three-way merge of whole texts: the change `base` → `next` placed into
 * `current` (base with changes that arrived meanwhile), as hunks against
 * `current` (applyHunks), or undefined where the two change the same lines
 * (mergeLines) or an insertion sits at the edge of a change the other made. A
 * change both made alike goes in once. The closing line breaks follow `next` only where `current`
 * left them as `base` had them.
 */
export function mergeTexts(base: string, current: string, next: string): Hunk[] | undefined {
  const baseBody = closingBreaksAt(base);
  const currentBody = closingBreaksAt(current);
  const nextBody = closingBreaksAt(next);
  const body = mergeLines(base.slice(0, baseBody), current.slice(0, currentBody), next.slice(0, nextBody), {
    sameOnce: true,
    edgesClash: true,
  });
  if (body === undefined) return undefined;
  const closing: Hunk[] = [];
  if (base.slice(baseBody) === current.slice(currentBody)) {
    for (const hunk of diffHunks(base.slice(baseBody), next.slice(nextBody))) {
      closing.push({ ...hunk, at: currentBody + hunk.at });
    }
  }
  return [...closing, ...body];
}

/**
 * Write `next` into `ytext` line by line (lineDiffHunks): one transaction that
 * rewrites only the changed lines, and the closing line breaks apart from them.
 * No-op when the content already matches.
 */
export function updateText(ytext: Y.Text, next: string, origin?: unknown): void {
  const doc = ytext.doc;
  if (!doc) throw new Error("updateText requires a Y.Text attached to a Y.Doc");
  const prev = ytext.toString();
  if (prev === next) return;
  doc.transact(() => applyHunks(ytext, lineDiffHunks(prev, next)), origin);
}
