/**
 * The web app's browser guard (src/http/browser-guard.ts): a write with the
 * sign-in cookie only from this host's own pages, and the SPA's document runs
 * only its own scripts (review M55, M63, M64).
 */
import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";

import { crossOriginWrite, spaPolicy } from "../src/http/browser-guard.ts";

const PUBLIC = "https://designiq.example.com";
const req = (method: string, headers: Record<string, string>): IncomingMessage =>
  ({ method, headers: { host: "designiq.example.com", ...headers } }) as unknown as IncomingMessage;

test("crossOriginWrite: Fetch Metadata decides; Origin for older browsers; no browser, no check", () => {
  // the web app itself, and what the person typed
  assert.equal(crossOriginWrite(req("POST", { "sec-fetch-site": "same-origin" }), PUBLIC, true), false);
  assert.equal(crossOriginWrite(req("POST", { "sec-fetch-site": "none" }), PUBLIC, true), false);
  // a sibling subdomain or another port: same site, not same origin
  assert.equal(crossOriginWrite(req("POST", { "sec-fetch-site": "same-site" }), PUBLIC, true), true);
  assert.equal(crossOriginWrite(req("PUT", { "sec-fetch-site": "cross-site" }), PUBLIC, true), true);
  // an older browser: Origin against the host it addressed, or the published one
  assert.equal(crossOriginWrite(req("POST", { origin: "https://designiq.example.com" }), PUBLIC, true), false);
  assert.equal(crossOriginWrite(req("POST", { origin: "https://wiki.example.com" }), PUBLIC, true), true);
  assert.equal(crossOriginWrite(req("POST", { origin: "null" }), PUBLIC, true), true);
  // no browser at all (curl, VS Code, an MCP client), a read, or no cookie
  assert.equal(crossOriginWrite(req("POST", {}), PUBLIC, true), false);
  assert.equal(crossOriginWrite(req("GET", { "sec-fetch-site": "cross-site" }), PUBLIC, true), false);
  assert.equal(crossOriginWrite(req("POST", { "sec-fetch-site": "cross-site" }), PUBLIC, false), false);
});

test("spaPolicy: own scripts only, no framing, the socket of the published host", () => {
  const policy = spaPolicy(PUBLIC);
  assert.match(policy, /script-src 'self';/);
  assert.doesNotMatch(policy, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /connect-src 'self' wss:\/\/designiq\.example\.com/);
  assert.match(spaPolicy("http://localhost:8301"), /connect-src 'self' ws:\/\/localhost:8301/);
});
