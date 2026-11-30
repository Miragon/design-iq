/**
 * Editor sign-in (the VS Code extension): the SAME provider / OIDC login the
 * browser uses, with a different landing.
 *
 *   editor  → browser   GET /auth/<provider>?editor=<uri scheme>&editor_state=<nonce>
 *   browser → IdP → callback: the session is minted as always, but instead of
 *             the cookie the callback answers a page that sends the browser to
 *             <scheme>://miragon-gmbh.design-iq/auth?code=<one-time>&state=<nonce>
 *   editor  → POST /auth/exchange {code} → Me (the session id as wsToken)
 *
 * Trust boundaries:
 *  - the (scheme, nonce) pair rides the flow in a browser-bound cookie exactly
 *    like the OAuth nonce — the callback can only land in the browser that
 *    started it
 *  - the return target is BUILT here from a validated scheme and the fixed
 *    extension id, never from a caller-supplied URL (no open redirect of a code)
 *  - the code is single-use and dies in 60s (application/login-codes.ts); the
 *    nonce lets the editor match the callback to its own pending sign-in
 *  - the scheme is an editor's (EDITOR_SCHEMES, LIVE_EDITOR_SCHEMES adds forks),
 *    never a web one: a link with ?editor=https would have sent a victim's code
 *    to any page (review M56, L61, L84)
 *  - an editor that sends `editor_challenge` (S256 of a verifier it keeps) binds
 *    the code to itself: only the verifier redeems it, so an app that grabbed
 *    the custom scheme on the machine gets nothing it can use (RFC 8252 §8.1)
 *  - the browser gets NO session cookie: the editor's session and a web
 *    session are separate, so signing out of one never kills the other
 */
import { EDITOR_EXTENSION_ID, EDITOR_LOGIN_PATH } from "@designiq/contracts/live";

import { brandPage, escapeHtml, SUCCESS_ICON } from "./brand-page.ts";

/** a custom URI scheme (RFC 3986 scheme grammar, lowercase): vscode,
 *  vscode-insiders, cursor … — what vscode.env.uriScheme reports */
const SCHEME_RE = /^[a-z][a-z0-9+.-]{0,63}$/;
/** the editor's nonce — base64url, at least 8 chars */
const STATE_RE = /^[A-Za-z0-9_-]{8,128}$/;
/** an S256 challenge: base64url of a SHA-256 */
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

/** the schemes of VS Code and the editors built on it (vscode.env.uriScheme) */
export const EDITOR_SCHEMES: readonly string[] = [
  "vscode",
  "vscode-insiders",
  "vscode-exploration",
  "vscodium",
  "vscodium-insiders",
  "vscode-oss",
  "code-oss",
  "cursor",
  "windsurf",
  "windsurf-next",
  "positron",
  "trae",
  "trae-cn",
  "kiro",
  "void",
  "antigravity",
];

/** the scheme of a well-formed editor start the host does not accept (not an
 *  editor's, or not named in LIVE_EDITOR_SCHEMES), for its own answer; undefined otherwise */
export function unlistedScheme(params: URLSearchParams, schemes: ReadonlySet<string>): string | undefined {
  const scheme = params.get("editor");
  return scheme !== null && SCHEME_RE.test(scheme) && !schemes.has(scheme) ? scheme : undefined;
}

/** schemes a browser opens as a page, a file or script: never a return target */
const WEB_SCHEMES =
  /^(?:https?|wss?|ftp|file|data|javascript|vbscript|blob|about|mailto|tel|sms|intent|view-source|chrome.*|edge|opera|web\+.*)$/;

/** a scheme a browser opens itself: no LIVE_EDITOR_SCHEMES makes it an editor's (editorSchemes) */
export const isWebScheme = (scheme: string): boolean => WEB_SCHEMES.test(scheme);

/** the schemes a host accepts: the editors', plus what LIVE_EDITOR_SCHEMES names
 *  (comma-separated), never a web one */
export function editorSchemes(extra: string | undefined): ReadonlySet<string> {
  const named = (extra ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => SCHEME_RE.test(s) && !WEB_SCHEMES.test(s));
  return new Set([...EDITOR_SCHEMES, ...named]);
}

export interface EditorLogin {
  scheme: string;
  state: string;
  /** S256 of the editor's verifier: the code is redeemed only with it */
  challenge?: string;
}

/** the ?editor=&editor_state=[&editor_challenge=] of a login START: undefined for a
 *  plain browser login (neither present), null when present but malformed or not
 *  an editor's scheme */
export function parseEditorLogin(
  params: URLSearchParams,
  schemes: ReadonlySet<string> = editorSchemes(undefined),
): EditorLogin | undefined | null {
  const scheme = params.get("editor");
  const state = params.get("editor_state");
  const challenge = params.get("editor_challenge");
  if (scheme === null && state === null) return undefined;
  if (scheme === null || state === null || !SCHEME_RE.test(scheme) || !STATE_RE.test(state)) return null;
  if (!schemes.has(scheme)) return null;
  if (challenge !== null && !CHALLENGE_RE.test(challenge)) return null;
  return { scheme, state, ...(challenge !== null ? { challenge } : {}) };
}

/** cookie value for the flow — "<scheme>:<state>[:<challenge>]" (no part carries a colon) */
export function encodeEditorCookie(login: EditorLogin): string {
  return [login.scheme, login.state, ...(login.challenge ? [login.challenge] : [])].join(":");
}

export function decodeEditorCookie(
  value: string | undefined,
  schemes: ReadonlySet<string> = editorSchemes(undefined),
): EditorLogin | undefined {
  if (!value) return undefined;
  const [scheme = "", state = "", challenge, ...rest] = value.split(":");
  if (rest.length > 0 || !SCHEME_RE.test(scheme) || !schemes.has(scheme) || !STATE_RE.test(state)) return undefined;
  if (challenge !== undefined && !CHALLENGE_RE.test(challenge)) return undefined;
  return { scheme, state, ...(challenge !== undefined ? { challenge } : {}) };
}

/** the URI the browser hands back to the editor — fixed authority, our query */
export function editorReturnUri(login: EditorLogin, code: string): string {
  const query = new URLSearchParams({ code, state: login.state });
  return `${login.scheme}://${EDITOR_EXTENSION_ID}${EDITOR_LOGIN_PATH}?${query}`;
}

/** the callback's landing page: bounces the browser into the editor (a 302 to
 *  a custom scheme leaves the tab hanging on a blank page) and keeps a link in
 *  case the bounce is blocked */
export function editorReturnPage(returnUri: string, login: string): string {
  const href = escapeHtml(returnUri);
  return brandPage({
    title: "designIQ — signed in",
    head: `<meta http-equiv="refresh" content="0;url=${href}">`,
    body: [
      SUCCESS_ICON,
      `<h1>Signed in as @${escapeHtml(login)}</h1>`,
      `<p>Returning to your editor… <a href="${href}">Open the editor</a> if nothing happens.</p>`,
      '<p class="note">You can close this tab.</p>',
    ].join("\n"),
  });
}
