/**
 * The platform validator's verdict outside the save gate (review M20). A REST
 * or MCP save passes checkModel (application/content.ts); what a person edits
 * in a room is never gated, so a broken or incomplete model reached the
 * workspace and a release without anyone being told. Three places say now
 * what the validator would say, and none of them refuses:
 *
 *   - the editor's Problems indicator: the LIVE document (content.ts
 *     modelProblems, GET …/problems)
 *   - the release dialog: each changed file as the workspace holds it, which
 *     is what a release ships (overview.ts listChanges, GET …/changes)
 *   - the release PR: a Validation section over the files it ships, beside
 *     the decision and reference impact (release.ts)
 *
 * And the decision test cases (`<stem>.tests.yaml`), which the validator runs
 * with `--decisions`: the release dialog counts the failing ones per changed
 * decision (decisionTestsOf), and the PR's Validation section names them, so
 * it never says "no problems" above a Decision impact that says FAILING; and
 * so the cases the engine does not run (decision/tests-not-run: a FEEL text or
 * a name in the decision is too long for it, or its FEEL costs one scenario
 * more than the engine evaluates).
 *
 * Reads the workspace tree like the reference index does, and degrades
 * quietly: a file that cannot be read has no findings, a PR section that
 * cannot be produced is left out. A release must never fail because its
 * commentary could not be produced.
 */
import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  type DecisionTestsWire,
  MODEL_PROBLEMS_SHOWN,
  type ModelFindingWire,
  type ModelProblemsWire,
} from "@designiq/contracts/live-host";
import { checkDecision } from "@designiq/decisions/gate";
import { testsPathFor } from "@designiq/decisions/tests";
import { byExtension } from "@designiq/notations";
import { modelFileRefusal } from "@designiq/notations/content";
import { hasRefs } from "@designiq/notations/refs";
import { checkModel, type Finding } from "@miragon/design-iq-validator";

import { codeSpan, textBlock } from "../domain/inert-markdown.ts";
import { discoverModels, loadContentConfig } from "../repos/content.ts";

/** at most this many characters of one finding's message travel: a model's names are free text */
const MESSAGE_MAX = 500;
/** the PR's Validation section stops adding files past this many characters (GitHub caps a body at 65,536) */
const SECTION_MAX = 20_000;

/** a finding's message as it travels (MESSAGE_MAX): here, in the release dialog, and in the PR's decision section */
export const clip = (message: string): string =>
  message.length > MESSAGE_MAX ? `${message.slice(0, MESSAGE_MAX)}…` : message;

/** `findings` as the wire carries them: counted, ERRORs first, the first MODEL_PROBLEMS_SHOWN */
export function problemsOf(findings: readonly Finding[]): ModelProblemsWire {
  const errors = findings.filter((f) => f.severity === "ERROR");
  const warnings = findings.filter((f) => f.severity !== "ERROR");
  const shown: ModelFindingWire[] = [...errors, ...warnings]
    .slice(0, MODEL_PROBLEMS_SHOWN)
    .map((f) => ({ severity: f.severity, ruleId: f.ruleId, message: clip(f.message) }));
  return { errors: errors.length, warnings: warnings.length, findings: shown };
}

/**
 * checkModel's findings of each of `paths` (repo-relative) as the workspace
 * holds it, with the repository context the CLI passes (its listed models and
 * models folder, for the reference checks). A path that is no model, is gone
 * (a deleted file) or cannot be read is left out, and so is one the model
 * file guard refuses (a symlink, a path out of the workspace or into .git:
 * @designiq/notations/content modelFileRefusal), whose text no message may carry.
 */
export async function workspaceFindings(workspace: string, paths: readonly string[]): Promise<Map<string, Finding[]>> {
  const out = new Map<string, Finding[]>();
  const cfg = loadContentConfig(workspace);
  if (!cfg) return out;
  const modelPaths = paths.filter(
    (path) =>
      byExtension(path) !== undefined && modelFileRefusal(join(workspace, path), workspace, cfg.models) === undefined,
  );
  if (modelPaths.length === 0) return out;
  const refs = modelPaths.some((path) => hasRefs(byExtension(path)?.id ?? ""))
    ? { models: await discoverModels(workspace, cfg), modelsFolder: cfg.models }
    : undefined;
  for (const path of modelPaths) {
    const text = await readFile(join(workspace, path), "utf8").catch(() => undefined);
    if (text === undefined) continue;
    try {
      const findings = checkModel(text, { path, ...refs });
      if (findings) out.set(path, findings);
    } catch (e) {
      console.log(`validation of ${path} failed: ${(e as Error).message}`);
    }
  }
  return out;
}

/** a decision's `.dmn` path for a path of `paths` that is one, or its tests' path */
const decisionOf = (path: string): string | undefined =>
  path.endsWith(".dmn")
    ? path
    : path.endsWith(".tests.yaml")
      ? `${path.slice(0, -".tests.yaml".length)}.dmn`
      : undefined;

/**
 * The test cases of each decision among `paths` (a `.dmn`, or its
 * `<stem>.tests.yaml`) run against the decision as the workspace holds it, as the
 * validator's `--decisions` gate runs them (@designiq/decisions/gate): per path,
 * how many cases ran and how many failed, or how many the engine did not run
 * (`notRun`). A decision without test cases, one that
 * is gone, and one the model file guard refuses are left out; a tests file is read
 * only as a regular file (a link would put what it points at into a release's text).
 */
export async function decisionTestsOf(
  workspace: string,
  paths: readonly string[],
): Promise<Map<string, DecisionTestsWire>> {
  const out = new Map<string, DecisionTestsWire>();
  const cfg = loadContentConfig(workspace);
  if (!cfg) return out;
  const byDecision = new Map<string, string[]>();
  for (const path of paths) {
    const dmn = decisionOf(path);
    if (dmn !== undefined) byDecision.set(dmn, [...(byDecision.get(dmn) ?? []), path]);
  }
  for (const [dmn, rows] of byDecision) {
    if (modelFileRefusal(join(workspace, dmn), workspace, cfg.models) !== undefined) continue;
    const tests = join(workspace, testsPathFor(dmn));
    const [xml, suite] = await Promise.all([
      readFile(join(workspace, dmn), "utf8").catch(() => undefined),
      lstatSync(tests, { throwIfNoEntry: false })?.isFile()
        ? readFile(tests, "utf8").catch(() => undefined)
        : undefined,
    ]);
    if (xml === undefined || suite === undefined) continue;
    try {
      const gate = checkDecision(dmn, xml, suite);
      if (gate.cases === 0 && gate.notRun === undefined) continue;
      const wire: DecisionTestsWire = {
        cases: gate.cases,
        failed: gate.failedCases,
        ...(gate.notRun !== undefined ? { notRun: gate.notRun } : {}),
      };
      for (const row of rows) out.set(row, wire);
    } catch (e) {
      console.log(`decision tests of ${dmn} failed to run: ${(e as Error).message}`);
    }
  }
  return out;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The sentence the Validation section adds for the shipped decisions' failing test cases, and for those the engine
 * does not run ("" when every case ran and none fails)
 */
async function failingTestsLine(workspace: string, staged: readonly string[]): Promise<{ line: string }> {
  const tests = await decisionTestsOf(workspace, staged);
  const failing = new Map<string, number>();
  const notRun = new Map<string, number>();
  for (const [path, { failed, notRun: unrun }] of tests) {
    const dmn = decisionOf(path);
    if (dmn === undefined) continue;
    if (failed > 0) failing.set(dmn, failed);
    if (unrun !== undefined && unrun > 0) notRun.set(dmn, unrun);
  }
  const sum = (of: Map<string, number>): number => [...of.values()].reduce((n, f) => n + f, 0);
  const files = (of: Map<string, number>): string =>
    [...of.keys()]
      .sort()
      .map((dmn) => codeSpan(dmn))
      .join(", ");
  const [failed, unrun] = [sum(failing), sum(notRun)];
  const said = [
    ...(failed > 0
      ? [`${plural(failed, "decision test case")} ${failed === 1 ? "fails" : "fail"} in ${files(failing)}`]
      : []),
    ...(unrun > 0
      ? [`${plural(unrun, "decision test case")} ${unrun === 1 ? "does" : "do"} not run in ${files(notRun)}`]
      : []),
  ];
  return { line: said.length > 0 ? `${said.join("; ")}: see Decision impact below.` : "" };
}

/**
 * The release PR's Validation section: the platform validator over every
 * model the release ships (`staged`, repo-relative, as the workspace holds
 * them), each file's ERRORs and WARNs in a text block (a model's names are
 * free text: no Markdown, no mention, no closing keyword: domain/inert-markdown.ts).
 * Empty when the release ships no model, one line when nothing is found; bounded
 * in size.
 */
export async function validationSection(workspace: string, staged: readonly string[]): Promise<string> {
  try {
    const found = await workspaceFindings(workspace, [...staged].sort());
    const tests = await failingTestsLine(workspace, staged);
    const head = "\n\n### Validation\n\n";
    if (found.size === 0) return tests.line !== "" ? head + tests.line : "";
    const withFindings = [...found].filter(([, findings]) => findings.length > 0);
    if (withFindings.length === 0) {
      return tests.line !== ""
        ? `${head}The platform validator finds no problems in the structure of the ${plural(found.size, "model")} ` +
            `this release ships, but ${tests.line.charAt(0).toLowerCase()}${tests.line.slice(1)}`
        : `${head}The platform validator finds no problems in the ${plural(found.size, "model")} this release ships.`;
    }
    const errors = withFindings.reduce((n, [, f]) => n + f.filter((x) => x.severity === "ERROR").length, 0);
    const parts: string[] = [
      `The platform validator on the ${plural(found.size, "model")} this release ships: ` +
        `${plural(errors, "error")} in ${plural(withFindings.filter(([, f]) => f.some((x) => x.severity === "ERROR")).length, "file")}. ` +
        "Edits in the live editor are not gated: review these before you merge.",
    ];
    let size = parts[0]!.length;
    let left = withFindings.length;
    for (const [path, findings] of withFindings) {
      const problems = problemsOf(findings);
      const counts = [
        ...(problems.errors > 0 ? [plural(problems.errors, "error")] : []),
        ...(problems.warnings > 0 ? [plural(problems.warnings, "warning")] : []),
      ].join(", ");
      const lines = problems.findings.map((f) => `${f.severity} ${f.ruleId}: ${f.message}`);
      const more = problems.errors + problems.warnings - problems.findings.length;
      if (more > 0) lines.push(`… and ${more} more`);
      const part = `${codeSpan(path)}: ${counts}\n\n${textBlock(lines)}`;
      if (size + part.length > SECTION_MAX) break;
      parts.push(part);
      size += part.length;
      left--;
    }
    if (left > 0) parts.push(`… and ${plural(left, "more file")} with findings: run the validator for all of them.`);
    if (tests.line !== "") parts.push(tests.line);
    return head + parts.join("\n\n");
  } catch {
    return "";
  }
}
