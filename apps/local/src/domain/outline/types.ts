/**
 * The outline contract (ADR 0010, docs/local-designiq-design.md#tools and
 * #outline-budget): a model as compact text, never its file. Pure: no I/O, no
 * logging. BPMN's outline comes from the engine (bpmn-cli `show`/`find`,
 * @designiq/model-engines) and only passes through `fitBudget`; every other
 * notation is rendered here from @designiq/notations (extractModelGraph,
 * deriveView, markdownSections).
 */

/** a result's default size in bytes (UTF-8): a summary first, then "+N more" with the view that shows the rest */
export const OUTLINE_BUDGET = 6 * 1024;
/** one Markdown section's text per call is paged at this many bytes (decided 2026-12-04) */
export const SECTION_PAGE = 8 * 1024;
/** free text (documentation, annotations, notes) is cut per item to about this many characters, and so is
 *  every other part of a line a file writes (an id, a name, a type, a detail) */
export const ITEM_TEXT_CAP = 120;

export type OutlineView =
  /** the default: the whole model, summarised to the budget */
  | { readonly kind: "overview" }
  /** one element by id or unique name; for Wardley and Event Storming also that
   *  element's own DSL line or lines (the one bounded file text, 2026-12-04) */
  | { readonly kind: "element"; readonly id: string }
  /** an element and its neighbours up to `depth` hops (default 1, at most 3) */
  | { readonly kind: "around"; readonly id: string; readonly depth?: number }
  /** what a container holds: a lane, pool, sub-process, group, team, bounded context, Markdown section */
  | { readonly kind: "scope"; readonly id: string }
  /** elements whose id, name or type contains the text, case-insensitive */
  | { readonly kind: "find"; readonly text: string }
  /** DMN: a range of the decision table's rules, 1-based, inclusive */
  | { readonly kind: "rules"; readonly from?: number; readonly to?: number }
  /** Markdown: the text of one section (its id from the overview), `page` 1-based,
   *  SECTION_PAGE bytes per page (the other bounded file text, 2026-12-04) */
  | { readonly kind: "section"; readonly id: string; readonly page?: number };

export interface OutlineInput {
  /** the notation's registry id (@designiq/notations byId) */
  readonly notation: string;
  /** repo-relative, for the header line */
  readonly path: string;
  /** the file's text: never echoed, except the two bounded views above */
  readonly text: string;
  readonly view: OutlineView;
  /** bytes; default OUTLINE_BUDGET */
  readonly budget?: number;
  /**
   * bytes the caller adds to the result (get_outline's version line and its line
   * break): the budget and a section's page hold with them included
   */
  readonly reserved?: number;
}

export type OutlineRefusalCode =
  /** the notation has no outline here (BPMN goes through the engine) */
  | "outline/not-supported"
  /** the view does not apply to this notation (e.g. `rules` on a Wardley map) */
  | "outline/view-not-supported"
  /** no element, container or section with that id or name */
  | "outline/unknown"
  /** a name that more than one element carries: the message lists their ids */
  | "outline/ambiguous"
  /** the file does not read as its notation; the message carries rule ids and lines, never quoted source */
  | "outline/unreadable";

export type OutlineResult =
  | {
      readonly ok: true;
      /** the outline: a header line ("<path> · <notation label> · …"), then the body */
      readonly text: string;
      /** whether the budget cut something ("+N more …" is then the last line) */
      readonly truncated: boolean;
      /** what the model holds, for structuredContent (elements, edges, rules, sections, …) */
      readonly counts: Readonly<Record<string, number>>;
    }
  | { readonly ok: false; readonly code: OutlineRefusalCode; readonly message: string };
