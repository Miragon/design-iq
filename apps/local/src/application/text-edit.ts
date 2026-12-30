/**
 * edit_text, the text lane of designIQ local (ADR 0010 decision 6,
 * docs/local-designiq-design.md#text-lane): one exact, unique replacement in a
 * Wardley Map, an Event Storming board or a Markdown document, computed by the
 * pure text lane (domain/text-edit) and saved through the write path (path
 * gate, lock, compare-and-set, the save gate with lint "block").
 *
 * The answer is the text lane's report of derived changes plus the save's
 * sanitized findings; the new text never leaves the server. A file that changed
 * between the read and the save gets the edit applied again to its new text, up
 * to the op lane's MAX_ATTEMPTS, unless `baseVersion` pins the version: then it
 * is a conflict. A Wardley Map is saved as the text lane wrote it (`wardley:
 * "as-is"`): the text lane's change is already exact, and patchDSL, which
 * rebuilds a canvas save from its parsed model, could drop an edit to a comment
 * that the report says was made.
 */
import { MAX_ATTEMPTS } from "@designiq/model-engines";
import { byExtension, byId } from "@designiq/notations";

import { fitLists } from "../domain/answer.ts";
import { insteadOf } from "../domain/edit-lanes.ts";
import { Refusal } from "../domain/refusal.ts";
import { applyTextEdit, TEXT_LANE, type TextEditRefusalCode, type TextEditReport } from "../domain/text-edit/index.ts";
import { readNamed } from "./agent-presence.ts";
import type { RepoContext } from "./context.ts";
import { saveModelText } from "./models.ts";

export type EditTextAnswer =
  | {
      ok: true;
      path: string;
      notation: string;
      attempts: number;
      /** the file's token after the save */
      baseVersion: string;
      report: TextEditReport;
      /** the save gate's findings on the whole file, sanitized */
      save: { warnings: string[]; errors?: string[] };
    }
  /** the text lane refused the edit: its code, the server's words, the count and the ids it names */
  | { ok: false; code: TextEditRefusalCode; message: string; count?: number; ids?: readonly string[] }
  | { ok: false; conflict: true; path: string; attempts: number; baseVersion: string; message: string };

export async function editText(
  ctx: RepoContext,
  req: { path: string; find: string; replace: string; baseVersion?: string },
): Promise<EditTextAnswer> {
  const notation = byExtension(req.path)?.id;
  if (notation === undefined) {
    throw new Refusal("path/not-a-model", `Refused: ${req.path} is not a model file of a registered notation.`);
  }
  if (!(TEXT_LANE as readonly string[]).includes(notation)) {
    throw new Refusal(
      "text-edit/not-text-lane",
      `edit_text changes Wardley Maps, Event Storming boards and Markdown documents, not ${byId(notation)?.label ?? notation} ` +
        `models: ${insteadOf(notation)}`,
    );
  }
  for (let attempt = 1; ; attempt++) {
    const stored = await readNamed(ctx, req.path);
    if (req.baseVersion !== undefined && req.baseVersion !== stored.baseVersion) {
      return conflict(stored.path, attempt, stored.baseVersion);
    }
    const edit = applyTextEdit({
      notation,
      path: stored.path,
      text: stored.content,
      find: req.find,
      replace: req.replace,
    });
    if (!edit.ok) {
      return {
        ok: false,
        code: edit.code,
        message: edit.message,
        ...(edit.count !== undefined ? { count: edit.count } : {}),
        ...(edit.ids !== undefined ? { ids: edit.ids } : {}),
      };
    }
    const saved = await saveModelText(ctx, {
      path: stored.path,
      content: edit.text,
      baseVersion: stored.baseVersion,
      lint: "block",
      wardley: "as-is",
    });
    if (saved.ok) {
      ctx.agent?.saved(saved.path, []);
      return fitLists({
        ok: true as const,
        path: saved.path,
        notation,
        attempts: attempt,
        baseVersion: saved.baseVersion,
        report: edit.report,
        save: { warnings: saved.warnings, ...(saved.errors?.length ? { errors: saved.errors } : {}) },
      });
    }
    if (req.baseVersion !== undefined || attempt >= MAX_ATTEMPTS) {
      return conflict(saved.path, attempt, saved.baseVersion, req.baseVersion === undefined);
    }
  }
}

function conflict(path: string, attempts: number, baseVersion: string, kept = false): EditTextAnswer {
  return {
    ok: false,
    conflict: true,
    path,
    attempts,
    baseVersion,
    message: kept
      ? `${path} kept changing on disk during ${attempts} attempts; nothing was written. Send the same edit again.`
      : `${path} changed on disk since your baseVersion; nothing was written. Read its outline again and repeat the ` +
        "edit for the current version.",
  };
}
