import { ApiError } from "@designiq/api-client";
import { byId } from "@designiq/notations";
import { type NotationDescriptor, NOTATIONS } from "@designiq/notations";
import { hasTemplate } from "@designiq/notations/templates";
import { Badge } from "@designiq/ui-kit/components/badge";
import { Button } from "@designiq/ui-kit/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@designiq/ui-kit/components/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@designiq/ui-kit/components/table";
import { cn } from "@designiq/ui-kit/lib/utils";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import {
  type Column,
  type ColumnDef,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpDown,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Copy,
  Ellipsis,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  Plus,
  Table2,
  Trash2,
  TriangleAlert,
  Workflow,
} from "lucide-react";
import {
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { AssistMenu } from "@/components/assist-menu";
import { CreateDecisionDialog } from "@/components/create-decision-dialog";
import { CreateFolderDialog } from "@/components/create-folder-dialog";
import { CreateNotationModelDialog } from "@/components/create-notation-model-dialog";
import { CreateProcessDialog } from "@/components/create-process-dialog";
import { DeleteModelsDialog } from "@/components/delete-models-dialog";
import { modalDialogOpen } from "@/components/dialog-shell";
import { DuplicateModelDialog } from "@/components/duplicate-model-dialog";
import { FavoriteToggle } from "@/components/favorite-toggle";
import { DeleteFolderDialog, type FolderTarget, RenameFolderDialog } from "@/components/folder-dialogs";
import { LoadErrorCard } from "@/components/load-error";
import { type MovableModel, MoveModelDialog } from "@/components/move-model-dialog";
import { notationIcon } from "@/components/notation-icon";
import { ReleaseDialog } from "@/components/release-dialog";
import { RenameModelDialog } from "@/components/rename-model-dialog";
import { SyncRepoDialog } from "@/components/sync-repo-dialog";
import { fetchSyncPreview, type MoveModelsResult, type SyncPreview } from "@/lib/api";
import { type LoadErrorText, loadErrorText } from "@/lib/load-error";
import { type ModelTarget, modelTarget, useOpenModel } from "@/lib/model-target";
import {
  useConfig,
  useDecisions,
  useFolders,
  useModels,
  useMoveModels,
  useProcesses,
  useRecordVisit,
  useRepos,
  useRequestWords,
  useSyncRepo,
} from "@/lib/queries";
import { webPlugin } from "@/notations/registry";

const route = getRouteApi("/r/$owner/$repo");

/** notations the "New" menu offers GENERICALLY (#139): everything with a
 *  blank template except bpmn/dmn, which keep their typed flows above */
const CREATABLE_NOTATIONS = NOTATIONS.filter((n) => hasTemplate(n.id) && n.id !== "bpmn" && n.id !== "dmn");

/**
 * The table features this route opts into — v9 ships nothing but the core, so
 * anything beyond plain rows is registered here. Sorting only: the model
 * table sorts client-side over one page of rows. The two sort fns are the ones
 * `sortFn: "auto"` resolves to for our columns (strings — names and file
 * paths); numeric columns fall back to the built-in basic comparator, which
 * needs no registration.
 */
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text },
});

/** one model row of the listing, whatever its notation — processes,
 *  decisions and every other notation are ONE list, so a sort by name, file,
 *  type or status orders them together (they used to be three blocks, and
 *  only the processes followed the sort) */
interface ModelRow {
  /** repo-relative path of the model file */
  path: string;
  id: string;
  name: string;
  notation: string;
  folder: string;
  dirty: boolean;
  liveSessions: number;
}

/** the Type column: the notation's registry label */
const typeLabel = (notation: string): string => byId(notation)?.label ?? notation;

/** one sub-folder row of the current directory, with aggregated child stats */
interface FolderRow {
  name: string;
  /** processes-root-relative path */
  path: string;
  /** processes + decisions inside (recursive) */
  modelCount: number;
  dirty: boolean;
  /** the models inside (recursive), as the folder's Rename… and Delete… name them */
  models: ModelTarget[];
  /** the files inside that are no model (recursive): a board's images, a decision's tests (review L98) */
  otherFiles: string[];
}

/** what a folder row's type column says it holds: its models and its other files, or that it is empty */
function folderContents(models: number, others: number): string {
  if (models === 0 && others === 0) return "empty";
  const parts: string[] = [];
  if (models > 0) parts.push(`${models} model${models === 1 ? "" : "s"}`);
  if (others > 0) parts.push(`${others} ${models > 0 ? "other " : ""}file${others === 1 ? "" : "s"}`);
  return parts.join(", ");
}

/** the columns a phone-wide screen hides (review L99): the file path and the
 *  type, which the name's icon shows; the name, the status and the row's
 *  actions stay */
const NARROW_HIDDEN = new Set(["path", "type"]);
const narrow = (column: string): string | undefined => (NARROW_HIDDEN.has(column) ? "max-sm:hidden" : undefined);

/** a folder row as its Rename… and Delete… dialogs see it */
const folderTarget = (f: FolderRow): FolderTarget => ({
  path: f.path,
  name: f.name,
  models: f.models,
  otherFiles: f.otherFiles,
});

/** parent folder of a processes-root-relative path ("" = root) */
const parentOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** DOM id of a folder row — the just-created one is scrolled into view */
const folderRowId = (path: string): string => `folder-row:${path}`;

/** DOM id of a model row — a duplicated or renamed one is scrolled into view */
const modelRowId = (path: string): string => `model-row:${path}`;

/** the drag payload of a model row (#182) — folder rows and the breadcrumb take it.
 *  A row that is part of the selection drags the whole selection (#210). It
 *  names its repo: a row dragged in from ANOTHER repo's window must not move
 *  whatever sits at the same path here */
const DRAG_TYPE = "application/x-designiq-model";
type DragPayload = { repo: string; models: MovableModel[] };

/** where a dragged model would land (CI §9 drag-over): dashed blue frame, blue-soft fill */
const DROP_TARGET = "bg-accent outline-2 outline-dashed outline-primary -outline-offset-2";

/** one model row of the current level, whatever its kind — the unit the
 *  selection, the row menu and the dialogs work on */
interface VisibleModel {
  path: string;
  target: ModelTarget;
  movable: MovableModel;
}

/** what a move needs of any model row (process rows carry their path as `bpmn`) */
const movable = (m: { name: string; folder: string; liveSessions: number }, path: string): MovableModel => ({
  path,
  name: m.name,
  folder: m.folder,
  liveSessions: m.liveSessions,
});

export function ProcessList() {
  const { owner, repo: name } = route.useParams();
  const { dir = "" } = route.useSearch();
  const repo = `${owner}/${name}`;
  const navigate = useNavigate();
  // the lists follow what others and assistants change while the page is in view (review M73)
  const processes = useProcesses(repo, { live: true });
  const list = useMemo(() => processes.data ?? [], [processes.data]);
  const decisionsQuery = useDecisions(repo, { live: true });
  const decisions = useMemo(() => decisionsQuery.data ?? [], [decisionsQuery.data]);
  // model files beyond .bpmn/.dmn (wardley, team-topology, …) — those two
  // already render as the typed process/decision rows above
  const modelsQuery = useModels(repo, { live: true });
  const otherModels = useMemo(
    () => (modelsQuery.data ?? []).filter((m) => m.notation !== "bpmn" && m.notation !== "dmn"),
    [modelsQuery.data],
  );
  // models another file shadows (review M11): the same notation and file name
  // elsewhere in the folder, which no listing shows and nothing opens
  const shadowed = useMemo(
    () => (modelsQuery.data ?? []).filter((m) => (m.duplicates?.length ?? 0) > 0),
    [modelsQuery.data],
  );
  const folders = useFolders(repo, { live: true });
  // a list that failed to load is no empty list (review M70, M72): the
  // processes or the folders failed (an unknown repository, a lost access, a
  // clone that failed) and the page says why instead of "No models yet" with
  // New and Release; the decisions or the other models alone, and the list
  // says it is incomplete; a refresh that failed keeps the list it had and says so
  const lists = [processes, decisionsQuery, modelsQuery, folders];
  const pageError = processes.isLoadingError ? processes.error : folders.isLoadingError ? folders.error : null;
  const partError = lists.find((q) => q.isLoadingError)?.error ?? null;
  const refreshError = lists.find((q) => q.isRefetchError)?.error ?? null;
  const retrying = lists.some((q) => q.isFetching);
  const retryLists = () => {
    for (const q of lists) if (q.isError) void q.refetch();
  };
  const listNotice: LoadErrorText | null = partError
    ? {
        title: "Some models could not be loaded",
        ...(partError.message ? { reason: partError.message } : {}),
        hint: "The list below is missing them, and the folders count without them, until they load.",
      }
    : refreshError
      ? {
          title: "The list could not be updated",
          ...(refreshError.message ? { reason: refreshError.message } : {}),
          hint: "It shows what it last loaded and tries again on its own.",
        }
      : null;
  // a content repo declares itself with a root designiq.yml (or the legacy
  // bpmiq.yml, legacy-name-ok); without one, creating folders/processes 422s
  // and a release has nothing to ship — so the view hides those actions.
  // Assume yes until the (cloning) folders query proves otherwise, so the
  // actions don't flicker for the overwhelmingly common content repo.
  const isContentRepo = folders.data?.isContentRepo ?? true;
  // folder rows show their path on the files' base, repo-relative (review L97)
  const modelsFolder = folders.data?.modelsFolder;
  const folderBase = modelsFolder === undefined || modelsFolder === "." ? "" : `${modelsFolder}/`;
  // a host without a git connection opens no pull request: Release says so up front (review L95)
  const releases = useConfig().data?.releases !== false;
  const repos = useRepos();
  const repoRow = repos.data?.find((r) => r.fullName.toLowerCase() === repo.toLowerCase());
  const branch = repoRow?.defaultBranch ?? "main";
  // a release in the git host's words: a GitLab's merge request, a GitHub's pull request
  const words = useRequestWords(repo);
  // opening the repository is a visit — the start page's Recently opened (#213)
  useRecordVisit(repo);
  const sync = useSyncRepo(repo);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [processOpen, setProcessOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [modelNotation, setModelNotation] = useState<NotationDescriptor | null>(null);
  const [releaseOpen, setReleaseOpen] = useState(false);
  // a created folder stays a row on THIS level (#181) — marked for a moment so
  // the eye finds it; the toast's Open action is the way in
  const [createdFolder, setCreatedFolder] = useState<string | null>(null);
  useEffect(() => {
    if (!createdFolder) return;
    document.getElementById(folderRowId(createdFolder))?.scrollIntoView({ block: "nearest" });
    const timer = setTimeout(() => setCreatedFolder(null), 2500);
    return () => clearTimeout(timer);
  }, [createdFolder]);
  // moving models (#182): the "Move to…" dialog, and drag & drop of a model
  // row onto a folder row or a breadcrumb segment
  const [moving, setMoving] = useState<MovableModel[] | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const move = useMoveModels(repo);
  // the row actions (#208–#210): one dialog at a time
  const [renaming, setRenaming] = useState<ModelTarget | null>(null);
  const [duplicating, setDuplicating] = useState<ModelTarget | null>(null);
  const [deleting, setDeleting] = useState<ModelTarget[] | null>(null);
  // a folder row's Rename… and Delete… (review L98)
  const [renamingFolder, setRenamingFolder] = useState<FolderTarget | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderTarget | null>(null);
  // where a dialog opened from a menu gives the focus back as it closes (guide §8)
  const newTrigger = useRef<HTMLButtonElement>(null);
  const loadLatest = useRef<HTMLButtonElement>(null);
  const openModel = useOpenModel(repo);
  // a duplicated or renamed model's row is marked for a moment (#181's idiom)
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(() => {
    if (!highlighted) return;
    document.getElementById(modelRowId(highlighted))?.scrollIntoView({ block: "nearest" });
    const timer = setTimeout(() => setHighlighted(null), 2500);
    return () => clearTimeout(timer);
  }, [highlighted]);
  // where the focus goes once a dialog closed whose opener is gone (guide §8): a
  // renamed row is a new row, its ⋯ button a new one. Found once the page
  // rendered the row, for a moment at most
  const focusNext = useRef<{ find: () => HTMLElement | null | undefined; until: number } | null>(null);
  const [focusWanted, setFocusWanted] = useState(0);
  const focusAfterClose = (find: () => HTMLElement | null | undefined) => {
    focusNext.current = { find, until: Date.now() + 2000 };
    setFocusWanted((n) => n + 1);
  };
  // multi-select (#210): selected model paths of THIS level; shift-click
  // extends from the last toggled row
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  useEffect(() => {
    setSelected(new Set());
    anchorRef.current = null;
  }, [dir]);

  // repos being actively edited (Variant A: a reset can't safely race an open session)
  const activeSessions = [...list, ...decisions, ...otherModels].reduce((n, m) => n + m.liveSessions, 0);

  // the folder tree: disk folders (includes empty ones) ∪ ancestors of every
  // process/decision path — so rows render even while the folders query is
  // still loading
  const folderSet = useMemo(() => {
    const set = new Set<string>(folders.data?.folders ?? []);
    for (const m of [...list, ...decisions, ...otherModels]) {
      for (let f = m.folder; f !== ""; f = parentOf(f)) set.add(f);
    }
    return set;
  }, [folders.data, list, decisions, otherModels]);

  const childFolders = useMemo<FolderRow[]>(
    () =>
      [...folderSet]
        .filter((f) => parentOf(f) === dir)
        .sort()
        .map((path) => {
          const inside = [...list.map((p) => ({ ...p, path: p.bpmn })), ...decisions, ...otherModels].filter(
            (m) => m.folder === path || m.folder.startsWith(`${path}/`),
          );
          return {
            name: path.split("/").pop() ?? path,
            path,
            modelCount: inside.length,
            dirty: inside.some((m) => m.dirty),
            models: inside.map((m) => modelTarget(m.path, m)),
            otherFiles: (folders.data?.otherFiles ?? []).filter((file) => file.startsWith(`${path}/`)),
          };
        }),
    [folderSet, list, decisions, otherModels, dir, folders.data],
  );

  const allFolders = useMemo(() => [...folderSet].sort(), [folderSet]);

  // the view stays on this level; the toast leads to the models' new home
  const announceMove = (models: MovableModel[], folder: string, result: MoveModelsResult) => {
    const what = models.length === 1 ? `'${models[0]?.name}'` : `${models.length} models`;
    // a board names the models it shows by path: the move rewrote the boards that show one
    const updated = result.updatedReferences.length;
    toast.success(`Moved ${what} to ${folder ? `${folder}/` : "the root"}`, {
      description:
        result.failedReferences.length > 0
          ? `The path in ${result.failedReferences.join(", ")} could not be updated. Fix it by hand.`
          : updated > 0
            ? `Updated the path in ${updated} board${updated === 1 ? "" : "s"}.`
            : undefined,
      action: {
        label: "Open folder",
        onClick: () => void navigate({ to: "/r/$owner/$repo", params: { owner, repo: name }, search: { dir: folder } }),
      },
    });
  };
  const dragModel = (e: DragEvent, model: MovableModel) => {
    // a selected row carries the whole selection along
    const models = selected.has(model.path)
      ? visibleModels.filter((m) => selected.has(m.path)).map((m) => m.movable)
      : [model];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ repo, models } satisfies DragPayload));
    e.dataTransfer.effectAllowed = "move";
  };
  const dropInto = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDropTarget(folder);
    },
    onDragLeave: () => setDropTarget((t) => (t === folder ? null : t)),
    onDrop: (e: DragEvent) => {
      const raw = e.dataTransfer.getData(DRAG_TYPE);
      setDropTarget(null);
      if (!raw) return;
      e.preventDefault();
      const payload = JSON.parse(raw) as DragPayload;
      const models = (payload.models ?? []).filter((m) => m.folder !== folder);
      if (payload.repo !== repo || models.length === 0) return;
      move.mutate(
        { paths: models.map((m) => m.path), folder },
        {
          onSuccess: (result) => {
            setSelected(new Set());
            announceMove(models, folder, result);
          },
          onError: (err) => toast.error(err.message),
        },
      );
    },
  });

  // the models of THIS level, every notation in one list (the table sorts it)
  const rows = useMemo<ModelRow[]>(
    () =>
      [
        ...list.map((p) => ({ ...p, path: p.bpmn, notation: "bpmn" })),
        ...decisions.map((d) => ({ ...d, notation: "dmn" })),
        ...otherModels,
      ]
        .filter((m) => m.folder === dir)
        .map(({ path, id, name, notation, folder, dirty, liveSessions }) => ({
          path,
          id,
          name,
          notation,
          folder,
          dirty,
          liveSessions,
        })),
    [list, decisions, otherModels, dir],
  );
  // a dialog whose opener is gone closed: the focus goes where it asked, once the page shows it
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    if (Date.now() > next.until) {
      focusNext.current = null;
      return;
    }
    const target = next.find();
    if (!target?.isConnected) return;
    focusNext.current = null;
    target.focus();
  }, [focusWanted, childFolders, rows]);
  /** a process opens on its /p/<id> route, every other model on /f/<path> */
  const openRow = (row: ModelRow) =>
    row.notation === "bpmn"
      ? navigate({ to: "/r/$owner/$repo/p/$processId", params: { owner, repo: name, processId: row.id } })
      : navigate({ to: "/r/$owner/$repo/f/$", params: { owner, repo: name, _splat: row.path } });
  const segments = dir === "" ? [] : dir.split("/");

  // what the reset would discard, fresh from the host when the person asks: the
  // model list here is cached and knows only models, the reset takes every file
  const [preview, setPreview] = useState<SyncPreview>({ branch: "", discard: [], token: "" });
  const discard = preview.discard;
  const [checking, setChecking] = useState(false);
  const runSync = (token: string) =>
    sync.mutate(token, {
      onSuccess: (result) => {
        setConfirmOpen(false);
        toast.success(
          result.changed.length === 0
            ? `Already up to date with ${result.branch}`
            : `Loaded latest from ${result.branch}: ${result.changed.length} file${result.changed.length === 1 ? "" : "s"} updated`,
          result.kept
            ? { description: "A copy of what was discarded is kept in the workspace's git history." }
            : undefined,
        );
      },
      onError: (e) => {
        // a change landed since the list was shown: show the list again (another
        // 409, open editing sessions, is said like any other refusal)
        if (e instanceof ApiError && e.code === "sync/changes-moved") {
          fetchSyncPreview(repo).then(
            (next) => {
              setPreview(next);
              setConfirmOpen(true);
            },
            (failed: Error) => toast.error(failed.message),
          );
          return;
        }
        // the dialog shows sync.error inline; the clean (no-dialog) path needs a toast
        if (!confirmOpen) toast.error(e.message);
      },
    });

  const onLoadLatest = async () => {
    // the button stays enabled while the host is asked and while the reset
    // runs: a disabled one would drop the focus the dialog gives back to it
    // as it closes, in the very commit that enables it again
    if (checking || sync.isPending) return;
    sync.reset(); // the dialog shows this attempt's error, not the last one's
    setChecking(true);
    try {
      const next = await fetchSyncPreview(repo);
      setPreview(next);
      if (next.discard.length > 0) {
        // the browser gives the focus back to the element that had it as the dialog opens
        loadLatest.current?.focus();
        setConfirmOpen(true);
      } else runSync(next.token);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const [sorting, setSorting] = useState<SortingState>([{ id: "name", desc: false }]);

  const columns = useMemo<ColumnDef<typeof features, ModelRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => <SortHeader column={column}>Name</SortHeader>,
        cell: ({ row }) => {
          const m = row.original;
          // the same icon the "New" menu shows for this notation
          const Icon = notationIcon(m.notation);
          const link = { className: "flex items-center gap-2 font-medium hover:underline" };
          const body = (
            <>
              <Icon className="text-muted-foreground size-4 shrink-0" />
              {m.name}
            </>
          );
          return m.notation === "bpmn" ? (
            <Link
              to="/r/$owner/$repo/p/$processId"
              params={{ owner, repo: name, processId: m.id }}
              {...link}
              onClick={(e) => e.stopPropagation()}
            >
              {body}
            </Link>
          ) : (
            <Link
              to="/r/$owner/$repo/f/$"
              params={{ owner, repo: name, _splat: m.path }}
              {...link}
              onClick={(e) => e.stopPropagation()}
            >
              {body}
            </Link>
          );
        },
      },
      {
        accessorKey: "path",
        header: ({ column }) => <SortHeader column={column}>File</SortHeader>,
        cell: ({ getValue }) => <span className="text-muted-foreground font-mono text-xs">{getValue<string>()}</span>,
      },
      {
        id: "type",
        accessorFn: (m) => typeLabel(m.notation),
        header: ({ column }) => <SortHeader column={column}>Type</SortHeader>,
        cell: ({ getValue }) => <Badge variant="outline">{getValue<string>()}</Badge>,
      },
      {
        id: "status",
        accessorFn: (m) => (m.dirty ? 1 : 0) + (m.liveSessions > 0 ? 1 : 0),
        header: ({ column }) => <SortHeader column={column}>Status</SortHeader>,
        cell: ({ row }) => {
          const m = row.original;
          if (!m.dirty && m.liveSessions === 0) return <span className="text-muted-foreground">—</span>;
          return (
            <div className="flex flex-wrap gap-1.5">
              {m.dirty && <Badge variant="warning">live changes</Badge>}
              {m.liveSessions > 0 && <Badge>{m.liveSessions} active</Badge>}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          // the same gate as the editor toolbar: a notation without a widget
          // never offers the handoff
          const assist =
            m.notation === "bpmn" || m.notation === "dmn" ? m.notation : webPlugin(m.notation)?.assistNotation;
          // each row's buttons are named by its file: a screen reader lists them apart (review L100)
          const file = m.path.split("/").pop() ?? m.path;
          return (
            <div className="flex items-center gap-0.5">
              {assist && (
                <AssistMenu repo={`${owner}/${name}`} path={m.path} notation={assist} variant="row" rowName={file} />
              )}
              <ModelRowMenu name={file} actions={rowActionsRef.current(m.path)} />
            </div>
          );
        },
      },
    ],
    [owner, name],
  );

  const table = useTable({
    features,
    data: rows,
    columns,
    // a row is its model, not its place: the polled list (LIVE_LIST) gains and
    // loses models as others work, and a row keyed by its index would mount
    // its cells anew, closing an open menu and dropping the focus
    getRowId: (m) => m.path,
    state: { sorting },
    onSortingChange: setSorting,
  });

  // every model row of this level in DISPLAY (= sorted) order — shift-click ranges over it
  const tableRows = table.getRowModel().rows;
  const visibleModels: VisibleModel[] = tableRows.map(({ original: m }) => ({
    path: m.path,
    target: modelTarget(m.path, m),
    movable: movable(m, m.path),
  }));
  // folders stay on top (file-manager convention) and follow a NAME sort's direction
  const nameSort = sorting[0]?.id === "name" ? sorting[0] : undefined;
  const folderRows = nameSort?.desc ? [...childFolders].reverse() : childFolders;
  const byPath = new Map(visibleModels.map((m) => [m.path, m]));
  const selectedModels = visibleModels.filter((m) => selected.has(m.path));

  const toggle = (path: string, range: boolean) => {
    const order = visibleModels.map((m) => m.path);
    const anchor = anchorRef.current;
    setSelected((prev) => {
      const next = new Set(prev);
      // a range takes the state the clicked row gets (Gmail's rule)
      const on = !prev.has(path);
      const here = order.indexOf(path);
      const there = range && anchor ? order.indexOf(anchor) : -1;
      const [from, to] = there === -1 ? [here, here] : [Math.min(here, there), Math.max(here, there)];
      for (const p of order.slice(from, to + 1)) {
        if (on) next.add(p);
        else next.delete(p);
      }
      return next;
    });
    anchorRef.current = path;
  };
  const allSelected = visibleModels.length > 0 && selectedModels.length === visibleModels.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visibleModels.map((m) => m.path)));
  // Escape drops the selection, unless a dialog is open: it closes first. Every
  // dialog of the page counts, and so does any open modal dialog: the key is its
  const dialogOpen = Boolean(
    renaming ||
    duplicating ||
    deleting ||
    moving ||
    renamingFolder ||
    deletingFolder ||
    confirmOpen ||
    folderOpen ||
    processOpen ||
    decisionOpen ||
    modelNotation ||
    releaseOpen,
  );
  useEffect(() => {
    if (selected.size === 0 || dialogOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !modalDialogOpen()) setSelected(new Set());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected.size, dialogOpen]);

  // the row ⋯ menu's actions for a model path; read through a ref so the
  // memoized process columns always reach the CURRENT rows and setters
  const rowActions = (path: string): RowActions => {
    const m = byPath.get(path);
    return {
      onRename: () => m && setRenaming(m.target),
      onDuplicate: () => m && setDuplicating(m.target),
      onMove: () => m && setMoving([m.movable]),
      onDelete: () => m && setDeleting([m.target]),
    };
  };
  const rowActionsRef = useRef(rowActions);
  rowActionsRef.current = rowActions;
  // ids already taken per notation — a duplicate's suggested name avoids them
  const takenIds = (notation: string): Set<string> =>
    new Set(
      notation === "bpmn"
        ? list.map((p) => p.id)
        : notation === "dmn"
          ? decisions.map((d) => d.id)
          : otherModels.filter((m) => m.notation === notation).map((m) => m.id),
    );

  /** the leading selection cell of a model row — the whole cell is the hit
   *  area; labelled by FILE name (order.bpmn and order.storm share a name) */
  const selectCell = (path: string) => (
    <TableCell
      className="w-8 cursor-default pr-0"
      onClick={(e) => {
        e.stopPropagation();
        toggle(path, e.shiftKey);
      }}
    >
      <SelectBox
        checked={selected.has(path)}
        label={`Select ${path.split("/").pop() ?? path}`}
        onToggle={(shift) => toggle(path, shift)}
      />
    </TableCell>
  );

  const empty = childFolders.length === 0 && rows.length === 0;
  // ?dir= names a folder the loaded lists do not know (renamed, deleted, a typo):
  // said as such, never shown as an empty folder to create models in
  const unknownFolder =
    dir !== "" && folders.data !== undefined && modelsQuery.data !== undefined && !folderSet.has(dir);
  // …and no actions there: a create would make the folder the address names by mistake
  const actionsShown = pageError === null && isContentRepo && !unknownFolder;
  /** the dialogs the New menu opens, once the menu is gone, with the focus on its trigger */
  const newMenu = useDialogMenu(newTrigger);

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
        <Link to="/">
          <ArrowLeft /> Repositories
        </Link>
      </Button>
      {/* the actions wrap below the title where the row is too narrow for both
          (a phone, review L99): the page never grows wider than the screen */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          {/* the favorite toggle sits beside the heading, not in it: the heading's name is the repository's */}
          <div className="flex items-center gap-1">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">{repo}</h1>
            {/* the start page's toggle — same state, no reload (#213) */}
            {typeof repoRow?.favorite === "boolean" && (
              <FavoriteToggle fullName={repoRow.fullName} favorite={repoRow.favorite} />
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            {releases
              ? `Model live: every release becomes a reviewable ${words.noun}.`
              : "Model live. Releases are off on this Live Host: it has no git connection (a GitHub App or a GitLab) to open pull or merge requests with."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {pageError === null && (list.length > 0 || decisions.length > 0 || otherModels.length > 0) && (
            <Button
              ref={loadLatest}
              variant="outline"
              size="sm"
              onClick={() => void onLoadLatest()}
              aria-busy={checking || sync.isPending || undefined}
              aria-disabled={sync.isPending || undefined}
              disabled={activeSessions > 0}
              title={
                activeSessions > 0
                  ? `Close the ${activeSessions} active editing session${activeSessions === 1 ? "" : "s"} first`
                  : `Reset this repository to the latest ${branch}`
              }
            >
              <ArrowDownToLine />
              {sync.isPending ? "Loading…" : `Load latest from ${branch}`}
            </Button>
          )}
          {/* create/release only make sense in a content repo (a root designiq.yml).
              Without one, a create 422s and a release has nothing to ship — so
              the actions are hidden and the body explains it's not a content repo. */}
          {actionsShown && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReleaseOpen(true)}
                disabled={!releases}
                title={releases ? undefined : "Releases need a git connection on this Live Host"}
              >
                <ArrowUpToLine /> Release
              </Button>
              <DropdownMenu onOpenChange={newMenu.onOpenChange}>
                <DropdownMenuTrigger asChild>
                  <Button ref={newTrigger} size="sm">
                    <Plus /> New
                  </Button>
                </DropdownMenuTrigger>
                {/* the menu items open DIALOGS (useDialogMenu): a tick after
                    radix closed the menu, with the focus on the trigger, so the
                    dialog gives it back there as it closes (guide §8) */}
                <DropdownMenuContent align="end" onCloseAutoFocus={newMenu.onCloseAutoFocus}>
                  <DropdownMenuItem onSelect={newMenu.open(() => setFolderOpen(true))}>
                    <FolderPlus /> Folder
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={newMenu.open(() => setProcessOpen(true))}>
                    <Workflow /> BPMN process
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={newMenu.open(() => setDecisionOpen(true))}>
                    <Table2 /> DMN decision
                  </DropdownMenuItem>
                  {CREATABLE_NOTATIONS.map((n) => {
                    const Icon = notationIcon(n.id);
                    return (
                      <DropdownMenuItem key={n.id} onSelect={newMenu.open(() => setModelNotation(n))}>
                        <Icon /> {n.label}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>

      {pageError === null && listNotice && (
        <LoadErrorCard compact text={listNotice} onRetry={retryLists} retrying={retrying} className="mb-4" />
      )}

      {shadowed.length > 0 && (
        <div role="alert" className="border-destructive bg-destructive-soft mb-4 rounded-md border px-3 py-2 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert className="text-destructive size-4 shrink-0" aria-hidden="true" />
            {shadowed.length === 1 ? "A model id is" : "Model ids are"} used by more than one file
          </p>
          <ul className="mt-1.5 space-y-1 text-xs">
            {shadowed.map((m) => (
              <li key={m.path}>
                <span className="font-mono">{m.duplicates?.join(", ")}</span>{" "}
                {m.duplicates?.length === 1 ? "has" : "have"} the id <span className="font-mono">{m.id}</span> of{" "}
                <span className="font-mono">{m.path}</span>: only <span className="font-mono">{m.path}</span> is listed,
                opens and is linked.
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-1.5 text-xs">
            A model&apos;s id is its file name. Rename or remove the other files; the validator fails until you do.
          </p>
        </div>
      )}

      {segments.length > 0 && (
        <nav className="mb-3 flex flex-wrap items-center gap-1 text-sm" aria-label="Folder">
          <Link
            to="/r/$owner/$repo"
            params={{ owner, repo: name }}
            className={cn("text-muted-foreground rounded-sm px-1 hover:underline", dropTarget === "" && DROP_TARGET)}
            {...dropInto("")}
          >
            {name}
          </Link>
          {segments.map((segment, i) => {
            const path = segments.slice(0, i + 1).join("/");
            const last = i === segments.length - 1;
            return (
              <span key={path} className="flex items-center gap-1">
                <span className="text-muted-foreground">/</span>
                {last ? (
                  <span className="font-medium">{segment}</span>
                ) : (
                  <Link
                    to="/r/$owner/$repo"
                    params={{ owner, repo: name }}
                    search={{ dir: path }}
                    className={cn(
                      "text-muted-foreground rounded-sm px-1 hover:underline",
                      dropTarget === path && DROP_TARGET,
                    )}
                    {...dropInto(path)}
                  >
                    {segment}
                  </Link>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {processes.isLoading ? (
        <p className="text-muted-foreground text-sm">Loading… (the first load clones the repository)</p>
      ) : pageError ? (
        <LoadErrorCard
          text={loadErrorText(pageError, { what: repo, repo })}
          onRetry={retryLists}
          retrying={retrying}
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/">All repositories</Link>
            </Button>
          }
        />
      ) : !isContentRepo ? (
        <p className="text-muted-foreground max-w-prose text-sm">
          Not a content repository — this repo has no usable{" "}
          <code className="bg-muted rounded-sm px-1">designiq.yml</code> (or legacy{" "}
          <code className="bg-muted rounded-sm px-1">bpmiq.yml</code>) at its root naming the folder its models live in
          (e.g. <code className="bg-muted rounded-sm px-1">models: models</code>). Add one to create folders, models and
          releases here.
        </p>
      ) : unknownFolder ? (
        <div role="status" className="max-w-prose text-sm">
          <p className="font-medium">
            There is no folder <span className="font-mono">{dir}</span> in {repo}
          </p>
          <p className="text-muted-foreground mt-1">
            It may have been renamed or deleted, or the address has a typo. The{" "}
            <Link
              to="/r/$owner/$repo"
              params={{ owner, repo: name }}
              className="text-link underline underline-offset-2"
            >
              repository root
            </Link>{" "}
            lists every folder.
          </p>
        </div>
      ) : empty && partError ? null : empty && dir !== "" ? (
        <p className="text-muted-foreground max-w-prose text-sm">
          This folder is empty. Create a model or folder here, or head back to the{" "}
          <Link to="/r/$owner/$repo" params={{ owner, repo: name }} className="text-link underline underline-offset-2">
            repository root
          </Link>
          .
        </p>
      ) : empty ? (
        <p className="text-muted-foreground max-w-prose text-sm">
          No models yet. Create a model or folder with the <span className="font-medium">New</span> button.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="hover:bg-transparent">
                  <TableHead className="w-8 pr-0">
                    {visibleModels.length > 0 && (
                      <SelectBox
                        checked={allSelected}
                        indeterminate={selectedModels.length > 0 && !allSelected}
                        label={allSelected ? "Clear the selection" : "Select every model in this folder"}
                        onToggle={toggleAll}
                      />
                    )}
                  </TableHead>
                  {hg.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className={narrow(header.column.id)}
                      aria-sort={header.column.getCanSort() ? ariaSort(header.column.getIsSorted()) : undefined}
                    >
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {folderRows.map((f) => (
                <TableRow
                  key={`folder:${f.path}`}
                  id={folderRowId(f.path)}
                  className={cn(
                    "cursor-pointer transition-colors duration-700",
                    f.path === createdFolder && "bg-accent",
                    f.path === dropTarget && DROP_TARGET,
                  )}
                  {...dropInto(f.path)}
                  onClick={() =>
                    navigate({ to: "/r/$owner/$repo", params: { owner, repo: name }, search: { dir: f.path } })
                  }
                >
                  <TableCell className="w-8 pr-0" />
                  <TableCell>
                    <Link
                      to="/r/$owner/$repo"
                      params={{ owner, repo: name }}
                      search={{ dir: f.path }}
                      className="flex items-center gap-2 font-medium hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Folder className="text-muted-foreground size-4" />
                      {f.name}
                    </Link>
                  </TableCell>
                  <TableCell className={narrow("path")}>
                    <span className="text-muted-foreground font-mono text-xs">
                      {folderBase}
                      {f.path}/
                    </span>
                  </TableCell>
                  <TableCell className={narrow("type")}>
                    <span className="text-muted-foreground">
                      Folder · {folderContents(f.modelCount, f.otherFiles.length)}
                    </span>
                  </TableCell>
                  <TableCell>
                    {f.dirty ? (
                      <Badge variant="warning">live changes</Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <FolderRowMenu
                      name={f.path}
                      onRename={() => setRenamingFolder(folderTarget(f))}
                      onDelete={() => setDeletingFolder(folderTarget(f))}
                    />
                  </TableCell>
                </TableRow>
              ))}
              {tableRows.map((row) => {
                const m = row.original;
                return (
                  <TableRow
                    key={`model:${m.path}`}
                    id={modelRowId(m.path)}
                    className={cn(
                      "cursor-pointer transition-colors duration-700",
                      highlighted === m.path && "bg-accent",
                    )}
                    data-state={selected.has(m.path) ? "selected" : undefined}
                    draggable
                    onDragStart={(e) => dragModel(e, movable(m, m.path))}
                    onDragEnd={() => setDropTarget(null)}
                    onClick={() => void openRow(m)}
                  >
                    {selectCell(m.path)}
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={narrow(cell.column.id)}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {confirmOpen && (
        <SyncRepoDialog
          branch={branch}
          discard={discard}
          pending={sync.isPending}
          error={sync.error}
          onConfirm={() => runSync(preview.token)}
          onClose={() => setConfirmOpen(false)}
        />
      )}
      {folderOpen && (
        <CreateFolderDialog
          repo={repo}
          parent={dir}
          onClose={() => setFolderOpen(false)}
          onCreated={(path) => {
            setFolderOpen(false);
            setCreatedFolder(path);
            toast.success(`Folder '${path}' created`, {
              action: {
                label: "Open",
                onClick: () =>
                  void navigate({ to: "/r/$owner/$repo", params: { owner, repo: name }, search: { dir: path } }),
              },
            });
          }}
        />
      )}
      {processOpen && (
        <CreateProcessDialog
          repo={repo}
          folder={dir}
          onClose={() => setProcessOpen(false)}
          onCreated={(created) => {
            setProcessOpen(false);
            toast.success(`Process '${created.id}' created`, {
              description: `Release it as a ${words.noun} when the model is ready.`,
            });
            void navigate({
              to: "/r/$owner/$repo/p/$processId",
              params: { owner, repo: name, processId: created.id },
            });
          }}
        />
      )}
      {decisionOpen && (
        <CreateDecisionDialog
          repo={repo}
          folder={dir}
          onClose={() => setDecisionOpen(false)}
          onCreated={(created) => {
            setDecisionOpen(false);
            toast.success(`Decision '${created.id}' created`);
            void navigate({ to: "/r/$owner/$repo/f/$", params: { owner, repo: name, _splat: created.path } });
          }}
        />
      )}
      {modelNotation && (
        <CreateNotationModelDialog
          repo={repo}
          notation={modelNotation}
          folder={dir}
          onClose={() => setModelNotation(null)}
          onCreated={(created) => {
            const label = modelNotation.label;
            setModelNotation(null);
            toast.success(`${label} '${created.id}' created`, {
              description: `Release it as a ${words.noun} when the model is ready.`,
            });
            void navigate({ to: "/r/$owner/$repo/f/$", params: { owner, repo: name, _splat: created.path } });
          }}
        />
      )}
      {releaseOpen && <ReleaseDialog repo={repo} onClose={() => setReleaseOpen(false)} />}
      {moving && (
        <MoveModelDialog
          repo={repo}
          models={moving}
          folders={allFolders}
          onClose={() => setMoving(null)}
          onMoved={(folder, result) => {
            setMoving(null);
            setSelected(new Set());
            announceMove(moving, folder, result);
          }}
        />
      )}
      {renaming && (
        <RenameModelDialog
          repo={repo}
          model={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={(result) => {
            setRenaming(null);
            setSelected((prev) => new Set([...prev].filter((p) => p !== renaming.path)));
            setHighlighted(result.path);
            // the row is a new one under its new path: the focus goes to its ⋯ button
            focusAfterClose(() => rowMenuTrigger(modelRowId(result.path)));
          }}
        />
      )}
      {duplicating && (
        <DuplicateModelDialog
          repo={repo}
          model={duplicating}
          takenIds={takenIds(duplicating.notation)}
          onClose={() => setDuplicating(null)}
          onDuplicated={({ model }) => {
            setDuplicating(null);
            setHighlighted(model.path);
            toast.success(`Duplicated as '${model.id}'`, {
              action: { label: "Open", onClick: () => void openModel(model.path) },
            });
          }}
        />
      )}
      {deleting && (
        <DeleteModelsDialog
          repo={repo}
          models={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            const gone = deleting;
            setDeleting(null);
            setSelected(new Set());
            toast.success(gone.length === 1 ? `Deleted '${gone[0]?.id}'` : `Deleted ${gone.length} models`, {
              description: "The deletion ships with your next release.",
            });
          }}
        />
      )}
      {renamingFolder && (
        <RenameFolderDialog
          repo={repo}
          folder={renamingFolder}
          onClose={() => setRenamingFolder(null)}
          onRenamed={(result) => {
            setRenamingFolder(null);
            setCreatedFolder(result.path);
            // the folder's row is a new one under its new path: the focus goes to its ⋯ button
            focusAfterClose(() => rowMenuTrigger(folderRowId(result.path)));
            const updated = result.updatedReferences.length;
            toast.success(`Renamed the folder to '${result.path}'`, {
              description:
                result.failedReferences.length > 0
                  ? `The path in ${result.failedReferences.join(", ")} could not be updated. Fix it by hand.`
                  : updated > 0
                    ? `Updated the path in ${updated} board${updated === 1 ? "" : "s"}.`
                    : "The rename ships with your next release.",
            });
          }}
        />
      )}
      {deletingFolder && (
        <DeleteFolderDialog
          repo={repo}
          folder={deletingFolder}
          onClose={() => setDeletingFolder(null)}
          onDeleted={(result) => {
            setDeletingFolder(null);
            toast.success(`Deleted the folder '${result.path}'`, {
              description: "The deletion ships with your next release.",
            });
          }}
        />
      )}
      {/* mounted under an open dialog too, out of reach (inert): the dialog gives
          the focus back to the bar's button that opened it (guide §8) */}
      {selectedModels.length > 0 && (
        <SelectionBar
          inert={dialogOpen}
          count={selectedModels.length}
          onMove={() => setMoving(selectedModels.map((m) => m.movable))}
          onDelete={() => setDeleting(selectedModels.map((m) => m.target))}
          onClear={() => setSelected(new Set())}
        />
      )}
    </div>
  );
}

/** the bulk action bar (#210) — floats over the list while models are
 *  selected: "N selected · Move to… · Delete… · Clear" */
function SelectionBar({
  inert,
  count,
  onMove,
  onDelete,
  onClear,
}: {
  /** a dialog is open over it */
  inert: boolean;
  count: number;
  onMove: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  return (
    <div
      inert={inert}
      role="toolbar"
      aria-label="Selected models"
      className="bg-popover text-popover-foreground animate-in fade-in slide-in-from-bottom-2 ease-out fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-lg border p-1.5 pl-3.5 shadow-lg motion-reduce:animate-none"
    >
      <span className="text-sm font-medium tabular-nums" role="status">
        {count} selected
      </span>
      <span className="bg-border mx-1.5 h-5 w-px" aria-hidden="true" />
      <Button variant="ghost" size="sm" onClick={onMove}>
        <FolderInput /> Move to…
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive not-disabled:hover:bg-destructive-soft not-disabled:hover:text-destructive"
        onClick={onDelete}
      >
        <Trash2 /> Delete…
      </Button>
      <span className="bg-border mx-1.5 h-5 w-px" aria-hidden="true" />
      <Button variant="ghost" size="sm" title="Clear the selection (Esc)" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}

/** a native checkbox that also reports the shift key (range selection) and
 *  shows the mixed state of the select-all box */
function SelectBox({
  checked,
  indeterminate = false,
  label,
  onToggle,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onToggle: (shift: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="accent-primary size-4 cursor-pointer align-middle"
      checked={checked}
      aria-label={label}
      onClick={(e: MouseEvent<HTMLInputElement>) => {
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
      onChange={() => undefined}
    />
  );
}

interface RowActions {
  onRename: () => void;
  onDuplicate: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/**
 * A menu whose items open dialogs (guide §8): an item's dialog opens a tick
 * after radix closed the menu, with the focus first on the menu's trigger, so
 * the dialog gives it back there as it closes; its opener would otherwise be
 * the item, gone with the menu. Radix's own refocus of the trigger, a task
 * after the close, would take the focus from the dialog's field, so it is held
 * back then, and only then: a menu closed by Escape gives the focus back to
 * its trigger
 */
function useDialogMenu(trigger: RefObject<HTMLElement | null>) {
  /** an item is opening its dialog: radix's refocus is held back once */
  const opening = useRef(false);
  return {
    open: (action: () => void) => () => {
      opening.current = true;
      setTimeout(() => {
        trigger.current?.focus();
        action();
      }, 0);
    },
    onCloseAutoFocus: (event: Event) => {
      if (opening.current) event.preventDefault();
      opening.current = false;
    },
    onOpenChange: (open: boolean) => {
      if (open) opening.current = false;
    },
  };
}

/** the ⋯ button of the row with DOM id `rowId` (a model's or a folder's) */
const rowMenuTrigger = (rowId: string): HTMLElement | null | undefined =>
  document.getElementById(rowId)?.querySelector<HTMLElement>('button[aria-label^="More actions"]');

/** the per-row "⋯" menu of a model row — rows navigate on click, so neither
 *  the trigger nor the (portalled) content may let a click bubble into it.
 *  Named by its row's file: every row has one (review L100) */
function ModelRowMenu({ name, actions }: { name: string; actions: RowActions }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useDialogMenu(trigger);
  return (
    <DropdownMenu onOpenChange={menu.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          className="size-7"
          title="More actions"
          aria-label={`More actions for ${name}`}
          onClick={(e) => e.stopPropagation()}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      {/* the items open DIALOGS (useDialogMenu, the New menu's convention) */}
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={menu.onCloseAutoFocus}>
        <DropdownMenuItem onSelect={menu.open(actions.onRename)}>
          <Pencil /> Rename…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={menu.open(actions.onDuplicate)}>
          <Copy /> Duplicate…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={menu.open(actions.onMove)}>
          <FolderInput /> Move to…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={menu.open(actions.onDelete)}>
          <Trash2 /> Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** the ⋯ menu of a folder row (review L98): Rename… and Delete…, named by its folder */
function FolderRowMenu({ name, onRename, onDelete }: { name: string; onRename: () => void; onDelete: () => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  // a dialog opens once the menu is gone, with the focus on the trigger: it goes back there as it closes
  const menu = useDialogMenu(trigger);
  return (
    <DropdownMenu onOpenChange={menu.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          className="size-7"
          title="More actions"
          aria-label={`More actions for folder ${name}`}
          onClick={(e) => e.stopPropagation()}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={menu.onCloseAutoFocus}>
        <DropdownMenuItem onSelect={menu.open(onRename)}>
          <Pencil /> Rename…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={menu.open(onDelete)}>
          <Trash2 /> Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** a sortable column's state as aria-sort names it (review L100) */
function ariaSort(sorted: false | "asc" | "desc"): "ascending" | "descending" | "none" {
  return sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none";
}

function SortHeader({ column, children }: { column: Column<typeof features, ModelRow>; children: ReactNode }) {
  const sorted = column.getIsSorted();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-2 h-8 data-[state=open]:bg-accent"
      onClick={() => column.toggleSorting(sorted === "asc")}
    >
      {children}
      {sorted === "asc" ? (
        <ChevronUp className="text-foreground" />
      ) : sorted === "desc" ? (
        <ChevronDown className="text-foreground" />
      ) : (
        <ArrowUpDown className="text-muted-foreground" />
      )}
    </Button>
  );
}
