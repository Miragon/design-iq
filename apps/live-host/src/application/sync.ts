/**
 * Sync-to-default read/write use-case: hard-reset a repo's workspace onto
 * origin/<defaultBranch> ("load the latest state from main"). The DESTRUCTIVE
 * counterpart to the automatic reconcile — it deliberately discards uncommitted
 * live edits, so the web client confirms the discard before calling it.
 *
 * Two safety gates before any git touches the tree (Variant A, the schlanke
 * path):
 *   - the in-place host checkout is refused (a hard reset there wipes the
 *     operator's own monorepo working tree, not just models)
 *   - a repo with OPEN live sessions is refused — a reset races the reseed of
 *     a doc someone is editing; close the sessions first (mirrors reconcile,
 *     which also stands down under live docs)
 *
 * A loaded room nobody is in (deps.previews: a board's preview of a model, a
 * room kept loaded while its store fails, which nobody could close) does not
 * refuse the reset: it is retired first, like a move or a delete retires one,
 * so it never writes its state back over the reset file, and its loads wait
 * until the reset is done. What it held goes into its lineage before the reset
 * (keepRetired): a reset that fails then loses nothing of it, and one that goes
 * through discards it with the rest of the unreleased changes, which the web
 * client confirms first (the model list counts a room whose store failed as
 * changed). The loaded rooms' pending stores run before the list is read and
 * again before the reset checks what was confirmed (flushRepo), so an edit of
 * the last seconds is in a file and on the list. A person who opens a loaded
 * room while the rooms before it are retired refuses the reset as at the check.
 * A reset whose cleanup failed after `git reset --hard` left main's files: the
 * lineages follow them as after one that went through (IncompleteSync).
 *
 * Pure orchestration over injected surfaces (the git subprocess stays behind
 * WorkspaceManager, lineage behind dropLineage). ApiOptions structurally
 * satisfies SyncDeps — the returned shape IS the wire format (SyncResult).
 */
import { createHash } from "node:crypto";

import { roomPrefix } from "@designiq/contracts/live";
import type { SyncResult } from "@designiq/contracts/live-host";
import type { TodoModelRef } from "@designiq/contracts/todo-anchor";
import { AppError } from "@designiq/http-kit";
import { byExtension, hasTodos, modelStem } from "@designiq/notations";

import type { ConnectedRepo } from "../repos/registry.ts";
import { ChangesMovedError, NotKeptError, ResetIncompleteError } from "../repos/workspaces.ts";
import type { PreviewRooms } from "./scaffold.ts";

export interface SyncDeps {
  workspaces: {
    /** the in-place host checkout must never be hard-reset */
    isHostRepo(fullName: string): boolean;
    /** provision the checkout (clone on first sync) before the reset */
    ensure(repo: ConnectedRepo): Promise<string>;
    /** fetch + hard-reset onto origin/<defaultBranch>: the overwritten/removed paths
     *  and the ref that keeps them; `expected` refuses more than was confirmed */
    resetToDefault(
      repo: ConnectedRepo,
      opts?: { token?: string; by?: string; check?: () => void },
    ): Promise<{ changed: string[]; kept?: string }>;
    /** the platform's unreleased renames — the reset discards them (#208) */
    renames?(repo: ConnectedRepo): Promise<Array<{ from: string; to: string }>>;
  };
  /** a discarded model rename sends its todos back to the old id (#208) —
   *  absent when the host has no tracker */
  todoJobs?: { move(repo: string, from: TodoModelRef, to: { model: string; file: string }, by: string): unknown };
  /** repo-qualified document names of live rooms: one a person may be in blocks the reset */
  liveDocs: () => string[];
  /** the loaded rooms nobody is in are retired instead of refusing the reset.
   *  Absent: every loaded room refuses. `saveLineage`: what a retired room held
   *  goes into its lineage before the reset (keepRetired) */
  previews?: Pick<PreviewRooms, "attended" | "retire" | "hold"> & Partial<Pick<PreviewRooms, "saveLineage">>;
  /** LIVE_MAX_DOC_BYTES: a retired room's state past it never goes into live.db */
  maxDocBytes?: number;
  /** the host could not store the room's latest change (StoreHealth.failure): it is
   *  in the host's memory or in live.db alone, in no file of the checkout */
  unstored?: (room: string) => boolean;
  /** run the debounced stores of these loaded rooms now (room-migrations.ts storePending):
   *  an edit of the last seconds is in no file of the checkout until its store, so the
   *  confirmation did not name it and the reset discarded it unasked (flushRepo).
   *  Absent: nothing is flushed */
  flushStores?: (rooms: string[]) => Promise<void>;
  /** one room's file was rewritten from the new tree: its lineage takes the file in
   *  at the next open (LineageStore.markFileAuthoritative), never a fresh seed a
   *  client with the old history would merge into twice */
  lineageFollowsFile: (repo: ConnectedRepo, path: string) => void;
}

/**
 * The rooms of `repo` the host keeps loaded with a change it could not store
 * (repo-relative paths, sorted): no file of the checkout holds it, so the
 * checkout's own list (WorkspaceManager.discardPreview) does not name it, yet
 * the reset retires the room and the change goes with it.
 */
export function unstoredPaths(opts: Pick<SyncDeps, "liveDocs" | "unstored">, repo: ConnectedRepo): string[] {
  const unstored = opts.unstored;
  if (!unstored) return [];
  const prefix = roomPrefix(repo.fullName);
  return opts
    .liveDocs()
    .filter((room) => room.startsWith(prefix) && unstored(room))
    .map((room) => room.slice(prefix.length))
    .sort();
}

/** the loaded rooms of `repo` (repo-qualified document names) */
const loadedRooms = (opts: Pick<SyncDeps, "liveDocs">, repo: ConnectedRepo): string[] =>
  opts.liveDocs().filter((room) => room.startsWith(roomPrefix(repo.fullName)));

/**
 * The stores of `repo`'s loaded rooms that wait in their debounce run now, so their
 * edits are in the checkout's files: what the confirmation lists and what the token
 * the person confirmed covers. A board's model edited, then Done (its room a preview
 * nobody is in, which the reset retires), was in no file for up to the debounce: the
 * list did not name it, the toast said "Already up to date", and the edit was gone.
 */
async function flushRepo(opts: Pick<SyncDeps, "liveDocs" | "flushStores">, repo: ConnectedRepo): Promise<void> {
  const rooms = loadedRooms(opts, repo);
  if (opts.flushStores && rooms.length > 0) await opts.flushStores(rooms);
}

/**
 * GET …/sync: what "Load latest" would discard now, and the token that confirms it
 * (syncPreview), read once the loaded rooms' pending stores wrote their files.
 */
export async function syncDiscardPreview(
  opts: Pick<SyncDeps, "liveDocs" | "unstored" | "flushStores"> & {
    workspaces: Pick<SyncDeps["workspaces"], "ensure"> & {
      discardPreview(repo: ConnectedRepo): Promise<{ discard: string[]; token: string }>;
    };
  },
  repo: ConnectedRepo,
): Promise<{ branch: string; discard: string[]; token: string }> {
  await opts.workspaces.ensure(repo);
  await flushRepo(opts, repo);
  // and a change the host could not store: in no file, yet the reset retires its room
  const unstored = unstoredPaths(opts, repo);
  return { branch: repo.defaultBranch, ...syncPreview(await opts.workspaces.discardPreview(repo), unstored) };
}

/** the token's part for the unstored rooms: none while there are none, so a
 *  token is the checkout's snapshot alone then, as before */
const unstoredMark = (paths: readonly string[]): string =>
  paths.length === 0 ? "" : `:${createHash("sha256").update(JSON.stringify(paths)).digest("hex").slice(0, 16)}`;

/**
 * What "Load latest" would discard, for the confirmation: the checkout's
 * unreleased files and the unstored rooms. Its token covers both, so a store
 * that starts failing after the person looked refuses the reset as a changed
 * file does.
 */
export function syncPreview(
  checkout: { discard: string[]; token: string },
  unstored: readonly string[],
): { discard: string[]; token: string } {
  return {
    discard: [...new Set([...checkout.discard, ...unstored])].sort(),
    token: checkout.token + unstoredMark(unstored),
  };
}

export async function syncRepo(
  opts: SyncDeps,
  repo: ConnectedRepo,
  by = "platform",
  /** the snapshot the person was shown and confirmed (GET …/sync); undefined: no check */
  token?: string,
): Promise<SyncResult> {
  if (opts.workspaces.isHostRepo(repo.fullName)) {
    throw new AppError(
      "sync/host-repo",
      `${repo.fullName} runs in place — its checkout is managed by the operator, not reset from the app`,
      { status: 422, expose: true },
    );
  }
  const loaded = loadedRooms(opts, repo);
  const previews = opts.previews;
  if (loaded.some((room) => !previews || previews.attended(room))) throw liveSessions(repo);
  await opts.workspaces.ensure(repo);
  // an edit inside a store's debounce goes to its file first: the token below and the
  // reset's snapshot see it, so one the person was not shown refuses the reset
  await flushRepo(opts, repo);
  // the confirmed token names the unstored rooms the person was shown (syncPreview);
  // the checkout's snapshot, the part before them, goes on to the reset
  let tree = token;
  if (token !== undefined) {
    const at = token.indexOf(":");
    tree = at === -1 ? token : token.slice(0, at);
    if (token.slice(tree.length) !== unstoredMark(unstoredPaths(opts, repo))) {
      throw new AppError(
        "sync/changes-moved",
        "something changed since you were shown what would be discarded: look at the list again",
        { status: 409, expose: true },
      );
    }
  }
  // asked again right before the reset, after its fetch (review L20): a person who
  // opened a model of the repository meanwhile refuses it as one did before
  const check = (): void => {
    const opened = opts
      .liveDocs()
      .filter((d) => d.startsWith(roomPrefix(repo.fullName)) && !loaded.includes(d))
      .filter((room) => !previews || previews.attended(room));
    if (opened.length > 0) {
      throw new AppError(
        "sync/live-sessions",
        `${repo.fullName} has open editing sessions: someone opened a model while the latest state was fetched. ` +
          "Close it, then load the latest state again",
        { status: 409, expose: true },
      );
    }
  };
  if (!previews || loaded.length === 0) return reset(opts, repo, by, tree, check);
  const release = previews.hold(loaded);
  /** the retired rooms whose state live.db did not take */
  const unkept: string[] = [];
  // a retired room's change may be in live.db alone (kept below, or its file
  // refused it), a file the reset did not touch: its lineage takes the file in
  // at the next open too, or that change would come back
  const prefix = roomPrefix(repo.fullName);
  const followRetired = (changed: readonly string[]): void => {
    for (const room of loaded) {
      const path = room.slice(prefix.length);
      if (!changed.includes(path)) opts.lineageFollowsFile(repo, path);
    }
  };
  try {
    let result: SyncResult;
    try {
      for (const room of loaded) {
        // a person who opened the room since the check: Hocuspocus hands a loaded room to
        // a new connection at once (the hold waits loads only), and the retire waits for
        // a store on its way. Refused as at the check; the rooms retired so far kept what
        // they held (keepRetired) and load it from live.db once the hold is released
        if (opts.liveDocs().includes(room) && previews.attended(room)) throw liveSessions(repo);
        const state = await previews.retire(room);
        console.log(`load latest ${repo.fullName}: retired ${room}, loaded with nobody in it`);
        if (!keepRetired(opts, previews, room, state)) unkept.push(room);
      }
      result = await reset(opts, repo, by, tree, check);
    } catch (e) {
      // the files are main's (the cleanup after the reset failed): the retired rooms
      // follow them as after a reset that went through
      if (e instanceof IncompleteSync) {
        followRetired(e.changed);
        throw e;
      }
      // an error line: a level-keyed alert or LIVE_LOG_LEVEL=warn must not miss a loss
      if (unkept.length > 0) {
        console.error(
          `load latest ${repo.fullName} failed after it closed ${unkept.join(", ")}: ` +
            "what they held that live.db had not stored is lost",
        );
      }
      throw e;
    }
    followRetired(result.changed);
    return result;
  } finally {
    release();
  }
}

/** "Load latest" refused: a person may be in one of the repository's rooms */
const liveSessions = (repo: ConnectedRepo): AppError =>
  new AppError(
    "sync/live-sessions",
    `${repo.fullName} has open editing sessions — close them before loading the latest state`,
    { status: 409, expose: true },
  );

/**
 * The reset's files are main's, and the cleanup after it failed (ResetIncompleteError):
 * their lineages followed them (reset), and a second "Load latest" finishes the rest
 */
class IncompleteSync extends AppError {
  readonly changed: string[];
  constructor(cause: ResetIncompleteError) {
    super("sync/incomplete", `${cause.message}. Load the latest state again to finish it`, {
      status: 500,
      expose: true,
      cause,
    });
    this.changed = cause.changed;
  }
}

/** the reset itself, the gates passed */
async function reset(
  opts: SyncDeps,
  repo: ConnectedRepo,
  by: string,
  token: string | undefined,
  check: () => void,
): Promise<SyncResult> {
  // the reset brings back every renamed model's OLD file — its todos, which
  // followed the rename, go back with it (read before the reset clears the journal).
  // Only where the reset really restored it: a rename released and merged
  // meanwhile stays, and so do its todos
  const renamed = opts.todoJobs ? ((await opts.workspaces.renames?.(repo).catch(() => [])) ?? []) : [];
  let reset: { changed: string[]; kept?: string };
  try {
    reset = await opts.workspaces.resetToDefault(repo, { ...(token !== undefined ? { token } : {}), by, check });
  } catch (e) {
    if (e instanceof ResetIncompleteError) {
      // `git reset --hard` went through: the files are main's, so their lineages follow
      // them, or the next open of such a room writes the old state back over main's
      // work (and a release would revert it); the renamed models' todos go back too
      followReset(opts, repo, by, renamed, e.changed);
      throw new IncompleteSync(e);
    }
    if (e instanceof ChangesMovedError) {
      throw new AppError(
        "sync/changes-moved",
        "something changed since you were shown what would be discarded: look at the list again",
        { status: 409, expose: true },
      );
    }
    if (e instanceof NotKeptError) throw new AppError("sync/not-kept", e.message, { status: 503, expose: true });
    throw e;
  }
  const { changed, kept } = reset;
  followReset(opts, repo, by, renamed, changed);
  return { branch: repo.defaultBranch, changed, ...(kept ? { kept } : {}) };
}

/** what follows the files a reset rewrote (`changed`): the renamed models' todos, the lineages */
function followReset(
  opts: SyncDeps,
  repo: ConnectedRepo,
  by: string,
  renamed: ReadonlyArray<{ from: string; to: string }>,
  changed: readonly string[],
): void {
  for (const { from, to } of renamed) {
    const notation = byExtension(from)?.id;
    if (!notation || !hasTodos(notation) || modelStem(from) === modelStem(to) || !changed.includes(from)) continue;
    opts.todoJobs?.move(repo.fullName, { notation, id: modelStem(to) }, { model: modelStem(from), file: from }, by);
  }
  // every file the reset changed: its lineage takes the fetched file in at the next
  // open, so write-through never resurrects the stale state (as reconcile does via
  // hooks.onReconciled)
  for (const path of changed) opts.lineageFollowsFile(repo, path);
}

/**
 * What a retired room held goes into its lineage (live.db) before its file is
 * reset or replaced: an edit inside the store's debounce, which live.db did not
 * have yet, or one a failed store held in memory. Retired, the room stores
 * nothing any more, so without this:
 *   - a reset or a "use main's version" that failed afterwards (the remote did
 *     not answer, a git lock) lost the edit, while the person heard the
 *     operation had not happened;
 *   - one that went through discarded it from the host, but not from a board
 *     whose preview held the room: its session rejoined at its next socket and
 *     sent the edit into the reset room, which wrote it back into the file.
 * Kept here, the lineage that takes the reset file in (lineageFollowsFile) holds
 * the edit and its undoing, so a client that rejoins with it adds nothing; and a
 * failed reset leaves the edit in live.db, written through at the room's next
 * open. False when live.db refused it (or it is past the size limit): then it
 * is in no place but the closed room.
 */
export function keepRetired(
  opts: { maxDocBytes?: number },
  previews: Partial<Pick<PreviewRooms, "saveLineage">>,
  room: string,
  state: Uint8Array | undefined,
): boolean {
  if (!state) return true; // not loaded (any more): nothing was held
  if (!previews.saveLineage || (opts.maxDocBytes !== undefined && state.length > opts.maxDocBytes)) return false;
  try {
    previews.saveLineage(room, state);
    return true;
  } catch (e) {
    console.log(`${room}: its state was not kept, live.db refused it: ${(e as Error).message.split("\n")[0]}`);
    return false;
  }
}
