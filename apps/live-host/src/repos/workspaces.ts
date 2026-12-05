/**
 * Workspace manager (docs/multi-repo-architecture.md, C): one working
 * directory per connected repo.
 *
 *   host repo   — the checkout the Live Host runs in (zero-migration path:
 *                 live edits, dirty state and the demo keep working)
 *   other repos — cloned under <dataDir>/workspaces/<owner>/<name>; fetched
 *                 and caught up with origin/<branch> per file (#185): the
 *                 working tree is owned by write-through and never loses an
 *                 unreleased edit, a release marks what it shipped in the
 *                 index, release cuts worktrees from origin/<branch>
 *
 * The installation token is passed to git via env config (GIT_CONFIG_* →
 * http.extraHeader), NEVER baked into the persisted remote URL — so it never
 * lands at rest in .git/config and never appears in an error's command line.
 *
 * LIVE_GIT_URL_OVERRIDE (tests/offline): clone/fetch URL becomes
 * `<override>/<owner>/<name>.git` instead of the provider URL.
 */
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { isReplaceTemp } from "@designiq/content-core/replace";
import { roomName, roomPrefix } from "@designiq/contracts/live";
import type { FileCommitWire } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";

import { eachGitRecord, gitEnv, gitLocked, gitReason, NETWORK_LIMIT_MS, runGit, scrub } from "../adapters/git/run.ts";
import { notConnectedMessage } from "../application/authz.ts";
import {
  catchUpAction,
  type IndexEntry,
  indexTarget,
  parseRawDiff,
  releasedAfter,
  type UpstreamChange,
} from "../domain/catch-up.ts";
import { describeError } from "../domain/error-detail.ts";
import { FILE_LOG_FORMAT, parseFileLog } from "../domain/file-history.ts";
import { hasContentConfig, loadContentConfig } from "./content.ts";
import type { ConnectedRepo, RepoRegistry } from "./registry.ts";

/** model blobs can exceed execFile's 1 MB default (large BPMN diagrams) */
const GIT_OUT_MAX = 16 * 1024 * 1024;
/** what the catch-up's diff of the default branch may print: it grows with the change,
 *  not with the repository, but one commit can touch a whole monorepo (review L41) */
const GIT_DIFF_MAX = 256 * 1024 * 1024;
/** how long the catch-up fetch of ensure() may take: rooms, saves and listings wait for it */
const CATCH_UP_FETCH_MS = 60_000;
/** a lock file in .git this old while the repository's chain is held is no git of this
 *  host's: one killed meanwhile left it (out of memory, kill -9), and it would stop every
 *  later catch-up, save and release of the repository (review L40) */
const STALE_LOCK_MS = 5 * 60_000;

// The host-state names below (and the parking folder in catchUp) are FROZEN:
// they sit inside the .git of every clone a running installation already has.
// A renamed file reads as "no state" after an upgrade — and a lost conflict
// list lets the next release silently revert upstream work.

/** files changed on BOTH sides that the catch-up kept locally (#185) — a JSON
 *  path list inside the clone's .git, so it lives and dies with the checkout */
const CONFLICTS_FILE = "bpmiq-conflicts.json"; // legacy-name-ok: state inside existing clones

/** per file, the blobs its still-open releases shipped, oldest first (#185) —
 *  so an earlier release that merges while a later one is open is no
 *  conflict. Kept like the conflict list; the catch-up drains it. */
const RELEASED_FILE = "bpmiq-released.json"; // legacy-name-ok: state inside existing clones

/** per file, the requests (pull or merge requests) of its still-open releases, oldest
 *  first: the blob each shipped and the request's address. An entry counts while its
 *  blob is still on the file's release list (RELEASED_FILE): the catch-up drains that
 *  list, and with it these */
const REQUESTS_FILE = "designiq-release-requests.json";

/** the platform's renames and moves not yet released (#208), `from → to`
 *  with chains collapsed — git sees them as a delete + an add; this is what
 *  pairs the two halves again (ChangedFileWire.renamedFrom). Kept like the
 *  conflict list; stale pairs simply stop matching the changes. */
const RENAMES_FILE = "bpmiq-renames.json"; // legacy-name-ok: state inside existing clones

/** files the default branch changed while they were open in a live session (review
 *  M68): main's version is in the index and HEAD, the working tree still holds the
 *  version the editor has, until nobody has the file open. path → the blob the
 *  working tree held then (null: no file). The release refuses them meanwhile; one
 *  edited since becomes a conflict. Kept like the conflict list */
const PENDING_FILE = "designiq-upstream-pending.json";

/** the models a delete asked to close the todos of, once the deletion reaches the
 *  default branch (review L15): a delete "Load latest" undoes keeps them open. Kept
 *  like the conflict list */
const TODO_CLOSES_FILE = "designiq-todo-closes.json";

/** the release branches pushed whose pull request's fate the host does not know yet
 *  (review M69): recorded before the push, removed once the request is open, the
 *  branch is gone again or the push plainly failed. What a host killed in between
 *  leaves, its next boot settles (hooks.onInterruptedReleases). A JSON list of branch
 *  names, kept like the conflict list */
const PUSHED_FILE = "designiq-release-pushes.json";

/** the folder a release's worktree is made in (os.tmpdir()/designiq-release-XXXXXX):
 *  one that is still registered at a boot is a killed host's */
export const RELEASE_WORKTREE_PREFIX = "designiq-release-";

/** a fresh clone whose restore (hooks.onCloned) has not gone through yet: put
 *  into the clone's .git before the checkout takes its place, removed once the
 *  restore went through every room. `{}` = the whole restore is still to run,
 *  `{ retry: [rooms] }` = the rooms it could not put back yet (a failure, or a
 *  room the tree keeps out for now), tried again whenever the tree changed */
const RESTORE_FILE = "designiq-restore-pending.json";

/** where a clone is made before it moves into its place, under workspaces/ (one
 *  file system, so the move is one rename); no owner name starts with a dot */
const PARTIAL_DIR = ".partial";

/** how many earlier versions of a file FreshCheckout.onDefault reads to compare
 *  them in a codec's reading (the exact text is found by its blob id alone) */
const VERSIONS_READ_MAX = 50;

/** path → blobs, oldest first (null = a shipped deletion) */
type ReleasedLists = Map<string, Array<string | null>>;

/** path → the blob the working tree held when main's version went into the index */
type PendingFiles = Map<string, string | null>;

/** a release's request as the workspace remembers it per file it shipped */
export interface ReleaseRequest {
  /** the request's web address */
  url: string;
  /** its number on the git host */
  number: number;
  /** the release branch it merges */
  branch: string;
}

/** path → the requests of its releases, oldest first, each with the blob it shipped */
type RequestLists = Map<string, Array<ReleaseRequest & { blob: string | null }>>;

/** an open release of a file (WorkspaceManager.openReleases) */
export interface OpenRelease extends ReleaseRequest {
  /** the working tree no longer holds what the release shipped: edited since */
  edited: boolean;
}

/** a deleted model whose todos close once the deletion is on the default branch */
export interface TodoClose {
  /** the deleted model's repo-relative path */
  path: string;
  notation: string;
  /** the model id (its file stem) */
  id: string;
  /** who deleted it: the tracker writes are attributed to them */
  by: string;
}

/** paths per git invocation — keeps argv far below ARG_MAX */
const ARGV_CHUNK = 200;

/** `read`, or undefined where it fails with one of `codes`: a folder on the way
 *  that is a file (ENOTDIR) means the path is not there, as a flagged path whose
 *  restore found a file where its folder belongs */
const absentOn = <T>(codes: string[], read: () => T): T | undefined => {
  try {
    return read();
  } catch (e) {
    if (codes.includes((e as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw e;
  }
};

/** remove a folder if it is empty: false where it is not (or is not there) */
const removedIfEmpty = async (folder: string): Promise<boolean> => {
  try {
    await rmdir(folder);
    return true;
  } catch {
    return false;
  }
};

/** NUL-ended records for a git that reads them from stdin (-z, --pathspec-file-nul) */
const nulList = (items: readonly string[]): string => items.map((item) => `${item}\0`).join("");

const chunks = <T>(items: T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / ARGV_CHUNK) }, (_, i) =>
    items.slice(i * ARGV_CHUNK, (i + 1) * ARGV_CHUNK),
  );

export interface WorkspaceHooks {
  /** repo-root-relative paths of this repo's files open in a live session —
   *  the catch-up never rewrites one of them under an editor */
  livePaths?: (repo: ConnectedRepo) => string[];
  /** upstream content was written into these files — invalidate their Yjs lineages */
  onReconciled?: (repo: ConnectedRepo, changedPaths: string[]) => void;
  /** after every catch-up and every take-in: the files of the repository that main
   *  changed while they were open, waiting until nobody has them open (the pending
   *  list, review M68), all of them. Their rooms say so (UpstreamNotice) */
  onWaiting?: (repo: ConnectedRepo, paths: string[]) => void;
  /** origin/<default branch> moved (clone, fetch, hard reset, the host
   *  checkout's refresh): the committer time of its tip, epoch ms — the start
   *  page's "Updated X ago" (#213) */
  onDefaultBranch?: (repo: ConnectedRepo, committedAt: number) => void;
  /** a fresh clone of a repo whose checkout was gone (a restore without
   *  /data/workspaces, a deleted checkout): live.db's unreleased edits of it go
   *  back into the tree (application/restore-unreleased.ts). Answers the rooms
   *  it could not put back yet (a failure, or a room the tree keeps out for now:
   *  no usable designiq.yml, outside the models folder, behind a link), tried
   *  again after every fetch and reset, before anything reads the new tree; a
   *  throw fails the ensure, and the next ensure runs the restore again */
  onCloned?: (repo: ConnectedRepo, checkout: FreshCheckout) => Promise<{ pending: string[] }>;
  /** deleted models whose todos a delete asked to close (recordTodoCloses) are gone
   *  from the default branch now: the deletion was released and merged (review L15) */
  onDeletedOnDefault?: (repo: ConnectedRepo, closes: TodoClose[]) => void;
  /** release branches an earlier run of the host pushed and never learned the fate of
   *  (killed between the push and the pull request, review M69), handed over at the
   *  repository's first ensure, in the background: a branch whose request is open stays,
   *  one without is removed from the git host. Answers the branches it settled; the rest
   *  are handed over again at the next boot */
  onInterruptedReleases?: (repo: ConnectedRepo, dir: string, branches: string[]) => Promise<string[]>;
  /** why the repository's default branch must not be fetched now, or undefined: its
   *  name carries another repository on its git host while what the host keeps of the
   *  old one waits to move out of its way (RepoRegistry.fetchRefused, review M9). Every
   *  fetch refuses then: the catch-up, a release, "Load latest" */
  fetchRefused?: (repo: ConnectedRepo) => string | undefined;
  /** its git host has no such repository any more (a clone answered "not found": deleted,
   *  or moved with no webhook telling the host): the connected set is read again */
  onRepoGone?: (repo: ConnectedRepo) => void;
}

/** git's word for a remote that has no such repository: GitHub's and GitLab's over HTTPS */
const REPO_NOT_FOUND =
  /repository '[^'\n]*' not found|Repository not found|could not be found or you don't have permission/i;

/**
 * A clone that failed, as the caller hears it (finding 2): its git command line (the
 * data and temp paths, the remote) is for the log, which gets it as the cause. A
 * repository its git host no longer has is answered like one that is not connected,
 * and the connected set is read again; anything else is a git host that did not
 * deliver it, worth another try.
 */
export function cloneFailure(repo: ConnectedRepo, e: unknown): AppError {
  const cause = new Error(scrub(e instanceof Error ? e.message : String(e)));
  if (REPO_NOT_FOUND.test(cause.message)) {
    return new AppError("repo/not-connected", notConnectedMessage(repo.fullName), { status: 404, expose: true, cause });
  }
  return new AppError(
    "repo/clone-failed",
    `${repo.fullName} could not be cloned from its git host, so it cannot be opened now: try again in a moment`,
    { status: 502, expose: true, cause },
  );
}

/**
 * What an operation run in a repository's chain (WorkspaceManager.withRepo) may do
 * there: these never wait for the chain, which it holds already.
 */
export interface HeldRepo {
  /** the checkout root */
  readonly dir: string;
  /** the in-place host checkout: the operator's own tree, never caught up */
  readonly inPlace: boolean;
  /** fetch the default branch and record where it stands; answers the commit
   *  origin/<default branch> is at now. A release's fetch: git's own network limit for
   *  a fetch, not the catch-up's minute (a slow remote delays the release, never fails it) */
  fetch(token: string | undefined): Promise<string>;
  /** the catch-up with origin/<default branch> (reconcile), in this chain */
  catchUp(): Promise<void>;
  /** the files on the conflict list */
  conflicts(): Promise<string[]>;
  /** the files main changed while they were open, not yet in the working tree */
  pending(): Promise<string[]>;
  /** a release branch is about to be pushed: on record until forgetPush, so a host
   *  killed before it knows the pull request's fate leaves it to its next boot */
  recordPush(branch: string): Promise<void>;
  /** the pushed branch's fate is known (its request is open, or the branch is gone) */
  forgetPush(branch: string): Promise<void>;
}

/** what the default branch knows of a path and a text (FreshCheckout.onDefault) */
export interface PathOnDefault {
  /** main has had a file at the path: its history there is not empty */
  known: boolean;
  /** main has a file at the path now */
  present: boolean;
  /** the text is main's file at the path now */
  current: boolean;
  /** the text is a version the path had there, the current one included */
  version: boolean;
}

/** what hooks.onCloned gets to put a lost checkout's unreleased edits back */
export interface FreshCheckout {
  /** the checkout root */
  readonly dir: string;
  /** the rooms a resumed restore tries again; undefined: every room it finds */
  readonly retry?: ReadonlySet<string>;
  /** where `text` stands in the history `path` has on the default branch: its
   *  blob id (git hash-object --stdin) against origin's file and the blobs of the
   *  path's history there, which also knows a file main renamed or deleted
   *  since. With `same`, also a version that reads alike (a board in its codec's
   *  reading) */
  onDefault(path: string, text: string, same?: (version: string) => boolean): Promise<PathOnDefault>;
  /** put `path` on the conflict list now, before its file is written */
  flag(path: string): Promise<void>;
}

/** more would be discarded than the person confirmed (resetToDefault's `expected`) */
/** what "Load latest" would discard changed since the person was shown it */
export class ChangesMovedError extends Error {
  readonly discard: string[];
  constructor(discard: string[]) {
    super(`what "Load latest" would discard changed since it was shown (${discard.length} file(s) now)`);
    this.name = "ChangesMovedError";
    this.discard = discard;
  }
}

/** the copy of what "Load latest" discards could not be made: nothing was discarded */
export class NotKeptError extends Error {
  constructor(detail: string) {
    super(`the copy of what "Load latest" would discard could not be made, so nothing was discarded: ${detail}`);
    this.name = "NotKeptError";
  }
}

/**
 * "Load latest" reset the files to origin/<defaultBranch> (`git reset --hard` went
 * through), and a step after it failed (`git clean`, the host's state in .git): the
 * checkout is at main's state, its cleanup is not done. `changed`: what the reset
 * rewrote or was to remove, whose lineages must take main's files in, or the next
 * open of such a room writes the old state back over main's work. Loading the
 * latest state again finishes the cleanup.
 */
export class ResetIncompleteError extends Error {
  readonly changed: string[];
  readonly kept: string | undefined;
  constructor(changed: string[], kept: string | undefined, detail: string) {
    super(`the files were reset to the default branch, but the cleanup after the reset failed: ${detail}`);
    this.name = "ResetIncompleteError";
    this.changed = changed;
    this.kept = kept;
  }
}

/** what a reset would discard: the paths, and the snapshot of the tree that holds them */
export interface DiscardPreview {
  /** repo-relative paths with unreleased changes (vs HEAD, and untracked), sorted */
  discard: string[];
  /** the tree id of the working tree's snapshot: a reset with another one refuses */
  token: string;
}

export class WorkspaceManager {
  private readonly dataDir: string;
  private readonly hostRepo: string;
  private readonly hostRoot: string;
  private readonly registry: RepoRegistry;
  private readonly gitBase: string;
  private readonly gitBaseFor?: (repo: ConnectedRepo) => string | undefined;
  private readonly catchUpFetchMs: number;
  /** per repository, when its default branch was last fetched, and which branch that
   *  was: a sync that names another default branch fetches the new one at the next
   *  ensure, whatever the throttle says (review M9) */
  private readonly ensured = new Map<string, { at: number; branch: string }>();
  /** single-flight: concurrent ensure() for the same repo share one promise */
  private readonly inflight = new Map<string, Promise<string>>();
  /** per repo, the sweep of a crash's leftover temp files (sweepOnce) */
  private readonly sweeps = new Map<string, Promise<void>>();
  /** per-repo chain of the git operations that write in the checkout (fetches,
   *  the catch-up, a release's git steps, release marks, conflict resolution,
   *  reset) and of the file operations of a rename, move or delete (withRepo):
   *  they never interleave */
  private readonly tails = new Map<string, Promise<unknown>>();
  hooks: WorkspaceHooks = {};

  constructor(args: {
    dataDir: string;
    hostRepo: string;
    hostRoot: string;
    registry: RepoRegistry;
    githubBaseUrl: string;
    /** where a repository's connection clones from (a GitLab's repositories); undefined:
     *  githubBaseUrl */
    gitBaseFor?: (repo: ConnectedRepo) => string | undefined;
    /** how long the catch-up's fetch (and Load latest's) may take; default a minute */
    catchUpFetchMs?: number;
  }) {
    this.dataDir = args.dataDir;
    this.hostRepo = args.hostRepo.toLowerCase();
    this.hostRoot = args.hostRoot;
    this.registry = args.registry;
    this.gitBase = args.githubBaseUrl.replace(/\/$/, "");
    this.gitBaseFor = args.gitBaseFor;
    this.catchUpFetchMs = args.catchUpFetchMs ?? CATCH_UP_FETCH_MS;
  }

  isHostRepo(fullName: string): boolean {
    // Serve the local host checkout in place — no clone — when it actually is a
    // content repo (designiq.yml at its root). In a deployed image without the
    // config, the host repo is cloned like any other via an installation token.
    // hasContentConfig, not a file-name probe: a bind-mounted checkout whose
    // contract file carries the other accepted name is served in place as well.
    return fullName.toLowerCase() === this.hostRepo && hasContentConfig(this.hostRoot);
  }

  /** git checkout location for a connected repo (clone target; no provisioning) */
  private checkoutDir(repo: ConnectedRepo): string {
    if (this.isHostRepo(repo.fullName)) return this.hostRoot;
    return join(this.dataDir, "workspaces", ...repo.fullName.split("/"));
  }

  /**
   * Checkout root of a connected repo (no provisioning). Everything downstream
   * — rooms, process listing, releases — is repo-root-relative; where the
   * content lives inside the repo is the content config's business (designiq.yml,
   * repos/content.ts), not a filesystem heuristic.
   */
  dir(repo: ConnectedRepo): string {
    return this.checkoutDir(repo);
  }

  /**
   * The repositories that have a checkout under <dataDir>/workspaces, by full name (a
   * GitLab subgroup's path included): the boot reports those no connected repository
   * uses (domain/orphaned-data.ts). Links are not followed, a clone under way is skipped.
   */
  checkouts(): string[] {
    const found: string[] = [];
    const walk = (folder: string, names: string[]): void => {
      if (names.length > 8) return;
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      if (names.length > 0 && entries.some((e) => e.name === ".git")) return void found.push(names.join("/"));
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== PARTIAL_DIR) walk(join(folder, entry.name), [...names, entry.name]);
      }
    };
    walk(join(this.dataDir, "workspaces"), []);
    return found.sort();
  }

  /**
   * The repository was renamed or moved on its git host (review M9): its checkout
   * moves to the new name's place with everything unreleased in it (the files, the
   * conflict list, the open releases), and the next ensure fetches from the new name
   * (provision points origin there). Waits for an ensure of the old name under way
   * and runs in its chain. "none": no checkout to move (never cloned, or the
   * in-place host checkout); "occupied": the new name has a checkout already (a host
   * cloned it before it knew the rename), and both stay where they are, the old one
   * reported at every boot (domain/orphaned-data.ts).
   */
  async renameCheckout(from: ConnectedRepo, to: string): Promise<"moved" | "none" | "occupied"> {
    if (this.isHostRepo(from.fullName) || this.isHostRepo(to)) return "none";
    await this.inflight.get(from.fullName)?.catch(() => undefined);
    return this.serial(from, async () => {
      const old = this.checkoutDir(from);
      const target = join(this.dataDir, "workspaces", ...to.split("/"));
      if (!existsSync(join(old, ".git"))) return "none";
      if (existsSync(target)) return "occupied";
      await mkdir(dirname(target), { recursive: true });
      await rename(old, target);
      let folder = dirname(old);
      while (folder !== join(this.dataDir, "workspaces") && (await removedIfEmpty(folder))) folder = dirname(folder);
      // the new name fetches (and points origin at itself) at its first ensure
      this.ensured.delete(from.fullName);
      this.sweeps.delete(from.fullName);
      return "moved";
    });
  }

  /** clean remote URL (no credentials — the token travels via gitEnv) */
  private cleanUrl(repo: ConnectedRepo): string {
    const override = process.env.LIVE_GIT_URL_OVERRIDE;
    if (override) return `${override.replace(/\/$/, "")}/${repo.fullName}.git`;
    const base = this.gitBaseFor?.(repo)?.replace(/\/$/, "") ?? this.gitBase;
    return `${base}/${repo.fullName}.git`;
  }

  async ensure(repo: ConnectedRepo): Promise<string> {
    if (this.isHostRepo(repo.fullName)) {
      await this.sweepOnce(repo, this.dir(repo));
      return this.dir(repo);
    }
    const existing = this.inflight.get(repo.fullName);
    if (existing) return existing;
    const p = this.provision(repo).finally(() => this.inflight.delete(repo.fullName));
    this.inflight.set(repo.fullName, p);
    return p;
  }

  /**
   * Clone (first time) or fetch (at most every 60s) and catch up with the
   * default branch (reconcile): otherwise upstream-merged changes never reach
   * live documents, upstream-created processes never appear, and the next
   * release silently reverts foreign work. Between fetches, ensure() still
   * waits for a catch-up a release started — nobody seeds a room from a tree
   * that is being rewritten.
   */
  private async provision(repo: ConnectedRepo): Promise<string> {
    const dir = this.checkoutDir(repo);
    const token = await this.registry.tokenFor(repo);
    const url = this.cleanUrl(repo);

    // a checkout of another git host than the repository's connection (a name that
    // moved from GitHub to a GitLab): never fetched with this connection's token, set
    // aside and cloned anew
    if (existsSync(join(dir, ".git"))) {
      const origin = await runGit(["-C", dir, "remote", "get-url", "origin"]).then(
        (r) => r.stdout.trim(),
        () => "",
      );
      const parsed = (remote: string): URL | undefined => {
        try {
          return new URL(remote);
        } catch {
          return undefined; // a plain path (a test's local origin)
        }
      };
      const hostOf = (u: URL | undefined): string | undefined =>
        u && (u.protocol === "http:" || u.protocol === "https:") ? u.host.toLowerCase() : undefined;
      const [from, to] = [parsed(origin), parsed(url)];
      const had = hostOf(from);
      const wants = hostOf(to);
      if (had && wants && had !== wants) {
        const aside = `${dir}.moved-${new Date().toISOString().replace(/[:.]/g, "-")}`;
        await rename(dir, aside);
        console.log(`checkout of ${repo.fullName} pointed at ${had}, its connection is ${wants}: kept at ${aside}`);
      } else if (from && to && from.protocol === to.protocol && from.host === to.host && origin !== url) {
        // the same git host under another path: the repository was renamed or moved
        // (renameCheckout, review M9). Fetched from where it is now, not through the
        // old name's redirect, which ends once the old name is taken again
        await runGit(["-C", dir, "remote", "set-url", "origin", url]);
        console.log(`checkout of ${repo.fullName}: origin now ${url} (was ${origin})`);
      }
    }

    if (existsSync(join(dir, ".git"))) {
      await this.sweepOnce(repo, dir);
      // a restore that never went through (the host died in it, or it failed as
      // a whole): before anything reads the checkout, at every ensure until it does
      if ((await this.pendingRestore(dir)) === "all") await this.restore(repo, dir);
      if (!this.fetchedLately(repo)) {
        // not asked again by every caller: the next try comes with the next interval
        this.fetchedNow(repo);
        // the fetch and the catch-up in the repository's chain: a release's fetch, a
        // reset's or a mark never runs beside them (two fetches of one checkout at once
        // fail on the ref's lock, review L18). Every room open, save and listing of the
        // repository waits for it: a remote that does not answer within a minute is
        // skipped, the tree stays
        await this.serial(repo, async () => {
          await this.healGitState(repo, dir);
          try {
            await this.fetchDefault(repo, dir, token);
          } catch (e) {
            console.log(`fetch ${repo.fullName} failed: ${scrub(describeError(e))}`);
            // a room that failed for a passing reason need not wait for the network
            return this.retryRestore(repo, dir);
          }
          // the catch-up, then the rooms a restore could not put back yet
          await this.reconcileHeld(repo, dir).catch((e: unknown) =>
            console.log(`catch-up of ${repo.fullName} failed: ${scrub(describeError(e))}`),
          );
        });
      } else {
        await this.tails.get(repo.fullName)?.catch(() => undefined);
      }
      return dir;
    }

    await mkdir(dirname(dir), { recursive: true });
    console.log(`cloning ${repo.fullName} → ${dir}`);
    // cloned beside its place and moved in whole, the restore marker already in
    // its .git: a host that dies mid-clone leaves no half checkout that passes
    // for one, and one that dies before the restore went through runs it again
    const partial = join(this.dataDir, "workspaces", PARTIAL_DIR, ...repo.fullName.split("/"));
    await rm(partial, { recursive: true, force: true });
    await mkdir(dirname(partial), { recursive: true });
    try {
      await runGit(["clone", "--branch", repo.defaultBranch, url, partial], { env: gitEnv(token) });
    } catch (e) {
      await rm(partial, { recursive: true, force: true }).catch(() => undefined);
      // the caller's answer names no path; the log line of its error has git's reason
      const failure = cloneFailure(repo, e);
      if (failure.code === "repo/not-connected") this.hooks.onRepoGone?.(repo);
      throw failure;
    }
    if (this.hooks.onCloned) await this.writeState(partial, RESTORE_FILE, {});
    await rename(partial, dir);
    // the folders the clone was made in, where no other clone is under way
    let folder = dirname(partial);
    while (folder !== join(this.dataDir, "workspaces") && (await removedIfEmpty(folder))) folder = dirname(folder);
    this.fetchedNow(repo);
    // a fresh clone has no leftovers, and from here on writes may be in flight
    this.sweeps.set(repo.fullName, Promise.resolve());
    await this.noteDefaultBranch(repo, dir);
    // live.db may hold unreleased edits of this repo that the lost checkout held
    // too: back into the tree, and on the conflict list, since nobody can tell
    // here whether the default branch changed the same files meanwhile (review H11)
    await this.restore(repo, dir);
    return dir;
  }

  /** the restore marker: undefined = none, "all" = a restore that never went
   *  through, else the rooms to try again */
  private async pendingRestore(dir: string): Promise<"all" | string[] | undefined> {
    if (!existsSync(join(dir, ".git", RESTORE_FILE))) return undefined;
    const retry = ((await this.readState(dir, RESTORE_FILE)) as { retry?: unknown } | null | undefined)?.retry;
    return Array.isArray(retry) ? retry.filter((r): r is string => typeof r === "string") : "all";
  }

  /**
   * Run hooks.onCloned, the restore of a fresh clone, under the restore marker
   * (in the per-repo chain of index-writing operations).
   */
  private restore(repo: ConnectedRepo, dir: string): Promise<void> {
    return this.serial(repo, () => this.runRestore(repo, dir));
  }

  /**
   * The restore marker goes once the restore went through every room. The rooms
   * it could not put back yet stay in it, and so do those of a resumed restore
   * that are open in a live session: their lineage was resumed and stores over
   * the file, they wait until the room closed. A restore that throws keeps the
   * marker as it is. `retry`: the rooms to try again, undefined = every room.
   * Runs inside serial().
   */
  private async runRestore(repo: ConnectedRepo, dir: string, retry?: string[]): Promise<void> {
    const hook = this.hooks.onCloned;
    if (!hook) return this.writeState(dir, RESTORE_FILE, undefined);
    const live = new Set((this.hooks.livePaths?.(repo) ?? []).map((p) => roomName(repo.fullName, p)));
    const later = (retry ?? []).filter((room) => live.has(room));
    const { pending } = await hook(repo, {
      dir,
      retry: retry && new Set(retry.filter((room) => !live.has(room))),
      onDefault: (path, text, same) => this.pathOnDefault(repo, dir, path, text, same),
      flag: async (path) => this.writeConflicts(dir, [...(await this.readConflicts(dir)), path]),
    });
    const left = [...new Set([...pending, ...later])].sort();
    await this.writeState(dir, RESTORE_FILE, left.length > 0 ? { retry: left } : undefined);
  }

  /**
   * The rooms a restore could not put back yet (the marker's retry list), tried
   * again once the tree may have changed under them (a fetch and its catch-up, a
   * reset), before anything reads the new tree: the commit that brings a usable
   * designiq.yml, a models folder that holds them or a folder that is no longer
   * a link finds them here, flagged and written back, instead of a room's load
   * resuming their lineage as it is over main's newer file. Runs inside serial().
   */
  private async retryRestore(repo: ConnectedRepo, dir: string): Promise<void> {
    const pending = await this.pendingRestore(dir);
    if (!Array.isArray(pending)) return;
    await this.runRestore(repo, dir, pending).catch((e) =>
      console.log(`restore ${repo.fullName}: failed again: ${scrub(describeError(e))}`),
    );
  }

  /** the paths of the rooms on the restore marker's retry list: their lineages
   *  are the restore's, which no catch-up or reset follows to main's file */
  private async pendingPaths(repo: ConnectedRepo, dir: string): Promise<Set<string>> {
    const pending = await this.pendingRestore(dir);
    const prefix = roomPrefix(repo.fullName);
    const rooms = Array.isArray(pending) ? pending.filter((room) => room.startsWith(prefix)) : [];
    return new Set(rooms.map((room) => room.slice(prefix.length)));
  }

  /** FreshCheckout.onDefault: the blob id `git add` would give `text` at `path`,
   *  against origin's file at the path and both sides of every change the
   *  default branch made to it (a merge as the change it brought to the branch) */
  private async pathOnDefault(
    repo: ConnectedRepo,
    dir: string,
    path: string,
    text: string,
    same?: (version: string) => boolean,
  ): Promise<PathOnDefault> {
    const ref = `origin/${repo.defaultBranch}`;
    const { stdout: hashed } = await runGit(["-C", dir, "hash-object", "--stdin", `--path=${path}`], {
      input: text,
    });
    const id = hashed.trim();
    const now = (await this.treeEntries(dir, ref, [path])).get(path)?.blob;
    const { stdout: log } = await runGit(
      [
        "-C",
        dir,
        "--literal-pathspecs",
        "log",
        "--format=",
        "--raw",
        "--no-abbrev",
        "--no-renames",
        "--diff-merges=first-parent",
        ref,
        "--",
        path,
      ],
      { maxBuffer: GIT_OUT_MAX },
    );
    const versions = new Set<string>(); // newest first
    for (const line of log.split("\n")) {
      if (!line.startsWith(":")) continue;
      const [, , before, after] = (line.slice(1).split("\t")[0] ?? "").split(" ");
      for (const blob of [after, before]) if (blob && !/^0+$/.test(blob)) versions.add(blob);
    }
    const reads = async (blob: string): Promise<boolean> => {
      if (blob === id) return true;
      if (!same) return false;
      const { stdout } = await runGit(["-C", dir, "cat-file", "blob", blob], { maxBuffer: GIT_OUT_MAX });
      return same(stdout);
    };
    const present = now !== undefined;
    const current = present && (await reads(now));
    let version = current || versions.has(id);
    for (const blob of same && !version ? [...versions].slice(0, VERSIONS_READ_MAX) : []) {
      if (blob !== now && (await reads(blob))) {
        version = true;
        break;
      }
    }
    return { known: present || versions.size > 0, present, current, version };
  }

  /**
   * Remove the temp files a host killed in the middle of a write left in the
   * models folder (replaceFile writes one beside a file and renames it over it;
   * @designiq/content-core/replace): untracked, they were listed as new files and could be
   * released. And the lock files git left in a clone's .git (sweepGitLocks). Once
   * per repo and process, on its first ensure, before ensure() hands out the
   * checkout to anyone: every writer ensures first, so no write of this process
   * can be in flight yet. A sweep that fails is logged, never fatal.
   */
  private sweepOnce(repo: ConnectedRepo, dir: string): Promise<void> {
    let sweep = this.sweeps.get(repo.fullName);
    if (!sweep) {
      sweep = Promise.all([
        this.sweepTemps(dir).catch((e) =>
          console.log(`${repo.fullName}: leftover temp files not removed: ${describeError(e)}`),
        ),
        (async () => {
          // the in-place host checkout is a developer's: their own git may hold a lock now
          if (!this.isHostRepo(repo.fullName)) {
            await this.sweepGitLocks(dir, Date.now() - process.uptime() * 1000).catch((e) =>
              console.log(`${repo.fullName}: stale git lock files not removed: ${describeError(e)}`),
            );
          }
          // after the locks: a stale one would refuse the clean-up's git
          await this.sweepReleases(repo, dir).catch((e) =>
            console.log(`${repo.fullName}: what an interrupted release left was not removed: ${describeError(e)}`),
          );
        })(),
        this.isHostRepo(repo.fullName) ? undefined : this.reportParked(repo, dir),
      ]).then(() => undefined);
      this.sweeps.set(repo.fullName, sweep);
    }
    return sweep;
  }

  /**
   * The lock files git leaves in .git when it is cut off while it writes the index
   * or a ref: a host killed in the middle (kill -9, out of memory), or a workspace
   * restored from an archive taken while git wrote. Each one stops every later git
   * command in the checkout ("index.lock: File exists"), and with it every save,
   * catch-up and release of the repository. Only a lock older than this process
   * goes: the git commands of this process run after this sweep. The locks of
   * .git itself and those below .git/refs, older than `before` (epoch ms).
   */
  private async sweepGitLocks(dir: string, before: number): Promise<void> {
    const git = join(dir, ".git");
    if (!(await lstat(git).catch(() => undefined))?.isDirectory()) return;
    const walk = async (folder: string, depth: number): Promise<void> => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          if (depth < 8 && (depth > 0 || entry.name === "refs")) await walk(path, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith(".lock") && (await lstat(path)).mtimeMs < before) {
          await rm(path, { force: true });
          console.log(`removed a stale git lock: ${path}`);
        }
      }
    };
    await walk(git, 0);
  }

  /**
   * A clone left as a git killed in the middle left it, healed at its next use, in the
   * repository's chain (review L40): a lock file older than STALE_LOCK_MS (no git of
   * this host holds one that long while the chain is held: a git killed by the kernel
   * left it, the host itself kept running), and the markers of a merge, rebase,
   * cherry-pick or revert nobody finishes (the platform never starts one; they only
   * make a later git refuse). The working tree and the index stay as they are: the
   * catch-up reads them file by file. Never the in-place host checkout, the
   * operator's own tree. Each step is logged.
   */
  private async healGitState(repo: ConnectedRepo, dir: string): Promise<void> {
    if (this.isHostRepo(repo.fullName)) return;
    await this.sweepGitLocks(dir, Date.now() - STALE_LOCK_MS).catch((e) =>
      console.log(`${repo.fullName}: stale git lock files not removed: ${describeError(e)}`),
    );
    const markers = [
      "MERGE_HEAD",
      "MERGE_MSG",
      "MERGE_MODE",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-merge",
      "rebase-apply",
    ];
    for (const marker of markers) {
      const path = join(dir, ".git", marker);
      if (!existsSync(path)) continue;
      await rm(path, { recursive: true, force: true });
      console.log(`${repo.fullName}: removed ${marker}, left by a git operation that never finished`);
    }
  }

  /**
   * What a host killed in the middle of a release left (review M69): the release's
   * worktree (a folder under the system's temp directory, registered in .git) with
   * its local branch, and the record of a branch pushed before its pull request's
   * fate was known. At the repository's first ensure of this process: no release of
   * this process runs before it (each ensures first), so every one found is a killed
   * host's. The worktrees and the local branches go now; the pushed branches are
   * handed to hooks.onInterruptedReleases in the background, which asks the git host,
   * and leave the record once it settled them.
   */
  private async sweepReleases(repo: ConnectedRepo, dir: string): Promise<void> {
    if (!existsSync(join(dir, ".git"))) return;
    const { stdout } = await runGit(["-C", dir, "worktree", "list", "--porcelain", "-z"], { maxBuffer: GIT_OUT_MAX });
    const worktrees: Array<{ path: string; branch?: string }> = [];
    for (const field of stdout.split("\0")) {
      if (field.startsWith("worktree ")) worktrees.push({ path: field.slice("worktree ".length) });
      else if (field.startsWith("branch refs/heads/") && worktrees.length > 0)
        worktrees[worktrees.length - 1]!.branch = field.slice("branch refs/heads/".length);
    }
    // the first is the checkout itself
    const stale = worktrees.slice(1).filter((w) => basename(w.path).startsWith(RELEASE_WORKTREE_PREFIX));
    const pushes = await this.readPushes(dir);
    const branches = new Set([
      ...stale.flatMap((w) => (w.branch?.startsWith("release/") ? [w.branch] : [])),
      ...pushes,
    ]);
    for (const w of stale) {
      await runGit(["-C", dir, "worktree", "remove", "--force", "--force", w.path]).catch(() => undefined);
    }
    if (stale.length > 0) await runGit(["-C", dir, "worktree", "prune"]);
    for (const branch of branches) await runGit(["-C", dir, "branch", "-D", branch]).catch(() => undefined);
    if (stale.length > 0 || branches.size > 0) {
      console.log(
        `${repo.fullName}: removed what an interrupted release left here: ${stale.length} worktree(s), ` +
          `the branch(es) ${[...branches].join(", ")}`,
      );
    }
    if (pushes.length === 0) return;
    const settle = this.hooks.onInterruptedReleases;
    if (!settle) {
      console.log(
        `WARN: ${repo.fullName}: ${pushes.join(", ")} may be on the git host without a pull request ` +
          "(a release was cut off after its push): remove each one there that has none",
      );
      return;
    }
    void settle(repo, dir, pushes)
      .then(async (settled) => {
        if (settled.length === 0) return;
        await this.serial(repo, async () =>
          this.writePushes(
            dir,
            (await this.readPushes(dir)).filter((b) => !settled.includes(b)),
          ),
        );
      })
      .catch((e: unknown) =>
        console.log(`${repo.fullName}: interrupted releases not settled: ${scrub(describeError(e))}`),
      );
  }

  /** files an older host parked inside .git during a catch-up that never finished
   *  (it moved them aside without a list of their names): said once per process, so
   *  an operator can compare them with the workspace. The catch-up parks nothing any more */
  private async reportParked(repo: ConnectedRepo, dir: string): Promise<void> {
    const parking = join(dir, ".git", "bpmiq-parked"); // legacy-name-ok: an older host's parking folder
    const left = await readdir(parking).catch(() => [] as string[]);
    if (left.length > 0) {
      console.log(
        `WARN: ${repo.fullName}: ${left.length} file(s) an older designIQ moved aside during a catch-up that did not ` +
          `finish are in ${parking}: compare them with the workspace before removing the folder`,
      );
    }
  }

  /** the walk skips what discovery skips (dot folders, node_modules: no model
   *  lives there) and never follows a symlink */
  private async sweepTemps(dir: string): Promise<void> {
    const cfg = loadContentConfig(dir);
    if (!cfg || !existsSync(join(dir, cfg.processes))) return;
    const walk = async (folder: string): Promise<void> => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          if (!entry.name.startsWith(".") && entry.name !== "node_modules") await walk(path);
        } else if (entry.isFile() && isReplaceTemp(entry.name)) {
          await rm(path, { force: true });
          console.log(`removed a leftover temp file: ${path}`);
        }
      }
    };
    await walk(join(dir, cfg.processes));
  }

  /**
   * Hand the committer time of origin/<default branch> to
   * hooks.onDefaultBranch — called wherever that ref moves, and by
   * recordDefaultBranch. One local git process, never at listing time. No
   * origin ref (the in-place checkout without a remote) → no signal.
   */
  private async noteDefaultBranch(repo: ConnectedRepo, dir: string): Promise<void> {
    if (!this.hooks.onDefaultBranch) return;
    try {
      const { stdout } = await runGit(["-C", dir, "log", "-1", "--format=%ct", `origin/${repo.defaultBranch}`]);
      const seconds = Number(stdout.trim());
      if (Number.isFinite(seconds) && seconds > 0) this.hooks.onDefaultBranch(repo, seconds * 1000);
    } catch {
      /* no origin/<branch> yet — nothing to record */
    }
  }

  /**
   * Record where origin/<default branch> stands without fetching — for a
   * fetch made elsewhere (the release) and once at boot for the checkouts
   * that already exist. A repository that was never cloned is skipped.
   */
  async recordDefaultBranch(repo: ConnectedRepo): Promise<void> {
    const dir = this.checkoutDir(repo);
    if (existsSync(join(dir, ".git"))) await this.noteDefaultBranch(repo, dir);
  }

  /** the default branch the repository names now was fetched within the last minute */
  private fetchedLately(repo: ConnectedRepo): boolean {
    const last = this.ensured.get(repo.fullName);
    return last !== undefined && last.branch === repo.defaultBranch && Date.now() - last.at <= 60_000;
  }

  private fetchedNow(repo: ConnectedRepo): void {
    this.ensured.set(repo.fullName, { at: Date.now(), branch: repo.defaultBranch });
  }

  /** run `op` after every earlier index-writing operation of this repo */
  private serial<T>(repo: ConnectedRepo, op: () => Promise<T>): Promise<T> {
    const next = (this.tails.get(repo.fullName) ?? Promise.resolve()).catch(() => undefined).then(op);
    this.tails.set(repo.fullName, next);
    const settled = () => {
      if (this.tails.get(repo.fullName) === next) this.tails.delete(repo.fullName);
    };
    next.then(settled, settled);
    return next;
  }

  /**
   * Run `op` in the repository's chain, the one every git operation that writes in
   * the checkout runs in (fetches, the catch-up, release marks, conflict
   * resolution, "Load latest"), and the file operations of a rename, move or
   * delete (review L12, L16, L18): nothing else of the repository runs beside it.
   * `op` must not call ensure() or anything that opens a room of the repository:
   * both wait for the chain it holds. HeldRepo does what it needs in the chain.
   */
  withRepo<T>(repo: ConnectedRepo, op: (held: HeldRepo) => Promise<T>): Promise<T> {
    const dir = this.dir(repo);
    const inPlace = this.isHostRepo(repo.fullName);
    return this.serial(repo, () =>
      op({
        dir,
        inPlace,
        fetch: async (token) => {
          await this.healGitState(repo, dir);
          await this.fetchDefault(repo, dir, token, NETWORK_LIMIT_MS.fetch);
          return (await runGit(["-C", dir, "rev-parse", `origin/${repo.defaultBranch}^{commit}`])).stdout.trim();
        },
        catchUp: () => (inPlace ? Promise.resolve() : this.reconcileHeld(repo, dir)),
        conflicts: () => (inPlace ? Promise.resolve([]) : this.readConflicts(dir)),
        pending: async () => (inPlace ? [] : [...(await this.readPending(dir)).keys()].sort()),
        recordPush: async (branch) => this.writePushes(dir, [...(await this.readPushes(dir)), branch]),
        forgetPush: async (branch) =>
          this.writePushes(
            dir,
            (await this.readPushes(dir)).filter((b) => b !== branch),
          ),
      }),
    );
  }

  /** fetch the default branch, by default with the catch-up's time limit; HEAD and the
   *  tree stay. The provisioning's throttle counts it as its fetch. Runs in the chain */
  private async fetchDefault(
    repo: ConnectedRepo,
    dir: string,
    token: string | undefined,
    timeoutMs = this.catchUpFetchMs,
  ): Promise<void> {
    const refused = this.hooks.fetchRefused?.(repo);
    if (refused) throw new Error(refused);
    await runGit(["-C", dir, "fetch", "origin", repo.defaultBranch], { env: gitEnv(token), timeoutMs });
    this.fetchedNow(repo);
    await this.noteDefaultBranch(repo, dir);
  }

  /**
   * Catch the workspace up with origin/<branch> (#185) — per file, never over
   * anyone's unreleased edits (domain/catch-up.ts decides per file): a file
   * without a local change takes main's version, a merged release is simply
   * clean afterwards (also an earlier one of a file released again meanwhile,
   * via the release list), and a file changed on BOTH sides keeps its local
   * version and lands on the conflict list, which the release guard refuses until
   * someone resolves it. Then HEAD moves to origin/<branch>: the default branch's
   * history may have been rewritten (a force-push, a dropped commit, another
   * default branch), the catch-up works file by file all the same (review M8).
   *
   * A file it would rewrite that is open in a live session keeps the editor's
   * version in the working tree (write-through would put it right back) and waits
   * on the pending list, with main's version in the index, until nobody has it
   * open; every other file catches up (review M68). The release refuses a pending
   * file meanwhile. Rewritten files get their Yjs lineage invalidated
   * (hooks.onReconciled) so the next open reseeds from the new tree, except a room
   * a fresh clone's restore could not put back yet: it is tried again right after
   * the catch-up (retryRestore). The in-place host checkout is never touched: it is
   * the operator's own working tree.
   */
  async reconcile(repo: ConnectedRepo): Promise<void> {
    if (this.isHostRepo(repo.fullName)) return;
    const dir = this.dir(repo);
    await this.serial(repo, () => this.reconcileHeld(repo, dir));
  }

  /** reconcile, in the repository's chain */
  private async reconcileHeld(repo: ConnectedRepo, dir: string): Promise<void> {
    await this.healGitState(repo, dir);
    await this.catchUp(repo, dir);
    await this.retryRestore(repo, dir);
    await this.pruneConflicts(repo, dir);
  }

  private async catchUp(repo: ConnectedRepo, dir: string): Promise<void> {
    const live = new Set(this.hooks.livePaths?.(repo) ?? []);
    const pending = await this.readPending(dir);
    const { stdout: oldHead } = await runGit(["-C", dir, "rev-parse", "HEAD"]);
    const { stdout: newHead } = await runGit(["-C", dir, "rev-parse", `origin/${repo.defaultBranch}^{commit}`]);
    const [from, to] = [oldHead.trim(), newHead.trim()];
    const followed: string[] = [];
    if (from !== to) followed.push(...(await this.moveTo(repo, dir, from, to, live, pending)));
    followed.push(...(await this.applyPending(repo, dir, live, pending)));
    await this.closeDeletedTodos(repo, dir);
    // a room a restore could not put back yet keeps its lineage as it is: the
    // restore tried right after this catch-up writes it back over the new file,
    // flagged; followed now, the lineage would take main's file in over its edits
    const waiting = await this.pendingPaths(repo, dir);
    const follow = followed.filter((path) => !waiting.has(path));
    if (follow.length > 0) this.hooks.onReconciled?.(repo, follow);
    this.hooks.onWaiting?.(repo, [...pending.keys()].sort());
  }

  /**
   * The catch-up from HEAD `from` to origin's `to`: per file the default branch
   * changed between the two, its working tree and index as domain/catch-up.ts
   * decides, then HEAD moves to `to`. Answers the files it wrote main's version to.
   *
   * Every step can be cut off (a killed host) and run again: the conflict and
   * pending lists are written first, a file gets main's version in the tree before
   * its index entry (a file already holding it reads "converged" the next time),
   * and HEAD moves last, from `from` only. A waiting file is decided on the version
   * it waits with, not on HEAD and the index, which hold main's by then (or main's
   * newer one, when a run was cut off after the index was written): its tree still
   * holding that version takes main's newest, an edit on it is a conflict, and a tree
   * main came back to (a revert) is no longer waiting at all.
   */
  private async moveTo(
    repo: ConnectedRepo,
    dir: string,
    from: string,
    to: string,
    live: ReadonlySet<string>,
    pending: PendingFiles,
  ): Promise<string[]> {
    const rewritten = !(await this.isAncestor(dir, from, to));
    const released = await this.readReleased(dir);
    const changes = await this.upstreamChanges(dir, from, to, released);
    const plan = changes.map((c) => {
      // a waiting file builds on the version it began to wait with (review M8, M68):
      // that is its base, whatever HEAD and the index hold since. The index entry to
      // write is still decided on the real one (indexTarget(c))
      const base = pending.get(c.path);
      return { c, action: catchUpAction(base !== undefined ? { ...c, head: base, index: base } : c) };
    });
    const takes = plan.filter((p) => p.action === "take");
    const write = takes.filter((p) => !live.has(p.c.path)).map((p) => p.c);
    const wait = takes.filter((p) => live.has(p.c.path)).map((p) => p.c);
    const conflicts = plan.filter((p) => p.action === "conflict").map((p) => p.c.path);
    // flag FIRST: once the index holds upstream, nothing but these lists
    // remember that the local version builds on an older state
    if (conflicts.length > 0) await this.writeConflicts(dir, [...(await this.readConflicts(dir)), ...conflicts]);
    // a waiting file main changed again keeps the version it waits with; one that
    // has none to wait for any more (a conflict now, or main reached it) leaves
    const before = JSON.stringify([...pending]);
    for (const c of wait) if (!pending.has(c.path)) pending.set(c.path, c.tree);
    for (const p of plan) if (p.action !== "take") pending.delete(p.c.path);
    if (JSON.stringify([...pending]) !== before) await this.writePending(dir, pending);
    // the files nobody has open: main's version into the tree. One git cannot write
    // (a folder main put where a local file is) waits like an open one
    const refused = await this.writeUpstream(dir, to, write);
    if (refused.length > 0) {
      for (const c of refused) if (!pending.has(c.path)) pending.set(c.path, c.tree);
      console.log(`reconcile ${repo.fullName}: ${refused.map((c) => c.path).join(", ")} could not be written, waiting`);
    }
    const written = write.filter((c) => !refused.includes(c));
    for (const c of written) pending.delete(c.path);
    await this.writePending(dir, pending);
    await this.setIndex(dir, [
      ...plan.filter((p) => p.action !== "take").map((p) => ({ path: p.c.path, entry: indexTarget(p.c, p.action) })),
      // an open file: main's version waits in the index, the tree is the editor's
      ...[...wait, ...refused].map((c) => ({ path: c.path, entry: indexTarget(c, "keep") })),
    ]);
    await runGit(["-C", dir, "update-ref", "-m", "designiq: catch up with the default branch", "HEAD", to, from]);
    // a release upstream reached (and every older one) is no longer open;
    // anything else upstream did to the file ends its list
    const settled = plan.filter((p) => released.has(p.c.path));
    if (settled.length > 0) {
      for (const { c } of settled) released.set(c.path, releasedAfter(c));
      await this.writeReleased(dir, released);
    }
    const summary =
      `${from.slice(0, 7)} → ${to.slice(0, 7)} (${written.length} file(s) updated, ${conflicts.length} conflict(s)` +
      `${wait.length > 0 ? `, ${wait.length} waiting until nobody has them open: ${wait.map((c) => c.path).join(", ")}` : ""})`;
    if (rewritten) {
      // the history the workspace stood on is gone from the default branch: the
      // operator hears it, the people with local changes find them on the conflict list
      console.log(
        `WARN: ${repo.fullName}: the history of ${repo.defaultBranch} was rewritten (a force-push, or another ` +
          `default branch): ${from.slice(0, 7)} is no longer on it. Caught up file by file, unreleased changes kept: ${summary}`,
      );
    } else {
      console.log(`reconciled ${repo.fullName}: ${summary}`);
    }
    return written.map((c) => c.path);
  }

  /** whether `ancestor` is in the history of `commit` */
  private async isAncestor(dir: string, ancestor: string, commit: string): Promise<boolean> {
    try {
      await runGit(["-C", dir, "merge-base", "--is-ancestor", ancestor, commit]);
      return true;
    } catch (e) {
      // 1: not an ancestor; anything else (an object git cannot read) is an error
      if ((e as { code?: unknown }).code === 1) return false;
      throw e;
    }
  }

  /**
   * Main's version of `files` into the working tree and the index: deletions first
   * (a folder main replaces a file with needs the file gone), each file removed
   * before its entry, so a step cut off reads "converged" the next time; the rest
   * as `git checkout <to> -- <paths>` writes them (modes and links included).
   * Answers the files left as they were: those git could not write, and those a local
   * file stands in the way of (git would remove it, blockedBy).
   *
   * Many files (one commit across a monorepo, review L41): each git that writes the
   * index reads and writes all of it, and matches every path it was given against
   * every entry, so one per chunk of paths, or one with all of them, took minutes.
   * They are written from a temporary index of `to` instead (git checkout-index
   * looks each one up), then their entries go into the real index in one git: the
   * tree first, as above. Only a run that fails is done again in chunks, to find the
   * paths git cannot write.
   */
  private async writeUpstream(dir: string, to: string, files: UpstreamChange[]): Promise<UpstreamChange[]> {
    const gone = files.filter((c) => c.upstream === null).map((c) => c.path);
    await this.removeFiles(dir, gone);
    await this.removeEntries(dir, gone);
    // a local file where main has a folder now: git would remove it to write the path
    const blocked = new Set(files.filter((c) => c.upstream !== null && this.blockedBy(dir, c.path)));
    const present = files.filter((c) => c.upstream !== null && !blocked.has(c));
    if (present.length === 0) return [...blocked];
    if (present.length > ARGV_CHUNK) {
      try {
        await this.checkoutMany(dir, to, present);
        return [...blocked];
      } catch (e) {
        if (gitLocked(e)) throw e;
        console.log(`catch-up in ${dir}: writing ${present.length} files at once failed, again in parts`);
      }
    }
    const failed = await this.eachChunk(
      present.map((c) => c.path),
      (paths) => runGit(["--literal-pathspecs", "-C", dir, "checkout", to, "--", ...paths]),
    );
    return [...blocked, ...present.filter((c) => failed.has(c.path))];
  }

  /** something other than a folder stands where `path` needs one (a local file, or a
   *  link, where main has a folder now): git would remove it to write the path, and
   *  with it what the file holds that was never released */
  private blockedBy(dir: string, path: string): boolean {
    for (let folder = dirname(path); folder !== "." && folder !== "/"; folder = dirname(folder)) {
      const st = absentOn(["ENOTDIR"], () => lstatSync(join(dir, folder), { throwIfNoEntry: false }));
      if (st) return !st.isDirectory();
    }
    return false;
  }

  /** writeUpstream's many files: into the tree from a temporary index of `to`, then
   *  their entries into the real index, whose stat data git refreshes */
  private async checkoutMany(dir: string, to: string, files: UpstreamChange[]): Promise<void> {
    const gitDir = await this.gitDir(dir);
    const index = join(gitDir, `designiq-catch-up-${randomUUID()}.index`);
    const env = { ...gitEnv(undefined), GIT_INDEX_FILE: index };
    try {
      await runGit(["-C", dir, "read-tree", to], { env });
      await runGit(["-C", dir, "checkout-index", "-f", "-z", "--stdin"], {
        env,
        input: nulList(files.map((c) => c.path)),
      });
    } finally {
      await rm(index, { force: true });
      await rm(`${index}.lock`, { force: true });
    }
    await this.setIndex(
      dir,
      files.flatMap((c) =>
        c.upstream && c.upstreamMode ? [{ path: c.path, entry: { mode: c.upstreamMode, blob: c.upstream } }] : [],
      ),
    );
    // the entries came without the files' stat data: without it every diff reads the files again
    await runGit(["-C", dir, "update-index", "-q", "--refresh"]).catch((e: unknown) => {
      if (gitLocked(e)) throw e;
    });
  }

  /** remove the index entries of `paths` (one git, paths on its stdin; absent ones are no error) */
  private async removeEntries(dir: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await runGit(["-C", dir, "update-index", "-z", "--force-remove", "--stdin"], { input: nulList(paths) });
  }

  /** remove files from the working tree, and the folders that leaves empty */
  private async removeFiles(dir: string, paths: string[]): Promise<void> {
    for (const path of paths) {
      await rm(join(dir, path), { force: true });
      let folder = dirname(join(dir, path));
      while (folder !== dir && (await removedIfEmpty(folder))) folder = dirname(folder);
    }
  }

  /** `run` over `paths` in chunks; a chunk that fails is run again path by path.
   *  Answers the paths that failed on their own. A lock another git holds fails the
   *  whole step (thrown): it is no fault of a path, and the next catch-up runs again */
  private async eachChunk(paths: string[], run: (paths: string[]) => Promise<unknown>): Promise<Set<string>> {
    const failed = new Set<string>();
    for (const chunk of chunks(paths)) {
      try {
        await run(chunk);
      } catch (e) {
        if (gitLocked(e)) throw e;
        for (const path of chunk) {
          await run([path]).catch((e: unknown) => {
            if (gitLocked(e)) throw e;
            failed.add(path);
          });
        }
      }
    }
    return failed;
  }

  /**
   * The pending files (review M68) nobody has open any more: one whose working tree
   * still holds the version it had when it began to wait takes main's version (the
   * index's); one that already holds it leaves the list; one changed since (edited
   * in the editor that held it) is a conflict, flagged, as a file changed on both
   * sides. Answers the files it wrote main's version to.
   */
  private async applyPending(
    repo: ConnectedRepo,
    dir: string,
    live: ReadonlySet<string>,
    pending: PendingFiles,
  ): Promise<string[]> {
    const ready = [...pending.keys()].filter((path) => !live.has(path));
    if (ready.length === 0) return [];
    const tree = await this.hashTree(dir, ready);
    const index = await this.indexEntries(dir, ready);
    const take: string[] = [];
    const flag: string[] = [];
    for (const path of ready) {
      const now = tree.get(path) ?? null;
      const main = index.get(path) ?? null;
      if (now === (pending.get(path) ?? null) && now !== main) take.push(path);
      else if (now !== main) flag.push(path);
    }
    if (flag.length > 0) await this.writeConflicts(dir, [...(await this.readConflicts(dir)), ...flag]);
    await this.removeFiles(
      dir,
      take.filter((p) => !index.has(p)),
    );
    const write = take.filter((p) => index.has(p));
    const blocked = write.filter((p) => this.blockedBy(dir, p));
    const failed = await this.eachChunk(
      write.filter((p) => !blocked.includes(p)),
      (paths) => runGit(["-C", dir, "checkout-index", "-f", "--", ...paths]),
    );
    for (const path of blocked) failed.add(path);
    for (const path of ready) if (!failed.has(path)) pending.delete(path);
    await this.writePending(dir, pending);
    const took = take.filter((p) => !failed.has(p));
    if (took.length + flag.length + failed.size > 0) {
      console.log(
        `reconciled ${repo.fullName}: no longer open, ${took.length} file(s) took ${repo.defaultBranch}'s version` +
          `${flag.length > 0 ? `, ${flag.length} edited meanwhile are conflicts: ${flag.join(", ")}` : ""}` +
          `${failed.size > 0 ? `, ${[...failed].join(", ")} could not be written, waiting` : ""}`,
      );
    }
    return took;
  }

  /** every file the default branch changed between two commits, with the
   *  workspace's index entry and working-tree content of each. The index is read
   *  for these files only: a monorepo's whole index is far past any buffer (L41) */
  private async upstreamChanges(
    dir: string,
    from: string,
    to: string,
    released: ReleasedLists,
  ): Promise<UpstreamChange[]> {
    const { stdout: raw } = await runGit(
      ["-C", dir, "diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", from, to],
      { maxBuffer: GIT_DIFF_MAX },
    );
    const sides = parseRawDiff(raw);
    const paths = sides.map((c) => c.path);
    const index = new Map([...(await this.indexEntries(dir, paths))].map(([path, e]) => [path, e.blob]));
    const tree = await this.hashTree(dir, paths);
    return sides.map((c) => ({
      ...c,
      index: index.get(c.path) ?? null,
      tree: tree.get(c.path) ?? null,
      released: released.get(c.path) ?? [],
    }));
  }

  /**
   * The stage-0 index entries of `paths` (absent paths are missing). A few paths: git
   * lists theirs. More: the whole index is read once, as it streams, and only theirs
   * are kept. Every ls-files reads all of the index, so one per chunk of paths took
   * minutes on a monorepo, and the whole index is past any buffer (review L41).
   */
  private async indexEntries(dir: string, paths: string[]): Promise<Map<string, IndexEntry>> {
    const out = new Map<string, IndexEntry>();
    const keep = (record: string, wanted: (path: string) => boolean) => {
      const tab = record.indexOf("\t");
      if (tab <= 0) return;
      const path = record.slice(tab + 1);
      const [mode, blob, stage] = record.slice(0, tab).split(" ");
      if (stage === "0" && mode && blob && wanted(path)) out.set(path, { mode, blob });
    };
    if (paths.length <= ARGV_CHUNK) {
      if (paths.length === 0) return out;
      const { stdout } = await runGit(["--literal-pathspecs", "-C", dir, "ls-files", "-s", "-z", "--", ...paths], {
        maxBuffer: GIT_OUT_MAX,
      });
      for (const record of stdout.split("\0")) keep(record, () => true);
      return out;
    }
    const wanted = new Set(paths);
    await eachGitRecord(["-C", dir, "ls-files", "-s", "-z"], (record) => keep(record, (path) => wanted.has(path)));
    return out;
  }

  /** working-tree object ids, hashed the way `git add` would; absent files
   *  are missing from the map */
  private async hashTree(dir: string, paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const files: string[] = [];
    for (const path of paths) {
      const st = absentOn(["ENOTDIR"], () => lstatSync(join(dir, path), { throwIfNoEntry: false }));
      if (st?.isFile()) files.push(path);
      else if (st) out.set(path, "(not a regular file)"); // never equals an object id
    }
    for (const chunk of chunks(files)) {
      const { stdout } = await runGit(["-C", dir, "hash-object", "--", ...chunk]);
      stdout
        .split("\n")
        .filter(Boolean)
        .forEach((id, i) => {
          const path = chunk[i];
          if (path) out.set(path, id.trim());
        });
    }
    return out;
  }

  /** the entries of `paths` in a commit's tree (absent paths are missing) */
  private async treeEntries(dir: string, commit: string, paths: string[]): Promise<Map<string, IndexEntry>> {
    const out = new Map<string, IndexEntry>();
    for (const chunk of chunks(paths)) {
      const { stdout } = await runGit(["-C", dir, "ls-tree", "-r", "-z", commit, "--", ...chunk], {
        maxBuffer: GIT_OUT_MAX,
      });
      for (const record of stdout.split("\0")) {
        const tab = record.indexOf("\t");
        const [mode, , blob] = record.slice(0, tab).split(" ");
        if (tab > 0 && mode && blob) out.set(record.slice(tab + 1), { mode, blob });
      }
    }
    return out;
  }

  /** set index entries (null = remove, undefined = leave), never the working tree. One
   *  git each for the entries set and those removed, on its stdin (review L41) */
  private async setIndex(dir: string, entries: Array<{ path: string; entry: IndexEntry | null | undefined }>) {
    const set = entries.flatMap(({ path, entry }) => (entry ? [`${entry.mode} ${entry.blob}\t${path}`] : []));
    if (set.length > 0) await runGit(["-C", dir, "update-index", "-z", "--index-info"], { input: nulList(set) });
    await this.removeEntries(
      dir,
      entries.flatMap(({ path, entry }) => (entry === null ? [path] : [])),
    );
  }

  /** a JSON state file inside the clone's .git — undefined when absent or unreadable */
  private async readState(dir: string, name: string, gitDir = join(dir, ".git")): Promise<unknown> {
    try {
      return JSON.parse(await readFile(join(gitDir, name), "utf8"));
    } catch {
      return undefined; // not written yet
    }
  }

  /** undefined removes the file */
  private async writeState(dir: string, name: string, value: unknown, gitDir = join(dir, ".git")): Promise<void> {
    const file = join(gitDir, name);
    if (value === undefined) return rm(file, { force: true });
    // write + rename: a torn conflict list would read as "no conflicts" — the
    // one state whose loss could let a release silently revert upstream work
    await writeFile(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
    await rename(`${file}.tmp`, file);
  }

  private async readConflicts(dir: string): Promise<string[]> {
    const parsed = await this.readState(dir, CONFLICTS_FILE);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : [];
  }

  private async writeConflicts(dir: string, paths: string[]): Promise<void> {
    const unique = [...new Set(paths)].sort();
    await this.writeState(dir, CONFLICTS_FILE, unique.length > 0 ? unique : undefined);
  }

  private async readReleased(dir: string): Promise<ReleasedLists> {
    const parsed = await this.readState(dir, RELEASED_FILE);
    const out: ReleasedLists = new Map();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [path, list] of Object.entries(parsed)) {
      if (Array.isArray(list))
        out.set(
          path,
          list.filter((b): b is string | null => b === null || typeof b === "string"),
        );
    }
    return out;
  }

  /** empty lists are dropped */
  private async writeReleased(dir: string, released: ReleasedLists): Promise<void> {
    const open = [...released].filter(([, list]) => list.length > 0).sort(([a], [b]) => a.localeCompare(b));
    await this.writeState(dir, RELEASED_FILE, open.length > 0 ? Object.fromEntries(open) : undefined);
  }

  private async readPending(dir: string): Promise<PendingFiles> {
    const parsed = await this.readState(dir, PENDING_FILE);
    const out: PendingFiles = new Map();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [path, blob] of Object.entries(parsed)) {
      if (blob === null || typeof blob === "string") out.set(path, blob);
    }
    return out;
  }

  private async writePending(dir: string, pending: PendingFiles): Promise<void> {
    const sorted = [...pending].sort(([a], [b]) => a.localeCompare(b));
    await this.writeState(dir, PENDING_FILE, sorted.length > 0 ? Object.fromEntries(sorted) : undefined);
  }

  /** the release branches pushed whose pull request's fate is not known yet; never
   *  throws (an unreadable record only costs the clean-up after a killed host) */
  private async readPushes(dir: string): Promise<string[]> {
    try {
      const parsed = await this.readState(dir, PUSHED_FILE, await this.gitDir(dir));
      // a release's branch, and nothing git could read as an option
      return Array.isArray(parsed)
        ? parsed.filter((b): b is string => typeof b === "string" && b.startsWith("release/"))
        : [];
    } catch {
      return [];
    }
  }

  private async writePushes(dir: string, branches: string[]): Promise<void> {
    const unique = [...new Set(branches)].sort();
    await this.writeState(dir, PUSHED_FILE, unique.length > 0 ? unique : undefined, await this.gitDir(dir));
  }

  /** the pending files whose working tree still holds the version they wait with:
   *  no change of anyone's, only main's version not written yet */
  private async untouchedPending(dir: string): Promise<Set<string>> {
    const pending = await this.readPending(dir);
    if (pending.size === 0) return new Set();
    const tree = await this.hashTree(dir, [...pending.keys()]);
    return new Set([...pending].filter(([path, blob]) => (tree.get(path) ?? null) === blob).map(([path]) => path));
  }

  /**
   * The files main changed while they were open here (review M68): main's version is
   * in the index, the working tree is the editor's until nobody has the file open.
   * A release of one now would undo main's change: the release refuses them. []
   * for the in-place host checkout.
   */
  async pending(repo: ConnectedRepo): Promise<string[]> {
    if (this.isHostRepo(repo.fullName)) return [];
    return [...(await this.readPending(this.dir(repo))).keys()].sort();
  }

  private async readTodoCloses(dir: string): Promise<TodoClose[]> {
    const parsed = await this.readState(dir, TODO_CLOSES_FILE);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is TodoClose =>
        typeof t === "object" &&
        t !== null &&
        typeof t.path === "string" &&
        typeof t.notation === "string" &&
        typeof t.id === "string" &&
        typeof t.by === "string",
    );
  }

  /**
   * A delete asked to close its models' todos (review L15): they close once the
   * deletion is on the default branch (hooks.onDeletedOnDefault, from the catch-up
   * that finds the path gone there), not before. "Load latest" undoes the delete and
   * these with it; a model created again under the path keeps its todos. Recorded
   * under the path the default branch knows the model by: a model the platform moved
   * or renamed and that was not released since is still under the path it came from
   * there (the renames journal), and that is the deletion a release ships. Answers
   * the closes that are due now: a model the default branch never had (created here,
   * never released) has no deletion to wait for.
   */
  async recordTodoCloses(repo: ConnectedRepo, closes: TodoClose[]): Promise<TodoClose[]> {
    if (closes.length === 0) return [];
    const dir = this.dir(repo);
    return this.serial(repo, async () => {
      const renames = await this.readRenames(dir);
      const onMain = closes.map((c) => ({ ...c, path: renames.find((r) => r.to === c.path)?.from ?? c.path }));
      const absent = await this.absentOnDefault(
        repo,
        dir,
        onMain.map((c) => c.path),
      );
      const wait = onMain.filter((c) => !absent.has(c.path));
      const kept = (await this.readTodoCloses(dir)).filter((t) => !wait.some((c) => c.path === t.path));
      if (wait.length > 0) await this.writeState(dir, TODO_CLOSES_FILE, [...kept, ...wait]);
      return onMain.filter((c) => absent.has(c.path));
    });
  }

  /** the recorded closes whose model is gone from the default branch now (the
   *  deletion was merged) go to hooks.onDeletedOnDefault; those whose file is here
   *  again end. Runs in the chain, at every catch-up */
  private async closeDeletedTodos(repo: ConnectedRepo, dir: string): Promise<void> {
    const recorded = await this.readTodoCloses(dir);
    if (recorded.length === 0) return;
    const back = (t: TodoClose) => existsSync(join(dir, t.path));
    const gone = await this.absentOnDefault(
      repo,
      dir,
      recorded.map((t) => t.path),
    );
    const due = recorded.filter((t) => gone.has(t.path) && !back(t));
    const left = recorded.filter((t) => !gone.has(t.path) && !back(t));
    if (due.length + left.length === recorded.length && due.length === 0) return;
    await this.writeState(dir, TODO_CLOSES_FILE, left.length > 0 ? left : undefined);
    if (due.length > 0) this.hooks.onDeletedOnDefault?.(repo, due);
  }

  /** a conflict heals by itself once the working tree equals the default
   *  branch again (someone took main's version, or re-did its change) */
  private async pruneConflicts(repo: ConnectedRepo, dir: string): Promise<void> {
    const listed = await this.readConflicts(dir);
    if (listed.length === 0) return;
    const upstream = await this.treeEntries(dir, `origin/${repo.defaultBranch}`, listed);
    const tree = await this.hashTree(dir, listed);
    const open = listed.filter((p) => (tree.get(p) ?? null) !== (upstream.get(p)?.blob ?? null));
    if (open.length < listed.length) await this.writeConflicts(dir, open);
  }

  /**
   * Files the catch-up kept locally although the default branch changed them
   * too (#185) — releasing one would silently revert upstream's change, so
   * the release guard refuses them until resolved. Always [] for the in-place
   * host checkout (never caught up).
   */
  async conflicts(repo: ConnectedRepo): Promise<string[]> {
    if (this.isHostRepo(repo.fullName)) return [];
    return this.readConflicts(this.dir(repo));
  }

  /**
   * Resolve a conflict for the default branch: the file gets origin's version
   * (or goes, when origin deleted it) in index and working tree and leaves the
   * conflict list. Only this file — every other unreleased edit stays. Its
   * release list goes too: the file now builds on main, not on an older
   * release that may still merge. The caller drops the file's Yjs lineage.
   */
  async takeUpstream(repo: ConnectedRepo, path: string): Promise<void> {
    if (this.isHostRepo(repo.fullName)) {
      throw new Error(`refusing to rewrite the in-place host checkout ${repo.fullName}`);
    }
    const dir = this.dir(repo);
    await this.asked(`taking ${repo.defaultBranch}'s version of ${path}`, () =>
      this.serial(repo, async () => {
        const ref = `origin/${repo.defaultBranch}`;
        if ((await this.treeEntries(dir, ref, [path])).has(path)) {
          await runGit(["-C", dir, "checkout", ref, "--", path]);
        } else {
          // its entry alone: a path is no pathspec here (main may have a folder of that name)
          await this.removeEntries(dir, [path]);
          await rm(join(dir, path), { force: true });
        }
        await this.writeConflicts(
          dir,
          (await this.readConflicts(dir)).filter((p) => p !== path),
        );
        const released = await this.readReleased(dir);
        if (released.delete(path)) await this.writeReleased(dir, released);
        const pending = await this.readPending(dir);
        if (pending.delete(path)) await this.writePending(dir, pending);
      }),
    );
  }

  /** resolve a conflict for the workspace: the flag goes, the local version
   *  stays — the next release deliberately replaces upstream's change */
  async keepWorkspace(repo: ConnectedRepo, path: string): Promise<void> {
    const dir = this.dir(repo);
    await this.asked(`keeping this version of ${path}`, () =>
      this.serial(repo, async () => {
        await this.writeConflicts(
          dir,
          (await this.readConflicts(dir)).filter((p) => p !== path),
        );
      }),
    );
  }

  /**
   * Mark what a release shipped (#185): the released blobs become the index
   * entries — the base further live edits build on. Once the PR merges, the
   * catch-up finds index == upstream and keeps the working tree: the release
   * is no longer a change, edits made since stay one. A path missing from the
   * release commit (a shipped deletion) loses its entry. Each blob also joins
   * the file's release list, because releasing the file again moves the index
   * on while this PR may still merge first. Never the in-place host checkout
   * (that index is the operator's).
   */
  async markReleased(repo: ConnectedRepo, commit: string, paths: string[], request?: ReleaseRequest): Promise<void> {
    if (this.isHostRepo(repo.fullName)) return;
    const dir = this.dir(repo);
    await this.serial(repo, async () => {
      const shipped = await this.treeEntries(dir, commit, paths);
      const entries = paths.map((path) => ({ path, entry: shipped.get(path) ?? null }));
      const released = await this.readReleased(dir);
      for (const { path, entry } of entries) {
        const list = released.get(path) ?? [];
        const blob = entry?.blob ?? null;
        if (list.at(-1) !== blob) released.set(path, [...list, blob]);
      }
      await this.writeReleased(dir, released);
      if (request) {
        // the request each file is in review with: drained along with the release list
        const requests = this.liveRequests(await this.readRequests(dir), released);
        for (const { path, entry } of entries) {
          const blob = entry?.blob ?? null;
          requests.set(path, [...(requests.get(path) ?? []), { ...request, blob }]);
        }
        await this.writeRequests(dir, requests);
      }
      await this.setIndex(dir, entries);
    });
  }

  /**
   * The open releases of the repository's changed files: per file, the requests this
   * host opened for it whose release has not reached the default branch yet, newest
   * first, each saying whether the file changed again since. A request that was closed
   * on the git host without a merge stays on record here until the catch-up drains it
   * (main changes the file) or "Load latest" resets it: the caller asks the git host
   * whether a request is still open (overview.ts). Empty for the in-place host checkout.
   */
  async openReleases(repo: ConnectedRepo): Promise<Map<string, OpenRelease[]>> {
    const out = new Map<string, OpenRelease[]>();
    if (this.isHostRepo(repo.fullName)) return out;
    const dir = this.dir(repo);
    const requests = this.liveRequests(await this.readRequests(dir), await this.readReleased(dir));
    if (requests.size === 0) return out;
    const tree = await this.hashTree(dir, [...requests.keys()]);
    for (const [path, list] of requests) {
      const now = tree.get(path) ?? null;
      out.set(path, list.map(({ blob, ...request }) => ({ ...request, edited: blob !== now })).reverse());
    }
    return out;
  }

  /** the requests whose blob is still on its file's release list */
  private liveRequests(requests: RequestLists, released: ReleasedLists): RequestLists {
    const out: RequestLists = new Map();
    for (const [path, list] of requests) {
      const open = released.get(path) ?? [];
      const kept = list.filter((r) => open.includes(r.blob));
      if (kept.length > 0) out.set(path, kept);
    }
    return out;
  }

  private async readRequests(dir: string): Promise<RequestLists> {
    const parsed = await this.readState(dir, REQUESTS_FILE);
    const out: RequestLists = new Map();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [path, list] of Object.entries(parsed)) {
      if (!Array.isArray(list)) continue;
      out.set(
        path,
        list.filter(
          (r): r is ReleaseRequest & { blob: string | null } =>
            typeof r === "object" &&
            r !== null &&
            typeof r.url === "string" &&
            typeof r.number === "number" &&
            typeof r.branch === "string" &&
            (r.blob === null || typeof r.blob === "string"),
        ),
      );
    }
    return out;
  }

  private async writeRequests(dir: string, requests: RequestLists): Promise<void> {
    const sorted = [...requests].filter(([, list]) => list.length > 0).sort(([a], [b]) => a.localeCompare(b));
    await this.writeState(dir, REQUESTS_FILE, sorted.length > 0 ? Object.fromEntries(sorted) : undefined);
  }

  /**
   * What a take-in of main's newer version of `path` merges (review M68, a file main
   * changed while it was open): the text the working tree held when main's version went
   * into the index (`base`), main's version (`main`, null: main deleted it) and its blob.
   * Undefined when the file does not wait (any more), or is no regular file on main.
   */
  async upstreamVersions(
    repo: ConnectedRepo,
    path: string,
  ): Promise<{ base: string | null; main: string | null; mainBlob: string | null } | undefined> {
    if (this.isHostRepo(repo.fullName)) return undefined;
    const dir = this.dir(repo);
    return this.serial(repo, async () => {
      const pending = await this.readPending(dir);
      if (!pending.has(path)) return undefined;
      const baseBlob = pending.get(path) ?? null;
      const main = (await this.indexEntries(dir, [path])).get(path);
      if (main && main.mode !== "100644" && main.mode !== "100755") return undefined;
      const read = async (blob: string | null): Promise<string | null> =>
        blob === null ? null : (await runGit(["-C", dir, "cat-file", "blob", blob], { maxBuffer: GIT_OUT_MAX })).stdout;
      return { base: await read(baseBlob), main: await read(main?.blob ?? null), mainBlob: main?.blob ?? null };
    });
  }

  /**
   * Main's newer version of `path` is in its live document now, merged with the edits
   * made there (application/upstream.ts), and the document's store wrote it to the
   * working tree: the file waits no more. Its working tree builds on main's version
   * from now on, so it is no conflict when its room closes. Nothing happens where main
   * moved on meanwhile (the index holds another version than `mainBlob`): the next
   * catch-up decides on that one. Answers whether the file was taken off the list.
   */
  async upstreamTaken(repo: ConnectedRepo, path: string, mainBlob: string | null): Promise<boolean> {
    if (this.isHostRepo(repo.fullName)) return false;
    const dir = this.dir(repo);
    return this.serial(repo, async () => {
      const pending = await this.readPending(dir);
      if (!pending.has(path)) return false;
      const main = (await this.indexEntries(dir, [path])).get(path)?.blob ?? null;
      if (main !== mainBlob) return false;
      pending.delete(path);
      await this.writePending(dir, pending);
      this.hooks.onWaiting?.(repo, [...pending.keys()].sort());
      return true;
    });
  }

  /**
   * Files under `pathspec` in which the working tree differs from
   * origin/<defaultBranch> — the overview's "dirty" signal. `git diff` only
   * sees TRACKED files, so untracked ones (a live-created process that never
   * released) are collected separately — the same idiom resetToDefault uses;
   * without it a brand-new .bpmn would show as clean. Runs in the checkout
   * root (paths come back repo-root-relative, matching room names).
   * Errors (no git, no origin — e.g. the in-place host checkout) yield []
   * silently: "not dirty" is the honest answer with nothing to diff against.
   */
  async changedPaths(repo: ConnectedRepo, pathspec: string): Promise<string[]> {
    try {
      const dir = this.dir(repo);
      // quotepath off: git would C-quote non-ASCII names ("\303\244…"), which
      // must never leak into wire paths / room-name comparisons
      const { stdout: diff } = await runGit(
        [
          "-C",
          dir,
          "-c",
          "core.quotepath=false",
          "diff",
          "--name-only",
          `origin/${repo.defaultBranch}`,
          "--",
          pathspec,
          // the pathspec can be the WHOLE processes root since the one-call dirty
          // aggregation (#95) — the default 1 MiB execFile buffer silently turned
          // >1 MiB of untracked/diff output into "everything clean" (the catch
          // maps errors to []), which skipped the destructive-sync confirmation
        ],
        { maxBuffer: GIT_OUT_MAX },
      );
      const { stdout: untracked } = await runGit(
        ["-C", dir, "-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard", "--", pathspec],
        { maxBuffer: GIT_OUT_MAX },
      );
      // a file waiting for its editors to take main's version is no change of anyone's
      const waiting = await this.untouchedPending(dir);
      const paths = new Set(
        `${diff}\n${untracked}`
          .split("\n")
          .map((l) => l.trim())
          // a write's temp file (a crash's leftover, or one being written) is no change
          .filter((p) => p && !isReplaceTemp(p) && !waiting.has(p)),
      );
      return [...paths];
    } catch {
      /* no git/origin — leave clean */
      return [];
    }
  }

  /**
   * changedPaths with a status per file — the release dialog's file list,
   * confined to `pathspec` (the designiq.yml content scope: the release surface
   * must never expose checkout files outside it, e.g. the in-place host
   * checkout's server sources). `--no-renames` keeps a rename visible as
   * delete + add (the release stages per file, so that is exactly how it
   * would ship). Same untracked idiom and same silent-[] error contract as
   * changedPaths. An added file a platform rename/move produced names its
   * deleted origin (`renamedFrom`, #208) — the release ships the pair whole.
   */
  async changedFiles(
    repo: ConnectedRepo,
    pathspec: string,
  ): Promise<Array<{ path: string; status: "modified" | "added" | "deleted"; renamedFrom?: string }>> {
    try {
      const dir = this.dir(repo);
      const { stdout: diff } = await runGit(
        [
          "-C",
          dir,
          "-c",
          "core.quotepath=false",
          "diff",
          "--name-status",
          "--no-renames",
          `origin/${repo.defaultBranch}`,
          "--",
          pathspec,
        ],
        { maxBuffer: GIT_OUT_MAX },
      );
      const { stdout: untracked } = await runGit(
        ["-C", dir, "-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard", "--", pathspec],
        { maxBuffer: GIT_OUT_MAX },
      );
      const out = new Map<string, "modified" | "added" | "deleted">();
      // a file waiting for its editors to take main's version (review M68) is no
      // change of anyone's: releasing it would undo main's (the release refuses it)
      const waiting = await this.untouchedPending(dir);
      for (const line of diff.split("\n")) {
        const [status, path] = line.split("\t").map((c) => c.trim());
        if (!status || !path || isReplaceTemp(path) || waiting.has(path)) continue;
        out.set(path, status.startsWith("D") ? "deleted" : status.startsWith("A") ? "added" : "modified");
      }
      for (const line of untracked.split("\n")) {
        const path = line.trim();
        // a write's temp file (a crash's leftover, or one being written) is
        // nothing to release; nor is a waiting file main deleted (untracked now, the
        // editor's version until nobody has it open)
        if (path && !isReplaceTemp(path) && !waiting.has(path)) out.set(path, "added");
      }
      // a platform rename/move names the file an added path came from — only
      // while BOTH halves are still changes (a released or undone half ends it)
      const renamedFrom = new Map(
        (await this.readRenames(dir))
          .filter((r) => out.get(r.to) === "added" && out.get(r.from) === "deleted")
          .map((r) => [r.to, r.from]),
      );
      return [...out]
        .map(([path, status]) => {
          const from = renamedFrom.get(path);
          return from ? { path, status, renamedFrom: from } : { path, status };
        })
        .sort((a, b) => a.path.localeCompare(b.path));
    } catch {
      /* no git/origin — leave clean */
      return [];
    }
  }

  /**
   * Remember renames and moves the platform made (#208), so the release pairs
   * their delete + add halves (changedFiles → renamedFrom) and git records a
   * rename. Chains collapse (a → b, then b → c is a → c), a rename back to
   * the original drops the pair, and a pair whose new file is gone is pruned.
   * So is a pair whose old path the default branch no longer has (released
   * and merged, or never released): it pairs nothing any more, and a later
   * rename must not chain onto it — a → b merged, then b → c would record
   * a → c, and b → c would ship as two unrelated halves.
   */
  async recordRenames(repo: ConnectedRepo, pairs: Array<{ from: string; to: string }>): Promise<void> {
    if (pairs.length === 0) return;
    const dir = this.dir(repo);
    await this.serial(repo, async () => {
      const recorded = await this.readRenames(dir);
      const origins = recorded.map((r) => r.from);
      const gone = await this.absentOnDefault(repo, dir, origins);
      const journal = recorded.filter((r) => !gone.has(r.from));
      for (const { from, to } of pairs) {
        const chained = journal.find((r) => r.to === from);
        if (chained) chained.to = to;
        else journal.push({ from, to });
      }
      const open = journal.filter((r) => r.from !== r.to && existsSync(join(dir, r.to)));
      await this.writeState(dir, RENAMES_FILE, open.length > 0 ? open : undefined, await this.gitDir(dir));
    });
  }

  /** the platform's renames/moves (#208) — what a reset (load latest from
   *  main) may undo; [] for a checkout without the journal. A pair released
   *  since may still be listed (pruned on the next recordRenames): check it
   *  against what the reset actually changed */
  async renames(repo: ConnectedRepo): Promise<Array<{ from: string; to: string }>> {
    return this.readRenames(this.dir(repo));
  }

  /** those of `paths` origin/<defaultBranch> does not have — empty when git
   *  cannot tell (no origin yet): best effort, like the journal itself */
  private async absentOnDefault(repo: ConnectedRepo, dir: string, paths: string[]): Promise<Set<string>> {
    if (paths.length === 0) return new Set();
    try {
      const { stdout } = await runGit(
        ["-C", dir, "ls-tree", "-z", "--name-only", `origin/${repo.defaultBranch}`, "--", ...paths],
        { maxBuffer: GIT_OUT_MAX },
      );
      const present = new Set(stdout.split("\0").filter(Boolean));
      return new Set(paths.filter((p) => !present.has(p)));
    } catch {
      return new Set();
    }
  }

  /** never throws — a lost journal only costs the pairing, never the changes list */
  private async readRenames(dir: string): Promise<Array<{ from: string; to: string }>> {
    let parsed: unknown;
    try {
      parsed = await this.readState(dir, RENAMES_FILE, await this.gitDir(dir));
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is { from: string; to: string } =>
        typeof r === "object" && r !== null && typeof r.from === "string" && typeof r.to === "string",
    );
  }

  /** the checkout's git directory — `.git` itself, or wherever a `.git` FILE
   *  points (the in-place host checkout may be a linked worktree) */
  private async gitDir(dir: string): Promise<string> {
    const dotGit = join(dir, ".git");
    if (lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() !== true) return dotGit;
    const { stdout } = await runGit(["-C", dir, "rev-parse", "--absolute-git-dir"]);
    return stdout.trim();
  }

  /**
   * Hard-reset the workspace onto origin/<defaultBranch> — "load the latest
   * state from main", DISCARDING every uncommitted live edit (the opposite of
   * reconcile, which never touches one), release marks and conflicts included.
   * Fetches first, records the
   * paths the reset will overwrite or remove (tracked diffs vs origin PLUS
   * untracked files git clean will delete) so their Yjs lineage can be dropped,
   * then `reset --hard` + `clean -fd`. Returns those repo-root-relative paths.
   * A room a fresh clone's restore could not put back yet was never an edit of
   * this tree, so nobody chose to discard it: it stays the restore's, tried
   * again right after the reset (retryRestore).
   *
   * REFUSES the in-place host checkout: a `reset --hard` there would wipe the
   * operator's own working tree (the whole monorepo, not just models). Only
   * cloned workspaces under <dataDir>/workspaces are reset-safe — the caller
   * (application/sync.ts) already rejects the host repo with a 422, this is the
   * defense-in-depth backstop.
   */
  async resetToDefault(
    repo: ConnectedRepo,
    opts: {
      /** the snapshot the person was shown and confirmed (discardPreview's token); another
       *  one now → ChangesMovedError */
      token?: string;
      /** who asked, for the kept state's message */
      by?: string;
      /** run in the repository's chain after the fetch, right before the reset: a
       *  throw refuses it (a room opened while main was fetched, review L20) */
      check?: () => void;
    } = {},
  ): Promise<{ changed: string[]; kept?: string }> {
    if (this.isHostRepo(repo.fullName)) {
      throw new Error(`refusing to hard-reset the in-place host checkout ${repo.fullName}`);
    }
    return this.asked("loading the latest state", () => this.serial(repo, () => this.hardReset(repo, opts)));
  }

  /** what resetToDefault would discard now: the unreleased changes, no fetch (what main
   *  brings is no loss), with the snapshot that holds them */
  async discardPreview(repo: ConnectedRepo): Promise<DiscardPreview> {
    if (this.isHostRepo(repo.fullName)) return { discard: [], token: "" };
    return this.asked("listing what loading the latest state would discard", () =>
      this.serial(repo, async () => {
        const dir = this.dir(repo);
        const discard = [...(await this.unreleased(repo, dir))].sort();
        return { discard, token: await this.withSnapshot(dir, async (tree) => tree) };
      }),
    );
  }

  /**
   * Run an operation a person asked for ("Load latest", what it would discard, a
   * conflict's resolution): a git step of it that fails answers in words a person can
   * read, never with git's command line and the checkout's path in it (review L40,
   * M69). A lock another git holds in the checkout (one killed while the host ran on
   * left it, and the next catch-up removes it once it is STALE_LOCK_MS old) answers
   * 503 with when to try again; any other git failure names git's reason.
   */
  private async asked<T>(what: string, op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith("Command failed: git ")) throw e;
      console.log(`${what} failed: ${scrub(describeError(e))}`);
      if (gitLocked(e)) {
        throw new AppError(
          "workspace/busy",
          `Another git operation of this workspace did not finish, so ${what} did not start. It clears by itself ` +
            `within ${STALE_LOCK_MS / 60_000} minutes: try again then.`,
          { status: 503, expose: true, cause: e },
        );
      }
      throw new AppError("workspace/git-failed", `${what} failed: ${gitReason(e)}`, {
        status: 500,
        expose: true,
        cause: e,
      });
    }
  }

  private async hardReset(
    repo: ConnectedRepo,
    opts: { token?: string; by?: string; check?: () => void },
  ): Promise<{ changed: string[]; kept?: string }> {
    const dir = this.dir(repo);
    const token = await this.registry.tokenFor(repo);
    await this.healGitState(repo, dir);
    // held in serial(): every room open of the repository waits behind it, so a remote
    // that does not answer within the catch-up's minute fails the reset, readably
    try {
      await this.fetchDefault(repo, dir, token);
    } catch (e) {
      throw new AppError(
        "sync/fetch-failed",
        `the latest state of ${repo.defaultBranch} could not be fetched (${gitReason(e)}), so nothing was ` +
          "discarded. Try again in a moment.",
        { status: 502, expose: true, cause: e },
      );
    }
    // the fetch took a while: whoever opened a model of the repository meanwhile
    // refuses the reset here, where nothing else can open one before it is done
    opts.check?.();
    // what the reset rewrites (main's changes too): their lineages take the files in
    const affected = await this.discardable(repo, dir);
    const unreleased = await this.unreleased(repo, dir);
    // the person confirmed what they saw: a change made since (a colleague's edit, an
    // agent's save, to a listed file too) is not theirs to discard unseen (review H5).
    // What the reset discards stays reachable: the whole tree, untracked files
    // included, as a commit under refs/designiq/discarded/, or nothing is discarded
    const kept = await this.withSnapshot(dir, async (tree) => {
      if (opts.token !== undefined && tree !== opts.token) throw new ChangesMovedError([...unreleased].sort());
      return unreleased.size > 0 ? this.keepDiscarded(dir, tree, opts.by) : undefined;
    });
    await runGit(["-C", dir, "reset", "--hard", `origin/${repo.defaultBranch}`]);
    // from here on the files are main's: a step that fails now must not read as a
    // reset that did not happen, or the callers' lineages would not follow the files
    // (ResetIncompleteError). A second "Load latest" finishes what is left
    try {
      await runGit(["-C", dir, "clean", "-fd"]);
      // nothing unreleased is left to conflict, and an open release that merges
      // later is plain upstream work for the reset tree (the catch-up takes it)
      await this.writeConflicts(dir, []);
      await this.writeReleased(dir, new Map());
      await this.writePending(dir, new Map());
      await this.writeState(dir, RENAMES_FILE, undefined);
      // a deletion the reset undid closes no todos: they stay open (review L15)
      await this.writeState(dir, TODO_CLOSES_FILE, undefined);
    } catch (e) {
      throw new ResetIncompleteError([...affected], kept, gitReason(e));
    } finally {
      // the tree now matches the ref we just fetched: keep provision()'s 60s
      // throttle honest so it doesn't immediately re-fetch/reconcile behind us
      this.fetchedNow(repo);
    }
    // the fetch may have let in a room a restore could not put back yet: it goes
    // back now, flagged, before anything reads the reset tree
    await this.retryRestore(repo, dir);
    return { changed: [...affected], ...(kept ? { kept } : {}) };
  }

  /**
   * `use` the working tree as it stands, untracked files too, written as a git tree
   * through a temporary index (seeded from the real one, so tracked files an ignore
   * rule matches stay in, and unchanged files are not hashed again): the real index
   * and the tree stay untouched. The tree id fingerprints every byte a reset would
   * discard. The index has a name of its own per call: a lock a killed host left
   * behind (it runs as PID 1 every time) never blocks the next one.
   */
  private async withSnapshot<T>(dir: string, use: (tree: string) => Promise<T>): Promise<T> {
    const gitDir = await this.gitDir(dir);
    const index = join(gitDir, `designiq-snapshot-${randomUUID()}.index`);
    const env = { ...gitEnv(undefined), GIT_INDEX_FILE: index };
    try {
      if (existsSync(join(gitDir, "index"))) await copyFile(join(gitDir, "index"), index);
      await runGit(["-C", dir, "add", "-A"], { env, maxBuffer: GIT_OUT_MAX });
      const tree = (await runGit(["-C", dir, "write-tree"], { env })).stdout.trim();
      return await use(tree);
    } catch (e) {
      if (e instanceof ChangesMovedError || e instanceof NotKeptError) throw e;
      throw new NotKeptError(scrub((e as Error).message).split("\n")[0] ?? "git failed");
    } finally {
      await rm(index, { force: true });
      await rm(`${index}.lock`, { force: true });
    }
  }

  /** the snapshot `tree` as a commit on HEAD under refs/designiq/discarded/<time> */
  private async keepDiscarded(dir: string, tree: string, by: string | undefined): Promise<string> {
    const env = {
      ...gitEnv(undefined),
      GIT_AUTHOR_NAME: "designIQ",
      GIT_AUTHOR_EMAIL: "designiq@localhost",
      GIT_COMMITTER_NAME: "designIQ",
      GIT_COMMITTER_EMAIL: "designiq@localhost",
    };
    const message = `kept before "Load latest"${by ? ` by @${by}` : ""}`;
    const commit = (await runGit(["-C", dir, "commit-tree", tree, "-p", "HEAD", "-m", message], { env })).stdout.trim();
    const ref = `refs/designiq/discarded/${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    await runGit(["-C", dir, "update-ref", ref, commit]);
    return ref;
  }

  /** the paths of a NUL-separated git listing (-z: no quoting of unusual names); a
   *  crash's leftover temp file (@designiq/content-core/replace) is no model and never listed */
  private async paths(dir: string, args: string[]): Promise<string[]> {
    const { stdout } = await runGit(["-C", dir, ...args], { maxBuffer: GIT_OUT_MAX });
    return stdout.split("\0").filter((p) => p !== "" && !isReplaceTemp(p));
  }

  /** what a reset rewrites or removes: tracked files that differ from origin (main's
   *  changes and the unreleased ones) and untracked ones */
  private async discardable(repo: ConnectedRepo, dir: string): Promise<Set<string>> {
    // a room a restore could not put back yet is no edit of this tree: the reset
    // never saw it, so its lineage is not the caller's to follow to main's file
    const waiting = await this.pendingPaths(repo, dir);
    return new Set(
      [
        ...(await this.paths(dir, ["diff", "--name-only", "-z", `origin/${repo.defaultBranch}`])),
        ...(await this.paths(dir, ["ls-files", "--others", "--exclude-standard", "-z"])),
      ].filter((p) => !waiting.has(p)),
    );
  }

  /** what a reset loses: changes against HEAD, untracked files, and files of commits
   *  here that origin does not have (none, unless something committed in the checkout) */
  private async unreleased(repo: ConnectedRepo, dir: string): Promise<Set<string>> {
    const local = await this.paths(dir, ["diff", "--name-only", "-z", `origin/${repo.defaultBranch}...HEAD`]).catch(
      () => [] as string[],
    );
    // a file waiting for its editors holds main's older version, nobody's change
    const waiting = await this.untouchedPending(dir);
    return new Set(
      [
        ...(await this.paths(dir, ["diff", "--name-only", "-z", "HEAD"])),
        ...(await this.paths(dir, ["ls-files", "--others", "--exclude-standard", "-z"])),
        ...local,
      ].filter((p) => !waiting.has(p)),
    );
  }

  /**
   * Commit history of ONE content file on the default branch, newest first.
   * Prefers origin/<defaultBranch> (the released truth release/dirty diff
   * against — local HEAD may carry unmerged release commits); the in-place
   * host checkout may have no origin, so fall back to the local branch, then
   * HEAD. Runs in the checkout root — the path is repo-root-relative (= the
   * room path). Deliberately NO --follow: it would list pre-rename commits
   * whose content fileAtCommit(currentPath) can never fetch — every row the
   * panel shows must be comparable/restorable, so a rename honestly cuts the
   * visible history instead of offering dead actions. Errors (no git, no
   * commits yet) yield []: an empty history, not a 500.
   */
  async fileHistory(repo: ConnectedRepo, path: string, limit: number): Promise<FileCommitWire[]> {
    await this.freshenHostRepo(repo);
    const dir = this.dir(repo);
    try {
      const ref = await this.historyRef(repo, dir);
      const { stdout } = await runGit(
        ["-C", dir, "log", `--max-count=${limit}`, `--format=${FILE_LOG_FORMAT}`, ref, "--", path],
        { maxBuffer: GIT_OUT_MAX },
      );
      return parseFileLog(stdout);
    } catch (e) {
      console.log(`history ${repo.fullName}/${path}: ${scrub((e as Error).message).split("\n")[0]}`);
      return [];
    }
  }

  /**
   * ensure() never fetches the in-place host checkout, so its origin/<branch>
   * would stay frozen at deploy time and the history panel would never see a
   * merged release. Refresh the REF here (same 60s throttle) — a fetch only
   * moves remote-tracking refs, it never touches the operator's working tree.
   * Failures (no remote, no credentials) are throttled too, then served from
   * the last known ref — historyRef falls back to the local branch anyway.
   */
  private async freshenHostRepo(repo: ConnectedRepo): Promise<void> {
    if (!this.isHostRepo(repo.fullName)) return; // clones are fetched by ensure()
    if (this.fetchedLately(repo)) return;
    this.fetchedNow(repo);
    try {
      const token = await this.registry.tokenFor(repo);
      await runGit(["-C", this.checkoutDir(repo), "fetch", "origin", repo.defaultBranch], { env: gitEnv(token) });
      await this.noteDefaultBranch(repo, this.checkoutDir(repo));
    } catch (e) {
      console.log(`history fetch ${repo.fullName}: ${scrub(describeError(e))}`);
    }
  }

  /**
   * Content of ONE file at a commit — `git show <sha>:./<path>` in the
   * checkout root (`./` pins the blob path as cwd-relative). null when the
   * commit is unknown or the file does not exist at it.
   */
  async fileAtCommit(repo: ConnectedRepo, path: string, sha: string): Promise<string | null> {
    try {
      const { stdout } = await runGit(["-C", this.dir(repo), "show", `${sha}:./${path}`], {
        maxBuffer: GIT_OUT_MAX,
      });
      return stdout;
    } catch {
      return null;
    }
  }

  /** best available "default branch" ref: fetched origin, local branch, HEAD */
  private async historyRef(repo: ConnectedRepo, dir: string): Promise<string> {
    for (const ref of [`origin/${repo.defaultBranch}`, repo.defaultBranch]) {
      try {
        await runGit(["-C", dir, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
        return ref;
      } catch {
        /* not present — try the next */
      }
    }
    return "HEAD";
  }
}
