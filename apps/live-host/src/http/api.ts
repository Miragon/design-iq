/**
 * The Live Host's HTTP side (companion to the Hocuspocus ws server).
 *
 * Access model (docs/multi-repo-architecture.md): LOGIN AUTHENTICATES,
 * REPOS AUTHORIZE. The IdP login only establishes who you are; whether you
 * may see/edit/release a repository is decided per (user, repo) app-side
 * against the GitHub App's installation (ADR 0001) — the connected-repo set
 * derives from its installations (RepoRegistry). ADR 0007: the IdP is the
 * one login; LIVE_AUTH=none is the declared absence of one.
 *
 *   GET  /api/config                             → auth mode, login, app install URL
 *   GET  /api/version                            → the web app build served (public; http/static.ts)
 *   GET  /auth/oidc(/callback)                   → browser OIDC login (code+PKCE) — THE login
 *        …?editor=<scheme>&editor_state=<nonce> → the SAME login landing in an editor (editor-login.ts)
 *   POST /auth/exchange                          → editor sign-in: one-time code → Me (session id as wsToken)
 *   GET  /api/me, POST /api/logout               (logout: cookie session, or the Bearer session id)
 *   POST /api/ws-ticket                          → a single-use ticket for one live join of a room (pages)
 *   PUT  /api/me/favorites/:owner/:repo          → favorite a repository (repo write required; 409 past the cap)
 *   DELETE /api/me/favorites/:owner/:repo        → un-favorite (session only — always possible)
 *   PUT  /api/me/recent/:owner/:repo             → record a visit of the repository (repo write required)
 *   GET  /api/repos                              → repo OVERVIEW (per-user permission, the caller's favorites + visits)
 *   GET  /api/repos/:owner/:repo/processes       → process list      (repo write required)
 *   POST /api/repos/:owner/:repo/processes       → create a process from the blank template (repo write required)
 *   GET  /api/repos/:owner/:repo/decisions       → decision (.dmn) list (repo write required)
 *   POST /api/repos/:owner/:repo/decisions       → create a decision from the blank template (repo write required)
 *   POST /api/repos/:owner/:repo/models          → create a model of any template-capable notation (repo write required)
 *   GET  /api/repos/:owner/:repo/folders         → folders under the processes root (repo write required)
 *   GET  /api/repos/:owner/:repo/folders?path=…  → what a rename or delete of a folder touches (repo write required)
 *   POST /api/repos/:owner/:repo/folders         → create a folder   (repo write required)
 *   PATCH /api/repos/:owner/:repo/folders        → rename a folder, everything in it along (repo write required)
 *   DELETE /api/repos/:owner/:repo/folders?path=… → delete a folder with everything in it (repo write required)
 *   POST /api/repos/:owner/:repo/move            → move models into another folder (repo write required)
 *   POST /api/repos/:owner/:repo/rename          → give a model a new id, callers follow (repo write required)
 *   POST /api/repos/:owner/:repo/duplicate       → copy a model's live content under a new id (repo write required)
 *   POST /api/repos/:owner/:repo/delete          → delete models, all or nothing (repo write required)
 *   GET  /api/repos/:owner/:repo/references      → which models point at ?path=… (repo write required)
 *   GET  /api/repos/:owner/:repo/changes         → files differing from origin (release selection pool)
 *   GET  /api/repos/:owner/:repo/conflicts       → ?path=…: main's and the workspace's version of a conflict
 *   POST /api/repos/:owner/:repo/conflicts       → resolve a conflict: keep main's or the workspace's version
 *   POST /api/repos/:owner/:repo/upstream        → take main's newer version of a file open live into its room
 *   POST /api/repos/:owner/:repo/release         → release a FILE SELECTION as one PR (repo write required)
 *   POST /api/repos/:owner/:repo/sync            → hard-reset workspace to origin/<default> (repo write required)
 *   GET  /api/repos/:owner/:repo/history         → default-branch commits of one model file (repo write required)
 *   GET  /api/repos/:owner/:repo/history/content → that file's content at a commit (repo write required)
 *   GET  /api/repos/:owner/:repo/todos           → open model-anchored todos (repo write required)
 *   POST /api/repos/:owner/:repo/todos           → create a todo in the repo's tracker (repo write required)
 *   GET  /api/repos/:owner/:repo/todo-types      → the types a todo can be filed with (repo write required)
 *   POST /api/repos/:owner/:repo/todos/:id/close → close a todo in the tracker (repo write required)
 *   GET  /api/repos/:owner/:repo/todo-jobs       → background todo moves/closes + progress (repo write required)
 *   POST /api/repos/:owner/:repo/todo-jobs/retry → run a failed todo job again (repo write required)
 *   POST /api/repos/:owner/:repo/release/:id     → release AS THE USER (repo write required)
 *   GET  /api/repos/:owner/:repo/content?path=   → current LIVE model content + baseVersion (repo write required)
 *   PUT  /api/repos/:owner/:repo/content?path=   → validate + CAS-save into the live doc (repo write required)
 *   GET  /api/repos/:owner/:repo/problems?path=  → the validator's findings of the live doc (repo write required)
 *   GET  /api/repos/:owner/:repo/image?path=     → a repository image for the Markdown view (repo write required)
 *   POST /mcp                                    → MCP endpoint (stateless Streamable HTTP; session id / OIDC JWT / none-mode principal)
 *   GET  /.well-known/oauth-protected-resource(/mcp) → RFC-9728 PRM, per resource (only when OIDC is configured)
 *   POST /webhook/github                         → installation lifecycle (HMAC-verified)
 *   GET  /setup/installed                        → post-install sync + redirect
 *   GET  /healthz, /*                            → liveness, built web app (public; http/static.ts:
 *                                                  compressed, a missing /assets/ file and /api/ route a 404)
 *
 * Releases push with the App's installation token and open the PR bot-authored
 * with the human as git author (ADR 0001) — merge rights stay at the provider
 * (CODEOWNERS/branch protection).
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type {
  AppConfig,
  ChangedFileWire,
  ConflictVersionsWire,
  ContentConflictWire,
  ContentWire,
  CreateDecisionBody,
  CreateFolderBody,
  CreateModelBody,
  CreateProcessBody,
  CreateTodoBody,
  DecisionInfo,
  DeleteFolderResult,
  DeleteModelsBody,
  DeleteModelsResult,
  DuplicateModelBody,
  DuplicateModelResult,
  EditorLoginExchangeBody,
  FavoriteWire,
  FileAtCommitWire,
  FileCommitWire,
  FolderListWire,
  FolderUsageWire,
  FolderWire,
  GitHostId,
  LogoutResult,
  Me,
  ModelInfo,
  ModelProblemsResultWire,
  ModelReferencesWire,
  MoveModelsBody,
  MoveModelsResult,
  ProcessInfo,
  PutContentRequest,
  PutContentResultWire,
  ReleaseFilesBody,
  ReleaseResult,
  RenameFolderBody,
  RenameFolderResult,
  RenameModelBody,
  RenameModelResult,
  RepoVisitWire,
  ResolveConflictBody,
  ResolveConflictResult,
  RetryTodoJobBody,
  SyncBody,
  SyncPreview,
  SyncResult,
  TakeUpstreamBody,
  TakeUpstreamResult,
  TodoJobWire,
  TodoTypeWire,
  TodoWire,
  VersionWire,
  WsTicketBody,
  WsTicketWire,
} from "@designiq/contracts/live-host";
import { AppError, bearerAuth, errorBody, readBody, redirect, securityHeaders, send } from "@designiq/http-kit";

import {
  clearCookie,
  clearEditorCookie,
  clearOauthCookie,
  clearPkceCookie,
  COOKIE,
  cookieName,
  EDITOR_COOKIE,
  editorCookie,
  OAUTH_COOKIE,
  oauthCookie,
  PKCE_COOKIE,
  pkceCookie,
  readCookie,
  type Session,
  sessionCookie,
  type SessionStore,
} from "../adapters/sqlite/sessions.ts";
import type { AgentPresence } from "../application/agent-presence.ts";
import { authorizeRepo } from "../application/authz.ts";
import { conflictVersions, resolveConflict } from "../application/conflicts.ts";
import {
  type ContentDeps,
  type DirectDoc,
  editContent,
  getContent,
  modelProblems,
  putContent,
} from "../application/content.ts";
import { addFavorite, type FavoritesStore, recordVisit, removeFavorite } from "../application/favorites.ts";
import { fileAtCommit, fileHistory } from "../application/history.ts";
import type { LoginCodeStore } from "../application/login-codes.ts";
import { listAllModels, listChanges, listDecisions, listProcesses, listRepos } from "../application/overview.ts";
import { referencesTo } from "../application/reference-impact.ts";
import type { RepoActivity } from "../application/repo-activity.ts";
import { locateRepoImage, type RepoImage } from "../application/repo-image.ts";
import { peopleOf, type RoomPresenceDeps } from "../application/room-presence.ts";
import {
  createDecision,
  createFolder,
  createNotationModel,
  createProcess,
  deleteFolder,
  deleteModels,
  duplicateModel,
  folderUsage,
  listFolders,
  moveModels,
  type PreviewRooms,
  type RenameDeps,
  renameFolder,
  renameModel,
} from "../application/scaffold.ts";
import type { StoreHealth } from "../application/store-health.ts";
import { syncDiscardPreview, syncRepo } from "../application/sync.ts";
import type { TodoJobs } from "../application/todo-jobs.ts";
import {
  closeTodoFor,
  fileTodo,
  listOpenTodos,
  listTodoTypesFor,
  todoListModel,
  todoPerson,
} from "../application/todos.ts";
import { takeUpstream } from "../application/upstream.ts";
import type { WsTicketStore } from "../application/ws-tickets.ts";
import { isCrossSite } from "../auth/none.ts";
import { describeError } from "../domain/error-detail.ts";
import { roomShaped } from "../domain/rooms.ts";
import { bounded, inRequest, requestIdOf } from "../log.ts";
import type { RepoConnectionSource } from "../ports/connection-source.ts";
import type { GitProvider } from "../ports/git-provider.ts";
import type { IssueTracker } from "../ports/issue-tracker.ts";
import { release, releaseFiles } from "../release.ts";
import type { AccessCache } from "../repos/access.ts";
import { type ConnectedRepo, REFRESH_SYNC_MS, type RepoRegistry } from "../repos/registry.ts";
import type { WorkspaceManager } from "../repos/workspaces.ts";
import { crossOriginWrite, spaPolicy } from "./browser-guard.ts";
import {
  decodeEditorCookie,
  editorReturnPage,
  editorReturnUri,
  editorSchemes,
  encodeEditorCookie,
  isWebScheme,
  parseEditorLogin,
  unlistedScheme,
} from "./editor-login.ts";
import { handleMcp } from "./mcp.ts";
import { signInRefusal, signInRefusedPage } from "./sign-in-refused.ts";
import { serveStatic, webBuild } from "./static.ts";

export interface ApiOptions {
  webDist: string;
  publicUrl: string;
  /** GitHub's web address (GITHUB_BASE_URL), served as AppConfig.githubBaseUrl:
   *  absent = the web client keeps every GitHub address a web link */
  githubBaseUrl?: string;
  /** the release backend: push URL + PR creation on installation tokens */
  github: GitProvider;
  /** the release backend of a repository's own connection (a GitLab's merge requests);
   *  undefined: `github` */
  providerFor?: (repo: ConnectedRepo) => GitProvider | undefined;
  sessions: SessionStore;
  /** a sign-out ends the open room connections of its session (application/live-grants.ts) */
  endSession?: (sessionId: string) => void;
  registry: RepoRegistry;
  workspaces: WorkspaceManager;
  /** `knowsOf` absent: a person without the write right is told a repository is not connected; `checkTime`
   *  absent: a refusal waits for nothing more (application/authz.ts refusalWait); `mayRefresh` absent: a person's
   *  Refresh drops their answers each time */
  access: Pick<AccessCache, "canWrite" | "invalidate"> &
    Partial<Pick<AccessCache, "knowsOf" | "known" | "checkTime" | "mayRefresh">>;
  /** LIVE_AUTH=none (auth/none.ts, ADR 0007): the ONE principal every request
   * resolves to, whatever credential it carries — absent = authenticated mode */
  local?: Session;
  /** repo-qualified document names of live rooms */
  liveDocs: () => string[];
  /** invalidate a room's Yjs lineage — sync-to-default drops the reset files' lineage */
  dropLineage: (room: string) => void;
  /** a room's file was rewritten out of band (sync, a conflict kept as main): its
   *  lineage takes the file in at the next open */
  lineageFollowsFile: (repo: ConnectedRepo, path: string) => void;
  /** rooms the host could not store (application/store-health.ts): a save answers 503 */
  storeHealth?: Pick<StoreHealth, "failure">;
  /** the rooms a rename, move, delete or reset retired: a REST or MCP write that reaches
   *  one answers 409 instead of a 200 for a change that went nowhere (application/content.ts) */
  migrations?: ContentDeps["migrations"];
  /** run the debounced stores of these loaded rooms now: "Load latest" lists and
   *  checks what the checkout holds, an edit of the last seconds included
   *  (application/sync.ts flushStores). Absent: nothing is flushed */
  flushStores?: (rooms: string[]) => Promise<void>;
  /** store a repository's loaded rooms now and wait for it: GET …/changes and a
   *  release read the files as the editors have them (review L17, L26) */
  flush?: (repo: ConnectedRepo) => Promise<void>;
  /** re-key a room's Yjs lineage — a moved model keeps its unreleased history */
  renameLineage: (from: string, to: string) => void;
  /** a renamed model's room migration (#208): retire a loaded room (notice
   *  its peers, close it, hand back its state) and hold the new room's loads.
   *  A moved or deleted model's room a board holds only as a preview is
   *  retired the same way (PreviewRooms), a deleted one's without a notice */
  rooms: { retire: PreviewRooms["retire"]; hold: RenameDeps["rooms"]["hold"] };
  /** write a room's lineage outright — a renamed OPEN model's final state */
  saveLineage: (room: string, state: Uint8Array) => void;
  /** provider seam for the connected-repo set: connect URL + webhook verification */
  connectionSource?: RepoConnectionSource;
  /** the host can open release pull requests (a git connection, or the test
   *  push override): /api/config says so (AppConfig.releases). Absent: as
   *  `connectionSource` says */
  releases?: boolean;
  /** issue-tracker seam (model-anchored todos) — absent when the platform has
   * no credentials to act on the tracker (the /todos routes then answer 501) */
  issues?: IssueTracker;
  /** background todo work (#208/#210): a renamed model's todos move, a
   * deleted one's close — present exactly when `issues` is */
  todoJobs?: Pick<TodoJobs, "move" | "close" | "status" | "retry" | "sourcesOf">;
  /** cell mode (ADR 0002): the control-plane origin (derived from
   * TOKEN_MINT_URL) — a cross-tenant OIDC login redirects there for re-routing */
  controlPlaneUrl?: string;
  /** cell mode: this cell's tenant — the cross-tenant redirect asks the
   * platform to rescope the IdP session to exactly this org (?org=…) */
  tenantInstallationId?: number;
  /** where the web app links the guide to connecting an AI client (LIVE_MCP_GUIDE_URL):
   *  null, nowhere. Absent: this release's guide (mcpGuideOf). /api/config names it
   *  only to a signed-in caller: the default names the release */
  mcpGuideUrl?: string | null;
  /** the git hosts connected (AppConfig.gitHosts). Absent: none named */
  gitHosts?: GitHostId[];
  /** the IdP's pre-registered OAuth client for AI clients (LIVE_MCP_CLIENT_ID,
   *  LIVE_MCP_CALLBACK_PORT): /api/config names it to a signed-in caller. Absent: none */
  mcpClient?: AppConfig["mcpClient"];
  /** deep liveness (ADR 0002): SQLite writable + disk free, 503 with status
   *  "degraded" when not `ok`. `gitConnections` (a git connection broken: the host
   *  serves and stores, its releases and syncs fail; the GitLab token's state and
   *  expiry) never touches the status, which liveness probes and the fleet upgrade
   *  read: neither a restart nor another image mends it. `websockets` (the live
   *  connections against their caps, for sizing them) neither. Both are shown only to a
   *  caller who presents `healthAuth`, never publicly */
  deepHealth?: () => Promise<{
    ok: boolean;
    checks: Record<string, unknown>;
    gitConnections?: Record<string, unknown>;
    websockets?: Record<string, unknown>;
  }>;
  /** what a signed-in person should know about the host's git connections (a GitLab
   *  whose token was refused, a connection that cannot be listed): GET /api/me says it */
  connectionNotices?: () => string[];
  /** secret unlocking the /healthz DETAIL: CELL_SECRET in cell mode (the control-plane
   * fleet poll presents it), LIVE_HEALTH_SECRET on a standalone host. Unset → the
   * detail is public (single-tenant box), its git connections' part left out. */
  healthAuth?: string;
  /** server-side handle to a live room (Hocuspocus direct connection) — the
   * content routes and MCP tools read/write the SAME docs the ws rooms edit */
  openDoc: (room: string) => Promise<DirectDoc>;
  /** the room size cap — content PUT enforces it itself (the ws-side ingest
   * guard never runs for direct connections) */
  maxDocBytes: number;
  /** the rooms' size guard, shared with the ws rooms: a write that would take a
   *  document past the cap is refused before it is made (application/content.ts) */
  docGuard?: ContentDeps["docGuard"];
  /** native OIDC bearer-JWT auth (headless clients) — absent = session-ids only.
   * The verifier throws typed AppErrors (401) on every failure; api.ts stays
   * adapter-free, the implementation is injected from server.ts (auth/oidc.ts). */
  oidc?: {
    verify: (token: string) => Promise<{
      login: string;
      name: string;
      sub: string;
      gitlabLogin?: string | null;
      gitlabId?: number | null;
      expiresAt?: number;
    }>;
    /** advertised in the RFC-9728 protected-resource metadata */
    issuer: string;
    /** OAuth scopes advertised in the PRM (scopes_supported) and the 401
     * challenge (scope=…). Absent → neither is emitted. */
    scopes?: string[];
  };
  /** interactive browser OIDC login (auth/oidc-login.ts) — code+PKCE flow whose
   * access token is validated by `oidc.verify` (requires `oidc`). Present → the
   * web client shows the SSO button ("/auth/oidc"). */
  oidcLogin?: {
    label: string;
    authorizeUrl(redirectUri: string, state: string, codeChallenge: string): Promise<string>;
    exchangeCode(code: string, redirectUri: string, codeVerifier: string): Promise<{ accessToken: string }>;
    /** RP-initiated logout (LIVE_OIDC_LOGOUT=idp): the IdP's end-session URL, back to the host after */
    endSessionUrl?(postLogoutRedirectUri: string): Promise<string | undefined>;
  };
  /** omit the write tools (create/save/release) from /mcp */
  mcpReadOnly?: boolean;
  /** register the semantic BPMN tools of ADR 0009 on /mcp (LIVE_MCP_BPMN_EDIT=1) */
  bpmnEdit?: boolean;
  /** true once a shutdown began (http/shutdown.ts): every request but a sign-out is
   *  answered 503 with Retry-After, so none starts a write while the documents flush.
   *  Absent: never */
  closing?: () => boolean;
  /** where a line a caller without a session causes goes (a bearer refused, a 4xx
   *  before any sign-in, an editor scheme nobody listed): anyone can cause as many as
   *  they like, so server.ts throttles them (review M51). Absent: console.log */
  strangerLine?: (line: string) => void;
  /** single-use ws tickets for the MCP-App widget's live Yjs connection and the web
   * app's (application/ws-tickets.ts); absent = the widget stays on bridge autosave,
   * and POST /api/ws-ticket answers 501 */
  wsTickets?: WsTicketStore;
  /** single-use sign-in codes for EDITOR logins (application/login-codes.ts,
   * http/editor-login.ts) — absent = a ?editor= login start answers 501 */
  loginCodes?: LoginCodeStore;
  /** the URI schemes an editor sign-in may return to (http/editor-login.ts editorSchemes);
   *  absent: the built-in editors' */
  editorSchemes?: ReadonlySet<string>;
  /** agent presence (application/agent-presence.ts): the MCP tools announce
   * the caller's agent in every room they touch — absent = agents stay invisible */
  presence?: Pick<AgentPresence, "touch">;
  /** who is in a room (get_presence) — the raw peers of a LOADED room */
  peersOf?: RoomPresenceDeps["peersOf"];
  /** whether a person may be in a LOADED room (room-presence.ts
   *  attendedDocument, failing closed): a move or delete retires a room
   *  nobody is in (a board's preview of the model) instead of refusing, and
   *  the overview does not count it as a live session. Absent: every loaded
   *  room refuses and counts */
  attended?: (room: string) => boolean;
  /** who may be in a LOADED room (room-presence.ts occupantsOf, per connection like
   *  `attended`): the people to name, and whether `login` is the only one, so
   *  "Use main's version" of a conflict closes the editor of the person asking and
   *  no colleague's. Absent: nobody is named, and a person in it refuses */
  occupants?: (room: string, login: string) => { people: string[]; onlyCaller: boolean };
  /** a person's favorites and recently opened repositories (#213,
   *  application/favorites.ts) — absent: the /api/me/favorites|recent routes
   *  answer 501 and the overview rows carry neither field */
  favorites?: FavoritesStore;
  /** when each repo last changed (application/repo-activity.ts) — absent:
   *  the overview rows carry no lastChangeAt */
  activity?: Pick<RepoActivity, "view">;
}

// send/redirect/readBody/securityHeaders/bearerAuth come from @designiq/http-kit —
// the shared, unit-tested primitives (one canonical impl for both backends).
// NB send() now emits compact JSON (was pretty-printed here); the e2e greps are
// whitespace-tolerant (`"key": *"value"`), verified before the switch.
// listProcesses/listRepos (the overview read-models) live in application/overview.ts —
// ApiOptions structurally satisfies their injected OverviewDeps surface.

/** a room whose latest change the host could not store (application/sync.ts unstored) */
function unstoredRoom(opts: ApiOptions): ((room: string) => boolean) | undefined {
  const health = opts.storeHealth;
  return health ? (room) => health.failure(room) !== undefined : undefined;
}

/** the person a route acts for, as a move or a refusal names them */
type Actor = { user: { login: string; name?: string | null } };

/**
 * Who has a loaded room open, for a refusal or a dialog to name them: per ws
 * connection (`occupants`, room-presence.ts occupantsOf), so a colleague whose
 * presence lapsed while her editor stayed connected (a background tab) is named
 * by her login, as the conflict route names her. The awareness states alone
 * (`peersOf`) left her out: the file was open, by nobody. Those are the
 * fallback of a host that wires no occupants; undefined: nobody is named.
 */
function peopleIn(opts: ApiOptions, login: string): ((room: string) => string[]) | undefined {
  const occupants = opts.occupants;
  if (occupants) return (room) => occupants(room, login).people;
  const peersOf = opts.peersOf;
  return peersOf ? (room) => peopleOf(peersOf(room)) : undefined;
}

/** the loaded rooms nobody is in, as a move or delete handles them
 *  (scaffold.ts PreviewRooms); undefined without a presence read, when every
 *  loaded room keeps refusing */
function previewRooms(opts: ApiOptions, actor: Actor): PreviewRooms | undefined {
  const attended = opts.attended;
  if (!attended) return undefined;
  const people = peopleIn(opts, actor.user.login);
  return {
    attended,
    retire: opts.rooms.retire,
    hold: opts.rooms.hold,
    saveLineage: opts.saveLineage,
    by: actor.user.name || actor.user.login,
    ...(people ? { people } : {}),
  };
}

/** parse a JSON request body; sends the 400/413 itself and returns undefined */
async function jsonBody<T>(req: IncomingMessage, res: ServerResponse, maxBytes?: number): Promise<T | undefined> {
  try {
    return JSON.parse((await readBody(req, { maxBytes })).toString()) as T;
  } catch (e) {
    if (e instanceof Error && e.message === "body too large") {
      send(res, 413, { error: "body too large" });
    } else {
      send(res, 400, { error: "invalid JSON body" });
    }
    return undefined;
  }
}

/** a refusal at a trust boundary, logged as a security line, unthrottled: a token of another
 *  tenant (cell mode), or of a client application LIVE_OIDC_ALLOWED_CLIENTS does not list.
 *  Both come after the signature check, so only a holder of a token the IdP signed for
 *  designIQ's audience causes one, never an anonymous caller. `code` is " <AppError code>" */
const securityRefusal = (code: string): boolean => code === " auth/wrong-tenant" || code === " auth/client-not-allowed";

/** text inside a quoted challenge parameter (RFC 6750 §3: printable ASCII without " and \\) */
const challengeText = (text: string): string => text.replace(/["\\]/g, "'").replace(/[^\x20-\x7e]/g, "-");

/** the browser-reachable auth surface that answers CORS (public metadata + /mcp) */
const CORS_PATHS = new Set([
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/mcp",
]);

/**
 * The editor sign-in's landing page holds the one-time code its editor exchanges for a
 * session (http/editor-login.ts), so no other page of this origin may reach into it: a
 * script there (one XSS) could open the editor sign-in in a popup, read the code from the
 * landing's link and exchange it with its own verifier (review of finding 1). COOP takes
 * the opener's handle on the window; no page may frame it (as every answer here), and
 * the page itself loads and runs nothing (its style and font are inline).
 */
const EDITOR_LANDING_HEADERS = {
  "cross-origin-opener-policy": "same-origin",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; " +
    "frame-ancestors 'none'",
} as const;

/** the guide to connecting an AI client as this release has it (its tag on GitHub); main's
 *  for a build without a release version */
export function mcpGuideOf(version: string | undefined): string {
  const ref = version !== undefined && /^\d+\.\d+\.\d+$/.test(version) ? `v${version}` : "main";
  return `https://github.com/Miragon/design-iq/blob/${ref}/docs/mcp-integration.md`;
}

/** how long the git host's answer whether a release's request is still open is reused */
const REQUEST_STATE_MS = 60_000;
/** the most such answers kept */
const REQUEST_STATES_MAX = 2000;

/**
 * Whether the request a release opened from `branch` is still open on the git host
 * (GitProvider.findPullRequest, with the connection's token), for the release dialog's
 * "in review" (overview.ts listChanges): undefined where it cannot be told. The answer
 * is reused for a minute: every open of the dialog lists the changes again.
 */
function requestStates(opts: ApiOptions): (repo: ConnectedRepo, branch: string) => Promise<boolean | undefined> {
  const known = new Map<string, { at: number; open: boolean }>();
  return async (repo, branch) => {
    const provider = opts.providerFor?.(repo) ?? opts.github;
    if (!provider.findPullRequest || !opts.connectionSource || repo.installationId === null) return undefined;
    const key = `${repo.fullName}\0${branch}`;
    const seen = known.get(key);
    if (seen && Date.now() - seen.at < REQUEST_STATE_MS) return seen.open;
    try {
      const token = await opts.connectionSource.cloneToken(repo.installationId);
      if (token === undefined) return undefined;
      const open = (await provider.findPullRequest(token, repo.fullName, branch)) !== undefined;
      if (known.size >= REQUEST_STATES_MAX) known.delete(known.keys().next().value as string);
      known.set(key, { at: Date.now(), open });
      return open;
    } catch (e) {
      console.log(`changes ${repo.fullName}: whether ${branch} is still open could not be asked (${describeError(e)})`);
      return undefined;
    }
  };
}

export function startApi(port: number, opts: ApiOptions): Server {
  const secure = opts.publicUrl.startsWith("https");
  const requestOpen = requestStates(opts);
  const spaCsp = spaPolicy(opts.publicUrl);

  const sessionOf = async (req: IncomingMessage): Promise<Session | undefined> => {
    // LIVE_AUTH=none: everyone is the local principal (ADR 0007) — except a
    // browser request from another site, which is nobody (auth/none.ts)
    if (opts.local) {
      return isCrossSite((n) => req.headers[n] as string | undefined, opts.publicUrl) ? undefined : opts.local;
    }
    const sid = readCookie(req.headers.cookie, cookieName(COOKIE, secure));
    const fromCookie = opts.sessions.get(sid);
    if (fromCookie) return fromCookie;
    // headless clients: Authorization: Bearer <session-id or OIDC JWT>
    const bearer = req.headers.authorization?.replace(/^Bearer /, "");
    // a JWS-shaped bearer (three dot-separated parts) is a JWT, never a session
    // id — verify it (throws a typed 401 AppError) instead of a doomed lookup.
    // The session is SYNTHETIC (never persisted): identity only, like every
    // session; per-repo authz runs app-side against the login (AccessCache).
    if (bearer && opts.oidc && bearer.split(".").length === 3) {
      const id = await opts.oidc.verify(bearer);
      return {
        id: `oidc:${id.sub}`,
        user: {
          login: id.login,
          name: id.name,
          avatarUrl: null,
          provider: "oidc",
          ...(id.gitlabLogin !== undefined ? { gitlabLogin: id.gitlabLogin } : {}),
          ...(id.gitlabId !== undefined ? { gitlabId: id.gitlabId } : {}),
        },
        createdAt: Date.now(),
        // what this bearer admits beyond the request (a widget's ws ticket) ends with it
        ...(id.expiresAt !== undefined ? { expiresAt: id.expiresAt } : {}),
      };
    }
    return opts.sessions.get(bearer);
  };

  // ── editor sign-in (http/editor-login.ts) ──────────────────────────────
  // A login START may carry ?editor=<scheme>&editor_state=<nonce>: returns the
  // flow cookie to set alongside the OAuth nonce, undefined for a plain
  // browser login, or answers the 400/501 itself and returns null.
  const editorStart = (res: ServerResponse, params: URLSearchParams): string | undefined | null => {
    const editor = parseEditorLogin(params, opts.editorSchemes);
    if (editor === undefined) return undefined;
    if (editor === null) {
      const unlisted = unlistedScheme(params, opts.editorSchemes ?? editorSchemes(undefined));
      if (unlisted !== undefined) {
        // a web scheme is never a return target, whatever LIVE_EDITOR_SCHEMES says (it
        // would hand the sign-in code to a page): the operator cannot add it either
        if (isWebScheme(unlisted)) {
          (opts.strangerLine ?? console.log)(
            `editor sign-in refused: '${unlisted}' is a web scheme, never an editor's`,
          );
          send(res, 400, {
            error:
              `an editor sign-in never returns to the web scheme '${unlisted}': it returns to an editor's own ` +
              "URI scheme (vscode, cursor and the like)",
            code: "auth/editor-scheme",
          });
          return null;
        }
        // an editor this host does not know yet: say which, so the operator can add it
        (opts.strangerLine ?? console.log)(
          `editor sign-in refused: scheme '${unlisted}' is not in the editors' list or LIVE_EDITOR_SCHEMES`,
        );
        send(res, 400, {
          error:
            `this host does not accept sign-ins from the editor scheme '${unlisted}': ` +
            "ask the operator to add it to LIVE_EDITOR_SCHEMES",
          code: "auth/editor-scheme",
        });
        return null;
      }
      send(res, 400, { error: "invalid editor sign-in parameters" });
      return null;
    }
    if (!opts.loginCodes) {
      send(res, 501, { error: "editor sign-in is not available on this host" });
      return null;
    }
    return editorCookie(encodeEditorCookie(editor), secure);
  };
  // The login LANDING, shared by every callback: an editor flow gets the
  // one-time-code page and NO session cookie (its session stays separate from
  // any web session); a browser flow the cookie + redirect home.
  const finishLogin = (req: IncomingMessage, res: ServerResponse, session: Session, clearFlow: string[]): void => {
    const editor = decodeEditorCookie(
      readCookie(req.headers.cookie, cookieName(EDITOR_COOKIE, secure)),
      opts.editorSchemes,
    );
    if (editor && opts.loginCodes) {
      const code = opts.loginCodes.issue(session.id, editor.challenge);
      return send(res, 200, editorReturnPage(editorReturnUri(editor, code), session.user.login), {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": [...clearFlow, clearEditorCookie(secure)],
        ...EDITOR_LANDING_HEADERS,
      });
    }
    return redirect(res, "/", { "set-cookie": [sessionCookie(session.id, secure), ...clearFlow] });
  };

  /** the IdP's callback of a browser sign-in: the session, or a typed refusal it throws */
  const oidcCallback = async (
    oidcLogin: NonNullable<ApiOptions["oidcLogin"]>,
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    clearFlow: string[],
  ): Promise<void> => {
    if (
      !opts.sessions.verifyState(
        url.searchParams.get("state"),
        "oidc",
        readCookie(req.headers.cookie, cookieName(OAUTH_COOKIE, secure)),
      )
    ) {
      throw new AppError(
        "auth/invalid-state",
        "this sign-in is no longer valid: it was finished already, it is older than ten minutes, or it was " +
          "started in another browser",
        { status: 400, expose: true },
      );
    }
    const denied = url.searchParams.get("error");
    if (denied) {
      throw new AppError("auth/idp-refused", `the identity provider refused the sign-in (${bounded(denied, 100)})`, {
        status: 401,
        expose: true,
      });
    }
    const code = url.searchParams.get("code");
    const verifier = readCookie(req.headers.cookie, cookieName(PKCE_COOKIE, secure));
    if (!code || !verifier) {
      throw new AppError("auth/missing-code", "the identity provider sent no sign-in code back", {
        status: 400,
        expose: true,
      });
    }
    const { accessToken } = await oidcLogin.exchangeCode(code, `${opts.publicUrl}/auth/oidc/callback`, verifier);
    // fail closed: signature, issuer, audience, login claim, and in cell
    // mode the tenant gate. A token for ANOTHER tenant is not an error page
    // but a routing problem: the platform's login re-routes to the right cell.
    let id: { login: string; name: string; sub: string; gitlabLogin?: string | null; gitlabId?: number | null };
    try {
      if (!opts.oidc) {
        throw new AppError("auth/not-configured", "the sign-in is not set up completely on this Live Host", {
          status: 503,
          expose: true,
        });
      }
      id = await opts.oidc.verify(accessToken);
    } catch (e) {
      if (e instanceof AppError && e.code === "auth/wrong-tenant" && opts.controlPlaneUrl) {
        // the session is scoped to ANOTHER tenant's org: ask the platform
        // to rescope it to THIS one (silent with a live IdP session), so a
        // cross-workspace bookmark self-heals instead of dead-ending
        const org = opts.tenantInstallationId !== undefined ? `?org=${opts.tenantInstallationId}` : "";
        return redirect(res, `${opts.controlPlaneUrl}/login${org}`, { "set-cookie": clearFlow });
      }
      throw e;
    }
    const session = opts.sessions.create({
      login: id.login,
      name: id.name,
      avatarUrl: null,
      provider: "oidc",
      ...(id.gitlabLogin !== undefined ? { gitlabLogin: id.gitlabLogin } : {}),
      ...(id.gitlabId !== undefined ? { gitlabId: id.gitlabId } : {}),
    });
    // with LIVE_OIDC_GITLAB_ID_CLAIM, which GitLab user the sign-in is (the first sign-in's check)
    console.log(
      `oidc login: @${id.login}${
        id.gitlabId === undefined
          ? ""
          : id.gitlabId === null
            ? ", no GitLab user id in the token: no GitLab project"
            : `, GitLab user ${id.gitlabId}`
      }`,
    );
    return finishLogin(req, res, session, clearFlow);
  };

  /** a browser sign-in the callback refused: logged like any refusal, answered with a page */
  const refuseSignIn = (req: IncomingMessage, res: ServerResponse, url: URL, e: unknown, clearFlow: string[]) => {
    const refusal = signInRefusal(e);
    const code = e instanceof AppError ? ` ${e.code}` : "";
    const line = `${refusal.status}${code} on ${req.method} ${url.pathname}: ${describeError(e)}`;
    if (refusal.status >= 500) console.error(line);
    else if (securityRefusal(code)) console.warn(`security: ${line}`);
    // anyone can open the callback as often as they like: throttled like every stranger's refusal
    else (opts.strangerLine ?? console.log)(bounded(line, 1000));
    const editor = decodeEditorCookie(
      readCookie(req.headers.cookie, cookieName(EDITOR_COOKIE, secure)),
      opts.editorSchemes,
    );
    const requestId = String(res.getHeader("x-request-id") ?? "");
    return send(res, refusal.status, signInRefusedPage(refusal, requestId, editor !== undefined), {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": clearFlow,
    });
  };

  // RFC 9728: 401s advertise where the protected-resource metadata lives, so
  // MCP clients can discover the IdP and run their OAuth flow unattended. The
  // metadata URL is resource-specific (§3.3): /mcp has its OWN document whose
  // `resource` carries the /mcp path (claude.ai matches it exactly, incl. the
  // path component), so a /mcp 401 must point there — not at the root document.
  const prmPath = (pathname: string): string =>
    pathname === "/mcp" || pathname.startsWith("/mcp/")
      ? "/.well-known/oauth-protected-resource/mcp"
      : "/.well-known/oauth-protected-resource";
  // `refused`: the token the request presented and why it was refused. RFC 6750 §3.1:
  // such a challenge carries error="invalid_token" and the reason, so an MCP client can
  // tell a token it must replace from a request that had none (§3: then no error)
  const challenge = (pathname: string, refused?: AppError): Record<string, string> => {
    if (!opts.oidc) return {};
    let v = `Bearer resource_metadata="${opts.publicUrl}${prmPath(pathname)}"`;
    // the challenge scope is authoritative for the client (SEP-835); emit it
    // only when configured, else clients request an empty scope
    if (opts.oidc.scopes?.length) v += `, scope="${opts.oidc.scopes.join(" ")}"`;
    if (refused) v += `, error="invalid_token", error_description="${challengeText(refused.message)}"`;
    return { "www-authenticate": v };
  };
  /** no session: a request without credentials is not logged in; one whose bearer is
   *  neither a JWT nor a session id (garbage, a session that ended) presented an invalid token */
  const unauthorized = (req: IncomingMessage, res: ServerResponse, pathname: string): void => {
    if (!req.headers.authorization) return send(res, 401, { error: "not logged in" }, challenge(pathname));
    const refused = new AppError("auth/invalid-token", "invalid bearer token", { status: 401, expose: true });
    return send(res, 401, { error: refused.message, code: refused.code }, challenge(pathname, refused));
  };

  /** RFC 9728 metadata body for one resource identifier (guard `opts.oidc` at the call). */
  const prm = (resource: string): Record<string, unknown> => ({
    resource,
    authorization_servers: [opts.oidc!.issuer],
    bearer_methods_supported: ["header"],
    resource_name: "designIQ Live Host",
    ...(opts.oidc!.scopes?.length ? { scopes_supported: opts.oidc!.scopes } : {}),
  });

  /** the create routes' shared body gate (undefined = the 400 was already sent) */
  const parseCreateBody = (
    res: ServerResponse,
    body: CreateProcessBody | CreateDecisionBody | undefined,
  ): { name: string; folder?: string } | undefined => {
    if (body === undefined) return undefined;
    if (typeof body?.name !== "string" || body.name.trim().length === 0) {
      send(res, 400, { error: "name must be a non-empty string" });
      return undefined;
    }
    if (body.folder !== undefined && typeof body.folder !== "string") {
      send(res, 400, { error: "folder must be a string" });
      return undefined;
    }
    return { name: body.name, folder: body.folder };
  };

  /** resolve + authorize a repo route segment (the shared application-layer
   *  gate); sends the error response itself — NOT via the catch-all, which
   *  would log every ordinary 403 as a 500 and re-run sessionOf */
  const repoOf = async (
    res: ServerResponse,
    session: Session,
    fullName: string,
  ): Promise<ConnectedRepo | undefined> => {
    try {
      return await authorizeRepo(opts, session, fullName);
    } catch (e) {
      // what nobody worded for a caller goes to the catch-all: a 500 with the request id
      if (!(e instanceof AppError)) throw e;
      // the code too (repo/not-connected, repo/no-write-access): a client words the page by it
      send(res, e.status, { error: e.message, code: e.code });
      return undefined;
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", opts.publicUrl);
    try {
      // baseline security headers on EVERY response (API, redirects, static web app)
      securityHeaders(res, { secure });

      // the host is shutting down: what still arrives on an open connection is sent on
      // to the next host by the client's retry, and starts no write here meanwhile. A
      // sign-out still goes through: it deletes one session row (live.db stays open
      // until every connection is gone) and ends that session's rooms, and a person who
      // signs out at a shared computer during a restart must not stay signed in
      if (opts.closing?.() && !(url.pathname === "/api/logout" && req.method === "POST")) {
        return send(
          res,
          503,
          { error: "the Live Host is restarting, try again in a moment", code: "host/restarting" },
          { "retry-after": "5", connection: "close" },
        );
      }

      // a write in the signed-in person's name from a page of another origin (http/browser-guard.ts)
      if (
        crossOriginWrite(req, opts.publicUrl, readCookie(req.headers.cookie, cookieName(COOKIE, secure)) !== undefined)
      ) {
        return send(res, 403, {
          error: "refused: a write with this host's sign-in must come from its own pages",
          code: "auth/cross-origin",
        });
      }

      // CORS for the browser-reachable auth surface: the public PRM documents and
      // /mcp. Origin "*" but NEVER credentials — so a browser never sends cookies
      // cross-origin (the cookie-session path stays same-origin only), and a
      // cross-origin MCP client must authenticate with a Bearer token. setHeader
      // (not writeHead) so the route's own writeHead merges on top.
      if (CORS_PATHS.has(url.pathname)) {
        res.setHeader("access-control-allow-origin", "*");
        // without this the 401's challenge is invisible to a browser client —
        // www-authenticate is not in the CORS-safelisted response headers
        res.setHeader("access-control-expose-headers", "www-authenticate");
        res.setHeader("vary", "origin");
        if (req.method === "OPTIONS") {
          res.writeHead(204, {
            "access-control-allow-methods": "GET, POST, OPTIONS",
            "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
            "access-control-max-age": "600",
          });
          return res.end();
        }
      }

      if (url.pathname === "/healthz") {
        // static ok unless a deep check is wired; a degraded cell (SQLite
        // unwritable, disk full) must fail the Fly health check, not green-light
        if (!opts.deepHealth) return send(res, 200, "ok");
        const h = await opts.deepHealth();
        const status = h.ok ? "ok" : "degraded";
        // the detail (tenant id, liveDocs, disk) is operator-only behind a secret: a
        // public probe (and the Fly health check) gets status + the 200/503 code. The
        // control-plane fleet poll presents the cell secret to read the detail.
        const authed = !opts.healthAuth || bearerAuth(req, opts.healthAuth);
        // the git connections' part (a token's expiry, an internal address in a reason)
        // and the live connections' counts only for the secret's holder, never in a
        // public detail
        const operator =
          opts.healthAuth && authed
            ? { ...h.gitConnections, ...(h.websockets ? { websockets: h.websockets } : {}) }
            : undefined;
        return send(res, h.ok ? 200 : 503, authed ? { status, ...h.checks, ...operator } : { status });
      }

      // RFC 9728 protected-resource metadata (public) — MCP clients resolve the
      // IdP from here after a 401's WWW-Authenticate challenge. Only exists when
      // OIDC is configured; a session-only deployment has nothing to advertise.
      if (opts.oidc && url.pathname === "/.well-known/oauth-protected-resource") {
        return send(res, 200, prm(opts.publicUrl));
      }
      // RFC 9728 §3.3: the /mcp resource has its OWN metadata, whose `resource`
      // carries the /mcp path — clients that match the resource URL exactly
      // (claude.ai) read this one, discovered from the /mcp 401 challenge.
      if (opts.oidc && url.pathname === "/.well-known/oauth-protected-resource/mcp") {
        return send(res, 200, prm(`${opts.publicUrl}/mcp`));
      }

      // ── installation lifecycle ───────────────────────────────────────
      // GitHub redirects here after (re)installation of the central app.
      // requestSync() coalesces (single-flight + 10s min interval), so an
      // anonymous flood of this endpoint can't amplify into GitHub API calls.
      // pre-0007 GitHub Apps still carry the retired login's callback URL and
      // "request user authorization during installation": GitHub then sends
      // installers here with the setup parameters — land them like a post-install
      // (never exchanging the code, never minting a session); anything else at
      // this URL is told where the login went
      if (url.pathname === "/auth/github/callback") {
        if (url.searchParams.has("installation_id") || url.searchParams.has("setup_action")) {
          return redirect(res, "/setup/installed");
        }
        return send(res, 410, {
          error: "the GitHub login was retired (ADR 0007) — sign in at the identity provider: /auth/oidc",
        });
      }
      if (url.pathname === "/setup/installed") {
        // anyone can call this page: the permission cache is emptied only when the
        // sync changed which repositories are connected, or every call would send
        // every person's next access check to the provider again (review M54)
        const connected = (): string =>
          JSON.stringify(opts.registry.list().map((r) => [r.fullName, r.installationId, r.suspended]));
        const before = connected();
        await opts.registry.requestSync().catch((e) => console.log(`post-install sync failed: ${describeError(e)}`));
        if (connected() !== before) opts.access.invalidate();
        // ?connected=1 makes the overview force a fresh sync via the session-
        // gated refresh path (guarantees the just-added repo shows even if this
        // anonymous, coalesced sync was skipped)
        return redirect(res, "/?connected=1");
      }
      if ((url.pathname === "/webhook/github" || url.pathname === "/webhook/gitlab") && req.method === "POST") {
        const body = await readBody(req);
        // verification is the connection source's job (GitHub: HMAC signature;
        // GitLab: X-Gitlab-Token; a composed source asks each). FAIL CLOSED:
        // unverifiable = refused, unauthenticated POSTs never drive syncs.
        const verdict = opts.connectionSource?.verifyWebhook(req.headers, body);
        if (!verdict) return send(res, 503, { error: "webhook not configured" });
        if (!verdict.authentic) {
          // a wrong secret on the git host's side shows up here, not only in its delivery log
          // (anyone can send these: the throttled stranger lines)
          (opts.strangerLine ?? console.log)(
            `webhook refused on ${url.pathname}: ${bounded(verdict.refusal ?? "invalid signature", 300)}`,
          );
          return send(res, 401, { error: "invalid signature" });
        }
        if (verdict.membershipChanged) {
          // authentic: an event the coalescing window would swallow gets a sync after it
          opts.registry
            .requestSync(false, true)
            .then(() => opts.access.invalidate())
            .catch((e) => console.log(`webhook sync failed: ${describeError(e)}`));
        }
        return send(res, 202, { ok: true });
      }

      // ── browser OIDC login (auth/oidc-login.ts): code + PKCE against the
      // configured IdP; the access token is verified by the SAME resource-server
      // verifier as MCP bearers (issuer/audience/login claim/tenant gate — one
      // identity contract, two entrances). The session is identity-only
      // (ADR 0001); per-repo authorization runs app-side as everywhere.
      if (opts.oidcLogin && url.pathname === "/auth/oidc") {
        const editor = editorStart(res, url.searchParams);
        if (editor === null) return;
        const redirectUri = `${opts.publicUrl}/auth/oidc/callback`;
        // browser-bound state (login-CSRF/fixation) + PKCE verifier, both riding
        // in short-lived HttpOnly cookies
        const { state, nonce } = opts.sessions.issueState("oidc");
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        return redirect(res, await opts.oidcLogin.authorizeUrl(redirectUri, state, challenge), {
          "set-cookie": [oauthCookie(nonce, secure), pkceCookie(verifier, secure), ...(editor ? [editor] : [])],
        });
      }
      if (opts.oidcLogin && url.pathname === "/auth/oidc/callback") {
        const clearFlow = [clearOauthCookie(secure), clearPkceCookie(secure), clearEditorCookie(secure)];
        try {
          return await oidcCallback(opts.oidcLogin, req, res, url, clearFlow);
        } catch (e) {
          // a person in a browser reads this: a page with the reason and a way back,
          // never the REST error JSON (finding 26)
          return refuseSignIn(req, res, url, e, clearFlow);
        }
      }
      // the IdP is the only browser login (ADR 0007): unconfigured, its routes
      // are a 404 — never the SPA fallthrough
      if (url.pathname === "/auth/oidc" || url.pathname === "/auth/oidc/callback") {
        return send(res, 404, { error: "browser login not configured" });
      }

      // ── editor sign-in, step 3: the one-time code becomes the session ───
      if (url.pathname === "/auth/exchange" && req.method === "POST") {
        if (!opts.loginCodes) return send(res, 501, { error: "editor sign-in is not available on this host" });
        const body = await jsonBody<EditorLoginExchangeBody>(req, res, 4096);
        if (!body) return;
        const session =
          typeof body.code === "string"
            ? opts.sessions.get(
                opts.loginCodes.redeem(body.code, typeof body.verifier === "string" ? body.verifier : undefined),
              )
            : undefined;
        if (!session) return send(res, 401, { error: "invalid, used or expired sign-in code" });
        console.log(`editor sign-in: @${session.user.login}`);
        return send(res, 200, { user: session.user, wsToken: session.id } satisfies Me);
      }

      // ── session-facing API ───────────────────────────────────────────
      // the web app build this host serves (http/static.ts): a tab of another one
      // offers a reload. Public, like the page that names the same file
      if (url.pathname === "/api/version") {
        return send(res, 200, { web: webBuild(opts.webDist) ?? null } satisfies VersionWire);
      }
      if (url.pathname === "/api/config") {
        // the AI client guide names this release (mcpGuideOf): only a signed-in caller,
        // the only one shown the link, gets it, so a stranger learns no version here
        const signedIn = (await sessionOf(req).catch(() => undefined)) !== undefined;
        return send(res, 200, {
          // the IdP login when configured — the web client renders it generically
          // as a "/auth/<id>" button (empty in none mode: nothing to sign in to)
          providers: opts.oidcLogin ? [{ id: "oidc", label: opts.oidcLogin.label }] : [],
          // ADR 0007: "none" tells the clients there is nothing to sign in to
          auth: opts.local ? "none" : "oidc",
          installUrl: opts.connectionSource?.connectUrl() ?? null,
          // publicUrl, not the request Host — the URL must work from OUTSIDE
          // (an AI client on another machine), and behind a proxy the Host
          // header is the internal address
          mcpUrl: `${opts.publicUrl}/mcp`,
          githubBaseUrl: opts.githubBaseUrl,
          // what an evaluation host without a git connection cannot do: the web
          // client says so before the action instead of failing after it
          releases: opts.releases ?? Boolean(opts.connectionSource),
          todos: Boolean(opts.issues),
          // a cell is the vendor's hosted service: only there does the header name it.
          // An installation of its own sends its people to no other site
          hosted: opts.tenantInstallationId !== undefined,
          ...(signedIn
            ? { mcpGuideUrl: opts.mcpGuideUrl === undefined ? mcpGuideOf(undefined) : opts.mcpGuideUrl }
            : {}),
          // the client id an AI client signs in with (finding 21): the dialog's command
          // works against an IdP without dynamic registration (Keycloak, Entra ID behind it)
          ...(signedIn && opts.mcpClient && !opts.local ? { mcpClient: opts.mcpClient } : {}),
          gitHosts: opts.gitHosts ?? [],
        } satisfies AppConfig);
      }
      if (url.pathname === "/api/me") {
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        // the session id only to a caller that holds it already (an editor's or a
        // headless client's bearer), never to a cookie: page script never holds the
        // credential the HttpOnly cookie keeps from it, and a page's live connection
        // signs in with a ticket (POST /api/ws-ticket, finding 1). NB for an OIDC-JWT
        // session wsToken is the synthetic id, NOT a usable ws token
        const fromCookie = readCookie(req.headers.cookie, cookieName(COOKIE, secure)) === session.id;
        const notices = opts.connectionNotices?.() ?? [];
        return send(res, 200, {
          user: session.user,
          ...(fromCookie ? {} : { wsToken: session.id }),
          ...(notices.length > 0 ? { notices } : {}),
        } satisfies Me);
      }
      // a page's live connection signs in to one room with a single-use ticket, asked
      // for with its cookie at each sign-in (application/ws-tickets.ts): no REST bearer,
      // a minute long, and the join checks the write right as for the session itself
      if (url.pathname === "/api/ws-ticket") {
        if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        if (!opts.wsTickets) return send(res, 501, { error: "live tickets are not available on this host" });
        const body = await jsonBody<WsTicketBody>(req, res, 4096);
        if (!body) return;
        // a room's shape, not more: whether its repository is connected is the join's to
        // say, alike for every name (finding 17)
        if (typeof body.room !== "string" || !roomShaped(body.room)) {
          return send(res, 400, { error: "room must be <repository>/<path of a model>" });
        }
        const ticket = opts.wsTickets.issue(session.user, body.room, session, { checked: false });
        return send(res, 200, { ticket } satisfies WsTicketWire);
      }
      if (url.pathname === "/api/logout" && req.method === "POST") {
        // the cookie session — or, for an editor / headless client, the Bearer
        // session id (a JWT bearer or the local principal names no row: a no-op delete)
        const fromCookie = readCookie(req.headers.cookie, cookieName(COOKIE, secure));
        const sid = fromCookie ?? req.headers.authorization?.replace(/^Bearer /, "");
        if (sid) {
          opts.sessions.delete(sid);
          // its open rooms end too: a tab left open writes nothing more under this name
          opts.endSession?.(sid);
        }
        // a browser's sign-out ends the IdP's session too where the host is told to
        // (LIVE_OIDC_LOGOUT=idp): the web client goes there, then back to the start page
        const redirect = fromCookie ? await opts.oidcLogin?.endSessionUrl?.(`${opts.publicUrl}/`) : undefined;
        return send(res, 200, { ok: true, ...(redirect ? { redirect } : {}) } satisfies LogoutResult, {
          "set-cookie": clearCookie(secure),
          // a sign-out during a shutdown: its connection ends with the answer, so the
          // host does not wait for its keep-alive timeout to exit
          ...(opts.closing?.() ? { connection: "close" } : {}),
        });
      }

      // a person's own view of the repository list (#213, application/favorites.ts).
      // GREEDY like the repo routes — a GitLab fullName has more than two
      // segments; /api/me itself is matched exactly above. PUT/DELETE rather
      // than POST as defence in depth: cross-origin they need a CORS preflight,
      // and only CORS_PATHS answer one. JSON 200, never 204 (api<T>() parses).
      const meRoute = url.pathname.match(/^\/api\/me\/(favorites|recent)\/(.+)$/);
      if (meRoute) {
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        if (!opts.favorites) return send(res, 501, { error: "favorites are not available on this host" });
        const deps = { ...opts, favorites: opts.favorites };
        const fullName = meRoute[2] ?? "";
        try {
          if (meRoute[1] === "favorites") {
            if (req.method === "PUT") {
              const out = await addFavorite(deps, session, fullName);
              console.log(`favorite added by @${session.user.login}: ${out.fullName}`);
              return send(res, 200, out satisfies FavoriteWire);
            }
            if (req.method === "DELETE") {
              return send(res, 200, removeFavorite(deps, session, fullName) satisfies FavoriteWire);
            }
            return send(res, 405, { error: "method not allowed" });
          }
          if (req.method !== "PUT") return send(res, 405, { error: "method not allowed" });
          return send(res, 200, (await recordVisit(deps, session, fullName)) satisfies RepoVisitWire);
        } catch (e) {
          // the ordinary 404/403/409 answer here, like repoOf — the catch-all
          // would log each as a 500
          if (!(e instanceof AppError)) throw e;
          const { status, body } = errorBody(e, { authenticated: true });
          return send(res, status, body);
        }
      }

      // repo OVERVIEW
      if (url.pathname === "/api/repos") {
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        // session-gated explicit refresh: each one made the overview ask the git host
        // about every connected repository again, and listed every connection again, so
        // a Refresh in a loop used up the installation's quota for everyone
        if (url.searchParams.has("refresh")) {
          // a real sync so a repo just added on GitHub appears now, unless one ran within
          // the last minute (any person may ask for one, and each lists every connection).
          // A repository it adds has no answer yet: the overview asks about it at once
          await opts.registry
            .requestSync(false, false, REFRESH_SYNC_MS)
            .catch((e) => console.log(`refresh sync failed: ${describeError(e)}`));
          // re-check THIS person's permissions only (every session of theirs shares
          // them), at most once per 5 minutes (repos/access.ts mayRefresh): within them
          // every answer of theirs is younger than their last Refresh. Everyone else's
          // cached answers stay warm (webhooks still invalidate globally, #212)
          if (opts.access.mayRefresh?.(session) ?? true) opts.access.invalidate(session);
        }
        // each row names its git host: the web client words a release in its terms
        const gitHostOf = (repo: ConnectedRepo): string => (opts.providerFor?.(repo) ?? opts.github).id;
        return send(res, 200, await listRepos({ ...opts, gitHostOf }, session));
      }

      // repo-scoped: processes + history (+ /content) + todos (+ close) + release.
      // The repo segment is GREEDY (multi-segment) — GitLab projects live in
      // subgroups, so "owner/name" must not be baked into the route shape. The
      // registry decides what a repo is.
      // Group 3 = todo id (tracker-native, opaque: GitHub numbers, Jira "PROJ-123"),
      // group 4 = release process id.
      // `content` (the LIVE model content) is the LAST alternative with a
      // lookbehind: without it the greedy repo group backtracks and captures
      // ".../history" as the repo so "history/content" would match as bare
      // "content". A repo literally NAMED "<owner>/history" therefore cannot
      // address /content over REST (the URL is claimed by history/content) —
      // accepted keyword-collision edge; MCP tools and ws rooms are unaffected.
      // `image` and `problems` are guarded the same way against
      // "release/<id>": a process named "image" or "problems" keeps its
      // release route, so a repo literally named "<owner>/release" cannot
      // address /image or /problems over REST.
      const repoRoute = url.pathname.match(
        /^\/api\/repos\/(.+)\/(processes|decisions|models|folders|move|rename|duplicate|delete|references|changes|conflicts|upstream|sync|history(?:\/content)?|todos(?:\/([0-9A-Za-z-]+)\/close)?|todo-jobs(?:\/retry)?|todo-types|release(?:\/([^/]+))?|(?<!\/release\/)image|(?<!\/history\/)content|(?<!\/release\/)problems)$/,
      );
      if (repoRoute) {
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        const repo = await repoOf(res, session, repoRoute[1] ?? "");
        if (!repo) return;
        if (repoRoute[2] === "processes") {
          const workspace = await opts.workspaces.ensure(repo);
          if (req.method === "POST") {
            const body = parseCreateBody(res, await jsonBody<CreateProcessBody>(req, res));
            if (body === undefined) return;
            const created = await createProcess(repo, workspace, body);
            console.log(`process created in ${repo.fullName} by @${session.user.login}: ${created.bpmn}`);
            return send(res, 201, created satisfies ProcessInfo);
          }
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          return send(res, 200, await listProcesses(opts, repo, workspace));
        }
        if (repoRoute[2] === "decisions") {
          const workspace = await opts.workspaces.ensure(repo);
          if (req.method === "POST") {
            const body = parseCreateBody(res, await jsonBody<CreateDecisionBody>(req, res));
            if (body === undefined) return;
            const created = await createDecision(repo, workspace, body);
            console.log(`decision created in ${repo.fullName} by @${session.user.login}: ${created.path}`);
            return send(res, 201, created satisfies DecisionInfo);
          }
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          return send(res, 200, await listDecisions(opts, repo, workspace));
        }
        // every model file of ANY registered notation — the registry-wide
        // superset of /processes and /decisions. POST creates a model of any
        // TEMPLATE-capable notation (#139); bpmn/dmn keep their typed routes
        // (richer wire rows), everything else goes through here.
        if (repoRoute[2] === "models") {
          const workspace = await opts.workspaces.ensure(repo);
          if (req.method === "POST") {
            const body = await jsonBody<CreateModelBody>(req, res);
            if (body === undefined) return;
            if (typeof body?.notation !== "string" || body.notation.length === 0) {
              return send(res, 400, { error: "notation must be a non-empty string" });
            }
            if (typeof body?.name !== "string" || body.name.trim().length === 0) {
              return send(res, 400, { error: "name must be a non-empty string" });
            }
            if (body.folder !== undefined && typeof body.folder !== "string") {
              return send(res, 400, { error: "folder must be a string" });
            }
            const created = await createNotationModel(repo, workspace, body);
            console.log(
              `model created in ${repo.fullName} by @${session.user.login}: ${created.path} (${created.notation})`,
            );
            return send(res, 201, created satisfies ModelInfo);
          }
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          return send(res, 200, await listAllModels(opts, repo, workspace));
        }
        if (repoRoute[2] === "folders") {
          const workspace = await opts.workspaces.ensure(repo);
          if (req.method === "POST") {
            const body = await jsonBody<CreateFolderBody>(req, res);
            if (body === undefined) return;
            if (typeof body?.path !== "string" || body.path.trim().length === 0) {
              return send(res, 400, { error: "path must be a non-empty string" });
            }
            const path = await createFolder(repo, workspace, body.path);
            console.log(`folder created in ${repo.fullName} by @${session.user.login}: ${path}/`);
            return send(res, 201, { path } satisfies FolderWire);
          }
          // rename a folder, everything in it along (the boards that show a model
          // in it follow); 409 while a person has a file in it open live
          if (req.method === "PATCH") {
            const body = await jsonBody<RenameFolderBody>(req, res);
            if (body === undefined) return;
            if (typeof body?.path !== "string" || body.path.trim().length === 0) {
              return send(res, 400, { error: "path must be a non-empty string" });
            }
            if (typeof body.name !== "string" || body.name.trim().length === 0) {
              return send(res, 400, { error: "name must be a non-empty string" });
            }
            const result = await renameFolder(repo, workspace, body, {
              ...opts,
              recordRenames: (pairs) => opts.workspaces.recordRenames(repo, pairs),
              editContent: (path, edit) => editContent(opts, repo, path, edit),
              previews: previewRooms(opts, session),
              serial: (op) => opts.workspaces.withRepo(repo, () => op()),
            });
            console.log(`folder renamed in ${repo.fullName} by @${session.user.login}: ${body.path} → ${result.path}`);
            return send(res, 200, result satisfies RenameFolderResult);
          }
          // delete a folder with everything in it; 409 while a person has a file in it open live
          if (req.method === "DELETE") {
            const path = url.searchParams.get("path") ?? "";
            if (path.trim().length === 0) return send(res, 400, { error: "missing ?path=<folder>" });
            const closeTodos = url.searchParams.get("closeTodos");
            if (closeTodos !== null && closeTodos !== "true" && closeTodos !== "false") {
              return send(res, 400, { error: "closeTodos must be true or false" });
            }
            // the note each close leaves names the person as the repository's git host knows
            // them, read only when todos are closed (a GitLab may have to be asked)
            const by = closeTodos === "true" ? await todoPerson(opts, session, repo) : "";
            const result = await deleteFolder(
              repo,
              workspace,
              { path, closeTodos: closeTodos === "true" },
              {
                ...opts,
                previews: previewRooms(opts, session),
                todos: opts.todoJobs && { close: (from) => opts.todoJobs!.close(repo.fullName, from, by) },
                // closed once the deletion is on the default branch, as a model's delete
                closeTodosOnMerge:
                  opts.todoJobs && !opts.workspaces.isHostRepo(repo.fullName)
                    ? (closes) =>
                        opts.workspaces.recordTodoCloses(
                          repo,
                          closes.map((c) => ({ ...c, by })),
                        )
                    : undefined,
                serial: (op) => opts.workspaces.withRepo(repo, () => op()),
              },
            );
            for (const file of result.deleted) {
              console.log(`deleted in ${repo.fullName} by @${session.user.login}: ${file}`);
            }
            return send(res, 200, result satisfies DeleteFolderResult);
          }
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          // one folder: the files a rename moves and a delete removes, and the boards outside it that show one
          const folder = url.searchParams.get("path");
          if (folder !== null) {
            if (folder.trim().length === 0) return send(res, 400, { error: "path must be a non-empty string" });
            // who has a file in it open: a rename or a delete waits for them, the dialog names them
            const people = peopleIn(opts, session.user.login);
            const attended = opts.attended;
            const openBy =
              people && attended
                ? (room: string) => (opts.liveDocs().includes(room) && attended(room) ? people(room) : undefined)
                : undefined;
            return send(res, 200, (await folderUsage(repo, workspace, folder, openBy)) satisfies FolderUsageWire);
          }
          return send(res, 200, (await listFolders(workspace)) satisfies FolderListWire);
        }
        // move model files into another folder (#182) — a workspace write like
        // the creates; 409 while a person has a moved file open in a live
        // session (a board's preview of it moves along); the boards that show
        // a moved model follow its new path
        if (repoRoute[2] === "move") {
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<MoveModelsBody>(req, res);
          if (body === undefined) return;
          if (!Array.isArray(body?.paths) || !body.paths.every((p) => typeof p === "string")) {
            return send(res, 400, { error: "paths must be an array of strings" });
          }
          if (typeof body.folder !== "string") return send(res, 400, { error: "folder must be a string" });
          const workspace = await opts.workspaces.ensure(repo);
          const result = await moveModels(repo, workspace, body, {
            ...opts,
            recordRenames: (pairs) => opts.workspaces.recordRenames(repo, pairs),
            editContent: (path, edit) => editContent(opts, repo, path, edit),
            previews: previewRooms(opts, session),
            serial: (op) => opts.workspaces.withRepo(repo, () => op()),
          });
          for (const m of result.moved) {
            console.log(`moved in ${repo.fullName} by @${session.user.login}: ${m.from} → ${m.to}`);
          }
          return send(res, 200, result satisfies MoveModelsResult);
        }
        // rename a model (#208) — the file (= id) moves, callers follow; an
        // OPEN model's room migrates and its editors continue on the new path
        if (repoRoute[2] === "rename") {
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<RenameModelBody>(req, res);
          if (body === undefined) return;
          if (typeof body?.path !== "string" || body.path.length === 0) {
            return send(res, 400, { error: "path must be a non-empty string" });
          }
          if (typeof body.name !== "string" || body.name.trim().length === 0) {
            return send(res, 400, { error: "name must be a non-empty string" });
          }
          const workspace = await opts.workspaces.ensure(repo);
          const result = await renameModel(repo, workspace, body, session.user.name || session.user.login, {
            liveDocs: opts.liveDocs,
            rooms: opts.rooms,
            lineage: { save: opts.saveLineage, drop: opts.dropLineage, rename: opts.renameLineage },
            editContent: (path, edit) => editContent(opts, repo, path, edit),
            recordRenames: (pairs) => opts.workspaces.recordRenames(repo, pairs),
            todos: opts.todoJobs && {
              move: (from, to) => opts.todoJobs!.move(repo.fullName, from, to, session.user.login),
            },
            serial: (op) => opts.workspaces.withRepo(repo, () => op()),
          });
          for (const m of result.renamed) {
            console.log(`renamed in ${repo.fullName} by @${session.user.login}: ${m.from} → ${m.to}`);
          }
          return send(res, 200, result satisfies RenameModelResult);
        }
        // duplicate a model (#209) — a create whose content is the source's live state
        if (repoRoute[2] === "duplicate") {
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<DuplicateModelBody>(req, res);
          if (body === undefined) return;
          if (typeof body?.path !== "string" || body.path.length === 0) {
            return send(res, 400, { error: "path must be a non-empty string" });
          }
          if (typeof body.name !== "string" || body.name.trim().length === 0) {
            return send(res, 400, { error: "name must be a non-empty string" });
          }
          const workspace = await opts.workspaces.ensure(repo);
          const result = await duplicateModel(repo, workspace, body, {
            readContent: async (path) => (await getContent(opts, repo, path)).content,
          });
          console.log(`duplicated in ${repo.fullName} by @${session.user.login}: ${body.path} → ${result.model.path}`);
          return send(res, 201, result satisfies DuplicateModelResult);
        }
        // delete models (#210), all or nothing; 409 while a person has one
        // open live (a board's preview of it is closed with it)
        if (repoRoute[2] === "delete") {
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<DeleteModelsBody>(req, res);
          if (body === undefined) return;
          if (!Array.isArray(body?.paths) || !body.paths.every((p) => typeof p === "string")) {
            return send(res, 400, { error: "paths must be an array of strings" });
          }
          const workspace = await opts.workspaces.ensure(repo);
          if (body.closeTodos !== undefined && typeof body.closeTodos !== "boolean") {
            return send(res, 400, { error: "closeTodos must be a boolean" });
          }
          // the note each close leaves names the person as the repository's git host knows
          // them, read only when todos are closed (a GitLab may have to be asked)
          const by = body.closeTodos === true ? await todoPerson(opts, session, repo) : "";
          const result = await deleteModels(repo, workspace, body, {
            ...opts,
            previews: previewRooms(opts, session),
            todos: opts.todoJobs && { close: (from) => opts.todoJobs!.close(repo.fullName, from, by) },
            // closed once the deletion is on the default branch, where the host sees it get there
            closeTodosOnMerge:
              opts.todoJobs && !opts.workspaces.isHostRepo(repo.fullName)
                ? (closes) =>
                    opts.workspaces.recordTodoCloses(
                      repo,
                      closes.map((c) => ({ ...c, by })),
                    )
                : undefined,
            serial: (op) => opts.workspaces.withRepo(repo, () => op()),
          });
          for (const path of result.deleted) {
            console.log(`deleted in ${repo.fullName} by @${session.user.login}: ${path}`);
          }
          return send(res, 200, result satisfies DeleteModelsResult);
        }
        // who points at a model — what a rename rewrites, what a delete leaves dangling
        if (repoRoute[2] === "references") {
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          const paths = url.searchParams.getAll("path").filter(Boolean);
          if (paths.length === 0) return send(res, 400, { error: "missing ?path=<model path>" });
          if (paths.length > 100) return send(res, 400, { error: "at most 100 paths per request" });
          const workspace = await opts.workspaces.ensure(repo);
          return send(res, 200, (await referencesTo(workspace, paths)) satisfies ModelReferencesWire[]);
        }
        // hard-reset the workspace onto origin/<default> ("load latest from main")
        // — DISCARDS unreleased live edits (the web client confirms first). Refuses
        // the in-place host checkout (422) and repos with open sessions (409); a
        // loaded room nobody is in is retired instead (application/sync.ts).
        if (repoRoute[2] === "sync") {
          if (req.method === "GET") {
            // what the reset would discard now, an edit still in a store's debounce and a
            // change the host could not store included: the confirmation lists all of it
            const preview = await syncDiscardPreview({ ...opts, unstored: unstoredRoom(opts) }, repo);
            return send(res, 200, preview satisfies SyncPreview);
          }
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          // an older client posts no body: no list to check against
          const raw = (await readBody(req, { maxBytes: 1_000_000 })).toString().trim();
          let body: SyncBody | null = {};
          if (raw !== "") {
            try {
              body = JSON.parse(raw) as SyncBody | null;
            } catch {
              return send(res, 400, { error: "invalid JSON body" });
            }
          }
          const token = body?.token;
          if (token !== undefined && typeof token !== "string")
            return send(res, 400, { error: "token must be a string" });
          const previews = previewRooms(opts, session);
          const result = await syncRepo(
            { ...opts, previews, unstored: unstoredRoom(opts) },
            repo,
            session.user.login,
            token,
          );
          console.log(
            `synced ${repo.fullName} → origin/${repo.defaultBranch} by @${session.user.login}: ${result.changed.length} file(s) reset`,
          );
          return send(res, 200, result satisfies SyncResult);
        }
        // the LIVE model content (application/content.ts): GET reads the same
        // Y.Text the rooms edit (+ a baseVersion token); PUT validates and
        // compare-and-sets it — a stale token gets 409 + the current content
        // instead of overwriting. ?path is the content-relative model path.
        if (repoRoute[2] === "content") {
          const path = url.searchParams.get("path") ?? "";
          if (!path) return send(res, 400, { error: "missing ?path=<content-relative model path>" });
          if (req.method === "GET") {
            return send(res, 200, (await getContent(opts, repo, path)) satisfies ContentWire);
          }
          if (req.method === "PUT") {
            // JSON-escape inflation of an at-cap document stays well under 2x + slack
            const body = await jsonBody<PutContentRequest>(req, res, opts.maxDocBytes * 2 + 65_536);
            if (body === undefined) return;
            const out = await putContent(opts, repo, path, body);
            if (!out.ok) return send(res, 409, out.conflict satisfies ContentConflictWire);
            console.log(`content saved: ${repo.fullName}/${out.result.path} by @${session.user.login}`);
            return send(res, 200, out.result satisfies PutContentResultWire);
          }
          return send(res, 405, { error: "method not allowed" });
        }
        // the validator's findings of the LIVE document: the editor's Problems
        // indicator (review M20), as live edits are never gated
        if (repoRoute[2] === "problems") {
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          const path = url.searchParams.get("path") ?? "";
          if (!path) return send(res, 400, { error: "missing ?path=<content-relative model path>" });
          return send(res, 200, (await modelProblems(opts, repo, path)) satisfies ModelProblemsResultWire);
        }
        // a repository image of a Markdown document (application/repo-image.ts);
        // ?path is repo-relative. A missing image is an ordinary answer for a
        // document, so the typed errors are sent here, not logged as a 500
        if (repoRoute[2] === "image") {
          if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method not allowed" });
          const path = url.searchParams.get("path") ?? "";
          if (!path) return send(res, 400, { error: "missing ?path=<repo-relative image path>" });
          let image: RepoImage;
          try {
            image = await locateRepoImage(opts, repo, path);
          } catch (e) {
            if (!(e instanceof AppError)) throw e;
            return send(res, e.status, { error: e.message, code: e.code });
          }
          const headers = {
            "content-type": image.type,
            "cache-control": "private, no-cache",
            etag: image.etag,
            // an SVG opened on its own is a document of this origin: it runs
            // no script, loads nothing and cannot be framed
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
            "cross-origin-resource-policy": "same-origin",
          };
          if (req.headers["if-none-match"]?.split(/\s*,\s*/).includes(image.etag)) {
            res.writeHead(304, headers);
            return res.end();
          }
          res.writeHead(200, { ...headers, "content-length": String(image.size) });
          if (req.method === "HEAD") return res.end();
          createReadStream(image.diskPath)
            .on("error", () => res.destroy())
            .pipe(res);
          return;
        }
        // file history (read-models in application/history.ts) — ?path is the
        // content-relative model path, the same identifier the live rooms use
        if (repoRoute[2] === "history" || repoRoute[2] === "history/content") {
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          const path = url.searchParams.get("path") ?? "";
          if (!path) return send(res, 400, { error: "missing ?path=<content-relative model path>" });
          if (repoRoute[2] === "history") {
            const commits = await fileHistory(opts, repo, path, url.searchParams.get("limit"));
            return send(res, 200, commits satisfies FileCommitWire[]);
          }
          const file = await fileAtCommit(opts, repo, path, url.searchParams.get("sha") ?? "");
          return send(res, 200, file satisfies FileAtCommitWire);
        }
        // background todo work (#208/#210) — progress for the web client's
        // toast and Todos panel, and the retry of a failed job
        if (repoRoute[2]?.startsWith("todo-jobs")) {
          if (!opts.todoJobs) return send(res, 200, [] satisfies TodoJobWire[]);
          if (repoRoute[2] === "todo-jobs") {
            if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
            return send(res, 200, opts.todoJobs.status(repo.fullName) satisfies TodoJobWire[]);
          }
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<RetryTodoJobBody>(req, res);
          if (body === undefined) return;
          if (typeof body?.id !== "string") return send(res, 400, { error: "id must be a string" });
          const job = opts.todoJobs.retry(repo.fullName, body.id);
          if (!job) return send(res, 404, { error: `no todo job '${body.id}' in ${repo.fullName}` });
          console.log(`todo job retried in ${repo.fullName} by @${session.user.login}: ${job.id}`);
          return send(res, 200, job satisfies TodoJobWire);
        }
        if (repoRoute[2]?.startsWith("todos") || repoRoute[2] === "todo-types") {
          // the tracker seam needs a platform credential (installation token) —
          // a credential-less local spike has no way to act on the repo's issues
          if (!opts.issues) {
            return send(res, 501, {
              error:
                "Todos are off on this Live Host: it has no git connection (a GitHub App or a GitLab) " +
                "whose issue tracker could hold them.",
              code: "todos/not-configured",
            });
          }
          if (repoRoute[2] === "todo-types") {
            if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
            return send(res, 200, (await listTodoTypesFor(opts.issues, repo)) satisfies TodoTypeWire[]);
          }
          // todos/:id/close — the close itself is bot-authored, the SESSION user is
          // attributed (same model as create); unknown ids surface as upstream errors
          // through the shared error path
          const todoId = repoRoute[3];
          if (todoId) {
            if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
            await closeTodoFor(opts, opts.issues, session, repo, todoId, "rest");
            return send(res, 200, { ok: true });
          }
          if (req.method === "GET") {
            // one model's (?notation=&model=); a renamed model's todos still
            // on their way in are listed too (#208)
            const model = await todoListModel(opts, repo, {
              id: url.searchParams.get("model") ?? undefined,
              notation: url.searchParams.get("notation") ?? undefined,
            });
            const todos = await listOpenTodos(opts.issues, opts.todoJobs, repo, model, opts);
            return send(res, 200, todos satisfies TodoWire[]);
          }
          if (req.method === "POST") {
            const body = await jsonBody<CreateTodoBody>(req, res);
            if (body === undefined) return;
            // validation, server-side anchor resolution (unknown model = 404,
            // client file only kept when it names that model) and the audit
            // line live in the shared use-case
            const todo = await fileTodo(
              opts,
              opts.issues,
              session,
              repo,
              {
                title: body?.title,
                body: body?.body,
                model: typeof body?.anchor?.model === "string" ? body.anchor.model : undefined,
                notation: typeof body?.anchor?.notation === "string" ? body.anchor.notation : undefined,
                file: typeof body?.anchor?.file === "string" ? body.anchor.file : undefined,
                elements: Array.isArray(body?.anchor?.elements) ? body.anchor.elements : [],
                processVersion: body?.anchor?.processVersion,
                type: body?.type,
                fields: body?.fields,
              },
              "rest",
            );
            return send(res, 201, todo satisfies TodoWire);
          }
          return send(res, 405, { error: "method not allowed" });
        }
        // the release dialog's selection pool: every content file differing from origin
        if (repoRoute[2] === "changes") {
          if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
          const workspace = await opts.workspaces.ensure(repo);
          // a model edited a second ago is in the pool, as the editors have it
          await opts.flush?.(repo).catch((e: unknown) => console.log(`changes ${repo.fullName}: ${describeError(e)}`));
          return send(
            res,
            200,
            (await listChanges({ ...opts, requestOpen }, repo, workspace)) satisfies ChangedFileWire[],
          );
        }
        // resolve a catch-up conflict (#185): take main's version of ONE file, or
        // keep the workspace's and clear the flag (application/conflicts.ts); GET
        // shows both versions, for the release dialog to show what differs
        if (repoRoute[2] === "conflicts") {
          const occupants = opts.occupants;
          const openBy = occupants ? (room: string) => occupants(room, session.user.login) : undefined;
          if (req.method === "GET") {
            const path = url.searchParams.get("path") ?? "";
            if (path.length === 0) return send(res, 400, { error: "path must be a non-empty string" });
            return send(
              res,
              200,
              (await conflictVersions({ ...opts, openBy }, repo, path)) satisfies ConflictVersionsWire,
            );
          }
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<ResolveConflictBody>(req, res);
          if (body === undefined) return;
          if (typeof body?.path !== "string" || body.path.length === 0) {
            return send(res, 400, { error: "path must be a non-empty string" });
          }
          if (body.keep !== "main" && body.keep !== "workspace") {
            return send(res, 400, { error: 'keep must be "main" or "workspace"' });
          }
          const previews = previewRooms(opts, session);
          const result = await resolveConflict({ ...opts, previews, openBy }, repo, {
            path: body.path,
            keep: body.keep,
          });
          console.log(
            `conflict resolved in ${repo.fullName} by @${session.user.login}: ${result.path} → ${result.keep}`,
          );
          return send(res, 200, result satisfies ResolveConflictResult);
        }
        // the default branch's newer version of a file open live, taken into its room
        // now, merged with the edits made there (application/upstream.ts)
        if (repoRoute[2] === "upstream") {
          if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
          const body = await jsonBody<TakeUpstreamBody>(req, res);
          if (body === undefined) return;
          if (typeof body?.path !== "string" || body.path.length === 0) {
            return send(res, 400, { error: "path must be a non-empty string" });
          }
          const result = await takeUpstream(opts, repo, body.path);
          console.log(`upstream taken in ${repo.fullName} by @${session.user.login}: ${result.path}`);
          return send(res, 200, result satisfies TakeUpstreamResult);
        }
        // file-selection release: ship exactly the picked changed files as one PR
        if (repoRoute[2] === "release" && req.method === "POST") {
          const provider = opts.providerFor?.(repo) ?? opts.github;
          const body = await jsonBody<ReleaseFilesBody>(req, res);
          if (body === undefined) return;
          if (!Array.isArray(body?.files) || body.files.some((f) => typeof f !== "string")) {
            return send(res, 400, { error: "files must be an array of repo-relative paths" });
          }
          if (body.title !== undefined && typeof body.title !== "string") {
            return send(res, 400, { error: "title must be a string" });
          }
          if (typeof body.title === "string" && body.title.length > 200) {
            return send(res, 400, { error: "title must be at most 200 characters" });
          }
          const result = await releaseFiles(opts, session, provider, repo, { files: body.files, title: body.title });
          console.log(`released ${repo.fullName} (${result.files.length} file(s)) by @${result.by} → ${result.pr}`);
          return send(res, 200, result satisfies ReleaseResult);
        }
        if (repoRoute[2]?.startsWith("release/") && req.method === "POST") {
          const provider = opts.providerFor?.(repo) ?? opts.github;
          // process ids come from file names — decode so any URL-safe encoding
          // works; a malformed %-escape is simply an unknown process, not a 500
          let id: string;
          try {
            id = decodeURIComponent(repoRoute[4] ?? "");
          } catch {
            return send(res, 404, { error: `unknown process: ${repoRoute[4]} (${repo.fullName})` });
          }
          const result = await release(opts, session, provider, repo, id);
          console.log(`released ${repo.fullName}#${id} by @${result.by} → ${result.pr}`);
          return send(res, 200, result satisfies ReleaseResult);
        }
        return send(res, 405, { error: "method not allowed" });
      }

      // MCP endpoint (http/mcp.ts): stateless Streamable HTTP on the official
      // SDK; tools call the application use-cases in-process with the caller's
      // session. Same auth surface as the REST API (session id, JWT, none-mode principal).
      if (url.pathname === "/mcp") {
        if (req.method !== "POST") {
          res.writeHead(405, { allow: "POST", "content-type": "application/json" });
          return res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32000, message: "Stateless server: POST JSON-RPC messages to this endpoint." },
              id: null,
            }),
          );
        }
        const session = await sessionOf(req);
        if (!session) return unauthorized(req, res, url.pathname);
        return handleMcp(req, res, opts, session);
      }

      // never serve the SPA under /.well-known/* — OAuth clients probe these
      // paths and parse the body as JSON; a 200 HTML fallback crashes them,
      // while a clean 404 lets them conclude "no metadata here" and move on
      if (url.pathname.startsWith("/.well-known/")) return send(res, 404, { error: "not found" });
      // an API route this host does not have (a tab of another version asks for it):
      // an error the client can read, never the app's page with a 200
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        return send(res, 404, {
          error: "no such API route on this Live Host: if designIQ was updated since the page opened, reload it",
          code: "api/unknown-route",
        });
      }
      if (req.method === "GET" || req.method === "HEAD")
        return serveStatic(opts.webDist, url.pathname, req, res, spaCsp);
      return send(res, 405, { error: "method not allowed" });
    } catch (e) {
      // always log the full detail server-side; an AppError's message goes to an
      // authenticated session (release conflicts etc. are actionable for the user),
      // never to an anonymous caller, and an error nobody worded (a git command line,
      // a path, a provider's API answer) to nobody: its body names the request id
      // the status the caller gets, and the cause chain with it: a fetch that failed
      // behind a proxy or on an internal CA says so (domain/error-detail.ts). A
      // refusal (4xx: a bearer token that expired, a file that is not there) is no
      // server error and is logged as what it is; a token of another tenant is a
      // probe at the tenant boundary (review L32, L42)
      const logged = errorBody(e).status;
      const code = e instanceof AppError ? ` ${e.code}` : "";
      // sessionOf can itself throw (an expired-cookie lookup DELETEs — a SQLite
      // write): on a full/readonly disk the 500 path must degrade to anonymous,
      // not double-fault into an unhandled rejection that kills the process.
      let authed = false;
      // an auth/* error came from verifying this very request's credential: asking
      // again verifies it again (an IdP that is down costs a second JWKS timeout)
      // and cannot answer differently
      if (!(e instanceof AppError && e.code.startsWith("auth/"))) {
        try {
          authed = Boolean(await sessionOf(req));
        } catch {
          /* degraded storage or a failing JWT re-verify — treat as anonymous */
        }
      }
      // the path as the caller sent it, up to 300 characters: a URL is up to 16 KB
      const line = `${logged}${code} on ${req.method} ${bounded(url.pathname, 300)}: ${describeError(e)}`;
      if (logged >= 500) console.error(line);
      else if (securityRefusal(code)) console.warn(`security: ${line}`);
      // a refusal of a caller without a session (a bearer that is no token of the IdP's):
      // anyone can send as many as they like, so these are throttled (server.ts)
      else if (!authed) (opts.strangerLine ?? console.log)(bounded(line, 1000));
      else console.log(line);
      // typed AppErrors (release gates: 409/422/404; JWT verify: 401) carry
      // their own status + machine code; anything else is the fixed 500 body with
      // the request id, its detail only in the line above (finding 2).
      // 401s additionally carry the OIDC discovery challenge (RFC 9728).
      const { status, body } = errorBody(e, {
        authenticated: authed,
        requestId: String(res.getHeader("x-request-id") ?? "") || undefined,
      });
      return send(
        res,
        status,
        body,
        status === 401 ? challenge(url.pathname, e instanceof AppError ? e : undefined) : {},
      );
    }
  };
  // every request runs under its id (the client's or proxy's X-Request-Id when it is
  // a plain token, else a new one), echoed in the response: each line of the log
  // written for it carries the id (src/log.ts)
  const httpServer = createServer((req, res) => {
    const id = requestIdOf(req.headers["x-request-id"]);
    res.setHeader("x-request-id", id);
    return inRequest(id, () =>
      handle(req, res).catch((e: unknown) => {
        // the catch-all's own answer failed (a route had begun its response): the
        // request ends here, the host goes on
        console.error(`${req.method} ${req.url ?? "/"} failed after its response began: ${describeError(e)}`);
        res.destroy();
      }),
    );
  });
  httpServer.listen(port, () => {
    console.log(
      `api + web + ws : http://localhost:${port}  (auth: ${opts.local ? `none — every request is @${opts.local.user.login}` : opts.oidcLogin ? "oidc" : "bearer only"})`,
    );
  });
  return httpServer;
}
