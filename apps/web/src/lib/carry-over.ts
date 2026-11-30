/**
 * The state an editor's document held when its model was renamed away (#208),
 * kept for the editor that opens the model at its new path: that one carries
 * what the new room lacks into it once it synced (`carryInto` of
 * @designiq/live-client). Per tab, in memory, and only for a short while: the
 * editor follows the notice at once.
 *
 * A move this tab heard of only through a model list (its socket was down when
 * the model moved, so no notice reached it) is followed too: the screen opens
 * the model at the path the list shows (listedMove), and what was typed
 * meanwhile goes on there instead of going with the old editor's session.
 */
import type { CarriedState } from "@designiq/live-client";
import { movedModelPath } from "@designiq/notations";

/** long enough for the new editor to open and sync on a slow connection */
const KEEP_MS = 120_000;

const kept = new Map<string, { state: CarriedState; until: number }>();

/** keep `state` for the editor of `room` (the moved document's new room) */
export function keepForRoom(room: string, state: CarriedState, now = Date.now()): void {
  for (const [key, entry] of kept) if (entry.until <= now) kept.delete(key);
  kept.set(room, { state, until: now + KEEP_MS });
}

/** the state kept for `room`, once: a second editor of it gets nothing */
export function takeForRoom(room: string, now = Date.now()): CarriedState | undefined {
  const entry = kept.get(room);
  kept.delete(room);
  return entry && entry.until > now ? entry.state : undefined;
}

/** a model as a model list of the shell has it: a model row, or a process's model */
export interface ListedModel {
  path: string;
  notation: string;
  id: string;
}

/**
 * Where the model at `path` moved, as the first of `lists` that shows it in
 * another folder has it (a move keeps the id: movedModelPath); undefined while
 * no list shows a move, a list that still has the path included
 */
export function listedMove(
  path: string,
  lists: ReadonlyArray<ReadonlyArray<ListedModel> | undefined>,
): string | undefined {
  for (const list of lists) {
    const to = list ? movedModelPath(path, list) : undefined;
    if (to !== undefined) return to;
  }
  return undefined;
}
