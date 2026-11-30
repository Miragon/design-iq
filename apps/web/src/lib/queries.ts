import { isSignedOut, queryDefaults } from "@designiq/api-client";
import { isGoneRefusal, SESSION_EXPIRED } from "@designiq/contracts/live";
import { anchorModel } from "@designiq/contracts/todo-anchor";
import {
  keepPreviousData,
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";

import {
  ApiError,
  closeTodo,
  createDecision,
  type CreateDecisionBody,
  createFolder,
  createModel,
  type CreateModelBody,
  createProcess,
  type CreateProcessBody,
  createTodo,
  type CreateTodoBody,
  type DecisionInfo,
  deleteFolder,
  type DeleteFolderBody,
  deleteModels,
  type DeleteModelsBody,
  duplicateModel,
  type DuplicateModelBody,
  fetchChanges,
  fetchConfig,
  fetchConflictVersions,
  fetchDecisions,
  fetchFileHistory,
  fetchFolders,
  fetchFolderUsage,
  fetchMe,
  fetchModels,
  fetchProblems,
  fetchProcesses,
  fetchReferences,
  fetchRepos,
  fetchTodoJobs,
  fetchTodos,
  fetchTodoTypes,
  type FolderListWire,
  logout,
  type ModelInfo,
  moveModels,
  type MoveModelsBody,
  type ProcessInfo,
  recordVisit,
  releaseFiles,
  type ReleaseFilesBody,
  renameFolder,
  type RenameFolderBody,
  renameModel,
  type RenameModelBody,
  type RepoInfo,
  resolveConflict,
  type ResolveConflictBody,
  retryTodoJob,
  syncRepo,
  takeUpstream,
  type TodoModelRef,
  type TodoWire,
  writeFavorite,
} from "@/lib/api";
import { defaultBranchLookup } from "@/lib/default-branch";
import { type RequestWords, requestWords } from "@/lib/git-host";
import { PersonalOverlay } from "@/lib/personal";
import {
  clearRepoSnapshot,
  dropLegacyRepoSnapshot,
  persistRepoSnapshots,
  readRepoSnapshot,
} from "@/lib/repos-snapshot";
import { navigation, signOut } from "@/lib/sign-out";
import { followTodoJob, stopTodoJobs, todoJobsInterval } from "@/lib/todo-jobs";
import { editorChanges } from "@/lib/unconfirmed-changes";

/**
 * The one way a 401 ends the session in the page (review M70): the session is
 * read again, and its 401 hands the page to the root layout's sign-in, or to
 * its banner where an editor holds changes (routes/root.tsx). Every query and
 * mutation goes through it (the caches' onError below); a call outside them
 * (the favorite toggle, the forced repository refresh) calls it itself. True
 * when `error` was the session's end, so the caller says nothing more.
 */
export function sessionEnded(error: unknown): boolean {
  if (!isSignedOut(error)) return false;
  void queryClient.invalidateQueries({ queryKey: ["me"] });
  return true;
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // the session's own 401 IS the signed-out state: reading it again on it would loop
    onError: (error, query) => {
      if (query.queryKey[0] !== "me") sessionEnded(error);
    },
  }),
  mutationCache: new MutationCache({ onError: (error) => void sessionEnded(error) }),
  defaultOptions: {
    queries: {
      ...queryDefaults, // transient failures retried; a 401 surfaces immediately (→ login)
      staleTime: 30_000,
    },
  },
});
persistRepoSnapshots(queryClient);
dropLegacyRepoSnapshot();

/** current session identity + ws token; errors (401) drive the login gate */
export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: fetchMe });
}

export function useConfig() {
  return useQuery({ queryKey: ["config"], queryFn: fetchConfig });
}

/** favorite toggles + visits ahead of the repository list (#213, lib/personal.ts) */
const personal = new PersonalOverlay();

/** GET /api/repos — the query's own fetches and the overview's forced
 *  refresh. Once the answer is in the cache, the toggles the server had
 *  confirmed before this request was sent are part of it (settle runs a
 *  task later, so the overlay never drops a toggle the cache does not show yet). */
export async function loadRepos(refresh: boolean): Promise<RepoInfo[]> {
  const startedAt = Date.now();
  const list = await fetchRepos(refresh);
  setTimeout(() => personal.settle(startedAt), 0);
  return list;
}

/** the ["repos"] query as each of its readers starts it: from the list of the
 *  last visit (#212), dated 0 */
function reposQuery(login: string | undefined) {
  return {
    queryKey: ["repos"],
    queryFn: () => loadRepos(false),
    initialData: () => (login ? readRepoSnapshot(login)?.repos : undefined),
    initialDataUpdatedAt: 0,
  };
}

/** connected repositories (a forced registry re-sync is a view-level action).
 *  Starts from the list of the last visit (#212): rendered at once, and always
 *  stale (dated 0), so every page load revalidates in the background — even a
 *  reload seconds after the last fetch, the gesture people use to see a
 *  colleague's new live session. Every view renders behind the login gate —
 *  the login is known. The person's favorite toggles and visits of this tab
 *  ride on top of whatever list landed (#213). */
export function useRepos() {
  const login = useMe().data?.user.login;
  const version = useSyncExternalStore(personal.subscribe, personal.getVersion);
  // a new function per overlay change — TanStack re-runs select exactly then
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version IS the dependency
  const select = useCallback((list: RepoInfo[]) => personal.apply(list), [version]);
  return useQuery({ ...reposQuery(login), select });
}

/** the repository's default branch, for an editor that reads links to it on
 *  GitHub (`enabled`): from the repository list at hand, which it loads only
 *  when there is none (lib/default-branch.ts) */
export function useDefaultBranch(repo: string, enabled: boolean): string | undefined {
  const login = useMe().data?.user.login;
  const lookup = useMemo(() => defaultBranchLookup(repo), [repo]);
  return useQuery({ ...reposQuery(login), ...lookup, enabled }).data;
}

/** the favorite toggle (#213): optimistic, written per repository in order,
 *  rolled back with a toast when the server refuses (the 101st favorite, a
 *  lost access). Deliberately no invalidation of ["repos"] — see lib/personal.ts. */
export function useToggleFavorite() {
  return useCallback((repo: string, favorite: boolean) => {
    personal.toggle(repo, favorite, writeFavorite).catch((e: unknown) => {
      if (sessionEnded(e)) return;
      toast.error(
        favorite ? `Could not add ${repo} to your favorites` : `Could not remove ${repo} from your favorites`,
        {
          description: e instanceof Error ? e.message : undefined,
        },
      );
    });
  }, []);
}

/** visits recorded by this tab — at most one request per repository and minute
 *  (the server keeps one per minute anyway) */
const recordedAt = new Map<string, number>();

/** record that the person opened `repo` (its page or an editor) — from a
 *  component effect, never a route loader: with defaultPreload "intent" a
 *  loader would also run on hover. Failures stay quiet; the page shows its own. */
export function useRecordVisit(repo: string) {
  useEffect(() => {
    if (!repo.includes("/")) return;
    const k = repo.toLowerCase();
    if (Date.now() - (recordedAt.get(k) ?? 0) < 60_000) return;
    recordedAt.set(k, Date.now());
    recordVisit(repo).then(
      (visit) => personal.visited(visit.fullName, visit.lastOpenedAt),
      () => recordedAt.delete(k),
    );
  }, [repo]);
}

/**
 * A repository's lists as its page shows them (review M73): what colleagues or
 * an assistant change (a new model, a rename, a model opened or changed, which
 * the status badges and the Load latest gate read) shows up within half a
 * minute while the page is in view, and at once when the window gets the
 * focus back. Polled only while the tab is visible (TanStack's default), so a
 * page in a background tab costs the host nothing.
 */
export const LIVE_LIST = { refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 5_000 } as const;

/** `live`: the repository page's lists (LIVE_LIST); an editor reads them as they are */
interface ListOptions {
  live?: boolean;
}

export function useProcesses(repo: string, { live = false }: ListOptions = {}) {
  return useQuery({
    queryKey: ["processes", repo],
    queryFn: () => fetchProcesses(repo),
    enabled: repo.length > 0,
    ...(live ? LIVE_LIST : {}),
  });
}

/** decisions (.dmn files) under the repo's processes root */
export function useDecisions(repo: string, { live = false }: ListOptions = {}) {
  return useQuery({
    queryKey: ["decisions", repo],
    queryFn: () => fetchDecisions(repo),
    enabled: repo.length > 0,
    ...(live ? LIVE_LIST : {}),
  });
}

/** every model file of ANY registered notation under the repo's models root */
export function useModels(repo: string, { live = false }: ListOptions = {}) {
  return useQuery({
    queryKey: ["models", repo],
    queryFn: () => fetchModels(repo),
    enabled: repo.length > 0,
    ...(live ? LIVE_LIST : {}),
  });
}

/** the repository's model lists as this tab holds them now (its models, its processes'
 *  models), read without loading anything: where an editor closing finds that its model
 *  moved (lib/carry-over.ts listedMove) */
export function cachedModelLists(
  qc: QueryClient,
  repo: string,
): Array<Array<{ path: string; notation: string; id: string }>> {
  const models = qc.getQueryData<ModelInfo[]>(["models", repo]);
  const processes = qc.getQueryData<ProcessInfo[]>(["processes", repo]);
  return [
    ...(models ? [models] : []),
    ...(processes
      ? [processes.flatMap((p) => p.models.map((m) => ({ path: m.path, notation: m.notation, id: p.id })))]
      : []),
  ];
}

/** create a decision from the blank template — cache seeding mirrors
 *  useCreateProcess (the repo view renders from the cached decision list) */
export function useCreateDecision(repo: string) {
  return useCreateModel(repo, "decisions", (body: CreateDecisionBody) => createDecision(repo, body));
}

/** create a model of ANY template-capable notation (#139) — same cache policy
 *  against the registry-wide "models" list the repo view renders from */
export function useCreateNotationModel(repo: string) {
  return useCreateModel(repo, "models", (body: CreateModelBody) => createModel(repo, body));
}

/** the shared create-mutation cache policy: seed the kind's list, then refetch
 *  it, the folder tree (a brand-new folder) and the repo overview — decision
 *  creates used to SKIP the repos invalidation, which becomes real staleness
 *  now that RepoInfo carries decisionCount/dirty decisions */
function useCreateModel<TBody, TInfo extends { id: string; path?: string }>(
  repo: string,
  key: "processes" | "decisions" | "models",
  mutationFn: (body: TBody) => Promise<TInfo>,
) {
  const qc = useQueryClient();
  // seed identity: the models list holds EVERY notation and its ids are only
  // unique PER NOTATION (a wardley 'order' lives beside order.bpmn) — dedupe
  // by path where the row carries one; process rows (no `path`) keep the id
  const identity = (row: TInfo): string => row.path ?? row.id;
  return useMutation({
    mutationFn,
    onSuccess: (created) => {
      qc.setQueryData<TInfo[]>([key, repo], (old) =>
        old ? (old.some((m) => identity(m) === identity(created)) ? old : [...old, created]) : [created],
      );
      void qc.invalidateQueries({ queryKey: [key, repo] });
      // the registry-wide models list contains EVERY kind — a typed create
      // (process/decision) belongs in it too, so it must never stay stale
      if (key !== "models") void qc.invalidateQueries({ queryKey: ["models", repo] });
      void qc.invalidateQueries({ queryKey: ["folders", repo] }); // the folder may be brand-new too
      void qc.invalidateQueries({ queryKey: ["repos"] }); // process/decision/dirty counts changed
    },
  });
}

/** the release dialog's selection pool — refetched on every open (the shared
 *  workspace moves under live edits, a 30s-stale list would mislead) */
/**
 * The validator's findings of the live model at `path` (review M20): asked
 * again whenever `revision` moves (the editor bumps it once the edits pause).
 * The last answer stays on screen while the next one loads.
 */
export function useModelProblems(repo: string, path: string, revision: number, enabled: boolean) {
  return useQuery({
    queryKey: ["problems", repo, path, revision],
    queryFn: () => fetchProblems(repo, path),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  });
}

export function useChanges(repo: string, enabled: boolean) {
  return useQuery({
    queryKey: ["changes", repo],
    queryFn: () => fetchChanges(repo),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** the words of the repository's git host for a release (lib/git-host.ts): a GitLab's
 *  merge request, a GitHub's pull request. From the repository list at hand */
export function useRequestWords(repo: string): RequestWords {
  const login = useMe().data?.user.login;
  const provider = useQuery({
    ...reposQuery(login),
    select: (list: RepoInfo[]) => list.find((r) => r.fullName === repo)?.provider,
  }).data;
  // while the list loads (or on an older Live Host): the one git host it is connected to
  const hosts = useConfig().data?.gitHosts;
  return requestWords(provider ?? (hosts?.length === 1 ? hosts[0] : undefined));
}

/** a conflict's two versions and who has the file open, for the release dialog's conflict row */
export function useConflictVersions(repo: string, path: string, enabled: boolean) {
  return useQuery({
    queryKey: ["conflict-versions", repo, path],
    queryFn: () => fetchConflictVersions(repo, path),
    enabled,
    staleTime: 0,
  });
}

/** take main's newer version of a file open live into its room now (lib/api.ts takeUpstream) */
export function useTakeUpstream(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => takeUpstream(repo, { path }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["changes", repo] });
      for (const key of ["processes", "decisions", "models"]) void qc.invalidateQueries({ queryKey: [key, repo] });
    },
  });
}

/** release a file selection as one PR; the changes pool stays dirty until the
 *  PR merges and the workspace reconciles — refetch anyway to reflect deletes.
 *  The PR toast lives HERE (hook level): mutate-level callbacks are skipped
 *  once the dialog unmounted, and a created PR must never go unannounced. */
export function useReleaseFiles(repo: string) {
  const qc = useQueryClient();
  const words = useRequestWords(repo);
  return useMutation({
    mutationFn: (body: ReleaseFilesBody) => releaseFiles(repo, body),
    // refused for a conflict: the pool loads anew, so the dialog shows the
    // conflict rows to resolve in place
    onError: (e) => {
      if (e instanceof ApiError && e.code === "release/conflict")
        void qc.invalidateQueries({ queryKey: ["changes", repo] });
    },
    onSuccess: ({ pr }) => {
      toast.success("Release created", {
        description: pr,
        action: { label: `Open ${words.short}`, onClick: () => window.open(pr, "_blank") },
        duration: 15_000,
      });
      void qc.invalidateQueries({ queryKey: ["changes", repo] });
    },
  });
}

/** resolve a catch-up conflict (#185). Keeping the workspace's version only
 *  clears the flag; taking main's rewrites the file — so the model lists'
 *  dirty flags and the overview's counts may change too. */
export function useResolveConflict(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ResolveConflictBody) => resolveConflict(repo, body),
    onSuccess: (_result, body) => {
      void qc.invalidateQueries({ queryKey: ["changes", repo] });
      if (body.keep === "main") {
        for (const key of ["processes", "decisions", "models"]) void qc.invalidateQueries({ queryKey: [key, repo] });
        void qc.invalidateQueries({ queryKey: ["repos"] });
      }
    },
  });
}

/** folders under the repo's processes root — the repo view shows them as rows
 *  (empty ones included, so a just-created folder survives a reload) */
export function useFolders(repo: string, { live = false }: ListOptions = {}) {
  return useQuery({
    queryKey: ["folders", repo],
    queryFn: () => fetchFolders(repo),
    enabled: repo.length > 0,
    ...(live ? LIVE_LIST : {}),
  });
}

/** what a rename or a delete of the folder touches beyond its models, asked as its dialog opens */
export function useFolderUsage(repo: string, path: string) {
  return useQuery({
    queryKey: ["folder-usage", repo, path],
    queryFn: () => fetchFolderUsage(repo, path),
    enabled: repo.length > 0 && path.length > 0,
    staleTime: 0,
  });
}

/** create a folder; the response is authoritative — seed it into the folder
 *  list right away (same rationale as useCreateTodo) and reconcile via refetch */
export function useCreateFolder(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => createFolder(repo, { path }),
    onSuccess: (created) => {
      // creating a folder only succeeds in a content repo, so seed isContentRepo
      qc.setQueryData<FolderListWire>(["folders", repo], (old) => {
        const folders = old?.folders ?? [];
        if (folders.includes(created.path)) return old;
        return { isContentRepo: true, folders: [...folders, created.path].sort() };
      });
      void qc.invalidateQueries({ queryKey: ["folders", repo] });
    },
  });
}

/** rename a folder, everything in it along: every listing that shows a path changes */
export function useRenameFolder(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RenameFolderBody) => renameFolder(repo, body),
    onSuccess: () => invalidateModelLists(qc, repo),
  });
}

/** delete a folder with everything in it; its models' todos may close in the background */
export function useDeleteFolder(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DeleteFolderBody) => deleteFolder(repo, body),
    onSuccess: (result) => {
      invalidateModelLists(qc, repo);
      for (const job of result.todoJobs ?? []) followTodoJob(repo, job, qc);
    },
  });
}

/** move models into another folder (#182) — every listing that shows a path
 *  changes (the rows, the folder counts, the release pool) */
export function useMoveModels(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MoveModelsBody) => moveModels(repo, body),
    onSuccess: () => {
      for (const key of ["processes", "decisions", "models", "folders", "changes"]) {
        void qc.invalidateQueries({ queryKey: [key, repo] });
      }
      void qc.invalidateQueries({ queryKey: ["repos"] }); // a moved model is dirty — the dirty count changed
    },
  });
}

/** every listing a model's path or id shows up in — after a rename, duplicate
 *  or delete all of them are stale (rows, folder counts, the release pool,
 *  the overview's counts) */
export function invalidateModelLists(qc: ReturnType<typeof useQueryClient>, repo: string): void {
  for (const key of ["processes", "decisions", "models", "folders", "changes", "references"]) {
    void qc.invalidateQueries({ queryKey: [key, repo] });
  }
  void qc.invalidateQueries({ queryKey: ["repos"] });
}

/**
 * What a room of `repo` the Live Host refused with `reason` asks of this tab's data
 * (components/live-editor.tsx, its own room): an ended session is read again, so the
 * root layout offers the sign-in; a file that is gone (renamed, moved or deleted while
 * this tab's socket was down, so no moved notice reached it) has the model lists load
 * anew, so the screen follows a move to the model's new path (routes/editor.tsx) and
 * the editor's teardown carries what it held there (lib/carry-over.ts listedMove).
 * Without it the lists loaded anew only on a browser `online` event, which a dropped
 * WebSocket alone (a host restart, a proxy's idle timeout, a VPN) never fires.
 */
export function afterRoomRefused(qc: ReturnType<typeof useQueryClient>, repo: string, reason: string): void {
  if (reason === SESSION_EXPIRED) void qc.invalidateQueries({ queryKey: ["me"] });
  if (isGoneRefusal(reason)) invalidateModelLists(qc, repo);
}

/** a model row in every cached list it belongs to — the create's seeding
 *  rationale: the response is authoritative, so the row (a duplicate's copy,
 *  a renamed model under its new name) shows up with the toast, not after
 *  the refetch; the invalidation reconciles */
function patchModelLists(
  qc: ReturnType<typeof useQueryClient>,
  repo: string,
  patch: {
    /** replace the row at `from` (a rename) — absent = append (a new model) */
    from?: string;
    row: ModelInfo;
  },
): void {
  const { from, row } = patch;
  const upsert = <T>(list: T[] | undefined, pathOf: (t: T) => string, next: T): T[] | undefined => {
    if (!list) return list;
    if (from === undefined) return list.some((t) => pathOf(t) === row.path) ? list : [...list, next];
    return list.map((t) => (pathOf(t) === from ? next : t));
  };
  const base = { repo: row.repo, id: row.id, name: row.name, folder: row.folder, dirty: true };
  qc.setQueryData<ModelInfo[]>(["models", repo], (old) =>
    upsert(old, (m) => m.path, { ...row, liveSessions: old?.find((m) => m.path === from)?.liveSessions ?? 0 }),
  );
  if (row.notation === "bpmn") {
    qc.setQueryData<ProcessInfo[]>(["processes", repo], (old) =>
      upsert(old, (p) => p.bpmn, {
        ...base,
        bpmn: row.path,
        models: [{ notation: "bpmn", path: row.path }],
        liveSessions: old?.find((p) => p.bpmn === from)?.liveSessions ?? 0,
      }),
    );
  }
  if (row.notation === "dmn") {
    qc.setQueryData<DecisionInfo[]>(["decisions", repo], (old) =>
      upsert(old, (d) => d.path, {
        ...base,
        path: row.path,
        liveSessions: old?.find((d) => d.path === from)?.liveSessions ?? 0,
      }),
    );
  }
}

/** rename a model (#208). The success toast lives HERE (hook level): renaming
 *  the open model sends its editor to the new path — the dialog unmounts
 *  mid-request, and a rename that rewrote other models must still say so. */
export function useRenameModel(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    // expectedTodos is client-side only: the count the dialog showed, for the
    // progress toast while the todo job still waits its turn
    mutationFn: ({ path, name }: RenameModelBody & { expectedTodos?: number }) => renameModel(repo, { path, name }),
    onSuccess: (result, body) => {
      if (result.todoJob) followTodoJob(repo, result.todoJob, qc, body.expectedTodos);
      const old = qc.getQueryData<ModelInfo[]>(["models", repo])?.find((m) => m.path === body.path);
      if (old)
        patchModelLists(qc, repo, {
          from: body.path,
          row: { ...old, id: result.id, name: result.id, path: result.path },
        });
      invalidateModelLists(qc, repo);
      const updated = result.updatedReferences.length;
      toast.success(`Renamed to '${result.id}'`, {
        description:
          result.failedReferences.length > 0
            ? `The link in ${result.failedReferences.join(", ")} could not be updated — fix it by hand.`
            : updated > 0
              ? `Updated the link in ${updated} model${updated === 1 ? "" : "s"}.`
              : undefined,
      });
    },
  });
}

/** duplicate a model (#209) — the copy is a new row in every list */
export function useDuplicateModel(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DuplicateModelBody) => duplicateModel(repo, body),
    onSuccess: ({ model }) => {
      patchModelLists(qc, repo, { row: model });
      invalidateModelLists(qc, repo);
    },
  });
}

/** delete models (#210) */
export function useDeleteModels(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DeleteModelsBody) => deleteModels(repo, body),
    onSuccess: (result) => {
      invalidateModelLists(qc, repo);
      for (const job of result.todoJobs ?? []) followTodoJob(repo, job, qc);
    },
  });
}

/** background todo work of a repo (#208/#210): polled every second while a
 *  job runs, so the Todos panel shows its progress; after a failure later
 *  each time, after a refusal no more (todoJobsInterval, review L27) */
export const todoJobsQuery = (repo: string, enabled = true) =>
  queryOptions({
    queryKey: ["todo-jobs", repo],
    queryFn: () => fetchTodoJobs(repo),
    enabled: enabled && repo.length > 0,
    staleTime: 0,
    refetchInterval: todoJobsInterval,
  });

export function useTodoJobs(repo: string, enabled = true) {
  return useQuery(todoJobsQuery(repo, enabled));
}

/** run a failed todo job again — and follow it like the first run */
export function useRetryTodoJob(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => retryTodoJob(repo, id),
    onSuccess: (job) => {
      void qc.invalidateQueries({ queryKey: ["todo-jobs", repo] });
      followTodoJob(repo, job, qc);
    },
  });
}

/** which models point at `paths` — what a rename rewrites, what a delete
 *  leaves dangling. Fresh on every dialog open (a colleague may have just
 *  added a call). */
export function useReferences(repo: string, paths: string[], enabled = true) {
  return useQuery({
    queryKey: ["references", repo, [...paths].sort()],
    queryFn: () => fetchReferences(repo, paths),
    enabled: enabled && repo.length > 0 && paths.length > 0,
    staleTime: 0,
  });
}

/** create a process from the blank template.
 *
 *  The editor route resolves /p/$processId against the CACHED process list
 *  (staleTime 30s) — navigating right after the create would hit a permanent
 *  NotFound. The create response IS the new row: seed it into the cache before
 *  the caller navigates, then refetch in the background. */
export function useCreateProcess(repo: string) {
  return useCreateModel(repo, "processes", (body: CreateProcessBody) => createProcess(repo, body));
}

/** hard-reset the repo's workspace onto its default branch ("load latest from
 *  main") — discards unreleased live edits, so the caller confirms first. On
 *  success the process list (dirty flags) and the overview (dirty counts) are
 *  stale, so refetch both. */
export function useSyncRepo(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => syncRepo(repo, token),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["processes", repo] });
      void qc.invalidateQueries({ queryKey: ["decisions", repo] }); // never-released .dmn files are gone too
      void qc.invalidateQueries({ queryKey: ["models", repo] }); // …and never-released other-notation files
      void qc.invalidateQueries({ queryKey: ["folders", repo] }); // the reset deletes never-released folders
      void qc.invalidateQueries({ queryKey: ["repos"] });
    },
  });
}

/** default-branch commit history of one model file — fetched while the panel
 *  is open (`enabled`). It moves OUTSIDE the app (a release PR merges on the
 *  provider), so poll once a minute while the panel is open and re-sync on
 *  focus — the same pattern as useTodos, same rationale. */
export function useFileHistory(repo: string, path: string, enabled = true) {
  return useQuery({
    queryKey: ["history", repo, path],
    queryFn: () => fetchFileHistory(repo, path),
    enabled: enabled && repo.length > 0 && path.length > 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** a model's key in the todos query keys — ids are unique per notation only */
const todoModelKey = (model: TodoModelRef): string => `${model.notation}:${model.id}`;

/** open todos of a repo, optionally narrowed to one model */
export function useTodos(repo: string, model?: TodoModelRef, enabled = true) {
  return useQuery({
    queryKey: ["todos", repo, model ? todoModelKey(model) : null],
    queryFn: () => fetchTodos(repo, model),
    enabled: enabled && repo.length > 0,
    // todos change outside the app (closed on GitHub, filed by hand): poll once
    // a minute while the tab is focused (refetchIntervalInBackground stays false)
    // and re-sync on focus — per-query overrides, the shared queryDefaults keep
    // refetchOnWindowFocus: false for everything else
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** the types a todo can be filed with — issue templates change rarely, the
 *  server reads them at most every five minutes too */
export function useTodoTypes(repo: string, enabled = true) {
  return useQuery({
    queryKey: ["todo-types", repo],
    queryFn: () => fetchTodoTypes(repo),
    enabled: enabled && repo.length > 0,
    staleTime: 5 * 60_000,
  });
}

/** create a model-anchored todo.
 *
 *  GitHub's issue LIST lags the create by a few seconds (eventual consistency),
 *  so an immediate refetch would come back WITHOUT the new todo and overwrite
 *  the cache with the stale list. The create RESPONSE is authoritative: write
 *  it into every matching todos query directly; the 60s poll / focus refetch
 *  reconciles with the tracker later. */
export function useCreateTodo(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTodoBody) => createTodo(repo, body),
    onSuccess: (created) => {
      const createdKey = created.anchor ? todoModelKey(anchorModel(created.anchor)) : undefined;
      for (const [key, data] of qc.getQueriesData<TodoWire[]>({ queryKey: ["todos", repo] })) {
        const modelFilter = key[2] as string | null | undefined;
        // per-model queries only receive todos anchored to that model
        if (modelFilter != null && modelFilter !== createdKey) continue;
        if (data?.some((t) => t.id === created.id)) continue;
        qc.setQueryData<TodoWire[]>(key, [created, ...(data ?? [])]);
      }
    },
  });
}

/** close a todo in the tracker; drops the row from every todos query of the
 *  repo right away (badges/counts follow via setTodos). No invalidation on
 *  success — the tracker's list lags the close (same eventual consistency as
 *  create) and would resurrect the row; the poll reconciles. On ERROR the
 *  invalidation restores the optimistically removed row. */
export function useCloseTodo(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => closeTodo(repo, id),
    onSuccess: (_result, id) =>
      qc.setQueriesData<TodoWire[]>({ queryKey: ["todos", repo] }, (old) => old?.filter((t) => t.id !== id)),
    onError: () => qc.invalidateQueries({ queryKey: ["todos", repo] }),
  });
}

/** the header's Logout (lib/sign-out.ts): `confirm` asks whether to sign out with
 *  changes that are not saved. After the sign-out the page goes away whole */
export function useLogout(confirm: () => Promise<boolean>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      signOut({
        changes: editorChanges,
        confirm,
        logout,
        forget: () => {
          clearRepoSnapshot(); // the next person at this browser must not see this account's repos
          stopTodoJobs(); // a follower asks in this session's name no more
          qc.clear();
        },
        navigate: (url) => navigation.assign(url),
      }),
  });
}
