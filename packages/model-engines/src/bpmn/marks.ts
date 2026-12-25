/**
 * The elements a BPMN change marks for whoever has the diagram open: the ids
 * designIQ local writes into its agent's record (apps/local/api/design-iq-agents.ts),
 * which a modeler outlines. Bare ids from bpmn-cli's result, never its lines of text.
 *
 * Only what the file draws, as it is on disk after the call: an element with a
 * shape or an edge. That leaves out processes, messages and event definitions,
 * which no canvas can outline, and the ids of the drawing itself.
 *
 * A lane that only lost a member is left out: removing one step would outline its
 * whole lane. A change to the drawing only marks what it drew anew, pools and lanes
 * last, so that the cap a reader has does not leave the steps out. A batch that
 * changes the model too marks that first, then what its drawing operations name
 * (a colour, a place); a layout of the whole diagram after it marks nothing more.
 */
import type { Change, EditResult } from "@miragon/bpmn-cli";

/** what of bpmn-cli's result names the changed elements */
export type MarkedEdit = Pick<EditResult, "created" | "changed" | "removed" | "renamed" | "format">;

/** a shape's or an edge's element; a plane is no mark, since its element is the whole diagram */
const DRAWN = /<(?:[\w.-]+:)?BPMN(?:Shape|Edge)\b[^<>]*?\sbpmnElement\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const POOL_OR_LANE = /<(?:[\w.-]+:)?(?:participant|lane)\b[^<>]*?\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** the drawing operations that name their elements; the others go over the whole diagram */
const ON_ELEMENTS: ReadonlySet<string> = new Set(["color", "place", "label", "route"]);

// A change's detail in bpmn-cli's words. A name's starts with `name=`, so none of the whole ones can be a name's.
/** a lane whose member went */
const MEMBER_LEFT = /^member \S+ removed$/;
/** a sub-process drawn open or closed */
const DRAWN_OPEN = /^expanded=(?:true|false)$/;
/** an element that got another id */
const NEW_ID = /^renamed from (\S+)$/;
/** at the end of a flow's: its id followed its ends. A name could read so too */
const NEW_FLOW_ID = /\(renamed from ([^\s:;,)]+)/;

function idsIn(text: string, pattern: RegExp): Set<string> {
  return new Set([...text.matchAll(pattern)].map((m) => m[1] ?? m[2] ?? ""));
}

/** `ids`, each once, without those that are not in `drawn` */
const only = (drawn: ReadonlySet<string>, ids: readonly string[]): string[] =>
  [...new Set(ids)].filter((id) => drawn.has(id));

const idsOf = (changes: readonly Change[]): string[] => changes.map((c) => c.id);

const drawingOnly = (edit: MarkedEdit): boolean =>
  edit.created.length === 0 && edit.removed.length === 0 && edit.changed.every((c) => DRAWN_OPEN.test(c.detail ?? ""));

const lostMemberOnly = (c: Change): boolean => c.kind === "lane" && MEMBER_LEFT.test(c.detail ?? "");

/** the ids the drawing operations drew anew, pools and lanes last; of a batch that changed the model, by name only */
function redrawn(edit: MarkedEdit, text: string): string[] {
  const all = drawingOnly(edit);
  const ids = edit.format
    .filter((f) => all || ON_ELEMENTS.has(f.op))
    .flatMap((f) => [...f.moved, ...(f.reshaped ?? []), ...(f.colored ?? []), ...f.rerouted, ...(f.labels ?? [])]);
  const last = idsIn(text, POOL_OR_LANE);
  return [...ids.filter((id) => !last.has(id)), ...ids.filter((id) => last.has(id))];
}

/** what a saved change marks in `text`, the file it left: what it created, then what it changed */
export function savedMarks(edit: MarkedEdit, text: string): string[] {
  const changed = edit.changed.filter((c) => !lostMemberOnly(c));
  return only(idsIn(text, DRAWN), [...idsOf(edit.created), ...idsOf(changed), ...redrawn(edit, text)]);
}

/**
 * what a dry run marks in `text`, the file it leaves as it is: what it would change, under the id the
 * file has now, then what it would remove. What it would create is not in the file yet
 */
export function proposedMarks(edit: MarkedEdit, text: string): string[] {
  const drawn = idsIn(text, DRAWN);
  /** new id to the one in the file */
  const before = new Map<string, string>();
  const rename = (from: string | undefined, to: string): void => {
    // an id renamed twice in one batch was on disk only under the first
    if (from !== undefined && drawn.has(from) && !before.has(to)) before.set(to, from);
  };
  for (const { from, to } of edit.renamed) rename(from, to);
  for (const { id, detail = "" } of edit.changed) {
    rename(NEW_ID.exec(detail)?.[1], id);
    if (!drawn.has(id)) rename(NEW_FLOW_ID.exec(detail)?.[1], id);
  }
  const old = (id: string): string => before.get(id) ?? id;
  const changed = edit.changed.filter((c) => !lostMemberOnly(c));
  // a removed element's own id may be another's new one: then the file's is meant
  const removed = idsOf(edit.removed).map((id) => (drawn.has(id) ? id : old(id)));
  return only(drawn, [...idsOf(changed).map(old), ...removed, ...redrawn(edit, text).map(old)]);
}
