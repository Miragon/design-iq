/**
 * Sign-in for the extension: the Live Host's editor sign-in (live-host
 * http/editor-login.ts). The browser runs the provider's OAuth / the OIDC
 * login as usual; the callback bounces back into THIS editor through its URI
 * scheme with a one-time code, which we exchange for the session id — the one
 * credential the Live Host accepts on the websocket AND the REST routes.
 *
 * The session id lives in SecretStorage (per host URL), the identity in
 * globalState. Without a sign-in the extension presents a placeholder
 * credential: a LIVE_AUTH=none host ignores it (everyone is its local
 * principal — /api/me says who), an authenticated host refuses it, which is
 * exactly the sign-in prompt.
 */
import { createHash, randomBytes } from "node:crypto";

import { presenceColor, type PresenceUser } from "@designiq/contracts/live";
import type { AppConfig, EditorLoginExchangeBody, Me } from "@designiq/contracts/live-host";
import * as vscode from "vscode";

import { HOST_TIMEOUT_MS, HostError, hostJson } from "./host-api.ts";
import { hostUrls, loginStartUrl, parseLoginCallback } from "./login-flow.ts";
import { plainText } from "./notice-text.ts";

const LOGIN_TIMEOUT_MS = 5 * 60_000;
/** the credential while not signed in — meaningless to an authenticated host
 *  (401 → sign-in), irrelevant to a LIVE_AUTH=none one (any token is accepted) */
export const ANONYMOUS_TOKEN = "anonymous";

export class LiveAuth implements vscode.Disposable {
  private readonly context: vscode.ExtensionContext;
  private readonly serverUrl: () => string;
  /** the sign-in waiting for its browser callback (one at a time) */
  private pending: { state: string; resolve: (code: string) => void } | undefined;
  /** the host's /api/me answer for the credential it was fetched with — keyed
   *  by host too: the not-signed-in placeholder is the same token everywhere */
  private identityCache: { host: string; token: string; user: Me["user"] } | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  /** fires after a sign-in or sign-out, and when the host refused the session */
  readonly onDidChange = this.changed.event;

  constructor(context: vscode.ExtensionContext, serverUrl: () => string) {
    this.context = context;
    this.serverUrl = serverUrl;
  }

  private key(kind: "session" | "me"): string {
    return `designiq.${kind}:${hostUrls(this.serverUrl()).http}`;
  }

  /** who we are on the configured host — undefined while not signed in */
  me(): Me["user"] | undefined {
    return this.context.globalState.get<Me["user"]>(this.key("me"));
  }

  /** the ws/REST credential: the signed-in session, else the placeholder */
  async token(): Promise<string> {
    return (await this.context.secrets.get(this.key("session"))) ?? ANONYMOUS_TOKEN;
  }

  /** who the HOST says we are for the current credential — the signed-in
   *  person (also for a pasted session token) or a none-mode host's local
   *  principal; nobody once the host refuses the credential (its session
   *  ended); the stored identity when the host cannot be asked */
  async identity(): Promise<Me["user"] | undefined> {
    const token = await this.token();
    const host = hostUrls(this.serverUrl()).http;
    if (this.identityCache?.host === host && this.identityCache.token === token) return this.identityCache.user;
    try {
      const me = await hostJson<Me>(`${host}/api/me`, { token });
      this.identityCache = { host, token, user: me.user };
      return me.user;
    } catch (err) {
      if (err instanceof HostError && err.status === 401) return undefined;
      return this.me();
    }
  }

  /** the host refused the session (it ended, a sign-out elsewhere, its right
   *  was taken away): the next identity() asks the host again */
  sessionRefused(): void {
    this.identityCache = undefined;
    this.changed.fire();
  }

  /** how we show up in a room's roster — the same name and color as in the
   *  web app; the placeholder only while an authenticated host is not signed in to */
  async presence(): Promise<PresenceUser> {
    const me = await this.identity();
    const login = me?.login ?? ANONYMOUS_TOKEN;
    return { name: me ? me.name || me.login : login, color: presenceColor(login), avatarUrl: me?.avatarUrl ?? null };
  }

  /** sign in with a pasted session token, the value of the session cookie after a
   *  browser login there (an older host also shows it as the wsToken of
   *  <host>/api/me), for hosts without the editor sign-in */
  async useToken(token: string): Promise<Me> {
    const { http } = hostUrls(this.serverUrl());
    const me = await hostJson<Me>(`${http}/api/me`, { token });
    // a JWT bearer identifies over HTTP but its /api/me wsToken is synthetic —
    // it cannot open the live websocket (a none-mode host accepts any token)
    if (me.wsToken !== token && me.user.provider !== "local") {
      throw new Error(
        `this token cannot open the live websocket: paste the session cookie of a browser login at ${http}`,
      );
    }
    await this.remember(token, me.user);
    return me;
  }

  private async remember(token: string, user: Me["user"]): Promise<void> {
    await this.context.secrets.store(this.key("session"), token);
    await this.context.globalState.update(this.key("me"), user);
    this.identityCache = { host: hostUrls(this.serverUrl()).http, token, user };
    this.changed.fire();
  }

  /** the browser round-trip; resolves to the signed-in identity, throws on
   *  cancel/timeout — the caller reports */
  async login(): Promise<Me> {
    const { http } = hostUrls(this.serverUrl());
    // an older host (no editor sign-in) would run a plain browser login and
    // never call back — probe first: the exchange route answers 401 where it
    // exists, 404 where it doesn't (501 = present but switched off)
    const probe = await fetch(`${http}/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(HOST_TIMEOUT_MS),
    }).catch((err: unknown) => {
      if (err instanceof Error && err.name === "TimeoutError")
        throw new Error(`${http} did not answer within ${HOST_TIMEOUT_MS / 1000} s`);
      throw err;
    });
    if (probe.status === 404 || probe.status === 501) {
      throw new Error(
        `${http} has no editor sign-in yet (older Live Host) — use "designIQ: Sign in with a session token…"`,
      );
    }
    const config = await hostJson<AppConfig>(`${http}/api/config`);
    if (config.auth === "none") {
      throw new Error(`${http} runs without authentication (LIVE_AUTH=none) — there is nothing to sign in to`);
    }
    const provider = await pickProvider(config.providers);
    if (!provider) throw new Error("sign-in cancelled");
    const state = randomBytes(18).toString("base64url");
    // binds the code to this window: only the verifier redeems it (RFC 8252 §8.1)
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const code = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        // the provider's label comes from the host: VS Code reads link syntax in a progress title
        title: plainText(`designIQ: finish signing in via ${provider.label} in your browser…`),
        cancellable: true,
      },
      (_progress, cancel) =>
        new Promise<string>((resolve, reject) => {
          const settle = (finish: () => void) => {
            clearTimeout(timer);
            this.pending = undefined;
            finish();
          };
          const timer = setTimeout(() => settle(() => reject(new Error("sign-in timed out"))), LOGIN_TIMEOUT_MS);
          cancel.onCancellationRequested(() => settle(() => reject(new Error("sign-in cancelled"))));
          this.pending = { state, resolve: (c) => settle(() => resolve(c)) };
          void vscode.env.openExternal(
            vscode.Uri.parse(loginStartUrl(http, provider.id, vscode.env.uriScheme, state, challenge), true),
          );
        }),
    );
    const me = await hostJson<Me>(`${http}/auth/exchange`, {
      method: "POST",
      body: { code, verifier } satisfies EditorLoginExchangeBody,
    });
    // the exchange names the editor's session: its credential for REST and the live rooms
    if (!me.wsToken) throw new Error(`${http} completed the sign-in without a session`);
    await this.remember(me.wsToken, me.user);
    return me;
  }

  async logout(): Promise<void> {
    const { http } = hostUrls(this.serverUrl());
    const session = await this.context.secrets.get(this.key("session"));
    if (session) {
      // best effort — the local credential goes either way
      await hostJson(`${http}/api/logout`, { method: "POST", token: session }).catch(() => undefined);
    }
    await this.context.secrets.delete(this.key("session"));
    await this.context.globalState.update(this.key("me"), undefined);
    this.identityCache = undefined;
    this.changed.fire();
  }

  /** the URI handler: <scheme>://miragon-gmbh.design-iq/auth?code=…&state=… */
  handleUri(uri: vscode.Uri): void {
    const callback = parseLoginCallback(uri.path, uri.query);
    if (!callback) return;
    const pending = this.pending;
    if (!pending || pending.state !== callback.state) {
      void vscode.window.showWarningMessage("designIQ: ignored a sign-in callback that matches no pending sign-in.");
      return;
    }
    pending.resolve(callback.code);
  }

  dispose(): void {
    this.changed.dispose();
  }
}

async function pickProvider(providers: AppConfig["providers"]): Promise<AppConfig["providers"][number] | undefined> {
  if (providers.length === 0) {
    throw new Error("the Live Host has no browser login configured");
  }
  if (providers.length === 1) return providers[0];
  const picked = await vscode.window.showQuickPick(
    providers.map((p) => ({ label: p.label, provider: p })),
    { placeHolder: "Sign in to the Live Host via…" },
  );
  return picked?.provider;
}
