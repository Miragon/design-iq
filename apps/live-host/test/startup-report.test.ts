/**
 * The startup banner (#2): one test per operating mode, one per half-configured
 * setting the report knows, and one that no secret value reaches the log.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { startupReport, type StartupSettings, startupWarningLines } from "../src/domain/startup-report.ts";

const PEM = "-----BEGIN RSA PRIVATE KEY-----\nMIIEsecretpemkeymaterial\n-----END RSA PRIVATE KEY-----";

function settings(overrides: Partial<StartupSettings> = {}): StartupSettings {
  return {
    port: 8301,
    publicUrl: "http://localhost:8301",
    hostRepo: "acme/processes",
    hostContentDir: "/srv/content",
    hostContentInPlace: true,
    dataDir: "/data",
    repos: ["acme/processes"],
    enumeratesInstallations: false,
    auth: "none",
    localUser: "petra",
    githubApp: {},
    oidc: {},
    cell: {},
    retiredGitHubOAuth: {},
    mcp: { readOnly: false, bpmnEdit: false },
    ...overrides,
  };
}

const fullApp = { id: "4711", privateKey: PEM, slug: "designiq-acme", webhookSecret: "whsec-1" };
const fullOidc = {
  issuer: "https://idp.example.com/realms/designiq",
  jwksUrl: "https://idp.example.com/realms/designiq/certs",
  clientId: "designiq-web",
};
const recommended = (overrides: Partial<StartupSettings> = {}): StartupSettings =>
  settings({
    auth: "oidc",
    localUser: undefined,
    githubApp: fullApp,
    oidc: fullOidc,
    sessionKey: "session-key-1",
    enumeratesInstallations: true,
    ...overrides,
  });

function line(lines: readonly string[], label: string): string | undefined {
  return lines.find((l) => l.startsWith(`${label.padEnd(10)}: `));
}

test("no auth without an App: single-repo mode, and the next mode names every missing setting", () => {
  const report = startupReport(settings());
  assert.equal(report.mode, "no-auth-single-repo");
  assert.equal(line(report.lines, "mode"), "mode      : no auth (LIVE_AUTH=none), single repo (acme/processes)");
  assert.equal(
    line(report.lines, "next mode"),
    "next mode : OIDC + GitHub App, missing GITHUB_APP_ID, an app private key (GITHUB_APP_PRIVATE_KEY, " +
      "GITHUB_APP_PRIVATE_KEY_FILE or GITHUB_APP_PRIVATE_KEY_B64), LIVE_OIDC_ISSUER, LIVE_OIDC_JWKS_URL and " +
      "LIVE_OIDC_CLIENT_ID; then set LIVE_AUTH=oidc",
  );
  assert.match(line(report.lines, "repos") ?? "", /static: no connection source/);
  assert.match(line(report.lines, "auth") ?? "", /NONE \(LIVE_AUTH=none\): every request is @petra/);
  assert.deepEqual(report.warnings, []);
});

test("no auth with an App: the next mode up needs only the OIDC login", () => {
  const report = startupReport(settings({ githubApp: fullApp, enumeratesInstallations: true }));
  assert.equal(report.mode, "no-auth-github-app");
  assert.equal(line(report.lines, "mode"), "mode      : no auth (LIVE_AUTH=none), GitHub App");
  assert.equal(
    line(report.lines, "next mode"),
    "next mode : OIDC + GitHub App, missing LIVE_OIDC_ISSUER, LIVE_OIDC_JWKS_URL and LIVE_OIDC_CLIENT_ID; then set LIVE_AUTH=oidc",
  );
  assert.equal(line(report.lines, "minting"), "minting   : local (app key)");
  assert.deepEqual(report.warnings, []);
});

test("OIDC + GitHub App is the top on-prem mode: no next mode, no warning", () => {
  const report = startupReport(recommended());
  assert.equal(report.mode, "oidc-github-app");
  assert.equal(line(report.lines, "mode"), "mode      : OIDC + GitHub App");
  assert.equal(line(report.lines, "next mode"), undefined);
  assert.equal(
    line(report.lines, "auth"),
    "auth      : OIDC, browser SSO + bearer JWT (https://idp.example.com/realms/designiq)",
  );
  assert.deepEqual(report.warnings, []);
});

test("a tenant installation id is cell mode, with the control plane's minting and no App slug needed", () => {
  const report = startupReport(
    recommended({
      githubApp: {},
      cell: { tenantInstallationId: 42, tokenMintUrl: "https://control.example.com/mint", cellSecret: "cell-1" },
    }),
  );
  assert.equal(report.mode, "cell");
  assert.equal(line(report.lines, "mode"), "mode      : cell (installation 42)");
  assert.equal(line(report.lines, "next mode"), undefined);
  assert.equal(line(report.lines, "minting"), "minting   : remote (control plane, tenant 42)");
  assert.deepEqual(report.warnings, []);
});

test("a cell that mints remotely is not asked for the App's own key, webhook secret or slug", () => {
  const remoteMinting = {
    tenantInstallationId: 42,
    tokenMintUrl: "https://control.example.com/mint",
    cellSecret: "cell-1",
  };
  for (const githubApp of [{ id: "4711" }, { id: "4711", privateKey: PEM }]) {
    const report = startupReport(recommended({ githubApp, cell: remoteMinting }));
    assert.equal(report.mode, "cell");
    assert.equal(line(report.lines, "minting"), "minting   : remote (control plane, tenant 42)");
    assert.deepEqual(report.warnings, [], `GITHUB_APP_ID${githubApp.privateKey ? " + key" : ""} in a cell`);
  }
});

test("GITHUB_APP_ID without a private key: the App connection stays off, named with the key variables", () => {
  const report = startupReport(settings({ githubApp: { id: "4711" } }));
  assert.equal(report.mode, "no-auth-single-repo");
  assert.deepEqual(report.warnings, [
    "GITHUB_APP_ID is set but no app private key was found (GITHUB_APP_PRIVATE_KEY, GITHUB_APP_PRIVATE_KEY_FILE " +
      "or GITHUB_APP_PRIVATE_KEY_B64): the GitHub App connection stays off",
  ]);
  assert.ok(report.lines.includes(`warning   : ${report.warnings[0]}`));
  assert.doesNotMatch(line(report.lines, "next mode") ?? "", /GITHUB_APP_ID/, "the id is set, only the key is missing");
});

test("a private key without GITHUB_APP_ID: the App connection stays off", () => {
  const report = startupReport(settings({ githubApp: { privateKey: PEM } }));
  assert.equal(report.mode, "no-auth-single-repo");
  assert.deepEqual(report.warnings, [
    "an app private key was found but GITHUB_APP_ID is missing: the GitHub App connection stays off",
  ]);
});

test("an App without GITHUB_WEBHOOK_SECRET: webhooks are refused", () => {
  const report = startupReport(recommended({ githubApp: { ...fullApp, webhookSecret: undefined } }));
  assert.deepEqual(report.warnings, [
    "GITHUB_WEBHOOK_SECRET is missing: POST /webhook/github answers 503, so installation changes show up on Refresh or within 10 minutes (the safety-net sync)",
  ]);
});

test("an App without GITHUB_APP_SLUG: users cannot add repositories", () => {
  const report = startupReport(recommended({ githubApp: { ...fullApp, slug: undefined } }));
  assert.deepEqual(report.warnings, [
    'GITHUB_APP_SLUG is missing: the overview shows no "Add repository" button, so users cannot connect repositories',
  ]);
});

test("LIVE_AUTH=none names the LIVE_OIDC_* settings it ignores", () => {
  const report = startupReport(settings({ oidc: { issuer: fullOidc.issuer, clientId: fullOidc.clientId } }));
  assert.deepEqual(report.warnings, [
    "LIVE_OIDC_ISSUER and LIVE_OIDC_CLIENT_ID are set but LIVE_AUTH=none ignores them: an unauthenticated host has no login",
  ]);
  assert.match(line(report.lines, "next mode") ?? "", /missing GITHUB_APP_ID, .*LIVE_OIDC_JWKS_URL; then/);
  assert.deepEqual(
    startupReport(
      settings({
        oidc: {
          audience: "https://designiq.example.com",
          loginClaim: "preferred_username",
          clientSecret: "oidc-secret",
          loginLabel: "Acme SSO",
        },
      }),
    ).warnings,
    [
      "LIVE_OIDC_AUDIENCE, LIVE_OIDC_LOGIN_CLAIM, LIVE_OIDC_CLIENT_SECRET and LIVE_OIDC_LOGIN_LABEL are set but " +
        "LIVE_AUTH=none ignores them: an unauthenticated host has no login",
    ],
    "the variables beyond the IdP pair and the client id count too",
  );
});

test("the retired GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET pair is named, either half alone too", () => {
  assert.deepEqual(startupReport(recommended({ retiredGitHubOAuth: { clientId: "Iv1.abc" } })).warnings, [
    "GITHUB_CLIENT_ID is no longer read (ADR 0007 retired the GitHub OAuth login): remove it, the login is LIVE_OIDC_*",
  ]);
  assert.deepEqual(
    startupReport(settings({ retiredGitHubOAuth: { clientId: "Iv1.abc", clientSecret: "oauth-secret" } })).warnings,
    [
      "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are no longer read (ADR 0007 retired the GitHub OAuth login): remove them, the login is LIVE_OIDC_*",
    ],
  );
});

test("one OIDC endpoint override without the other: discovery still runs for the missing one", () => {
  assert.deepEqual(
    startupReport(recommended({ oidc: { ...fullOidc, authorizeUrl: "https://idp.example.com/auth" } })).warnings,
    [
      "LIVE_OIDC_AUTHORIZE_URL is set but LIVE_OIDC_TOKEN_URL is missing: the token endpoint still comes from OIDC " +
        "discovery at https://idp.example.com/realms/designiq/.well-known/openid-configuration",
    ],
  );
  assert.deepEqual(
    startupReport(recommended({ oidc: { ...fullOidc, tokenUrl: "https://idp.example.com/token" } })).warnings,
    [
      "LIVE_OIDC_TOKEN_URL is set but LIVE_OIDC_AUTHORIZE_URL is missing: the authorize endpoint still comes from " +
        "OIDC discovery at https://idp.example.com/realms/designiq/.well-known/openid-configuration",
    ],
  );
});

test("the discovery URL in that warning is the one the login fetches, also for an issuer ending in a slash", () => {
  assert.deepEqual(
    startupReport(
      recommended({
        oidc: { ...fullOidc, issuer: "https://acme.eu.auth0.com/", tokenUrl: "https://acme.eu.auth0.com/oauth/token" },
      }),
    ).warnings,
    [
      "LIVE_OIDC_TOKEN_URL is set but LIVE_OIDC_AUTHORIZE_URL is missing: the authorize endpoint still comes from " +
        "OIDC discovery at https://acme.eu.auth0.com/.well-known/openid-configuration",
    ],
  );
  assert.deepEqual(
    startupWarningLines({ ...recommended(), oidc: { tokenUrl: "https://idp.example.com/token" } }),
    [
      "warning   : LIVE_OIDC_TOKEN_URL is set but LIVE_OIDC_AUTHORIZE_URL is missing: the authorize endpoint still " +
        "comes from OIDC discovery",
    ],
    "a boot refused for a missing issuer names no discovery URL",
  );
});

test("an Entra ID issuer: the report names its tenant and token version, and a v2 one warns without LIVE_OIDC_AUDIENCE", () => {
  const tenant = "6f1d2c3b-4a59-4e8d-9c7b-0a1b2c3d4e5f";
  const entraOidc = {
    ...fullOidc,
    issuer: `https://login.microsoftonline.com/${tenant}/v2.0`,
    scope: "openid profile email api://designiq/designiq.access",
    mcpScopes: ["http://localhost:8301/mcp/designiq.access"],
    mcpClientId: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d",
    entra: { tenant, version: 2 as const },
  };
  const unset = startupReport(recommended({ oidc: entraOidc }));
  assert.equal(
    line(unset.lines, "oidc"),
    `oidc      : Entra ID tenant ${tenant}, v2 tokens, scope "openid profile email api://designiq/designiq.access". ` +
      'AI clients (MCP): scope "http://localhost:8301/mcp/designiq.access", resource http://localhost:8301/mcp, ' +
      "client 5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d (docs/on-prem/entra-id.md)",
  );
  // the line keeps its place: right after the auth line, before the MCP endpoint's
  const auth = unset.lines.findIndex((l) => l.startsWith("auth      : "));
  assert.ok(unset.lines[auth + 1]?.startsWith("oidc      : Entra ID tenant"), unset.lines.join("\n"));
  assert.ok(unset.lines[auth + 2]?.startsWith("mcp       : "), unset.lines.join("\n"));
  const warning = "warning   : LIVE_OIDC_AUDIENCE is unset, so a token must carry LIVE_PUBLIC_URL as its audience";
  assert.ok(
    unset.lines.some((l) => l.startsWith(warning)),
    unset.lines.join("\n"),
  );
  // and in a boot a gate refuses, as the banner's other warnings
  assert.ok(startupWarningLines(recommended({ oidc: entraOidc })).some((l) => l.startsWith(warning)));
  // set, no warning; nor on v1, whose values (the App ID URI as the audience) entra-id.md lists
  const set = startupReport(recommended({ oidc: { ...entraOidc, audience: "client-id" } }));
  assert.deepEqual(set.warnings, []);
  const v1 = startupReport(recommended({ oidc: { ...entraOidc, entra: { tenant, version: 1 } } }));
  assert.deepEqual(v1.warnings, []);
  assert.match(line(v1.lines, "oidc") ?? "", /, v1 tokens, /);
  // another IdP has no such line, and LIVE_AUTH=none has no sign-in to describe
  assert.equal(line(startupReport(recommended()).lines, "oidc"), undefined);
  assert.equal(line(startupReport(settings({ oidc: entraOidc })).lines, "oidc"), undefined);
});

test("AI clients on an Entra ID issuer: the line says what they ask for, and each gap entraMcpProblems finds is a warning", () => {
  const tenant = "6f1d2c3b-4a59-4e8d-9c7b-0a1b2c3d4e5f";
  const problem =
    "LIVE_OIDC_ISSUER is Entra ID and LIVE_MCP_SCOPES is unset: AI clients (MCP) ask Entra ID for no scope";
  const oidc = {
    ...fullOidc,
    issuer: `https://login.microsoftonline.com/${tenant}/v2.0`,
    audience: "client-id",
    entra: { tenant, version: 2 as const, mcpProblems: [`${problem} ...`] },
  };
  const report = startupReport(recommended({ oidc }));
  assert.match(
    line(report.lines, "oidc") ?? "",
    /\. AI clients \(MCP\): no scope advertised \(LIVE_MCP_SCOPES\), so Entra ID refuses them \(docs\/on-prem\/entra-id\.md\)$/,
  );
  assert.doesNotMatch(line(report.lines, "oidc") ?? "", /cannot sign in/);
  assert.deepEqual(report.warnings, [`${problem} ...`]);
  assert.ok(report.lines.includes(`warning   : ${problem} ...`));
  // a boot refused before the banner names it too
  assert.ok(startupWarningLines(recommended({ oidc })).includes(`warning   : ${problem} ...`));
});

test("LIVE_OIDC_ALLOWED_CLIENTS: the auth line names the clients, a dialog client outside them is warned of", () => {
  const allowed = startupReport(
    recommended({
      oidc: { ...fullOidc, allowedClients: ["designiq-web", "designiq-mcp"], mcpClientId: "designiq-mcp" },
    }),
  );
  assert.equal(
    line(allowed.lines, "auth"),
    "auth      : OIDC, browser SSO + bearer JWT (https://idp.example.com/realms/designiq), only tokens issued to " +
      "designiq-web, designiq-mcp (LIVE_OIDC_ALLOWED_CLIENTS)",
  );
  assert.deepEqual(allowed.warnings, []);
  const outside = startupReport(
    recommended({ oidc: { ...fullOidc, allowedClients: ["designiq-web"], mcpClientId: "designiq-mcp" } }),
  );
  assert.deepEqual(outside.warnings, [
    "LIVE_MCP_CLIENT_ID (designiq-mcp) is not in LIVE_OIDC_ALLOWED_CLIENTS: the tokens of the AI clients the " +
      "Connect an AI client dialog hands it to are refused (auth/client-not-allowed)",
  ]);
  // an Entra ID GUID in another case is the same client (Entra ID takes it in any case);
  // any other id keeps its case
  const guid = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
  for (const [allowedClients, mcpClientId] of [
    [[guid], guid.toUpperCase()],
    [[guid.toUpperCase()], guid],
  ] as const) {
    assert.deepEqual(
      startupReport(recommended({ oidc: { ...fullOidc, allowedClients, mcpClientId } })).warnings,
      [],
      `${allowedClients[0]} / ${mcpClientId}`,
    );
  }
  assert.equal(
    startupReport(recommended({ oidc: { ...fullOidc, allowedClients: ["designiq-mcp"], mcpClientId: "DESIGNIQ-MCP" } }))
      .warnings.length,
    1,
  );
  // unset: the line as before, no warning
  assert.equal(
    line(startupReport(recommended({ oidc: { ...fullOidc, mcpClientId: "designiq-mcp" } })).lines, "auth"),
    "auth      : OIDC, browser SSO + bearer JWT (https://idp.example.com/realms/designiq)",
  );
  // LIVE_AUTH=none ignores it, as every LIVE_OIDC_* setting
  assert.deepEqual(startupReport(settings({ oidc: { allowedClients: ["designiq-web"] } })).warnings, [
    "LIVE_OIDC_ALLOWED_CLIENTS is set but LIVE_AUTH=none ignores it: an unauthenticated host has no login",
  ]);
});

test("OIDC without SESSION_ENC_KEY: logins in flight break on a restart", () => {
  assert.deepEqual(startupReport(recommended({ sessionKey: undefined })).warnings, [
    "SESSION_ENC_KEY is not set: the login state key is random per boot, so a restart or redeploy breaks the logins in flight",
  ]);
  assert.deepEqual(
    startupReport(settings({ sessionKey: undefined })).warnings,
    [],
    "a host without a login has no login state to keep",
  );
});

test("CELL_SECRET without TOKEN_MINT_URL: remote minting stays off", () => {
  const report = startupReport(settings({ githubApp: fullApp, cell: { cellSecret: "cell-1" } }));
  assert.equal(report.mode, "no-auth-github-app");
  assert.equal(line(report.lines, "minting"), "minting   : local (app key)");
  assert.deepEqual(report.warnings, [
    "CELL_SECRET is set but TOKEN_MINT_URL is missing: remote token minting stays off",
  ]);
});

test("TENANT_INSTALLATION_ID without any token source: no repository is served", () => {
  const report = startupReport(settings({ repos: [], cell: { tenantInstallationId: 42 } }));
  assert.equal(report.mode, "cell");
  assert.deepEqual(report.warnings, [
    "TENANT_INSTALLATION_ID is set but no installation token can be minted (TOKEN_MINT_URL + CELL_SECRET, or " +
      "GITHUB_APP_ID + an app private key): no repository is served",
  ]);
});

test("a boot the oidc gate refuses gets the banner's warning lines, without the served repositories", () => {
  const { auth, githubApp, oidc, sessionKey, cell, retiredGitHubOAuth } = settings({
    auth: "oidc",
    githubApp: { id: "4711" },
    retiredGitHubOAuth: { clientId: "Iv1.old", clientSecret: "oauth-secret" },
  });
  assert.deepEqual(startupWarningLines({ auth, githubApp, oidc, sessionKey, cell, retiredGitHubOAuth }), [
    "warning   : GITHUB_APP_ID is set but no app private key was found (GITHUB_APP_PRIVATE_KEY, " +
      "GITHUB_APP_PRIVATE_KEY_FILE or GITHUB_APP_PRIVATE_KEY_B64): the GitHub App connection stays off",
    "warning   : SESSION_ENC_KEY is not set: the login state key is random per boot, so a restart or redeploy " +
      "breaks the logins in flight",
    "warning   : GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are no longer read (ADR 0007 retired the GitHub OAuth " +
      "login): remove them, the login is LIVE_OIDC_*",
  ]);
});

test("no secret value reaches the banner, in any mode or half-configured state", () => {
  const secrets = {
    privateKey: PEM,
    webhookSecret: "whsec-must-not-leak",
    sessionKey: "session-key-must-not-leak",
    cellSecret: "cell-secret-must-not-leak",
    oauthSecret: "oauth-secret-must-not-leak",
    oidcClientSecret: "oidc-client-secret-must-not-leak",
  };
  const variants: StartupSettings[] = [
    settings({
      githubApp: { privateKey: secrets.privateKey },
      cell: { cellSecret: secrets.cellSecret },
      retiredGitHubOAuth: { clientSecret: secrets.oauthSecret },
    }),
    settings({
      githubApp: { ...fullApp, privateKey: secrets.privateKey, webhookSecret: secrets.webhookSecret },
      oidc: { clientSecret: secrets.oidcClientSecret },
    }),
    recommended({
      githubApp: { ...fullApp, privateKey: secrets.privateKey, webhookSecret: secrets.webhookSecret },
      oidc: { ...fullOidc, clientSecret: secrets.oidcClientSecret, tokenUrl: "https://idp.example.com/token" },
      sessionKey: secrets.sessionKey,
      retiredGitHubOAuth: { clientSecret: secrets.oauthSecret },
    }),
    recommended({
      githubApp: { privateKey: secrets.privateKey },
      sessionKey: secrets.sessionKey,
      cell: {
        tenantInstallationId: 42,
        tokenMintUrl: "https://control.example.com/mint",
        cellSecret: secrets.cellSecret,
      },
    }),
  ];
  for (const variant of variants) {
    const banner = [...startupReport(variant).lines, ...startupWarningLines(variant)].join("\n");
    for (const value of [...Object.values(secrets), "MIIEsecretpemkeymaterial"]) {
      assert.ok(!banner.includes(value), `the banner holds a secret value:\n${banner}`);
    }
  }
});

test("the endpoint is the public URL, with the port the host listens on", () => {
  const report = startupReport(recommended({ publicUrl: "https://designiq.acme.example", port: 8080 }));
  assert.equal(
    line(report.lines, "endpoint"),
    "endpoint  : https://designiq.acme.example  (HTTP + WebSocket, one port; listening on port 8080)",
  );
});

test("an App host without GITHUB_REPO names no host repository; a cloned one says so", () => {
  const none = startupReport(recommended({ hostRepo: undefined, repos: ["acme/processes"] }));
  assert.equal(line(none.lines, "host repo"), "host repo : none, the GitHub App's installations name the repositories");
  const cloned = startupReport(recommended({ hostContentInPlace: false }));
  assert.equal(line(cloned.lines, "host repo"), "host repo : acme/processes (cloned)");
  assert.equal(
    line(startupReport(settings()).lines, "host repo"),
    "host repo : acme/processes (local content: /srv/content)",
  );
});

test("egress: direct by default; a proxy with its NO_PROXY; the extra CA and git's bundle", () => {
  assert.equal(line(startupReport(recommended()).lines, "egress"), "egress    : direct (no HTTPS_PROXY)");
  const corporate = startupReport(
    recommended({
      egress: {
        proxy: "http://***@proxy.acme.example:3128",
        noProxy: "keycloak,.acme.internal",
        extraCa: { path: "/certs/acme-root.pem", certificates: 1, trustedBy: "node-and-git" },
        gitCaBundle: "/data/ca-bundle.pem",
        warnings: [],
      },
    }),
  );
  assert.equal(
    line(corporate.lines, "egress"),
    "egress    : proxy http://***@proxy.acme.example:3128 (NO_PROXY: keycloak,.acme.internal), for Node and git",
  );
  assert.equal(
    line(corporate.lines, "extra CA"),
    "extra CA  : /certs/acme-root.pem (1 certificate), for Node and git (git: /data/ca-bundle.pem)",
  );
  const partial = startupReport(
    recommended({
      egress: {
        proxy: "http://proxy:3128",
        proxyFor: "node",
        extraCa: { path: "/certs/acme-root.pem", certificates: 2, trustedBy: "git" },
        gitCaBundle: "/data/ca-bundle.pem",
        warnings: [],
      },
    }),
  );
  assert.equal(line(partial.lines, "egress"), "egress    : proxy http://proxy:3128, for Node only, git goes direct");
  assert.equal(
    line(partial.lines, "extra CA"),
    "extra CA  : /certs/acme-root.pem (2 certificates), for git only (git: /data/ca-bundle.pem)",
  );
  const gitOnly = startupReport(recommended({ egress: { gitCaBundle: "/certs/bundle.pem", warnings: [] } }));
  assert.equal(line(gitOnly.lines, "git CA"), "git CA    : /certs/bundle.pem (GIT_SSL_CAINFO)");
});

test("egress warnings reach the banner and a refused boot alike", () => {
  const egress = {
    warnings: [
      "NODE_EXTRA_CA_CERTS=/certs/missing.pem cannot be read (ENOENT): Node and git trust only the public CAs",
    ],
  };
  const report = startupReport(recommended({ egress }));
  assert.deepEqual(report.warnings, egress.warnings);
  assert.ok(report.lines.includes(`warning   : ${egress.warnings[0]}`));
  assert.deepEqual(startupWarningLines({ ...recommended(), egress }), [`warning   : ${egress.warnings[0]}`]);
});

test("the WebSocket limits and where the client address comes from; a bad trusted-proxy entry warns", () => {
  const ws = {
    total: 400,
    perAddress: 40,
    perUser: 40,
    clientAddress: "x-forwarded-for from 10.0.0.2, else the socket address",
    problems: [],
  };
  const report = startupReport(recommended({ ws }));
  assert.equal(
    line(report.lines, "ws limit"),
    "ws limit  : 400 connections; 40 per address until sign-in, 40 per user after",
  );
  assert.equal(line(report.lines, "client ip"), "client ip : x-forwarded-for from 10.0.0.2, else the socket address");
  assert.match(
    line(startupReport(settings({ ws })).lines, "ws limit") ?? "",
    /\(LIVE_AUTH=none: per address throughout\)$/,
  );
  const problem = "LIVE_TRUSTED_PROXIES entry caddy is no address or range (or loopback, private, all): ignored";
  const bad = { ...ws, problems: [problem] };
  assert.deepEqual(startupReport(recommended({ ws: bad })).warnings, [problem]);
  assert.deepEqual(startupWarningLines({ ...recommended(), ws: bad }), [`warning   : ${problem}`]);
});

test("a GitLab-only host: OIDC + GitLab, its projects name the repositories, its access token with the day it expires", () => {
  const report = startupReport(
    recommended({
      githubApp: {},
      hostRepo: undefined,
      gitlab: { url: "https://gitlab.acme.internal", groups: ["acme"], token: { expiresAt: "2027-01-29" } },
    }),
  );
  assert.equal(report.mode, "oidc-gitlab");
  assert.equal(line(report.lines, "mode"), "mode      : OIDC + GitLab");
  assert.equal(line(report.lines, "host repo"), "host repo : none, the GitLab's projects name the repositories");
  assert.equal(
    line(report.lines, "gitlab"),
    "gitlab    : https://gitlab.acme.internal (access token, expires 2027-01-29, groups acme)",
  );
  assert.equal(line(report.lines, "minting"), "minting   : none (the GitLab connection uses GITLAB_TOKEN)");
  assert.deepEqual(report.warnings, []);
  assert.doesNotMatch(report.lines.join("\n"), /GitHub App|group access token/);
});

test("LIVE_OIDC_GITLAB_ID_CLAIM: the report names the claim that says which GitLab user a person is; unset, the lines are today's", () => {
  const gitlab = { url: "https://gitlab.acme.internal", groups: ["acme"], token: { expiresAt: "2027-01-29" } };
  const without = startupReport(recommended({ githubApp: {}, hostRepo: undefined, gitlab }));
  const withId = startupReport(
    recommended({
      githubApp: {},
      hostRepo: undefined,
      gitlab,
      oidc: { ...fullOidc, loginClaim: "oid", gitlabIdClaim: "extn.gitlabUserId" },
    }),
  );
  assert.equal(
    line(withId.lines, "gitlab id"),
    "gitlab id : people are the GitLab user of the user id in the claim extn.gitlabUserId " +
      "(LIVE_OIDC_GITLAB_ID_CLAIM), whatever its username; a token without one has no GitLab project",
  );
  assert.deepEqual(withId.warnings, []);
  // unset: not a line more or less (a cell, every host without the claim)
  assert.deepEqual(
    withId.lines.filter((l) => !l.startsWith("gitlab id : ")),
    without.lines,
    "the claim adds its one line and changes no other",
  );
  assert.equal(line(without.lines, "gitlab id"), undefined);
  // no GitLab connected: nothing to name; LIVE_AUTH=none: ignored, and said so
  assert.equal(
    line(startupReport(recommended({ oidc: { ...fullOidc, gitlabIdClaim: "x" } })).lines, "gitlab id"),
    undefined,
  );
  assert.deepEqual(startupReport(settings({ gitlab, oidc: { gitlabIdClaim: "extn.gitlabUserId" } })).warnings, [
    "LIVE_OIDC_GITLAB_ID_CLAIM is set but LIVE_AUTH=none ignores it: an unauthenticated host has no login",
  ]);
});

test("a host with a GitHub App and a GitLab names both; a token without expiry says so", () => {
  const report = startupReport(
    recommended({
      hostRepo: undefined,
      gitlab: { url: "https://gitlab.example", groups: [], token: { expiresAt: null } },
    }),
  );
  assert.equal(report.mode, "oidc-github-app-gitlab");
  assert.equal(line(report.lines, "mode"), "mode      : OIDC + GitHub App + GitLab");
  assert.equal(
    line(report.lines, "host repo"),
    "host repo : none, the GitHub App's installations and the GitLab's projects name the repositories",
  );
  assert.equal(
    line(report.lines, "gitlab"),
    "gitlab    : https://gitlab.example (access token, no expiry, every project it sees)",
  );
});

test("the GitLab at boot: a refused token, an unreachable GitLab and a token about to expire are warnings", () => {
  const gitlab = { url: "https://gitlab.acme.internal", groups: ["acme"] };
  const refused = startupReport(
    recommended({ githubApp: {}, gitlab: { ...gitlab, token: { refused: "invalid_token; Token was revoked." } } }),
  );
  assert.equal(
    line(refused.lines, "gitlab"),
    "gitlab    : https://gitlab.acme.internal (access token REFUSED (invalid_token; Token was revoked.), groups acme)",
  );
  assert.ok(refused.lines.some((l) => /^warning {3}: GITLAB_TOKEN was refused by the GitLab/.test(l)));
  const unreachable = startupReport(
    recommended({
      githubApp: {},
      gitlab: { ...gitlab, unreachable: "fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE) [add the issuing CA]" },
    }),
  );
  assert.match(
    line(unreachable.lines, "gitlab") ?? "",
    /^gitlab {4}: https:\/\/gitlab\.acme\.internal NOT reachable \(fetch failed \(UNABLE_TO_VERIFY_LEAF_SIGNATURE\)/,
  );
  // the token could not be asked either: the reason once
  const both = startupReport(
    recommended({
      githubApp: {},
      gitlab: { ...gitlab, token: { unknown: "fetch failed (X)" }, unreachable: "fetch failed (X)" },
    }),
  );
  assert.equal(
    line(both.lines, "gitlab"),
    "gitlab    : https://gitlab.acme.internal NOT reachable (fetch failed (X)) (access token, groups acme)",
  );
  assert.ok(unreachable.warnings.some((w) => w.startsWith("the GitLab could not be reached")));
  const expiring = startupReport(
    recommended({
      githubApp: {},
      gitlab: {
        ...gitlab,
        token: { expiresAt: "2026-12-10" },
        expiryWarning: "GITLAB_TOKEN expires on 2026-12-10 (in 10 days): …",
      },
    }),
  );
  assert.ok(expiring.lines.includes("warning   : GITLAB_TOKEN expires on 2026-12-10 (in 10 days): …"));
});

test("no auth with a GitLab: the next mode up is OIDC + GitLab, which needs no GitHub App", () => {
  const report = startupReport(settings({ gitlab: { url: "https://gitlab.example", groups: [] } }));
  assert.equal(report.mode, "no-auth-gitlab");
  assert.equal(line(report.lines, "mode"), "mode      : no auth (LIVE_AUTH=none), GitLab");
  assert.equal(
    line(report.lines, "next mode"),
    "next mode : OIDC + GitLab, missing LIVE_OIDC_ISSUER, LIVE_OIDC_JWKS_URL and LIVE_OIDC_CLIENT_ID; then set LIVE_AUTH=oidc",
  );
});
