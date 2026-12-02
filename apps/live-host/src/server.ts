/**
 * The Live Host — sync server + workspace service in ONE process
 * (docs/platform-concept.md rev 2; multi-repo: docs/multi-repo-architecture.md).
 *
 * MULTI-REPO MODEL: one instance serves many connected repositories. The
 * connected set derives from the central GitHub App's installations
 * (RepoRegistry); each repo gets its own workspace checkout
 * (WorkspaceManager — the host's own repo keeps using this checkout).
 *
 * Room name = "<owner>/<repo>/<repo-relative-path>"; a text notation's room is
 * the Y.Text field 'content', a structured one's (a board) its element maps,
 * at rest its codec's canonical text:
 *
 *   onAuthenticate   → session (from OAuth login) + PER-REPO write permission
 *                      for the room being joined (AccessCache)
 *   onLoadDocument   → restore Yjs lineage from SQLite, else seed from the
 *                      repo's workspace tree (a board its strict reader
 *                      refuses is not opened)
 *   onStoreDocument  → persist lineage + debounced write-through to the tree
 *
 * Run:  pnpm live-host   (HTTP + WebSocket on ONE port, http://localhost:8301)
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { roomName, roomPrefix, storeNotice, upstreamNotice } from "@designiq/contracts/live";
import { loadPrivateKey } from "@designiq/github-app";
import { Server } from "@hocuspocus/server";

import type { AppCredentials } from "./adapters/github/app-auth.ts";
import { createGitHubAppSource } from "./adapters/github/app-source.ts";
import { createGitHubAppWatch, watchedMint } from "./adapters/github/app-watch.ts";
import { createGitHubIssueTracker } from "./adapters/github/issues.ts";
import { createGitHubProvider } from "./adapters/github/provider.ts";
import { createGitLabIssueTracker } from "./adapters/gitlab/issues.ts";
import { createGitLabSource, GITLAB_CONNECTION_REF } from "./adapters/gitlab/source.ts";
import { createGitLabToken } from "./adapters/gitlab/token.ts";
import { SqliteAccessAnswers } from "./adapters/sqlite/access-answers.ts";
import { SqliteActivityStore } from "./adapters/sqlite/activity-store.ts";
import { SqliteFavoritesStore } from "./adapters/sqlite/favorites-store.ts";
import { lockDataDir } from "./adapters/sqlite/instance-lock.ts";
import { LineageStore } from "./adapters/sqlite/lineage-store.ts";
import { migrateLiveDb } from "./adapters/sqlite/migrate.ts";
import { openLiveDb } from "./adapters/sqlite/open.ts";
import { moveRepoRows } from "./adapters/sqlite/repo-rename.ts";
import { checkSchema } from "./adapters/sqlite/schema.ts";
import { SessionStore } from "./adapters/sqlite/sessions.ts";
import { SqliteTodoJobStore } from "./adapters/sqlite/todo-job-store.ts";
import { AgentPresence } from "./application/agent-presence.ts";
import { makeCollabHooks } from "./application/collab.ts";
import { lineageFollowsFile } from "./application/lineage-follows-file.ts";
import { LiveGrants } from "./application/live-grants.ts";
import { LoginCodeStore } from "./application/login-codes.ts";
import { RepoActivity } from "./application/repo-activity.ts";
import { followRename, setAside } from "./application/repo-renamed.ts";
import { restoreUnreleased } from "./application/restore-unreleased.ts";
import { retireRoom, RoomMigrations, storePending } from "./application/room-migrations.ts";
import { attendedDocument, occupantsOf, peersOfDocument } from "./application/room-presence.ts";
import { StoreHealth } from "./application/store-health.ts";
import { TodoJobs } from "./application/todo-jobs.ts";
import { WsTicketStore } from "./application/ws-tickets.ts";
import { entraBootProblem, entraIssuer, entraMcpProblems } from "./auth/entra.ts";
import { allowAllAccess, allowHosts, makeLocalPrincipal } from "./auth/none.ts";
import { makeOidcVerifier } from "./auth/oidc.ts";
import { makeOidcLogin } from "./auth/oidc-login.ts";
import { dataDirProblem } from "./data-dir.ts";
import { clientKey } from "./domain/client-id.ts";
import { CapWarnings, ConnectionLimiter } from "./domain/conn-limit.ts";
import { DocSizeGuard } from "./domain/doc-size-guard.ts";
import { clientIds, EnvValueError, httpUrl, MAX_TIMER_MS, oneOf, onOff, wholeNumber } from "./domain/env-values.ts";
import { describeError } from "./domain/error-detail.ts";
import { LogThrottle } from "./domain/log-throttle.ts";
import { orphanedData } from "./domain/orphaned-data.ts";
import { docCodecForPath } from "./domain/rooms.ts";
import { type StartupConfiguration, startupReport, startupWarningLines } from "./domain/startup-report.ts";
import { configureEgress } from "./egress.ts";
import { mcpGuideOf, startApi } from "./http/api.ts";
import { clientAddress, wsSettings } from "./http/client-address.ts";
import { editorSchemes } from "./http/editor-login.ts";
import { gracefulShutdown } from "./http/shutdown.ts";
import { wsGate } from "./http/ws-gate.ts";
import { wsHeartbeat } from "./http/ws-heartbeat.ts";
import { asHost, bounded, installLogger, LOG_FORMATS, LOG_LEVELS } from "./log.ts";
import { settleInterruptedReleases } from "./release.ts";
import { AccessCache } from "./repos/access.ts";
import { hasContentConfig, loadContentConfig, notAContentRepoReason } from "./repos/content.ts";
import { RepoRegistry, staticRepoFor } from "./repos/registry.ts";
import { composeSources, routeTrackers } from "./repos/sources.ts";
import { localMintFn, remoteMintFn, TokenService } from "./repos/token-minter.ts";
import { WorkspaceManager } from "./repos/workspaces.ts";

// vendor app credentials from apps/live-host/.env (written by `pnpm create-app`)
const ENV_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

// lines a stranger can cause (a refused sign-in, upgrade or bearer, what ws and
// Hocuspocus log of a connection's bytes before it signs in): a few a minute each, the
// rest counted (domain/log-throttle.ts, review M51). What it writes is the host's
const strangers = new LogThrottle({ limit: 20, windowMs: 60_000, write: (line) => asHost(() => console.log(line)) });
setInterval(() => strangers.flush(), 60_000).unref();

// a refusal to start (a LIVE_* value that cannot be read, another Live Host on the data
// directory, a gate below): ONE error line through the log, with its time and level, a
// JSON object under LIVE_LOG_FORMAT=json, then exit 1. Thrown at the top level it was
// Node's stack trace without either. The handlers at the end of the boot take over
// A boot refused after the instance lock was taken opened no document: it releases
// the lock as a stop, so the next start does not report a crash
const bootState: { releaseLock?: () => void } = {};
const refusedBoot = (error: unknown): void => {
  console.error(`the Live Host did not start: ${describeError(error)}`);
  bootState.releaseLock?.();
  process.exit(1);
};
process.on("uncaughtException", refusedBoot);

// every line console.* writes from here on: a time, a level, one line per entry with
// a client's values escaped, JSON lines on request, a stranger's line throttled (src/log.ts)
installLogger({
  format: oneOf(process.env, "LIVE_LOG_FORMAT", LOG_FORMATS, "text"),
  level: oneOf(process.env, "LIVE_LOG_LEVEL", LOG_LEVELS, "info"),
  stranger: (line) => strangers.line("lines of ws connections not signed in", `ws connection not signed in: ${line}`),
});
/** this Live Host's release, for the messages that name it */
const HOST_VERSION = (
  JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")) as {
    version?: string;
  }
).version;

// numbers and switches are read strictly: a value that is no number of its kind stops
// the boot with its name (domain/env-values.ts); NaN used to switch the limit off
// ONE port for HTTP + WebSocket (Fly maps 443 → this internal port)
const PORT = wholeNumber(process.env, "PORT", 8301, { min: 0, max: 65_535 });
// normalized ONCE: a trailing slash in the env would leak into every derived
// URL (`${PUBLIC_URL}/mcp` audiences, deep links, OAuth redirect URIs)
const PUBLIC_URL = (process.env.LIVE_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, "");
/** the content repo served in place for local dev (registry fallback) */
const HOST_REPO = process.env.GITHUB_REPO || "Miragon/design-iq";
/** the design-iq monorepo root: apps/live-host/src → ../../.. */
const MONO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** local host checkout served without a clone — its root designiq.yml names the content */
const HOST_CONTENT = process.env.LIVE_HOST_CONTENT_DIR ?? MONO_ROOT;
/** the host repo can be served from HOST_CONTENT in place, without a clone */
const HOST_CONTENT_IN_PLACE = hasContentConfig(HOST_CONTENT);
/** built web app served on the same port */
const WEB_DIST = resolve(MONO_ROOT, "apps", "web", "dist");
/** host-owned state (Yjs lineages, sessions, registry, workspace clones) */
const DATA_DIR = process.env.LIVE_DATA_DIR ?? join(MONO_ROOT, ".live");
const GH_BASE = process.env.GITHUB_BASE_URL ?? "https://github.com";
const GH_API = process.env.GITHUB_API_URL ?? "https://api.github.com";
/** when this Live Host started: what /healthz counts since */
const STARTED_AT = new Date().toISOString();
const liveDocs = new Set<string>();
// the rooms whose load is past its ensure, by that load (Hocuspocus' promise of it):
// they read and seed from their file until they are in liveDocs (review L16)
const reading = new Map<string, unknown>();
// renames of OPEN models (#208): retired rooms never persist again, a renamed
// document's new room waits for its migration (application/room-migrations.ts)
const migrations = new RoomMigrations();
// cap the size of a single room (DoS guard), enforced twice: at INGEST (an update
// that would push the doc past the cap is rejected in beforeHandleMessage — bounds
// in-memory growth, a CRDT can't be shrunk after the fact) and at PERSIST (an
// oversized doc is never written to SQLite or the workspace file). Env-overridable.
const MAX_DOC_BYTES = wholeNumber(process.env, "LIVE_MAX_DOC_BYTES", 8_000_000);
/** the shutdown's hard exit (http/shutdown.ts), below the platform's kill timeout; a
 *  timer's delay, so at most MAX_TIMER_MS: a longer one fired after 1 ms and cut the flush off */
const SHUTDOWN_MS = wholeNumber(process.env, "LIVE_SHUTDOWN_MS", 25_000, { max: MAX_TIMER_MS });
/** how long a Live Host waits for another one on its data directory to stop */
const INSTANCE_WAIT_MS = wholeNumber(process.env, "LIVE_INSTANCE_WAIT_MS", 30_000, { min: 0, max: MAX_TIMER_MS });
const MCP_READONLY = onOff(process.env, "LIVE_MCP_READONLY");
// the semantic BPMN tools (ADR 0009: get_process_outline, edit_process,
// layout_process on @miragon/bpmn-cli), opt-in until the A/B gate is run
const MCP_BPMN_EDIT = onOff(process.env, "LIVE_MCP_BPMN_EDIT");
// a sign-out ends the IdP's session too only when asked (RP-initiated logout,
// auth/oidc-login.ts): at Entra ID it signs the person out of every Microsoft app
const OIDC_LOGOUT = oneOf(process.env, "LIVE_OIDC_LOGOUT", ["local", "idp"] as const, "local");
// the browser goes there after a sign-out: a URL it cannot open would fail every sign-out
// with a 500 after the session had already ended
const OIDC_LOGOUT_URL = httpUrl(process.env, "LIVE_OIDC_LOGOUT_URL");
// the OAuth client AI clients sign in with, when the IdP registers none itself (Keycloak's
// designiq-mcp): the Connect an AI client dialog puts it into the Claude Code command, with
// the callback port registered for it (finding 21). Unset: the command names neither
const MCP_CLIENT_ID = process.env.LIVE_MCP_CLIENT_ID?.trim() || undefined;
// it goes into a command line people paste into a shell: an id, nothing a shell reads
if (MCP_CLIENT_ID !== undefined && !/^[A-Za-z0-9._:@/+=-]{1,256}$/.test(MCP_CLIENT_ID)) {
  throw new EnvValueError(
    "LIVE_MCP_CLIENT_ID",
    MCP_CLIENT_ID,
    "an OAuth client id (letters, digits and . _ : @ / + = -, no spaces)",
  );
}
const MCP_CALLBACK_PORT = wholeNumber(process.env, "LIVE_MCP_CALLBACK_PORT", 0, { min: 1, max: 65_535 }) || undefined;
// where the web app links the guide to connecting an AI client: this release's guide
// on GitHub, a copy the installation's people can reach, or none (`off`, a closed network)
const MCP_GUIDE_URL =
  process.env.LIVE_MCP_GUIDE_URL?.trim().toLowerCase() === "off"
    ? null
    : (httpUrl(process.env, "LIVE_MCP_GUIDE_URL") ?? mcpGuideOf(HOST_VERSION));
const docGuard = new DocSizeGuard(MAX_DOC_BYTES);

// WebSocket connection ceiling (DoS guard, domain/conn-limit.ts): a global cap; per
// network address until a connection signs in, then per user, so a whole office
// behind one proxy or NAT address is no longer one bucket. The client address comes
// from a forwarded header only from a proxy the operator names (http/client-address.ts).
const WS = wsSettings(process.env, Boolean(process.env.TENANT_INSTALLATION_ID));
// LIVE_AUTH=none: no connection signs in, so none waits for it either
const WS_LIMITS = process.env.LIVE_AUTH === "none" ? { ...WS.limits, pending: WS.limits.total } : WS.limits;
/** how long a connection may take to sign in (send a valid token) after its upgrade */
const WS_SIGN_IN_MS = 15_000;
// a refusal at a cap is a WARN line naming the setting, once per cap and address (or
// user) a minute: people turned away reach an alert on WARN (domain/conn-limit.ts)
const capWarnings = new CapWarnings(WS_LIMITS, (line) => console.warn(line));
const wsLimit = new ConnectionLimiter(WS_LIMITS, Date.now, (cap, who) => capWarnings.refused(cap, who));

// what the host writes (live.db, the workspaces, the clones its git runs make, the
// data directory when it creates it) is for its own user only: unreleased models,
// logins and names are no business of the machine's other accounts. A data directory
// made before stays as it is (docs/on-prem/README.md, "Data & backup": chmod 700)
process.umask(0o077);

// a data directory this user cannot write stops the boot here, with the fix, not
// at the first write (src/data-dir.ts)
const dataDirRefusal = dataDirProblem(DATA_DIR);
if (dataDirRefusal) {
  // one entry per line: the commands it names stay copyable
  for (const line of dataDirRefusal.split("\n")) console.error(line);
  process.exit(1);
}

// Yjs persistence: the SAME document lineage must survive restarts, otherwise
// reconnecting clients merge their old history into a freshly seeded doc and
// every character duplicates (observed live — see apps/live-host/README.md).
mkdirSync(DATA_DIR, { recursive: true });

// one Live Host per data directory: a second one waits for the first to stop, then
// refuses to start (adapters/sqlite/instance-lock.ts)
const instanceLock = await lockDataDir(DATA_DIR, { waitMs: INSTANCE_WAIT_MS, log: (line) => console.log(line) });
// a boot refused here opened no document: a clean stop
bootState.releaseLock = () => instanceLock.release(true);
// the one before was killed, crashed or stopped without storing every document: what
// its documents took in their last seconds may be lost (docs/on-prem/README.md,
// Restarts), and nothing else would say so
if (instanceLock.uncleanStopOf) {
  console.warn(
    `the Live Host before this one (${instanceLock.uncleanStopOf}) did not finish a shutdown with every ` +
      "document stored: it was killed or crashed (kill -9, out of memory, a power loss), its shutdown met the " +
      "hard exit after LIVE_SHUTDOWN_MS before the flush finished, or the flush gave up a document. Edits of " +
      "its last seconds (up to 10 s, the store's debounce) are lost unless an editor that was open then sends " +
      "them again; its last log lines say more (docs/on-prem/README.md, Restarts)",
  );
}

// a corporate network: HTTPS_PROXY / NO_PROXY for Node's own requests too (git reads
// them itself), and NODE_EXTRA_CA_CERTS for git too (Node reads it itself), before
// the first outbound request (src/egress.ts)
const egress = configureEgress(process.env, DATA_DIR);

// WAL and a short busy timeout: a backup or an operator's query never fails a store
const db = openLiveDb(join(DATA_DIR, "live.db"));
// a live.db a newer Live Host migrated beyond what this one can run on stops the boot
// here, before anything writes to it (adapters/sqlite/schema.ts)
const schema = checkSchema(db, HOST_VERSION);
const lineage = new LineageStore(db, HOST_REPO);
// rooms the host could not store (live.db, the file, the size limit): a REST/MCP
// save answers 503 for them, /healthz reports them, and each stays loaded and is
// stored again on a backoff until a store works (application/store-health.ts)
const storeHealth = new StoreHealth({
  retry: (room) => storeAgain(room),
  // the room's editors hear when its store starts failing and when it works
  // again: their unsynced count is 0 as soon as the room has a change, stored or
  // not (a client that joins meanwhile hears it in collab.ts connected)
  notify: (room, failure) => server.hocuspocus.documents.get(room)?.broadcastStateless(storeNotice(failure)),
});

/** run Hocuspocus' store of a loaded room now, as its debounced store would: the
 *  retry of a store that failed. The outcome reaches storeHealth through the
 *  store hook (collab.ts); false when the room is not loaded */
async function storeAgain(room: string): Promise<boolean> {
  const hocuspocus = server.hocuspocus;
  const document = hocuspocus.documents.get(room);
  if (!document) return false;
  await hocuspocus.storeDocumentHooks(
    document,
    {
      instance: hocuspocus,
      clientsCount: document.getConnectionsCount(),
      document,
      documentName: room,
      lastContext: {},
      lastTransactionOrigin: { source: "local" },
    },
    true,
  );
  return true;
}

// deep liveness (ADR 0002): a cell that cannot persist edits must fail its Fly
// health check, not stay "ok". Checks SQLite writability and disk headroom.
db.exec("CREATE TABLE IF NOT EXISTS health (k INTEGER PRIMARY KEY, at INTEGER)");
const healthWrite = db.prepare(
  "INSERT INTO health (k, at) VALUES (1, ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at",
);
/** how long a connection's listing fails before /healthz says connectionsDegraded */
const CONNECTION_GRACE_MS = 5 * 60_000;
async function deepHealth(): Promise<{
  ok: boolean;
  checks: Record<string, unknown>;
  gitConnections?: Record<string, unknown>;
  websockets?: Record<string, unknown>;
}> {
  const checks: Record<string, unknown> = {
    tenant: process.env.TENANT_INSTALLATION_ID ?? null,
    liveDocs: liveDocs.size,
  };
  let ok = true;
  try {
    healthWrite.run(Date.now());
    checks.sqlite = "ok";
  } catch (e) {
    ok = false;
    checks.sqlite = (e as Error).message.split("\n")[0];
  }
  try {
    const s = await statfs(DATA_DIR);
    const freeRatio = s.blocks > 0n ? Number(s.bavail) / Number(s.blocks) : 1;
    checks.diskFreeMb = Math.round((Number(s.bavail) * Number(s.bsize)) / 1e6);
    checks.diskUsedPct = Math.round((1 - freeRatio) * 100);
    if (freeRatio < 0.05) {
      ok = false;
      checks.disk = "critically low";
    } // <5% free
  } catch (e) {
    checks.disk = (e as Error).message.split("\n")[0];
  }
  const failing = storeHealth.failures();
  if (failing.length > 0) {
    ok = false;
    checks.stores = failing.map(({ room, reason, since, inLiveDb }) => ({
      room,
      reason,
      since: new Date(since).toISOString(),
      inLiveDb,
    }));
  }
  // the live connections against their caps (counted since the start), for sizing
  return {
    ok,
    checks,
    gitConnections: connectionHealth(),
    websockets: { ...wsLimit.counts(), since: STARTED_AT },
  };
}

/**
 * The git connections' part of /healthz, apart from `status`: a broken connection (a
 * listing that fails, a refused GITLAB_TOKEN) leaves the host serving and storing, and
 * neither a restart nor another image mends it, so it is `connectionsDegraded`, never
 * the status a liveness probe or a fleet upgrade reads. http/api.ts shows it only to a
 * caller who presents the health secret: a token's expiry and an internal address in
 * a reason are nobody else's business. A listing that fails counts once it has failed
 * for CONNECTION_GRACE_MS (a blip of the provider pages nobody), a refused token at once.
 */
function connectionHealth(): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  let degraded = false;
  const problems = registry.syncHealth().problems;
  if (problems.length > 0) {
    degraded = problems.some((p) => Date.now() - p.since >= CONNECTION_GRACE_MS);
    out.connections = problems.map(({ source, reason, since }) => ({
      source,
      reason,
      since: new Date(since).toISOString(),
    }));
  }
  const token = gitlabToken?.state();
  if (token) {
    out.gitlabToken =
      token.state === "ok"
        ? { state: "ok", expiresAt: token.info.expiresAt }
        : token.state === "unchecked"
          ? { state: "unchecked" }
          : { state: token.state, reason: token.reason, since: new Date(token.since).toISOString() };
    if (token.state === "refused") degraded = true;
    const expiring = gitlabToken?.expiryWarning();
    if (expiring) out.gitlabTokenWarning = expiring;
  }
  const key = watchesKey ? githubApp?.state() : undefined;
  if (key) {
    out.githubAppKey =
      key.state === "refused"
        ? { state: "refused", reason: key.reason, since: new Date(key.since).toISOString() }
        : { state: key.state };
    if (key.state === "refused") degraded = true;
  }
  if (Object.keys(out).length === 0) return undefined;
  return { connectionsDegraded: degraded, ...out };
}

/** what a signed-in person is told about the git connections (GET /api/me) */
function connectionNotices(): string[] {
  const tokenProblem = gitlabToken?.problem();
  const keyProblem = watchesKey ? githubApp?.problem() : undefined;
  const notices = [tokenProblem, keyProblem].filter((n): n is string => n !== undefined);
  for (const p of registry.syncHealth().problems) {
    // the GitLab's own listing (alone, or a composed source's), else the primary's: GitHub
    const gitlab = p.source === "gitlab";
    // a refused token or key says it better
    if (gitlab ? tokenProblem : keyProblem) continue;
    notices.push(
      `designIQ cannot reach ${gitlab ? "GitLab" : "GitHub"} right now: repositories added there do not show up ` +
        "yet, and releases and todos may fail. Your administrator sees why in the host's log.",
    );
  }
  return notices;
}

// ── Authentication: login authenticates, repos authorize ────────────────────
// Sessions are identity-only (ADR 0001/0007) — nothing secret is stored. The
// secret only feeds the HMAC of the browser-bound login `state`, derived from a
// persistent env value so a restart/redeploy mid-login keeps in-flight logins
// valid. Prefer an explicit SESSION_ENC_KEY (the name predates the change);
// else the cell's token key; random per boot in keyless dev.
const SESSION_ENC_KEY = process.env.SESSION_ENC_KEY ?? process.env.CELL_TOKEN_KEY;
const sessions = new SessionStore(db, SESSION_ENC_KEY);
const appSlug = process.env.GITHUB_APP_SLUG;
const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET;

// server-as-app credentials (installation enumeration = the repo overview). The
// private key comes from the shared loader (@designiq/github-app): raw PEM env,
// _FILE path, _B64 one-liner, else the first *.pem dropped into apps/live-host/
// (that dir is gitignored for .pem, so a downloaded key just works). undefined in
// cell mode (no key — tokens are minted remotely by the control plane).
const appPrivateKey = loadPrivateKey(process.env, { pemDir: dirname(ENV_FILE), log: (m) => console.log(m) });
const appCreds: AppCredentials | undefined =
  process.env.GITHUB_APP_ID && appPrivateKey
    ? {
        appId: process.env.GITHUB_APP_ID,
        privateKey: appPrivateKey,
        apiUrl: GH_API.replace(/\/$/, ""),
      }
    : undefined;

// SaaS cell mode (ADR 0002): TENANT_INSTALLATION_ID restricts this instance to
// one org's installation. Unset = today's behavior (serve every installation).
const TENANT_INSTALLATION_ID = process.env.TENANT_INSTALLATION_ID
  ? Number(process.env.TENANT_INSTALLATION_ID)
  : undefined;
if (process.env.TENANT_INSTALLATION_ID && !Number.isInteger(TENANT_INSTALLATION_ID)) {
  throw new Error(`TENANT_INSTALLATION_ID must be an integer, got '${process.env.TENANT_INSTALLATION_ID}'`);
}

// Installation-token minting (ADR 0002): REMOTE via the control plane (the app
// key never lives in a cell) when TOKEN_MINT_URL + CELL_SECRET are set; else
// LOCAL with the app key. Persisted to SQLite for degraded-mode survival.
const MINT_URL = process.env.TOKEN_MINT_URL;
const CELL_SECRET = process.env.CELL_SECRET;
const tokenMintFn =
  MINT_URL && CELL_SECRET ? remoteMintFn(MINT_URL, CELL_SECRET) : appCreds ? localMintFn(appCreds) : undefined;
// whether GitHub takes the GitHub App's key and answers at all (adapters/github/app-watch.ts):
// the installation listing, every mint and every permission check report to it. A
// cell's mints are the control plane's, so only a host that holds the key watches it
const githubApp = tokenMintFn ? createGitHubAppWatch() : undefined;
const watchesKey = Boolean(githubApp && appCreds && !MINT_URL);
const tokens =
  tokenMintFn && githubApp
    ? new TokenService(watchesKey ? watchedMint(tokenMintFn, githubApp) : tokenMintFn, {
        db,
        encryptionKey: process.env.CELL_TOKEN_KEY ?? CELL_SECRET,
        proactive: true,
      })
    : undefined;
if (MINT_URL && !CELL_SECRET) throw new Error("TOKEN_MINT_URL set but CELL_SECRET missing");
if (MINT_URL && TENANT_INSTALLATION_ID === undefined) {
  throw new Error("remote token minting requires TENANT_INSTALLATION_ID (a cell serves one tenant)");
}

// PLATFORM-credentialed provider seam: where connected repos come from.
// GitHub = App installations; a GitLab source will be an OAuth application +
// explicit project selection behind the same interface.
const githubSource = tokens
  ? createGitHubAppSource({
      apiUrl: GH_API,
      tokens,
      // app-JWT creds only in LOCAL mode; a remote-minting cell holds no key
      creds: MINT_URL ? undefined : appCreds,
      appSlug,
      // LOCAL: verify GitHub webhooks with the App secret. REMOTE cell: the
      // control plane forwards events re-signed with the cell's own secret, so
      // verify with CELL_SECRET (the cell never learns the App webhook secret).
      webhookSecret: MINT_URL ? CELL_SECRET : WEBHOOK_SECRET,
      baseUrl: GH_BASE,
      tenantInstallationId: TENANT_INSTALLATION_ID,
      watch: githubApp,
    })
  : undefined;
// GitLab (self-managed or gitlab.com, adapters/gitlab/source.ts): its URL and a group
// access token (or a bot user's personal access token) with scope `api`
const GITLAB_URL = process.env.GITLAB_URL?.trim();
const GITLAB_TOKEN = (
  process.env.GITLAB_TOKEN_FILE ? readFileSync(process.env.GITLAB_TOKEN_FILE, "utf8") : process.env.GITLAB_TOKEN
)?.trim();
if (Boolean(GITLAB_URL) !== Boolean(GITLAB_TOKEN)) {
  throw new Error("GitLab needs both GITLAB_URL and GITLAB_TOKEN (or GITLAB_TOKEN_FILE)");
}
// the hostname of the GitLab's private commit emails, when an administrator changed GitLab's default
const GITLAB_COMMIT_EMAIL_HOSTNAME = process.env.GITLAB_COMMIT_EMAIL_HOSTNAME?.trim() || undefined;
if (GITLAB_COMMIT_EMAIL_HOSTNAME && !/^[A-Za-z0-9.-]+$/.test(GITLAB_COMMIT_EMAIL_HOSTNAME)) {
  throw new Error(`GITLAB_COMMIT_EMAIL_HOSTNAME must be a host name (got "${GITLAB_COMMIT_EMAIL_HOSTNAME}")`);
}
// whether the GitLab takes GITLAB_TOKEN, and when it expires: every request of the
// connector reports to it, a 401 is the token refused (adapters/gitlab/token.ts)
const gitlabToken =
  GITLAB_URL && GITLAB_TOKEN ? createGitLabToken({ baseUrl: GITLAB_URL, token: GITLAB_TOKEN }) : undefined;
const GITLAB_GROUPS = (process.env.GITLAB_GROUPS ?? "")
  .split(",")
  .map((g) => g.trim())
  .filter(Boolean);
// which GitLab user a person is, from a claim of their token: their numeric user id
// (LIVE_OIDC_GITLAB_ID_CLAIM), which stays with their account when it is renamed, or their
// username (LIVE_OIDC_GITLAB_LOGIN_CLAIM). One of them at most (a boot gate below). Empty
// counts as unset, as an env file leaves it. Neither: the login is the GitLab username
const OIDC_GITLAB_ID_CLAIM = process.env.LIVE_OIDC_GITLAB_ID_CLAIM || undefined;
const OIDC_GITLAB_LOGIN_CLAIM = process.env.LIVE_OIDC_GITLAB_LOGIN_CLAIM || undefined;
const gitlabSource =
  GITLAB_URL && GITLAB_TOKEN
    ? createGitLabSource({
        baseUrl: GITLAB_URL,
        token: GITLAB_TOKEN,
        watch: gitlabToken?.watch,
        groups: GITLAB_GROUPS,
        webhookSecret: process.env.GITLAB_WEBHOOK_SECRET || undefined,
        commitEmailHostname: GITLAB_COMMIT_EMAIL_HOSTNAME,
        // people are their GitLab user id: a session without one (stored before the
        // switch from the username route) has no GitLab project until the next sign-in
        byUserId: Boolean(OIDC_GITLAB_ID_CLAIM),
      })
    : undefined;
// both at once: one source routes each repository to its connection (repos/sources.ts)
const connectionSource =
  githubSource && gitlabSource
    ? composeSources(githubSource, [
        { source: gitlabSource, owns: (ref) => ref === GITLAB_CONNECTION_REF, fixedRefs: [GITLAB_CONNECTION_REF] },
      ])
    : (githubSource ?? gitlabSource);
// the static fallback repo (repos/registry.ts staticRepoFor): GITHUB_REPO when set,
// the default only where nothing else names repositories or its content is here
const wsClientAddress = clientAddress(WS.address);
const STATIC_REPO = staticRepoFor({
  githubRepo: process.env.GITHUB_REPO,
  defaultRepo: HOST_REPO,
  cell: TENANT_INSTALLATION_ID !== undefined,
  appEnumerates: Boolean(connectionSource?.canEnumerate),
  contentInPlace: HOST_CONTENT_IN_PLACE,
});
// An explicit LIVE_HOST_CONTENT_DIR that is NOT a content repo is silently
// ignored (workspaces.isHostRepo): say so, or an empty bind mount looks like the
// mount simply had no effect.
if (process.env.LIVE_HOST_CONTENT_DIR && !HOST_CONTENT_IN_PLACE) {
  console.log(
    `${notAContentRepoReason(`LIVE_HOST_CONTENT_DIR=${HOST_CONTENT}`)}: ${
      STATIC_REPO ? `serving ${STATIC_REPO} from a clone instead` : "not served"
    }`,
  );
}
const registry = new RepoRegistry(db, connectionSource, STATIC_REPO);
const workspaces = new WorkspaceManager({
  dataDir: DATA_DIR,
  hostRepo: HOST_REPO,
  hostRoot: HOST_CONTENT,
  registry,
  githubBaseUrl: GH_BASE,
  // a GitLab's repositories clone from the GitLab
  gitBaseFor: (repo) => connectionSource?.gitBaseUrl?.(repo.installationId),
});
// when each repository last changed — the start page's "Updated X ago" (#213):
// live edits arrive through the collab hooks, default-branch moves through the
// workspace hooks below; listRepos only reads
const activity = new RepoActivity({ store: new SqliteActivityStore(db) });
// a person's favorites and recently opened repositories (#213) — per user,
// non-credential (ADR 0001 as amended)
const favorites = new SqliteFavoritesStore(db);
// a file rewritten out of band: its lineage takes it in at the next open, or ends
// where the file is gone (application/lineage-follows-file.ts)
const followFile = lineageFollowsFile(lineage);
// catch-up safety (#185): never rewrite a file that is open in a live session;
// after a catch-up, the lineage of each rewritten file takes the new file in at its
// next open (collab.ts continueWithFile), so a client that still holds the old
// history merges into it instead of into a fresh seed
/** per repository, the rooms whose file main changed while it was open, and the branch's name */
const upstreamWaiting = new Map<string, Map<string, string>>();
workspaces.hooks = {
  livePaths: (repo) => {
    const prefix = roomPrefix(repo.fullName);
    // a room still loading counts as open once its load is past its ensure: it may have
    // read its file already, and a file rewritten under it would be written back over at
    // its first store (review L16). Not before: the catch-up its own ensure runs brings
    // main's version of its file first, instead of leaving it waiting with the old one
    const loading = server.hocuspocus.loadingDocuments;
    for (const [room, load] of reading) if (loading.get(room) !== load) reading.delete(room);
    const rooms = new Set([...liveDocs, ...reading.keys()]);
    return [...rooms].filter((d) => d.startsWith(prefix)).map((d) => d.slice(prefix.length));
  },
  onReconciled: (repo, changedPaths) => {
    for (const path of changedPaths) followFile(roomName(repo.fullName, path), join(workspaces.dir(repo), path));
    console.log(`lineages follow the fetched files in ${repo.fullName}: ${changedPaths.join(", ")}`);
  },
  onDefaultBranch: (repo, committedAt) => activity.defaultBranchAt(repo.fullName, committedAt),
  // main changed files that are open here: they wait until nobody has them open, and
  // their rooms say so now, as a join says so while they wait (collab.ts connected)
  onWaiting: (repo, paths) => {
    const before = upstreamWaiting.get(repo.fullName) ?? new Map<string, string>();
    const now = new Map(paths.map((path) => [roomName(repo.fullName, path), repo.defaultBranch]));
    const tell = (room: string, waiting: boolean): void =>
      server.hocuspocus.documents.get(room)?.broadcastStateless(upstreamNotice(repo.defaultBranch, waiting));
    for (const room of now.keys()) if (!before.has(room)) tell(room, true);
    for (const room of before.keys()) if (!now.has(room)) tell(room, false);
    if (now.size > 0) upstreamWaiting.set(repo.fullName, now);
    else upstreamWaiting.delete(repo.fullName);
  },
  // a name that carries another repository now: nothing is fetched into the old one's
  // checkout while it waits to be set aside (review M9)
  fetchRefused: (repo) => registry.fetchRefused(repo.fullName),
  // a clone found no such repository at its git host: it was deleted or moved without a
  // webhook reaching the host, so the connected set is read again (coalesced; like an
  // authentic webhook, it gets a sync after a window or a listing that would swallow it)
  onRepoGone: (repo) => {
    console.log(`${repo.fullName}: its git host has no such repository, the connected repositories are read again`);
    registry
      .requestSync(false, true)
      .then(() => access.invalidate())
      .catch((e: unknown) => console.log(`sync after ${repo.fullName} was gone failed: ${describeError(e)}`));
  },
  onCloned: (repo, checkout) =>
    restoreUnreleased(
      { lineage, registry, contentConfig: loadContentConfig, codecOf: docCodecForPath },
      repo,
      checkout,
    ),
  // a deletion released and merged: the todos its delete asked to close close now,
  // not when it was deleted in the workspace (review L15)
  onDeletedOnDefault: (repo, closes) => {
    for (const c of closes) {
      todoJobs?.close(repo.fullName, { notation: c.notation, id: c.id }, c.by);
      console.log(`${repo.fullName}: ${c.path} is deleted on ${repo.defaultBranch}, its todos close`);
    }
  },
};
// a repository renamed or moved on its git host keeps its unreleased work: the
// checkout, lineages and rows follow the new name (application/repo-renamed.ts)
const renameDeps = {
  liveDocs: () => [...liveDocs],
  workspaces,
  moveRows: (a: string, b: string) => moveRepoRows(db, a, b),
  forgetAccess: () => access.invalidate(),
};
registry.renamed = (from, to) => followRename(renameDeps, from, to);
// ... and a name that carries another repository now sets the old one's aside
registry.replaced = (old, aside) => setAside(renameDeps, old, aside);

// Issue-tracker seam (model-anchored todos): GitHub Issues, acting with the SAME
// per-repo installation-token path the connection source uses (bot-authored,
// human attributed — ADR 0001). Constructed iff the platform can mint tokens
// (same condition family as connectionSource); tokenFor composes registry →
// TokenService HERE, so the adapter never reads env and stays swappable.
const githubIssues = tokens
  ? createGitHubIssueTracker({
      apiUrl: GH_API,
      // issue bodies deep-link anchored elements into the web app served here
      publicUrl: PUBLIC_URL,
      tokenFor: async (repoFullName) => {
        const installationId = registry.get(repoFullName)?.installationId;
        if (installationId == null) {
          throw new Error(`no app installation for ${repoFullName} — cannot act on its issue tracker`);
        }
        return tokens.mint(installationId);
      },
    })
  : undefined;
// a GitLab's todos are issues of its projects (adapters/gitlab/issues.ts)
const gitlabIssues =
  GITLAB_URL && GITLAB_TOKEN
    ? createGitLabIssueTracker({
        baseUrl: GITLAB_URL,
        token: GITLAB_TOKEN,
        watch: gitlabToken?.watch,
        publicUrl: PUBLIC_URL,
      })
    : undefined;
const issues =
  githubIssues && gitlabIssues
    ? routeTrackers((repo) =>
        registry.get(repo)?.installationId === GITLAB_CONNECTION_REF ? gitlabIssues : githubIssues,
      )
    : (githubIssues ?? gitlabIssues);

// ── Authentication mode (ADR 0007): explicit, never inferred ─────────────────
// `oidc` (default): the IdP is the one login (LIVE_OIDC_*), per-repo
// authorization runs app-side on the GitHub App connection — both are checked
// below. `none`: no authentication at all — every request, ws join and MCP call
// is the local principal and every registered repository is writable
// (auth/none.ts). Local evaluation or a trusted single-team network only: the
// network boundary IS the auth.
const AUTH_MODE = process.env.LIVE_AUTH ?? "oidc";
if (AUTH_MODE !== "oidc" && AUTH_MODE !== "none") {
  throw new Error(`LIVE_AUTH must be "oidc" or "none" (got "${AUTH_MODE}")`);
}
const NO_AUTH = AUTH_MODE === "none";
// a cell serves one tenant behind the control plane: without authentication its
// tenant boundary would be gone (ADR 0007: cells run OIDC only; review L57)
if (NO_AUTH && (TENANT_INSTALLATION_ID !== undefined || MINT_URL)) {
  throw new Error(
    "LIVE_AUTH=none cannot run as a cell (TENANT_INSTALLATION_ID or TOKEN_MINT_URL is set): use LIVE_AUTH=oidc",
  );
}
if (process.env.LIVE_DEV_TOKEN) {
  throw new Error("LIVE_DEV_TOKEN was retired (ADR 0007) — run an unauthenticated host with LIVE_AUTH=none");
}
const local = NO_AUTH ? makeLocalPrincipal(process.env.LIVE_LOCAL_USER) : undefined;
// LIVE_AUTH=none: more host names than LIVE_PUBLIC_URL's that clients may address (auth/none.ts)
allowHosts(process.env.LIVE_ALLOWED_HOSTS);

// the release backend (push URL + PR creation on installation tokens passed per call)
const github = createGitHubProvider({ baseUrl: GH_BASE, apiUrl: GH_API });
// a release cut off between its push and its pull request (a killed host): its branch
// is settled at the repository's first ensure after the restart (review M69)
workspaces.hooks.onInterruptedReleases = (repo, dir, branches) =>
  settleInterruptedReleases(
    { connectionSource },
    connectionSource?.providerFor?.(repo.installationId) ?? github,
    repo,
    dir,
    branches,
  );
// authz = the app-side installation-token check (ADR 0001, no user token — the
// only path since ADR 0007). none mode: everything the registry knows is writable.
// the provider's last answers outlive a restart: a GitHub outage then does not lock
// everyone out (repos/access.ts)
const access = NO_AUTH ? allowAllAccess : new AccessCache(connectionSource, new SqliteAccessAnswers(db));
// an open room connection lasts as long as its session and its write right: a sign-out,
// the session's end or a right taken away ends it (application/live-grants.ts)
const grants = access instanceof AccessCache ? new LiveGrants({ sessions, access, registry }) : undefined;
// its sweep's timer is unref'd and stopped at the shutdown's release, before live.db closes
const stopGrants = grants?.start();

// rooms ("<repo-full-name>/<path>") → repo + on-disk path: splitRoom / toDiskPath
// live in ./repos/rooms.ts (pure + unit-tested). They take the registry/workspace
// singletons as arguments so they stay testable without booting the server.

// Native OIDC bearer-JWT auth for headless clients (MCP, CI, editors): a
// ready-made IdP issues audience-bound JWTs, the Live Host only VERIFIES them
// (auth/oidc.ts — no self-built authorization server, ADR 0005). Both vars must
// come together; audience defaults to this host's public URL (RFC 8707).
// an empty value is an unset one: an env file's `LIVE_OIDC_TOKEN_URL=` took the place of
// discovery's endpoint, and an empty login claim refused every token
const OIDC_ISSUER = process.env.LIVE_OIDC_ISSUER || undefined;
const OIDC_JWKS_URL = process.env.LIVE_OIDC_JWKS_URL || undefined;
const OIDC_CLIENT_ID = process.env.LIVE_OIDC_CLIENT_ID || undefined;
const OIDC_AUTHORIZE_URL = process.env.LIVE_OIDC_AUTHORIZE_URL || undefined;
const OIDC_TOKEN_URL = process.env.LIVE_OIDC_TOKEN_URL || undefined;
// the browser sign-in's authorize scope. Entra ID needs a scope of designIQ's own app
// registration in it (api://<client id>/<scope>): with the OpenID Connect scopes alone
// it issues a token for Microsoft Graph, which no other application can verify
// (auth/entra.ts). Empty or unset: the default every other IdP takes
const OIDC_SCOPE = (process.env.LIVE_OIDC_SCOPE ?? "").split(/\s+/).filter(Boolean).join(" ") || "openid profile email";
// scopes advertised in the PRM (scopes_supported) and the 401 challenge; the
// challenge value is authoritative for the client (SEP-835). Default unset: a
// non-empty default would make every IdP without that scope reject with
// invalid_scope, including the one verified WorkOS install. Entra ID needs one
// (docs/on-prem/entra-id.md): without it, it refuses every AI client.
const MCP_SCOPES = (process.env.LIVE_MCP_SCOPES ?? "").split(/[\s,]+/).filter(Boolean);
// pentest hardening, opt-in: only tokens issued to these client applications (their azp,
// Entra ID's v1 tokens: appid, RFC 9068's client_id), the browser sign-in's own client and
// the AI clients'. A GUID comes back in lower case, as Entra ID's tokens name it.
// Unset: any client the issuer and the audience admit, as before (auth/oidc.ts)
const OIDC_ALLOWED_CLIENTS = clientIds(process.env, "LIVE_OIDC_ALLOWED_CLIENTS");
// Entra ID's tenant and token version, when the issuer is Entra ID's: a line of the
// startup report, the warning of an unset LIVE_OIDC_AUDIENCE, and what AI clients still
// need there (docs/on-prem/entra-id.md)
const OIDC_ENTRA = OIDC_ISSUER ? entraIssuer(OIDC_ISSUER) : undefined;
// the startup report's half-configured check (#2) reads nothing the gates below
// decide, so a refused boot can name its warnings too: an upgrade that still
// sets the retired GITHUB_CLIENT_* is refused by the oidc gate, and hears why
const startupConfiguration: StartupConfiguration = {
  auth: NO_AUTH ? "none" : "oidc",
  githubApp: { id: process.env.GITHUB_APP_ID, privateKey: appPrivateKey, slug: appSlug, webhookSecret: WEBHOOK_SECRET },
  oidc: {
    issuer: OIDC_ISSUER,
    jwksUrl: OIDC_JWKS_URL,
    audience: process.env.LIVE_OIDC_AUDIENCE,
    loginClaim: process.env.LIVE_OIDC_LOGIN_CLAIM,
    ...(OIDC_GITLAB_ID_CLAIM ? { gitlabIdClaim: OIDC_GITLAB_ID_CLAIM } : {}),
    clientId: OIDC_CLIENT_ID,
    clientSecret: process.env.LIVE_OIDC_CLIENT_SECRET,
    authorizeUrl: OIDC_AUTHORIZE_URL,
    tokenUrl: OIDC_TOKEN_URL,
    loginLabel: process.env.LIVE_OIDC_LOGIN_LABEL,
    scope: OIDC_SCOPE,
    allowedClients: OIDC_ALLOWED_CLIENTS,
    mcpScopes: MCP_SCOPES,
    mcpClientId: MCP_CLIENT_ID,
    ...(OIDC_ENTRA
      ? {
          entra: {
            ...OIDC_ENTRA,
            mcpProblems: entraMcpProblems({
              issuer: OIDC_ISSUER!,
              clientId: OIDC_CLIENT_ID,
              mcpScopes: MCP_SCOPES,
              mcpClientId: MCP_CLIENT_ID,
              resource: `${PUBLIC_URL}/mcp`,
              loginClaim: process.env.LIVE_OIDC_LOGIN_CLAIM || "github_login",
            }),
          },
        }
      : {}),
  },
  sessionKey: SESSION_ENC_KEY,
  cell: { tenantInstallationId: TENANT_INSTALLATION_ID, tokenMintUrl: MINT_URL, cellSecret: CELL_SECRET },
  retiredGitHubOAuth: { clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET },
  egress,
  ws: { ...WS_LIMITS, clientAddress: wsClientAddress.describe, problems: wsClientAddress.problems },
};
function refuseStart(error: Error): Error {
  for (const line of startupWarningLines(startupConfiguration)) console.log(line);
  return error;
}
if (!NO_AUTH && Boolean(OIDC_ISSUER) !== Boolean(OIDC_JWKS_URL)) {
  throw refuseStart(new Error("LIVE_OIDC_ISSUER and LIVE_OIDC_JWKS_URL must be set together"));
}
const oidc =
  !NO_AUTH && OIDC_ISSUER && OIDC_JWKS_URL
    ? {
        issuer: OIDC_ISSUER,
        scopes: MCP_SCOPES.length ? MCP_SCOPES : undefined,
        verify: makeOidcVerifier({
          issuer: OIDC_ISSUER,
          jwksUrl: OIDC_JWKS_URL,
          // accept the configured audience(s) AND `${PUBLIC_URL}/mcp` — the value
          // the /mcp PRM tells clients to request as their resource. Comma-split
          // so an operator can pin several fixed IdP audiences.
          audience: [
            ...(process.env.LIVE_OIDC_AUDIENCE || PUBLIC_URL)
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            `${PUBLIC_URL}/mcp`,
          ],
          loginClaim: process.env.LIVE_OIDC_LOGIN_CLAIM || "github_login",
          // a host that serves github.com and a GitLab: the person's GitLab username, if
          // the IdP issues it in another claim than their GitHub login
          gitlabLoginClaim: OIDC_GITLAB_LOGIN_CLAIM,
          // or their GitLab user id, which a rename in GitLab leaves as it is
          ...(OIDC_GITLAB_ID_CLAIM ? { gitlabIdClaim: OIDC_GITLAB_ID_CLAIM } : {}),
          // cell mode: the SaaS audience is a shared fleet value, so THIS is the
          // tenant boundary — a token must carry our installation_id (IdP-injected
          // from the org membership; a cross-tenant token fails auth/wrong-tenant)
          requiredClaims:
            TENANT_INSTALLATION_ID !== undefined ? { installation_id: String(TENANT_INSTALLATION_ID) } : undefined,
          allowedClients: OIDC_ALLOWED_CLIENTS,
        }),
      }
    : undefined;
// Interactive browser SSO on the same identity contract: LIVE_OIDC_CLIENT_ID
// switches the web login to the IdP's hosted flow (code + PKCE; auth/oidc-login.ts).
// No secret → public client. Needs the resource-server config above — the flow's
// access token is verified by exactly that verifier (incl. the cell tenant gate).
const oidcLogin = ((): ReturnType<typeof makeOidcLogin> | undefined => {
  // a client id without the verifier is caught by the oidc-mode gate below
  if (!OIDC_CLIENT_ID || NO_AUTH || !oidc) return undefined;
  return makeOidcLogin({
    issuer: OIDC_ISSUER!,
    clientId: OIDC_CLIENT_ID,
    clientSecret: process.env.LIVE_OIDC_CLIENT_SECRET || undefined,
    authorizeUrl: OIDC_AUTHORIZE_URL,
    tokenUrl: OIDC_TOKEN_URL,
    label: process.env.LIVE_OIDC_LOGIN_LABEL || undefined,
    scope: OIDC_SCOPE,
    logout: OIDC_LOGOUT,
    endSessionUrl: OIDC_LOGOUT_URL,
  });
})();
// oidc mode has two prerequisites, checked at boot: the IdP (browser login AND
// bearer JWTs — one identity contract) and a GitHub App connection to authorize
// against. Missing either is a misconfiguration, never a silently open or a
// silently read-only host (ADR 0007).
if (!NO_AUTH && (!oidc || !oidcLogin)) {
  throw refuseStart(
    new Error(
      "LIVE_AUTH=oidc needs LIVE_OIDC_ISSUER + LIVE_OIDC_JWKS_URL + LIVE_OIDC_CLIENT_ID (docs/on-prem/configuration.md) — " +
        "or LIVE_AUTH=none for an unauthenticated host (local evaluation only)",
    ),
  );
}
// an allowlist without the browser sign-in's own client refuses every sign-in: that
// token is issued to LIVE_OIDC_CLIENT_ID (its azp), so no one could sign in at all.
// A GUID in either is compared in lower case, as the token names it (domain/client-id.ts)
if (!NO_AUTH && OIDC_ALLOWED_CLIENTS && OIDC_CLIENT_ID && !OIDC_ALLOWED_CLIENTS.includes(clientKey(OIDC_CLIENT_ID))) {
  throw refuseStart(
    new Error(
      `LIVE_OIDC_ALLOWED_CLIENTS does not list LIVE_OIDC_CLIENT_ID (${OIDC_CLIENT_ID}): the browser sign-in's token is ` +
        "issued to that client, so every sign-in would be refused. Add it, and the client id of each AI client " +
        "(docs/on-prem/configuration.md)",
    ),
  );
}
// Entra ID as the IdP: a configuration whose sign-in cannot work is refused here, with
// the change it needs, not at every sign-in (docs/on-prem/entra-id.md)
if (!NO_AUTH && OIDC_ISSUER) {
  const problem = entraBootProblem({
    issuer: OIDC_ISSUER,
    scope: OIDC_SCOPE,
    explicitEndpoints: Boolean(OIDC_AUTHORIZE_URL && OIDC_TOKEN_URL),
  });
  if (problem) throw refuseStart(new Error(problem));
}
if (!NO_AUTH && !connectionSource?.checkUserPermission) {
  throw refuseStart(
    new Error(
      "LIVE_AUTH=oidc needs a git connection: a GitHub App (GITHUB_APP_ID + private key, or a cell's token mint) " +
        "or a GitLab (GITLAB_URL + GITLAB_TOKEN). Per-repo authorization runs on the platform's credential (ADR 0001); " +
        "an identity-only session can write nothing without it",
    ),
  );
}
// a person is one GitLab user, named by one claim: two could name two users, and which
// one decides would be a rule nobody configured
if (!NO_AUTH && OIDC_GITLAB_ID_CLAIM && OIDC_GITLAB_LOGIN_CLAIM) {
  throw refuseStart(
    new Error(
      "LIVE_OIDC_GITLAB_ID_CLAIM and LIVE_OIDC_GITLAB_LOGIN_CLAIM are both set: a person is one GitLab user, named " +
        "by one claim. Keep LIVE_OIDC_GITLAB_ID_CLAIM (a user id stays with its account, a username can be renamed " +
        "and taken by someone else) and remove LIVE_OIDC_GITLAB_LOGIN_CLAIM (docs/on-prem/configuration.md)",
    ),
  );
}
// github.com and a GitLab on one host: who is which GitLab user must be said, or a GitHub
// login (anyone picks their own) would be taken for a GitLab username. Logins that are the
// same in both name the same claim twice
if (!NO_AUTH && githubSource && gitlabSource && !OIDC_GITLAB_LOGIN_CLAIM && !OIDC_GITLAB_ID_CLAIM) {
  throw refuseStart(
    new Error(
      "a host with a GitHub App and a GitLab needs LIVE_OIDC_GITLAB_ID_CLAIM, the IdP claim that carries each " +
        "person's GitLab user id, or LIVE_OIDC_GITLAB_LOGIN_CLAIM, the one with their GitLab username (the same as " +
        "LIVE_OIDC_LOGIN_CLAIM if their logins are the same on both)",
    ),
  );
}
// every boot gate has passed — only now touch the database irreversibly: a
// boot refused above leaves live.db as the previous image left it, so a
// rollback keeps working. Each store's migration, live.db rewritten once when one
// took a credential out, the schema recorded (adapters/sqlite/migrate.ts)
{
  const recorded = migrateLiveDb(db, [sessions, tokens]);
  console.log(
    recorded.from === recorded.to
      ? `live.db schema ${recorded.to}${schema.version > recorded.to ? " (written by a newer Live Host, readable by this one)" : ""}`
      : `live.db schema ${recorded.from} → ${recorded.to}`,
  );
}
// sessions last a working day; a browser never sends an expired cookie again, so
// the store sweeps them (at boot and every hour), not only when one is looked up.
// The open room connections of a session swept here end with it at once, not only at
// the next check of live-grants.ts (which reads each session again every 30 s)
sessions.sweep();
setInterval(() => {
  try {
    if (sessions.sweep() > 0) {
      grants
        ?.check((grant) => grant.sessionId !== undefined)
        .catch((e: unknown) => console.log(`live connections not checked again: ${describeError(e)}`));
    }
  } catch (e) {
    console.log(`session sweep failed: ${describeError(e)}`);
  }
  // and the access answers of the sessions that ended with them (repos/access.ts)
  if (access instanceof AccessCache) access.sweep();
}, 3_600_000).unref();
// background todo work (#208/#210): a renamed process's todos follow it, a
// deleted one's close on request — one tracker write at a time, persisted
// until done so a restart resumes it (resumed below, once the registry synced)
const todoJobs = issues ? new TodoJobs({ issues, store: new SqliteTodoJobStore(db) }) : undefined;

// single-use ws tickets for the MCP-App widget's live connection — minted by
// /mcp (mint_ws_ticket), redeemed in onAuthenticate (application/ws-tickets.ts)
const wsTickets = new WsTicketStore();
// single-use sign-in codes for EDITOR logins (the VS Code extension) — issued by
// the login callback, redeemed by POST /auth/exchange (application/login-codes.ts)
const loginCodes = new LoginCodeStore();

/** set by the shutdown: from then on a request or an upgrade is refused (http/shutdown.ts) */
let closing = false;

// a signed-in socket whose client vanished (its network dropped) is ended within
// seconds, and its people leave their peers' view (http/ws-heartbeat.ts)
const heartbeat = wsHeartbeat();

const server = new Server({
  // no `port`: Hocuspocus does NOT open its own listener — we attach its
  // WebSocket upgrade to the single HTTP server below (one port for HTTP + ws,
  // so everything rides Fly's TLS on 443; see docs/multi-repo-architecture.md).
  // ws buffers a whole frame before anyone looks at it, up to 100 MiB by default,
  // before a sign-in too: a frame may carry a whole document (the sync of a client
  // that edited offline) and a little more, no further
  websocketOptions: { maxPayload: MAX_DOC_BYTES + 1024 * 1024 },
  // what Hocuspocus queues for a document a connection has not signed in to: a sign-in,
  // a sync step and awareness are a few kilobytes
  maxUnauthenticatedQueueSize: 1024 * 1024,
  ...makeCollabHooks({
    lineage,
    docGuard,
    maxDocBytes: MAX_DOC_BYTES,
    sessions,
    access,
    registry,
    workspaces,
    contentConfig: loadContentConfig,
    local: local?.user,
    publicUrl: PUBLIC_URL,
    liveDocs,
    reading: (room) => {
      const load = server.hocuspocus.loadingDocuments.get(room);
      if (load) reading.set(room, load);
    },
    wsTickets,
    migrations,
    activity,
    // LIVE_AUTH=none: every join is the one local principal, so a per-user bucket
    // would be everyone's; its connections keep counting per address
    connections: local ? undefined : wsLimit,
    storeHealth,
    grants,
    refused: (room, why) =>
      strangers.line("refused ws sign-ins", `ws sign-in refused: ${bounded(room, 300)}: ${bounded(why, 300)}`),
    heartbeat,
    upstreamWaiting: (room) => {
      for (const rooms of upstreamWaiting.values()) {
        const branch = rooms.get(room);
        if (branch !== undefined) return upstreamNotice(branch, true);
      }
      return undefined;
    },
  }),
});

const httpServer = startApi(PORT, {
  webDist: WEB_DIST,
  publicUrl: PUBLIC_URL,
  githubBaseUrl: GH_BASE,
  wsTickets,
  loginCodes,
  // an editor sign-in returns to an editor's own scheme only; forks add theirs
  editorSchemes: editorSchemes(process.env.LIVE_EDITOR_SCHEMES),
  // agent presence: MCP calls show up in the rooms they touch, for co-editors
  // to see — published straight into a LOADED room's awareness (no ws client,
  // no pinned document; an unloaded room has nobody to show it to)
  presence: new AgentPresence({ awarenessOf: (room) => server.hocuspocus.documents.get(room)?.awareness }),
  // ... and read who is in a room (get_presence) — a loaded room only, never
  // loading one to find out that nobody is there
  peersOf: (room) => {
    const doc = server.hocuspocus.documents.get(room);
    return doc ? peersOfDocument(doc) : [];
  },
  // ... and whether a person may be in a loaded room (the move/delete gates,
  // the overview counts): a board's preview of a model is nobody. Fails
  // closed, a room still loading (in liveDocs, not yet a document) included
  attended: (room) => {
    const doc = server.hocuspocus.documents.get(room);
    return doc ? attendedDocument(doc) : true;
  },
  // ... and who that may be, per connection too: a colleague whose presence lapsed
  // while her editor stayed connected is still in it. A room still loading has
  // nobody to name, and nobody is alone in it
  occupants: (room, login) => {
    const doc = server.hocuspocus.documents.get(room);
    return doc ? occupantsOf(doc, login) : { people: [], onlyCaller: false };
  },
  github,
  // a GitLab's repositories release as merge requests on the GitLab
  providerFor: (repo) => connectionSource?.providerFor?.(repo.installationId),
  sessions,
  // a sign-out ends the session's open room connections
  endSession: grants && ((id) => grants.endSession(id)),
  registry,
  workspaces,
  access,
  local,
  liveDocs: () => [...liveDocs],
  // a deleted model's history ends; a file rewritten by sync-to-default or a
  // conflict kept as main is taken in by its lineage at the next open, as after
  // a catch-up. A deleted model's room is gone: no store of it is owed any more
  dropLineage: (room) => {
    lineage.drop(room);
    storeHealth.forget(room);
  },
  storeHealth,
  // GET …/changes and a release read the files as the editors have them: each loaded
  // room of the repository whose debounced store is still to come (up to 10 s behind
  // the editors) is stored now (review L17, L26)
  flush: async (repo) => {
    const prefix = roomPrefix(repo.fullName);
    const { debouncer } = server.hocuspocus;
    const due = [...liveDocs].filter(
      (room) =>
        room.startsWith(prefix) &&
        (debouncer.isDebounced(`onStoreDocument-${room}`) || debouncer.isCurrentlyExecuting(`onStoreDocument-${room}`)),
    );
    await Promise.all(due.map((room) => storeAgain(room)));
  },
  lineageFollowsFile: (repo, path) => void followFile(roomName(repo.fullName, path), join(workspaces.dir(repo), path)),
  // a moved model (#182) takes its lineage to the new room; the old room is gone
  renameLineage: (from, to) => {
    lineage.rename(from, to);
    storeHealth.forget(from);
  },
  // a renamed OPEN model (#208): its final live state becomes the new room's
  saveLineage: (room, state) => lineage.save(room, state),
  rooms: {
    // retire a LOADED room (application/room-migrations.ts retireRoom): its peers
    // hear where the document went and are closed, its state comes back once a
    // store still on its way wrote its file. Its state moves to the new room or
    // goes with the deleted file: a store that failed is no longer owed, and the
    // room no longer stays loaded for it
    retire: (room, notice) => retireRoom(server.hocuspocus, migrations, room, notice, (r) => storeHealth.forget(r)),
    hold: (rooms) => migrations.hold(rooms),
  },
  // a REST or MCP write that reaches a room retired meanwhile answers 409, not 200
  migrations,
  // "Load latest" lists and checks the files once their pending stores wrote them
  flushStores: async (rooms) => {
    await Promise.all(rooms.map((room) => storePending(server.hocuspocus, room, storeAgain)));
  },
  connectionSource,
  // a release pushes with the connection's token, or to the test push override
  releases: Boolean(connectionSource) || Boolean(process.env.LIVE_PUSH_URL_OVERRIDE),
  issues,
  todoJobs,
  favorites,
  activity,
  // control-plane origin (from the mint URL) — a cross-tenant OIDC login
  // redirects there so the platform can rescope the session to this tenant
  controlPlaneUrl: MINT_URL ? new URL(MINT_URL).origin : undefined,
  tenantInstallationId: TENANT_INSTALLATION_ID,
  mcpGuideUrl: MCP_GUIDE_URL,
  ...(MCP_CLIENT_ID || MCP_CALLBACK_PORT
    ? {
        mcpClient: {
          ...(MCP_CLIENT_ID ? { clientId: MCP_CLIENT_ID } : {}),
          ...(MCP_CALLBACK_PORT ? { callbackPort: MCP_CALLBACK_PORT } : {}),
        },
      }
    : {}),
  // the web app words a release by them before a repository names its own host
  gitHosts: [...(githubSource ? (["github"] as const) : []), ...(gitlabSource ? (["gitlab"] as const) : [])],
  deepHealth,
  connectionNotices,
  // cell mode: gate the /healthz DETAIL behind the cell secret (the control-plane
  // fleet poll presents it). Deliberate reuse of CELL_SECRET (not a dedicated health
  // key): it lets EXISTING cells gate on the next image-upgrade with no new env/
  // re-provision, and exposure is bounded — idle cells aren't polled and active ones
  // already transmit CELL_SECRET; a dedicated derive(masterKey,"health",id) is the
  // least-privilege follow-up when re-provisioning the fleet is on the table.
  // Standalone: LIVE_HEALTH_SECRET, optional. Unset/empty → the detail stays public
  // (single-tenant box) without the git connections' part, which only a secret shows.
  healthAuth: CELL_SECRET || process.env.LIVE_HEALTH_SECRET?.trim() || undefined,
  // content routes + MCP tools read/write the SAME live docs the ws rooms edit —
  // server-side, per-request-authorized (no ws client, no second data path)
  openDoc: (room) => server.hocuspocus.openDirectConnection(room),
  maxDocBytes: MAX_DOC_BYTES,
  // ... and measure their writes against the same cap and guard as a ws edit
  docGuard,
  oidc,
  oidcLogin,
  mcpReadOnly: MCP_READONLY,
  bpmnEdit: MCP_BPMN_EDIT,
  closing: () => closing,
  strangerLine: (line) => strangers.line("refused requests of callers not signed in", line),
});

// one port for everything: route WebSocket upgrades into Hocuspocus, so ws
// shares the API's HTTP server (behind the TLS-terminating proxy: one endpoint on 443).
// The gate (http/ws-gate.ts) counts each upgrade against the cap first.
httpServer.on(
  "upgrade",
  wsGate({
    limiter: wsLimit,
    address: wsClientAddress,
    upgrade: (request, socket, head) =>
      (
        server as unknown as { crossws: { handleUpgrade: (r: unknown, s: unknown, h: unknown) => void } }
      ).crossws.handleUpgrade(request, socket, head),
    // with LIVE_AUTH=none no connection signs in, and none is a stranger
    signInWithinMs: local ? undefined : WS_SIGN_IN_MS,
    unsignedBytes: local ? undefined : 2 * 1024 * 1024,
    closing: () => closing,
    log: (line) => strangers.line("refused or ended ws connections", line),
  }),
);

// graceful shutdown (http/shutdown.ts): the platform sends SIGINT/SIGTERM on every
// deploy/stop (Fly, docker stop, compose down) — flush the debounced write-throughs
// (up to 10s of edits) instead of tearing them off mid-flight, then end the sockets
// so every client reconnects to the next host at once. SIGHUP is in the list
// because Node's default action for it is a flush-less terminate: a closed
// terminal, a dropped SSH session or `docker kill -s HUP` would otherwise lose
// up to 10s of edits and any not-yet-persisted seed (#103). Server.listen() is
// never called here, so Hocuspocus' own signal handling is inactive; we own the
// lifecycle.
//
// The hard-exit MUST stay below the deployment's kill timeout (Fly kill_timeout /
// compose stop_grace_period — 30s in both references) so we exit cleanly rather
// than being SIGKILLed mid-flush. A host with many open docs does one SQLite
// write + one file write per doc, so give it real room.
const shutdown = gracefulShutdown({
  flush: async () => {
    // a room whose last store failed stays loaded and is retried on a backoff
    // (application/store-health.ts): it gets one more try now, and a room whose
    // store still fails is given up (collab.ts logs each by name). Nothing is
    // held from here on, so server.destroy(), which waits for every document to
    // unload, is not kept waiting for them until the hard exit
    const failing = storeHealth.failures().length;
    if (failing > 0) console.warn(`shutdown: one more try for ${failing} document(s) whose store failed`);
    const lost = await storeHealth.lastTry();
    // a document given up that nobody is connected to has no disconnect left to unload it
    for (const { room } of lost) {
      const document = server.hocuspocus.documents.get(room);
      if (document) await server.hocuspocus.unloadDocument(document);
    }
    await server.destroy();
    return { givenUp: storeHealth.abandoned().map(({ room }) => room) };
  },
  closeSockets: (code, reason, force) =>
    (
      server as unknown as { crossws: { closeAll(code?: number, data?: string, force?: boolean): void } }
    ).crossws.closeAll(code, reason, force),
  closeHttp: (closed) => httpServer.close(closed),
  closeIdle: () => httpServer.closeIdleConnections(),
  onClosing: () => {
    closing = true;
  },
  // every store is done and every connection gone: what the host holds open closes,
  // live.db first (its last connection folds the -wal file in), then the instance lock,
  // which notes a clean stop only when every document was stored
  release: (clean) => {
    tokens?.stop();
    stopGrants?.();
    // what the throttle held back in the last window too: no later flush tells it
    strangers.flush(true);
    db.close();
    instanceLock.release(clean);
  },
  exit: (code) => process.exit(code),
  // its lines through the log, a loss as an error line (http/shutdown.ts)
  hardExitMs: SHUTDOWN_MS,
});
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => shutdown(signal));
// the boot is over: from here on an error is no refusal to start
process.off("uncaughtException", refusedBoot);
// an error nothing caught (a background job's, a library's): Node would end the
// process on the spot, without the flush, and up to 10 s of edits with it. It is
// logged, and the host shuts down as on SIGTERM, with exit code 1 (review L19)
process.on("unhandledRejection", (reason) => {
  console.error("unhandled rejection, shutting down:", reason);
  shutdown("unhandled rejection", true);
});
process.on("uncaughtException", (error) => {
  console.error("uncaught exception, shutting down:", error);
  shutdown("uncaught exception", true);
});

/** what the boot learned of the GitLab connection, for the banner */
function gitlabAtBoot(url: string): NonNullable<Parameters<typeof startupReport>[0]["gitlab"]> {
  const token = gitlabToken?.state();
  const listing = registry.syncHealth().problems.find((p) => p.source === "gitlab");
  return {
    url,
    groups: GITLAB_GROUPS,
    token:
      token?.state === "ok"
        ? { expiresAt: token.info.expiresAt }
        : token?.state === "refused"
          ? { refused: token.reason }
          : token?.state === "unknown"
            ? { unknown: token.reason }
            : undefined,
    expiryWarning: gitlabToken?.expiryWarning(),
    unreachable: listing?.reason,
  };
}

void (async () => {
  // seed the registry from the connection source (local app key OR remote mint), and
  // ask the GitLab about its token meanwhile (its expiry is in the banner)
  if (connectionSource?.canEnumerate) {
    // a failure is the registry's ERROR line; the safety net below tries again
    await Promise.all([registry.sync().catch(() => undefined), gitlabToken?.check()]);
    // the sync may have given the static fallback repo its installation — a
    // denial cached against the not-yet-synced row must not outlive it
    access.invalidate();
    // without webhooks (or with a wrong secret) projects added and removed show up
    // within 10 minutes; a failed sync is tried again sooner (repos/registry.ts)
    registry.keepFresh();
  }
  // the token's expiry, read again once a day (a WARN line within 14 days of it)
  gitlabToken?.keepChecking();
  // tokens resolve through the synced registry — only now resume todo jobs
  todoJobs?.resume();
  const report = startupReport({
    ...startupConfiguration,
    port: PORT,
    publicUrl: PUBLIC_URL,
    hostRepo: STATIC_REPO,
    hostContentDir: HOST_CONTENT,
    hostContentInPlace: HOST_CONTENT_IN_PLACE,
    dataDir: DATA_DIR,
    repos: registry.list().map((r) => r.fullName),
    ...(GITLAB_URL ? { gitlab: gitlabAtBoot(GITLAB_URL) } : {}),
    enumeratesInstallations: Boolean(connectionSource?.canEnumerate),
    localUser: local?.user.login,
    mcp: { readOnly: MCP_READONLY, bpmnEdit: MCP_BPMN_EDIT },
  });
  for (const line of report.lines) console.log(line);
  // data of repositories no longer connected stays until an operator removes it:
  // it may hold unreleased edits, and a repository connected again picks it up
  // (domain/orphaned-data.ts; docs/on-prem/README.md, Data & backup)
  try {
    for (const line of orphanedData({
      connected: registry.list().map((r) => r.fullName),
      checkouts: workspaces.checkouts(),
      rooms: lineage.rooms(),
      workspacesDir: join(DATA_DIR, "workspaces"),
    }))
      console.log(line);
  } catch (e) {
    console.log(`the data of repositories no longer connected could not be listed: ${describeError(e)}`);
  }
  // checkouts made by an earlier boot: record where their default branch
  // stands, so "Updated X ago" has a signal before the next fetch (#213) —
  // one local git process per existing checkout, never at listing time
  for (const repo of registry.list()) await workspaces.recordDefaultBranch(repo);
})();
