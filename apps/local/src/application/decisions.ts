/**
 * DMN in phase 1 (docs/local-designiq-design.md#dmn-in-phase-1): Claude reads,
 * simulates, analyzes and runs the tests; a person edits, in the widget, its test
 * suite too. The decision-test use-case is @designiq/decisions/sidecar's, run
 * through a DecisionTestsStore over the content store, so both servers answer in
 * one wire shape:
 *   getDecisionTests   get_decision_tests (app-only: it carries the YAML)
 *   saveDecisionTests  save_decision_tests (app-only)
 *   runDecisionTests   run_decision_tests (model-visible: parsed cases, never YAML;
 *                      a test file that does not read is a sanitized refusal)
 *
 * stdout is the MCP protocol: @designiq/decisions loads inferno, whose development
 * build announces itself with console.info, on stdout. So the package is loaded
 * on first use only (loadDecisions), with console.info sent to stderr meanwhile,
 * as the validator's --decisions does.
 */
import type { ContentConflictWire } from "@designiq/contracts/live-host";
import type * as GateModule from "@designiq/decisions/gate";
import type * as SidecarModule from "@designiq/decisions/sidecar";
import type * as TestsModule from "@designiq/decisions/tests";
import { byExtension } from "@designiq/notations";
import { type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import { Refusal } from "../domain/refusal.ts";
import { diagnosticLine, sanitizeFinding } from "../domain/sanitize.ts";
import type { RepoContext } from "./context.ts";

export interface DecisionsModules {
  readonly sidecar: typeof SidecarModule;
  readonly gate: typeof GateModule;
  readonly tests: typeof TestsModule;
}

let loading: Promise<DecisionsModules> | undefined;

/** @designiq/decisions, loaded once, with inferno's stdout announcement sent to stderr */
export function loadDecisions(): Promise<DecisionsModules> {
  loading ??= quietly(async () => {
    const [sidecar, gate, tests] = await Promise.all([
      import("@designiq/decisions/sidecar"),
      import("@designiq/decisions/gate"),
      import("@designiq/decisions/tests"),
    ]);
    return { sidecar, gate, tests };
  });
  return loading;
}

/** `load` with console.info sent to stderr: nothing but the MCP transport may write to stdout */
async function quietly<T>(load: () => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-console -- not a log call: the guard that keeps a dependency's console.info off stdout
  const info = console.info;
  // eslint-disable-next-line no-console -- see above
  console.info = (...args: unknown[]) => console.error(...args);
  try {
    return await load();
  } finally {
    // eslint-disable-next-line no-console -- see above
    console.info = info;
  }
}

/** the decision tests of one repository, through the content store's gate, lock and compare-and-set */
export function decisionTestsStore(ctx: RepoContext): SidecarModule.DecisionTestsStore<ContentConflictWire> {
  return {
    async read(path) {
      const stored = await ctx.store.readTests(ctx.repo, path);
      return stored ? { raw: stored.content, baseVersion: stored.baseVersion } : undefined;
    },
    async create(path, text) {
      return { baseVersion: (await ctx.store.createTests(ctx.repo, path, text)).baseVersion };
    },
    async replace(path, text, baseVersion) {
      return ctx.store.replaceTests(ctx.repo, path, text, baseVersion);
    },
  };
}

/** the decision view of a .dmn of the repository */
async function decisionView(ctx: RepoContext, dmnPath: string): Promise<DerivedDecision> {
  if (byExtension(dmnPath)?.id !== "dmn")
    throw new Refusal("decision/not-dmn", `Refused: ${dmnPath} is not a DMN decision (.dmn).`);
  const stored = await ctx.store.read(ctx.repo, dmnPath);
  let graph;
  try {
    graph = extractModelGraph(dmnPath, stored.content);
  } catch {
    graph = undefined;
  }
  if (!graph || graph.notation !== "dmn") {
    throw new Refusal("decision/unreadable", `Refused: ${dmnPath} does not read as DMN; validate says why.`);
  }
  return deriveDecision(graph);
}

/** get_decision_tests (app-only): the stored suite with its YAML and token, or exists: false */
export async function getDecisionTests(ctx: RepoContext, dmnPath: string): Promise<SidecarModule.StoredTestsResult> {
  if (byExtension(dmnPath)?.id !== "dmn")
    throw new Refusal("decision/not-dmn", `Refused: ${dmnPath} is not a DMN decision (.dmn).`);
  await ctx.store.read(ctx.repo, dmnPath);
  const { sidecar } = await loadDecisions();
  return sidecar.storedTestsResult(decisionTestsStore(ctx), dmnPath);
}

/** save_decision_tests (app-only): the suite written next to the decision; the store's conflict on a stale baseVersion */
export async function saveDecisionTests(
  ctx: RepoContext,
  dmnPath: string,
  suite: TestsModule.TestSuite,
  opts: { baseVersion?: string; record?: boolean } = {},
): Promise<SidecarModule.SaveTestsResult | { conflict: ContentConflictWire }> {
  const view = await decisionView(ctx, dmnPath);
  const { sidecar } = await loadDecisions();
  try {
    return await sidecar.saveTestsFor(decisionTestsStore(ctx), dmnPath, view, suite, opts);
  } catch (e) {
    if (e instanceof sidecar.DecisionTestsError) throw new Refusal(e.code, e.message);
    throw e;
  }
}

/**
 * run_decision_tests (model-visible): the stored suite, or `suite` passed inline,
 * run against the decision; the result holds parsed cases, never the YAML. A test
 * file that does not read is refused with its rule id and line only.
 */
export async function runDecisionTests(
  ctx: RepoContext,
  dmnPath: string,
  suite?: TestsModule.TestSuite,
): Promise<SidecarModule.RunTestsResult & { decisionPath: string }> {
  const view = await decisionView(ctx, dmnPath);
  const { sidecar, tests } = await loadDecisions();
  try {
    return { decisionPath: dmnPath, ...(await sidecar.runTestsFor(decisionTestsStore(ctx), dmnPath, view, suite)) };
  } catch (e) {
    if (e instanceof Refusal) throw e;
    // parseTestSuite quotes the YAML in its message: keep the rule id and the line only
    const testsPath = tests.testsPathFor(dmnPath);
    const line = diagnosticLine(
      sanitizeFinding({
        severity: "ERROR",
        ruleId: "decision/tests-invalid",
        file: testsPath,
        message: e instanceof Error ? e.message : String(e),
      }),
    );
    throw new Refusal("decision/tests-invalid", `Refused: ${testsPath}: ${line}`);
  }
}
