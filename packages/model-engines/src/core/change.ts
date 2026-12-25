/**
 * The change loop every notation shares (ADR 0009, ADR 0010): an agent sends
 * operations or a layout request instead of the model's text, an engine computes
 * the new text, and the ordinary content save (validation, compare-and-set, the
 * host's write) stores it. Because the change is semantic, a document that moved
 * on between the read and the write is no reason to give up: the change is
 * applied again to the current text, up to MAX_ATTEMPTS times, unless the caller
 * pinned a baseVersion.
 *
 * Validation runs twice, on purpose: the engine's own gate (BPMN: the platform
 * validator inside bpmn-cli's transaction; any other engine: core/gate.ts)
 * refuses a change that ADDS an error, then the save gates the whole document
 * like every other save. A dry run asks the save gate too (io.check), so it never
 * says ok to a save the gate would refuse.
 *
 * `compute` is the engine's attempt, handed in: BPMN's wraps bpmn-cli
 * (bpmn/edit.ts), a registered engine's runs gatedApply (core/dispatch.ts). The
 * content I/O is handed in too, never imported: the Live Host's live documents
 * and designIQ local's files sit behind the same loop.
 */
import type { PutOutcome, RefContext } from "@designiq/content-core";
import type { PutContentResultWire } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";
import type { ChangeReport, ToolWords } from "@miragon/modeler-operations";

import type { BpmnEditIo, ChangeOptions } from "../bpmn/edit.ts";
import type { BehaviourDiff, Lint } from "./host-types.ts";

/** attempts in all (the first one and the re-applications on a concurrent change) before the tool reports a conflict */
export const MAX_ATTEMPTS = 3;

/** the content I/O of a model change: BPMN's four methods, and what the other engines read besides */
export interface ModelEditIo extends BpmnEditIo {
  /** the listed models and the models folder: checkModel's reference checks and the engine's (local: store.refContext) */
  refs?(): Promise<RefContext | undefined>;
  /** DMN: what the change does to the decision's stored test cases */
  behaviour?(path: string, before: string, after: string): Promise<BehaviourDiff | undefined>;
}

/** what one attempt computes from the current text */
export interface Attempt<C extends ChangeReport = ChangeReport> {
  /** the new text: to the save gate and the write only */
  readonly text: string;
  /** the change left the text as it was: nothing to save */
  readonly unchanged: boolean;
  /** a fresh report per attempt: the loop adds its notes to it */
  readonly report: C;
  /** the errors the document had before the change, `[rule] message`: a save gate refusal lists them */
  readonly preexisting: readonly string[];
}

/** what an attempt is computed with besides the text */
export interface AttemptContext {
  /** the document's path as the read returned it */
  path: string;
  /** the repository's model ids per notation: the validator's link checks */
  modelIds: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  lint: Lint;
}

/** the tool a change comes from: the refusal tells each how to go on */
export type ChangeTool = "edit" | "layout";

export interface LoopOptions extends ChangeOptions {
  /** the code area of the change's refusals: "bpmn-edit", "context-map-edit" */
  prefix: string;
  /** the host's tool names, for the loop's own messages */
  words: ToolWords;
}

export type ChangeResult<C extends ChangeReport = ChangeReport> =
  | {
      ok: true;
      /** false on a dry run and when the change left the text as it was */
      written: boolean;
      /** the change left the document byte for byte as it was (nothing to save) */
      unchanged?: true;
      attempts: number;
      path: string;
      /** the document's token after the save (the one the change was computed on, when nothing was written) */
      baseVersion: string;
      change: C;
      /** the save's findings for the whole document (save_bpmn_xml's warnings / errors) */
      save?: Pick<PutContentResultWire, "warnings" | "errors">;
      /** a dry run */
      dryRun?: true;
      /** a dry run: whether the save gate would take the result */
      wouldSave?: boolean;
      /** a dry run the save gate would refuse: why */
      refused?: string;
    }
  | { ok: false; conflict: true; attempts: number; message: string };

/** a change of any notation: BPMN's report is a BpmnChangeWire, the other engines' a ChangeReport */
export type ModelEditResult = ChangeResult<ChangeReport>;

const STALE = "the document changed since your baseVersion; read it again and send operations for it";

/** One read, compute, compare-and-set write cycle, repeated on a conflict. */
export async function changeModel<C extends ChangeReport>(
  io: BpmnEditIo,
  path: string,
  tool: ChangeTool,
  compute: (text: string, context: AttemptContext) => Promise<Attempt<C>>,
  options: LoopOptions,
): Promise<ChangeResult<C>> {
  const { words } = options;
  const modelIds = await io.modelIds();
  let current = await io.read(path);
  if (options.baseVersion !== undefined && options.baseVersion !== current.baseVersion) {
    return conflict(1, STALE);
  }
  for (let attempt = 1; ; attempt++) {
    let computed: Attempt<C>;
    try {
      computed = await compute(current.content, { path: current.path, modelIds, lint: options.lint ?? "block" });
    } catch (e) {
      // the ops fitted the document the caller read; a co-editor's change made them fail
      if (attempt > 1 && e instanceof AppError && e.status < 500) {
        return conflict(
          attempt,
          "the document changed while this call ran and your operations no longer apply to it; read it again " +
            `(${words.outline}) and send operations for the current version. The engine said: ${e.message}`,
        );
      }
      throw e;
    }
    const change = computed.report;
    if (attempt > 1) {
      change.notes.push(
        `applied to a newer version of the document (attempt ${attempt}): someone changed it while this call ran`,
      );
    }
    const base = { ok: true as const, attempts: attempt, path: current.path, change };
    // nothing to save: no verdict to report, like the save itself would not run
    if (computed.unchanged) {
      return {
        ...base,
        written: false,
        unchanged: true,
        baseVersion: current.baseVersion,
        ...(options.dryRun ? { dryRun: true as const } : {}),
      };
    }
    if (options.dryRun) {
      const verdict = await io.check(current.path, { content: computed.text, lint: options.lint });
      return {
        ...base,
        written: false,
        baseVersion: current.baseVersion,
        dryRun: true,
        wouldSave: verdict.ok,
        ...(verdict.ok
          ? { save: { warnings: verdict.warnings, ...(verdict.errors ? { errors: verdict.errors } : {}) } }
          : { refused: refusal(tool, verdict.code, verdict.message, computed.preexisting, words) }),
      };
    }
    let out: PutOutcome;
    try {
      out = await io.write(current.path, {
        content: computed.text,
        baseVersion: current.baseVersion,
        lint: options.lint,
        // the loop re-applies the operations to a newer document itself (or a
        // pinned call reports it): a line-wise merge must not stand in for that
        merge: false,
      });
    } catch (e) {
      if (e instanceof AppError && e.code === "content/invalid-model") {
        // computed on a co-editor's newer version: its errors are not the caller's to repair
        if (attempt > 1) {
          return conflict(
            attempt,
            "the document changed while this call ran, and the save gate refuses the newer version with your " +
              `operations applied; read it again (${words.outline}) before you go on. The save gate said: ` +
              e.message,
          );
        }
        throw new AppError(
          `${options.prefix}/invalid-model`,
          refusal(tool, e.code, e.message, computed.preexisting, words),
          { status: 422, expose: true },
        );
      }
      throw e;
    }
    if (out.ok) {
      const { warnings, errors } = out.result;
      return {
        ...base,
        written: true,
        baseVersion: out.result.baseVersion,
        save: { warnings, ...(errors ? { errors } : {}) },
      };
    }
    if (options.baseVersion !== undefined || attempt >= MAX_ATTEMPTS) {
      return conflict(
        attempt,
        options.baseVersion !== undefined
          ? STALE
          : `the document kept changing during ${MAX_ATTEMPTS} attempts; send the same request again`,
      );
    }
    current = { path: out.conflict.path, content: out.conflict.currentContent, baseVersion: out.conflict.baseVersion };
  }
}

const conflict = (
  attempts: number,
  message: string,
): { ok: false; conflict: true; attempts: number; message: string } => ({
  ok: false,
  conflict: true,
  attempts,
  message,
});

/**
 * Why the save gate refuses the result. With lint "block" it refuses a model
 * with ANY error; the engine already refused errors the change would add, so
 * what is left was in the document before: say so, and how to go on.
 */
function refusal(
  tool: ChangeTool,
  code: string,
  message: string,
  preexisting: readonly string[],
  words: ToolWords,
): string {
  if (code !== "content/invalid-model") return message;
  const listed =
    preexisting.length > 0
      ? "the save gate refuses a model with errors (lint 'block'), and the document had these before your change " +
        `(${tool === "edit" ? "your operations added none" : "the layout added none"}):\n` +
        preexisting.map((f) => `- ${f}`).join("\n")
      : message;
  const repair =
    tool === "edit"
      ? "Repair them in the same call (add the operations that fix them)"
      : `Repair them first (${words.edit})`;
  return `${listed}\n${repair}, or pass lint 'warn' if the user wants to save the model with its errors.`;
}
