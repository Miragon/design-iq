/**
 * The host's rule for the files a board names (ADR 0011, S1: the reading Miragon/modeler-suite takes
 * into @miragon/board-operations): a board holds the repo-relative path of every model it shows, and
 * which paths are models, of which notation and under which id, only the host knows. The reading
 * (extract.ts, findings.ts) and the Board engine are handed the same rule. designIQ's is its
 * notation registry's (packages/notations/model-files.ts). Types only, imports nothing.
 */

/** the model a file is, by its path alone */
export interface ModelFile {
  /** the id of its notation, as the host names it; "board" is a board, which no board shows */
  readonly notation: string;
  /** the model's id: its file name without its notation's extension */
  readonly id: string;
  /** what the file is, with its article ("a Markdown document"), when it is a model a board cannot show */
  readonly unshown?: string;
}

/** the host's rule for the files of its models */
export interface ModelFiles {
  /** the model the file at `path` is; undefined for a file of no notation the host knows */
  modelAt(path: string): ModelFile | undefined;
}
