/**
 * Resolve a catch-up conflict (#185): a file the default branch changed while
 * the shared workspace held unreleased edits of it on an older base. The
 * catch-up kept the local version and flagged the file; the release guard
 * refuses it until someone decides:
 *
 *   keep "main"       the file takes the default branch's version — ONLY this
 *                     file, every other unreleased edit stays. Refused while
 *                     a colleague may have the file open (the editor's
 *                     write-through would put the old state right back), the
 *                     same gate the full reset has, naming who; a loaded room
 *                     nobody is in (a board's preview, a room kept loaded
 *                     while its store fails), and one only the person asking
 *                     has open (the editor they release from: they confirmed
 *                     the discard), is retired first, as the reset retires
 *                     it, and what it held goes into its lineage (sync.ts
 *                     keepRetired). Their editor opens the file anew.
 *   keep "workspace"  the local version stays and the flag goes — the next
 *                     release deliberately replaces upstream's change.
 *
 * Only flagged paths are accepted: the list comes from git itself, so the
 * membership check doubles as the path-safety gate. Pure orchestration over
 * injected surfaces (git stays behind WorkspaceManager, lineage behind
 * dropLineage) — ApiOptions structurally satisfies ConflictDeps.
 */
import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { roomName } from "@designiq/contracts/live";
import type { ConflictVersionsWire, ResolveConflictBody, ResolveConflictResult } from "@designiq/contracts/live-host";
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
  /** who has a loaded room open: the people (display names), and whether the person
   *  asking is the only one, per ws connection (room-presence.ts occupantsOf): a
   *  colleague whose presence lapsed while her editor stayed connected is still in it.
   *  Absent: nobody is named, and a person in it refuses */
  openBy?: (room: string) => { people: string[]; onlyCaller: boolean };
}

/** the most characters of a version GET …/conflicts hands out: far above any model, below a whole repository */
const VERSION_MAX = 4_000_000;

/**
 * The two versions of a file in conflict (GET …/conflicts?path=): the default
 * branch's and this workspace's, for the release dialog to show what differs
 * (acceptance: without it, the choice was between reverting main's change and
 * losing one's own, blind), and who has the file open. Only a flagged path is
 * read: the list comes from git, which doubles as the path-safety gate, and the
 * workspace's file only as a regular file.
 */
export async function conflictVersions(
  opts: Pick<ConflictDeps, "workspaces" | "openBy"> & {
    workspaces: { fileAtCommit(repo: ConnectedRepo, path: string, sha: string): Promise<string | null> };
  },
  repo: ConnectedRepo,
  path: string,
): Promise<ConflictVersionsWire> {
  const dir = await opts.workspaces.ensure(repo);
  if (!(await opts.workspaces.conflicts(repo)).includes(path)) {
    throw new AppError("conflict/not-found", `no conflict on ${path} in ${repo.fullName}`, {
      status: 404,
      expose: true,
    });
  }
  const clip = (text: string | null): string | null =>
    text !== null && text.length > VERSION_MAX ? text.slice(0, VERSION_MAX) : text;
  const file = join(dir, path);
  const workspace = lstatSync(file, { throwIfNoEntry: false })?.isFile()
    ? await readFile(file, "utf8").catch(() => null)
    : null;
  const main = await opts.workspaces.fileAtCommit(repo, path, `origin/${repo.defaultBranch}`);
  const open = opts.openBy?.(roomName(repo.fullName, path));
  return {
    path,
    main: clip(main),
    workspace: clip(workspace),
    openBy: open?.people ?? [],
    openOnlyByYou: open?.onlyCaller ?? false,
  };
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
    const attended = loaded && (!previews || previews.attended(room));
    const open = attended ? opts.openBy?.(room) : undefined;
    if (attended && (!previews || !open?.onlyCaller)) {
      const people = open?.people ?? [];
      throw new AppError(
        "conflict/live-session",
        `${body.path} is open in a live editing session${people.length > 0 ? ` (by ${people.join(", ")})` : ""}: ` +
          `${repo.defaultBranch}'s version can be taken once nobody else has it open`,
        { status: 409, expose: true, details: { people } },
      );
    }
    // a loaded room nobody is in never writes its state back over main's
    // version, and its loads wait until the file is in place; the editor of the
    // person asking, the only one in it, is closed with it (they confirmed the discard)
    const release = loaded && previews ? previews.hold([room]) : undefined;
    try {
      if (release && previews) {
        const state = await previews.retire(room);
        console.log(
          `conflict ${repo.fullName}: retired ${room}, ${attended ? "open only by the person taking it" : "loaded with nobody in it"}, ` +
            `for ${repo.defaultBranch}'s version`,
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
