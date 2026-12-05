/**
 * A file keeps its own line ending and byte order mark (D8,
 * docs/local-designiq-design.md#bytes-are-kept). bpmn-js, dmn-js and the DSL
 * exports of the modelers write LF without a BOM, and a model writes "\n" in
 * edit_text's `find` and `replace`; a file made on Windows has CRLF and often a BOM.
 * Pure: strings in, strings out.
 */

export type LineEnding = "\r\n" | "\n";

const BOM = "﻿";

/** the line ending most line breaks of `text` are: CRLF when more are CRLF than LF, else LF */
export function dominantEnding(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    if (i > 0 && text[i - 1] === "\r") crlf++;
    else lf++;
  }
  return crlf > lf ? "\r\n" : "\n";
}

/** `text` with every LF and CRLF written as `ending` (a lone CR stays) */
export function withEnding(text: string, ending: LineEnding): string {
  return text.replace(/\r?\n/g, ending);
}

/**
 * `incoming` with the file's own line ending and BOM (`disk` is the file's text):
 * a text without any CRLF gets the disk's dominant ending, one without a BOM the
 * disk's BOM. A text that brings CRLF or a BOM of its own keeps that choice.
 * `bom: false` gives no BOM back (a JSON notation: JSON with a BOM does not parse,
 * so the save that drops it repairs the file).
 */
export function keepEndings(disk: string, incoming: string, { bom = true }: { readonly bom?: boolean } = {}): string {
  let text = incoming;
  if (!text.includes("\r\n") && dominantEnding(disk) === "\r\n") text = withEnding(text, "\r\n");
  if (bom && disk.startsWith(BOM) && !text.startsWith(BOM)) text = `${BOM}${text}`;
  return text;
}
