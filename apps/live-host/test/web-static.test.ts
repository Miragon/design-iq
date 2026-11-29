/**
 * The built web app over real HTTP (src/http/static.ts, review M41, M47, M65,
 * M67, L56):
 *
 * - a hashed asset with precompressed copies goes out as the one the client
 *   accepts (Brotli before gzip, a weight of 0 refuses), with its
 *   Content-Encoding, its length, `Vary: Accept-Encoding` and a year of
 *   caching; without an accepted copy, the file as it is. The page itself is
 *   revalidated every time and keeps the app's Content-Security-Policy. Before,
 *   every asset went out uncompressed (4.5 MB for the start page's script);
 * - a hashed asset that is not there is a 404 nobody keeps, never the page:
 *   a tab of an older build got index.html with a 200 as its missing editor
 *   chunk, and the browser refused it as a script without a word;
 * - an API route the host does not have is a JSON 404, never the page with a
 *   200 (the client read "Unexpected token '<'"); a path of the app (a deep
 *   link to a model, with its extension) still gets the page;
 * - GET /api/version names the build the page loads, and the next one once
 *   the page on disk changed (a deploy).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";
import { spaPolicy } from "../src/http/browser-guard.ts";
import { acceptsEncoding, entryScript } from "../src/http/static.ts";

const PUBLIC_URL = "http://live.test";
const page = (entry: string): string =>
  `<!doctype html><html><head>\n<script type="module" crossorigin src="${entry}"></script>\n` +
  `<link rel="modulepreload" crossorigin href="/assets/react-abc.js">\n</head><body><div id="root"></div></body></html>\n`;
/** a script that compresses, like every chunk of the app */
const SCRIPT = `export const rows = [${Array.from({ length: 400 }, (_, i) => `{ id: ${i}, label: "row ${i}" }`).join(", ")}];\n`;

let dist = "";
let base = "";
let close: () => Promise<void>;

before(async () => {
  dist = mkdtempSync(join(tmpdir(), "designiq-webdist-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), page("/assets/index-OLD1.js"));
  writeFileSync(join(dist, "mermaid-frame.html"), "<!doctype html><title>frame</title>\n");
  writeFileSync(join(dist, "assets", "index-OLD1.js"), SCRIPT);
  writeFileSync(join(dist, "assets", "index-OLD1.js.br"), brotliCompressSync(SCRIPT));
  writeFileSync(join(dist, "assets", "index-OLD1.js.gz"), gzipSync(SCRIPT));
  // too small for a copy: the build writes none
  writeFileSync(join(dist, "assets", "tiny-abc.css"), "a{color:red}\n");
  const opts: ApiOptions = {
    webDist: dist,
    publicUrl: PUBLIC_URL,
    github: {} as ApiOptions["github"],
    sessions: new SessionStore(new DatabaseSync(":memory:")),
    registry: { list: () => [], get: () => undefined } as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: { canWrite: async () => false, canRead: async () => false } as unknown as ApiOptions["access"],
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: async () => {
      throw new Error("no rooms here");
    },
    maxDocBytes: 8_000_000,
  };
  const server = startApi(0, opts);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});

after(async () => {
  await close();
  rmSync(dist, { recursive: true, force: true });
});

/** a GET as the wire carries it: fetch would decode the body behind our back */
function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a hashed asset goes out precompressed as the client accepts it, cached for a year", async () => {
  const br = await get("/assets/index-OLD1.js", { "accept-encoding": "gzip, deflate, br, zstd" });
  assert.equal(br.status, 200);
  assert.equal(br.headers["content-encoding"], "br");
  assert.equal(br.headers["vary"], "accept-encoding");
  assert.equal(br.headers["content-type"], "text/javascript");
  assert.equal(br.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(Number(br.headers["content-length"]), br.body.length);
  assert.ok(br.body.length < SCRIPT.length / 3, `${br.body.length} of ${SCRIPT.length} bytes`);
  assert.equal(brotliDecompressSync(br.body).toString(), SCRIPT);

  for (const accept of ["gzip", "br;q=0, gzip;q=0.5", "x-gzip", "*;q=0.1, br;q=0"]) {
    const gz = await get("/assets/index-OLD1.js", { "accept-encoding": accept });
    assert.equal(gz.headers["content-encoding"], "gzip", accept);
    assert.equal(gunzipSync(gz.body).toString(), SCRIPT, accept);
  }
  for (const accept of [undefined, "identity", "br;q=0, gzip;q=0", "deflate"]) {
    const raw = await get("/assets/index-OLD1.js", accept === undefined ? {} : { "accept-encoding": accept });
    const label = accept ?? "no Accept-Encoding";
    assert.equal(raw.headers["content-encoding"], undefined, label);
    // the answer still varies: a cache must not hand it to a client that takes Brotli
    assert.equal(raw.headers["vary"], "accept-encoding", label);
    assert.equal(raw.body.toString(), SCRIPT, label);
  }

  // no copy: the file as it is, and nothing varies
  const tiny = await get("/assets/tiny-abc.css", { "accept-encoding": "br, gzip" });
  assert.equal(tiny.status, 200);
  assert.equal(tiny.headers["content-encoding"], undefined);
  assert.equal(tiny.headers["vary"], undefined);
  assert.equal(tiny.body.toString(), "a{color:red}\n");
});

test("the page is revalidated every time and keeps the app's policy; the frame keeps its own", async () => {
  for (const path of ["/", "/r/acme/models", "/r/acme/models/f/processes/order.bpmn", "/r/acme/models/p/order"]) {
    const res = await get(path, { "accept-encoding": "br, gzip" });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers["content-type"], "text/html; charset=utf-8", path);
    assert.equal(res.headers["cache-control"], "no-cache", path);
    assert.equal(res.headers["content-security-policy"], spaPolicy(PUBLIC_URL), path);
    assert.equal(res.headers["x-content-type-options"], "nosniff", path);
    assert.match(res.body.toString(), /index-OLD1\.js/, path);
  }
  const frame = await get("/mermaid-frame.html");
  assert.equal(frame.status, 200);
  assert.equal(frame.headers["content-security-policy"], "frame-ancestors 'none'");
});

test("a hashed asset that is not there is a 404 nobody keeps, never the page", async () => {
  for (const path of ["/assets/editor-GONE123.js", "/assets/editor-GONE123.css", "/assets/sub/x.js", "/assets/"]) {
    const res = await get(path, { "accept-encoding": "br, gzip" });
    assert.equal(res.status, 404, path);
    assert.equal(res.headers["content-type"], "text/plain; charset=utf-8", path);
    assert.equal(res.headers["cache-control"], "no-store", path);
    assert.doesNotMatch(res.body.toString(), /<html|<!doctype/i, path);
  }
});

test("an API route the host does not have is a JSON 404, whatever the method", async () => {
  for (const path of ["/api", "/api/nonexistent", "/api/repos/acme/models/nonexistent-route", "/api/v2/config"]) {
    for (const method of ["GET", "POST"]) {
      const res = await fetch(`${base}${path}`, { method });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.headers.get("content-type"), "application/json", `${method} ${path}`);
      assert.deepEqual(
        await res.json(),
        {
          error: "no such API route on this Live Host: if designIQ was updated since the page opened, reload it",
          code: "api/unknown-route",
        },
        `${method} ${path}`,
      );
    }
  }
});

test("GET /api/version names the build the page loads, and the next one after a deploy", async () => {
  const first = await fetch(`${base}/api/version`);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.deepEqual(await first.json(), { web: "/assets/index-OLD1.js" });

  // the deploy: a new page on disk (a new time, as a build writes it)
  writeFileSync(join(dist, "index.html"), page("/assets/index-NEW22.js"));
  const later = new Date(Date.now() + 5000);
  utimesSync(join(dist, "index.html"), later, later);
  assert.deepEqual(await (await fetch(`${base}/api/version`)).json(), { web: "/assets/index-NEW22.js" });

  // a host without a built app says so
  rmSync(join(dist, "index.html"));
  assert.deepEqual(await (await fetch(`${base}/api/version`)).json(), { web: null });
  writeFileSync(join(dist, "index.html"), page("/assets/index-OLD1.js"));
});

test("acceptsEncoding reads names, weights and the wildcard", () => {
  assert.equal(acceptsEncoding(undefined, "br"), false);
  assert.equal(acceptsEncoding("", "gzip"), false);
  assert.equal(acceptsEncoding("gzip, deflate, br", "br"), true);
  assert.equal(acceptsEncoding("GZIP", "gzip"), true);
  assert.equal(acceptsEncoding("x-gzip", "gzip"), true);
  assert.equal(acceptsEncoding("br;q=0", "br"), false);
  assert.equal(acceptsEncoding("br; q=0.0", "br"), false);
  assert.equal(acceptsEncoding("br;q=0.001", "br"), true);
  assert.equal(acceptsEncoding("br;q=nonsense", "br"), false);
  assert.equal(acceptsEncoding("*", "br"), true);
  assert.equal(acceptsEncoding("*;q=0", "gzip"), false);
  assert.equal(acceptsEncoding("*, br;q=0", "br"), false);
  assert.equal(acceptsEncoding("identity", "gzip"), false);
  // a long header is read in one pass
  assert.equal(acceptsEncoding(`${"a;q=1,".repeat(5000)}br`, "br"), true);
});

test("entryScript finds the page's module script, whatever comes before it", () => {
  assert.equal(entryScript(page("/assets/index-X.js")), "/assets/index-X.js");
  assert.equal(
    entryScript('<script>var a = 1</script><script src="/legacy.js"></script><script type="module" src="/m.js">'),
    "/m.js",
  );
  assert.equal(entryScript("<p>no script</p>"), undefined);
  assert.equal(entryScript('<script type="module" src="'), undefined);
  assert.equal(entryScript('<script type="module"'), undefined);
});
