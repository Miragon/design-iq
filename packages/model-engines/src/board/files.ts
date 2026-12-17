/**
 * The file a model node shows (docs/local-designiq-phase-2.md, 4.2): a model of
 * the repository, as the board's canvas and the validator see it. With the
 * repository's listed models (EngineContext.refs, designIQ local's store) the
 * file must be one of them, else `not-a-model` with the closest listed paths;
 * without them, its path alone decides. Either way a board is no model a board
 * shows (`nested-board`) and neither is a Markdown document (`cannot-show`, E16).
 * Which notation a path is of, and so whether it names a model at all, is the
 * host's rule (BoardFiles), handed to the engine when the host makes it
 * (engine.ts boardEngine): designIQ's is its notation registry's.
 *
 * A path with backslashes (Windows, `processes\order.bpmn`) is the listed model
 * it names when exactly one listed path matches it, case aside, with a note; two
 * or none are `not-a-model`. The board stores the posix path.
 */
import { EngineRefusal, type ModelRefs } from "../core/contract.ts";
import { closestIds } from "../kit/address.ts";
import { cut, idList, opAt, quoted } from "../kit/report.ts";

/**
 * The host's rule for the files of its models: which notation a file is of, by
 * its path, and the stem of its name, a model's id. designIQ's is its notation
 * registry's (byExtension, modelStem: src/engines.ts); the engine imports none.
 */
export interface BoardFiles {
  /** the id of the notation whose model the file at `path` is, or undefined for a file of none */
  notationOf(path: string): string | undefined;
  /** the file stem of a model's path: its file name without its notation's extension */
  stemOf(path: string): string;
}

/** the op a file stands in */
export interface FileAt {
  readonly op: number;
  readonly verb: string;
}

/** the file a model node stores, and the note a backslash path adds */
export interface ModelFile {
  readonly path: string;
  readonly note?: string;
}

const notAModel = (at: FileAt, what: string, candidates: readonly string[] = []): EngineRefusal =>
  new EngineRefusal(
    "not-a-model",
    `${opAt(at.op, at.verb)}: ${what}${candidates.length > 0 ? `; candidates: ${idList(candidates, 5)}` : ""}`,
    "usage",
    { op: at.op },
  );

/** a repository-relative path that names no place in the repository: absolute, or climbing out of it */
const outside = (path: string): boolean =>
  path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.split("/").some((segment) => segment === "..");

/** the file `file` names for a model node by the host's rule `files`, or the refusal that says why it shows none */
export function modelFile(file: string, files: BoardFiles, refs: ModelRefs | undefined, at: FileAt): ModelFile {
  const where = opAt(at.op, at.verb);
  let path = file;
  let note: string | undefined;
  const listed = refs?.models;
  if (file.includes("\\")) {
    const posix = file.replaceAll("\\", "/").replace(/^\.\//, "");
    if (listed === undefined) {
      path = posix;
    } else {
      const matches = listed.filter((m) => m.path.toLowerCase() === posix.toLowerCase()).map((m) => m.path);
      if (matches.length > 1) {
        throw notAModel(
          at,
          `${quoted(file)} matches ${matches.length} models of this repository; name one by its path: ` +
            idList([...matches].sort(), 5),
        );
      }
      path = matches[0] ?? posix;
    }
    note = `${quoted(file)} resolved to ${cut(path)}`;
  }
  const notation = files.notationOf(path);
  if (notation === undefined || outside(path)) {
    throw notAModel(at, `${quoted(file)} is not a model file of a registered notation`);
  }
  if (notation === "board") {
    throw new EngineRefusal(
      "nested-board",
      `${where}: ${quoted(file)} is a board, and a board cannot be shown on a board`,
      "model",
      { op: at.op },
    );
  }
  if (notation === "markdown") {
    throw new EngineRefusal(
      "cannot-show",
      `${where}: ${quoted(file)} is a Markdown document, which a board cannot show`,
      "model",
      { op: at.op },
    );
  }
  if (listed !== undefined && !listed.some((m) => m.path === path)) {
    // a listed model of a notation other than the board's, a Markdown document aside: what a board shows
    const shown = listed.filter((m) => {
      const of = files.notationOf(m.path);
      return of !== undefined && of !== "board" && m.notation !== "markdown";
    });
    throw notAModel(
      at,
      `${quoted(file)} is not a model of this repository`,
      closestIds(
        path,
        shown.map((m) => m.path),
      ),
    );
  }
  return { path, ...(note !== undefined ? { note } : {}) };
}
