/**
 * A repo cloned afresh while live.db holds lineages of it: a restore of live.db
 * without /data/workspaces, or a checkout an operator deleted. Each lineage whose
 * history holds edits (seed = 0) meets its file in the new tree:
 *
 *   - the file already holds its text: nothing to do
 *   - its text is a version the default branch had at that path while main still
 *     has a file there (released, or a file that was only opened or read: every
 *     store clears the seed flag, a REST or MCP read included): no unreleased
 *     edit. Main's file wins: the lineage takes it in at the next load
 *     (markFileAuthoritative). Written back, it would bring a merged change's
 *     older text back into the tree (review of T5, finding 2). Only the path's
 *     own history counts, not any blob of the clone: a duplicate of another
 *     model, an empty new one or a text only an unmerged release branch has is
 *     an unreleased edit. A deliberate unreleased revert to an older version
 *     reads the same way and is taken as one: telling the two apart needs the
 *     lost checkout's state, and the text stays in the file's history on main
 *   - else it is an unreleased edit: it goes onto the conflict list first, then
 *     into its file, since nobody can tell here whether main changed the same file
 *     meanwhile. The release refuses it until someone keeps main's version or the
 *     workspace's (review H11). So does a version of a file main has deleted or
 *     renamed since: a model someone re-created after main removed it reads the
 *     same as a stale one, and keeping main's version removes it again, where
 *     ending the lineage would delete the only copy. A model main never had at
 *     that path goes back unflagged: no change of main's can be lost there, and
 *     one main makes later meets it in the catch-up
 *
 * A room whose path the new tree has no file at, while main has a model of
 * the same notation and id (file stem) at another path, is told apart by its
 * text (review of #440, M11, and its review):
 *
 *   - a version main had at the room's path is released state main has moved
 *     since (a move keeps the id, and scaffold refuses an id the folder has, so
 *     a re-add cannot be deliberate): written back, the model would be in the
 *     tree twice. It is logged and left in live.db, and main's history holds it
 *   - any other text is an unreleased edit: of a model moved and edited in
 *     designIQ (the row moved with it, main still has the old path), of one
 *     main moved meanwhile, or a new model whose id main gained elsewhere. It
 *     goes back flagged, whether or not main ever had the path, so the release
 *     refuses it until someone decides, and both files show as duplicates
 *     (content/duplicate-id, the repository overview) until one of the two is
 *     renamed or removed. Left in live.db, the only copy would be out of reach
 *
 * A board compares in its codec's reading, as the write-through does (collab.ts
 * holdsDocument). Every room passes the gates of a room's load first. One that
 * belongs to another repository (a GitLab project nested under this one has
 * rooms under the same prefix) is logged and left in live.db for good. One the
 * new tree keeps out for now (no usable designiq.yml, outside its models folder,
 * a file or folder on its way that leads out through a symlink a commit brought:
 * @designiq/notations/content modelFileRefusal) is left in live.db and handed back with
 * the rooms that failed: the workspace manager tries them again after every
 * fetch and reset, before anything reads the new tree, so the commit that lets
 * one in finds it there, flagged, instead of a room's load resuming its lineage
 * as it is over main's newer file (finding 3 and its review).
 */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { replaceFile } from "@designiq/content-core/replace";
import { CONTENT_KEY, roomPrefix } from "@designiq/contracts/live";
import { readSnapshot } from "@designiq/live-client/structured";
import { byExtension, modelStem } from "@designiq/notations";
import type { DocCodec } from "@designiq/notations/codecs";
import { modelFileRefusal } from "@designiq/notations/content";
import { outsideModelsFolder } from "@designiq/notations/paths";
import * as Y from "yjs";

import type { LineageStore } from "../adapters/sqlite/lineage-store.ts";
import { describeError } from "../domain/error-detail.ts";
import { type ContentConfigLookup, type RegistryLookup, splitRoom } from "../domain/rooms.ts";
import { scanModels } from "../repos/content.ts";
import type { ConnectedRepo } from "../repos/registry.ts";
import type { FreshCheckout } from "../repos/workspaces.ts";
import { lineageFollowsFile } from "./lineage-follows-file.ts";

export interface RestoreDeps {
  lineage: Pick<LineageStore, "editedRooms" | "load" | "markFileAuthoritative" | "drop">;
  registry: RegistryLookup;
  /** the repo's content config (designiq.yml): only its models folder holds rooms */
  contentConfig: ContentConfigLookup;
  /** the STRUCTURED lane's codec per path (@designiq/notations/codecs docCodecForPath) */
  codecOf: (path: string) => DocCodec | undefined;
}

export interface RestoreOutcome {
  /** the paths whose unreleased edits went back into the tree */
  restored: string[];
  /** the rooms that failed or that the tree keeps out for now: tried again later */
  pending: string[];
}

/** a room the gates refuse for good: logged, left in live.db, never tried again */
class Refused extends Error {}

/** a room the new tree keeps out for now: left in live.db, tried again later */
class Blocked extends Error {}

export async function restoreUnreleased(
  deps: RestoreDeps,
  repo: ConnectedRepo,
  checkout: FreshCheckout,
): Promise<RestoreOutcome> {
  const { dir, retry } = checkout;
  const prefix = roomPrefix(repo.fullName);
  const rooms = deps.lineage.editedRooms(prefix).filter((room) => retry === undefined || retry.has(room));
  const outcome: RestoreOutcome = { restored: [], pending: [] };
  if (rooms.length === 0) return outcome;
  const modelsFolder = deps.contentConfig(dir)?.processes;
  // the models the tree has before anything is written back: main's, in a fresh clone
  const tree =
    modelsFolder === undefined ? undefined : await scanModels(dir, { models: modelsFolder, processes: modelsFolder });
  const listed = new Map<string, string>();
  for (const m of [...(tree?.models ?? []), ...(tree?.duplicates ?? [])]) listed.set(`${m.notation}/${m.id}`, m.path);
  const followFile = lineageFollowsFile(deps.lineage);
  const released: string[] = [];
  const flagged: string[] = [];
  /** restored paths whose id main has at another path: "path (main: other)" */
  const twins: string[] = [];
  /** reason → rooms the tree keeps out, named once: a retry stays quiet about them */
  const blocked = new Map<string, string[]>();
  for (const room of rooms) {
    try {
      const done = await restoreRoom(deps, repo, checkout, modelsFolder, listed, room);
      if (done.kind === "restored") {
        outcome.restored.push(done.path);
        if (done.flagged) flagged.push(done.path);
        if (done.twin !== undefined) twins.push(`${done.path} (main: ${done.twin})`);
      }
      if (done.kind === "released") {
        followFile(room, done.disk);
        released.push(done.path);
      }
    } catch (e) {
      if (e instanceof Refused) {
        console.log(`${room}: not restored into the fresh checkout, left in live.db: ${e.message}`);
      } else if (e instanceof Blocked) {
        outcome.pending.push(room);
        blocked.set(e.message, [...(blocked.get(e.message) ?? []), room]);
      } else {
        outcome.pending.push(room);
        console.log(`${room}: not restored into the fresh checkout yet, tried again later: ${describeError(e)}`);
      }
    }
  }
  for (const [reason, kept] of retry === undefined ? blocked : []) {
    console.log(
      `${repo.fullName}: fresh checkout, ${kept.join(", ")} not restored while ${reason}: ` +
        "left in live.db, tried again after every fetch",
    );
  }
  if (released.length > 0) {
    console.log(
      `${repo.fullName}: fresh checkout, live.db holds versions the default branch already has of ` +
        `${released.join(", ")}: main's file wins at the next open`,
    );
  }
  if (twins.length > 0) {
    console.log(
      `${repo.fullName}: fresh checkout, live.db holds unreleased edits of models main has under the same id at ` +
        `another path: ${twins.join(", ")}. Written back and flagged: both files are in the tree as duplicates ` +
        "until one of them is renamed or removed",
    );
  }
  const added = outcome.restored.filter((path) => !flagged.includes(path));
  if (flagged.length > 0) {
    console.log(
      `${repo.fullName}: fresh checkout, live.db holds unreleased edits of ${flagged.join(", ")}: written back, ` +
        "on the conflict list until someone keeps main's version or the workspace's",
    );
  }
  if (added.length > 0) {
    console.log(
      `${repo.fullName}: fresh checkout, live.db holds unreleased models the default branch never had: ` +
        `${added.join(", ")}, written back`,
    );
  }
  return outcome;
}

type RoomOutcome =
  | { kind: "kept" }
  | { kind: "released"; path: string; disk: string }
  | { kind: "restored"; path: string; flagged: boolean; twin?: string };

async function restoreRoom(
  deps: RestoreDeps,
  repo: ConnectedRepo,
  checkout: FreshCheckout,
  modelsFolder: string | undefined,
  /** notation/id → the path the tree has that model at, before any write */
  listed: ReadonlyMap<string, string>,
  room: string,
): Promise<RoomOutcome> {
  const { dir } = checkout;
  let path: string;
  try {
    const split = splitRoom(room, deps.registry);
    if (split.repo.fullName !== repo.fullName) throw new Refused(`it belongs to ${split.repo.fullName}`);
    path = split.path;
  } catch (e) {
    // a suspended installation passes again once it is resumed: tried again then
    if (e instanceof Refused || repo.suspended) throw e;
    throw new Refused((e as Error).message);
  }
  if (modelsFolder === undefined) throw new Blocked("the checkout has no usable designiq.yml");
  const disk = resolve(dir, path);
  if (outsideModelsFolder(dir, modelsFolder, disk) !== undefined) {
    throw new Blocked(`they lie outside the models folder (${modelsFolder})`);
  }
  const refusal = modelFileRefusal(disk, dir, modelsFolder);
  if (refusal !== undefined) throw new Blocked(`the path ${refusal}`);

  const state = deps.lineage.load(room);
  if (!state) return { kind: "kept" };
  const codec = deps.codecOf(path);
  const doc = new Y.Doc();
  let text: string;
  try {
    Y.applyUpdate(doc, new Uint8Array(state));
    text = codec ? codec.encode(readSnapshot(doc)) : doc.getText(CONTENT_KEY).toString();
  } finally {
    doc.destroy();
  }
  // a board reads alike in another form (other key order, an empty file)
  const same = (version: string): boolean => {
    if (version === text) return true;
    if (!codec) return false;
    try {
      return codec.encode(codec.decode(version)) === text;
    } catch {
      return false;
    }
  };
  const onDisk = await readFile(disk, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return undefined;
    throw e;
  });
  const holds = onDisk !== undefined && same(onDisk);
  // in the fresh clone a file that holds the text is main's own
  if (holds && checkout.retry === undefined) return { kind: "kept" };
  const main = await checkout.onDefault(path, text, codec ? same : undefined);
  if (holds) {
    // a room tried again that was open meanwhile: its lineage was resumed and
    // wrote itself over main's file, which only this list can still tell
    if (main.current || !main.known) return { kind: "kept" };
    await checkout.flag(path);
    return { kind: "restored", path, flagged: true };
  }
  if (main.version && main.present) return { kind: "released", path, disk };
  // main has a model of this notation and id at another path now
  const notation = byExtension(path)?.id;
  const found = notation && onDisk === undefined ? listed.get(`${notation}/${modelStem(path)}`) : undefined;
  const twin = found !== undefined && found !== path ? found : undefined;
  if (twin !== undefined && main.version) {
    // released here, and main moved it there since: no edit of anyone's, and
    // a second file of its notation and id would shadow one of the two
    throw new Refused(
      `main had this text here and has this ${notation} model at ${twin} now (moved there): written back here, ` +
        "the model would be in the tree twice and only one of the two listed",
    );
  }
  // flag FIRST: once the file holds the edit, only this list remembers that main
  // may have changed it meanwhile. A path main never had needs none, unless
  // main has the model's id elsewhere: then someone decides which file stays
  const flagged = main.known || onDisk !== undefined || twin !== undefined;
  if (flagged) await checkout.flag(path);
  await mkdir(dirname(disk), { recursive: true });
  // again where the write lands, now that its folder exists
  const landing = modelFileRefusal(disk, dir, modelsFolder);
  if (landing !== undefined) throw new Blocked(`the path ${landing}`);
  await replaceFile(disk, text);
  return { kind: "restored", path, flagged, ...(twin !== undefined ? { twin } : {}) };
}
