/**
 * The file a model node shows (docs/local-designiq-phase-2.md, 4.2): a model of
 * the repository, as the board's canvas and the validator see it. With the
 * repository's listed models (EngineContext.refs, designIQ local's store) the
 * file must be one of them, else `not-a-model` with the closest listed paths;
 * without them, its path alone decides. Either way a board is no model a board
 * shows (`nested-board`) and neither is one the host says it cannot show
 * (`cannot-show`: designIQ's Markdown documents, E16). Which model a path is, and
 * so whether it names one at all, is the host's rule (ModelFiles), which the
 * host makes the engine with (engine.ts boardEngine).
 *
 * A path with backslashes (Windows, `processes\order.bpmn`) is the listed model
 * it names when exactly one listed path matches it, case aside, with a note; two
 * or none are `not-a-model`. The board stores the posix path.
 */
import type { ModelFile, ModelFiles } from "@designiq/notations/reading/board";
import { closestIds, cut, type EngineRefusal, idList, type ModelRefs, quoted } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";

/** the file a model node stores, the model it is, and the note a backslash path adds */
export interface NodeFile {
  readonly path: string;
  readonly model: ModelFile;
  readonly note?: string;
}

/** the most listed paths a refusal names */
const CANDIDATES = 5;

/** the models a board can show: by the host's rule, and among the listed ones where the host lists them */
export class ShowableModels {
  readonly #files: ModelFiles;
  readonly #listed: ModelRefs["models"];

  constructor(files: ModelFiles, refs: ModelRefs | undefined) {
    this.#files = files;
    this.#listed = refs?.models;
  }

  /** the file `file` names for a model node, or the refusal of `op` that says why it shows none */
  named(file: string, op: BatchOp): NodeFile {
    const path = file.includes("\\") ? this.#posix(file, op) : file;
    const model = this.#files.modelAt(path);
    if (model === undefined || ShowableModels.#outside(path)) {
      throw ShowableModels.#notAModel(op, `${quoted(file)} is not a model file of a registered notation`);
    }
    if (model.notation === "board") {
      const what = `${quoted(file)} is a board, and a board cannot be shown on a board`;
      throw op.refusal("nested-board", what, "model");
    }
    if (model.unshown !== undefined) {
      const what = `${quoted(file)} is ${model.unshown}, which a board cannot show`;
      throw op.refusal("cannot-show", what, "model");
    }
    if (this.#listed !== undefined && !this.#listed.some((m) => m.path === path)) {
      const what = `${quoted(file)} is not a model of this repository`;
      throw ShowableModels.#notAModel(op, what, closestIds(path, this.#shownPaths()));
    }
    return { path, model, ...(path === file ? {} : { note: `${quoted(file)} resolved to ${cut(path)}` }) };
  }

  /** a path with backslashes as the listed model it names, case aside, else with slashes */
  #posix(file: string, op: BatchOp): string {
    const posix = file.replaceAll("\\", "/").replace(/^\.\//, "");
    const matches = (this.#listed ?? []).map((m) => m.path).filter((p) => p.toLowerCase() === posix.toLowerCase());
    if (matches.length > 1) {
      const what = `${quoted(file)} matches ${matches.length} models of this repository; name one by its path: `;
      throw ShowableModels.#notAModel(op, what + idList(matches.sort(), CANDIDATES));
    }
    return matches[0] ?? posix;
  }

  /** the paths of the listed models a board can show */
  #shownPaths(): string[] {
    return (this.#listed ?? [])
      .map((m) => m.path)
      .filter((path) => {
        const model = this.#files.modelAt(path);
        return model !== undefined && model.notation !== "board" && model.unshown === undefined;
      });
  }

  /** a path that names no place in the repository: absolute, or climbing out of it */
  static #outside(path: string): boolean {
    return path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.split("/").some((segment) => segment === "..");
  }

  static #notAModel(op: BatchOp, what: string, candidates: readonly string[] = []): EngineRefusal {
    const closest = candidates.length > 0 ? `; candidates: ${idList(candidates, CANDIDATES)}` : "";
    return op.refusal("not-a-model", what + closest, "usage");
  }
}
