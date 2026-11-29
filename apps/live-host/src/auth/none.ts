/**
 * LIVE_AUTH=none — the declared absence of authentication (ADR 0007).
 *
 * Not a login and not a token: every request, ws join and MCP call resolves
 * to ONE local principal, and every repository the registry knows is
 * writable. Meant for a developer's own machine or a trusted single-team
 * network — the network boundary is the authentication. The mode is never
 * inferred from missing configuration: server.ts refuses to start in `oidc`
 * mode without a login rather than falling into this one.
 *
 * Clients keep sending whatever ws token /api/me hands them; here that is an
 * opaque constant, and the ws join accepts any value.
 */
import { userInfo } from "node:os";

import type { Session } from "../adapters/sqlite/sessions.ts";

/** the `provider` of the local principal — what /api/me and the roster show */
export const LOCAL_PROVIDER = "local";
/** the session id, doubling as the ws token /api/me returns (any value is accepted) */
export const LOCAL_SESSION_ID = "local";

/** the one principal of a none-mode host: `LIVE_LOCAL_USER`, else the OS user
 *  name (in a container that is root/node — set the variable) */
export function makeLocalPrincipal(login?: string): Session {
  const name = login?.trim() || osUser() || "local";
  return {
    id: LOCAL_SESSION_ID,
    user: { login: name, name, avatarUrl: null, provider: LOCAL_PROVIDER },
    createdAt: Date.now(),
  };
}

function osUser(): string | undefined {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined; // no passwd entry for the uid (minimal containers)
  }
}

/** none mode's authorization: everything the registry knows is writable —
 *  the same shape as AccessCache, so the transports need no mode switch */
export const allowAllAccess = {
  canWrite: async (): Promise<boolean> => true,
  invalidate: (): void => {},
};

/**
 * A browser request from ANOTHER site is not the local principal. A none-mode
 * host on a developer's machine is reachable from every web page that
 * machine's browser visits — localhost:8301 is inside the "trusted network" —
 * so without this gate a malicious page could read and release repositories
 * through the developer's own browser. Browsers label their requests (Fetch
 * Metadata `Sec-Fetch-Site`; the `Origin` header on cross-origin and WebSocket
 * requests); non-browser clients (curl, the VS Code extension host, MCP
 * clients) send neither. Another port of the same host (the web dev server,
 * which proxies anyway) is deliberately allowed: the network boundary IS the
 * auth. A sibling host of the same site is not: `Sec-Fetch-Site: same-site`
 * falls through to the Origin comparison.
 *
 * Every client, browser or not, must address a host name that is ours (DNS
 * rebinding, isOurHost): LIVE_PUBLIC_URL's, a loopback or `*.localhost` name, an IP
 * address (a rebound page can only send a DNS name), or one LIVE_ALLOWED_HOSTS
 * names (a compose service name, another DNS name, a proxy that rewrites Host).
 *
 * The Origin fallback is NOT a leftover for old browsers: no browser sends
 * Fetch Metadata on a WebSocket handshake (verified Chrome 153 — `origin` and
 * nothing else), so it decides every browser ws join, plus every same-origin
 * POST. It therefore compares SITES, not origins — the port may differ: a
 * container publishes 8080 under another port (`-p 8301:8080`), and
 * LIVE_PUBLIC_URL names the container's. Scheme and host must still match, so
 * a page on another host is as rejected as before.
 */
export function isCrossSite(header: (name: string) => string | null | undefined, publicUrl?: string): boolean {
  // DNS rebinding: a page of another site whose name the attacker points at this
  // machine is same-origin to the browser, so only the Host it addressed tells
  // (review L66, L74). Ours: the published host name, or a loopback one
  const host = header("host");
  if (host && publicUrl && !isOurHost(host, publicUrl)) {
    if (!refusedHosts.has(host)) {
      refusedHosts.add(host);
      console.log(
        `LIVE_AUTH=none: requests to host '${host}' count as another site (not LIVE_PUBLIC_URL's, ` +
          "no IP, not in LIVE_ALLOWED_HOSTS)",
      );
    }
    return true;
  }
  const site = header("sec-fetch-site");
  // same-site may be a sibling host: the Origin below tells
  if (site && site !== "same-site") return site === "cross-site";
  const origin = header("origin");
  if (!origin || !publicUrl) return false;
  try {
    const from = new URL(origin);
    const ours = new URL(publicUrl);
    return from.protocol !== ours.protocol || from.hostname !== ours.hostname;
  } catch {
    return true; // an unparsable Origin is not ours
  }
}

/** hosts whose refusal was logged once */
const refusedHosts = new Set<string>();
/** LIVE_ALLOWED_HOSTS: more names this host answers to (allowHosts, from server.ts) */
let allowedHosts: ReadonlySet<string> = new Set();

/** the host names LIVE_ALLOWED_HOSTS adds (comma-separated), lowercased */
export function allowHosts(list: string | undefined): void {
  allowedHosts = new Set(
    (list ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** whether a Host header names this host: LIVE_PUBLIC_URL's name, a loopback or
 *  `*.localhost` name, an IP literal, or one of LIVE_ALLOWED_HOSTS */
export function isOurHost(host: string, publicUrl: string): boolean {
  let name: string;
  try {
    name = new URL(`http://${host}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  // an IP address: a rebound page addresses the attacker's DNS name, never an IP
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name) || name.startsWith("[")) return true;
  return allowedHosts.has(name) || name === new URL(publicUrl).hostname.toLowerCase();
}
