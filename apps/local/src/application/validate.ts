/**
 * validate (docs/local-designiq-design.md#tools): the platform validator's
 * checkModel on one model or every model of the repository, plus the decision
 * gate of each .dmn (its FEEL analysis and its test cases, what the validator's
 * --decisions adds) and the repository's own findings (a models folder that is
 * not read, two files of one notation with the same stem). Model-visible, so every
 * finding is sanitized (domain/sanitize.ts: rule id, line, element ids the outline
 * shows, a fixed message) and the list is capped (DIAGNOSTICS_CAP, then "+N more").
 */
import { byExtension } from "@designiq/notations";
import { checkModel, type Finding } from "@miragon/design-iq-validator";

import { Refusal } from "../domain/refusal.ts";
import { type Diagnostic, DIAGNOSTICS_CAP, type RawFinding, sanitizeFinding } from "../domain/sanitize.ts";
import type { RepoContext } from "./context.ts";
import { loadDecisions } from "./decisions.ts";
import { readerOf } from "./outline-ids.ts";

export interface ValidateResult {
  /** the root id */
  repo: string;
  root: string;
  /** the models checked */
  checked: number;
  errors: number;
  warnings: number;
  /** ERRORs first, at most `cap` */
  diagnostics: Diagnostic[];
  /** the findings left out of `diagnostics` */
  more: number;
  /** with the decision gate: the test cases run, and how many failed */
  decisionCases?: { run: number; failed: number };
}

/**
 * Validate `path`, or every model of the repository. `decisions` (default true)
 * runs the decision gate on each .dmn the validator could read.
 */
export async function validateModels(
  ctx: RepoContext,
  opts: { path?: string; decisions?: boolean; cap?: number } = {},
): Promise<ValidateResult> {
  const listing = await ctx.store.list(ctx.repo);
  const context = { models: listing.models, modelsFolder: ctx.repo.models };
  const sanitized: Diagnostic[] = [];
  let checked = 0;
  let cases: { run: number; failed: number } | undefined;

  const repoFindings: RawFinding[] = [];
  let targets: readonly string[];
  if (opts.path !== undefined) {
    // the gate refuses a path that names no model; a model left out by a duplicate is still checked
    await ctx.store.read(ctx.repo, opts.path);
    targets = [opts.path];
  } else {
    targets = listing.models.map((m) => m.path);
    if (listing.refused !== undefined) {
      repoFindings.push({
        severity: "ERROR",
        ruleId: "content/models-folder-link",
        file: ctx.repo.models,
        message: listing.refused,
      });
    }
    for (const d of listing.duplicates) {
      repoFindings.push({
        severity: "ERROR",
        ruleId: "content/duplicate-id",
        file: d.path,
        message: `same stem as ${d.kept}`,
      });
    }
  }
  for (const f of repoFindings) sanitized.push(sanitizeFinding(f));

  for (const path of targets) {
    let text: string;
    try {
      text = (await ctx.store.read(ctx.repo, path)).content;
    } catch (e) {
      if (!(e instanceof Refusal) || opts.path !== undefined) throw e;
      sanitized.push(sanitizeFinding({ severity: "ERROR", ruleId: "content/unreadable", file: path, message: "" }));
      continue;
    }
    checked++;
    const found: Finding[] = [...(checkModel(text, { path, ...context }) ?? [])];
    const dmn = byExtension(path)?.id === "dmn";
    if ((opts.decisions ?? true) && dmn && !found.some((f) => f.ruleId === "dmn/xml")) {
      const gate = await decisionGate(ctx, path, text);
      found.push(...gate.findings);
      cases = { run: (cases?.run ?? 0) + gate.cases, failed: (cases?.failed ?? 0) + gate.failedCases };
    }
    // the outline ids only where a finding may name them (outline-ids.ts: a large text's off the server's thread)
    const ids = found.length > 0 ? await readerOf(ctx)(path, text) : undefined;
    for (const f of found) sanitized.push(sanitizeFinding(f, { ids, text }));
  }

  const ordered = [
    ...sanitized.filter((d) => d.severity === "ERROR"),
    ...sanitized.filter((d) => d.severity !== "ERROR"),
  ];
  const cap = opts.cap ?? DIAGNOSTICS_CAP;
  return {
    repo: ctx.id,
    root: ctx.repo.root,
    checked,
    errors: sanitized.filter((d) => d.severity === "ERROR").length,
    warnings: sanitized.filter((d) => d.severity === "WARN").length,
    diagnostics: ordered.slice(0, cap),
    more: Math.max(0, ordered.length - cap),
    ...(cases ? { decisionCases: cases } : {}),
  };
}

/** the decision gate of one .dmn, its test file read through the store (as the validator's decisionGateOf) */
async function decisionGate(
  ctx: RepoContext,
  path: string,
  dmn: string,
): Promise<{ findings: Finding[]; cases: number; failedCases: number }> {
  const { gate, tests: testsModule } = await loadDecisions();
  const testsPath = testsModule.testsPathFor(path);
  let tests: string | undefined;
  try {
    tests = (await ctx.store.readTests(ctx.repo, testsPath))?.content;
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return {
      findings: [{ severity: "ERROR", ruleId: "decision/tests-invalid", file: testsPath, message: e.message }],
      cases: 0,
      failedCases: 0,
    };
  }
  try {
    return gate.checkDecision(path, dmn, tests);
  } catch (e) {
    return {
      findings: [
        { severity: "ERROR", ruleId: "decision/unreadable", file: path, message: e instanceof Error ? e.message : "" },
      ],
      cases: 0,
      failedCases: 0,
    };
  }
}
