/**
 * Live-host ↔ web wire contract — the JSON the live-host HTTP API sends and
 * @designiq/web consumes. The BACKEND is the source of truth: http/api.ts,
 * application/overview.ts and release.ts assemble these shapes under
 * `satisfies` / return-type annotations; the web client re-exports them from
 * lib/api.ts. Changing a field here changes the LIVE wire format — don't.
 */
import type { GitUserWire } from "./common.ts";
import type { TodoAnchor, TodoElement } from "./todo-anchor.ts";
import type { TodoFieldValues, TodoType } from "./todo-types.ts";

/** one model file of a process — each opens as its own live document */
export interface ModelRef {
  /** notation registry id (@designiq/notations); "text" fallback */
  notation: string;
  /** repo-relative path, e.g. "processes/<file>.bpmn" */
  path: string;
}

/**
 * GET /api/repos/:fullName/processes — one row per .bpmn file under the
 * repo's designiq.yml processes folder (a process IS its BPMN file; id = file
 * name without extension).
 */
export interface ProcessInfo {
  repo: string;
  id: string;
  name: string;
  /** the process's BPMN file (repo-relative path) */
  bpmn: string;
  /** the process's model files with their notation */
  models: ModelRef[];
  /** folder of the BPMN file relative to the processes root ("" = root) */
  folder: string;
  dirty: boolean;
  liveSessions: number;
}

/** POST /api/repos/:fullName/processes — response is the created ProcessInfo.
 * The process id (= file stem) is derived from `name`; it must be unique
 * repo-wide, so a duplicate is a 409 regardless of `folder`. */
export interface CreateProcessBody {
  /** human title: becomes the process name (`<bpmn:process name>`); the file stem is its kebab-case slug */
  name: string;
  /** target folder relative to the processes root ("" / absent = root) */
  folder?: string;
}

/**
 * GET /api/repos/:fullName/decisions — one row per .dmn file under the
 * repo's designiq.yml processes folder (a decision IS its DMN file; id = file
 * name without extension, unique repo-wide like process ids).
 */
export interface DecisionInfo {
  repo: string;
  id: string;
  name: string;
  /** the decision's DMN file (repo-relative path) */
  path: string;
  /** folder of the DMN file relative to the processes root ("" = root) */
  folder: string;
  dirty: boolean;
  liveSessions: number;
}

/** POST /api/repos/:fullName/decisions — response is the created DecisionInfo.
 * The decision id (= file stem) is derived from `name`; it must be unique
 * among .dmn files repo-wide, so a duplicate is a 409 regardless of `folder`. */
export interface CreateDecisionBody {
  /** human title — becomes the decision name; the file stem is its kebab-case slug */
  name: string;
  /** target folder relative to the processes root ("" / absent = root) */
  folder?: string;
}

/** POST /api/repos/:fullName/models — create a model of ANY template-capable
 * notation; response is the created ModelInfo. 422 for an unknown notation or
 * one without a template (its files arrive via git only); the id (= file
 * stem, slug of `name`) must be unique per notation repo-wide → 409. The
 * typed /processes and /decisions creates stay (wire-pinned richer rows). */
export interface CreateModelBody {
  /** notation registry id (@designiq/notations), e.g. "wardley" */
  notation: string;
  /** human title — lands in the template; the file stem is its kebab-case slug */
  name: string;
  /** target folder relative to the models root ("" / absent = root) */
  folder?: string;
}

/**
 * GET /api/repos/:fullName/models — one row per model file of ANY registered
 * notation under the repo's designiq.yml models folder (id = file stem, unique
 * per notation). The registry-wide superset of the processes/decisions lists,
 * which stay the typed views.
 */
export interface ModelInfo {
  repo: string;
  id: string;
  name: string;
  /** the model file (repo-relative path) */
  path: string;
  /** notation registry id (@designiq/notations) */
  notation: string;
  /** folder of the file relative to the models root ("" = root) */
  folder: string;
  dirty: boolean;
  liveSessions: number;
  /** other files of the models folder with this model's notation and id (its
   *  file stem): no listing shows them, nothing opens or links them, and the
   *  validator fails on each (content/duplicate-id). Absent when there are
   *  none, and from older servers */
  duplicates?: string[];
}

/** one finding of the platform validator (@miragon/design-iq-validator), without the file it is about */
export interface ModelFindingWire {
  severity: "ERROR" | "WARN";
  /** the rule family, e.g. "bpmn/ids", "bpmn/flow", "refs/dangling" */
  ruleId: string;
  message: string;
}

/**
 * The platform validator's verdict on one model (review M20): the same check
 * a REST or MCP save passes, reported where a person's edits are never gated
 * (the editor, the release dialog). It warns, nothing refuses.
 */
export interface ModelProblemsWire {
  /** how many ERROR and WARN findings the model has in all */
  errors: number;
  warnings: number;
  /** the findings, ERRORs first, the first MODEL_PROBLEMS_SHOWN of them */
  findings: ModelFindingWire[];
}

/** how many findings a ModelProblemsWire carries at most: a list to read, not a log */
export const MODEL_PROBLEMS_SHOWN = 20;

/** GET /api/repos/:fullName/problems?path=: the LIVE document's problems, what the editor's Problems indicator shows */
export interface ModelProblemsResultWire extends ModelProblemsWire {
  /** the content-relative model path, as the content routes name it */
  path: string;
}

/**
 * GET /api/repos/:fullName/folders — the repo's folder tree plus whether the
 * repo is a content repo at all. `isContentRepo` is false when the repo has
 * NO usable root contract file (designiq.yml, or the legacy name); the repo
 * view hides its create/release actions then (a create would 422, a release
 * has nothing to ship — "not a matching repo").
 */
export interface FolderListWire {
  /** the repo declares itself a content repo (a usable root designiq.yml is present) */
  isContentRepo: boolean;
  /** every folder under the processes root (recursive, sorted, includes empty
   * ones), processes-root-relative — [] when there is no config or no folder */
  folders: string[];
  /** the models folder designiq.yml names, repo-relative ("." = the repository
   *  root): what a folder's repo-relative path starts with, so a listing shows
   *  folders and files on one path base. Absent when there is no config, and
   *  from older servers */
  modelsFolder?: string;
  /** every file under the processes root that is no model (an image a board
   *  shows, a decision's tests), processes-root-relative and sorted; hidden
   *  files are left out, as the folders are. A folder's rename moves them,
   *  its delete removes them. Absent from a Live Host before it */
  otherFiles?: string[];
}

/**
 * GET /api/repos/:fullName/folders?path=<folder>: what a rename or a delete
 * of a folder touches beyond its models, asked before either (review L98).
 */
export interface FolderUsageWire {
  /** the folder, processes-root-relative and normalized */
  path: string;
  /** every file in it, its subfolders' too, hidden ones included: what a rename moves and a delete removes */
  files: string[];
  /** the boards outside it that show an image in it, repo-relative and sorted: a rename rewrites
   *  them to the new path, after a delete they show nothing there */
  imageBoards: string[];
  /** the files in it a person has open in a live session now, and who (display names):
   *  a rename or a delete waits until they close them, so the dialog names whom to ask.
   *  Absent from older servers */
  openBy?: Array<{ path: string; people: string[] }>;
}

/** POST /api/repos/:fullName/folders — response is the created FolderWire */
export interface CreateFolderBody {
  /** processes-root-relative folder path to create (may be nested) */
  path: string;
}

export interface FolderWire {
  /** the created folder, processes-root-relative and normalized */
  path: string;
}

/**
 * PATCH /api/repos/:fullName/folders: give a folder a new name in the same
 * parent folder, with everything in it. A model keeps its file stem (its id),
 * so links between models keep resolving; the boards that show a model or an
 * image in it follow its new path. 409 while a file in it is open in a live session, and
 * nothing moves then; a board's preview of one moves along. Nothing is
 * committed: the release ships the renames.
 */
export interface RenameFolderBody {
  /** processes-root-relative path of the folder */
  path: string;
  /** its new name: one folder name, no "/" */
  name: string;
}

export interface RenameFolderResult {
  /** the folder's new path, processes-root-relative */
  path: string;
  /** every file that moved, repo-relative */
  moved: Array<{ from: string; to: string }>;
  /** models whose paths to a model or an image in the folder now name its new path (a board) */
  updatedReferences: string[];
  /** models that still name the old path (the validator warns); empty when every one followed */
  failedReferences: string[];
}

/**
 * DELETE /api/repos/:fullName/folders?path=<folder>[&closeTodos=true]: delete
 * a folder with everything in it. 409 while a file in it is open in a live
 * session, and nothing goes then. The deletion ships with the next release;
 * a file that was never released is gone for good.
 */
export interface DeleteFolderBody {
  /** processes-root-relative path of the folder */
  path: string;
  /** also close the open todos of every model in it (in the background) */
  closeTodos?: boolean;
}

export interface DeleteFolderResult {
  /** the deleted folder, processes-root-relative */
  path: string;
  /** every file that was deleted, repo-relative */
  deleted: string[];
  /** the todo-closing jobs `closeTodos` started */
  todoJobs?: TodoJobWire[];
}

/**
 * POST /api/repos/:fullName/move — move model files into another folder under
 * the processes root. A model keeps its file stem (= its id), so calledElement
 * / calledDecision links keep resolving; a decision's `<stem>.tests.yaml`
 * moves with it. Nothing is committed: the move shows up in GET /changes as a
 * delete + add pair, and a release ships the pair together (a git rename).
 * 409 while a moved file is open in a live session.
 */
export interface MoveModelsBody {
  /** repo-relative paths of the model files to move (non-empty) */
  paths: string[];
  /** target folder, processes-root-relative ("" = the root); created if missing */
  folder: string;
}

export interface MoveModelsResult {
  /** every file that moved, companions (tests sidecars) included; a model
   *  already in the target folder is skipped, not listed */
  moved: Array<{ from: string; to: string }>;
  /** models whose paths to a moved model now name its new path (a board
   *  names the models it shows by path) */
  updatedReferences: string[];
  /** models that could not be rewritten: they still name the old path (the
   *  validator warns "moved to …"); empty when every one followed */
  failedReferences: string[];
}

/**
 * POST /api/repos/:fullName/rename — give a model a new id (#208). The id IS
 * the file stem, so this renames the file (same folder, same extension); a
 * decision's `<stem>.tests.yaml` is renamed along. The new stem follows the
 * create rules (slug of `name`, unique per notation repo-wide → 409). Models
 * that reference the old id (callActivity calledElement, businessRuleTask
 * decisionRef …) are rewritten to the new one in their live documents. An
 * OPEN model is migrated: its editors get a notice (MovedNotice in ./live.ts)
 * and continue on the new path, unreleased edits included. Nothing is
 * committed — the rename ships as a git rename with the next release.
 */
export interface RenameModelBody {
  /** repo-relative path of the model file */
  path: string;
  /** the new name — its kebab-case slug becomes the file stem */
  name: string;
}

export interface RenameModelResult {
  /** the model's new id (file stem) */
  id: string;
  /** a renamed model takes its open todos along — in the background, one
   *  tracker write at a time (GET …/todo-jobs follows it); absent when its
   *  notation has no todos or the host has no tracker */
  todoJob?: TodoJobWire;
  /** its new repo-relative path */
  path: string;
  /** every file that was renamed, the tests sidecar included */
  renamed: Array<{ from: string; to: string }>;
  /** models whose references now name the new id */
  updatedReferences: string[];
  /** referencing models that could not be rewritten — their links dangle
   *  (the validator warns); empty when every caller followed */
  failedReferences: string[];
}

/**
 * POST /api/repos/:fullName/duplicate — copy a model into the same folder
 * under a new id (#209). The copy is the source's CURRENT LIVE content
 * (unreleased edits included), byte for byte: element and model ids are
 * file-scoped, references resolve by file stem. A decision's tests sidecar is
 * copied along — same logic, same cases. Response: the new model's row.
 */
export interface DuplicateModelBody {
  /** repo-relative path of the model to copy */
  path: string;
  /** the copy's name — its kebab-case slug becomes the file stem */
  name: string;
}

export interface DuplicateModelResult {
  model: ModelInfo;
  /** every file written, the copied tests sidecar included */
  created: string[];
}

/**
 * POST /api/repos/:fullName/delete — delete model files (#210); a decision's
 * tests sidecar goes along. All or nothing: every file is checked first (a
 * known model, not open in a live session → 409), so a refused delete changes
 * nothing. The deletion ships with the next release; a model that was never
 * released is simply gone.
 */
export interface DeleteModelsBody {
  /** repo-relative paths of the model files (non-empty) */
  paths: string[];
  /** also close the open todos of every deleted model (in the background,
   *  one tracker write at a time) — default: they stay open */
  closeTodos?: boolean;
}

export interface DeleteModelsResult {
  /** every file that was deleted, companions (tests sidecars) included */
  deleted: string[];
  /** the todo-closing jobs `closeTodos` started (one per deleted model with todos) */
  todoJobs?: TodoJobWire[];
}

/**
 * GET /api/repos/:fullName/todo-jobs — background work on a repo's todos
 * (#208, #210): a renamed model's todos MOVE to its new id, a deleted
 * model's todos CLOSE. The tracker takes one write at a time (GitHub asks
 * for serial writes, a second apart), so a job runs in the background and
 * reports progress. A job survives a host restart; a FAILED job keeps its
 * todos where they are until POST …/todo-jobs/retry runs it again.
 */
export interface TodoJobWire {
  /** stable per repo: "<kind>:<notation>:<from>" */
  id: string;
  kind: "move" | "close";
  /** the notation of the model (a rename keeps it) */
  notation: string;
  /** the model id the todos are filed under */
  from: string;
  /** move: the model id they go to */
  to?: string;
  /** open todos the job found; -1 until it looked */
  total: number;
  /** todos handled so far */
  done: number;
  /** todos the tracker refused this run */
  failed: number;
  state: "queued" | "running" | "done" | "failed";
}

/** POST /api/repos/:fullName/todo-jobs/retry — run a failed job again */
export interface RetryTodoJobBody {
  id: string;
}

/** one model referencing another (a callActivity, a businessRuleTask …) */
export interface ReferenceWire {
  /** repo-relative path of the referencing model */
  path: string;
  /** the element carrying the reference, when it hangs on one */
  element?: string;
  /** the relation: "calls", "decides", … (@designiq/notations/refs) */
  rel: string;
}

/**
 * GET /api/repos/:fullName/references?path=<model>[&path=<model>…] — which
 * models point at each requested model (the incoming half of the repo index,
 * workspace state). What a rename rewrites and a delete leaves dangling.
 */
export interface ModelReferencesWire {
  path: string;
  referencedBy: ReferenceWire[];
}

/** GET /api/repos — registry ∩ the session user's per-repo permission */
export interface RepoInfo {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  avatarUrl: string | null;
  suspended: boolean;
  permission: "write" | "none";
  /** null when the workspace is not cloned yet (the overview never clones) */
  processCount: number | null;
  /** .dmn twin of processCount (additive: absent from pre-3.4 servers) */
  decisionCount: number | null;
  /** every model of ANY registered notation — null exactly when processCount
   *  is (additive: absent from 5.0 and older servers, so clients fall back to
   *  the process/decision counts) */
  modelCount?: number | null;
  /** modelCount per notation registry id (@designiq/notations) in registry
   *  order, notations without a model omitted — null exactly when modelCount is */
  modelCounts?: Record<string, number> | null;
  /** models of EVERY registered notation differing from origin/<default> —
   *  the modelCount population, so no sidecar like <stem>.tests.yaml; null
   *  exactly when processCount is (3.4–5.0 servers count processes and
   *  decisions only, older ones processes only) */
  dirtyCount: number | null;
  liveSessions: number;
  /** the repository is private at the provider (absent from 5.1 and older
   *  servers — the start page then shows no Public badge) */
  private?: boolean;
  /** the CALLER marked this repository as a favorite (#213) — per user,
   *  across sessions and devices; absent from 5.1 and older servers */
  favorite?: boolean;
  /** when the CALLER last opened the repository in the web app (ISO 8601) —
   *  an explicit visit (PUT /api/me/recent/:fullName), never a read; null =
   *  not within the last 90 days. Absent from 5.1 and older servers */
  lastOpenedAt?: string | null;
  /** the repository's last change (ISO 8601): the newer of the last live edit
   *  and the committer time of origin/<default branch>, the provider's last
   *  push for a repository never cloned on the host; null = no signal.
   *  Absent from 5.1 and older servers */
  lastChangeAt?: string | null;
  /** the git host the repository lives on: its words for a release (a GitLab's merge
   *  request, `!12`; a GitHub's pull request, `#12`). Absent from 5.17 and older
   *  servers, which the clients read as "github" */
  provider?: GitHostId;
}

/** the git hosts a repository can live on */
export type GitHostId = "github" | "gitlab";

/** PUT and DELETE /api/me/favorites/:fullName — both idempotent */
export interface FavoriteWire {
  fullName: string;
  favorite: boolean;
}

/** PUT /api/me/recent/:fullName — a visit of the repository (its page or an editor) */
export interface RepoVisitWire {
  fullName: string;
  /** ISO 8601 — at most one stored visit per user and repository per minute */
  lastOpenedAt: string;
}

/** GET /api/me — and the response of POST /auth/exchange */
export interface Me {
  user: GitUserWire;
  /**
   * The session id, the editor's credential for the live connection and the REST
   * routes: answered to the editor sign-in (POST /auth/exchange) and to a caller that
   * sent it as its bearer (it holds it already). Never to a browser's cookie session:
   * the cookie is HttpOnly so that no page script holds it, and a page's live
   * connection signs in with a ticket (POST /api/ws-ticket) instead. A JWT bearer gets
   * a synthetic id that opens no live connection; LIVE_AUTH=none the local principal's.
   */
  wsToken?: string;
  /** what the host's git connections cannot do right now, in a sentence each (a
   *  GitLab whose access token was refused, a connection that cannot be listed):
   *  the start page shows them. Absent: nothing to tell, or an older server */
  notices?: string[];
}

/** POST /api/ws-ticket: the room a page's live connection is about to sign in to */
export interface WsTicketBody {
  /** the room name (roomName of @designiq/contracts/live) */
  room: string;
}

/** a ticket that signs ONE join of that room in, within a minute, as the session that
 *  asked for it (its write right is checked at the join). It is no REST bearer */
export interface WsTicketWire {
  ticket: string;
}

/** POST /api/logout: the session ended, and its open live connections with it */
export interface LogoutResult {
  ok: true;
  /** a browser's next stop: the identity provider's end-session page, which ends its
   *  session too and returns to the host (LIVE_OIDC_LOGOUT=idp). Absent: the IdP's
   *  session stays, and the start page is next */
  redirect?: string;
}

/** POST /auth/exchange — an editor (the VS Code extension) turns the one-time
 *  code its sign-in URI handler received into its session (response: Me; 401
 *  for an unknown, used or expired code). See EDITOR_EXTENSION_ID in ./live.ts. */
export interface EditorLoginExchangeBody {
  code: string;
  /** the verifier whose S256 the editor sent as `editor_challenge` at the start */
  verifier?: string;
}

/** GET /api/config */
export interface AppConfig {
  /** the login(s) to offer as "/auth/<id>" buttons — the IdP login (`oidc`) when
   *  configured, empty on a LIVE_AUTH=none host (ADR 0007) */
  providers: { id: string; label: string }[];
  /** the host's authentication mode (ADR 0007): "none" = every request is the
   *  local principal, nothing to sign in to or out of; "oidc" = a login is required */
  auth: "none" | "oidc";
  installUrl: string | null;
  /** the MCP endpoint under the server's public URL — what an AI client connects to */
  mcpUrl: string;
  /** the web address of the GitHub the repositories live on (GITHUB_BASE_URL;
   *  a GitHub Enterprise server's): a document's link to a model there opens
   *  in designIQ. Additive: absent from older servers */
  githubBaseUrl?: string;
  /** the host can open release pull requests: it has a git connection (a GitHub
   *  App or a GitLab). false on an evaluation host without one, where the web
   *  client says so before a release instead of failing after it. Additive:
   *  absent from older servers, which the clients read as true */
  releases?: boolean;
  /** the host has an issue tracker to file todos in (the same git connection).
   *  false: the clients say todos are off instead of asking for them. Additive:
   *  absent from older servers, read as true */
  todos?: boolean;
  /** the host is the vendor's hosted service (a cell): the web client names it in its
   *  header. Absent or false: an installation of its own (on-prem, self-hosted), whose
   *  people get no link to another site */
  hosted?: boolean;
  /** where the web client links the guide to connecting an AI client: the guide of
   *  this release, or LIVE_MCP_GUIDE_URL; null: no link (a closed network without a
   *  copy of the guide). Only for a signed-in caller (the default names the release,
   *  which no stranger learns): absent otherwise, and from 5.17 and older servers */
  mcpGuideUrl?: string | null;
  /** the git hosts this Live Host is connected to (a GitHub App, a GitLab): the
   *  clients word a release by them where no repository names its own yet (the
   *  sign-in page, a list still loading). Absent from 5.17 and older servers */
  gitHosts?: GitHostId[];
  /** the OAuth client an AI client signs in with at the IdP, pre-registered by the
   *  administrator (LIVE_MCP_CLIENT_ID, LIVE_MCP_CALLBACK_PORT): the Connect an AI
   *  client dialog puts both into its Claude Code command. Only for a signed-in
   *  caller; absent when none is configured (the IdP registers clients itself, or
   *  LIVE_AUTH=none) and from 5.17 and older servers */
  mcpClient?: { clientId?: string; callbackPort?: number };
}

/** GET /api/version: the web app build the Live Host serves now, named by the
 *  entry script its page loads (`/assets/index-<hash>.js`); null when it serves
 *  no built web app. A tab compares it with the entry of the page it runs and
 *  offers a reload when they differ (apps/web/src/lib/app-version.ts) */
export interface VersionWire {
  web: string | null;
}

/** POST /api/repos/:fullName/release/:id and /release (file selection) */
export interface ReleaseResult {
  /** the opened pull request's URL */
  pr: string;
  branch: string;
  by: string;
  repo: string;
  /** true when pushed/opened with the app installation token (self-approvable PR) */
  botAuthored: boolean;
  /** the repo-relative files the release shipped */
  files: string[];
  /** what the release leaves behind that a person should know (review L14): a model
   *  that still names a renamed or moved model's old id or path on the default
   *  branch because its own change is not in this release. Absent when none */
  warnings?: string[];
}

/**
 * GET /api/repos/:fullName/changes — every file in which the shared workspace
 * differs from origin/<defaultBranch>, the pool a release selects from. The
 * workspace is shared per repo, so this may include colleagues' in-progress
 * edits — liveSessions marks files somebody currently has open.
 */
export interface ChangedFileWire {
  /** repo-root-relative path (the same identifier live rooms use) */
  path: string;
  status: "modified" | "added" | "deleted";
  liveSessions: number;
  /** changed on the default branch while the workspace held unreleased edits
   *  of it (#185) — the release refuses it until resolved (POST …/conflicts) */
  conflict: boolean;
  /** an ADDED file that a rename or move in the platform gave this path (#208)
   *  — the deleted file it came from; absent for everything else */
  renamedFrom?: string;
  /** the platform validator's findings of the file as a release would ship it
   *  (review M20): the release dialog warns with them, never refuses. Absent
   *  for a file without findings, a deleted file, a file that is no model,
   *  and from older servers */
  problems?: ModelProblemsWire;
  /** the decision's test cases (`<stem>.tests.yaml`) run against the decision as a
   *  release would ship it, on the `.dmn` row and on its tests' row: how many ran and
   *  how many failed. Absent for any other file, a decision without test cases, and
   *  from older servers */
  decisionTests?: DecisionTestsWire;
  /** the newest open release (a pull or merge request this host opened) that ships
   *  this file: the dialog says so instead of offering it as a plain change. Absent
   *  when no open release ships it, and from older servers */
  inReview?: InReviewWire;
}

/** ChangedFileWire.decisionTests */
export interface DecisionTestsWire {
  cases: number;
  failed: number;
  /** the cases the engine did not run, as the decision holds a FEEL text or a name too long for it or costs more
   *  FEEL than it evaluates (the gate's decision/tests-not-run, whose message says which): then `cases` and `failed`
   *  are 0. Absent when the cases ran, and from older servers */
  notRun?: number;
}

/** ChangedFileWire.inReview */
export interface InReviewWire {
  /** the request's web address */
  url: string;
  /** its number on the git host (`#12` on GitHub, `!12` on GitLab) */
  number: number;
  /** the file changed again since the request shipped it: those edits are in no release yet */
  edited: boolean;
}

/** the slice of a changed file the move/rename pairing reads */
type Movable = Pick<ChangedFileWire, "path" | "status"> & { renamedFrom?: string };

/** the move key of a changed file: its file name, with a decision's tests
 *  sidecar keyed to its decision (`x.tests.yaml` → `x.dmn`) */
const moveKey = (path: string): string => (path.split("/").pop() ?? path).replace(/\.tests\.yaml$/i, ".dmn");

/** a decision's tests sidecar → the decision file next to it */
const sidecarOwner = (path: string): string | undefined =>
  /\.tests\.yaml$/i.test(path) ? path.replace(/\.tests\.yaml$/i, ".dmn") : undefined;

/**
 * The MOVE units of a GET /changes pool (#182, #208). A moved or renamed model
 * shows up as a deleted + added pair; shipping one half alone would leave the
 * model twice on the default branch, or not at all. A move pairs by file name
 * (the model keeps its stem), a rename by the added file's `renamedFrom`, and
 * a decision's tests sidecar joins its decision's unit. Maps every path of a
 * unit to the whole unit; paths outside a move are absent. The release ships
 * units whole — git then records a rename — and the release dialog selects
 * them whole.
 */
export function moveUnits(changes: ReadonlyArray<Movable>): Map<string, string[]> {
  const moving = changes.filter((c) => c.status !== "modified");
  const status = new Map(moving.map((c) => [c.path, c.status]));
  // union-find over the paths: every link below merges two groups
  const parent = new Map(moving.map((c) => [c.path, c.path]));
  const find = (p: string): string => {
    let root = p;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(p, root);
    return root;
  };
  const union = (a: string, b: string): void => {
    if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
  };
  const bothHalves = (paths: string[]): boolean =>
    paths.some((p) => status.get(p) === "added") && paths.some((p) => status.get(p) === "deleted");

  // a move: the same file name on both sides
  const byKey = new Map<string, string[]>();
  for (const c of moving) byKey.set(moveKey(c.path), [...(byKey.get(moveKey(c.path)) ?? []), c.path]);
  for (const group of byKey.values()) {
    if (!bothHalves(group)) continue;
    for (const p of group) union(p, group[0]!);
  }
  // a rename: the added file names where it came from
  for (const c of moving) {
    if (c.status === "added" && c.renamedFrom && status.get(c.renamedFrom) === "deleted") union(c.path, c.renamedFrom);
  }
  // a renamed decision's sidecar travels in its decision's unit
  for (const c of moving) {
    const owner = sidecarOwner(c.path);
    if (owner && status.get(owner) === c.status) union(c.path, owner);
  }

  const groups = new Map<string, string[]>();
  for (const c of moving) groups.set(find(c.path), [...(groups.get(find(c.path)) ?? []), c.path]);
  const units = new Map<string, string[]>();
  for (const paths of groups.values()) {
    if (!bothHalves(paths)) continue;
    for (const path of paths) units.set(path, paths);
  }
  return units;
}

/**
 * Where every moved or renamed file came from (#182, #208): new path → old
 * path. A rename names it (`renamedFrom`); a move pairs a unit's added half
 * with the deleted half of the SAME file name (a decision and its tests
 * sidecar pair separately). Whatever compares a moved file with its
 * default-branch version — the release's decision impact — looks the previous
 * version up at the old path.
 */
export function moveSources(changes: ReadonlyArray<Movable>): Map<string, string> {
  const status = new Map(changes.map((c) => [c.path, c.status]));
  const renamedFrom = new Map(changes.flatMap((c) => (c.renamedFrom ? [[c.path, c.renamedFrom] as const] : [])));
  const fileName = (path: string): string => path.split("/").pop() ?? path;
  const sources = new Map<string, string>();
  for (const [path, unit] of moveUnits(changes)) {
    if (status.get(path) !== "added") continue;
    const named = renamedFrom.get(path);
    const from =
      named && unit.includes(named)
        ? named
        : unit.find((p) => status.get(p) === "deleted" && fileName(p) === fileName(path));
    if (from) sources.set(path, from);
  }
  return sources;
}

/** POST /api/repos/:fullName/release — release exactly the selected files.
 * Every entry must currently be changed vs origin (GET /changes), otherwise 409. */
export interface ReleaseFilesBody {
  /** repo-relative paths to ship (non-empty) */
  files: string[];
  /** optional human title — becomes the PR/commit subject and the branch slug */
  title?: string;
}

/**
 * POST /api/repos/:fullName/sync — hard-reset the repo's workspace onto
 * origin/<defaultBranch> ("load the latest state from main"). Unreleased live
 * edits (the dirty processes) are discarded, so the client confirms first.
 */
export interface SyncResult {
  /** the branch the workspace was reset onto (the repo's default branch) */
  branch: string;
  /** repo-relative paths whose content the reset changed or removed */
  changed: string[];
  /** the git ref in the workspace that keeps what the reset discarded
   *  (refs/designiq/discarded/<time>): an administrator can bring files back */
  kept?: string;
}

/** GET /api/repos/:fullName/sync — what "Load latest" would discard now */
export interface SyncPreview {
  branch: string;
  /** every repo-relative path with unreleased changes the reset would discard, sorted */
  discard: string[];
  /** the snapshot of what it would discard: POST it back to confirm exactly that */
  token: string;
}

/** POST /api/repos/:fullName/sync body: what the person was shown */
export interface SyncBody {
  /** the preview's token: anything changed since → 409 sync/changes-moved; absent: no
   *  check (older clients) */
  token?: string;
}

/**
 * POST /api/repos/:fullName/conflicts — resolve a catch-up conflict (#185):
 * `main` gives the file the default branch's version (only this file; its
 * unreleased edits are discarded), `workspace` keeps the local version and
 * clears the flag, so the next release deliberately replaces upstream's change.
 */
export interface ResolveConflictBody {
  /** repo-relative path of a file flagged `conflict` in GET /changes */
  path: string;
  keep: "main" | "workspace";
}

export interface ResolveConflictResult {
  path: string;
  keep: "main" | "workspace";
}

/** GET /api/repos/:fullName/conflicts?path=<path>: the two versions of a file in
 *  conflict, for the release dialog to show what differs: the default branch's and
 *  this workspace's. null: the file is not there on that side (deleted) */
export interface ConflictVersionsWire {
  path: string;
  main: string | null;
  workspace: string | null;
  /** the people who have the file open in a live session now (display names) */
  openBy: string[];
  /** the person asking is the only one who has it open (their own editor): taking
   *  main's version closes it, as they confirm, instead of being refused */
  openOnlyByYou: boolean;
}

/** POST /api/repos/:fullName/upstream: take the default branch's newer version
 *  of a file that is open in a live session (it waits until nobody has it open:
 *  UpstreamNotice) into its live document now, merged line by line with the
 *  edits made there since. 409 `upstream/conflict` where those edits changed
 *  the same lines: it keeps waiting */
export interface TakeUpstreamBody {
  path: string;
}

export interface TakeUpstreamResult {
  path: string;
  /** the live document had edits of its own: main's change was merged with them */
  merged: boolean;
}

/** GET /api/repos/:fullName/history?path=<model path>[&limit=<n>] — commits on
 * the default branch touching the file, newest first */
export interface FileCommitWire {
  /** full commit sha */
  sha: string;
  subject: string;
  /** message body below the subject line; "" when none */
  body: string;
  author: string;
  /** ISO-8601 author date */
  authoredAt: string;
}

/** GET /api/repos/:fullName/history/content?path=<model path>&sha=<sha> */
export interface FileAtCommitWire {
  sha: string;
  /** content-relative model path (the room path) */
  path: string;
  /** the file's full content at that commit */
  content: string;
}

/** one model element a todo is anchored to (id = anchor, name = creation-time
 *  snapshot) — the wire shape IS the codec's TodoElement (./todo-anchor.ts);
 *  changing that type changes the LIVE wire format */
export type TodoElementWire = TodoElement;

/** platform anchor of a todo — which model/file/elements it belongs to;
 *  the wire shape IS the codec's TodoAnchor (./todo-anchor.ts) */
export type TodoAnchorWire = TodoAnchor;

/** GET /api/repos/:fullName/todos[?notation=<id>&model=<id>] — one row per OPEN tracker item */
export interface TodoWire {
  /** tracker-native id as a string (GitHub/GitLab: issue number; Jira: "PROJ-123") */
  id: string;
  url: string;
  title: string;
  /** the author's description with the platform markup stripped ("" when none) */
  body: string;
  state: "open" | "done";
  /** null = no parseable anchor (e.g. created by hand in the tracker) */
  anchor: TodoAnchorWire | null;
  author: string | null;
  assignees: string[];
  createdAt: string;
}

/** GET /api/repos/:fullName/todo-types — the forms a todo can be filed with:
 *  the repo's issue templates and/or the built-in `Todo` (./todo-types.ts) */
export type TodoTypeWire = TodoType;

/** POST /api/repos/:fullName/todos — response is the created TodoWire */
export interface CreateTodoBody {
  title: string;
  body?: string;
  /** a TodoTypeWire id — omitted: the built-in `Todo` */
  type?: string;
  /** the type's field values, by field id (validateTodoFields) */
  fields?: TodoFieldValues;
  anchor: {
    /** the model's notation — absent: the file's, else a process first */
    notation?: string;
    /** model id (the file stem) — this or `file` */
    model?: string;
    file?: string;
    elements?: TodoElementWire[];
    processVersion?: string;
  };
}

/** GET /api/repos/:fullName/content?path=<model path> — the LIVE document content
 *  (the same Y.Text the collaborative rooms edit, read server-side). One route
 *  for EVERY editable document: a notation's file text in its own format (XML
 *  for bpmn/dmn, the OWM/.storm DSL, JSON) and the YAML sidecars next to it. */
export interface ContentWire {
  repo: string;
  /** content-relative model path (the room path) */
  path: string;
  /** the complete document text, whatever the notation's format is */
  content: string;
  /** @deprecated alias of `content` (#154) — kept for one release so clients
   *  written against the XML-named wire keep working; read `content` */
  xml: string;
  /** opaque optimistic-concurrency token — changes on ANY edit (incl. delete-only) */
  baseVersion: string;
}

/** PUT /api/repos/:fullName/content?path=… — request body. baseVersion is REQUIRED
 *  (from a prior GET); a stale one returns 409 ContentConflictWire instead of overwriting. */
export interface PutContentBody {
  /** the complete document text, whatever the notation's format is */
  content: string;
  baseVersion: string;
  /** "block" (default): ERROR findings refuse the save (422). "warn": findings
   * come back on the result instead — the modeler widget's autosave uses this,
   * mirroring the ws path, which has never gated live edits. */
  lint?: "block" | "warn";
  /** false: a stale baseVersion is answered with the conflict, never merged into
   *  the newer document (a caller that re-applies its edit itself, edit_process) */
  merge?: boolean;
}

/** the PUT body as accepted ON THE WIRE: `content`, or the pre-#154 `xml` alias
 *  (deprecated, one release). `content` wins when both are present. */
export type PutContentRequest = PutContentBody | (Omit<PutContentBody, "content"> & { /** @deprecated */ xml: string });

/** PUT success response */
export interface PutContentResultWire {
  path: string;
  /** the new token to continue editing against */
  baseVersion: string;
  /** validator WARN findings of the notation's platform check (non-blocking;
   *  [] when the path is no registered notation, e.g. a YAML sidecar) */
  warnings: string[];
  /** validator ERROR findings — only present on lint:"warn" saves, where they
   * inform instead of refusing */
  errors?: string[];
  /** true when the save was made against an older version: its change went into
   *  the document line by line, beside the edits made since (a 409 only when
   *  both changed the same lines). baseVersion then names the text the caller
   *  sent, so its next save against it is merged again and keeps the edits made
   *  meanwhile; read the document to continue from the merged state */
  merged?: true;
}

/** PUT 409 — the document changed since the client's read */
export interface ContentConflictWire {
  error: string;
  code: "content/conflict";
  path: string;
  /** re-derive the edit against this and retry with the fresh baseVersion */
  currentContent: string;
  /** @deprecated alias of `currentContent` (#154, one release) */
  currentXml: string;
  baseVersion: string;
}

/** one peer of a model's live room — what the MCP get_presence tool answers
 *  per person (and per AI client) with the model open right now */
export interface PresencePeerWire {
  name: string;
  /** "agent" = an AI client acting for someone (server-asserted, see
   *  @designiq/contracts/live PresenceUser.kind) */
  kind: "human" | "agent";
  /** the caller's OWN human presence — the person an agent acts for. Matched
   *  server-side on the ws connection's login, never on the payload. */
  you: boolean;
  /** selected element ids — a human's selection; for an agent, the elements
   *  its last save changed */
  selection: string[];
  /** pointer in model coordinates (the DI space); null = off-canvas / none */
  cursor: { x: number; y: number } | null;
}

/** get_presence — who is in a model's live room; empty when nobody has it open */
export interface RoomPresenceWire {
  repo: string;
  path: string;
  peers: PresencePeerWire[];
}

/** designIQ local (ADR 0010): the arguments of every app-only call a widget makes
 *  to the local server about one model (`get_model_content`, `save_model_content`,
 *  `model_version`, `get_decision_tests`, `save_decision_tests`), next to that
 *  tool's own fields (`content`, `baseVersion`, `lint`, …); `widget_list_models`,
 *  `widget_list_folder` and `widget_create_model` take their own
 *  (WidgetListModelsArgs, WidgetListFolderArgs, WidgetCreateModelArgs). The Live
 *  Host never sees them. */
export interface LocalAppCallArgs {
  /** WidgetBootWire.widgetKey; a call without the right key is refused */
  widgetKey: string;
  /** the root id from the first read's ContentWire.repo; absent on that first read */
  repo?: string;
  /** the open call's `root` argument, passed through on the first read when the model gave one */
  root?: string;
  /** designIQ local: the folder the modeler's record or its open result named (an absolute content root), on a
   *  read that names no root id yet. Read from that very folder while it holds a designiq.yml, refused otherwise:
   *  never searched upward as `root` is, so a folder renamed, moved or without its designiq.yml opens no parent
   *  folder's model */
  exactRoot?: string;
  /** repo-relative model path */
  path: string;
  /** the widget's registry notation, on a read: a path of another notation is
   *  refused (path/wrong-notation), so a modeler never loads, and then autosaves
   *  over, another notation's file */
  notation?: string;
}

/** designIQ local (ADR 0010): the arguments of the app-only `get_model_content`.
 *  A model near the size cap is answered in parts (LocalContentWire.next): the
 *  widget asks for each later part with `from`, the root id of the first part's
 *  answer as `repo` */
export interface LocalContentArgs extends LocalAppCallArgs {
  /** where the part starts, in UTF-16 code units into the text: a part's `next`; absent for the first */
  from?: number;
}

/** designIQ local (ADR 0010): the app-only `get_model_content` answer. The
 *  Live Host's ContentWire without its `xml` alias, one part of the text at a
 *  time: each answer stays well inside the 10 MiB an MCP client's stdio reader
 *  takes in one message, which a model near the size cap would not with its text
 *  whole (escaped twice, as JSON in the tool result's text block). A text that
 *  fits is one part, without `next`. A later part of another `baseVersion` than
 *  the first's means the file changed in between: the read starts over
 *  (readInParts of @designiq/mcp-kit) */
export interface LocalContentWire extends Omit<ContentWire, "content" | "xml"> {
  /** this part of the text, from the asked `from` on; the whole text when `next` is absent */
  content: string;
  /** where the next part starts (LocalContentArgs.from); absent on the last part */
  next?: number;
}

/** designIQ local (ADR 0010): the app-only `save_model_content` answer once the
 *  text is written: the Live Host's {ok: true, ...PutContentResultWire}. A save
 *  whose text is written is never answered as failed: when its findings would
 *  not fit one message of the connection (an MCP client's stdio reader takes 10
 *  MiB), the first ones are listed and `omitted` counts the rest */
export interface LocalSaveResultWire extends PutContentResultWire {
  ok: true;
  /** the findings left out of `errors` and `warnings`; absent when every one is listed */
  omitted?: { errors: number; warnings: number };
}

/** designIQ local (ADR 0010): the app-only `save_model_content` conflict. The
 *  Live Host's shape, but `currentContent` only when the answer still fits one
 *  part of get_model_content (LocalContentWire): near the size cap it is left out
 *  and the widget reads the file's text in parts */
export interface LocalSaveConflictWire {
  ok: false;
  conflict: true;
  path: string;
  /** the file's text now; absent when it would not fit one answer */
  currentContent?: string;
  /** the file's version now */
  baseVersion: string;
  message: string;
}

/** designIQ local (ADR 0010): the app-only `model_version` answer, which an open
 *  widget polls while it is visible (and reads on focus) to reload a clean model
 *  that changed on disk */
export interface ModelVersionWire {
  /** the root id, as in ContentWire.repo */
  repo: string;
  path: string;
  /** the file's current version token (ContentWire.baseVersion); null when the file is gone */
  baseVersion: string | null;
}

/** designIQ local (ADR 0010): the arguments of the app-only `widget_list_models`,
 *  which the modeler's "Open…" filter calls: the models of the folder the widget
 *  loaded from, of one notation or of every one. `widgetKey`, `repo` and `root`
 *  as on every app-only read (LocalAppCallArgs); a Live Host may implement it
 *  later with the same shapes */
export interface WidgetListModelsArgs extends Omit<LocalAppCallArgs, "path" | "notation"> {
  /** a registry notation: only its models are listed, and one no modeler opens
   *  is refused; absent: the models of every notation (the tree's filter) */
  notation?: string;
  /** the filter text: only the models whose path or name holds every word of
   *  it, in any letter case and either Unicode composition (the rule the widget
   *  filters by itself); absent or
   *  blank: every model. The widget sends it as the user types, so every model
   *  stays reachable by typing */
  query?: string;
}

/** one model of the `widget_list_models` answer: what the picker shows, never
 *  the file's text and never its findings */
export interface WidgetModelWire {
  /** repo-relative, "/"-separated, as list_models gives it */
  path: string;
  /** the registry notation id */
  notation: string;
  /** the model's own title, one line; null when it has none or does not read */
  name: string | null;
}

/** designIQ local (ADR 0010): the app-only `widget_list_models` answer: the
 *  models of one notation, or of every one, in the models folder (that match the
 *  query), sorted by path, one per notation and stem (the duplicates rule of
 *  list_models); the first 500 at most, and fewer when their rows would pass
 *  100,000 bytes of JSON, so an answer stays far below the size at which a
 *  widget's tool result breaks */
export interface WidgetListModelsWire {
  /** the root id, as in ContentWire.repo */
  repo: string;
  /** the folder's absolute path */
  root: string;
  models: WidgetModelWire[];
  /** the models that match and are not in `models`; 0 when it holds every one */
  more: number;
}

/** designIQ local (ADR 0010): the arguments of the app-only `widget_list_folder`,
 *  which the modeler's "Open…" tree calls for each folder it opens: one folder of
 *  the models folder the widget loaded from. `widgetKey`, `repo` and `root` as on
 *  every app-only read (LocalAppCallArgs); a Live Host may implement it later
 *  with the same shapes */
export interface WidgetListFolderArgs extends Omit<LocalAppCallArgs, "path" | "notation"> {
  /** a folder an earlier answer named (WidgetFolderEntryWire.path), repo-relative
   *  and "/"-separated, gated as list_models' folder is; absent: the models folder */
  folder?: string;
}

/** one folder of a `widget_list_folder` answer */
export interface WidgetFolderEntryWire {
  /** repo-relative, "/"-separated: the `folder` that lists it */
  path: string;
  /** the models in it and in every folder below it, of every notation */
  models: number;
}

/** designIQ local (ADR 0010): the app-only `widget_list_folder` answer: the
 *  folders directly in the listed folder that hold models (hidden and
 *  node_modules folders never do), by path, then its own models of every
 *  notation, by path, one per notation and stem (the duplicates rule of
 *  list_models); paths, notations and names, never a file's text and never its
 *  findings. Within widget_list_models' caps: 500 rows at most, folders and
 *  models together, and fewer when they would pass 100,000 bytes of JSON */
export interface WidgetFolderWire {
  /** the root id, as in ContentWire.repo */
  repo: string;
  /** the folder's absolute path */
  root: string;
  /** the folder listed, repo-relative ("." for the repository's root, a models folder `.`) */
  folder: string;
  folders: WidgetFolderEntryWire[];
  models: WidgetModelWire[];
  /** the folders that are not in `folders`: past the caps, or one the tree could not
   *  open (the folder gate refuses its name: a backslash or a control character in it),
   *  whose models only widget_list_models finds; 0 when it holds every one */
  moreFolders: number;
  /** the models directly in the folder that are not in `models`; 0 when it holds every one */
  more: number;
  /** the models folder's answer from designIQ local only: models of this folder its
   *  modelers showed or Claude opened most recently on this computer, newest first, at
   *  most 6, of every notation a designIQ modeler opens (each modeler's record keeps the
   *  models it showed; a Markdown document or a board never shows there). Only
   *  models the listing holds, in its spelling and with their names, within the same
   *  100,000 bytes; absent for any other folder and when there is none */
  recent?: WidgetModelWire[];
}

/** designIQ local (ADR 0010): the arguments of the app-only `widget_create_model`,
 *  which the modeler's "New …" calls: a new model of a notation a designIQ
 *  modeler opens (the widget's own, or another the user chose) from
 *  create_model's starter text, gated as create_model is */
export interface WidgetCreateModelArgs extends Omit<LocalAppCallArgs, "repo" | "notation"> {
  /** the root id the widget loaded from: a write needs it, as save_model_content does */
  repo: string;
  /** the new model's registry notation, one a modeler opens: a path with another notation's extension is refused */
  notation: string;
  /** the model's title; the file stem when absent or blank */
  title?: string;
}

/** designIQ local (ADR 0010): the app-only `widget_create_model` answer */
export interface WidgetCreateModelWire {
  /** the root id, as in ContentWire.repo */
  repo: string;
  /** the new model, repo-relative */
  path: string;
  /** the new file's version token (as ContentWire.baseVersion) */
  version: string;
  /** the registry notation id */
  notation: string;
  /** the folder's absolute path */
  root: string;
}

/** designIQ local only (ADR 0010): the arguments of the app-only `widget_modeler_state`,
 *  which a modeler calls with the modeler id its open result names (modelerIdOf of
 *  @designiq/contracts/modeler) to learn what it showed last, from the record designIQ
 *  keeps on this computer. No notation: a modeler opens a model of every notation a
 *  modeler opens and asks before it knows the one it shows. The Live Host has no such tool */
export interface WidgetModelerStateArgs {
  /** WidgetBootWire.widgetKey; a call without the right key is refused */
  widgetKey: string;
  /** the modeler id (isModelerId of @designiq/contracts/modeler) */
  modeler: string;
}

/** designIQ local only (ADR 0010): the arguments of the app-only `widget_modeler_moved`,
 *  which a modeler calls each time it lands on a model: the model it shows now and how
 *  it got there (ModelerVia of @designiq/contracts/modeler). The Live Host has no such tool */
export interface WidgetModelerMovedArgs extends WidgetModelerStateArgs {
  /** the registry notation of the engine that shows `path`, one a modeler opens */
  notation: string;
  /** the root id the widget loaded from (ContentWire.repo): a move is a write and needs it */
  repo: string;
  /** the model it shows now, repo-relative and "/"-separated, of the notation `notation` names */
  path: string;
  /** its first landing (`shown`), an open (Open…, a switch, New…) or Back */
  via: "shown" | "open" | "back";
}

/** designIQ local only (ADR 0010): the answer of `widget_modeler_state` and `widget_modeler_moved`:
 *  `known: false` when this computer keeps no record of that modeler (another computer, a record
 *  pruned, unreadable or written by a newer designIQ) or keeps one whose folder or designiq.yml is
 *  missing now (a stat that found nothing; one that failed otherwise is a refusal, no answer),
 *  else what the modeler shows, the model its open call named and its Back, paths only, each of
 *  any notation a modeler opens */
export type WidgetModelerStateWire =
  | { modeler: string; known: false }
  | {
      modeler: string;
      known: true;
      /** the folder's absolute path, as the open call resolved it: the modeler reads from there */
      root: string;
      /** the root id of `root`, as in ContentWire.repo */
      repo: string;
      /** the registry notation id of `opened`; `shows` and `back` may be of another one (each its path's) */
      notation: string;
      /** the model the open call named, repo-relative */
      opened: string;
      /** the model the modeler showed last, repo-relative */
      shows: string;
      /** the models Back returns to, newest first, at most BACK_MAX; never `shows` */
      back: string[];
    };

/** the boot payload the Live Host bakes into the modeler widgets' HTML
 *  (the __DESIGNIQ_BOOT__ marker, http/mcp.ts) — parsed back by the widgets'
 *  bridge.ts. The widget iframe is sandboxed on the HOST's origin, so this is
 *  its only source of instance facts. */
export interface WidgetBootWire {
  /** LIVE_MCP_READONLY — the widget mounts a viewer instead of the editor */
  readonly: boolean;
  /** the instance's public origin — the base for "Open in designIQ" deep links;
   *  absent when an older Live Host injects a pre-publicUrl payload */
  publicUrl?: string;
  /** designIQ local (ADR 0010): the key every app-only call carries as its
   *  `widgetKey` argument; never set by the Live Host */
  widgetKey?: string;
  /** designIQ local (ADR 0010): the model is a file on disk. No live session, no
   *  todo card, no deep link; the widget polls `model_version` for changes */
  local?: boolean;
}
