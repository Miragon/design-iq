/**
 * A repository renamed, transferred or moved on its git host (review M9). The
 * registry knows it by the provider's rename-stable id (GitHub's repository id,
 * GitLab's project id) under a new full name; everything the host keeps under
 * the old name follows before the registry takes the new one: the checkout with
 * its unreleased files and its conflict and release lists, the rooms' lineages,
 * the activity, favorites, visits, access answers and unfinished todo jobs.
 * Before, the next sync connected the new name as a repository of its own, cloned
 * it fresh, and the old name's unreleased work was left where nobody saw it.
 *
 * While a room of the repository is loaded (an editor, a board's preview) the
 * move waits (RenameWaits): its document is named by the old name, and a store of
 * it would find no repository any more. The registry keeps the old name until
 * then and tries again. A name that carries another repository now has what the
 * host kept under it set aside the same way (setAside).
 */
import { roomPrefix } from "@designiq/contracts/live";

import type { ConnectedRepo } from "../repos/registry.ts";

export interface RepoRenameDeps {
  /** repo-qualified names of the loaded rooms */
  liveDocs: () => string[];
  workspaces: {
    renameCheckout(from: ConnectedRepo, to: string): Promise<"moved" | "none" | "occupied">;
  };
  /** move the repository's rows in live.db to the new name (adapters/sqlite/repo-rename.ts) */
  moveRows: (from: string, to: string) => { rooms: number; left: number };
  /** answers cached under the old name are no answers for the new one */
  forgetAccess?: () => void;
}

/** a room of the repository is loaded: the move waits until none is */
export class RenameWaits extends Error {
  constructor(from: string, to: string, open: number) {
    super(`${from} → ${to} waits until its ${open} open model(s) are closed`);
    this.name = "RenameWaits";
  }
}

export async function followRename(deps: RepoRenameDeps, from: ConnectedRepo, to: string): Promise<void> {
  const open = deps.liveDocs().filter((room) => room.startsWith(roomPrefix(from.fullName)));
  if (open.length > 0) throw new RenameWaits(from.fullName, to, open.length);
  const checkout = await deps.workspaces.renameCheckout(from, to);
  if (checkout === "occupied") {
    // a host that cloned the new name before it knew the rename: neither checkout
    // is the other's, so both stay, and so do the old name's lineages
    console.log(
      `WARN: ${from.fullName} was renamed to ${to}, which has a checkout already: the old checkout and its ` +
        "unreleased edits stay under the old name (listed at every boot); move them by hand",
    );
    deps.forgetAccess?.();
    return;
  }
  const rows = deps.moveRows(from.fullName, to);
  deps.forgetAccess?.();
  console.log(
    `${from.fullName} is ${to} now: ${checkout === "moved" ? "its checkout moved, " : ""}${rows.rooms} room(s) ` +
      `of unreleased edits followed${rows.left > 0 ? `, ${rows.left} stayed (the new name had them already)` : ""}`,
  );
}

/**
 * The name carries another repository on its git host now (review M9): the old one
 * was renamed away and a new one made under its name, or it was deleted and made
 * anew. What the host keeps under the name is the old repository's: its checkout
 * (with its unreleased work) and its rows move to `aside`, a name no repository has,
 * so the new repository is cloned fresh and its rooms start from its own files. The
 * boot reports `aside` like any repository that is no longer connected
 * (domain/orphaned-data.ts), and tools/forget-repo.ts removes it. Waits while a model
 * of it is open, as a rename does.
 */
export async function setAside(deps: RepoRenameDeps, old: ConnectedRepo, aside: string): Promise<void> {
  const open = deps.liveDocs().filter((room) => room.startsWith(roomPrefix(old.fullName)));
  if (open.length > 0) throw new RenameWaits(old.fullName, aside, open.length);
  const checkout = await deps.workspaces.renameCheckout(old, aside);
  if (checkout === "occupied") throw new Error(`${aside} has a checkout already`);
  const rows = deps.moveRows(old.fullName, aside);
  deps.forgetAccess?.();
  console.log(
    `${old.fullName}: ${checkout === "moved" ? "its checkout and " : ""}${rows.rooms} room(s) of the repository ` +
      `it named before are kept as ${aside}`,
  );
}
