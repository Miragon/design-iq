/**
 * A repo cloned afresh while live.db holds edits of it that were never released:
 * a restore of live.db without /data/workspaces, or a checkout an operator deleted.
 * Each edited lineage's text goes back into its file in the new tree, and the
 * files where it differs are returned for the conflict list: nobody can tell here
 * whether the default branch changed them meanwhile. Before, the next open
 * restored the lineage and wrote it over the fresh file in silence, rolling back
 * merged work, or the operator's restore lost the edits (review H11). On the
 * conflict list, the release refuses them until someone keeps main's version or
 * the workspace's.
 */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { CONTENT_KEY, roomPrefix } from "@designiq/contracts/live";
import { readSnapshot } from "@designiq/live-client/structured";
import type { DocCodec } from "@designiq/notations/codecs";
import * as Y from "yjs";

import type { LineageStore } from "../adapters/sqlite/lineage-store.ts";
import { replaceFile } from "./replace-file.ts";

export async function restoreUnreleased(
  lineage: Pick<LineageStore, "editedRooms" | "load">,
  repoFullName: string,
  dir: string,
  codecOf: (path: string) => DocCodec | undefined,
): Promise<string[]> {
  const prefix = roomPrefix(repoFullName);
  const restored: string[] = [];
  for (const room of lineage.editedRooms(prefix)) {
    const state = lineage.load(room);
    if (!state) continue;
    const path = room.slice(prefix.length);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(state));
    const codec = codecOf(path);
    const text = codec ? codec.encode(readSnapshot(doc)) : doc.getText(CONTENT_KEY).toString();
    doc.destroy();
    const disk = join(dir, path);
    const onDisk = await readFile(disk, "utf8").catch(() => undefined);
    if (onDisk === text) continue;
    await mkdir(dirname(disk), { recursive: true });
    await replaceFile(disk, text);
    restored.push(path);
  }
  if (restored.length > 0) {
    console.log(
      `${repoFullName}: fresh checkout, live.db holds unreleased edits of ${restored.join(", ")}: written back, ` +
        "on the conflict list until someone keeps main's version or the workspace's",
    );
  }
  return restored;
}
