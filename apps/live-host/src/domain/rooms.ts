/**
 * Room-name parsing + on-disk path resolution — the WebSocket authorization and
 * path-safety gate, extracted from server.ts so it is unit-testable (server.ts
 * opens a listener on import). Pure given an injected registry/workspace surface.
 *
 * Room name = "<repo-full-name>/<repo-relative-path>". The repo part is the LONGEST
 * registry prefix (GitHub owner/name, GitLab subgroups), NOT a fixed two segments.
 */
import { resolve } from "node:path";

import { UNREADABLE_DOCUMENT } from "@designiq/contracts/live";
import { byExtension, EDITABLE_EXTENSIONS } from "@designiq/notations";
import { type DocCodec, docCodecFor } from "@designiq/notations/codecs";

import type { ConnectedRepo } from "../repos/registry.ts";

/** the minimal registry surface splitRoom needs (case-insensitive lookup) */
export interface RegistryLookup {
  get(fullName: string): ConnectedRepo | undefined;
}

/** the minimal workspace surface toDiskPath needs */
export interface WorkspaceEnsure {
  ensure(repo: ConnectedRepo): Promise<string>;
}

/** the repo's content config (designiq.yml) — injected so this module stays pure */
export type ContentConfigLookup = (workspaceRoot: string) => { processes: string } | undefined;

/**
 * The repo has no content config, so it has no live rooms at all. A class —
 * not a message to match — because the content use-case answers this one
 * with its own status (422, "fix the repo") while every other rejection here
 * is a bad path (400); the wording must stay free to change. It spells out
 * notAContentRepoReason (repos/content.ts) instead of importing it: that
 * module reads the filesystem, this one stays pure — rooms.test.ts pins the
 * two to the same sentence.
 */
export class NotAContentRepoError extends Error {
  constructor(repoFullName: string) {
    super(`${repoFullName} has no usable designiq.yml (or legacy bpmiq.yml) at its root — not a content repo`); // legacy-name-ok: names the legacy file it still reads
    this.name = "NotAContentRepoError";
  }
}

/**
 * A STRUCTURED room whose file its codec's strict reader refuses
 * (DocCodec.check: a line that is no JSON, a repeated id …). Seeding the live
 * document from it would keep only what the total decode reads, and the next
 * write-through would make that loss the file; so the room is not opened, and
 * the file stays as it is until it is repaired (through git, or a valid save
 * over it). A class like NotAContentRepoError: the content use-case answers it
 * with its own status. `reason` is what Hocuspocus tells a ws client whose
 * load failed (it forwards an error's `reason` as the permission-denied
 * reason), so an editor can say which line it is.
 */
export class UnreadableDocumentError extends Error {
  /** the repo-relative path of the file */
  readonly path: string;
  /** the strict reader's verdict, e.g. "line 3 repeats the element id n_a" */
  readonly why: string;
  /** the ws client's refusal reason: the message */
  readonly reason: string;

  constructor(path: string, why: string) {
    const noun = byExtension(path)?.noun.singular ?? "model";
    super(`${path} is not a ${noun} ${UNREADABLE_DOCUMENT}: ${why}`);
    this.name = "UnreadableDocumentError";
    this.path = path;
    this.why = why;
    this.reason = this.message;
  }
}

/**
 * Parse a room into its repo + repo-relative path, or throw. Rejects:
 * malformed rooms, unknown repos, a mis-cased repo prefix (a differently-cased
 * room would fork the same file into a second divergent CRDT doc), suspended
 * installations, dotfiles / .git / node_modules / empty segments, and any file
 * whose extension the notation registry does not consider editable.
 */
export function splitRoom(
  documentName: string,
  registry: RegistryLookup,
  editable: readonly string[] = EDITABLE_EXTENSIONS,
): { repo: ConnectedRepo; path: string } {
  const parts = documentName.split("/");
  if (parts.length < 3) throw new Error(`room must be <repo-full-name>/<path>: ${documentName}`);
  let repo: ConnectedRepo | undefined;
  let repoSegments = 0;
  for (let i = 2; i < parts.length; i++) {
    const candidate = registry.get(parts.slice(0, i).join("/"));
    if (candidate) {
      repo = candidate;
      repoSegments = i; // longest match wins (a repo can't be a prefix of a file path here)
    }
  }
  if (!repo) throw new Error(`not a connected repository: ${parts[0]}/${parts[1]}`);
  // registry.get matches case-insensitively, but the Yjs lineage, liveDocs and the
  // SQLite key are all keyed on the RAW documentName — a differently-cased room
  // would fork the same file into a second, divergent CRDT doc. Force the canonical
  // casing; clients build rooms from the API's repo.fullName, so only hand-typed
  // paths hit this.
  if (parts.slice(0, repoSegments).join("/") !== repo.fullName) {
    throw new Error(`use canonical repo casing '${repo.fullName}', not '${parts.slice(0, repoSegments).join("/")}'`);
  }
  if (repo.suspended) throw new Error(`installation suspended: ${repo.fullName}`);
  const segments = parts.slice(repoSegments);
  if (segments.length === 0) throw new Error(`room must be <repo-full-name>/<path>: ${documentName}`);
  if (segments.some((s) => s === ".git" || s === "node_modules" || s.startsWith(".") || s === ""))
    throw new Error(`not shareable: ${documentName}`);
  const path = segments.join("/");
  if (!editable.some((ext) => path.endsWith(ext))) throw new Error(`not an editable model/doc: ${documentName}`);
  return { repo, path };
}

/** the longest room a client may name (a ticket's, POST /api/ws-ticket) */
export const MAX_ROOM_LENGTH = 1024;

/**
 * Whether `room` has the shape of a room, read without the registry: at least
 * "<owner>/<name>/<file>", no empty, "." or ".." segment, a file that is no dotfile
 * and has an editable extension, at most MAX_ROOM_LENGTH characters. What a page's
 * ticket is minted for (http/api.ts): the registry would tell a connected
 * repository's name from one that is not, which no signed-in person may learn
 * (finding 17), so the join (splitRoom) decides the rest.
 */
export function roomShaped(room: string, editable: readonly string[] = EDITABLE_EXTENSIONS): boolean {
  if (room.length > MAX_ROOM_LENGTH) return false;
  const parts = room.split("/");
  if (parts.length < 3 || parts.some((s) => s === "" || s === "." || s === "..")) return false;
  if ((parts.at(-1) as string).startsWith(".")) return false;
  return editable.some((ext) => room.endsWith(ext));
}

/**
 * Resolve a room to an absolute on-disk path inside the repo's workspace, guarding
 * against filesystem + cross-repo escape (defense-in-depth over splitRoom's rules).
 * Live rooms exist only INSIDE the repo's configured processes folder (designiq.yml)
 * — a repo without the config has no live-editable files at all.
 */
export async function toDiskPath(
  documentName: string,
  registry: RegistryLookup,
  workspaces: WorkspaceEnsure,
  contentConfig: ContentConfigLookup,
  editable: readonly string[] = EDITABLE_EXTENSIONS,
): Promise<string> {
  const { repo, path } = splitRoom(documentName, registry, editable);
  const workspace = await workspaces.ensure(repo);
  const cfg = contentConfig(workspace);
  if (!cfg) throw new NotAContentRepoError(repo.fullName);
  const disk = resolve(workspace, path);
  const outside = outsideModelsFolder(workspace, cfg.processes, disk);
  if (outside === "models") {
    throw new Error(`outside the configured processes folder (${cfg.processes}): ${documentName}`);
  }
  if (outside === "workspace") throw new Error(`path escapes workspace: ${documentName}`);
  // NB the lexical checks above are resolve()-based and therefore blind to
  // SYMLINKS — a *.bpmn symlink escaping the checkout passes here. The realpath
  // guard lives in the application layer (workspace-paths.ts modelFileRefusal,
  // which collab.ts resolveRoom and content.ts assertOnDisk both run: no model
  // file that is a symlink, nothing outside the real models folder or inside
  // .git), which is where filesystem access belongs; this domain module stays
  // pure.
  return disk;
}

/**
 * Where an absolute path `disk` lies against the workspace's models folder
 * (`modelsFolder`, repo-relative, from designiq.yml), lexically: undefined
 * inside it, "models" outside the models folder, "workspace" outside the
 * workspace itself. resolve() normalizes both sides, so "." (root), "a//b",
 * trailing slashes etc. all compare correctly. Blind to symlinks like every
 * lexical check here (workspace-paths.ts modelFileRefusal sees them).
 */
export function outsideModelsFolder(
  workspace: string,
  modelsFolder: string,
  disk: string,
): "models" | "workspace" | undefined {
  const procRoot = resolve(workspace, modelsFolder);
  if (disk !== procRoot && !disk.startsWith(procRoot + "/")) return "models";
  if (!disk.startsWith(workspace + "/")) return "workspace";
  return undefined;
}

/**
 * The doc codec of a room's file — defined iff the notation is STRUCTURED
 * (docShape, epic #118 step 8) and has a registered codec: the board's. Every
 * other notation resolves undefined and stays on the Y.Text lane.
 */
export function docCodecForPath(path: string): DocCodec | undefined {
  const notation = byExtension(path);
  return notation?.docShape === "structured" ? docCodecFor(notation.id) : undefined;
}
