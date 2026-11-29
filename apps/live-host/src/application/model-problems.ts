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
 * Reads the workspace tree like the reference index does, and degrades
 * quietly: a file that cannot be read has no findings, a PR section that
 * cannot be produced is left out. A release must never fail because its
 * commentary could not be produced.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { MODEL_PROBLEMS_SHOWN, type ModelFindingWire, type ModelProblemsWire } from "@designiq/contracts/live-host";
import { byExtension } from "@designiq/notations";
import { hasRefs } from "@designiq/notations/refs";
import { checkModel, type Finding } from "@miragon/design-iq-validator";

import { discoverModels, loadContentConfig } from "../repos/content.ts";
import { modelFileRefusal } from "./workspace-paths.ts";

/** at most this many characters of one finding's message travel: a model's names are free text */
const MESSAGE_MAX = 500;
/** the PR's Validation section stops adding files past this many characters (GitHub caps a body at 65,536) */
const SECTION_MAX = 20_000;

const clip = (message: string): string =>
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
 * workspace-paths.ts), whose text no message may carry.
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

/** `text` as one inline code span, whatever backticks it holds: a model's names never render as Markdown or mention anyone */
function code(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** a fenced text block of `lines` whose fence no line can close */
function block(lines: readonly string[]): string {
  const longest = Math.max(2, ...lines.flatMap((line) => [...line.matchAll(/`+/g)].map((m) => m[0].length)));
  const fence = "`".repeat(longest + 1);
  return [`${fence}text`, ...lines, fence].join("\n");
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The release PR's Validation section: the platform validator over every
 * model the release ships (`staged`, repo-relative, as the workspace holds
 * them), each file's ERRORs and WARNs in a text block (a model's names are
 * free text: no Markdown, no mention). Empty when the release ships no model,
 * one line when nothing is found; bounded in size.
 */
export async function validationSection(workspace: string, staged: readonly string[]): Promise<string> {
  try {
    const found = await workspaceFindings(workspace, [...staged].sort());
    if (found.size === 0) return "";
    const withFindings = [...found].filter(([, findings]) => findings.length > 0);
    const head = "\n\n### Validation\n\n";
    if (withFindings.length === 0) {
      return `${head}The platform validator finds no problems in the ${plural(found.size, "model")} this release ships.`;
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
      const part = `${code(path)}: ${counts}\n\n${block(lines)}`;
      if (size + part.length > SECTION_MAX) break;
      parts.push(part);
      size += part.length;
      left--;
    }
    if (left > 0) parts.push(`… and ${plural(left, "more file")} with findings: run the validator for all of them.`);
    return head + parts.join("\n\n");
  } catch {
    return "";
  }
}
