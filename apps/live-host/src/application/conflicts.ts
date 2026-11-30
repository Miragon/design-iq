/**
 * Resolve a catch-up conflict (#185): a file the default branch changed while
 * the shared workspace held unreleased edits of it on an older base. The
 * catch-up kept the local version and flagged the file; the release guard
 * refuses it until someone decides:
 *
 *   keep "main"       the file takes the default branch's version — ONLY this
 *                     file, every other unreleased edit stays. Refused while
 *                     a person may have the file open (the editor's
 *                     write-through would put the old state right back), the
 *                     same gate the full reset has; a loaded room nobody is in
 *                     (a board's preview, a room kept loaded while its store
 *                     fails) is retired first, as the reset retires it, and
 *                     what it held goes into its lineage (sync.ts keepRetired).
 *   keep "workspace"  the local version stays and the flag goes — the next
 *                     release deliberately replaces upstream's change.
 *
 * Only flagged paths are accepted: the list comes from git itself, so the
 * membership check doubles as the path-safety gate. Pure orchestration over
 * injected surfaces (git stays behind WorkspaceManager, lineage behind
 * dropLineage) — ApiOptions structurally satisfies ConflictDeps.
 */
import { roomName } from "@designiq/contracts/live";
import type { ResolveConflictBody, ResolveConflictResult } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";

import type { ConnectedRepo } from "../repos/registry.ts";
import type { PreviewRooms } from "./scaffold.ts";
import { keepRetired } from "./sync.ts";

export interface ConflictDeps {
  workspaces: {
    /** provision the checkout (the conflict list lives inside it) */
    ensure(repo: ConnectedRepo): Promise<string>;
    /** the flagged paths */
    conflicts(repo: ConnectedRepo): Promise<string[]>;
    /** give one file the default branch's version and clear its flag */
    takeUpstream(repo: ConnectedRepo, path: string): Promise<void>;
    /** clear one file's flag, keeping the local version */
    keepWorkspace(repo: ConnectedRepo, path: string): Promise<void>;
  };
  /** repo-qualified document names of live rooms */
  liveDocs: () => string[];
  /** a loaded room nobody is in is retired instead of refusing "main". Absent:
   *  every loaded room refuses. `saveLineage`: what it held goes into its
   *  lineage first (sync.ts keepRetired) */
  previews?: Pick<PreviewRooms, "attended" | "retire" | "hold"> & Partial<Pick<PreviewRooms, "saveLineage">>;
  /** LIVE_MAX_DOC_BYTES: a retired room's state past it never goes into live.db */
  maxDocBytes?: number;
  /** the room's file was replaced by main's: its lineage takes it in at the next open */
  lineageFollowsFile: (repo: ConnectedRepo, path: string) => void;
}

export async function resolveConflict(
  opts: ConflictDeps,
  repo: ConnectedRepo,
  body: ResolveConflictBody,
): Promise<ResolveConflictResult> {
  await opts.workspaces.ensure(repo);
  if (!(await opts.workspaces.conflicts(repo)).includes(body.path)) {
    throw new AppError("conflict/not-found", `no conflict on ${body.path} in ${repo.fullName}`, {
      status: 404,
      expose: true,
    });
  }
  const room = roomName(repo.fullName, body.path);
  if (body.keep === "main") {
    const loaded = opts.liveDocs().includes(room);
    const previews = opts.previews;
    if (loaded && (!previews || previews.attended(room))) {
      throw new AppError(
        "conflict/live-session",
        `${body.path} is open in a live editing session — close it before taking ${repo.defaultBranch}'s version`,
        { status: 409, expose: true },
      );
    }
    // a loaded room nobody is in never writes its state back over main's
    // version, and its loads wait until the file is in place
    const release = loaded && previews ? previews.hold([room]) : undefined;
    try {
      if (release && previews) {
        const state = await previews.retire(room);
        console.log(
          `conflict ${repo.fullName}: retired ${room}, loaded with nobody in it, for ${repo.defaultBranch}'s version`,
        );
        // a "main" that fails loses nothing of it, one that goes through takes main's
        // file in on top of it: a board that held the room and rejoins brings none back
        keepRetired(opts, previews, room, state);
      }
      await opts.workspaces.takeUpstream(repo, body.path);
      opts.lineageFollowsFile(repo, body.path);
    } finally {
      release?.();
    }
  } else {
    await opts.workspaces.keepWorkspace(repo, body.path);
  }
  return { path: body.path, keep: body.keep };
}
