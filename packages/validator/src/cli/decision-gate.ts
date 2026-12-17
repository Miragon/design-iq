/**
 * The CLI's decision gate (--decisions): the FEEL analysis of each .dmn and the test cases in the
 * <decision>.tests.yaml next to it, read from the checkout as data. The gate's modules (and the
 * FEEL engine under them) load on the first decision, never with the library.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { errorText, type Finding } from "../finding.ts";

let gateModules: ReturnType<typeof loadDecisionGate> | undefined;

/**
 * The decision gate's modules. The engine under them loads inferno (its
 * dmn-js add-on's UI), whose development build announces itself with
 * console.info, on stdout, which carries the report (`--format json` is one
 * JSON object there): the announcement goes to stderr instead.
 */
async function loadDecisionGate() {
  const info = console.info;
  console.info = (...args: unknown[]) => console.error(...args);
  try {
    const [{ checkDecision }, { testsPathFor }] = await Promise.all([
      import("@designiq/decisions/gate"),
      import("@designiq/decisions/tests"),
    ]);
    return { checkDecision, testsPathFor };
  } finally {
    console.info = info;
  }
}

/**
 * Why the test file `file` of a decision in the checkout at `root` is not
 * read, or undefined when it may be (or does not exist: lstat throws ENOENT).
 * No link in a content repo leads out of it (walkTree lists no linked model,
 * the Live Host writes no tests through one): a link at the path, a dangling
 * one included, is no test file, and neither is a file a linked folder puts
 * outside the checkout. Read, its text would come back in the error a file
 * that is no YAML gets, in the log of the CI that runs the gate.
 */
function testsRefusal(root: string, file: string): string | undefined {
  if (!lstatSync(file).isFile()) return "is no regular file (a symlink?): the test cases are not read through it";
  const rel = relative(realpathSync(root), realpathSync(file));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return "lies outside the repository through a symlink: the test cases are not read through it";
  }
  return undefined;
}

/**
 * The decision gate (--decisions) of the .dmn at `path`: its FEEL analysis
 * and the test cases next to it (@designiq/decisions/gate, the computation
 * the Live Host and the DMN editor run). Loaded on demand: the FEEL engine is
 * no part of the library or of a run without the flag.
 */
export async function decisionGateOf(
  root: string,
  path: string,
  dmn: string,
): Promise<{ findings: Finding[]; cases: number; failedCases: number; notRun?: number }> {
  const { checkDecision, testsPathFor } = await (gateModules ??= loadDecisionGate());
  const testsPath = testsPathFor(path);
  const invalid = (message: string) => ({
    findings: [{ severity: "ERROR" as const, ruleId: "decision/tests-invalid", file: testsPath, message }],
    cases: 0,
    failedCases: 0,
  });
  let tests: string | undefined;
  try {
    const file = resolve(root, testsPath);
    const refused = testsRefusal(root, file);
    if (refused) return invalid(refused);
    tests = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return invalid(errorText(e));
  }
  try {
    return checkDecision(path, dmn, tests);
  } catch (e) {
    // the gate of one decision that fails ends no run: it is that file's ERROR
    return {
      findings: [{ severity: "ERROR", ruleId: "decision/unreadable", file: path, message: errorText(e) }],
      cases: 0,
      failedCases: 0,
    };
  }
}
