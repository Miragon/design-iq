/**
 * Writes a Brotli (`.br`) and a gzip (`.gz`) copy beside every hashed asset of
 * the web build that compresses (review M41, M47, M65): the Live Host sends
 * the copy a browser accepts with its Content-Encoding
 * (apps/live-host/src/http/static.ts), so the app arrives compressed without a
 * proxy configured for it, and costs the host no CPU per request. Only
 * dist/assets: its files are content-hashed, so a copy can never belong to
 * another build's file of the same name. A copy is kept only where it saves.
 *
 * Plain Node (type stripping): `node scripts/precompress.ts [dir]`, wired into
 * package.json's `build` after the widgets (default dir: dist/assets).
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

/** what compresses: text, and the fonts that are not compressed already (woff2 is) */
export const COMPRESSIBLE = new Set([".js", ".mjs", ".css", ".html", ".svg", ".json", ".map", ".txt", ".ttf", ".otf"]);
/** below this a copy saves less than its own headers cost */
export const MIN_BYTES = 1024;
/** a copy is kept when it is at most this share of the original */
const WORTH = 0.9;

export interface Precompressed {
  /** the files that got copies */
  files: number;
  /** their bytes, and the bytes of their Brotli and gzip copies */
  bytes: number;
  br: number;
  gzip: number;
}

export async function precompress(dir: string): Promise<Precompressed> {
  const names = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isFile() && COMPRESSIBLE.has(extname(e.name)))
    .map((e) => e.name);
  const total: Precompressed = { files: 0, bytes: 0, br: 0, gzip: 0 };
  const one = async (name: string): Promise<void> => {
    const file = join(dir, name);
    const raw = await readFile(file);
    if (raw.length < MIN_BYTES) return;
    const [br, gzipped] = await Promise.all([
      brotli(raw, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
      gz(raw, { level: constants.Z_BEST_COMPRESSION }),
    ]);
    // gzip never compresses better than Brotli: no Brotli copy, no gzip copy
    if (br.length > raw.length * WORTH) return;
    await writeFile(`${file}.br`, br);
    if (gzipped.length <= raw.length * WORTH) await writeFile(`${file}.gz`, gzipped);
    total.files += 1;
    total.bytes += raw.length;
    total.br += br.length;
    total.gzip += gzipped.length;
  };
  // as many at once as the machine has cores: zlib runs on libuv's pool
  const queue = [...names];
  const workers = Array.from({ length: Math.max(1, Math.min(availableParallelism(), queue.length)) }, async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) await one(name);
  });
  await Promise.all(workers);
  return total;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? fileURLToPath(new URL("../dist/assets", import.meta.url)));
  const started = Date.now();
  const done = await precompress(dir);
  const kb = (n: number): string => `${Math.round(n / 1024).toLocaleString("en")} kB`;
  console.log(
    `precompressed ${done.files} assets in ${dir} (${((Date.now() - started) / 1000).toFixed(1)} s): ` +
      `${kb(done.bytes)}, brotli ${kb(done.br)}, gzip ${kb(done.gzip)}`,
  );
}
