/**
 * What a browser may do with the signed-in person's cookie, and what the web
 * app's page may load (review M55, M63, M64).
 *
 * crossOriginWrite: SameSite=Lax keeps the session cookie off cross-site
 * requests, but not off requests from another origin of the same site (a sibling
 * subdomain, another port), and a form there posting `text/plain` JSON reached
 * every write route. A request that changes something and carries the cookie
 * must come from this host's own pages: the browser says so in Fetch Metadata
 * (`Sec-Fetch-Site: same-origin`, or `none` for what the person typed), older
 * browsers in `Origin`. A client with neither (curl, the VS Code extension, an
 * MCP client) is no browser and authenticates with a bearer token anyway.
 *
 * SPA_POLICY: the web app's own document runs only its own scripts. One XSS in
 * a model's text (a label, a Markdown document) could otherwise read and
 * release every repository the person can reach. Styles may be inline (the
 * modelers set them), images come from anywhere over https (avatars of the
 * IdP and the git host), and the page may not be framed.
 */
import type { IncomingMessage } from "node:http";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** whether `req` writes with the cookie from a page of another origin than this host's */
export function crossOriginWrite(req: IncomingMessage, publicUrl: string, cookieSent: boolean): boolean {
  if (!cookieSent || SAFE_METHODS.has(req.method ?? "GET")) return false;
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string") return site !== "same-origin" && site !== "none";
  const origin = req.headers.origin;
  if (typeof origin !== "string") return false;
  try {
    const from = new URL(origin);
    // the host as the browser addressed it, or as the operator published it
    return from.host !== req.headers.host && from.origin !== new URL(publicUrl).origin;
  } catch {
    return true; // "null" (a sandboxed frame, a file) or garbage: no page of ours
  }
}

/** the Content-Security-Policy of the web app's index.html */
export function spaPolicy(publicUrl: string): string {
  const { host, protocol } = new URL(publicUrl);
  // 'self' covers ws(s) of the same origin in current browsers; named for the rest
  const socket = `${protocol === "https:" ? "wss" : "ws"}://${host}`;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${socket}`,
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
