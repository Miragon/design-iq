/**
 * The file a model node shows (docs/local-designiq-phase-2.md, 4.2): a model of
 * the repository, as the board's canvas and the validator see it. With the
 * repository's listed models (EngineContext.refs, designIQ local's store) the
 * file must be one of them, else `not-a-model` with the closest listed paths;
 * without them, its path alone decides. Either way a board is no model a board
 * shows (`nested-board`) and neither is a Markdown document (`cannot-show`, E16).
 *
 * A path with backslashes (Windows, `processes\order.bpmn`) is the listed model
 * it names when exactly one listed path matches it, case aside, with a note; two
 * or none are `not-a-model`. The board stores the posix path.
 */
import type { RefContext } from "@designiq/content-core";
import { byExtension } from "@designiq/notations";
import { shownNotation } from "@designiq/notations/refs";

import { EngineRefusal } from "../core/contract.ts";
import { closestIds } from "../kit/address.ts";
import { cut, idList, opAt, quoted } from "../kit/report.ts";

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

/** the file `file` names for a model node, or the refusal that says why it shows none */
export function modelFile(file: string, refs: RefContext | undefined, at: FileAt): ModelFile {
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
  const notation = byExtension(path)?.id;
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
    const shown = listed.filter((m) => shownNotation(m.path) !== undefined && m.notation !== "markdown");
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
