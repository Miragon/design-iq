/**
 * The editor half of the Live Host's editor sign-in (live-host
 * http/editor-login.ts) — pure helpers, free of the vscode API so they are
 * unit-testable (src/test/unit/login-flow.test.ts):
 *
 *   start URL   GET <host>/auth/<provider>?editor=<uri scheme>&editor_state=<nonce>
 *   callback    <scheme>://miragon-gmbh.design-iq/auth?code=<one-time>&state=<nonce>
 *   exchange    POST <host>/auth/exchange {code} → Me
 */
import { EDITOR_LOGIN_PATH } from "@designiq/contracts/live";

/** both forms of the configured Live Host URL — the REST base and the
 *  Hocuspocus ws base; the setting accepts either */
export function hostUrls(configured: string): { http: string; ws: string } {
  const http = configured
    .trim()
    .replace(/\/+$/, "")
    .replace(/^ws(s?):\/\//, "http$1://");
  return { http, ws: http.replace(/^http(s?):\/\//, "ws$1://") };
}

/**
 * Whether the configured host is reached over plain http on another machine:
 * the session id (the credential of the websocket and the REST calls) then
 * travels unencrypted. localhost and the loopback addresses are this machine,
 * where that is fine; an unparseable URL is no host to send anything to.
 */
export function plainHttpRemote(httpBase: string): boolean {
  let url: URL;
  try {
    url = new URL(httpBase);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "[::1]") return false;
  const octets = host.split(".");
  const loopbackV4 = octets.length === 4 && octets[0] === "127" && octets.every((o) => /^\d{1,3}$/.test(o));
  return !loopbackV4;
}

export function loginStartUrl(
  httpBase: string,
  providerId: string,
  scheme: string,
  state: string,
  /** S256 of the verifier the exchange sends: the code is redeemed only with it */
  challenge?: string,
): string {
  const url = new URL(`${httpBase}/auth/${providerId}`);
  url.searchParams.set("editor", scheme);
  url.searchParams.set("editor_state", state);
  if (challenge) url.searchParams.set("editor_challenge", challenge);
  return url.toString();
}

/** the callback the Live Host bounced the browser to — code + state, or
 *  undefined when the URI is not a sign-in callback at all */
export function parseLoginCallback(path: string, query: string): { code: string; state: string } | undefined {
  if (path !== EDITOR_LOGIN_PATH) return undefined;
  const q = new URLSearchParams(query);
  const code = q.get("code");
  const state = q.get("state");
  if (!code || !state) return undefined;
  return { code, state };
}
