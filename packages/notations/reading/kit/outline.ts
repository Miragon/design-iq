/**
 * The outline's shapes (ADR 0011, decision 16: the reading kit): what a notation's reading draws a
 * model as (GraphModel, with its items, links, blocks and DSL lines), the caps an outline cuts a
 * text at, the cut itself (cutText, with its mark) and the helpers a graph outline reads a
 * ModelGraph with. designIQ local's outline (apps/local/src/domain/outline/) draws the views over
 * them and re-exports them, cutText as its `cut`: the engine kit has a `cut` of its own
 * (packages/model-engines/src/kit/report.ts), and both kits go into @miragon/modeler-operations.
 * Pure: no I/O, no logging, imports nothing but the kit's graph.
 */
import type { ModelEdge, ModelGraph, ModelNode } from "./graph.ts";

/**
 * free text (documentation, annotations, notes) is cut per item to about this many characters, and so is
 *  every other part of a line a file writes (an id, a name, a type, a detail)
 */
export const ITEM_TEXT_CAP = 120;

/** what a cut text ends in */
export const CUT_MARK = "…";

/** in view "element" an element's free text and its own DSL line are cut at this many characters */
export const ELEMENT_TEXT_CAP = 1000;

/**
 * Free text as one line, cut to `cap` characters (code points): runs of white
 * space (line breaks included) become one space, and a longer text keeps its
 * first `cap - 1` characters and ends in "…".
 */
export function cutText(text: string, cap: number = ITEM_TEXT_CAP): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const points = Array.from(flat);
  return points.length <= cap ? flat : `${points.slice(0, Math.max(1, cap - 1)).join("")}${CUT_MARK}`;
}

export interface Item {
  readonly id: string;
  /** the notation's element type, as find matches it; can be a file's free text (itemLine cuts it) */
  readonly type: string;
  /** the overview block it is listed in; absent: counted, not listed */
  readonly block?: string;
  readonly name?: string;
  /**
   * derived ("evo 0.62 vis 0.40 (product)", "collaboration"): never file syntax; a part a file writes (a team,
   *  a model) is cut at ITEM_TEXT_CAP where the producer builds it, and the detail is shown whole
   */
  readonly detail?: string;
  /** free text (a description, a note, an annotation) */
  readonly text?: string;
  /** what it is pinned or attached to */
  readonly on?: string;
  /** the container it sits in (a group, a pipeline) */
  readonly in?: string;
}

export interface Link {
  /** an id the document itself keeps: such a link is addressable by view element and found by find */
  readonly id?: string;
  readonly from: string;
  readonly to: string;
  /** a label the author wrote: free text */
  readonly label?: string;
  /**
   * derived: the kind and its decoration ("flow", "customer-supplier · upstream OHS"); a part a file writes (a
   *  kind, a role, a technology) is cut and a list bounded where the producer builds it, and the detail is shown whole
   */
  readonly detail?: string;
  /** free text (a description) */
  readonly text?: string;
}

export interface BlockSpec {
  readonly key: string;
  readonly title: string;
}

/** one source line of an element in view element (Wardley, Event Storming) */
export interface DslLine {
  /** 1-based */
  readonly line: number;
  /** the line's own text without comments: an exact part of the file */
  readonly text: string;
  /** whether `text` is only the line's first ELEMENT_TEXT_CAP characters */
  readonly cut?: boolean;
}

export interface GraphModel {
  /** the model's own title, null when it carries none */
  readonly title: string | null;
  /** short derived facts shown after the title ("level process") */
  readonly titleDetail?: string;
  readonly blocks: readonly BlockSpec[];
  readonly items: readonly Item[];
  readonly links: readonly Link[];
  readonly linkNoun: readonly [singular: string, plural: string];
  /** lines after the outline (a parse warning), already safe */
  readonly notes?: readonly string[];
  /** container id → what it holds, besides the items whose `in` or `on` names it */
  readonly holds?: ReadonlyMap<string, readonly string[]>;
  /**
   * pairs of ids the notation relates without a link (a Team Topology interaction and each
   *  team it sits between): view around walks them
   */
  readonly ties?: ReadonlyArray<readonly [string, string]>;
  /**
   * element id → its neighbours in words, already safe (a Team Topology team: the teams its
   *  interactions connect it to); view element lists them
   */
  readonly neighbours?: ReadonlyMap<string, readonly string[]>;
  /** view element: the element's own DSL lines */
  readonly dslLines?: (item: Item) => readonly DslLine[];
}

export interface NotationOutline {
  readonly model: GraphModel;
  readonly counts: Record<string, number>;
}

/** a value shown as text: a non-empty string or a finite number, nothing else */
export const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== ""
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

export const idOf = (node: ModelNode | ModelEdge): string => str(node.id) ?? "(no id)";
export const titleOf = (graph: ModelGraph, key = "title"): string | null => str(graph.meta?.[key]) ?? null;
