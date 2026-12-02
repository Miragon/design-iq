/**
 * The startup banner (#2): the operating mode the environment selects, what the
 * next mode up still needs, and each half-configured setting with what stays off
 * because of it. A misconfiguration used to surface on first use (a webhook
 * answering 503, a missing "Add repository" button); the banner names it at boot.
 *
 * Pure: server.ts reads the env and hands over what it parsed. Secret values
 * come in only to be tested for presence; the report says whether one is set,
 * never what it is, because boot logs end up in log aggregators.
 */
import { clientKey } from "./client-id.ts";

/** the mode names of docs/on-prem (README "Operating modes", configuration.md): the
 *  authentication, and the git connections that name the repositories */
export type OperatingMode =
  | "no-auth-single-repo"
  | "no-auth-github-app"
  | "no-auth-gitlab"
  | "no-auth-github-app-gitlab"
  | "oidc-github-app"
  | "oidc-gitlab"
  | "oidc-github-app-gitlab"
  | "cell";

/** outbound traffic as server.ts configured it (src/egress.ts): proxy and internal CA */
export interface EgressSummary {
  /** the proxy https requests take, credentials masked; undefined = direct */
  proxy?: string;
  /** who takes the proxy: both, or only the Live Host's own requests (only HTTP_PROXY set) */
  proxyFor?: "node-and-git" | "node";
  noProxy?: string;
  extraCa?: { path: string; certificates: number; trustedBy: "node-and-git" | "git" };
  /** the CA bundle git verifies with */
  gitCaBundle?: string;
  warnings: readonly string[];
}

export interface StartupSettings {
  port: number;
  /** LIVE_PUBLIC_URL: where users and AI clients reach the host */
  publicUrl: string;
  /** the static fallback repository the registry carries; undefined = only the App's installations */
  hostRepo?: string;
  hostContentDir: string;
  /** the host repository is served from hostContentDir in place, not from a clone */
  hostContentInPlace: boolean;
  dataDir: string;
  /** the repositories the registry serves once the boot sync is done */
  repos: readonly string[];
  /** a GitLab connection (GITLAB_URL), the groups it is narrowed to, and what the boot
   *  learned of it */
  gitlab?: {
    url: string;
    groups: readonly string[];
    /** what GitLab said of GITLAB_TOKEN at boot (adapters/gitlab/token.ts): the day
     *  it expires (null: never), or why it was refused or could not be asked */
    token?: { expiresAt?: string | null; refused?: string; unknown?: string };
    /** the token's expiry warning, when it expires within 14 days */
    expiryWarning?: string;
    /** why the boot sync could not list its projects */
    unreachable?: string;
  };
  enumeratesInstallations: boolean;
  auth: "oidc" | "none";
  /** the local principal's login under LIVE_AUTH=none */
  localUser?: string;
  githubApp: { id?: string; privateKey?: string; slug?: string; webhookSecret?: string };
  oidc: {
    issuer?: string;
    jwksUrl?: string;
    audience?: string;
    loginClaim?: string;
    /** LIVE_OIDC_GITLAB_ID_CLAIM: the claim with each person's GitLab user id, which names
     *  the GitLab user they are; undefined = a username names them (unchanged report) */
    gitlabIdClaim?: string;
    clientId?: string;
    clientSecret?: string;
    authorizeUrl?: string;
    tokenUrl?: string;
    loginLabel?: string;
    /** the browser sign-in's scope (LIVE_OIDC_SCOPE, or its default) */
    scope?: string;
    /** LIVE_OIDC_ALLOWED_CLIENTS: the only client applications whose tokens are taken;
     *  undefined = any the issuer and audience admit */
    allowedClients?: readonly string[];
    /** LIVE_MCP_SCOPES: what AI clients are told to ask for */
    mcpScopes?: readonly string[];
    /** LIVE_MCP_CLIENT_ID: the client the Connect an AI client dialog hands out */
    mcpClientId?: string;
    /** the tenant and token version of an Entra ID issuer (auth/entra.ts entraIssuer), and
     *  what AI clients still need there (auth/entra.ts entraMcpProblems) */
    entra?: { tenant: string; version: 1 | 2; mcpProblems?: readonly string[] };
  };
  /** SESSION_ENC_KEY, else CELL_TOKEN_KEY */
  sessionKey?: string;
  cell: { tenantInstallationId?: number; tokenMintUrl?: string; cellSecret?: string };
  retiredGitHubOAuth: { clientId?: string; clientSecret?: string };
  mcp: { readOnly: boolean; bpmnEdit: boolean };
  egress?: EgressSummary;
  /** the WebSocket connection cap and where a client's address comes from */
  ws?: {
    total: number;
    perAddress: number;
    perUser: number;
    pending?: number;
    clientAddress: string;
    problems: readonly string[];
  };
}

/**
 * What the half-configured check reads. All of it is parsed before the boot
 * gates, unlike the repositories the boot sync finds, so a refused boot can
 * name its warnings too.
 */
export type StartupConfiguration = Pick<
  StartupSettings,
  "auth" | "githubApp" | "oidc" | "sessionKey" | "cell" | "retiredGitHubOAuth" | "egress" | "ws"
>;

export interface StartupReport {
  mode: OperatingMode;
  warnings: string[];
  /** the banner, one console line each */
  lines: string[];
}

const RULE = "─".repeat(50);
const PRIVATE_KEY_VARIABLES = "GITHUB_APP_PRIVATE_KEY, GITHUB_APP_PRIVATE_KEY_FILE or GITHUB_APP_PRIVATE_KEY_B64";

export function startupReport(settings: StartupSettings): StartupReport {
  const localApp = hasLocalApp(settings);
  const mode = operatingMode(settings, localApp);
  const next = mode.startsWith("no-auth-") ? nextModeUp(settings) : undefined;
  const warnings = halfConfigured(settings);
  const { cell, mcp } = settings;
  const lines = [
    RULE,
    "Live Host ready (single port)",
    `mode      : ${modeLabel(mode, settings)}`,
    ...(next ? [`next mode : ${next}`] : []),
    settings.hostRepo
      ? `host repo : ${settings.hostRepo} (${
          settings.hostContentInPlace ? `local content: ${settings.hostContentDir}` : "cloned"
        })`
      : `host repo : none, ${namers(settings, localApp)} name the repositories`,
    `data dir  : ${settings.dataDir}`,
    `endpoint  : ${settings.publicUrl}  (HTTP + WebSocket, one port; listening on port ${settings.port})`,
    `repos     : ${settings.repos.join(", ")}${
      settings.enumeratesInstallations ? "" : "  (static: no connection source, installations not enumerated)"
    }`,
    ...(settings.gitlab ? [gitlabLine(settings.gitlab)] : []),
    ...(settings.gitlab && settings.auth === "oidc" && settings.oidc.gitlabIdClaim
      ? [
          `gitlab id : people are the GitLab user of the user id in the claim ${settings.oidc.gitlabIdClaim} ` +
            "(LIVE_OIDC_GITLAB_ID_CLAIM), whatever its username; a token without one has no GitLab project",
        ]
      : []),
    `minting   : ${
      cell.tokenMintUrl
        ? `remote (control plane, tenant ${cell.tenantInstallationId})`
        : localApp
          ? "local (app key)"
          : settings.gitlab
            ? "none (the GitLab connection uses GITLAB_TOKEN)"
            : "none"
    }`,
    settings.auth === "none"
      ? `auth      : NONE (LIVE_AUTH=none): every request is @${settings.localUser}, every repository writable; local evaluation or a trusted network only`
      : `auth      : OIDC, browser SSO + bearer JWT (${settings.oidc.issuer})${
          settings.oidc.allowedClients?.length
            ? `, only tokens issued to ${settings.oidc.allowedClients.join(", ")} (LIVE_OIDC_ALLOWED_CLIENTS)`
            : ""
        }`,
    ...(settings.auth === "oidc" && settings.oidc.entra ? [entraLine(settings)] : []),
    `mcp       : POST /mcp${mcp.readOnly ? " (read-only: write tools not registered)" : ""}`,
    ...(mcp.bpmnEdit
      ? [
          `mcp       : + semantic BPMN tools (LIVE_MCP_BPMN_EDIT=1, ADR 0009)${mcp.readOnly ? ", read-only: the outline only" : ""}`,
        ]
      : []),
    ...egressLines(settings.egress),
    ...(settings.ws
      ? [
          `ws limit  : ${settings.ws.total} connections; ${settings.ws.perAddress} per address until sign-in, ${
            settings.ws.perUser
          } per user after${
            settings.auth === "none"
              ? " (LIVE_AUTH=none: per address throughout)"
              : settings.ws.pending !== undefined
                ? `; ${settings.ws.pending} waiting to sign in, for 15 s at most`
                : ""
          }`,
          `client ip : ${settings.ws.clientAddress}`,
        ]
      : []),
    `room name = <owner>/<repo>/<path>, Y.Text field 'content'`,
    ...warnings.map(warningLine),
    ...gitlabWarnings(settings.gitlab).map(warningLine),
    RULE,
  ];
  return { mode, warnings: [...warnings, ...gitlabWarnings(settings.gitlab)], lines };
}

/** Entra ID as the IdP: its tenant, its token version and the scope the sign-in asks for,
 *  and what AI clients ask Entra ID for: the scope, the resource that must be an identifier
 *  URI of designIQ's app registration, their client (docs/on-prem/entra-id.md) */
function entraLine({ oidc, publicUrl }: StartupSettings): string {
  const entra = oidc.entra!;
  const ai = oidc.mcpScopes?.length
    ? `scope "${oidc.mcpScopes.join(" ")}", resource ${publicUrl}/mcp${oidc.mcpClientId ? `, client ${oidc.mcpClientId}` : ""}`
    : "no scope advertised (LIVE_MCP_SCOPES), so Entra ID refuses them";
  return (
    `oidc      : Entra ID tenant ${entra.tenant}, v${entra.version} tokens${oidc.scope ? `, scope "${oidc.scope}"` : ""}. ` +
    `AI clients (MCP): ${ai} (docs/on-prem/entra-id.md)`
  );
}

/** who names the repositories of a host without a host repository */
function namers(settings: StartupSettings, localApp: boolean): string {
  const app = localApp || settings.cell.tokenMintUrl !== undefined;
  if (app && settings.gitlab) return "the GitHub App's installations and the GitLab's projects";
  if (settings.gitlab) return "the GitLab's projects";
  return "the GitHub App's installations";
}

/** the GitLab connection: where, with which token (its expiry, or why it was refused),
 *  narrowed to which groups, or that it could not be reached */
function gitlabLine(gitlab: NonNullable<StartupSettings["gitlab"]>): string {
  const groups = gitlab.groups.length ? `groups ${gitlab.groups.join(", ")}` : "every project it sees";
  const token = gitlab.token?.refused
    ? `access token REFUSED (${gitlab.token.refused})`
    : gitlab.token?.expiresAt
      ? `access token, expires ${gitlab.token.expiresAt}`
      : gitlab.token?.expiresAt === null
        ? "access token, no expiry"
        : // an unreachable GitLab says why once, in front
          gitlab.token?.unknown && !gitlab.unreachable
          ? `access token, expiry unknown (${gitlab.token.unknown})`
          : "access token";
  const reach = gitlab.unreachable && !gitlab.token?.refused ? ` NOT reachable (${gitlab.unreachable})` : "";
  return `gitlab    : ${gitlab.url}${reach} (${token}, ${groups})`;
}

/** what is wrong with the GitLab connection at boot, as warnings */
function gitlabWarnings(gitlab: StartupSettings["gitlab"]): string[] {
  if (!gitlab) return [];
  if (gitlab.token?.refused) {
    return [
      "GITLAB_TOKEN was refused by the GitLab (expired or revoked): no project is listed, released or synced " +
        "until a new token is set",
    ];
  }
  return [
    ...(gitlab.unreachable
      ? [
          `the GitLab could not be reached, its projects are not listed yet (tried again shortly): ${gitlab.unreachable}`,
        ]
      : []),
    ...(gitlab.expiryWarning ? [gitlab.expiryWarning] : []),
  ];
}

/** the banner's warning lines alone, for a boot a gate refuses before the banner */
export function startupWarningLines(configuration: StartupConfiguration): string[] {
  return halfConfigured(configuration).map(warningLine);
}

/** how requests leave the host: direct or through a proxy, and the CA git and Node add */
function egressLines(egress: EgressSummary | undefined): string[] {
  const who = (scope: "node-and-git" | "node" | "git" | undefined): string =>
    scope === "node" ? "for Node only, git goes direct" : scope === "git" ? "for git only" : "for Node and git";
  const route = egress?.proxy
    ? `egress    : proxy ${egress.proxy}${egress.noProxy ? ` (NO_PROXY: ${egress.noProxy})` : ""}, ${who(egress.proxyFor)}`
    : "egress    : direct (no HTTPS_PROXY)";
  const ca = egress?.extraCa
    ? [
        `extra CA  : ${egress.extraCa.path} (${egress.extraCa.certificates} certificate${
          egress.extraCa.certificates === 1 ? "" : "s"
        }), ${who(egress.extraCa.trustedBy)}${egress.gitCaBundle ? ` (git: ${egress.gitCaBundle})` : ""}`,
      ]
    : egress?.gitCaBundle
      ? [`git CA    : ${egress.gitCaBundle} (GIT_SSL_CAINFO)`]
      : [];
  return [route, ...ca];
}

function warningLine(warning: string): string {
  return `warning   : ${warning}`;
}

function hasLocalApp({ githubApp: app }: StartupConfiguration): boolean {
  return Boolean(app.id && app.privateKey);
}

function operatingMode(settings: StartupSettings, localApp: boolean): OperatingMode {
  if (settings.cell.tenantInstallationId !== undefined) return "cell";
  const gitlab = settings.gitlab !== undefined;
  if (settings.auth === "oidc") {
    if (gitlab) return localApp ? "oidc-github-app-gitlab" : "oidc-gitlab";
    return "oidc-github-app";
  }
  if (gitlab) return localApp ? "no-auth-github-app-gitlab" : "no-auth-gitlab";
  return localApp ? "no-auth-github-app" : "no-auth-single-repo";
}

function modeLabel(mode: OperatingMode, settings: StartupSettings): string {
  switch (mode) {
    case "no-auth-single-repo":
      return `no auth (LIVE_AUTH=none), single repo (${settings.hostRepo ?? "none"})`;
    case "no-auth-github-app":
      return "no auth (LIVE_AUTH=none), GitHub App";
    case "no-auth-gitlab":
      return "no auth (LIVE_AUTH=none), GitLab";
    case "no-auth-github-app-gitlab":
      return "no auth (LIVE_AUTH=none), GitHub App + GitLab";
    case "oidc-github-app":
      return "OIDC + GitHub App";
    case "oidc-gitlab":
      return "OIDC + GitLab";
    case "oidc-github-app-gitlab":
      return "OIDC + GitHub App + GitLab";
    case "cell":
      return `cell (installation ${settings.cell.tenantInstallationId})`;
  }
}

/** the recommended on-prem mode above a no-auth one: OIDC with the git connections it
 *  has, a GitHub App where it has none */
function nextModeUp(settings: StartupSettings): string {
  const { githubApp: app, oidc } = settings;
  // a GitLab names the repositories: the App is no longer missing
  const needsApp = !settings.gitlab;
  const missing = [
    !needsApp || app.id ? undefined : "GITHUB_APP_ID",
    !needsApp || app.privateKey ? undefined : `an app private key (${PRIVATE_KEY_VARIABLES})`,
    oidc.issuer ? undefined : "LIVE_OIDC_ISSUER",
    oidc.jwksUrl ? undefined : "LIVE_OIDC_JWKS_URL",
    oidc.clientId ? undefined : "LIVE_OIDC_CLIENT_ID",
  ].filter((setting) => setting !== undefined);
  const target = settings.gitlab
    ? hasLocalApp(settings)
      ? "OIDC + GitHub App + GitLab"
      : "OIDC + GitLab"
    : "OIDC + GitHub App";
  return missing.length
    ? `${target}, missing ${listed(missing)}; then set LIVE_AUTH=oidc`
    : `${target}, every setting is in place; set LIVE_AUTH=oidc`;
}

function halfConfigured(configuration: StartupConfiguration): string[] {
  const { githubApp: app, oidc, cell, retiredGitHubOAuth: retired, egress, ws } = configuration;
  const remoteMinting = Boolean(cell.tokenMintUrl && cell.cellSecret);
  const localApp = hasLocalApp(configuration);
  const warnings: string[] = [];
  // a cell gets its tokens and its webhooks from the control plane: the App's
  // own key, webhook secret and slug are an on-prem concern
  if (!remoteMinting) {
    if (app.id && !app.privateKey) {
      warnings.push(
        `GITHUB_APP_ID is set but no app private key was found (${PRIVATE_KEY_VARIABLES}): the GitHub App connection stays off`,
      );
    }
    if (app.privateKey && !app.id) {
      warnings.push("an app private key was found but GITHUB_APP_ID is missing: the GitHub App connection stays off");
    }
    if (localApp && !app.webhookSecret) {
      warnings.push(
        "GITHUB_WEBHOOK_SECRET is missing: POST /webhook/github answers 503, so installation changes show up on Refresh or within 10 minutes (the safety-net sync)",
      );
    }
    if (localApp && !app.slug) {
      warnings.push(
        'GITHUB_APP_SLUG is missing: the overview shows no "Add repository" button, so users cannot connect repositories',
      );
    }
  }
  if (cell.cellSecret && !cell.tokenMintUrl) {
    warnings.push("CELL_SECRET is set but TOKEN_MINT_URL is missing: remote token minting stays off");
  }
  if (cell.tenantInstallationId !== undefined && !remoteMinting && !localApp) {
    warnings.push(
      "TENANT_INSTALLATION_ID is set but no installation token can be minted (TOKEN_MINT_URL + CELL_SECRET, or GITHUB_APP_ID + an app private key): no repository is served",
    );
  }
  if (configuration.auth === "none") {
    const ignored = setVariables({
      LIVE_OIDC_ISSUER: oidc.issuer,
      LIVE_OIDC_JWKS_URL: oidc.jwksUrl,
      LIVE_OIDC_AUDIENCE: oidc.audience,
      LIVE_OIDC_LOGIN_CLAIM: oidc.loginClaim,
      LIVE_OIDC_GITLAB_ID_CLAIM: oidc.gitlabIdClaim,
      LIVE_OIDC_CLIENT_ID: oidc.clientId,
      LIVE_OIDC_CLIENT_SECRET: oidc.clientSecret,
      LIVE_OIDC_AUTHORIZE_URL: oidc.authorizeUrl,
      LIVE_OIDC_TOKEN_URL: oidc.tokenUrl,
      LIVE_OIDC_LOGIN_LABEL: oidc.loginLabel,
      LIVE_OIDC_ALLOWED_CLIENTS: oidc.allowedClients?.join(","),
    });
    if (ignored.length) {
      warnings.push(
        `${listed(ignored)} ${ignored.length === 1 ? "is" : "are"} set but LIVE_AUTH=none ignores ${
          ignored.length === 1 ? "it" : "them"
        }: an unauthenticated host has no login`,
      );
    }
  } else {
    if (Boolean(oidc.authorizeUrl) !== Boolean(oidc.tokenUrl)) {
      const [given, absent, endpoint] = oidc.authorizeUrl
        ? ["LIVE_OIDC_AUTHORIZE_URL", "LIVE_OIDC_TOKEN_URL", "token"]
        : ["LIVE_OIDC_TOKEN_URL", "LIVE_OIDC_AUTHORIZE_URL", "authorize"];
      // the issuer as auth/oidc-login.ts fetches it: an Auth0 issuer ends in a slash
      const discovery = oidc.issuer ? ` at ${oidc.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration` : "";
      warnings.push(
        `${given} is set but ${absent} is missing: the ${endpoint} endpoint still comes from OIDC discovery${discovery}`,
      );
    }
    // a v2 token's audience is the app registration's client id, never LIVE_PUBLIC_URL
    if (oidc.entra?.version === 2 && !oidc.audience) {
      warnings.push(
        "LIVE_OIDC_AUDIENCE is unset, so a token must carry LIVE_PUBLIC_URL as its audience: Entra ID's v2 tokens " +
          "carry the app registration's client id, set LIVE_OIDC_AUDIENCE to it",
      );
    }
    // AI clients on Entra ID: the scope, the identifier URI, their own client
    warnings.push(...(oidc.entra?.mcpProblems ?? []));
    // the client the dialog hands out, refused by the allowlist: every AI client given it fails
    if (
      oidc.allowedClients?.length &&
      oidc.mcpClientId &&
      !oidc.allowedClients.map(clientKey).includes(clientKey(oidc.mcpClientId))
    ) {
      warnings.push(
        `LIVE_MCP_CLIENT_ID (${oidc.mcpClientId}) is not in LIVE_OIDC_ALLOWED_CLIENTS: the tokens of the AI clients ` +
          "the Connect an AI client dialog hands it to are refused (auth/client-not-allowed)",
      );
    }
    if (!configuration.sessionKey) {
      warnings.push(
        "SESSION_ENC_KEY is not set: the login state key is random per boot, so a restart or redeploy breaks the logins in flight",
      );
    }
  }
  const retiredSet = setVariables({
    GITHUB_CLIENT_ID: retired.clientId,
    GITHUB_CLIENT_SECRET: retired.clientSecret,
  });
  if (retiredSet.length) {
    warnings.push(
      `${listed(retiredSet)} ${retiredSet.length === 1 ? "is" : "are"} no longer read (ADR 0007 retired the GitHub OAuth login): remove ${
        retiredSet.length === 1 ? "it" : "them"
      }, the login is LIVE_OIDC_*`,
    );
  }
  warnings.push(...(egress?.warnings ?? []), ...(ws?.problems ?? []));
  return warnings;
}

function setVariables(values: Record<string, string | undefined>): string[] {
  return Object.entries(values)
    .filter(([, value]) => Boolean(value))
    .map(([name]) => name);
}

function listed(items: readonly string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
