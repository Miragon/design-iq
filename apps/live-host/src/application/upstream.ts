/**
 * The default branch's newer version of a file open in a live session (review M68,
 * acceptance): a commit made in the git host while the file was open waits until
 * nobody has it open, since the editors' write-through would put the room's version
 * right back. The room is told (UpstreamNotice, server.ts), and a person in it can
 * take the change in now: main's change goes into the live document, merged line by
 * line with the edits made there since (content.ts mergeChangeLive), the room's store
 * writes it to the file, and the file waits no more (WorkspaceManager.upstreamTaken).
 * Where those edits changed the same lines it keeps waiting: once nobody has the file
 * open it becomes a conflict the release dialog resolves, as before.
 *
 * A board (a structured room) takes main's version once nobody has it open: its
 * elements merge in their own lane, not line by line. Pure orchestration over injected
 * surfaces: git stays behind the workspace manager, the live document behind content.ts.
 */
import type { TakeUpstreamResult } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";
import { docCodecForPath } from "@designiq/notations/codecs";

import type { ConnectedRepo } from "../repos/registry.ts";
import { type ContentDeps, mergeChangeLive } from "./content.ts";

export interface UpstreamDeps extends ContentDeps {
  workspaces: ContentDeps["workspaces"] & {
    upstreamVersions(
      repo: ConnectedRepo,
      path: string,
    ): Promise<{ base: string | null; main: string | null; mainBlob: string | null } | undefined>;
    upstreamTaken(repo: ConnectedRepo, path: string, mainBlob: string | null): Promise<boolean>;
  };
}

export async function takeUpstream(opts: UpstreamDeps, repo: ConnectedRepo, path: string): Promise<TakeUpstreamResult> {
  await opts.workspaces.ensure(repo);
  const versions = await opts.workspaces.upstreamVersions(repo, path);
  if (!versions) {
    throw new AppError("upstream/not-waiting", `${path} has no newer version of ${repo.defaultBranch} waiting`, {
      status: 404,
      expose: true,
    });
  }
  if ((opts.docCodec ?? docCodecForPath)(path)) {
    throw new AppError(
      "upstream/structured",
      `a board takes ${repo.defaultBranch}'s version once nobody has it open: close it, and ask the others to`,
      { status: 409, expose: true },
    );
  }
  if (versions.base === null || versions.main === null) {
    throw new AppError(
      "upstream/added-or-deleted",
      `${repo.defaultBranch} ${versions.main === null ? "deleted" : "added"} ${path} while it was open here: that ` +
        "is taken in once nobody has it open",
      { status: 409, expose: true },
    );
  }
  const outcome = await mergeChangeLive(opts, repo, path, versions.base, versions.main);
  if (!outcome.ok) {
    throw new AppError(
      "upstream/conflict",
      `edits made here change the same lines as ${repo.defaultBranch}'s newer version of ${path}, so it was not ` +
        "taken in. It waits until nobody has the file open; then the release dialog asks which version to keep.",
      { status: 409, expose: true },
    );
  }
  await opts.workspaces.upstreamTaken(repo, path, versions.mainBlob);
  console.log(`upstream ${repo.fullName}: ${repo.defaultBranch}'s version of ${path} taken into its open room`);
  return { path, merged: outcome.previous !== versions.base };
}
