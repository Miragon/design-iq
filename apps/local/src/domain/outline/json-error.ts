/**
 * Where a text stops being JSON (RFC 8259), for a refusal that names a line
 * without quoting the parser: V8's messages quote the text around the error
 * and name no position for most mistakes. Iterative, so a deeply nested text
 * cannot exhaust the stack.
 */

const HEX = /[0-9a-fA-F]{4}/y;
const ESCAPES = new Set(['"', "\\", "/", "b", "f", "n", "r", "t"]);
const LITERALS: Readonly<Record<string, string>> = { t: "true", f: "false", n: "null" };

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

/** the index after the number that starts at `start`, or the error's index as `-(index + 1)` */
function numberEnd(text: string, start: number): number {
  let i = start;
  if (text[i] === "-") i++;
  if (text[i] === "0") i++;
  else if (isDigit(text[i])) while (isDigit(text[i])) i++;
  else return -(i + 1);
  if (text[i] === ".") {
    i++;
    if (!isDigit(text[i])) return -(i + 1);
    while (isDigit(text[i])) i++;
  }
  if (text[i] === "e" || text[i] === "E") {
    i++;
    if (text[i] === "+" || text[i] === "-") i++;
    if (!isDigit(text[i])) return -(i + 1);
    while (isDigit(text[i])) i++;
  }
  return i;
}

/** the index after the literal that starts at `start`, or its first wrong character's index as `-(index + 1)` */
function literalEnd(text: string, start: number, word: string): number {
  for (let k = 0; k < word.length; k++) if (text[start + k] !== word[k]) return -(start + k + 1);
  return start + word.length;
}

/** the index after the string that starts at `start` (its opening quote), or the error's index as `-(index + 1)` */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x22) return i + 1;
    if (code < 0x20) return -(i + 1);
    if (code !== 0x5c) {
      i++;
      continue;
    }
    const escape = text[i + 1];
    if (escape === "u") {
      HEX.lastIndex = i + 2;
      if (!HEX.test(text)) return -(i + 2);
      i += 6;
    } else if (escape !== undefined && ESCAPES.has(escape)) {
      i += 2;
    } else {
      return -(i + 2);
    }
  }
  return -(i + 1);
}

type Expect = "value" | "first-value" | "key" | "first-key" | "colon" | "after";

/** the index of the first character where `text` is no JSON, or -1 when it is JSON */
export function jsonErrorOffset(text: string): number {
  const open: Array<"{" | "["> = [];
  let expect: Expect = "value";
  let i = 0;
  for (;;) {
    while (i < text.length && " \t\n\r".includes(text[i]!)) i++;
    const c = text[i];
    if (expect === "after") {
      const top = open[open.length - 1];
      if (top === undefined) return i < text.length ? i : -1;
      if (c === ",") expect = top === "{" ? "key" : "value";
      else if ((c === "}" && top === "{") || (c === "]" && top === "[")) open.pop();
      else return i;
      i++;
      continue;
    }
    if (expect === "colon") {
      if (c !== ":") return i;
      expect = "value";
      i++;
      continue;
    }
    if (expect === "key" || expect === "first-key") {
      if (expect === "first-key" && c === "}") {
        open.pop();
        expect = "after";
        i++;
        continue;
      }
      if (c !== '"') return i;
      const end = stringEnd(text, i);
      if (end < 0) return -end - 1;
      expect = "colon";
      i = end;
      continue;
    }
    if (expect === "first-value" && c === "]") {
      open.pop();
      expect = "after";
      i++;
      continue;
    }
    if (c === "{" || c === "[") {
      open.push(c);
      expect = c === "{" ? "first-key" : "first-value";
      i++;
      continue;
    }
    const word = c === undefined ? undefined : LITERALS[c];
    const end =
      c === '"'
        ? stringEnd(text, i)
        : word
          ? literalEnd(text, i, word)
          : c === "-" || isDigit(c)
            ? numberEnd(text, i)
            : -(i + 1);
    if (end < 0) return -end - 1;
    i = end;
    expect = "after";
  }
}

/** the line (from 1) of the first character where `text` is no JSON, or undefined when it is JSON */
export function jsonErrorLine(text: string): number | undefined {
  const at = jsonErrorOffset(text);
  return at < 0 ? undefined : text.slice(0, at).split("\n").length;
}
