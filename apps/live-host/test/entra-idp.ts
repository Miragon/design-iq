/**
 * A stand-in for Microsoft Entra ID, faithful in what decides whether designIQ can
 * sign people in with it (docs/on-prem/entra-id.md, checked against Microsoft's
 * documentation and its live endpoints on 2026-11-30):
 *
 * - The issuer names the tenant: `<base>/<tenant>/v2.0` (v2 tokens) and, standing in
 *   for `https://sts.windows.net/<tenant>/`, `<base>/<tenant>/` (v1 tokens).
 * - Discovery only at `<issuer>/.well-known/openid-configuration`: nothing at the RFC
 *   8414 path MCP clients probe first, no `code_challenge_methods_supported` (PKCE
 *   works all the same), `none` not among the token endpoint's auth methods, and no
 *   `registration_endpoint` (no dynamic client registration).
 * - A tenant's keys are published at both key addresses: `discovery/keys` and
 *   `discovery/v2.0/keys` list the same keys for a tenant (compared on 2026-11-30), the
 *   signing key and one published ahead of its rollover, and both token versions are
 *   signed with the same key. The issuer and the audience tell the versions apart.
 * - `scope` decides the access token. With only the OpenID Connect scopes it is a
 *   Microsoft Graph token: `aud` 00000003-0000-0000-c000-000000000000 and a `nonce` in
 *   its header, signed over the nonce's hash, so no one but Graph verifies it. With a
 *   scope of the app's own API (`api://<client id>/<scope>`) it is the app's token, in
 *   the version the app registration asks for: v2 (`aud` the client id, the v2 issuer,
 *   `preferred_username`) or v1 (`aud` the App ID URI, the v1 issuer, `upn`).
 * - No `email` in an access token unless an optional claim asks for it; a directory
 *   extension attribute is emitted as `extn.<name>`.
 * - `resource` next to v2 scopes is refused (AADSTS9010010), the confidential web
 *   client needs its secret (AADSTS7000218), and PKCE is checked.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";

import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const TENANT = "6f1d2c3b-4a59-4e8d-9c7b-0a1b2c3d4e5f";
export const CLIENT_ID = "0f9e2b7c-1d2e-4c5b-9a8f-112233445566";
export const CLIENT_SECRET = "entra-test-secret";
export const APP_SCOPE = `api://${CLIENT_ID}/designiq.access`;
export const GRAPH = "00000003-0000-0000-c000-000000000000";

/** the app registration as the tests set it */
export interface AppRegistration {
  /** requestedAccessTokenVersion: null and 1 give v1 tokens, 2 gives v2 */
  version: 1 | 2;
  /** optional claims of the access token, by claim name (`email`, `upn`, `extn.gitlabUsername`) */
  accessTokenClaims: string[];
  /** the redirect URIs registered for the web platform */
  redirectUris: string[];
}

export interface EntraUser {
  oid: string;
  name: string;
  upn: string;
  email: string;
  /** the directory extension attribute `gitlabUsername` */
  gitlabUsername: string;
}

export interface MockEntra {
  base: string;
  issuerV2: string;
  issuerV1: string;
  jwksV2: string;
  jwksV1: string;
  app: AppRegistration;
  user: EntraUser;
  /** every authorize request's query, latest last */
  authorizeRequests: URLSearchParams[];
  /** sign a token like Entra: for Graph, or for the app's API in a version */
  token(kind: "graph" | "v1" | "v2", claims?: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
}

export async function startMockEntra(): Promise<MockEntra> {
  // the tenant's signing key, and the next one, published ahead of the rollover
  const shared = await generateKeyPair("RS256");
  const next = await generateKeyPair("RS256");
  const jwk = async (key: CryptoKey, kid: string) => ({ ...(await exportJWK(key)), kid, use: "sig", kty: "RSA" });
  const keys = [
    await jwk(shared.publicKey as CryptoKey, "shared-key"),
    await jwk(next.publicKey as CryptoKey, "next-key"),
  ];

  const app: AppRegistration = { version: 2, accessTokenClaims: [], redirectUris: [] };
  const user: EntraUser = {
    oid: "11111111-2222-4333-8444-555555555555",
    name: "Erika Mustermann",
    upn: "erika.mustermann@acme.example",
    email: "erika.mustermann@acme.example",
    gitlabUsername: "erika",
  };
  const authorizeRequests: URLSearchParams[] = [];
  const codes = new Map<string, { scope: string; challenge: string; redirectUri: string; nonce?: string }>();
  let base = "";
  const issuerV2 = (): string => `${base}/${TENANT}/v2.0`;
  const issuerV1 = (): string => `${base}/${TENANT}/`;

  const optional = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const claim of app.accessTokenClaims) {
      if (claim === "email") out.email = user.email;
      else if (claim === "upn") out.upn = user.upn;
      else if (claim === "extn.gitlabUsername") out["extn.gitlabUsername"] = user.gitlabUsername;
    }
    return out;
  };

  const sign = async (
    claims: Record<string, unknown>,
    key: CryptoKey,
    kid: string,
    header: Record<string, unknown> = {},
  ): Promise<string> =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", typ: "JWT", kid, ...header })
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("75m")
      .sign(key);

  const token = async (kind: "graph" | "v1" | "v2", extra: Record<string, unknown> = {}): Promise<string> => {
    if (kind === "graph") {
      // Graph's own format: the header's nonce is replaced by its hash before signing,
      // so the token as sent does not verify against the tenant's keys
      const nonce = randomBytes(24).toString("base64url");
      const hashed = createHash("sha256").update(nonce).digest("base64url");
      const signed = await sign(
        {
          aud: GRAPH,
          iss: issuerV1(),
          tid: TENANT,
          oid: user.oid,
          name: user.name,
          upn: user.upn,
          scp: "openid profile email User.Read",
          ver: "1.0",
          ...extra,
        },
        shared.privateKey as CryptoKey,
        "shared-key",
        { nonce: hashed },
      );
      const [header, payload, signature] = signed.split(".");
      const decoded = JSON.parse(Buffer.from(header!, "base64url").toString()) as Record<string, unknown>;
      const sent = Buffer.from(JSON.stringify({ ...decoded, nonce })).toString("base64url");
      return `${sent}.${payload}.${signature}`;
    }
    if (kind === "v2") {
      return sign(
        {
          aud: CLIENT_ID,
          iss: issuerV2(),
          tid: TENANT,
          oid: user.oid,
          sub: "pairwise-subject-v2",
          azp: "client-app-of-the-caller",
          name: user.name,
          preferred_username: user.upn,
          scp: "designiq.access",
          ver: "2.0",
          ...optional(),
          ...extra,
        },
        shared.privateKey as CryptoKey,
        "shared-key",
      );
    }
    return sign(
      {
        aud: `api://${CLIENT_ID}`,
        iss: issuerV1(),
        tid: TENANT,
        oid: user.oid,
        sub: "pairwise-subject-v1",
        appid: "client-app-of-the-caller",
        name: user.name,
        upn: user.upn,
        unique_name: user.upn,
        scp: "designiq.access",
        ver: "1.0",
        ...optional(),
        ...extra,
      },
      shared.privateKey as CryptoKey,
      "shared-key",
    );
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const aadError = (code: string, text: string): void =>
      json(400, { error: "invalid_request", error_description: `${code}: ${text}` });
    const p = url.pathname;
    if (p === `/${TENANT}/v2.0/.well-known/openid-configuration`) {
      return json(200, {
        issuer: issuerV2(),
        authorization_endpoint: `${base}/${TENANT}/oauth2/v2.0/authorize`,
        token_endpoint: `${base}/${TENANT}/oauth2/v2.0/token`,
        jwks_uri: `${base}/${TENANT}/discovery/v2.0/keys`,
        end_session_endpoint: `${base}/${TENANT}/oauth2/v2.0/logout`,
        userinfo_endpoint: "https://graph.microsoft.com/oidc/userinfo",
        token_endpoint_auth_methods_supported: ["client_secret_post", "private_key_jwt", "client_secret_basic"],
        response_types_supported: ["code", "id_token", "code id_token", "id_token token"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (p === `/${TENANT}/.well-known/openid-configuration`) {
      return json(200, {
        issuer: issuerV1(),
        authorization_endpoint: `${base}/${TENANT}/oauth2/authorize`,
        token_endpoint: `${base}/${TENANT}/oauth2/token`,
        jwks_uri: `${base}/${TENANT}/discovery/keys`,
        token_endpoint_auth_methods_supported: ["client_secret_post", "private_key_jwt", "client_secret_basic"],
      });
    }
    if (p === `/${TENANT}/discovery/v2.0/keys` || p === `/${TENANT}/discovery/keys`) return json(200, { keys });
    if (p === `/${TENANT}/oauth2/v2.0/authorize`) {
      const q = url.searchParams;
      authorizeRequests.push(q);
      if (q.get("client_id") !== CLIENT_ID) return aadError("AADSTS700016", "Application not found in the directory");
      const redirectUri = q.get("redirect_uri") ?? "";
      if (!app.redirectUris.includes(redirectUri)) {
        return aadError("AADSTS50011", "The redirect URI specified in the request does not match");
      }
      if (q.get("resource")) {
        return aadError(
          "AADSTS9010010",
          "The resource parameter provided in the request doesn't match with the requested scopes",
        );
      }
      if (q.get("response_type") !== "code") return aadError("AADSTS700054", "response_type is not enabled");
      const code = randomBytes(16).toString("hex");
      codes.set(code, {
        scope: q.get("scope") ?? "",
        challenge: q.get("code_challenge") ?? "",
        redirectUri,
        nonce: q.get("nonce") ?? undefined,
      });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (p === `/${TENANT}/oauth2/v2.0/token` && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      const grant = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      if (!grant || form.get("grant_type") !== "authorization_code") {
        return json(400, {
          error: "invalid_grant",
          error_description: "AADSTS70008: the code has expired or was used",
        });
      }
      if (form.get("client_secret") !== CLIENT_SECRET) {
        return json(401, {
          error: "invalid_client",
          error_description:
            "AADSTS7000218: The request body must contain the following parameter: 'client_assertion' or 'client_secret'",
        });
      }
      if (form.get("redirect_uri") !== grant.redirectUri) {
        return json(400, { error: "invalid_grant", error_description: "AADSTS500112: reply address mismatch" });
      }
      const verifier = form.get("code_verifier") ?? "";
      if (createHash("sha256").update(verifier).digest("base64url") !== grant.challenge) {
        return json(400, {
          error: "invalid_grant",
          error_description: "AADSTS501481: The Code_Verifier does not match",
        });
      }
      const scopes = grant.scope.split(/\s+/).filter(Boolean);
      const own = scopes.filter((s) => s.startsWith(`api://${CLIENT_ID}/`));
      const access = own.length === 0 ? await token("graph") : await token(app.version === 2 ? "v2" : "v1");
      const idToken = await sign(
        {
          aud: CLIENT_ID,
          iss: issuerV2(),
          tid: TENANT,
          oid: user.oid,
          sub: "pairwise-subject-id",
          name: user.name,
          preferred_username: user.upn,
          ...(scopes.includes("email") ? { email: user.email } : {}),
          ...(grant.nonce ? { nonce: grant.nonce } : {}),
          ver: "2.0",
        },
        shared.privateKey as CryptoKey,
        "shared-key",
      );
      return json(200, {
        token_type: "Bearer",
        scope: own.length === 0 ? "openid profile email User.Read" : own.join(" "),
        expires_in: 4500,
        access_token: access,
        id_token: idToken,
      });
    }
    return json(404, { error: "not_found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    base,
    issuerV2: issuerV2(),
    issuerV1: issuerV1(),
    jwksV2: `${base}/${TENANT}/discovery/v2.0/keys`,
    jwksV1: `${base}/${TENANT}/discovery/keys`,
    app,
    user,
    authorizeRequests,
    token,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
