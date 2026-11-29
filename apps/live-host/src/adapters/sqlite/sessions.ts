/**
 * Server-side sessions, SQLite-backed (same .live/live.db as the Yjs state).
 *
 * The session id is the only credential clients hold: as an httpOnly cookie
 * for the HTTP API and as the Hocuspocus connection token for the websocket.
 * A session is IDENTITY-ONLY (ADR 0001, completed by ADR 0007): no provider
 * credential is stored anywhere — per-repo authorization runs app-side on the
 * App's installation token, releases are bot-authored with human attribution.
 *
 * The id itself is a bearer credential for 12 hours, so live.db keeps its SHA-256
 * only: a copy of live.db (a backup, a volume snapshot) names every session but
 * signs nobody in (review L80). A random 192-bit id needs no salt or slow hash.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

// shared primitives — identical wire formats, so states/cookies minted before
// this move keep verifying
import { readCookie as readCookieKit, tag, timingSafeStr, untag } from "@designiq/http-kit";

import type { GitUser } from "../../ports/git-provider.ts";

export interface Session {
  id: string;
  user: GitUser;
  createdAt: number;
  /** a session that is not stored here (a bearer JWT's, http/api.ts): valid until
   *  then, its `exp`. A stored one ends MAX_AGE_MS after its creation (get) */
  expiresAt?: number;
}

// The four cookie names in this file were renamed with the product (Release B)
// and are read under the new names only — deliberately no fallback: a browser's
// pre-rename session cookie is no longer recognized, so every browser signs in
// once more after the upgrade (accepted: a session lasts a working day anyway),
// and a login in flight across the deploy fails its state check and is simply
// retried. The old cookies expire on their own. Bearer sessions (VS Code, the
// session-token route) do not ride a cookie and are unaffected.
export const COOKIE = "designiq_sid";

/**
 * A cookie's name as the host sets and reads it: over https with the `__Host-`
 * prefix, which a browser accepts only with Secure, Path=/ and no Domain. A page on
 * a sibling subdomain can then neither set nor overwrite it (a login CSRF, a
 * planted session or OAuth state; review of M55). The prefix signs every browser
 * in once more after the upgrade, like the rename did. Plain http (local
 * development) keeps the plain names: browsers refuse the prefix without Secure.
 */
export const cookieName = (name: string, secure: boolean): string => (secure ? `__Host-${name}` : name);
const MAX_AGE_MS = 1000 * 60 * 60 * 12; // 12h — a working day; re-grant afterwards

/** what live.db keeps of a session id: its SHA-256, hex */
const stored = (id: string): string => createHash("sha256").update(id).digest("hex");
const STORED = /^[0-9a-f]{64}$/;

export class SessionStore {
  /** HMAC key for the OAuth `state`. DERIVED from a persistent secret when one is
   * configured (domain-separated "live-host:oauth-state") so a restart/redeploy
   * mid-login doesn't invalidate the in-flight state ("invalid OAuth state" — the
   * control plane derives for exactly this reason); random only in keyless dev. */
  private readonly stateSecret: Buffer;
  private readonly db: DatabaseSync;

  /** `secret` (SESSION_ENC_KEY) only feeds the state HMAC — nothing is encrypted
   *  any more, because nothing secret is stored */
  constructor(db: DatabaseSync, secret?: string) {
    this.db = db;
    this.stateSecret = secret ? createHmac("sha256", secret).update("live-host:oauth-state").digest() : randomBytes(32);
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`);
  }

  /**
   * Upgrade a pre-ADR-0007 database in place: drop the stored-grant columns
   * (provider_token NOT NULL, refresh_token, token_expires_at). The rows
   * (identity + age) stay valid — nobody is signed out by the upgrade — and the
   * credentials they held are gone from disk for good. Irreversible, hence a
   * separate step: server.ts runs it only after every boot gate has passed, so
   * a refused boot (wrong env) leaves the database exactly as the previous
   * image left it. Reads work on either column set (explicit columns), but find a
   * session an earlier version stored only after it, which keeps its id as its hash;
   * `create` needs it too. server.ts serves no request before it has run.
   * Returns what it took out (undefined: nothing), for which the boot then rewrites
   * live.db once, so its bytes leave the file too (adapters/sqlite/migrate.ts).
   */
  migrate(): string | undefined {
    const cols = new Set(
      (this.db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).map((c) => c.name),
    );
    let dropped = 0;
    for (const legacy of ["provider_token", "refresh_token", "token_expires_at"]) {
      if (cols.has(legacy)) {
        this.db.exec(`ALTER TABLE sessions DROP COLUMN ${legacy}`);
        dropped++;
        console.log(`sessions: dropped the pre-0007 column ${legacy} (no credential is stored any more)`);
      }
    }
    // the ids an earlier version stored as they are: each takes the place of its hash, so
    // whoever is signed in stays signed in. An older image started on this live.db finds
    // none of them and signs everyone in again.
    const raw = (this.db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>)
      .map((row) => row.id)
      .filter((id) => !STORED.test(id));
    if (raw.length > 0) {
      const rekey = this.db.prepare("UPDATE sessions SET id = ? WHERE id = ?");
      // a savepoint: all or none, also inside the boot's transaction (migrate.ts), which
      // commits the rekey together with its note that the file still holds the ids
      this.db.exec("SAVEPOINT rekey");
      try {
        for (const id of raw) rekey.run(stored(id), id);
        this.db.exec("RELEASE rekey");
      } catch (e) {
        this.db.exec("ROLLBACK TO rekey");
        this.db.exec("RELEASE rekey");
        throw e;
      }
      console.log(`sessions: ${raw.length} session id(s) now kept as their hash (a copy of live.db signs nobody in)`);
    }
    return dropped > 0 || raw.length > 0 ? "the session ids and grants an earlier version stored" : undefined;
  }

  /** mint a session for an authenticated identity — the IdP login, or any
   *  future identity-only entrance (docs/extending/sso.md) */
  create(user: GitUser): Session {
    const id = randomBytes(24).toString("base64url");
    const createdAt = Date.now();
    this.db
      .prepare("INSERT INTO sessions (id, user, created_at) VALUES (?, ?, ?)")
      .run(stored(id), JSON.stringify(user), createdAt);
    return { id, user, createdAt };
  }

  get(id: string | undefined): Session | undefined {
    if (!id) return undefined;
    const row = this.db.prepare("SELECT user, created_at FROM sessions WHERE id = ?").get(stored(id)) as
      { user: string; created_at: number } | undefined;
    if (!row) return undefined;
    if (Date.now() - row.created_at > MAX_AGE_MS) {
      this.delete(id);
      return undefined;
    }
    return { id, user: JSON.parse(row.user), createdAt: row.created_at };
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(stored(id));
  }

  /**
   * Delete every session past its working day (review L39). The cookie expires with
   * it, so the browser never sends it again, and the lookup above (which deletes an
   * expired one it meets) never comes: each person's login and name stayed in
   * live.db for good. server.ts runs this at boot and every hour. Returns how many went.
   */
  sweep(now = Date.now()): number {
    return Number(this.db.prepare("DELETE FROM sessions WHERE created_at < ?").run(now - MAX_AGE_MS).changes);
  }

  /** OAuth `state` bound to the initiating browser (login-CSRF / session-fixation
   * fix): a random nonce goes into BOTH the HMAC-signed state AND the returned value,
   * which the caller sets as a short-lived cookie. The callback requires both — so a
   * state minted in the attacker's browser can't complete a login in the victim's. */
  issueState(provider: string): { state: string; nonce: string } {
    const nonce = randomBytes(18).toString("base64url");
    return { state: tag(this.stateSecret, `${provider}.${nonce}`), nonce };
  }

  verifyState(state: string | null, provider: string, cookieNonce: string | undefined): boolean {
    if (!state || !cookieNonce) return false;
    // 1. we signed this state (untag splits at the LAST dot — the payload's own
    //    "provider.nonce" dot is fine) …
    const payload = untag(this.stateSecret, state);
    if (!payload?.startsWith(`${provider}.`)) return false;
    // 2. … and it is bound to THIS browser (nonce in the state matches the cookie)
    return timingSafeStr(payload.slice(provider.length + 1), cookieNonce);
  }
}

/** the browser-binding cookie for the OAuth `state` nonce (login-CSRF fix) */
export const OAUTH_COOKIE = "designiq_oauth";
export function oauthCookie(nonce: string, secure: boolean): string {
  return `${cookieName(OAUTH_COOKIE, secure)}=${nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
}
export function clearOauthCookie(secure: boolean): string {
  return `${cookieName(OAUTH_COOKIE, secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** the PKCE code_verifier for the OIDC browser login — browser-bound (HttpOnly,
 * one flow's lifetime) exactly like the state nonce; the callback needs it for
 * the token exchange and clears it */
export const PKCE_COOKIE = "designiq_pkce";
export function pkceCookie(verifier: string, secure: boolean): string {
  return `${cookieName(PKCE_COOKIE, secure)}=${verifier}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
}
export function clearPkceCookie(secure: boolean): string {
  return `${cookieName(PKCE_COOKIE, secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** the editor sign-in's (scheme, nonce) pair (http/editor-login.ts) —
 * browser-bound for one flow exactly like the state nonce; the callback reads it
 * to land in the editor instead of setting the session cookie, then clears it */
export const EDITOR_COOKIE = "designiq_editor";
export function editorCookie(value: string, secure: boolean): string {
  return `${cookieName(EDITOR_COOKIE, secure)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
}
export function clearEditorCookie(secure: boolean): string {
  return `${cookieName(EDITOR_COOKIE, secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

export const readCookie = readCookieKit;

export function sessionCookie(id: string, secure: boolean): string {
  return `${cookieName(COOKIE, secure)}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_MS / 1000}${secure ? "; Secure" : ""}`;
}

export function clearCookie(secure = false): string {
  return `${cookieName(COOKIE, secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}
