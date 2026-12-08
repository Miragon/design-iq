/**
 * stdin as whole lines, before the MCP SDK's stdio transport reads it
 * (docs/local-designiq-design.md#app-only-tools, "Near the size cap").
 *
 * The SDK's ReadBuffer joins each chunk to all it holds (Buffer.concat) and
 * searches all of it for the newline again, so a message of n bytes that comes
 * in chunks of c bytes costs about n * n / c: a save's request of 48 MB (a text
 * at the size cap whose characters JSON escapes in six bytes, the most this
 * server's reader takes, requestMaxBytes) held the server's thread for 17 s,
 * and no ping and no other request was answered meanwhile (G9). LineReader
 * keeps the chunks of the line it reads in a list, looks for the newline in
 * each new chunk only, and hands the transport every whole line at once,
 * joined once: the cost grows with the request, not its square. A line that
 * grows past `maxLineBytes` without its newline is handed on as it is, so the
 * SDK's own reader refuses it and closes the connection, as it did before.
 */
import { Transform, type TransformCallback } from "node:stream";

const NEWLINE = 0x0a;

export class LineReader extends Transform {
  readonly #maxLineBytes: number;
  /** the line being read: its chunks, and their bytes */
  #parts: Buffer[] = [];
  #held = 0;

  constructor(maxLineBytes: number) {
    super();
    this.#maxLineBytes = maxLineBytes;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    let start = 0;
    for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, start)) {
      this.#hold(chunk.subarray(start, end + 1));
      this.push(this.#line());
      start = end + 1;
    }
    if (start < chunk.length) {
      this.#hold(chunk.subarray(start));
      // past the limit: the SDK's reader refuses it, as it refused such a line before
      if (this.#held > this.#maxLineBytes) this.push(this.#line());
    }
    done();
  }

  override _flush(done: TransformCallback): void {
    if (this.#held > 0) this.push(this.#line());
    done();
  }

  #hold(part: Buffer): void {
    this.#parts.push(part);
    this.#held += part.length;
  }

  /** the line held, joined once */
  #line(): Buffer {
    const line = this.#parts.length === 1 ? this.#parts[0]! : Buffer.concat(this.#parts, this.#held);
    this.#parts = [];
    this.#held = 0;
    return line;
  }
}
