/**
 * adapters/stdio/line-reader.ts: stdin handed to the MCP SDK's stdio transport
 * as whole lines, so the transport joins and searches each message once. The
 * lines come out as they went in, however the chunks cut them; a line past the
 * limit is handed on at once, and the SDK's own reader refuses it as before.
 */
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import type { JSONRPCMessage } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

import { LineReader } from "../src/adapters/stdio/line-reader.ts";

/** a few turns of the event loop, until `done` holds (at most 200) */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((next) => setImmediate(next));
}

/** what the reader hands on for `chunks`, chunk by chunk, as strings */
async function linesOf(chunks: readonly string[], maxLineBytes = 1_000): Promise<string[]> {
  const reader = new LineReader(maxLineBytes);
  const out: string[] = [];
  reader.on("data", (b: Buffer) => out.push(b.toString("utf8")));
  for (const c of chunks) reader.write(Buffer.from(c));
  reader.end();
  await new Promise((done) => reader.once("end", done));
  return out;
}

test("every line whole, however the chunks cut it: across chunks, several in one, an empty one, a multi-byte character cut in two", async () => {
  assert.deepEqual(await linesOf(['{"a":1}\n']), ['{"a":1}\n']);
  assert.deepEqual(await linesOf(['{"a"', ":1", "}\n"]), ['{"a":1}\n'], "a line across three chunks");
  assert.deepEqual(await linesOf(["a\nb\nc", "\n"]), ["a\n", "b\n", "c\n"], "several lines in one chunk");
  assert.deepEqual(await linesOf(["\n", "a\r\n"]), ["\n", "a\r\n"], "an empty line, a CRLF line as it came");
  const euro = Buffer.from("€\n");
  const reader = new LineReader(1_000);
  const out: Buffer[] = [];
  reader.on("data", (b: Buffer) => out.push(b));
  reader.write(euro.subarray(0, 1));
  reader.write(euro.subarray(1));
  reader.end();
  await new Promise((done) => reader.once("end", done));
  assert.deepEqual(
    out.map((b) => b.toString("utf8")),
    ["€\n"],
    "the bytes of a character joined before they are read",
  );
});

test("the rest at the end of the input is handed on as it is", async () => {
  assert.deepEqual(await linesOf(["a\nb"]), ["a\n", "b"]);
  assert.deepEqual(await linesOf([]), []);
});

test("a line that grows past the limit without its newline is handed on at once, not held", async () => {
  const out = await linesOf(["x".repeat(600), "y".repeat(600), "z\n"], 1_000);
  assert.deepEqual(
    out.map((l) => l.length),
    [1_200, 2],
  );
});

test("the SDK's transport on the reader: messages whole and in order from small chunks; a line past the reader's limit closes it as its own reader did", async () => {
  const stdin = new PassThrough();
  const reader = new LineReader(10_000);
  stdin.pipe(reader);
  const transport = new StdioServerTransport(reader, new PassThrough(), { maxBufferSize: 10_000 });
  const messages: JSONRPCMessage[] = [];
  let closed = false;
  transport.onmessage = (m) => void messages.push(m);
  transport.onclose = () => {
    closed = true;
  };
  await transport.start();
  const wire = [
    { jsonrpc: "2.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "x", arguments: { text: "a\nb ".repeat(500) } } },
    { jsonrpc: "2.0", id: 3, method: "ping" },
  ] as const;
  const bytes = Buffer.from(wire.map((m) => `${JSON.stringify(m)}\n`).join(""));
  for (let i = 0; i < bytes.length; i += 7) stdin.write(bytes.subarray(i, i + 7));
  await until(() => messages.length === wire.length);
  assert.deepEqual(messages, wire);
  assert.equal(closed, false);

  stdin.write(Buffer.from(`{"jsonrpc":"2.0","id":4,"method":"ping","params":{"pad":"${"p".repeat(12_000)}"}}\n`));
  await until(() => closed);
  assert.equal(closed, true, "past the limit the transport closes, as with its own reader");
  assert.equal(messages.length, 3);
});
