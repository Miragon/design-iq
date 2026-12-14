/**
 * The decision half of a release PR: what the shipped `.dmn` files actually
 * DECIDE differently now.
 *
 * A DMN diff is unreadable — reordered rules, renamed ids, a `>=` that became
 * a `>`. So instead of diffing XML, this runs the decision's own test cases
 * against BOTH versions (origin/<default> and the workspace) and reports the
 * cases whose outcome moved. That table is the review a business reader can
 * actually do, and it is derived from the same engine the modeler simulates
 * with, so it cannot flatter the change.
 *
 * Everything here degrades quietly: no previous version (a new decision), no
 * test cases, no `fileAtCommit` on the injected workspace manager → the
 * section shrinks or disappears. A release must never fail because its
 * commentary could not be produced. A version the engine does not evaluate (a
 * FEEL text or a name too long for it, or FEEL that costs one scenario too
 * much: @designiq/decisions/feel-size) runs no case: its line says why, and no
 * case is compared.
 *
 * A test case's name, a path and the analysis' findings (which quote a model's
 * labels and expressions) are a person's text: each is a code span, which
 * mentions no one, references nothing and closes no issue (domain/inert-markdown.ts).
 * A finding quotes a cell whole, so its message is cut as the Validation
 * section cuts one (model-problems.ts `clip`): GitHub takes a PR body of at
 * most 65,536 characters.
 */
import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { analyzeDecision } from "@designiq/decisions";
import { parseTestSuite, runDecisionTests, type SuiteOutcome, testsPathFor } from "@designiq/decisions/tests";
import { type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { codeSpan } from "../domain/inert-markdown.ts";
import type { ConnectedRepo } from "../repos/registry.ts";
import { clip } from "./model-problems.ts";

export interface DecisionImpactDeps {
  workspaces: {
    /** content of ONE file at a commit; null when it does not exist there */
    fileAtCommit?: (repo: ConnectedRepo, path: string, sha: string) => Promise<string | null>;
  };
}

const view = (path: string, xml: string): DerivedDecision | undefined => {
  const graph = extractModelGraph(path, xml);
  return graph && graph.notation === "dmn" ? deriveDecision(graph) : undefined;
};

/** a case's answer in a table cell */
const show = (value: unknown): string =>
  value === null || value === undefined ? "_(no match)_" : codeSpan(JSON.stringify(value), { cell: true });

/**
 * A markdown section for the release PR body — empty string when the release
 * ships no decision (or nothing worth saying about one).
 *
 * `files` are repo-root-relative paths as staged; both the `.dmn` and its
 * `<stem>.tests.yaml` count as touching a decision. `movedFrom` maps the new
 * path of every file this release MOVES to its old one (#182, moveSources): a
 * moved decision is compared against its previous version THERE, and its old
 * half is no deletion.
 */
export async function decisionImpact(
  deps: DecisionImpactDeps,
  repo: ConnectedRepo,
  workspace: string,
  files: string[],
  movedFrom: ReadonlyMap<string, string> = new Map(),
): Promise<string> {
  const decisions = new Set<string>();
  for (const file of files) {
    if (file.endsWith(".dmn")) decisions.add(file);
    // a suite changed on its own: report against the unchanged model
    else if (file.endsWith(".tests.yaml")) decisions.add(`${file.slice(0, -".tests.yaml".length)}.dmn`);
  }
  // git stages a move as a rename (new path only) — unless the content changed
  // too much to detect one; then the old half is listed as well
  for (const from of movedFrom.values()) decisions.delete(from);
  if (decisions.size === 0) return "";

  const sections: string[] = [];
  for (const path of [...decisions].sort()) {
    const section = await one(deps, repo, workspace, path, movedFrom.get(path)).catch(() => undefined);
    if (section) sections.push(section);
  }
  return sections.length > 0 ? `\n\n## Decision impact\n\n${sections.join("\n\n")}` : "";
}

async function one(
  deps: DecisionImpactDeps,
  repo: ConnectedRepo,
  workspace: string,
  path: string,
  /** the old path of a moved decision — where its default-branch version lives */
  from: string | undefined,
): Promise<string | undefined> {
  const xml = await readFile(join(workspace, path), "utf8").catch(() => undefined);
  if (xml === undefined) return `**${codeSpan(path)}** — deleted.`;
  const next = view(path, xml);
  if (!next) return undefined;

  const lines: string[] = [`**${codeSpan(path)}**${from ? ` — moved from ${codeSpan(from)}` : ""}`];

  // the static findings of the NEW version — a released decision with broken
  // FEEL is worth a line in the PR, not a surprise in production
  const findings = analyzeDecision(next).findings.filter((f) => f.severity !== "INFO");
  for (const finding of findings.slice(0, 5)) {
    lines.push(`- ${finding.severity === "ERROR" ? "❌" : "⚠️"} ${codeSpan(clip(finding.message))}`);
  }
  if (findings.length > 5) lines.push(`- …and ${findings.length - 5} more finding(s)`);

  // the sidecar as a regular file of the checkout only: a link would put whatever it
  // points at into the release PR's text
  const sidecar = join(workspace, testsPathFor(path));
  const suiteRaw = lstatSync(sidecar, { throwIfNoEntry: false })?.isFile()
    ? await readFile(sidecar, "utf8").catch(() => undefined)
    : undefined;
  if (suiteRaw === undefined) {
    lines.push(`- no test cases (${codeSpan(testsPathFor(path))}) — nothing pins this decision's behaviour`);
    return lines.join("\n");
  }
  const suite = parseTestSuite(suiteRaw, testsPathFor(path));
  const after = runDecisionTests(next, suite);
  if (after.refused) {
    // the engine's words name the text by its decision, rule and column ids: a person's text
    lines.push(`- ❌ ${suite.cases.length} test case(s) not run: ${codeSpan(clip(after.refused.message))}`);
    return lines.join("\n");
  }
  lines.push(`- ${summary(after)}`);

  // …and the actual point: which cases decide differently than on the default branch
  const previousXml = await deps.workspaces
    .fileAtCommit?.(repo, from ?? path, `origin/${repo.defaultBranch}`)
    .catch(() => null);
  if (!previousXml) {
    lines.push("- new decision — no previous version to compare against");
    return lines.join("\n");
  }
  const previous = view(path, previousXml);
  if (!previous) return lines.join("\n");
  const before = runDecisionTests(previous, suite);
  if (before.refused) {
    lines.push(
      `- the version on ${codeSpan(repo.defaultBranch)} is not evaluated, so no case is compared: ` +
        codeSpan(clip(before.refused.message)),
    );
    return lines.join("\n");
  }
  const beforeByName = new Map(before.cases.map((c) => [c.name, c]));

  const changed = after.cases.filter((c) => {
    const was = beforeByName.get(c.name);
    return was && JSON.stringify(was.actual.value) !== JSON.stringify(c.actual.value);
  });
  if (changed.length === 0) {
    lines.push("- every existing case decides exactly as before");
    return lines.join("\n");
  }
  lines.push("", `${changed.length} case(s) decide differently than on ${codeSpan(repo.defaultBranch)}:`, "");
  lines.push("| Case | Before | After |", "| --- | --- | --- |");
  for (const c of changed.slice(0, 20)) {
    const name = codeSpan(c.name, { cell: true });
    lines.push(`| ${name} | ${show(beforeByName.get(c.name)?.actual.value)} | ${show(c.actual.value)} |`);
  }
  if (changed.length > 20) lines.push(`| …and ${changed.length - 20} more | | |`);
  return lines.join("\n");
}

function summary(outcome: SuiteOutcome): string {
  const parts = [`${outcome.cases.length} test case(s): ${outcome.passed} pass`];
  if (outcome.failed > 0) parts.push(`**${outcome.failed} FAILING**`);
  if (outcome.pending > 0) parts.push(`${outcome.pending} without an expectation`);
  if (outcome.uncoveredRules.length > 0) parts.push(`${outcome.uncoveredRules.length} rule(s) never decide an outcome`);
  return parts.join(", ");
}
