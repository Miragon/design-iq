/**
 * The built web app, as the Live Host serves it (review M41, M47, M65, M67, L56).
 *
 * - Compressed: the web build writes a Brotli (`.br`) and a gzip (`.gz`) copy
 *   beside every hashed asset worth it (apps/web/scripts/precompress.ts). A
 *   browser that accepts one gets it with its Content-Encoding, every answer
 *   for such a file says `Vary: Accept-Encoding`, and a proxy in front needs no
 *   compression of its own for the app. Only the hashed assets have copies: a
 *   copy of one is that very content, whatever happened to the file times.
 * - Cached: the content-hashed files under /assets/ are immutable for a year;
 *   every other file (index.html, which names the hashed ones) is revalidated.
 * - Never a page for a missing file: a tab opened before a deploy asks for the
 *   chunks of ITS build, which the new build no longer has. Those get a 404,
 *   never index.html with a 200 (a module script of type text/html, refused by
 *   the browser without a word). An unknown /api/ route is a 404 of the router
 *   (api.ts); every other path is a route of the app and gets its page.
 * - Versioned: `webBuild` names the build the host serves by the entry script
 *   its page loads (GET /api/version); a tab compares it with the entry of the
 *   page it runs (apps/web/src/lib/app-version.ts) and offers a reload.
 */
import { createReadStream, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";

import { send } from "@designiq/http-kit";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

/** the content-hashed files of the build: a new build names new ones */
const ASSETS = "/assets/";

/** the precompressed copies, best first, by the Content-Encoding they are sent with */
const ENCODINGS = [
  { coding: "br", suffix: ".br" },
  { coding: "gzip", suffix: ".gz" },
] as const;

type Coding = (typeof ENCODINGS)[number]["coding"];

/**
 * Whether an Accept-Encoding header admits `coding` (RFC 9110 12.5.3): named
 * with a weight above 0, or left to a `*` above 0. `x-gzip` is gzip.
 */
export function acceptsEncoding(header: string | undefined, coding: Coding): boolean {
  if (header === undefined) return false;
  let wildcard: boolean | undefined;
  for (const part of header.split(",")) {
    const [name = "", ...params] = part.split(";");
    let token = name.trim().toLowerCase();
    if (token === "x-gzip") token = "gzip";
    let weight = 1;
    for (const param of params) {
      const eq = param.indexOf("=");
      if (eq < 0 || param.slice(0, eq).trim().toLowerCase() !== "q") continue;
      const value = Number(param.slice(eq + 1).trim());
      weight = Number.isFinite(value) ? value : 0;
    }
    if (token === coding) return weight > 0;
    if (token === "*") wildcard = weight > 0;
  }
  return wildcard === true;
}

/** a regular file at `path`, its size and time; undefined for anything else */
function fileAt(path: string): { size: number; mtimeMs: number } | undefined {
  try {
    const stat = statSync(path);
    return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}

export function serveStatic(
  dist: string,
  urlPath: string,
  req: Pick<IncomingMessage, "headers">,
  res: ServerResponse,
  spaCsp?: string,
): void {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath); // `GET /%` etc. throws: a bad path is 400, not a 500
  } catch {
    return send(res, 400, { error: "bad path encoding" });
  }
  const safe = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const page = join(dist, "index.html");
  // a hashed asset is that file or nothing: the page in its place would load as
  // a script of the wrong type, and a tab of an older build would never learn why
  const asset = safe.startsWith(ASSETS);
  const candidates = asset ? [join(dist, safe)] : [join(dist, safe), join(dist, safe, "index.html"), page];
  for (const file of candidates) {
    if (!file.startsWith(dist)) break;
    const original = fileAt(file);
    if (!original) continue;
    // the web app's document runs only its own scripts (http/browser-guard.ts); the
    // single-file widget pages beside it inline theirs and keep the baseline
    const spa = spaCsp !== undefined && file === page;
    // the best precompressed copy of a hashed asset the client takes
    const copies = asset
      ? ENCODINGS.flatMap((e) => {
          const copy = fileAt(file + e.suffix);
          return copy ? [{ ...e, size: copy.size }] : [];
        })
      : [];
    const chosen = copies.find((e) => acceptsEncoding(req.headers["accept-encoding"], e.coding));
    res.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      // HTML must never be cached (it references the hashed bundles); the
      // content-hashed assets themselves are immutable
      "cache-control": asset ? "public, max-age=31536000, immutable" : "no-cache",
      "content-length": String(chosen?.size ?? original.size),
      // a cache keeps one answer per encoding the moment the file has a copy
      ...(copies.length > 0 ? { vary: "accept-encoding" } : {}),
      ...(chosen ? { "content-encoding": chosen.coding } : {}),
      ...(spa ? { "content-security-policy": spaCsp } : {}),
    });
    // a file a rebuild took away meanwhile ends this answer, never the host
    createReadStream(chosen ? file + chosen.suffix : file)
      .on("error", () => res.destroy())
      .pipe(res);
    return;
  }
  // a missing file is no answer to keep: the next build may have it
  send(res, 404, "not found");
}

const builds = new Map<string, { mtimeMs: number; size: number; build: string | undefined }>();

/**
 * The build the host serves: the entry script its page loads, as the page
 * names it (`/assets/index-<hash>.js`). Its hash changes with every chunk the
 * app can load, since each chunk's name, hash included, is written in the one
 * that imports it. Undefined without a built page. Read again when the page on
 * disk changes (a rebuild under a running host in development).
 */
export function webBuild(dist: string): string | undefined {
  const page = join(dist, "index.html");
  const now = fileAt(page);
  if (!now) return undefined;
  const known = builds.get(page);
  if (known && known.mtimeMs === now.mtimeMs && known.size === now.size) return known.build;
  let build: string | undefined;
  try {
    build = entryScript(readFileSync(page, "utf8"));
  } catch {
    build = undefined;
  }
  builds.set(page, { ...now, build });
  return build;
}

/** the `src` of the first `<script type="module" src="…">` of a page, as written */
export function entryScript(html: string): string | undefined {
  let at = 0;
  for (;;) {
    const open = html.indexOf("<script", at);
    if (open < 0) return undefined;
    const close = html.indexOf(">", open);
    if (close < 0) return undefined;
    const tag = html.slice(open, close);
    at = close;
    if (!tag.includes('type="module"')) continue;
    const src = tag.indexOf(' src="');
    if (src < 0) continue;
    const end = tag.indexOf('"', src + 6);
    if (end > src + 6) return tag.slice(src + 6, end);
  }
}
