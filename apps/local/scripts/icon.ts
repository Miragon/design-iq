/**
 * The .mcpb's icon (the manifest's `icon` and `icons`), derived from the Miragon app
 * icon the web app shows, apps/web/public/favicon.svg, until the brand owners provide
 * a designIQ app icon (decision D10, 2026-12-05). Nothing here is drawn: the SVG is
 * rasterized as it is. When the brand owners hand over their PNGs, they replace the
 * files in assets/ (vendored with miragon-brand's brand-assets.mjs and recorded in
 * .miragon/brand-assets.yaml), and this script and test/icon.test.ts give way to that
 * record's checksum.
 *
 * @resvg/resvg-wasm (pinned, WebAssembly, no system fonts: the SVG has no text) renders
 * the same bytes on every machine, so test/icon.test.ts renders the SVG again and
 * compares with the committed PNGs, and holds the SVG to the hash below: a changed
 * favicon, a PNG edited by hand or another renderer fails it until
 * `pnpm --filter @miragon/design-iq-local build:icon` writes the PNGs anew and the hash
 * here says which SVG they came from. The root .gitattributes marks the favicon -text, so
 * a checkout that writes CRLF (Windows, core.autocrlf) keeps the bytes this hash names.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { initWasm, Resvg } from "@resvg/resvg-wasm";

import { APP } from "./build-files.ts";

/** the SVG the icon is rasterized from */
export const ICON_SOURCE = join(APP, "../web/public/favicon.svg");
/** its sha256: the SVG the committed PNGs were rendered from */
export const ICON_SOURCE_SHA256 = "d2f01be42b279d7570383e25871d0dbd534137d2e0d33fd8479bfaf4175d0b4e";
/** where the committed PNGs live */
export const ICON_DIR = join(APP, "assets");

/**
 * The PNGs, by the name they have in assets/ and at the root of the .mcpb: icon.png at
 * 512 pixels (the manifest's `icon`, the size the mcpb docs recommend) and the
 * manifest's `icons` at 64, 128 and 256.
 */
export const ICON_FILES = [
  { file: "icon.png", size: 512 },
  { file: "icon-64.png", size: 64 },
  { file: "icon-128.png", size: 128 },
  { file: "icon-256.png", size: 256 },
] as const;

export const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");

let ready: Promise<void> | undefined;

/** each of ICON_FILES rendered from `svg`, square, with the SVG's transparent corners */
export async function renderIcons(svg: string): Promise<Map<string, Uint8Array>> {
  ready ??= initWasm(readFileSync(fileURLToPath(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"))));
  await ready;
  const out = new Map<string, Uint8Array>();
  for (const { file, size } of ICON_FILES) {
    const resvg = new Resvg(svg, { fitTo: { mode: "width", value: size }, font: { loadSystemFonts: false } });
    const image = resvg.render();
    if (image.width !== size || image.height !== size) {
      throw new Error(`${file}: rendered ${image.width}x${image.height}, expected ${size}x${size}`);
    }
    out.set(file, image.asPng());
    image.free();
    resvg.free();
  }
  return out;
}
