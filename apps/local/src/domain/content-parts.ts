/**
 * What crosses the stdio connection with a model near the size cap
 * (docs/local-designiq-design.md#app-only-tools, "Near the size cap").
 *
 * An MCP SDK's stdio reader takes at most 10 MiB in one message and closes the
 * connection past it (ReadBuffer, STDIO_DEFAULT_MAX_BUFFER_SIZE: the client's
 * since @modelcontextprotocol/sdk 1.30 and in 2.x, and this server's own). An
 * app-only answer is JSON in the text block of the JSON-RPC message
 * (mcp/results.ts appResult), so a model's text in it is escaped twice: a board
 * near the cap took 3.2 bytes on the wire per byte of the file with its text
 * twice (`content` and the `xml` alias), 1.6 with it once. So:
 *
 * - get_model_content answers a text in parts, each at most CONTENT_PART_MAX_BYTES
 *   on the wire: `partEnd` cuts the text where its twice-escaped bytes reach the
 *   budget, never between the two halves of a surrogate pair;
 * - no app-only answer takes more than APP_ANSWER_MAX_BYTES: a read's is refused
 *   in words, a conflict is answered without the file's text, and the answer of
 *   a write that was made lists only the first entries of its long lists
 *   (`keepWithin`: a save's findings, the run of a saved test suite) and counts
 *   the rest, so a written file is never reported as not saved;
 * - the server's own reader takes a request of `requestMaxBytes(cap)`: the save of
 *   any text within the cap, however its characters escape.
 */
import { jsonBytes } from "@designiq/mcp-kit/json-bytes";

/** the most one part of get_model_content takes on the wire, in bytes: well inside the 10 MiB of a stdio reader */
export const CONTENT_PART_MAX_BYTES = 4 * 1024 * 1024;

/** what a part's answer takes besides the text: the JSON-RPC envelope, the tool result, the path, the root id, the
 *  version and `next` (a path of 4096 characters takes at most 28 KiB, escaped twice) */
export const PART_FRAME_BYTES = 64 * 1024;

/** the most any app-only answer takes on the wire, in bytes: under the 10 MiB of a stdio reader, with room for the
 *  envelope and the next message's first chunk, which the reader counts in */
export const APP_ANSWER_MAX_BYTES = 8 * 1024 * 1024;

/** the most bytes a request's JSON takes for one byte of a text: a control character, \u0001 */
const MAX_ESCAPED_PER_BYTE = 6;

/**
 * The largest request this server's stdio reader takes: a save of a text of
 * `maxDocBytes` UTF-8 bytes, every byte escaped as long as JSON escapes one, and a
 * MiB for the rest of the request and the reader's chunk.
 */
export function requestMaxBytes(maxDocBytes: number): number {
  return MAX_ESCAPED_PER_BYTE * maxDocBytes + 1024 * 1024;
}

const isHigh = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The bytes code unit `i` of `text` takes as UTF-8 in a JSON string inside a JSON
 * string (what JSON.stringify writes, twice): a quote or a backslash 4, \b \f \n
 * \r \t 3, another control character or a lone surrogate 7 (\\u0001), a pair 2 for
 * each half, the rest its UTF-8 bytes. The slice runs from `from` to `end`: a half
 * of a pair whose other half lies outside it is lone.
 */
function unitBytes(text: string, i: number, from: number, end: number): number {
  const unit = text.charCodeAt(i);
  if (unit === 0x22 || unit === 0x5c) return 4;
  if (unit < 0x20) {
    // \b \f \n \r \t
    return unit === 0x08 || unit === 0x0c || unit === 0x0a || unit === 0x0d || unit === 0x09 ? 3 : 7;
  }
  if (unit < 0x80) return 1;
  if (unit < 0x800) return 2;
  if (isHigh(unit)) return i + 1 < end && isLow(text.charCodeAt(i + 1)) ? 2 : 7;
  if (isLow(unit)) return i > from && isHigh(text.charCodeAt(i - 1)) ? 2 : 7;
  return 3;
}

/**
 * The UTF-8 bytes of `text.slice(from, to)` as an app-only answer carries it: a
 * JSON string inside a JSON string, without the quotes of either.
 */
export function twiceEscapedBytes(text: string, from = 0, to = text.length): number {
  let bytes = 0;
  for (let i = from; i < to; i++) bytes += unitBytes(text, i, from, to);
  return bytes;
}

/**
 * Where the part of `text` that starts at `from` ends: the most code units whose
 * twice-escaped bytes stay within `maxBytes`, but at least one character, and
 * never between the two halves of a surrogate pair.
 */
export function partEnd(text: string, from: number, maxBytes: number): number {
  let bytes = 0;
  let i = from;
  while (i < text.length) {
    const pair = isHigh(text.charCodeAt(i)) && i + 1 < text.length && isLow(text.charCodeAt(i + 1));
    const width = pair ? 2 : 1;
    // a pair is taken whole; a lone half takes its escape
    const cost = pair ? 4 : unitBytes(text, i, from, text.length);
    if (bytes + cost > maxBytes && i > from) break;
    bytes += cost;
    i += width;
  }
  return i;
}

/**
 * The bytes `value` takes as one entry of a list in an app-only answer: its JSON
 * escaped once more, as the answer's text block carries it, and the comma after it;
 * counted, not built (jsonBytes), and no further than past `limit`.
 */
export function entryBytes(value: unknown, limit?: number): number {
  return jsonBytes(value, { escaped: true, ...(limit !== undefined ? { limit } : {}) }) + 1;
}

/**
 * `lists` cut to what `budget` bytes of an app-only answer hold, in their order:
 * each list keeps its first entries while they fit (entryBytes) and stops at the
 * first one that does not; `omitted` counts what each list left out.
 */
export function keepWithin<L extends Readonly<Record<string, readonly unknown[]>>>(
  lists: L,
  budget: number,
): { kept: { [K in keyof L]: L[K] }; omitted: { [K in keyof L]: number } } {
  let left = budget;
  const kept: Partial<Record<keyof L, readonly unknown[]>> = {};
  const omitted: Partial<Record<keyof L, number>> = {};
  for (const key of Object.keys(lists) as (keyof L & string)[]) {
    const list = lists[key]!;
    let n = 0;
    for (; n < list.length; n++) {
      const bytes = entryBytes(list[n], left);
      if (bytes > left) break;
      left -= bytes;
    }
    kept[key] = list.slice(0, n);
    omitted[key] = list.length - n;
  }
  return { kept: kept as { [K in keyof L]: L[K] }, omitted: omitted as { [K in keyof L]: number } };
}
