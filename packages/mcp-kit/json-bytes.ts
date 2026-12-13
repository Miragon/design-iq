/**
 * The UTF-8 bytes a value's JSON takes, counted value by value as
 * JSON.stringify writes it, never built: both designIQ MCP servers measure a
 * tool's answer with it before they write the answer out, and refuse one past
 * their limit in words. Building the answer to measure it held it once more:
 * designIQ local's server process died stringifying an answer that held an
 * analysis of 301 MB twice (FATAL ERROR: Zone Allocation failed), the Live
 * Host's on the way out of a pretty-printed one, and past what a string holds
 * JSON.stringify threw. The count stops once it passes `limit`: it reads no
 * more than that of a value, whatever the value holds.
 *
 * Browser-safe and dependency-free (a subpath of @designiq/mcp-kit of its own).
 */

/** how JSON.stringify writes one value: as JSON, pretty-printed or not, and that JSON again as a JSON string's content */
export interface JsonBytesOptions {
  /**
   * count the JSON as a JSON string's content (without its quotes) holds it:
   * an MCP answer whose text block is a payload's JSON writes it so
   */
  readonly escaped?: boolean;
  /** pretty-printed, as JSON.stringify(value, null, indent) writes it (the Live Host's answers: 2) */
  readonly indent?: number;
  /** stop once the count passes this many bytes: the result is then more than `limit`, not the whole count */
  readonly limit?: number;
}

const isHigh = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** the code units a string is read in before the count is compared with the limit */
const CHUNK = 65_536;

/**
 * The UTF-8 bytes of JSON.stringify(value, null, indent), or with `escaped` of
 * that JSON stringified once more, without its outer quotes; counted, never
 * built. Follows JSON.stringify: a toJSON method is called with its key, a boxed
 * number, string or boolean reads as its value, an object's own enumerable string
 * keys in their order, a property whose value is undefined, a function or a
 * symbol left out (null in an array), a number that is not finite as null. A
 * bigint and a cycle throw a TypeError, as JSON.stringify does. Undefined, a
 * function or a symbol alone count as no bytes (JSON.stringify returns
 * undefined). Past `limit` it stops and returns what it counted, more than
 * `limit`.
 */
export function jsonBytes(value: unknown, options: JsonBytesOptions = {}): number {
  const escaped = options.escaped === true;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  // a quote or a backslash of the JSON, written once more as a string's content, is escaped
  const quote = escaped ? 2 : 1;
  // pretty-printed: a newline (\n once more) and `gap` spaces per level before each entry and each closing bracket
  const gap = Math.min(10, Math.max(0, Math.floor(options.indent ?? 0)));
  const newline = escaped ? 2 : 1;
  const line = (depth: number): number => (gap > 0 ? newline + gap * depth : 0);
  let bytes = 0;
  const open = new Set<object>();

  /** the bytes of a string as JSON writes it, quotes included */
  const text = (s: string): void => {
    bytes += 2 * quote;
    // a chunk goes on where the one before stopped reading: past its end, when it ended in a pair
    for (let i = 0; i < s.length && bytes <= limit;) {
      const end = Math.min(s.length, i + CHUNK);
      for (; i < end; i++) {
        const unit = s.charCodeAt(i);
        if (unit === 0x22 || unit === 0x5c) {
          // \" and \\: once more \\\" and \\\\
          bytes += escaped ? 4 : 2;
        } else if (unit < 0x20) {
          // \b \f \n \r \t, else \u0001: once more their backslash doubles
          const short = unit === 0x08 || unit === 0x0c || unit === 0x0a || unit === 0x0d || unit === 0x09;
          bytes += (short ? 2 : 6) + (escaped ? 1 : 0);
        } else if (unit < 0x80) bytes += 1;
        else if (unit < 0x800) bytes += 2;
        else if (isHigh(unit) && i + 1 < s.length && isLow(s.charCodeAt(i + 1))) {
          // a pair: four bytes of UTF-8, as itself once more
          bytes += 4;
          i++;
        } else if (isHigh(unit) || isLow(unit)) {
          // a lone half: \ud800, once more \\ud800
          bytes += escaped ? 7 : 6;
        } else bytes += 3;
      }
    }
  };

  /** whether `v` is written (false: left out, as undefined, a function and a symbol are) */
  const write = (key: string, v: unknown, depth: number): boolean => {
    if (v !== null && (typeof v === "object" || typeof v === "bigint")) {
      const toJSON = (v as { toJSON?: unknown }).toJSON;
      if (typeof toJSON === "function") v = (toJSON as (key: string) => unknown).call(v, key);
    }
    if (v instanceof Number) v = Number(v);
    else if (v instanceof String) v = String(v);
    else if (v instanceof Boolean) v = v.valueOf();
    // left out, whatever the count: its key is then taken back, also where the key took the count past the limit
    if (v === undefined || typeof v === "function" || typeof v === "symbol") return false;
    if (bytes > limit) return true;
    if (v === null) {
      bytes += 4;
      return true;
    }
    switch (typeof v) {
      case "boolean":
        bytes += v ? 4 : 5;
        return true;
      case "number":
        bytes += Number.isFinite(v) ? String(v).length : 4;
        return true;
      case "string":
        text(v);
        return true;
      case "bigint":
        throw new TypeError("Do not know how to serialize a BigInt");
      case "object":
        break;
      default:
        // undefined, a function, a symbol
        return false;
    }
    const object = v as object;
    if (open.has(object)) throw new TypeError("Converting circular structure to JSON");
    open.add(object);
    if (Array.isArray(object)) {
      bytes += 2;
      for (let n = 0; n < object.length && bytes <= limit; n++) {
        bytes += (n > 0 ? 1 : 0) + line(depth + 1);
        if (!write(String(n), object[n], depth + 1)) bytes += 4;
      }
      if (object.length > 0) bytes += line(depth);
    } else {
      bytes += 2;
      let first = true;
      for (const name of Object.keys(object)) {
        if (bytes > limit) break;
        const before = bytes;
        // the comma, the line, the key and the colon, taken back when the value is left out
        bytes += (first ? 0 : 1) + line(depth + 1);
        text(name);
        bytes += gap > 0 ? 2 : 1;
        if (write(name, (object as Record<string, unknown>)[name], depth + 1)) first = false;
        else bytes = before;
      }
      if (!first) bytes += line(depth);
    }
    open.delete(object);
    return true;
  };

  write("", value, 0);
  return bytes;
}
