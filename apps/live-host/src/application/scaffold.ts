/**
 * Write use-cases of the repository view, extracted like overview.ts:
 *
 *   listFolders    — every folder under the repo's designiq.yml processes root
 *                    (recursive, includes EMPTY ones — a just-created folder
 *                    must survive a reload before its first process exists)
 *   createFolder   — mkdir under the processes root, with a .gitkeep in it
 *   folderUsage:     what outside a folder shows a file in it, before a
 *                    rename or a delete (a board's image nodes)
 *   renameFolder:    a folder gets a new name, everything in it along; the
 *                    boards that show a model or an image in it follow its
 *                    new path
 *   deleteFolder:    a folder goes with everything in it
 *   createProcess  — write a fresh, validator-clean BPMN file (domain/bpmn-template)
 *   createDecision — write a fresh DMN file (domain/dmn-template)
 *   moveModels     — move model files into another folder (#182); the boards
 *                    that show a moved model follow its new path
 *   renameModel    — give a model a new id (= file stem), open or not (#208)
 *   duplicateModel — copy a model's live content under a new id (#209)
 *   deleteModels   — delete model files, all or nothing (#210)
 *
 * All of them write into the repo's WORKSPACE tree only — exactly like the
 * live write-through (collab.ts). Nothing is committed here: the file shows up
 * as dirty in the overview and travels upstream via release-as-PR.
 *
 * Error convention (mirrors release.ts): user-actionable gates throw typed
 * AppErrors — the http catch-all maps them to 400/409/422 with the message
 * exposed to the authenticated caller.
 *
 * A move, a rename and a delete check and change the files in the repository's
 * chain (`serial`, WorkspaceManager.withRepo; review L12): two of them, or one and
 * a catch-up, never interleave between the check and the change, so a rename
 * cannot write over a model another rename just put there, and a delete never
 * reports a file a move took away. What follows (the rename journal, the
 * references, the todos) runs after the chain is free again: it opens rooms.
 */
import { existsSync, lstatSync } from "node:fs";
import { link, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";

import { CONTENT_KEY, movedNotice, roomName } from "@designiq/contracts/live";
import type {
  DecisionInfo,
  DeleteFolderBody,
  DeleteFolderResult,
  DeleteModelsBody,
  DeleteModelsResult,
  DuplicateModelBody,
  DuplicateModelResult,
  FolderListWire,
  FolderUsageWire,
  ModelInfo,
  MoveModelsBody,
  MoveModelsResult,
  ProcessInfo,
  RenameFolderBody,
  RenameFolderResult,
  RenameModelBody,
  RenameModelResult,
  TodoJobWire,
} from "@designiq/contracts/live-host";
import type { TodoModelRef } from "@designiq/contracts/todo-anchor";
import { testsPathFor } from "@designiq/decisions/tests";
import { AppError } from "@designiq/http-kit";
import { readSnapshot } from "@designiq/live-client/structured";
import { byExtension, byId, hasTodos, modelStem, processIdFromName } from "@designiq/notations";
import { docCodecForPath } from "@designiq/notations/codecs";
import { modelFileRefusal } from "@designiq/notations/content";
import { boardFiles, retargetMovedFiles, retargetMovedPaths, retargetRefs } from "@designiq/notations/retarget";
import { newBpmnXml, newDmnXml, templateFor } from "@designiq/notations/templates";
import * as Y from "yjs";

import {
  buildRepoIndex,
  CONTENT_CONFIG_FILE,
  type ContentConfig,
  discoverDecisions,
  type DiscoveredModel,
  discoverModels,
  discoverProcesses,
  loadContentConfig,
  modelsFolderRefusal,
  notAContentRepoReason,
  walkTree,
} from "../repos/content.ts";
import type { ConnectedRepo } from "../repos/registry.ts";
import { assertRealInsideWorkspace } from "./workspace-paths.ts";

/** one path segment of a folder: no leading dot (discovery hides dotfiles),
 * no separators/traversal (the leading alnum rules out "." and "..") */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function requireConfig(repo: ConnectedRepo, workspace: string): ContentConfig {
  const cfg = loadContentConfig(workspace);
  if (!cfg) {
    throw new AppError(
      "scaffold/not-a-content-repo",
      `${notAContentRepoReason(repo.fullName)}; a root ${CONTENT_CONFIG_FILE} naming its models folder makes it one`,
      { status: 422, expose: true },
    );
  }
  return cfg;
}

/** parse + validate a processes-root-relative folder path into its segments */
function folderSegments(input: string): string[] {
  // a path past this length is no folder of a repository; the cap keeps every step
  // below linear on whatever a caller sends (review of M16)
  if (input.length > 1024) {
    throw new AppError("scaffold/invalid-folder", "folder path longer than 1024 characters", {
      status: 400,
      expose: true,
    });
  }
  let start = 0;
  let end = input.trim().length;
  const text = input.trim();
  while (start < end && text[start] === "/") start++;
  while (end > start && text[end - 1] === "/") end--;
  const trimmed = text.slice(start, end);
  if (trimmed === "") return [];
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment === "node_modules" || segment.length > 64) {
      throw new AppError(
        "scaffold/invalid-folder",
        `invalid folder name '${segment}' — use letters, digits, '-', '_' or '.' (not leading), max 64 chars`,
        { status: 400, expose: true },
      );
    }
  }
  return segments;
}

/** absolute path of the processes root; every created path must stay inside */
function processesRoot(workspace: string, cfg: ContentConfig): string {
  return resolve(workspace, cfg.processes);
}

/** defense-in-depth: a resolved target must stay under the processes root
 * (folderSegments already rules traversal out lexically) */
function assertInsideRoot(target: string, root: string, what: string): void {
  if (target !== root && !target.startsWith(root + sep)) {
    throw new AppError("scaffold/outside-processes-root", `${what} escapes the processes folder`, {
      status: 400,
      expose: true,
    });
  }
}

/** run a filesystem write, mapping the benign races/conflicts to a 409:
 * EEXIST = a concurrent create won; ENOTDIR = a path segment is a FILE */
async function writeGuarded<T>(what: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "ENOTDIR") {
      throw new AppError("scaffold/conflict", `${what} conflicts with an existing file`, {
        status: 409,
        expose: true,
        cause: e,
      });
    }
    throw e;
  }
}

/** the chain a structural operation checks and changes its files in (absent: none) */
export type Serial = <T>(op: () => Promise<T>) => Promise<T>;
const unchained: Serial = (op) => op();

/**
 * Move a file to a path that must be free, never over a file there (fs.rename
 * replaces one without a word): a hard link to the new path (EEXIST when taken),
 * then the old name goes. A file system without hard links falls back to a check
 * and a rename, which the repository's chain keeps safe from the platform's own
 * writers. ENOENT (the file went meanwhile) and EEXIST are the caller's 409.
 */
async function renameNoReplace(from: string, to: string): Promise<void> {
  try {
    await link(from, to);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EOPNOTSUPP" && code !== "EXDEV" && code !== "ENOSYS")
      throw e;
    if (existsSync(to)) throw Object.assign(new Error(`${to} exists`), { code: "EEXIST" });
    await rename(from, to);
    return;
  }
  await unlink(from);
}

/** a file an operation counted on is gone, or its target taken, meanwhile: a 409 */
function raced(e: unknown, what: string, code: string): unknown {
  const errno = (e as NodeJS.ErrnoException).code;
  if (errno === "ENOENT" || errno === "EEXIST") {
    return new AppError(
      code,
      `${what} changed while this ran (${errno === "ENOENT" ? "it is gone" : "taken"}): look again`,
      {
        status: 409,
        expose: true,
        cause: e,
      },
    );
  }
  return e;
}

/**
 * The repo's folder tree plus whether it is a content repo at all. `folders`:
 * every folder under the processes root, processes-root-relative, sorted — same
 * skip rules as process discovery (dot segments, node_modules) so the listing
 * never shows a folder whose content would be invisible. `isContentRepo` is
 * false exactly when there is no usable root contract file (the repo view
 * hides its create/release actions then). Missing/unreadable processes folder still
 * counts as a content repo with an empty tree — the folder list must never 500
 * an overview, and a create would just mkdir it.
 */
export async function listFolders(workspace: string): Promise<FolderListWire> {
  const cfg = loadContentConfig(workspace);
  if (!cfg) return { isContentRepo: false, folders: [], otherFiles: [] };
  const root = processesRoot(workspace, cfg);
  // a models folder that links out of the checkout or into .git shows nothing (discoverModels)
  const modelsFolder = cfg.processes;
  if (modelsFolderRefusal(workspace, cfg.models)) {
    return { isContentRepo: true, folders: [], otherFiles: [], modelsFolder };
  }
  // never through a link: a linked folder is no folder of the models (walkTree)
  const tree = await walkTree(root);
  // what a folder holds beside its models (a board's images): a rename moves it, a delete removes it
  const otherFiles = tree.files.filter((file) => byExtension(file) === undefined);
  return { isContentRepo: true, folders: tree.folders, otherFiles, modelsFolder };
}

/**
 * The file that keeps a folder nobody has put a model into yet: git tracks
 * files, never a folder, so without it a new folder would reach no release,
 * and Load latest (git clean) would remove it without a word. A dotfile:
 * discovery and the validator skip it, and so does the folder listing's count.
 */
export const FOLDER_KEEPER = ".gitkeep";

/** create a folder under the processes root, with its keeper; returns the normalized path */
export async function createFolder(repo: ConnectedRepo, workspace: string, path: string): Promise<string> {
  const cfg = requireConfig(repo, workspace);
  const segments = folderSegments(path);
  if (segments.length === 0) {
    throw new AppError("scaffold/invalid-folder", "folder path must not be empty", { status: 400, expose: true });
  }
  const root = processesRoot(workspace, cfg);
  const target = resolve(root, ...segments);
  assertInsideRoot(target, root, `folder '${path}'`);
  assertRealInsideWorkspace(target, workspace, `folder '${path}'`, "scaffold/outside-processes-root");
  if (existsSync(target)) {
    throw new AppError("scaffold/folder-exists", `'${segments.join("/")}' already exists`, {
      status: 409,
      expose: true,
    });
  }
  await writeGuarded(`folder '${segments.join("/")}'`, async () => {
    await mkdir(target, { recursive: true });
    await writeFile(join(target, FOLDER_KEEPER), "", { flag: "wx" });
  });
  return segments.join("/");
}

/** what a create needs to know about its model kind — the two creates were
 *  ~50-line token-swap twins (extension, template, wire code, noun) */
interface CreateKindSpec {
  extension: string;
  noun: string;
  discover: (root: string, cfg: ContentConfig) => Promise<Array<{ id: string; path: string }>>;
  template: (id: string, name: string) => string;
  /** wire-pinned 409 code (scaffold/process-exists | scaffold/decision-exists) */
  existsCode: string;
}

/** the shared create core: slug, per-kind repo-wide stem uniqueness (process
 *  and decision ids stay SEPARATE namespaces — deliberate, test-pinned),
 *  traversal/symlink guards, EEXIST → 409, template write. Returns the
 *  repo-relative path; the wire row stays per wrapper. */
async function createModel(
  repo: ConnectedRepo,
  workspace: string,
  body: { name: string; folder?: string },
  spec: CreateKindSpec,
): Promise<{ id: string; repoPath: string; folder: string }> {
  const cfg = requireConfig(repo, workspace);
  const segments = folderSegments(body.folder ?? "");
  const id = processIdFromName(body.name);
  if (id === "") {
    throw new AppError(
      "scaffold/invalid-name",
      `'${body.name}' does not yield a usable file name — use at least one letter or digit`,
      { status: 400, expose: true },
    );
  }
  const duplicate = (await spec.discover(workspace, cfg)).find((m) => m.id === id);
  if (duplicate) {
    throw new AppError(
      spec.existsCode,
      `${spec.noun} '${id}' already exists (${duplicate.path}) — ids are unique across all folders`,
      { status: 409, expose: true },
    );
  }
  const root = processesRoot(workspace, cfg);
  const file = resolve(root, ...segments, `${id}${spec.extension}`);
  assertInsideRoot(file, root, `${spec.noun} '${id}'`);
  assertRealInsideWorkspace(file, workspace, `${spec.noun} '${id}'`, "scaffold/outside-processes-root");
  if (existsSync(file)) {
    // not discovered (e.g. under a dot-folder clash) but present on disk
    throw new AppError(spec.existsCode, `'${relative(workspace, file)}' already exists`, {
      status: 409,
      expose: true,
    });
  }
  await writeGuarded(`${spec.noun} '${id}'`, async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, spec.template(id, body.name.trim()), { flag: "wx" });
  });
  return { id, repoPath: relative(workspace, file).split(sep).join("/"), folder: segments.join("/") };
}

/**
 * Create a new process: <processes root>/<folder>/<slug(name)>.bpmn seeded
 * with the blank-diagram template. The id (= file stem) must be unique
 * REPO-WIDE among .bpmn files — a duplicate stem in another folder would
 * silently shadow one of the two files in discovery (repos/content.ts), so it
 * is refused up front. Returns the created process as the overview wire row
 * (dirty by definition: the file does not exist on origin yet).
 */
export async function createProcess(
  repo: ConnectedRepo,
  workspace: string,
  body: { name: string; folder?: string },
): Promise<ProcessInfo> {
  const { id, repoPath, folder } = await createModel(repo, workspace, body, {
    extension: ".bpmn",
    noun: "process",
    discover: discoverProcesses,
    template: newBpmnXml,
    existsCode: "scaffold/process-exists",
  });
  return {
    repo: repo.fullName,
    id,
    name: id,
    bpmn: repoPath,
    models: [{ notation: byExtension(repoPath)?.id ?? "text", path: repoPath }],
    folder,
    dirty: true, // brand-new — by definition not on origin yet
    liveSessions: 0,
  };
}

/**
 * Create a model of ANY template-capable notation — the registry-generic
 * sibling of createProcess/createDecision (#139): descriptor + template are
 * one lookup each, the create core (uniqueness per notation, traversal/
 * symlink guards, EEXIST → 409) is shared. A notation without a template is
 * a 422 — its files arrive via git only. The typed twins above keep their
 * wire-pinned richer rows; the web client's typed flows keep calling them.
 */
export async function createNotationModel(
  repo: ConnectedRepo,
  workspace: string,
  body: { notation: string; name: string; folder?: string },
): Promise<ModelInfo> {
  const descriptor = byId(body.notation);
  if (!descriptor) {
    throw new AppError("scaffold/unknown-notation", `unknown notation '${body.notation}'`, {
      status: 422,
      expose: true,
    });
  }
  if (templateFor(descriptor.id, "probe", "probe") === undefined) {
    throw new AppError(
      "scaffold/no-template",
      `a ${descriptor.noun.singular} cannot be created from the platform — ${descriptor.label} files arrive via git`,
      { status: 422, expose: true },
    );
  }
  const { id, repoPath, folder } = await createModel(repo, workspace, body, {
    extension: descriptor.extensions[0] ?? "",
    noun: descriptor.noun.singular,
    discover: async (root, cfg) => (await discoverModels(root, cfg)).filter((m) => m.notation === descriptor.id),
    template: (modelId, name) => templateFor(descriptor.id, modelId, name) ?? "",
    existsCode: "scaffold/model-exists",
  });
  return {
    repo: repo.fullName,
    id,
    name: id,
    path: repoPath,
    notation: descriptor.id,
    folder,
    dirty: true, // brand-new — by definition not on origin yet
    liveSessions: 0,
  };
}

/**
 * Create a new decision: the dmn sibling of createProcess with the same gates
 * (repo-wide unique .dmn stem, traversal/symlink guards, EEXIST → 409).
 */
export async function createDecision(
  repo: ConnectedRepo,
  workspace: string,
  body: { name: string; folder?: string },
): Promise<DecisionInfo> {
  const { id, repoPath, folder } = await createModel(repo, workspace, body, {
    extension: ".dmn",
    noun: "decision",
    discover: discoverDecisions,
    template: newDmnXml,
    existsCode: "scaffold/decision-exists",
  });
  return {
    repo: repo.fullName,
    id,
    name: id,
    path: repoPath,
    folder,
    dirty: true, // brand-new — by definition not on origin yet
    liveSessions: 0,
  };
}

/** hard cap on one move — far above any real reorganisation */
const MAX_MOVE_FILES = 100;

export interface MoveDeps {
  /** repo-qualified names of rooms with a loaded live document */
  liveDocs: () => string[];
  /** re-key one room's Yjs lineage to the moved file's room */
  renameLineage: (from: string, to: string) => void;
  /** remember the moves so the release pairs their halves (#208) — absent
   *  in tests that do not care; the file-name pairing still applies */
  recordRenames?: (pairs: Array<{ from: string; to: string }>) => Promise<void>;
  /** rewrite a model's LIVE document (RenameDeps.editContent): a board that
   *  shows a moved model by its path follows it. Absent: no model follows */
  editContent?: RenameDeps["editContent"];
  /** the loaded rooms nobody is in (a board's preview of a model) move along
   *  instead of refusing the move. Absent: every loaded room refuses */
  previews?: PreviewRooms;
  /** the repository's chain: the checks and the moves run in it (review L12) */
  serial?: Serial;
}

/** a retired room's final Yjs state, undefined when the room was not loaded */
export type Retired = Uint8Array | undefined;

/**
 * Loaded rooms no person is in: a board shows each model of its nodes
 * through a live session of the model's room that announces nobody until
 * the node is armed (@designiq/live-client setUser(null)). Such a room need
 * not refuse a move or a delete of its file: it is retired like a renamed
 * open model's (RenameDeps.rooms), so whatever it holds that is not yet
 * written through moves with the file, or goes with it. A room a person is
 * in keeps refusing: nobody's open editor is pulled away by a colleague.
 */
export interface PreviewRooms {
  /** whether a person may have the loaded room open (room-presence.ts
   *  attendedDocument): it fails closed, so an editor whose presence lapsed
   *  while it stayed connected still refuses */
  attended: (room: string) => boolean;
  /** RenameDeps.rooms.retire, the notice optional: a deleted file's room has
   *  nowhere to send its peers, they are disconnected */
  retire: (room: string, notice?: string) => Retired | Promise<Retired>;
  /** RenameDeps.rooms.hold */
  hold: RenameDeps["rooms"]["hold"];
  /** a retired room's final state becomes the moved file's lineage */
  saveLineage: (room: string, state: Uint8Array) => void;
  /** who moves (display name), as the moved notice names them */
  by: string;
  /** the people who have a loaded room open (display names), for a refusal to name
   *  them: a person cannot close a colleague's editor, but can ask them. Absent: unnamed */
  people?: (room: string) => string[];
}

/** what a move did (the wire's MoveModelsResult): the moved files, and the
 *  models that follow a moved one by its path (a board's model nodes),
 *  reported like a rename's callers */
export type MoveOutcome = MoveModelsResult;

/** repo-root-relative, forward slashes — the room/wire path shape */
const repoPath = (workspace: string, abs: string): string => relative(workspace, abs).split(sep).join("/");

/**
 * Whether `path`, as a board names the model at `modelPath` (a model node's
 * file), follows a move or a rename of that model. The index resolves a
 * board's node by notation and id like every reference, so it hands back
 * each node whose path has the model's stem. Only the model's own path
 * follows, and a stale one from an earlier move: in the models folder, with
 * no file there. A file there is another model with the same stem (git can
 * bring duplicates in, discovery keeps the first), and a path outside the
 * models folder names no model of the repo (the validator says so): both
 * stay as they are. Read BEFORE the files move.
 */
function followsByPath(workspace: string, cfg: ContentConfig, modelPath: string, path: string): boolean {
  const abs = resolve(workspace, path);
  if (abs === resolve(workspace, modelPath)) return true;
  return abs.startsWith(processesRoot(workspace, cfg) + sep) && !existsSync(abs);
}

/**
 * Move model files into another folder under the processes root (#182). A
 * model keeps its file stem (= its id): calledElement / calledDecision links
 * resolve by stem, so they keep resolving, and the per-notation stem
 * uniqueness cannot be broken by a move. A decision's `<stem>.tests.yaml`
 * travels with it.
 *
 * Every file is checked BEFORE the first rename (a known model, not open in a
 * live session, destination free), so a refused move changes nothing. Rooms
 * are keyed by path: a file a person has OPEN is refused rather than pulled
 * from under their editor; a closed one takes its Yjs lineage along, so
 * unreleased live edits survive. A room only a board holds as a preview
 * (deps.previews) moves like a renamed open model: its peers are told the new
 * path, its final state becomes the moved file and its lineage. A model
 * already in the target folder is skipped.
 *
 * A board names the models it shows by PATH: every board that shows a moved
 * model is rewritten to its new path in its live document (open or not, like
 * a rename's callers), and reported in updatedReferences. A node that names
 * another file with the same stem, or a path outside the models folder,
 * keeps its path (followsByPath).
 */
export async function moveModels(
  repo: ConnectedRepo,
  workspace: string,
  body: MoveModelsBody,
  deps: MoveDeps,
): Promise<MoveOutcome> {
  const cfg = requireConfig(repo, workspace);
  const requested = [...new Set(body.paths.map((p) => p.trim()).filter(Boolean))];
  if (requested.length === 0) {
    throw new AppError("move/no-paths", "select at least one model to move", { status: 400, expose: true });
  }
  if (requested.length > MAX_MOVE_FILES) {
    throw new AppError("move/too-many", `a move takes at most ${MAX_MOVE_FILES} models`, {
      status: 400,
      expose: true,
    });
  }
  const segments = folderSegments(body.folder);
  const root = processesRoot(workspace, cfg);
  const targetDir = resolve(root, ...segments);
  assertInsideRoot(targetDir, root, `folder '${body.folder}'`);
  assertRealInsideWorkspace(targetDir, workspace, `folder '${body.folder}'`, "scaffold/outside-processes-root");

  const checkAndMove = async (moved: Array<{ from: string; to: string }>) => {
    // discovery is the allow-list: only registered model files under the
    // processes root — no traversal, no foreign files
    const models = new Map((await discoverModels(workspace, cfg)).map((m) => [m.path, m]));
    const live = new Set(deps.liveDocs());
    const room = (path: string): string => roomName(repo.fullName, path);
    const plan: Array<{ from: string; to: string }> = [];
    /** the planned files whose room is loaded as a preview only */
    const previewed = new Set<string>();
    for (const path of requested) {
      const model = models.get(path);
      if (!model) {
        throw new AppError("move/unknown-model", `not a model in ${repo.fullName}: ${path}`, {
          status: 404,
          expose: true,
        });
      }
      const files = [path];
      if (model.notation === "dmn" && existsSync(resolve(workspace, testsPathFor(path))))
        files.push(testsPathFor(path));
      for (const from of files) {
        const to = repoPath(workspace, join(targetDir, basename(from)));
        if (to === from) continue; // already there
        assertModelFile(workspace, cfg, from, "move/unsafe-path");
        assertModelFile(workspace, cfg, to, "move/unsafe-path");
        if (live.has(room(from))) {
          if (!deps.previews || deps.previews.attended(room(from))) {
            throw openRefusal("move", from, room(from), deps.previews);
          }
          previewed.add(from);
        }
        if (existsSync(resolve(workspace, to)) || plan.some((p) => p.to === to)) {
          throw new AppError("move/target-exists", `'${to}' already exists`, { status: 409, expose: true });
        }
        plan.push({ from, to });
      }
    }

    // who shows a moved model by its path, read BEFORE the files move (the
    // index reads the tree): per such model, each path it names the moved
    // model by, a stale one from an earlier move included (references resolve
    // by notation and id, and a move keeps the id), never another file with
    // the same stem (followsByPath)
    const followers = new Map<string, Map<string, string>>();
    if (deps.editContent && plan.length > 0) {
      const index = await buildRepoIndex(workspace, cfg);
      for (const { from, to } of plan) {
        for (const ref of index.incoming(from)) {
          if (ref.to.path === undefined || ref.to.path === to) continue;
          if (!followsByPath(workspace, cfg, from, ref.to.path)) continue;
          const moves = followers.get(ref.from.path) ?? new Map<string, string>();
          followers.set(ref.from.path, moves.set(ref.to.path, to));
        }
      }
    }

    if (plan.length > 0) {
      await writeGuarded(`folder '${segments.join("/")}'`, () => mkdir(targetDir, { recursive: true }));
    }
    const previews = deps.previews;
    // a retired room's peers head for the new path at once: its load waits
    // until the file and lineage are in place (the rename's hold). A load of
    // an old room still on its way waits too, and then finds no file
    const release = previews ? previews.hold(plan.flatMap((p) => [room(p.from), room(p.to)])) : () => undefined;
    try {
      // which rooms go, every one checked before the first file moves: all or nothing
      const retiring = roomsToRetire(
        deps,
        previews,
        plan.map(({ from }) => ({ room: room(from), file: from })),
        previewed,
        "move",
      );
      for (const { from, to } of plan) {
        // retire BEFORE the move: from here on the old room never writes through
        // again, a store still on its way included (undefined when the board
        // closed it meanwhile)
        const state = retiring.has(room(from))
          ? await previews?.retire(room(from), movedNotice(repo.fullName, to, previews.by))
          : undefined;
        try {
          await renameNoReplace(resolve(workspace, from), resolve(workspace, to));
        } catch (e) {
          // the retired room no longer persists: keep what it held under the
          // OLD name, where the file still is
          if (state) previews?.saveLineage(room(from), state);
          throw e;
        }
        deps.renameLineage(room(from), room(to));
        if (state) {
          // the live state may be ahead of the last write-through (debounce)
          await writeFile(resolve(workspace, to), contentOf(state, to));
          previews?.saveLineage(room(to), state);
        }
        moved.push({ from, to });
      }
    } finally {
      release();
    }
    return followers;
  };
  // the checks and the moves in the repository's chain: nothing moves, renames or
  // deletes a file of it between the two (review L12). A move cut off part way is
  // journaled for what moved, then reported
  const step = await (deps.serial ?? unchained)(async () => {
    const moved: Array<{ from: string; to: string }> = [];
    try {
      const followers = await checkAndMove(moved);
      return { moved, followers };
    } catch (e) {
      return { moved, error: raced(e, "a model of the move", "move/raced") };
    }
  });
  const moved = step.moved;
  await journal(deps.recordRenames, repo, moved);
  if ("error" in step) {
    if (moved.length > 0) {
      console.log(`move in ${repo.fullName}: cut off after ${moved.length} file(s): ${(step.error as Error).message}`);
    }
    throw step.error;
  }
  const followers = step.followers;

  const updatedReferences: string[] = [];
  const failedReferences: string[] = [];
  for (const [follower, moves] of followers) {
    // a board moved along is rewritten at its new path
    const path = moved.find((m) => m.from === follower)?.to ?? follower;
    const notation = byExtension(path)?.id ?? "";
    try {
      await deps.editContent?.(path, (content) => retargetMovedPaths(notation, content, moves));
      updatedReferences.push(path);
    } catch (e) {
      console.log(`move in ${repo.fullName}: the paths in ${path} not updated: ${(e as Error).message}`);
      failedReferences.push(path);
    }
  }
  return { moved, updatedReferences, failedReferences };
}

/** a move or a delete of `file`, or of its folder, refused: a person has it open */
/**
 * A move or a delete refused for a file a person has open (409, nothing
 * changes). It names who has the file's room open where the host knows
 * (PreviewRooms.people), as a folder's refusal does: a person cannot close a
 * colleague's editor, but can ask them. Its details carry them for a client.
 */
const openRefusal = (
  op: "move" | "delete" | "folder",
  file: string,
  room: string,
  previews: Pick<PreviewRooms, "people"> | undefined,
): AppError => {
  const people = previews?.people?.(room) ?? [];
  return new AppError(
    `${op}/live-session`,
    people.length > 0
      ? `'${file}' is open in a live editing session by ${people.join(", ")}: ask them to close it, then try again`
      : `'${file}' is open in a live editing session: try again once it is closed`,
    { status: 409, expose: true, details: { files: [file], people } },
  );
};

/**
 * The rooms of the planned files that are retired right before their files move
 * or go: a room loaded at the check (`previewed`), or one loaded since. Such a
 * room (a REST or MCP save, a board that opened the model meanwhile) stored its
 * file after the move or the delete and brought the old file back. A room a
 * person is in now refuses, as at the check. Asked for every planned file once
 * the operation holds their loads and before the first file moves or goes, so a
 * refusal still changes nothing (all or nothing, #210): it was asked per file
 * inside the loop, and one refused there left the files before it moved or
 * deleted, without the journal or the boards' rewrite. A held room cannot load
 * meanwhile, so the loop only retires. Without `previews` no room is retired.
 */
function roomsToRetire(
  deps: { liveDocs: () => string[] },
  previews: Pick<PreviewRooms, "attended" | "people"> | undefined,
  planned: ReadonlyArray<{ room: string; file: string }>,
  previewed: ReadonlySet<string>,
  op: "move" | "delete" | "folder",
): Set<string> {
  const retiring = new Set<string>();
  if (!previews) return retiring;
  const live = new Set(deps.liveDocs());
  for (const { room, file } of planned) {
    if (live.has(room) && previews.attended(room)) throw openRefusal(op, file, room, previews);
    if (live.has(room) || previewed.has(file)) retiring.add(room);
  }
  return retiring;
}

/** record renames/moves for the release pairing — best effort: a lost entry
 *  only costs the pairing (the file-name rule still pairs a move), never the
 *  operation that already happened on disk */
async function journal(
  record: MoveDeps["recordRenames"],
  repo: ConnectedRepo,
  pairs: Array<{ from: string; to: string }>,
): Promise<void> {
  try {
    await record?.(pairs);
  } catch (e) {
    console.log(`rename journal of ${repo.fullName} not updated: ${(e as Error).message}`);
  }
}

/** refuse to move, rename or delete `file` (repo-relative) when it is a link or leads
 *  out of the workspace or models folder (modelFileRefusal, the guard of every
 *  model read and write): discovery lists regular files only, but a sidecar or a
 *  target path is no discovered model, and a folder on the way may be a link */
function assertModelFile(workspace: string, cfg: ContentConfig, file: string, code: string): void {
  const why = modelFileRefusal(resolve(workspace, file), workspace, cfg.models);
  if (why) throw new AppError(code, `${file} ${why}`, { status: 400, expose: true });
}

/** a model file plus the files that travel with it — a decision's tests sidecar */
function companions(workspace: string, model: DiscoveredModel): string[] {
  const files = [model.path];
  if (model.notation === "dmn" && existsSync(resolve(workspace, testsPathFor(model.path)))) {
    files.push(testsPathFor(model.path));
  }
  return files;
}

/** the discovered model at `path` — discovery is the allow-list (no
 *  traversal, no foreign files), so an unknown path is a 404 */
function knownModel(
  repo: ConnectedRepo,
  models: DiscoveredModel[],
  path: string | undefined,
  code: string,
): DiscoveredModel {
  const model = typeof path === "string" ? models.find((m) => m.path === path.trim()) : undefined;
  if (!model) {
    throw new AppError(code, `not a model in ${repo.fullName}: ${path}`, { status: 404, expose: true });
  }
  return model;
}

/** the new id of a rename/duplicate: the create slug rule, unique per notation */
function newModelId(models: DiscoveredModel[], model: DiscoveredModel, name: string, existsCode: string): string {
  const id = processIdFromName(name);
  if (id === "") {
    throw new AppError(
      "scaffold/invalid-name",
      `'${name}' does not yield a usable file name — use at least one letter or digit`,
      { status: 400, expose: true },
    );
  }
  const clash = models.find((m) => m.notation === model.notation && m.id === id);
  if (clash) {
    const noun = byId(model.notation)?.noun.singular ?? "model";
    throw new AppError(
      existsCode,
      `${noun} '${id}' already exists (${clash.path}) — ids are unique across all folders`,
      {
        status: 409,
        expose: true,
      },
    );
  }
  return id;
}

/** the path a file of `model` gets under the new id — same folder, same
 *  extension (a notation may register several), the tests sidecar keyed along */
function pathUnderId(model: DiscoveredModel, file: string, id: string): string {
  const suffix = basename(file).slice(model.id.length); // ".bpmn", ".tests.yaml"
  return posix.join(posix.dirname(file), `${id}${suffix}`);
}

/** the target of a rename/duplicate must be free — on disk AND as a room */
function assertFree(repo: ConnectedRepo, workspace: string, path: string, live: Set<string>, code: string): void {
  const abs = resolve(workspace, path);
  assertRealInsideWorkspace(abs, workspace, `'${path}'`, "scaffold/outside-processes-root");
  if (existsSync(abs)) {
    throw new AppError(code, `'${path}' already exists`, { status: 409, expose: true });
  }
  // a document still loaded under that name (a file just renamed AWAY from
  // it, unloading) would be served to the next editor instead of this one
  if (live.has(roomName(repo.fullName, path))) {
    throw new AppError(code, `'${path}' is still closing in a live session — try again in a moment`, {
      status: 409,
      expose: true,
    });
  }
}

/** the document text a Yjs state holds — the structured lane encodes its
 *  snapshot, a text room is its CONTENT_KEY (collab.ts onStoreDocument) */
function contentOf(state: Uint8Array, path: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const codec = docCodecForPath(path);
  const content = codec ? codec.encode(readSnapshot(doc)) : doc.getText(CONTENT_KEY).toString();
  doc.destroy();
  return content;
}

export interface RenameDeps {
  /** repo-qualified names of rooms with a loaded live document */
  liveDocs: () => string[];
  rooms: {
    /** close a LOADED room for good: broadcast `notice` to its peers, disconnect
     *  them, stop it from persisting, and hand back its final Yjs state —
     *  undefined when the room is not loaded. A promise: the state comes once a
     *  store of the room still on its way wrote its file (room-migrations.ts
     *  retireRoom), so the file is moved or deleted after that write, never before */
    retire: (room: string, notice: string) => Retired | Promise<Retired>;
    /** loads of `rooms` wait until the returned release() runs */
    hold: (rooms: string[]) => () => void;
  };
  lineage: {
    save: (room: string, state: Uint8Array) => void;
    drop: (room: string) => void;
    rename: (from: string, to: string) => void;
  };
  /** rewrite a model's LIVE document (open or not) — the co-editor path, so an
   *  open caller sees the change and nothing is overwritten on disk behind it */
  editContent: (path: string, edit: (content: string) => string) => Promise<void>;
  recordRenames?: MoveDeps["recordRenames"];
  /** a renamed model's open todos follow its new id — in the background
   *  (application/todo-jobs.ts); absent when the host has no tracker */
  todos?: { move(from: TodoModelRef, to: { model: string; file: string }): TodoJobWire };
  /** the repository's chain: the checks and the rename run in it (review L12) */
  serial?: Serial;
}

/**
 * Give a model a new id (#208). The id IS the file stem, so the file is
 * renamed — same folder, same extension; a decision's `<stem>.tests.yaml`
 * follows. The new stem follows the create rules (slug, unique per notation).
 * Only the id changes: the title inside the model and its XML/element ids
 * are content (file-scoped; references resolve by stem, never by XML id).
 *
 * The file may be OPEN: rooms are keyed by path, so its room is retired — the
 * peers are told where the document went and disconnected, its final state
 * (unreleased edits included) becomes the new file and the new room's
 * lineage. Loads of the new room wait until that is in place. A closed file
 * takes its lineage along (like a move).
 *
 * References follow: every model pointing at the old id (calledElement,
 * decisionRef …) is rewritten in its live document, a board's node where its
 * path follows the model (followsByPath). A caller that cannot be
 * rewritten is reported, not fatal — the rename already happened, and the
 * validator warns about the dangling link.
 */
export async function renameModel(
  repo: ConnectedRepo,
  workspace: string,
  body: RenameModelBody,
  by: string,
  deps: RenameDeps,
): Promise<RenameModelResult> {
  const cfg = requireConfig(repo, workspace);
  const checkAndRename = async () => {
    const models = await discoverModels(workspace, cfg);
    const model = knownModel(repo, models, body.path, "rename/unknown-model");
    if (processIdFromName(body.name) === model.id) {
      throw new AppError("rename/unchanged", `'${model.id}' already has this name`, { status: 400, expose: true });
    }
    const id = newModelId(models, model, body.name, "rename/model-exists");
    const live = new Set(deps.liveDocs());
    const plan = companions(workspace, model).map((from) => ({ from, to: pathUnderId(model, from, id) }));
    for (const { from, to } of plan) {
      assertModelFile(workspace, cfg, from, "rename/unsafe-path");
      assertModelFile(workspace, cfg, to, "rename/unsafe-path");
      assertFree(repo, workspace, to, live, "rename/target-exists");
    }

    // who points at the model — read BEFORE the files move (the index reads the
    // tree). A board names it by path: only the paths that follow the model
    // are rewritten (followsByPath), and a board that names it by none of them
    // (another file with the same stem) is no caller
    const index = await buildRepoIndex(workspace, cfg);
    const incoming = index
      .incoming(model.path)
      .filter((r) => r.to.path === undefined || followsByPath(workspace, cfg, model.path, r.to.path));
    const callers = [...new Set(incoming.map((r) => r.from.path))];
    const paths = new Set(incoming.flatMap((r) => (r.to.path === undefined ? [] : [r.to.path])));

    const room = (path: string): string => roomName(repo.fullName, path);
    // the new rooms' loads wait for their file and lineage; one of the old room
    // still on its way waits too, and then finds no file
    const release = deps.rooms.hold(plan.flatMap((f) => [room(f.from), room(f.to)]));
    try {
      for (const { from, to } of plan) {
        // retire BEFORE the rename: from here on the old room never writes
        // through again (a store still on its way wrote its file before the
        // retire hands back), and its peers already head for the new path
        const state = await deps.rooms.retire(room(from), movedNotice(repo.fullName, to, by));
        try {
          await renameNoReplace(resolve(workspace, from), resolve(workspace, to));
        } catch (e) {
          // the retired room no longer persists — keep its unsaved edits under
          // the OLD name, where the file still is (the next open restores them)
          if (state) deps.lineage.save(room(from), state);
          throw e;
        }
        if (state) {
          // the live state may be ahead of the last write-through (debounce)
          await writeFile(resolve(workspace, to), contentOf(state, to));
          deps.lineage.save(room(to), state);
          deps.lineage.drop(room(from));
        } else {
          deps.lineage.rename(room(from), room(to));
        }
        renamed.push({ from, to });
      }
    } finally {
      release();
    }
    return { model, id, callers, paths };
  };
  // the checks and the rename in the repository's chain: a second rename onto the
  // same name, a move or a delete of the model never slips in between (review L12)
  const renamed: Array<{ from: string; to: string }> = [];
  const step = await (deps.serial ?? unchained)(async () => {
    try {
      return await checkAndRename();
    } catch (e) {
      return { error: raced(e, `'${body.path}'`, "rename/raced") };
    }
  });
  await journal(deps.recordRenames, repo, renamed);
  if ("error" in step) throw step.error;
  const { model, id, callers, paths } = step;
  const newPath = renamed[0]?.to ?? pathUnderId(model, model.path, id);

  // todos are filed under the model id — they follow it (a job: the tracker
  // takes one write at a time, the rename does not wait for that)
  let todoJob: TodoJobWire | undefined;
  if (hasTodos(model.notation) && deps.todos) {
    try {
      todoJob = deps.todos.move({ notation: model.notation, id: model.id }, { model: id, file: newPath });
    } catch (e) {
      console.log(`rename ${model.path} → ${id}: todos not moved: ${(e as Error).message}`);
    }
  }

  const updatedReferences: string[] = [];
  const failedReferences: string[] = [];
  const spec = { notation: model.notation, from: model.id, to: id, paths };
  for (const caller of callers) {
    // a model calling itself was renamed above — rewrite it at its new path
    const path = renamed.find((r) => r.from === caller)?.to ?? caller;
    const notation = byExtension(path)?.id ?? "";
    try {
      await deps.editContent(path, (content) => retargetRefs(notation, content, spec));
      updatedReferences.push(path);
    } catch (e) {
      console.log(`rename ${model.path} → ${id}: reference in ${path} not updated: ${(e as Error).message}`);
      failedReferences.push(path);
    }
  }
  return { id, path: newPath, renamed, updatedReferences, failedReferences, ...(todoJob ? { todoJob } : {}) };
}

export interface DuplicateDeps {
  /** the LIVE content of a document — unreleased edits included */
  readContent: (path: string) => Promise<string>;
}

/**
 * Copy a model into the same folder under a new id (#209) — the source's
 * current LIVE content (unreleased edits included), byte for byte: element
 * and model ids are file-scoped and references resolve by file stem, so the
 * copy is validator-clean as is. A decision's tests sidecar is copied too —
 * the copy decides exactly like the source, so its cases hold, and the first
 * diverging edit shows up as a failing case. Todos, history and presence
 * belong to the source and stay there.
 */
export async function duplicateModel(
  repo: ConnectedRepo,
  workspace: string,
  body: DuplicateModelBody,
  deps: DuplicateDeps,
): Promise<DuplicateModelResult> {
  const cfg = requireConfig(repo, workspace);
  const models = await discoverModels(workspace, cfg);
  const model = knownModel(repo, models, body.path, "duplicate/unknown-model");
  const id = newModelId(models, model, body.name, "duplicate/model-exists");
  const plan = companions(workspace, model).map((from) => ({ from, to: pathUnderId(model, from, id) }));
  for (const { from, to } of plan) {
    assertModelFile(workspace, cfg, from, "duplicate/unsafe-path");
    assertModelFile(workspace, cfg, to, "duplicate/unsafe-path");
    assertFree(repo, workspace, to, new Set(), "duplicate/target-exists");
  }

  // read everything first — a failed read must not leave half a copy behind
  const contents = await Promise.all(plan.map(({ from }) => deps.readContent(from)));
  const created: string[] = [];
  for (const [i, { to }] of plan.entries()) {
    await writeGuarded(`'${to}'`, () => writeFile(resolve(workspace, to), contents[i] ?? "", { flag: "wx" }));
    created.push(to);
  }
  const rootPrefix = cfg.processes === "." ? "" : `${cfg.processes}/`;
  const path = created[0] ?? pathUnderId(model, model.path, id);
  const rel = path.startsWith(rootPrefix) ? path.slice(rootPrefix.length) : path;
  return {
    model: {
      repo: repo.fullName,
      id,
      name: id,
      path,
      notation: model.notation,
      folder: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "",
      dirty: true, // brand-new — by definition not on origin yet
      liveSessions: 0,
    },
    created,
  };
}

/** hard cap on one delete — the same bound as a move */
const MAX_DELETE_FILES = MAX_MOVE_FILES;

export interface DeleteDeps {
  /** repo-qualified names of rooms with a loaded live document */
  liveDocs: () => string[];
  /** forget a deleted file's Yjs lineage */
  dropLineage: (room: string) => void;
  /** the loaded rooms nobody is in (a board's preview of a model) are
   *  retired with their file instead of refusing the delete. Absent:
   *  every loaded room refuses. `hold`: a load of a deleted model's room
   *  still on its way waits until its file went, and then finds none */
  previews?: Pick<PreviewRooms, "attended" | "retire" | "people"> & Partial<Pick<PreviewRooms, "hold">>;
  /** close a deleted model's open todos in the background (`closeTodos`) —
   *  absent when the host has no tracker */
  todos?: { close(from: TodoModelRef): TodoJobWire };
  /** close them once the deletion is on the default branch instead (review L15):
   *  "Load latest" undoes a delete, and its todos stay open then. Answers those
   *  that close now all the same: a model the default branch never had has no
   *  deletion to wait for. Absent: all at once (the in-place host checkout, which
   *  never sees its default branch move) */
  closeTodosOnMerge?: (
    closes: Array<{ path: string } & TodoModelRef>,
  ) => Promise<Array<{ path: string } & TodoModelRef>>;
  /** the repository's chain: the checks and the deletes run in it (review L12) */
  serial?: Serial;
}

/**
 * Delete model files (#210); a decision's tests sidecar goes along. Every
 * file is checked BEFORE the first delete (a known model, not open in a live
 * session), so a refused delete changes nothing and names the file that
 * blocked it. A model a person has open is refused rather than pulled from
 * under their editor (move's rule); a room only a board holds as a preview
 * (deps.previews) is retired first: its peers are disconnected, and it can
 * never write the deleted file back. Nothing is committed: a released
 * model's deletion ships with the next release; a never-released one is
 * simply gone. The todos `closeTodos` asks to close close once the deletion is
 * on the default branch (deps.closeTodosOnMerge): until then it can still be
 * undone ("Load latest"), and they stay open with it (review L15). Those of a
 * model the default branch never had close at once: no deletion of it ever gets
 * there.
 */
export async function deleteModels(
  repo: ConnectedRepo,
  workspace: string,
  body: DeleteModelsBody,
  deps: DeleteDeps,
): Promise<DeleteModelsResult> {
  const cfg = requireConfig(repo, workspace);
  const requested = [...new Set(body.paths.map((p) => p.trim()).filter(Boolean))];
  if (requested.length === 0) {
    throw new AppError("delete/no-paths", "select at least one model to delete", { status: 400, expose: true });
  }
  if (requested.length > MAX_DELETE_FILES) {
    throw new AppError("delete/too-many", `a delete takes at most ${MAX_DELETE_FILES} models`, {
      status: 400,
      expose: true,
    });
  }
  // the checks and the deletes in the repository's chain: a file a move takes away
  // meanwhile is never reported deleted (review L12)
  const files = await (deps.serial ?? unchained)(async () => {
    const models = await discoverModels(workspace, cfg);
    const live = new Set(deps.liveDocs());
    const planned: string[] = [];
    const previewed = new Set<string>();
    for (const path of requested) {
      for (const file of companions(workspace, knownModel(repo, models, path, "delete/unknown-model"))) {
        // checked for every file before any goes: all or nothing
        assertModelFile(workspace, cfg, file, "delete/unsafe-path");
        const room = roomName(repo.fullName, file);
        if (live.has(room)) {
          if (!deps.previews || deps.previews.attended(room)) throw openRefusal("delete", file, room, deps.previews);
          previewed.add(file);
        }
        planned.push(file);
      }
    }
    const release = deps.previews?.hold?.(planned.map((file) => roomName(repo.fullName, file))) ?? (() => undefined);
    try {
      // which rooms go, every one checked before the first file goes: all or nothing
      const retiring = roomsToRetire(
        deps,
        deps.previews,
        planned.map((file) => ({ room: roomName(repo.fullName, file), file })),
        previewed,
        "delete",
      );
      for (const file of planned) {
        // a retired room never stores again, and a store of it still on its way
        // wrote its file before the retire hands back: an edit would otherwise
        // write the deleted file back
        const room = roomName(repo.fullName, file);
        if (retiring.has(room)) await deps.previews?.retire(room);
        try {
          await rm(resolve(workspace, file));
        } catch (e) {
          throw raced(e, `'${file}'`, "delete/raced");
        }
        deps.dropLineage(room);
      }
    } finally {
      release();
    }
    return planned;
  });
  // asked for: the deleted models' todos are closed (they would point at
  // nothing otherwise)
  const todoJobs = body.closeTodos ? await closeDeletedTodos(repo, deps, requested) : [];
  return { deleted: files, ...(todoJobs.length > 0 ? { todoJobs } : {}) };
}

/**
 * The todos of deleted models (`paths`, repo-relative; a path of no notation with
 * todos is skipped), closed once the deletion is on the default branch where the
 * host sees it get there, else now; in the background, one tracker write at a time.
 * Returns the jobs that close now.
 */
async function closeDeletedTodos(
  repo: ConnectedRepo,
  deps: Pick<DeleteDeps, "todos" | "closeTodosOnMerge">,
  paths: readonly string[],
): Promise<TodoJobWire[]> {
  const todoJobs: TodoJobWire[] = [];
  const closes = paths.flatMap((path) => {
    const notation = byExtension(path)?.id;
    return notation && hasTodos(notation) ? [{ path, notation, id: modelStem(path) }] : [];
  });
  // a record that fails closes them now: what the person asked for, sooner
  const now =
    closes.length > 0 && deps.closeTodosOnMerge
      ? await deps.closeTodosOnMerge(closes).catch((e: unknown) => {
          console.log(
            `delete in ${repo.fullName}: the todos to close were not recorded, closed now: ${(e as Error).message}`,
          );
          return closes;
        })
      : closes;
  if (deps.todos) {
    for (const { path, notation, id } of now) {
      try {
        todoJobs.push(deps.todos.close({ notation, id }));
      } catch (e) {
        console.log(`delete ${path}: todos not closed: ${(e as Error).message}`);
      }
    }
  }
  return todoJobs;
}

/** the most files a folder rename or delete takes: a folder past it is a git job */
const MAX_FOLDER_FILES = 1000;

/** a folder of the models, as a rename or a delete finds it: its paths and every file in it */
interface FoundFolder {
  /** processes-root-relative, normalized */
  path: string;
  /** absolute */
  abs: string;
  /** repo-relative, forward slashes */
  repoPath: string;
  /** every file in it, its subfolders' too, dotfiles included: repo-relative, sorted */
  files: string[];
}

/** every file under `dir` (absolute), dotfiles included; a link is a file here (never followed) */
async function filesIn(dir: string, workspace: string, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) await filesIn(abs, workspace, out);
    else out.push(repoPath(workspace, abs));
    if (out.length > MAX_FOLDER_FILES) {
      throw new AppError(
        "folder/too-many",
        `the folder holds more than ${MAX_FOLDER_FILES} files: reorganise it in the repository itself`,
        { status: 400, expose: true },
      );
    }
  }
  return out;
}

/** the folder at `path` (processes-root-relative), checked like every write: a real folder inside the models */
async function existingFolder(repo: ConnectedRepo, workspace: string, path: string): Promise<FoundFolder> {
  const cfg = requireConfig(repo, workspace);
  const segments = folderSegments(path);
  if (segments.length === 0) {
    throw new AppError("folder/invalid", "name a folder inside the models folder, not the models folder itself", {
      status: 400,
      expose: true,
    });
  }
  const root = processesRoot(workspace, cfg);
  if (modelsFolderRefusal(workspace, cfg.models)) {
    throw new AppError("folder/unknown", `no folder '${segments.join("/")}' in ${repo.fullName}`, {
      status: 404,
      expose: true,
    });
  }
  const abs = resolve(root, ...segments);
  assertInsideRoot(abs, root, `folder '${path}'`);
  assertRealInsideWorkspace(abs, workspace, `folder '${path}'`, "scaffold/outside-processes-root");
  // a link is never a folder of the models (walkTree lists none), and a file is none either
  const stat = lstatSync(abs, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) {
    throw new AppError("folder/unknown", `no folder '${segments.join("/")}' in ${repo.fullName}`, {
      status: 404,
      expose: true,
    });
  }
  return {
    path: segments.join("/"),
    abs,
    repoPath: repoPath(workspace, abs),
    files: (await filesIn(abs, workspace)).sort(),
  };
}

/**
 * The rooms loaded for files in `folder`: a room a person is in refuses the
 * whole operation (409, nothing changes), as it refuses a move or a delete of
 * its model; a room only a board previews goes along (PreviewRooms). Returns
 * the repo-relative paths of the previewed ones.
 */
function previewedIn(
  repo: ConnectedRepo,
  folder: FoundFolder,
  liveDocs: string[],
  previews: Pick<PreviewRooms, "attended" | "people"> | undefined,
  code: string,
): Set<string> {
  const prefix = roomName(repo.fullName, `${folder.repoPath}/`);
  const previewed = new Set<string>();
  /** the files of the folder people have open, with who has them open */
  const open: Array<{ path: string; people: string[] }> = [];
  for (const room of liveDocs) {
    if (!room.startsWith(prefix)) continue;
    const path = room.slice(repo.fullName.length + 1);
    if (!previews || previews.attended(room)) open.push({ path, people: previews?.people?.(room) ?? [] });
    else previewed.add(path);
  }
  if (open.length > 0) throw folderInUse(code, folder.path, open);
  return previewed;
}

/** the most files a folder refusal lists */
const OPEN_FILES_NAMED = 5;

/**
 * A folder's rename or delete refused for the files people have open in it, naming
 * them and who has each open (acceptance: "close it first" named nobody, and the
 * person could not close a colleague's editor). Its details carry them for a client.
 */
function folderInUse(code: string, folder: string, open: Array<{ path: string; people: string[] }>): AppError {
  const named = open
    .slice(0, OPEN_FILES_NAMED)
    .map(({ path, people }) => (people.length > 0 ? `'${path}' (open by ${people.join(", ")})` : `'${path}'`));
  const more = open.length > OPEN_FILES_NAMED ? ` and ${open.length - OPEN_FILES_NAMED} more` : "";
  const everyone = [...new Set(open.flatMap((o) => o.people))];
  const ask =
    everyone.length > 0
      ? `ask ${everyone.join(", ")} to close ${open.length === 1 ? "it" : "them"}, then try again`
      : `try again once ${open.length === 1 ? "it is" : "they are"} closed`;
  return new AppError(
    code,
    `${open.length === 1 ? "A file" : `${open.length} files`} in '${folder}' ${open.length === 1 ? "is" : "are"} open ` +
      `in a live editing session: ${named.join(", ")}${more}. A folder changes only while nobody has a file in it ` +
      `open: ${ask}.`,
    { status: 409, expose: true, details: { files: open.map((o) => o.path), people: everyone } },
  );
}

/** every board of the models folder and the files it shows by path (boardFiles), read from the tree */
async function boardsShowing(
  workspace: string,
  cfg: ContentConfig,
): Promise<Map<string, ReturnType<typeof boardFiles>>> {
  const boards = new Map<string, ReturnType<typeof boardFiles>>();
  for (const model of await discoverModels(workspace, cfg)) {
    if (model.notation !== "board") continue;
    try {
      boards.set(model.path, boardFiles(await readFile(resolve(workspace, model.path), "utf8")));
    } catch (e) {
      console.log(`board ${model.path} not read: ${(e as Error).message}`);
    }
  }
  return boards;
}

/**
 * What outside a folder shows a file in it, before a rename or a delete: the
 * boards whose image nodes name an image in it (review L98). A rename
 * rewrites them to the new path; after a delete they show nothing there. The
 * boards that show a model in it are its references (GET /references), as for
 * a model; the boards in the folder go along.
 */
export async function folderUsage(
  repo: ConnectedRepo,
  workspace: string,
  path: string,
  /** who has a file's room open (display names); undefined: nobody (a room not loaded, a board's preview) */
  openBy?: (room: string) => string[] | undefined,
): Promise<FolderUsageWire> {
  const cfg = requireConfig(repo, workspace);
  const folder = await existingFolder(repo, workspace, path);
  const files = new Set(folder.files);
  const imageBoards: string[] = [];
  for (const [board, shown] of await boardsShowing(workspace, cfg)) {
    if (board.startsWith(`${folder.repoPath}/`)) continue;
    if (shown.images.some((image) => files.has(image))) imageBoards.push(board);
  }
  const open = openBy
    ? folder.files.flatMap((file) => {
        const people = openBy(roomName(repo.fullName, file));
        return people ? [{ path: file, people }] : [];
      })
    : [];
  return {
    path: folder.path,
    files: folder.files,
    imageBoards: imageBoards.sort(),
    ...(openBy ? { openBy: open } : {}),
  };
}

/**
 * Rename a folder of the models (same parent folder, a new name): the folder
 * moves whole, with everything in it, its subfolders included. A model keeps
 * its file stem (its id), so the links between models keep resolving, as in
 * a move; every board that shows a model in it by its path follows the new
 * one (followsByPath), the boards in the folder included, at their new path,
 * and so does every board that shows an image in it (review L98).
 *
 * Every file's room is checked first: a file a person has open refuses the
 * rename (409) and nothing moves, as a move refuses it; a room a board only
 * previews moves along, its peers told the new path, its final state the new
 * file and lineage. Each file's lineage follows it, and the renames are
 * journaled, so the release ships them as renames. Nothing is committed.
 */
export async function renameFolder(
  repo: ConnectedRepo,
  workspace: string,
  body: RenameFolderBody,
  deps: MoveDeps,
): Promise<RenameFolderResult> {
  const cfg = requireConfig(repo, workspace);
  const name = folderSegments(body.name);
  if (name.length !== 1) {
    throw new AppError("folder/invalid", "a folder's new name is one name, without '/'", { status: 400, expose: true });
  }
  const room = (file: string): string => roomName(repo.fullName, file);
  // the checks and the rename in the repository's chain, as a move's (review L12): no
  // rename, move, delete or catch-up changes a file of the folder between the two.
  // The journal and the boards' paths follow once the chain is free again: they open rooms
  const step = await (deps.serial ?? unchained)(async () => {
    const folder = await existingFolder(repo, workspace, body.path);
    const parent = folder.path.includes("/") ? folder.path.slice(0, folder.path.lastIndexOf("/")) : "";
    const path = parent ? `${parent}/${name[0]}` : (name[0] ?? "");
    if (path === folder.path) return { folder, path, plan: [], followers: new Map<string, Map<string, string>>() };
    const root = processesRoot(workspace, cfg);
    const target = resolve(root, ...path.split("/"));
    assertInsideRoot(target, root, `folder '${path}'`);
    assertRealInsideWorkspace(target, workspace, `folder '${path}'`, "scaffold/outside-processes-root");
    // a name that differs in case alone is the same folder on a case-insensitive disk
    if (existsSync(target) && path.toLowerCase() !== folder.path.toLowerCase()) {
      throw new AppError("folder/exists", `'${path}' already exists`, { status: 409, expose: true });
    }
    const newPath = repoPath(workspace, target);
    const to = (file: string): string => `${newPath}${file.slice(folder.repoPath.length)}`;
    const plan = folder.files.map((from) => ({ from, to: to(from) }));
    const live = deps.liveDocs();
    const previewed = previewedIn(repo, folder, live, deps.previews, "folder/live-session");
    // a document still loaded under a new name (a file just moved away from there,
    // unloading) would be served to the next editor instead of the moved one
    const closing = live.find((r) => r.startsWith(roomName(repo.fullName, `${newPath}/`)));
    if (closing) {
      throw new AppError(
        "folder/exists",
        `'${closing.slice(repo.fullName.length + 1)}' is still closing in a live session: try again in a moment`,
        { status: 409, expose: true },
      );
    }

    // who shows a file in the folder by its path, read BEFORE it moves (the index and the boards
    // read the tree): a model by the index's references, which also follow a stale path of it
    const followers = new Map<string, Map<string, string>>();
    const follow = (board: string, from: string, moved: string): void => {
      const moves = followers.get(board) ?? new Map<string, string>();
      followers.set(board, moves.set(from, moved));
    };
    if (deps.editContent && plan.length > 0) {
      const index = await buildRepoIndex(workspace, cfg);
      for (const { from, to: moved } of plan) {
        for (const ref of index.incoming(from)) {
          if (ref.to.path === undefined || ref.to.path === moved) continue;
          if (!followsByPath(workspace, cfg, from, ref.to.path)) continue;
          follow(ref.from.path, ref.to.path, moved);
        }
      }
      // an image by every board's image nodes, which no reference names (review L98)
      const moves = new Map(plan.map(({ from, to: moved }) => [from, moved]));
      for (const [board, shown] of await boardsShowing(workspace, cfg)) {
        for (const file of shown.images) {
          const moved = moves.get(file);
          if (moved !== undefined) follow(board, file, moved);
        }
      }
    }

    const previews = deps.previews;
    // a retired room's peers head for the new path at once: its load waits until the
    // file and its lineage are in place (the rename's hold). A load of an old room still
    // on its way waits too, and then finds no file
    const release = previews ? previews.hold(plan.flatMap((p) => [room(p.from), room(p.to)])) : () => undefined;
    try {
      // which rooms go, a room loaded since the check included, every one checked
      // before the folder moves: all or nothing
      const retiring = roomsToRetire(
        deps,
        previews,
        plan.map(({ from }) => ({ room: room(from), file: from })),
        previewed,
        "folder",
      );
      // retired BEFORE the move: from here on the old rooms never write through again,
      // a store still on its way included
      const states = new Map<string, Uint8Array>();
      for (const { from } of plan) {
        if (!retiring.has(room(from))) continue;
        const state = await previews?.retire(room(from), movedNotice(repo.fullName, to(from), previews.by));
        if (state) states.set(from, state);
      }
      try {
        await writeGuarded(`folder '${path}'`, () => rename(folder.abs, target));
      } catch (e) {
        // the retired rooms no longer persist: what they held stays under the OLD names, where the files still are
        for (const [file, state] of states) previews?.saveLineage(room(file), state);
        throw e;
      }
      for (const { from, to: moved } of plan) deps.renameLineage(room(from), room(moved));
      for (const [file, state] of states) {
        // the live state may be ahead of the last write-through (debounce)
        await writeFile(resolve(workspace, to(file)), contentOf(state, to(file)));
        previews?.saveLineage(room(to(file)), state);
      }
    } finally {
      release();
    }
    return { folder, path, plan, followers };
  });
  const { folder, path, plan, followers } = step;
  if (path === folder.path) return { path, moved: [], updatedReferences: [], failedReferences: [] };
  await journal(deps.recordRenames, repo, plan);
  const moves = new Map(plan.map(({ from, to: moved }) => [from, moved]));

  const updatedReferences: string[] = [];
  const failedReferences: string[] = [];
  for (const [follower, paths] of followers) {
    // a board in the folder is rewritten at its new path
    const at = moves.get(follower) ?? follower;
    const notation = byExtension(at)?.id ?? "";
    try {
      await deps.editContent?.(at, (content) => retargetMovedFiles(notation, content, paths));
      updatedReferences.push(at);
    } catch (e) {
      console.log(`folder rename in ${repo.fullName}: the paths in ${at} not updated: ${(e as Error).message}`);
      failedReferences.push(at);
    }
  }
  return { path, moved: plan, updatedReferences, failedReferences };
}

/**
 * Delete a folder of the models with everything in it, its subfolders
 * included. Every file's room is checked first: a file a person has open
 * refuses the delete (409) and nothing goes, as deleteModels refuses it; a
 * room a board only previews is retired with its file. Each file's lineage
 * goes; asked for, the open todos of its models are closed once the released
 * deletion is merged, at once for a model the default branch never had (as
 * deleteModels). Nothing is committed: the deletion ships with the next
 * release, and a file that was never released is gone for good.
 */
export async function deleteFolder(
  repo: ConnectedRepo,
  workspace: string,
  body: DeleteFolderBody,
  deps: DeleteDeps,
): Promise<DeleteFolderResult> {
  const cfg = requireConfig(repo, workspace);
  // the checks and the delete in the repository's chain, as a model's delete (review L12)
  const { folder, models } = await (deps.serial ?? unchained)(async () => {
    const found = await existingFolder(repo, workspace, body.path);
    const previewed = previewedIn(repo, found, deps.liveDocs(), deps.previews, "folder/live-session");
    // its models, read before they go: their todos may be closed along
    const listed = new Set((await discoverModels(workspace, cfg)).map((m) => m.path));
    const rooms = found.files.map((file) => ({ room: roomName(repo.fullName, file), file }));
    // a load of a room of the folder still on its way waits, and then finds no file
    const release = deps.previews?.hold?.(rooms.map((r) => r.room)) ?? (() => undefined);
    try {
      // which rooms go, a room loaded since the check included: all or nothing
      const retiring = roomsToRetire(deps, deps.previews, rooms, previewed, "folder");
      // a retired room never stores again, and a store of it still on its way wrote
      // its file before the retire hands back: an edit would otherwise write a file back
      for (const { room } of rooms) if (retiring.has(room)) await deps.previews?.retire(room);
      await rm(found.abs, { recursive: true, force: true });
      for (const { room } of rooms) deps.dropLineage(room);
    } finally {
      release();
    }
    return { folder: found, models: listed };
  });
  // asked for: its models' todos are closed as a model delete closes them (review L15)
  const todoJobs = body.closeTodos
    ? await closeDeletedTodos(
        repo,
        deps,
        folder.files.filter((path) => models.has(path)),
      )
    : [];
  return { path: folder.path, deleted: folder.files, ...(todoJobs.length > 0 ? { todoJobs } : {}) };
}
