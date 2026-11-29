/**
 * The web build's compressed copies (scripts/precompress.ts, review M41, M47,
 * M65): every hashed asset that compresses gets a Brotli and a gzip copy that
 * decode to it, for the Live Host to send with its Content-Encoding
 * (apps/live-host/src/http/static.ts). What is small, does not compress or is
 * compressed already gets none, and a second run makes no copies of copies.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

import { precompress } from "../scripts/precompress.ts";

test("each hashed asset that compresses gets a Brotli and a gzip copy of itself, nothing else does", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-assets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = `export const rows = [${Array.from({ length: 2000 }, (_, i) => `"row ${i}"`).join(", ")}];\n`;
  const style = `.a { color: var(--primary); }\n`.repeat(200);
  writeFileSync(join(dir, "index-AbC123.js"), script);
  writeFileSync(join(dir, "index-AbC123.css"), style);
  writeFileSync(join(dir, "codicon-x.ttf"), style);
  writeFileSync(join(dir, "small-x.js"), "export const a = 1;\n");
  // compressed already: a copy would not be smaller
  writeFileSync(join(dir, "font-x.woff2"), randomBytes(4096));
  writeFileSync(join(dir, "noise-x.js"), randomBytes(4096));

  const done = await precompress(dir);
  assert.equal(done.files, 3);
  for (const name of ["index-AbC123.js", "index-AbC123.css", "codicon-x.ttf"]) {
    const raw = readFileSync(join(dir, name));
    const br = readFileSync(join(dir, `${name}.br`));
    const gz = readFileSync(join(dir, `${name}.gz`));
    assert.ok(br.length < raw.length / 4, `${name}: ${br.length} of ${raw.length} bytes`);
    assert.ok(br.length <= gz.length, name);
    assert.deepEqual(brotliDecompressSync(br), raw, name);
    assert.deepEqual(gunzipSync(gz), raw, name);
  }
  const before = readdirSync(dir).sort();
  assert.deepEqual(
    before.filter((n) => n.startsWith("small-") || n.startsWith("font-") || n.startsWith("noise-")),
    ["font-x.woff2", "noise-x.js", "small-x.js"],
    "no copy of what is small, compressed or does not compress",
  );

  // a second run (a build that ran it twice) makes no copy of a copy
  assert.equal((await precompress(dir)).files, 3);
  assert.deepEqual(readdirSync(dir).sort(), before);
});
