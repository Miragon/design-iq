/**
 * The content I/O of @designiq/model-engines' change loop (ModelEditIo: BPMN's
 * read, write, check and modelIds, and refs, the listed models and the models
 * folder an engine and the gate check references against) over designIQ local's
 * content store, so edit_model, layout_model and the BPMN outline run the Live
 * Host's read, compute and compare-and-set loop on a file (ADR 0009,
 * docs/local-designiq-design.md#op-lane).
 *
 * What the loop hands on reaches the model (the change report, the save's
 * warnings and errors, a refusal), so everything it gets from here is sanitized:
 * the save's findings as diagnostic lines (with the outline ids of the text they
 * are of, read where outline-ids.ts reads them), a gate refusal thrown as the AppError
 * the loop expects (code content/invalid-model, status 422, as the Live Host's
 * writeContent throws it) with a sanitized message, a dry run's refusal likewise.
 * A stale save is the loop's conflict (PutOutcome `ok: false`); the loop applies its
 * operations again to the newer text itself, so `merge` is not needed: this store
 * never merges. `behaviour` is a decision's stored test cases run before and after
 * a change (application/decisions.ts), in words that quote no file either.
 */
import type { PutOutcome, SaveCheck, SaveRefusal } from "@designiq/content-core";
import { AppError } from "@designiq/http-kit";
import type { ModelEditIo } from "@designiq/model-engines";
import type { Finding } from "@miragon/design-iq-validator";

import { diagnosticLines } from "../domain/sanitize.ts";
import { readNamed } from "./agent-presence.ts";
import type { RepoContext } from "./context.ts";
import { decisionBehaviour } from "./decisions.ts";
import { gateRefusal } from "./models.ts";
import { type IdsReader, readerOf } from "./outline-ids.ts";

/** the sanitized WARN and ERROR lines of a text's findings; its outline ids read only where there are findings */
async function lines(
  ids: IdsReader,
  path: string,
  text: string,
  findings: readonly Finding[],
): Promise<{ warnings: string[]; errors: string[] }> {
  if (findings.length === 0) return { warnings: [], errors: [] };
  const ctx = { ids: await ids(path, text), text };
  return {
    warnings: diagnosticLines(
      findings.filter((f) => f.severity === "WARN"),
      ctx,
    ),
    errors: diagnosticLines(
      findings.filter((f) => f.severity === "ERROR"),
      ctx,
    ),
  };
}

/** a gate refusal with the sanitized message, as the loop sees it */
async function refusalOf(
  ids: IdsReader,
  path: string,
  text: string,
  refused: SaveRefusal,
  findings?: readonly Finding[],
): Promise<SaveRefusal> {
  const r = await gateRefusal(ids, path, text, refused, findings);
  return { ok: false, code: refused.code, status: refused.status, message: r.message };
}

/** the change loop's io over the store; `ids` reads the outline ids its sanitized findings keep (readerOf(ctx) unless
 *  a change hands in its own, outline-ids.ts eachOnce) */
export function modelEditIo(ctx: RepoContext, ids: IdsReader = readerOf(ctx)): ModelEditIo {
  return {
    async read(path) {
      const stored = await readNamed(ctx, path);
      return { path: stored.path, content: stored.content, baseVersion: stored.baseVersion };
    },

    async write(path, body): Promise<PutOutcome> {
      const out = await ctx.store.save(ctx.repo, path, {
        content: body.content,
        baseVersion: body.baseVersion,
        lint: body.lint ?? "block",
      });
      if (out.ok) {
        const { warnings, errors } = await lines(ids, path, out.next, out.findings);
        return {
          ok: true,
          result: {
            path: out.result.path,
            baseVersion: out.result.baseVersion,
            warnings,
            ...(errors.length > 0 ? { errors } : {}),
          },
          previous: out.previous,
          next: out.next,
        };
      }
      if ("conflict" in out) return { ok: false, conflict: out.conflict };
      const refused = await refusalOf(ids, path, body.content, out.refused, out.findings);
      throw new AppError(refused.code, refused.message, { status: refused.status, expose: true });
    },

    async check(path, body): Promise<SaveCheck> {
      const out = await ctx.store.check(ctx.repo, path, { content: body.content, lint: body.lint ?? "block" });
      if (!out.ok) return refusalOf(ids, path, body.content, out.refused, out.findings);
      const { warnings, errors } = await lines(ids, path, body.content, out.findings);
      return { ok: true, warnings, ...(errors.length > 0 ? { errors } : {}) };
    },

    async modelIds() {
      const ids = new Map<string, Set<string>>();
      for (const m of (await ctx.store.list(ctx.repo)).models) {
        let set = ids.get(m.notation);
        if (set === undefined) ids.set(m.notation, (set = new Set()));
        set.add(m.id);
      }
      return ids;
    },

    refs: () => ctx.store.refContext(ctx.repo),

    behaviour: (path, before, after) => decisionBehaviour(ctx, path, before, after),
  };
}
