/**
 * The outline budget (docs/local-designiq-design.md#outline-budget): every
 * model-visible outline fits its budget in UTF-8 bytes, a summary first, then
 * "+N more" with the view that shows the rest. Free text is cut per item to
 * ITEM_TEXT_CAP characters. Pure string logic.
 */
import { ITEM_TEXT_CAP, OUTLINE_BUDGET } from "./types.ts";

/** what a cut text ends in */
export const CUT_MARK = "…";

/** in view "element" an element's free text and its own DSL line are cut at this many characters */
export const ELEMENT_TEXT_CAP = 1000;

/**
 * The line an outline ends in when it cut a text: which texts view element
 * shows further, so it holds whichever part was cut (an id, a type, a title
 * or a graph outline's name stays cut in view element too). It names no cap
 * for the cut itself: a part a file writes where a kind word belongs (a role,
 * a DMN type) is cut sooner than ITEM_TEXT_CAP.
 */
const cutNote = (further: string): string => `${CUT_MARK} marks a cut text; ${further}.`;

/** the cut note of a graph outline whose links have ids (Team Topology, Context Map, Value Chain, board) */
export const CUT_NOTE = cutNote(`view element shows free text and a link's label up to ${ELEMENT_TEXT_CAP} characters`);

/**
 * the cut note of a graph outline with a link that has no id (Wardley, Event Storming): no view opens
 * such a link, and an element's view lists its links as the overview does
 */
export const FREE_TEXT_CUT_NOTE = cutNote(
  `view element shows free text up to ${ELEMENT_TEXT_CAP} characters, no view more of a link's label`,
);

/** the cut note of a DMN outline but a rule's element view, which shows a cell and its text whole up to the cap */
export const DMN_CUT_NOTE = cutNote(
  `view element on a rule shows its cells and text up to ${ELEMENT_TEXT_CAP} characters`,
);

/**
 * the cut note of a BPMN outline that cut a name, a text or a property, which view element shows on
 * lines of up to ELEMENT_TEXT_CAP characters
 */
export const BPMN_CUT_NOTE = cutNote(
  `view element shows an element's name, text or property on lines up to ${ELEMENT_TEXT_CAP} characters`,
);

/**
 * the cut note of an outline that cut only what every view cuts (a BPMN vendor attribute's name, a line
 * of view element over ELEMENT_TEXT_CAP characters)
 */
export const NO_MORE_CUT_NOTE = cutNote("no view shows more");

export interface FittedText {
  readonly text: string;
  /** whether the budget cut something ("+N more …" is then the last line) */
  readonly truncated: boolean;
}

/** the UTF-8 length of `text` in bytes (a lone surrogate counts as the 3 bytes of U+FFFD) */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** the longest start of `text` that fits `max` UTF-8 bytes, never splitting a surrogate pair */
export function cutBytes(text: string, max: number): string {
  if (max <= 0) return "";
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let width = code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
    let units = 1;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        width = 4;
        units = 2;
      }
    }
    if (bytes + width > max) return text.slice(0, i);
    bytes += width;
    i += units - 1;
  }
  return text;
}

/** whether `text` holds a cut made by `cut` */
export const isCut = (text: string): boolean => text.endsWith(CUT_MARK);

/**
 * Free text as one line, cut to `cap` characters (code points): runs of white
 * space (line breaks included) become one space, and a longer text keeps its
 * first `cap - 1` characters and ends in "…".
 */
export function cut(text: string, cap: number = ITEM_TEXT_CAP): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const points = Array.from(flat);
  return points.length <= cap ? flat : `${points.slice(0, Math.max(1, cap - 1)).join("")}${CUT_MARK}`;
}

/**
 * The header and as many of `lines` as fit `budget` UTF-8 bytes, in order (a
 * line that does not fit ends the list), then `+N more <moreHint>`. BPMN's
 * outline (the engine's `show` lines) takes this as it is; the other
 * notations' outlines end in it as the last guard. The result never exceeds
 * the budget: a header longer than the budget is cut.
 */
export function fitBudget(
  header: string,
  lines: readonly string[],
  budget: number = OUTLINE_BUDGET,
  moreHint = "lines (use view element, around, scope or find)",
): FittedText {
  const full = [header, ...lines].join("\n");
  if (utf8Bytes(full) <= budget) return { text: full, truncated: false };
  const more = (n: number): string => `+${n} more ${moreHint}`;
  const kept: string[] = [];
  let used = utf8Bytes(header);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const rest = lines.length - i - 1;
    const tail = rest > 0 ? 1 + utf8Bytes(more(rest)) : 0;
    const width = 1 + utf8Bytes(line);
    if (used + width + tail > budget) break;
    kept.push(line);
    used += width;
  }
  const dropped = lines.length - kept.length;
  const text = [header, ...kept, ...(dropped > 0 ? [more(dropped)] : [])].join("\n");
  return { text: utf8Bytes(text) <= budget ? text : cutBytes(text, budget), truncated: true };
}

/**
 * A part of an outline: `head` lines are kept whole (a section title, a
 * decision's columns), `body` lines are cut from the end when the budget is
 * short, and `more(n)` says what `n` cut lines hold and which view shows
 * them ("12 more components (use view find or element)").
 */
export interface Block {
  readonly head: readonly string[];
  readonly body: readonly string[];
  readonly more?: (n: number) => string;
}

const linesBytes = (lines: readonly string[]): number => lines.reduce((sum, line) => sum + 1 + utf8Bytes(line), 0);
const moreOf = (block: Block): ((n: number) => string) => block.more ?? ((n: number) => `${n} more lines`);

/**
 * The header and the blocks within `budget` UTF-8 bytes. When everything does
 * not fit, the heads stay and the bytes left are shared between the bodies
 * (each gets at most what it needs, the rest goes to the others), so a long
 * list of elements leaves room for the links after it. The last line then
 * names every cut: "+12 more components (…); +40 more links (…)". fitBudget
 * is the last guard.
 */
export function fitBlocks(header: string, blocks: readonly Block[], budget: number = OUTLINE_BUDGET): FittedText {
  const all = blocks.flatMap((block) => [...block.head, ...block.body]);
  if (utf8Bytes(header) + linesBytes(all) <= budget) return { text: [header, ...all].join("\n"), truncated: false };

  // room for the last line as if every body were cut whole: what it holds then is never longer
  const reserve = blocks
    .filter((block) => block.body.length > 0)
    .reduce((sum, block) => sum + 3 + utf8Bytes(moreOf(block)(block.body.length)), 1);
  const fixed = utf8Bytes(header) + linesBytes(blocks.flatMap((block) => block.head)) + reserve;
  const needs = blocks.map((block) => linesBytes(block.body));
  const shares = new Array<number>(blocks.length).fill(0);
  let left = Math.max(0, budget - fixed);
  const order = needs.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need);
  order.forEach(({ need, index }, position) => {
    const share = Math.floor(left / (order.length - position));
    shares[index] = Math.min(need, share);
    left -= shares[index]!;
  });

  const lines: string[] = [];
  const cuts: string[] = [];
  blocks.forEach((block, index) => {
    lines.push(...block.head);
    let used = 0;
    let kept = 0;
    for (; kept < block.body.length; kept++) {
      const width = 1 + utf8Bytes(block.body[kept]!);
      if (used + width > shares[index]!) break;
      used += width;
    }
    lines.push(...block.body.slice(0, kept));
    if (kept < block.body.length) cuts.push(moreOf(block)(block.body.length - kept));
  });
  if (cuts.length > 0) lines.push(`+${cuts.join("; +")}`);
  const fitted = fitBudget(header, lines, budget);
  return { text: fitted.text, truncated: true };
}
