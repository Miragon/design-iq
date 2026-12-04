/**
 * The text lane's contract (ADR 0010, docs/local-designiq-design.md#text-lane):
 * `edit_text` replaces one exact, unique match in a Wardley map, an Event
 * Storming board or a Markdown document. Pure: it gets the file's text and
 * returns the new text plus a report of DERIVED changes (elements, edges,
 * labels, sections), never the lines before and after. The host then saves the
 * new text through the write path (lock, compare-and-set, save gate).
 */

/** the notations the text lane edits */
export const TEXT_LANE = ["wardley", "event-storming", "markdown"] as const;

export interface TextEditInput {
  /** the notation's registry id */
  readonly notation: string;
  /** repo-relative, for messages */
  readonly path: string;
  /** the file's current text */
  readonly text: string;
  /** an exact substring that must occur exactly once */
  readonly find: string;
  readonly replace: string;
}

export interface TextEditReport {
  /** elements (by name, or id where it has none) the edit added, removed or renamed */
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly renamed: ReadonlyArray<{ readonly from: string; readonly to: string }>;
  /** edges as "<from> -> <to>" (labels the outline shows anyway) */
  readonly edgesAdded: readonly string[];
  readonly edgesRemoved: readonly string[];
  /** Markdown: the id of the section the edit lies in */
  readonly section?: string;
  /** parse diagnostics the file still has after the edit, as "<rule> line <n>" (none new: a new one refuses) */
  readonly warnings: readonly string[];
}

export type TextEditRefusalCode =
  /** not a text-lane notation */
  | "text-edit/not-text-lane"
  /** `find` is empty, or equals `replace` */
  | "text-edit/invalid"
  /** `find` occurs nowhere: count 0 and the scope searched, never a nearest match */
  | "text-edit/no-match"
  /** `find` occurs more than once: the count and the ids of the elements or sections it matched, no text */
  | "text-edit/ambiguous"
  /** the edit loses something outside the replaced lines (an arrow to a renamed label, a name that became "X 2") */
  | "text-edit/loss"
  /** the edit adds a parse diagnostic */
  | "text-edit/parse"
  /** Markdown: `find` spans more than one section */
  | "text-edit/spans-sections"
  /** Markdown: the edit changes the heading tree outside its section */
  | "text-edit/heading-tree"
  /** Markdown: the edit opens or breaks a fence */
  | "text-edit/fence"
  /** Markdown: the edit opens or ends a raw HTML block (a comment), moving lines outside it into or out of it */
  | "text-edit/html-block";

export type TextEditResult =
  | { readonly ok: true; readonly text: string; readonly report: TextEditReport }
  | {
      readonly ok: false;
      readonly code: TextEditRefusalCode;
      /** the server's own words plus the caller's path; never file text */
      readonly message: string;
      /** no-match and ambiguous: how often `find` occurs */
      readonly count?: number;
      /** ambiguous: element ids or section ids it matched; loss: what got lost */
      readonly ids?: readonly string[];
    };
