/**
 * Element-level diff of two ModelGraphs — which elements a save touched.
 *
 * Feeds the agent presence (application/agent-presence.ts): after an AI
 * client saves a model, the elements it changed become its canvas SELECTION,
 * so co-editors see the outlines where the agent worked — the equivalent of
 * a human's cursor. Notation-agnostic on purpose: ModelGraph is the analysis
 * seam every extractor answers (bpmn, dmn, the Miragon notations), so the
 * same function covers all of them; the client renders outlines from ids it
 * finds in its own element registry and ignores the rest.
 *
 * Added and changed ids only — a removed element has nothing left to outline —
 * and only ids the document names: a part without one (a DMN requirement),
 * added, changed or removed, shows as its parent (elementsOf).
 * A structured document (a board) is compared by its snapshots instead
 * (changedSnapshotIds). Pure: graphs or snapshots in, ids out.
 */
import { PRESENCE_MAX_SELECTION } from "@designiq/contracts/live";
import type { ModelGraph } from "@designiq/notations/extract";

/** the client renders at most this many outlines per peer (presence-canvas
 *  MAX_OUTLINES) — capping at the source keeps the awareness payload small */
export const MAX_CHANGED_IDS = PRESENCE_MAX_SELECTION;

/** JSON with sorted keys — element identity is its content, not key order */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

/** the elements by the ids their document names. An element without an id and
 *  one the extractor named by its place in the file (`extra.placeId`, a DMN
 *  requirement's req-<n>, which shifts with the requirements before it) name
 *  nothing a co-editor's canvas can find, and would only travel as noise. One
 *  that is part of another element (`extra.parent`: the decision that requires)
 *  counts as that element's content, by what it says and never by its place;
 *  a top-level one (a Value Chain's connection) has nothing to stand for it */
function elementsOf(graph: ModelGraph | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!graph) return out;
  const elements = [...graph.nodes, ...graph.edges];
  const parts = new Map<string, string[]>();
  for (const { id: _place, ...part } of elements) {
    const parent = part.extra?.placeId === true ? part.extra.parent : undefined;
    if (typeof parent !== "string") continue;
    const siblings = parts.get(parent);
    if (siblings) siblings.push(canonical(part));
    else parts.set(parent, [canonical(part)]);
  }
  for (const element of elements) {
    if (!element.id || element.extra?.placeId === true) continue;
    out.set(element.id, canonical([element, parts.get(element.id)?.sort() ?? []]));
  }
  return out;
}

/** the same over a STRUCTURED document's snapshots (a board): an element is
 *  its attributes, so a node an agent only moved, resized or put into a group
 *  counts too, which its ModelGraph (name, file, text) does not show */
export function changedSnapshotIds(
  previous: { elements: Record<string, Record<string, unknown>> },
  next: { elements: Record<string, Record<string, unknown>> },
): string[] {
  const changed: string[] = [];
  for (const [id, attrs] of Object.entries(next.elements)) {
    const before = previous.elements[id];
    if (before !== undefined && canonical(before) === canonical(attrs)) continue;
    changed.push(id);
    if (changed.length >= MAX_CHANGED_IDS) break;
  }
  return changed;
}

/** ids of the elements that are new or different in `next` (in `next` order,
 *  capped at MAX_CHANGED_IDS); [] when nothing graph-visible changed */
export function changedElementIds(previous: ModelGraph | undefined, next: ModelGraph | undefined): string[] {
  const before = elementsOf(previous);
  const changed: string[] = [];
  for (const [id, shape] of elementsOf(next)) {
    if (before.get(id) === shape) continue;
    changed.push(id);
    if (changed.length >= MAX_CHANGED_IDS) break;
  }
  return changed;
}
