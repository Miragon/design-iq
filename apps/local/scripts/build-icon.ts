/**
 * Writes the .mcpb's icon PNGs into apps/local/assets from apps/web/public/favicon.svg
 * (scripts/icon.ts says why and how; decision D10: the brand owners are to replace them
 * with a designIQ app icon).
 *
 *   pnpm --filter @miragon/design-iq-local build:icon
 *
 * It stops when the SVG is not the one ICON_SOURCE_SHA256 names: a changed favicon is a
 * changed icon, so the hash in scripts/icon.ts is updated on purpose, then this runs and
 * the new PNGs are committed with it. test/icon.test.ts holds the three together.
 *
 * This is a build script, not part of the server: it prints its report on stdout.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { ICON_DIR, ICON_FILES, ICON_SOURCE, ICON_SOURCE_SHA256, renderIcons, sha256 } from "./icon.ts";

const svg = readFileSync(ICON_SOURCE, "utf8");
const actual = sha256(svg);
if (actual !== ICON_SOURCE_SHA256) {
  process.stderr.write(
    `build:icon: ${relative(process.cwd(), ICON_SOURCE)} has sha256 ${actual}, scripts/icon.ts names ` +
      `${ICON_SOURCE_SHA256}. If the new SVG is meant to be the icon, put its hash in ICON_SOURCE_SHA256 and run ` +
      "this again\n",
  );
  process.exit(1);
}

mkdirSync(ICON_DIR, { recursive: true });
const pngs = await renderIcons(svg);
const lines = [`icons from ${relative(process.cwd(), ICON_SOURCE)} (sha256 ${actual})`];
for (const { file, size } of ICON_FILES) {
  const png = pngs.get(file)!;
  writeFileSync(join(ICON_DIR, file), png);
  lines.push(`  ${String(size).padStart(4)} px  ${String(png.length).padStart(7)} bytes  ${sha256(png)}  ${file}`);
}
process.stdout.write(`${lines.join("\n")}\n`);
