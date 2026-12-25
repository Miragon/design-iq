/**
 * validate (docs/local-designiq-design.md#tools): the platform validator's
 * checkModel on one model or every model of the repository, plus the decision
 * gate of each .dmn (its FEEL analysis and its test cases, what the validator's
 * --decisions adds) and the repository's own findings (a models folder that is
 * not read, two files of one notation with the same stem). Model-visible, so every
 * finding it shows is sanitized (domain/sanitize.ts: rule id, line, element ids the
 * outline shows, a fixed message) and the list is capped (DIAGNOSTICS_CAP, then
 * "+N more"). Only the findings it shows are sanitized: the rest are counted by
 * their severity. Sanitizing a finding searches its message for every id the
 * outline shows, which near the size cap are tens of thousands, so a model with
 * thousands of findings held the server's thread for seconds (21 to 29 s for
 * 5,000 findings on a 7.4 MB board) for the 20 it answers with.
 */
import { byExtension } from "@designiq/notations";
import { checkModel, type Finding } from "@miragon/design-iq-validator";

import { Refusal } from "../domain/refusal.ts";
import { type Diagnostic, DIAGNOSTICS_CAP, type RawFinding, sanitizeFinding } from "../domain/sanitize.ts";
import { readNamed } from "./agent-presence.ts";
import type { RepoContext } from "./context.ts";
import { loadDecisions } from "./decisions.ts";
import { eachOnce, readerOf } from "./outline-ids.ts";

/**
 * What validate checks of a model beyond the save gate, by notation, in words: the
 * save gate runs the platform validator alone (checkModel), and validate adds the
 * decision gate of a .dmn (decisionGate below: its analysis and its test cases). An
 * edit's answer names it on the save gate's line (mcp/edit-tools.ts), so that line's
 * count is not read as validate's.
 */
export const VALIDATE_ADDS: Readonly<Partial<Record<string, string>>> = {
  dmn: "the decision analysis and the test cases",
};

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
  /** with the decision gate: the test cases run, how many failed, and the cases the engine did not run as it does not
   *  evaluate their decision (decision/tests-not-run; only where there are any) */
  decisionCases?: { run: number; failed: number; notRun?: number };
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
  const shown = new Shown(opts.cap ?? DIAGNOSTICS_CAP);
  let checked = 0;
  let cases: { run: number; failed: number; notRun?: number } | undefined;

  const repoFindings: RawFinding[] = [];
  let targets: readonly string[];
  if (opts.path !== undefined) {
    // the gate refuses a path that names no model; a model left out by a duplicate is still checked
    await readNamed(ctx, opts.path);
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
  for (const f of repoFindings) shown.add(f);

  for (const path of targets) {
    let text: string;
    try {
      text = (await ctx.store.read(ctx.repo, path)).content;
    } catch (e) {
      if (!(e instanceof Refusal) || opts.path !== undefined) throw e;
      shown.add({ severity: "ERROR", ruleId: "content/unreadable", file: path, message: "" });
      continue;
    }
    checked++;
    const found: Finding[] = [...(checkModel(text, { path, ...context }) ?? [])];
    const dmn = byExtension(path)?.id === "dmn";
    if ((opts.decisions ?? true) && dmn && !found.some((f) => f.ruleId === "dmn/xml")) {
      const gate = await decisionGate(ctx, path, text);
      // one at a time: a file's findings as the arguments of one push overflowed the stack past about 125,000
      for (const f of gate.findings) found.push(f);
      const notRun = (cases?.notRun ?? 0) + (gate.notRun ?? 0);
      cases = {
        run: (cases?.run ?? 0) + gate.cases,
        failed: (cases?.failed ?? 0) + gate.failedCases,
        ...(notRun > 0 ? { notRun } : {}),
      };
    }
    const file = { path, text };
    for (const f of found) shown.add(f, file);
  }

  // the outline ids only of a file a shown finding is of (outline-ids.ts: a large text's off the server's thread)
  const read = eachOnce(readerOf(ctx));
  const diagnostics: Diagnostic[] = [];
  for (const { finding, file } of shown.findings()) {
    diagnostics.push(sanitizeFinding(finding, file && { ids: await read(file.path, file.text), text: file.text }));
  }
  return {
    repo: ctx.id,
    root: ctx.repo.root,
    checked,
    errors: shown.errors,
    warnings: shown.warnings,
    diagnostics,
    more: Math.max(0, shown.errors + shown.warnings - shown.cap),
    ...(cases ? { decisionCases: cases } : {}),
  };
}

/** a finding and the file it is of (none for the repository's own findings) */
interface Pending {
  readonly finding: RawFinding;
  readonly file?: { readonly path: string; readonly text: string };
}

/**
 * The findings validate shows, ERRORs first and at most `cap`, kept raw as they come and counted by severity as
 * sanitizeFinding gives it (ERROR, anything else a WARN). The first `cap` ERRORs are shown whatever comes after
 * them; a WARN only as long as the ERRORs leave it room. So at most `cap` findings (and the texts they are of) are
 * held at any time, and only those are sanitized: the answer is the one every finding sanitized would give.
 */
class Shown {
  readonly cap: number;
  errors = 0;
  warnings = 0;
  readonly #errors: Pending[] = [];
  readonly #warnings: Pending[] = [];

  constructor(cap: number) {
    this.cap = cap;
  }

  add(finding: RawFinding, file?: Pending["file"]): void {
    const pending = file ? { finding, file } : { finding };
    if (finding.severity === "ERROR") {
      this.errors++;
      if (this.#errors.length < this.cap) this.#errors.push(pending);
      this.#warnings.length = Math.min(this.#warnings.length, this.#room());
    } else {
      this.warnings++;
      if (this.#warnings.length < this.#room()) this.#warnings.push(pending);
    }
  }

  /** the findings shown, in their order */
  findings(): readonly Pending[] {
    return [...this.#errors, ...this.#warnings];
  }

  /** how many WARNs the ERRORs leave room for */
  #room(): number {
    return Math.max(0, this.cap - this.#errors.length);
  }
}

/** the decision gate of one .dmn, its test file read through the store (as the validator's decisionGateOf) */
async function decisionGate(
  ctx: RepoContext,
  path: string,
  dmn: string,
): Promise<{ findings: Finding[]; cases: number; failedCases: number; notRun?: number }> {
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
