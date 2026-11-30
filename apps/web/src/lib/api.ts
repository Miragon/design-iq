/** Live-Host API client — session-based (git-provider OAuth), same-origin. */
import { api, ApiError } from "@designiq/api-client";
import type {
  AppConfig,
  ChangedFileWire,
  ConflictVersionsWire,
  ContentWire,
  CreateDecisionBody,
  CreateFolderBody,
  CreateModelBody,
  CreateProcessBody,
  CreateTodoBody,
  DecisionInfo,
  DeleteFolderBody,
  DeleteFolderResult,
  DeleteModelsBody,
  DeleteModelsResult,
  DuplicateModelBody,
  DuplicateModelResult,
  FavoriteWire,
  FileAtCommitWire,
  FileCommitWire,
  FolderListWire,
  FolderUsageWire,
  FolderWire,
  LogoutResult,
  Me,
  ModelInfo,
  ModelProblemsResultWire,
  ModelReferencesWire,
  MoveModelsBody,
  MoveModelsResult,
  ProcessInfo,
  ReleaseFilesBody,
  ReleaseResult,
  RenameFolderBody,
  RenameFolderResult,
  RenameModelBody,
  RenameModelResult,
  RepoInfo,
  RepoVisitWire,
  ResolveConflictBody,
  ResolveConflictResult,
  SyncBody,
  SyncPreview,
  SyncResult,
  TakeUpstreamBody,
  TakeUpstreamResult,
  TodoJobWire,
  TodoTypeWire,
  TodoWire,
  WsTicketBody,
  WsTicketWire,
} from "@designiq/contracts/live-host";
import type { TodoModelRef } from "@designiq/contracts/todo-anchor";

// re-export so app-internal `instanceof ApiError` call sites keep one import path
export { ApiError } from "@designiq/api-client";
export type { TodoModelRef } from "@designiq/contracts/todo-anchor";
// the wire types live in @designiq/contracts (the backend assembles them under
// `satisfies` checks) — re-exported so component imports keep one import path
export type {
  AppConfig,
  ChangedFileWire,
  ConflictVersionsWire,
  ContentWire,
  CreateDecisionBody,
  CreateFolderBody,
  CreateModelBody,
  CreateProcessBody,
  CreateTodoBody,
  DecisionInfo,
  DecisionTestsWire,
  DeleteFolderBody,
  DeleteFolderResult,
  DeleteModelsBody,
  DeleteModelsResult,
  DuplicateModelBody,
  DuplicateModelResult,
  FavoriteWire,
  FileAtCommitWire,
  FileCommitWire,
  FolderListWire,
  FolderUsageWire,
  FolderWire,
  GitHostId,
  InReviewWire,
  Me,
  ModelFindingWire,
  ModelInfo,
  ModelProblemsResultWire,
  ModelProblemsWire,
  ModelRef,
  ModelReferencesWire,
  MoveModelsBody,
  MoveModelsResult,
  ProcessInfo,
  ReferenceWire,
  ReleaseFilesBody,
  ReleaseResult,
  RenameFolderBody,
  RenameFolderResult,
  RenameModelBody,
  RenameModelResult,
  RepoInfo,
  RepoVisitWire,
  ResolveConflictBody,
  ResolveConflictResult,
  SyncPreview,
  SyncResult,
  TodoAnchorWire,
  TodoElementWire,
  TodoJobWire,
  TodoTypeWire,
  TodoWire,
} from "@designiq/contracts/live-host";

export const config = {
  // same origin as the page (single port; wss:// behind Fly TLS). Override with
  // VITE_LIVE_URL only for split-origin dev (e.g. the Vite proxy).
  wsUrl:
    (import.meta.env.VITE_LIVE_URL as string | undefined) ??
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`,
};

/** presence color, DETERMINISTIC per login — lives in the live contract now
 *  so the Live Host paints its agent presence from the same palette */
export { presenceColor } from "@designiq/contracts/live";

export const fetchConfig = (): Promise<AppConfig> => api("/api/config");
export const fetchMe = (): Promise<Me> => api("/api/me");
/** the pauses before each new try of a ticket the host could not give just then */
const TICKET_RETRY_MS: readonly number[] = [250, 500, 1000, 2000, 4000];

/**
 * The token a live connection signs in to `room` with: a single-use ticket the
 * session cookie asks for at each sign-in (POST /api/ws-ticket). The page holds no
 * credential of its own: the cookie is HttpOnly, and /api/me does not name the
 * session. A host that cannot give one just then (a 5xx while it restarts, a proxy
 * between deploys, no answer) is asked again after `pauses`; a person whose session
 * is valid is never told it ended for that. No ticket (a 401: the session ended, or
 * the host still away after the last pause) is "": the Live Host answers that join
 * like an ended session, and the sign-in follows (lib/queries.ts afterRoomRefused),
 * whose read of the session signs the room in again where it is still valid.
 */
export async function liveTicket(room: string, pauses: readonly number[] = TICKET_RETRY_MS): Promise<string> {
  for (let tries = 0; ; tries++) {
    try {
      const answer = await api<WsTicketWire>("/api/ws-ticket", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ room } satisfies WsTicketBody),
      });
      return answer.ticket;
    } catch (e) {
      // a 4xx is the host's answer (401: the session ended); a 5xx or no answer may pass
      const passing = !(e instanceof ApiError) || e.status >= 500;
      if (!passing || tries >= pauses.length) return "";
      await new Promise((resolve) => setTimeout(resolve, pauses[tries]));
    }
  }
}
/** the session ends, its live connections with it; `redirect`: the IdP's sign-out comes next */
export const logout = (): Promise<LogoutResult> => api("/api/logout", { method: "POST" });
export const fetchRepos = (refresh = false): Promise<RepoInfo[]> => api(`/api/repos${refresh ? "?refresh=1" : ""}`);
/** favorite (PUT) or un-favorite (DELETE) a repository — per user, idempotent */
export const writeFavorite = (repo: string, favorite: boolean): Promise<FavoriteWire> =>
  api(`/api/me/favorites/${repo}`, { method: favorite ? "PUT" : "DELETE" });
/** record that the person opened a repository (its page or an editor) */
export const recordVisit = (repo: string): Promise<RepoVisitWire> => api(`/api/me/recent/${repo}`, { method: "PUT" });
export const fetchProcesses = (repo: string): Promise<ProcessInfo[]> => api(`/api/repos/${repo}/processes`);
/** create a new process from the blank template; response is its ProcessInfo row */
export const createProcess = (repo: string, body: CreateProcessBody): Promise<ProcessInfo> =>
  api(`/api/repos/${repo}/processes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** create a model of ANY template-capable notation (#139) — wardley, team
 *  topology, markdown …; bpmn/dmn keep their typed creates above */
export const createModel = (repo: string, body: CreateModelBody): Promise<ModelInfo> =>
  api(`/api/repos/${repo}/models`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** decisions (.dmn files) under the repo's processes root */
export const fetchDecisions = (repo: string): Promise<DecisionInfo[]> => api(`/api/repos/${repo}/decisions`);
/** every model file of ANY registered notation — the superset of processes + decisions */
export const fetchModels = (repo: string): Promise<ModelInfo[]> => api(`/api/repos/${repo}/models`);
/** create a new decision from the blank template; response is its DecisionInfo row */
export const createDecision = (repo: string, body: CreateDecisionBody): Promise<DecisionInfo> =>
  api(`/api/repos/${repo}/decisions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** folders under the repo's processes root (recursive, includes empty ones) */
export const fetchFolders = (repo: string): Promise<FolderListWire> => api(`/api/repos/${repo}/folders`);
/** what a rename or a delete of a folder touches beyond its models (the boards that show an image in it) */
export const fetchFolderUsage = (repo: string, path: string): Promise<FolderUsageWire> =>
  api(`/api/repos/${repo}/folders?path=${encodeURIComponent(path)}`);
export const createFolder = (repo: string, body: CreateFolderBody): Promise<FolderWire> =>
  api(`/api/repos/${repo}/folders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** give a folder a new name, everything in it along (the boards that show a model in it follow) */
export const renameFolder = (repo: string, body: RenameFolderBody): Promise<RenameFolderResult> =>
  api(`/api/repos/${repo}/folders`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** delete a folder with everything in it */
export const deleteFolder = (repo: string, body: DeleteFolderBody): Promise<DeleteFolderResult> =>
  api(`/api/repos/${repo}/folders?path=${encodeURIComponent(body.path)}${body.closeTodos ? "&closeTodos=true" : ""}`, {
    method: "DELETE",
  });
/** move model files into another folder (a decision's tests sidecar follows) */
export const moveModels = (repo: string, body: MoveModelsBody): Promise<MoveModelsResult> =>
  api(`/api/repos/${repo}/move`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** give a model a new id (= file stem); callers follow, an open model's editors too */
export const renameModel = (repo: string, body: RenameModelBody): Promise<RenameModelResult> =>
  api(`/api/repos/${repo}/rename`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** copy a model's live content into the same folder under a new id */
export const duplicateModel = (repo: string, body: DuplicateModelBody): Promise<DuplicateModelResult> =>
  api(`/api/repos/${repo}/duplicate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** delete model files, all or nothing (a decision's tests sidecar goes along) */
export const deleteModels = (repo: string, body: DeleteModelsBody): Promise<DeleteModelsResult> =>
  api(`/api/repos/${repo}/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** which models point at each of `paths` */
export const fetchReferences = (repo: string, paths: string[]): Promise<ModelReferencesWire[]> =>
  api(`/api/repos/${repo}/references?${paths.map((p) => `path=${encodeURIComponent(p)}`).join("&")}`);
/** what "Load latest" would discard now (every file, fresh from the host) */
export const fetchSyncPreview = (repo: string): Promise<SyncPreview> => api(`/api/repos/${repo}/sync`);
/** hard-reset the repo's workspace onto origin/<default> — discards unreleased live
 *  edits; `token` is the preview the person confirmed (anything changed since → 409
 *  sync/changes-moved) */
export const syncRepo = (repo: string, token: string): Promise<SyncResult> =>
  api(`/api/repos/${repo}/sync`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token } satisfies SyncBody),
  });
export const releaseProcess = (repo: string, id: string): Promise<ReleaseResult> =>
  api(`/api/repos/${repo}/release/${encodeURIComponent(id)}`, { method: "POST" });
/** the validator's findings of the LIVE model at `path` (the editor's Problems indicator) */
export const fetchProblems = (repo: string, path: string): Promise<ModelProblemsResultWire> =>
  api(`/api/repos/${repo}/problems?path=${encodeURIComponent(path)}`);
/** every file differing from origin — the release dialog's selection pool */
export const fetchChanges = (repo: string): Promise<ChangedFileWire[]> => api(`/api/repos/${repo}/changes`);
/** resolve a catch-up conflict: take main's version of the file, or keep the workspace's */
export const resolveConflict = (repo: string, body: ResolveConflictBody): Promise<ResolveConflictResult> =>
  api(`/api/repos/${repo}/conflicts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** a conflict's two versions (main's and the workspace's) and who has the file open */
export const fetchConflictVersions = (repo: string, path: string): Promise<ConflictVersionsWire> =>
  api(`/api/repos/${repo}/conflicts?path=${encodeURIComponent(path)}`);
/** take main's newer version of a file open live into its room now (it waits until nobody has it open) */
export const takeUpstream = (repo: string, body: TakeUpstreamBody): Promise<TakeUpstreamResult> =>
  api(`/api/repos/${repo}/upstream`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** release exactly the selected changed files as one PR */
export const releaseFiles = (repo: string, body: ReleaseFilesBody): Promise<ReleaseResult> =>
  api(`/api/repos/${repo}/release`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** the LIVE content of any editable document in the repo, plus its baseVersion.
 *  Used for SIBLING files the editor does not itself have open — a decision's
 *  `<stem>.tests.yaml`, say. Throws ApiError 404 when the file does not exist. */
export const fetchContent = (repo: string, path: string): Promise<ContentWire> =>
  api(`/api/repos/${repo}/content?path=${encodeURIComponent(path)}`);

/** the backend's hard cap on history length — a full response means truncation */
export const HISTORY_LIMIT = 200;
/** default-branch commits touching one model file, newest first */
export const fetchFileHistory = (repo: string, path: string): Promise<FileCommitWire[]> =>
  api(`/api/repos/${repo}/history?path=${encodeURIComponent(path)}&limit=${HISTORY_LIMIT}`);
/** the file's content at one commit — the Compare/Restore source */
export const fetchFileAtCommit = (repo: string, path: string, sha: string): Promise<FileAtCommitWire> =>
  api(`/api/repos/${repo}/history/content?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(sha)}`);
/** open todos of a repo, optionally narrowed to one model */
export const fetchTodos = (repo: string, model?: TodoModelRef): Promise<TodoWire[]> =>
  api(
    `/api/repos/${repo}/todos${model ? `?notation=${encodeURIComponent(model.notation)}&model=${encodeURIComponent(model.id)}` : ""}`,
  );
/** the forms a todo can be filed with: the repo's issue templates and/or the built-in `Todo` */
export const fetchTodoTypes = (repo: string): Promise<TodoTypeWire[]> => api(`/api/repos/${repo}/todo-types`);
export const createTodo = (repo: string, body: CreateTodoBody): Promise<TodoWire> =>
  api(`/api/repos/${repo}/todos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
/** close (resolve) a todo in its tracker — errors (403 permission, 501 no tracker) carry actionable messages */
export const closeTodo = (repo: string, id: string): Promise<{ ok: true }> =>
  api(`/api/repos/${repo}/todos/${encodeURIComponent(id)}/close`, { method: "POST" });
/** background todo work of a repo — a renamed model's todos moving, a deleted one's closing */
export const fetchTodoJobs = (repo: string): Promise<TodoJobWire[]> => api(`/api/repos/${repo}/todo-jobs`);
/** run a failed todo job again */
export const retryTodoJob = (repo: string, id: string): Promise<TodoJobWire> =>
  api(`/api/repos/${repo}/todo-jobs/retry`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
