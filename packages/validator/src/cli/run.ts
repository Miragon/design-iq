/**
 * The CLI (designiq-validate; src/cli.ts is its entry): its options, a run over a checkout (the
 * folder's checks, each model's, and with --decisions each decision's gate) and its report, as
 * text or as one JSON object, each finding with its message or without it (--sanitize).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cliRoot, notContentRepoError } from "@designiq/notations/cli";

import { checkModel } from "../check.ts";
import { errorText, type Finding, type Severity } from "../finding.ts";
import { type CheckContext, checkFolder, discoverFolder, idsOf } from "../folder.ts";
import { decisionGateOf } from "./decision-gate.ts";

export const CLI_USAGE = `Usage: designiq-validate [--root <dir>] [--decisions] [--format text|json] [--sanitize] [<model-id>]

Validates a designIQ content repository: the checkout at --root (default: the
current directory), whose root designiq.yml names the models folder. Reads the
checkout as data and runs none of its code.

  <model-id>       check one model only (its file stem)
  --root <dir>     the checkout to validate
  --decisions      also run the decision gate on every .dmn: the FEEL analysis
                   (invalid FEEL, rules that never decide, dead requirements)
                   and the test cases in <decision>.tests.yaml next to it; a
                   failing case is an ERROR (rule ids decision/...)
  --format json    one JSON object on stdout: { ok, errors, warnings, checked,
                   findings: [{ severity, ruleId, file, message }] }
  --sanitize       print each finding as its severity, file, line and rule id,
                   without its message, which may quote model source (for an
                   AI assistant's tools); the summary and exit code stay
  --help, -h       this text
  --version, -v    the validator's version

Exit code: 0 no errors (warnings allowed), 1 errors found, 2 wrong usage.`;

/** what --format json prints: the run as one object, each finding with its rule id */
export interface CliReport {
  ok: boolean;
  root: string;
  errors: number;
  warnings: number;
  checked: { processes: number; decisions: number; others: number };
  /** with --decisions: the decision test cases run, how many of them failed, and the cases the engine did not run as
   *  it does not evaluate their decision (decision/tests-not-run; only where there are any) */
  decisionCases?: { run: number; failed: number; notRun?: number };
  /** with --sanitize: without their messages */
  findings: (Finding | SanitizedFinding)[];
}

/** a finding as --sanitize shows it: no message, the line its message names as a number */
export interface SanitizedFinding {
  severity: Severity;
  ruleId: string;
  file: string;
  line?: number;
}

/**
 * A finding without its message (--sanitize). Parsers quote their input, and the
 * validator passes such messages on, so of the message only a line number it
 * names survives ("line 3", "lines 3, 5", "Line: 3"), and a rule id of another
 * shape than family/rule becomes "unknown/rule".
 */
export function sanitizedFinding(f: Finding): SanitizedFinding {
  const at = /\blines? (\d+)/i.exec(f.message) ?? /\bLine: ?(\d+)/.exec(f.message);
  return {
    severity: f.severity,
    ruleId: /^[a-z0-9-]+\/[a-z0-9-]+$/.test(f.ruleId) ? f.ruleId : "unknown/rule",
    file: f.file,
    ...(at ? { line: Number(at[1]) } : {}),
  };
}

/** one --sanitize line: `[ERROR] processes/order.bpmn line 12: bpmn/flow` */
export function sanitizedLine(f: Finding): string {
  const s = sanitizedFinding(f);
  return `[${s.severity}] ${s.file}${s.line !== undefined ? ` line ${s.line}` : ""}: ${s.ruleId}`;
}

/** what ends a run of the CLI (exitWith): its exit code is set, and runCli returns */
class CliExit extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`designiq-validate ends with exit code ${code}`);
    this.code = code;
  }
}

/**
 * Ends a run of the CLI with `code`: the process ends once stdout and stderr have
 * taken what the run wrote. On a pipe they write asynchronously, and a
 * process.exit right after the report dropped what still waited: `| wc -c`
 * counted 65,627 bytes of a report of 600 MB, without its summary line (issue #576).
 */
function exitWith(code: number): never {
  process.exitCode = code;
  throw new CliExit(code);
}

/** whether stdout's reader is gone (a write failed): the report writes no more */
let stdoutGone = false;

/**
 * Takes the write errors of stdout for the run. A reader that closes the pipe
 * before the report ends (`| head -1`, `| grep -q`) fails the next write with
 * EPIPE, emitted a tick later: unheard, it ended the process with a stack trace
 * and exit 1, also for a repository without errors. Such an error ends the
 * report, and the exit code stays the report's own; another one is said on
 * stderr.
 */
function stdoutFailed(e: NodeJS.ErrnoException): void {
  stdoutGone = true;
  if (e.code !== "EPIPE") console.error(`designiq-validate: the report could not be written: ${e.message}`);
}

/**
 * One line of the text report on stdout. While a pipe has not taken what came
 * before (stdout's buffer is full), the next line waits, so a report of several
 * hundred megabytes is not held whole in memory; a reader that closes the pipe
 * ends the wait and the report (stdoutFailed).
 */
async function reportLine(line: string): Promise<void> {
  if (stdoutGone) return;
  console.log(line);
  const out = process.stdout;
  if (!out.writableNeedDrain || out.destroyed) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      out.off("drain", done);
      out.off("close", done);
      out.off("error", done);
      resolve();
    };
    out.on("drain", done);
    out.on("close", done);
    out.on("error", done);
  });
}

/** the CLI's options, out of argv (which keeps the rest: the model id) */
function cliOptions(argv: string[]): {
  format: "text" | "json";
  help: boolean;
  version: boolean;
  decisions: boolean;
  sanitize: boolean;
} {
  const opts = { format: "text" as "text" | "json", help: false, version: false, decisions: false, sanitize: false };
  for (let i = 0; i < argv.length;) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--version" || arg === "-v") opts.version = true;
    else if (arg === "--decisions") opts.decisions = true;
    else if (arg === "--sanitize") opts.sanitize = true;
    else if (arg === "--format" || arg.startsWith("--format=")) {
      const value = arg === "--format" ? argv[i + 1] : arg.slice("--format=".length);
      if (value !== "text" && value !== "json") {
        console.error(`--format takes text or json, got ${value === undefined ? "nothing" : `'${value}'`}`);
        exitWith(2);
      }
      opts.format = value;
      argv.splice(i, arg === "--format" ? 2 : 1);
      continue;
    } else if (arg.startsWith("-") && arg !== "--root") {
      console.error(`unknown option '${arg}'\n\n${CLI_USAGE}`);
      exitWith(2);
    } else {
      i += arg === "--root" ? 2 : 1;
      continue;
    }
    argv.splice(i, 1);
  }
  return opts;
}

/**
 * The CLI: validates the checkout and writes the report, then returns with
 * process.exitCode set (0 without errors, 1 with errors, 2 for wrong usage);
 * the process ends once stdout has taken the report.
 */
export async function runCli(meta: { version?: string } = {}): Promise<void> {
  if (!process.stdout.listeners("error").includes(stdoutFailed)) process.stdout.on("error", stdoutFailed);
  try {
    await cliRun(meta);
  } catch (e) {
    if (!(e instanceof CliExit)) throw e;
  }
}

/** one run: the options, discovery, the folder's checks and each model's, then the report */
async function cliRun(meta: { version?: string }): Promise<void> {
  const argv = process.argv.slice(2);
  const { format, help, version, decisions: withDecisions, sanitize } = cliOptions(argv);
  if (help) {
    console.log(CLI_USAGE);
    exitWith(0);
  }
  if (version) {
    console.log(meta.version ?? "unknown");
    exitWith(0);
  }
  /** content root: the checkout being validated (defaults to the cwd) */
  const ROOT = cliRoot(argv);
  /** optional single-model filter (a model file stem) */
  const only = argv[0];
  /** in --format json, a run that cannot check anything still answers with one object */
  const refuse = (ruleId: string, file: string, message: string, text: string[]): never => {
    if (format === "json") {
      const report: CliReport = {
        ok: false,
        root: ROOT,
        errors: 1,
        warnings: 0,
        checked: { processes: 0, decisions: 0, others: 0 },
        findings: [{ severity: "ERROR", ruleId, file, message }],
      };
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const line of text) console.error(line);
    }
    exitWith(1);
  };

  const folder = await discoverFolder(ROOT);
  if (!folder) {
    const line = notContentRepoError(ROOT);
    return refuse("content/not-a-content-repo", ".", line.slice(`[ERROR] ${ROOT}: `.length), [
      line,
      "\n1 error(s), 0 warning(s) — FAIL (0 model(s) checked)",
    ]);
  }
  const { modelsFolder, models, duplicates } = folder;
  const all = models.filter((m) => m.notation === "bpmn");
  const allDecisions = models.filter((m) => m.notation === "dmn");
  const allOthers = models.filter((m) => m.notation !== "bpmn" && m.notation !== "dmn");
  const processes = only ? all.filter((p) => p.id === only) : all;
  const decisions = only ? allDecisions.filter((d) => d.id === only) : allDecisions;
  const others = only ? allOthers.filter((m) => m.id === only) : allOthers;
  if (only && processes.length === 0 && decisions.length === 0 && others.length === 0) {
    const available = models.map((m) => m.id).join(", ") || "(none)";
    const message = `unknown model '${only}'. Available: ${available}`;
    return refuse("content/unknown-model", only, message, [`[ERROR] ${message}`]);
  }

  // a file a model of the same notation and stem shadows: an ERROR of the
  // folder's, and the file is checked all the same (review M11)
  const shadowed = only ? duplicates.filter((d) => d.id === only) : duplicates;
  const findings = await checkFolder(ROOT, modelsFolder, shadowed);
  const repo = { modelIds: idsOf(models), models, modelsFolder };
  const checking = [...processes, ...decisions, ...others, ...shadowed];
  const decisionCases = await checkModels(ROOT, checking, repo, withDecisions, findings);

  findings.sort((a, b) => a.file.localeCompare(b.file));
  const errorCount = findings.filter((f) => f.severity === "ERROR").length;
  const warnCount = findings.length - errorCount;
  const run: Run = {
    root: ROOT,
    errors: errorCount,
    warnings: warnCount,
    checked: { processes: processes.length, decisions: decisions.length, others: others.length },
    ...(withDecisions ? { decisionCases } : {}),
    findings,
  };
  if (format === "json") reportJson(run, sanitize);
  await reportText(run, sanitize);
}

/** the decision test cases a run with --decisions ran (CliReport.decisionCases) */
type DecisionCases = NonNullable<CliReport["decisionCases"]>;

/**
 * Each of `models` read and checked (checkModel) with what the run knows of the repo, and with
 * --decisions each decision's gate: their findings go into `findings`, a model's in a row.
 * Returns the decision test cases the gates ran.
 */
async function checkModels(
  root: string,
  models: ReadonlyArray<{ path: string; notation: string }>,
  repo: Omit<CheckContext, "path" | "notation">,
  withDecisions: boolean,
  findings: Finding[],
): Promise<DecisionCases> {
  const decisionCases: DecisionCases = { run: 0, failed: 0 };
  for (const model of models) {
    // the scan's path labels the findings: repo-relative and "/"-separated on
    // every platform, where an absolute or a relative() path would carry "\"
    // on Windows (review M15)
    let raw: string;
    try {
      raw = readFileSync(resolve(root, model.path), "utf8");
    } catch (e) {
      findings.push({ severity: "ERROR", ruleId: "content/unreadable", file: model.path, message: errorText(e) });
      continue;
    }
    const found = checkModel(raw, { path: model.path, ...repo }) ?? [];
    // one at a time: a file's findings as the arguments of one push overflowed the stack past about 125,000
    for (const f of found) findings.push(f);
    // the decision gate reads a DMN the model checks could read: an ERROR
    // dmn/xml (the file is no XML a reader takes) says all there is to say
    if (withDecisions && model.notation === "dmn" && !found.some((f) => f.ruleId === "dmn/xml")) {
      const gate = await decisionGateOf(root, model.path, raw);
      for (const f of gate.findings) findings.push(f);
      decisionCases.run += gate.cases;
      decisionCases.failed += gate.failedCases;
      if (gate.notRun !== undefined) decisionCases.notRun = (decisionCases.notRun ?? 0) + gate.notRun;
    }
  }
  return decisionCases;
}

/** what a run found, for its report */
interface Run {
  root: string;
  errors: number;
  warnings: number;
  checked: CliReport["checked"];
  /** with --decisions */
  decisionCases?: DecisionCases;
  /** sorted by file */
  findings: Finding[];
}

/** --format json: the run as one object on stdout (CliReport), and its exit code */
function reportJson(run: Run, sanitize: boolean): never {
  const { errors: errorCount, warnings: warnCount, checked, decisionCases } = run;
  const report: CliReport = {
    ok: errorCount === 0,
    root: run.root,
    errors: errorCount,
    warnings: warnCount,
    checked,
    ...(decisionCases ? { decisionCases } : {}),
    findings: run.findings.map((f) =>
      sanitize ? sanitizedFinding(f) : { severity: f.severity, ruleId: f.ruleId, file: f.file, message: f.message },
    ),
  };
  let json: string;
  try {
    json = JSON.stringify(report, null, 2);
  } catch (e) {
    // past the 512 MiB a string holds: one object that says so, its counts and what was checked
    if (!(e instanceof RangeError)) throw e;
    // one model at a time helps only where the run checked more than one
    const models = checked.processes + checked.decisions + checked.others;
    const message =
      `the report is too large for one JSON string (${errorCount} error(s), ${warnCount} warning(s)); ` +
      `run with --format text, which writes it line by line${models > 1 ? ", or validate one model at a time" : ""}`;
    console.error(`designiq-validate: ${message}`);
    const refusal = { severity: "ERROR" as const, ruleId: "report/too-large", file: "." };
    const tooLarge: CliReport = {
      ...report,
      ok: false,
      errors: errorCount + 1,
      findings: [sanitize ? refusal : { ...refusal, message }],
    };
    console.log(JSON.stringify(tooLarge, null, 2));
    exitWith(1);
  }
  console.log(json);
  exitWith(errorCount === 0 ? 0 : 1);
}

/** the text report: a line per finding, then the summary line, and its exit code */
async function reportText(run: Run, sanitize: boolean): Promise<never> {
  const { errors: errorCount, warnings: warnCount, decisionCases } = run;
  for (const f of run.findings) {
    await reportLine(sanitize ? sanitizedLine(f) : `[${f.severity}] ${f.file}: ${f.message}`);
  }
  const verdict = errorCount === 0 ? "OK" : "FAIL";
  const checked = [
    `${run.checked.processes} process(es)`,
    ...(run.checked.decisions > 0 ? [`${run.checked.decisions} decision(s)`] : []),
    ...(run.checked.others > 0 ? [`${run.checked.others} other model(s)`] : []),
  ].join(", ");
  const cases = decisionCases
    ? `, ${decisionCases.run} decision test case(s) run${decisionCases.failed > 0 ? `, ${decisionCases.failed} failed` : ""}` +
      (decisionCases.notRun !== undefined ? `, ${decisionCases.notRun} not run` : "")
    : "";
  await reportLine(`\n${errorCount} error(s), ${warnCount} warning(s) — ${verdict} (${checked} checked${cases})`);
  exitWith(errorCount === 0 ? 0 : 1);
}
