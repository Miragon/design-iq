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
 * the save's findings as diagnostic lines, a gate refusal thrown as the AppError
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
import type { RepoContext } from "./context.ts";
import { decisionBehaviour } from "./decisions.ts";
import { gateRefusal, idsOf } from "./models.ts";

/** the sanitized WARN and ERROR lines of a text's findings */
function lines(path: string, text: string, findings: readonly Finding[]): { warnings: string[]; errors: string[] } {
  const ctx = { ids: idsOf(path, text), text };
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
function refusalOf(path: string, text: string, refused: SaveRefusal, findings?: readonly Finding[]): SaveRefusal {
  const r = gateRefusal(path, text, refused, findings);
  return { ok: false, code: refused.code, status: refused.status, message: r.message };
}

export function modelEditIo(ctx: RepoContext): ModelEditIo {
  return {
    async read(path) {
      const stored = await ctx.store.read(ctx.repo, path);
      return { path: stored.path, content: stored.content, baseVersion: stored.baseVersion };
    },

    async write(path, body): Promise<PutOutcome> {
      const out = await ctx.store.save(ctx.repo, path, {
        content: body.content,
        baseVersion: body.baseVersion,
        lint: body.lint ?? "block",
      });
      if (out.ok) {
        const { warnings, errors } = lines(path, out.next, out.findings);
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
      const refused = refusalOf(path, body.content, out.refused, out.findings);
      throw new AppError(refused.code, refused.message, { status: refused.status, expose: true });
    },

    async check(path, body): Promise<SaveCheck> {
      const out = await ctx.store.check(ctx.repo, path, { content: body.content, lint: body.lint ?? "block" });
      if (!out.ok) return refusalOf(path, body.content, out.refused, out.findings);
      const { warnings, errors } = lines(path, body.content, out.findings);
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
