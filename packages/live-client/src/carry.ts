/**
 * A renamed model's last edits (#208): the Live Host closes the old room right
 * after its notice, so an edit this client made just before (still on its way,
 * or made while the notice travelled) never reached the room whose final state
 * became the new one. The client keeps its old document's state and carries
 * what the new room lacks into it, once that room synced.
 *
 * Only over the same history: the new room must hold everything the old
 * document had from everyone else, so what is missing can only be this
 * client's own edits. A room that took a different history (its lineage was
 * lost and seeded anew from the file) would get the old document's content a
 * second time, so it gets nothing and the caller says so.
 */
import * as Y from "yjs";

/** what a document held when its room went away */
export interface CarriedState {
  /** Y.encodeStateAsUpdate of the old document */
  update: Uint8Array;
  /** the old document's clientID: the one author whose edits may be missing */
  client: number;
}

export type CarryOutcome = "carried" | "nothing" | "diverged";

/** the old document's state, to carry into the room it moved to */
export const carriedState = (doc: Y.Doc): CarriedState => ({
  update: Y.encodeStateAsUpdate(doc),
  client: doc.clientID,
});

/** apply to `into` (the new room's synced document) what `carried` had and it lacks,
 *  as a local change its session sends on */
export function carryInto(into: Y.Doc, carried: CarriedState, origin?: unknown): CarryOutcome {
  const had = Y.decodeStateVector(Y.encodeStateVectorFromUpdate(carried.update));
  const has = Y.decodeStateVector(Y.encodeStateVector(into));
  for (const [client, clock] of had) {
    if (client !== carried.client && (has.get(client) ?? 0) < clock) return "diverged";
  }
  // its deletions advance no clock: the diff carries the whole delete set, and the
  // document reports a change only when one of them was not in it yet
  const missing = Y.diffUpdate(carried.update, Y.encodeStateVector(into));
  let changed = false;
  const onUpdate = () => void (changed = true);
  into.on("update", onUpdate);
  try {
    Y.applyUpdate(into, missing, origin);
  } finally {
    into.off("update", onUpdate);
  }
  return changed ? "carried" : "nothing";
}
