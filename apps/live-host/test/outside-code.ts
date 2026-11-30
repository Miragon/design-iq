/**
 * Test helper: a Markdown text without its code spans and code blocks, as far as the
 * release texts need it: a run of backticks up to the next run exactly as long. What
 * is left is where a git host would link a mention or a reference.
 */
export function outsideCode(text: string): string {
  let out = "";
  for (let i = 0; i < text.length;) {
    if (text[i] !== "`") {
      out += text[i++];
      continue;
    }
    let n = 0;
    while (text[i + n] === "`") n++;
    const fence = "`".repeat(n);
    let close = text.indexOf(fence, i + n);
    while (close !== -1 && (text[close + n] === "`" || text[close - 1] === "`")) close = text.indexOf(fence, close + 1);
    i = close === -1 ? text.length : close + n;
  }
  return out;
}
