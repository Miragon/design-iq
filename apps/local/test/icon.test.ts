/**
 * The .mcpb's icon (scripts/icon.ts, decision D10): the committed PNGs in assets/ are
 * apps/web/public/favicon.svg rasterized by scripts/icon.ts, nothing drawn and nothing
 * edited by hand. A changed favicon, a changed PNG or another renderer fails here until
 * `pnpm --filter @miragon/design-iq-local build:icon` writes the PNGs anew and
 * ICON_SOURCE_SHA256 names the SVG they came from. The brand owners are to replace the
 * icon with a designIQ app icon; this test then gives way to the vendored files' checksum.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ICON_DIR, ICON_FILES, ICON_SOURCE, ICON_SOURCE_SHA256, renderIcons, sha256 } from "../scripts/icon.ts";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** width, height and colour type from a PNG's IHDR chunk */
function header(png: Uint8Array): { width: number; height: number; colourType: number } {
  const b = Buffer.from(png);
  assert.ok(b.subarray(0, 8).equals(PNG_SIGNATURE), "a PNG");
  assert.equal(b.toString("latin1", 12, 16), "IHDR");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colourType: b.readUInt8(25) };
}

test("the icon's source is the favicon the committed PNGs were rendered from", () => {
  assert.equal(
    sha256(readFileSync(ICON_SOURCE)),
    ICON_SOURCE_SHA256,
    "apps/web/public/favicon.svg changed: if it is the new icon, put its sha256 in scripts/icon.ts and run build:icon",
  );
});

test("assets/ holds the favicon rasterized at 512, 64, 128 and 256 pixels, square, with transparency", async () => {
  const rendered = await renderIcons(readFileSync(ICON_SOURCE, "utf8"));
  for (const { file, size } of ICON_FILES) {
    const committed = join(ICON_DIR, file);
    assert.ok(existsSync(committed), `assets/${file} is committed (pnpm --filter @miragon/design-iq-local build:icon)`);
    const png = readFileSync(committed);
    assert.deepEqual(header(png), { width: size, height: size, colourType: 6 }, `${file}: ${size}x${size} RGBA`);
    assert.ok(
      png.equals(Buffer.from(rendered.get(file)!)),
      `assets/${file} is not the favicon as scripts/icon.ts renders it: run build:icon, never edit the PNG by hand`,
    );
  }
});

test("rendering is deterministic: the same SVG gives the same bytes twice", async () => {
  const svg = readFileSync(ICON_SOURCE, "utf8");
  const [a, b] = [await renderIcons(svg), await renderIcons(svg)];
  for (const { file } of ICON_FILES) assert.ok(Buffer.from(a.get(file)!).equals(Buffer.from(b.get(file)!)), file);
});
