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
 * and the decision's own tools, read only (model-visible, the Live Host's shapes
 * without the `xml` dry run, which would invite the model to send XML):
 *   simulateStoredDecision  simulate_decision
 *   analyzeStoredDecision   analyze_decision
 * and edit_model's behaviour diff (decisionBehaviour, the change loop's
 * ModelEditIo.behaviour, docs/local-designiq-phase-2.md PR 10): the stored cases
 * run on the decision before and after a change, in domain/decision-behaviour.ts's
 * words.
 *
 * stdout is the MCP protocol: @designiq/decisions loads inferno, whose development
 * build announces itself with console.info, on stdout. So the package is loaded
 * on first use only (loadDecisions), with console.info sent to stderr meanwhile,
 * as the validator's --decisions does.
 */
import type { ContentConflictWire } from "@designiq/contracts/live-host";
import type * as CoreModule from "@designiq/decisions";
import type * as GateModule from "@designiq/decisions/gate";
import type * as SidecarModule from "@designiq/decisions/sidecar";
import type * as TestsModule from "@designiq/decisions/tests";
import type { BehaviourDiff } from "@designiq/model-engines";
import { byExtension } from "@designiq/notations";
import { type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

import {
  BEHAVIOUR_BUDGET,
  behaviourLines,
  type CaseRun,
  caseWeight,
  notRun,
  overBudget,
  shapeOf,
  type StoredCase,
  UNREADABLE_TESTS,
} from "../domain/decision-behaviour.ts";
import { Refusal } from "../domain/refusal.ts";
import { diagnosticLine, sanitizeFinding } from "../domain/sanitize.ts";
import type { DecisionReader } from "../ports/decision-reader.ts";
import { readNamed } from "./agent-presence.ts";
import type { RepoContext } from "./context.ts";

export interface DecisionsModules {
  /** simulateDecision, analyzeDecision */
  readonly core: typeof CoreModule;
  readonly sidecar: typeof SidecarModule;
  readonly gate: typeof GateModule;
  readonly tests: typeof TestsModule;
}

let loading: Promise<DecisionsModules> | undefined;

/** @designiq/decisions, loaded once, with inferno's stdout announcement sent to stderr */
export function loadDecisions(): Promise<DecisionsModules> {
  loading ??= quietly(async () => {
    const [core, sidecar, gate, tests] = await Promise.all([
      import("@designiq/decisions"),
      import("@designiq/decisions/sidecar"),
      import("@designiq/decisions/gate"),
      import("@designiq/decisions/tests"),
    ]);
    return { core, sidecar, gate, tests };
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

/** the decision view of a DMN text as the decision tools read it, null when it does not read as a decision */
function readView(dmnPath: string, text: string): DerivedDecision | null {
  let graph;
  try {
    graph = extractModelGraph(dmnPath, text);
  } catch {
    return null;
  }
  return graph && graph.notation === "dmn" ? deriveDecision(graph) : null;
}

/**
 * A stored decision read on the calling thread: what the change worker does where
 * src/server.ts hands it in (RepoContext.decisions, WorkerRunner.decisionView and
 * decisionAnalysis), the same steps
 */
export const INLINE_DECISIONS: DecisionReader = {
  view: async (path, text) => readView(path, text),
  async analysis(path, text) {
    const view = readView(path, text);
    if (!view) return null;
    const { core } = await loadDecisions();
    return core.analyzeDecision(view);
  },
};

/** the text of a .dmn of the repository, with its version */
async function storedDmn(
  ctx: RepoContext,
  dmnPath: string,
): Promise<{ text: string; path: string; baseVersion: string }> {
  if (byExtension(dmnPath)?.id !== "dmn")
    throw new Refusal("decision/not-dmn", `Refused: ${dmnPath} is not a DMN decision (.dmn).`);
  const stored = await readNamed(ctx, dmnPath);
  return { text: stored.content, path: stored.path, baseVersion: stored.baseVersion };
}

const unreadable = (dmnPath: string): Refusal =>
  new Refusal("decision/unreadable", `Refused: ${dmnPath} does not read as DMN; validate says why.`);

/** the decision view of a .dmn of the repository */
async function decisionView(ctx: RepoContext, dmnPath: string): Promise<DerivedDecision> {
  return (await storedDecision(ctx, dmnPath)).view;
}

/**
 * The decision view of a .dmn of the repository, with the version it was derived
 * from: read where the context says (the change worker, off this thread), else here
 */
async function storedDecision(
  ctx: RepoContext,
  dmnPath: string,
): Promise<{ view: DerivedDecision; path: string; baseVersion: string }> {
  const { text, path, baseVersion } = await storedDmn(ctx, dmnPath);
  const view = await (ctx.decisions ?? INLINE_DECISIONS).view(dmnPath, text);
  if (!view) throw unreadable(dmnPath);
  return { view, path, baseVersion };
}

/**
 * simulate_decision (model-visible): one scenario through the whole DRD in
 * dependency order; the Live Host's answer without its `xml` dry run. A decision
 * the engine does not evaluate (a FEEL text or a name too long for it:
 * @designiq/decisions/feel-size) is refused `decision/not-evaluated` in the
 * engine's words, which name the text by its ids and never quote it.
 */
export async function simulateStoredDecision(
  ctx: RepoContext,
  dmnPath: string,
  given: CoreModule.Scenario,
): Promise<{ path: string; baseVersion: string } & CoreModule.SimulationResult> {
  const { view, path, baseVersion } = await storedDecision(ctx, dmnPath);
  const { core } = await loadDecisions();
  try {
    return { path, baseVersion, ...core.simulateDecision(view, given) };
  } catch (e) {
    if (!(e instanceof core.DecisionTooLarge)) throw e;
    throw new Refusal("decision/not-evaluated", `Refused: ${dmnPath}: ${e.message}.`, undefined, { reason: e.reason });
  }
}

/**
 * analyze_decision (model-visible): the static checks that need no test data
 * and the value candidates per variable; the Live Host's answer without `xml`.
 * The read and the analysis run where the context says (the change worker: near
 * the size cap they take seconds), else here.
 */
export async function analyzeStoredDecision(
  ctx: RepoContext,
  dmnPath: string,
): Promise<{ path: string; baseVersion: string } & CoreModule.DecisionAnalysis> {
  const { text, path, baseVersion } = await storedDmn(ctx, dmnPath);
  const analysis = await (ctx.decisions ?? INLINE_DECISIONS).analysis(dmnPath, text);
  if (!analysis) throw unreadable(dmnPath);
  return { path, baseVersion, ...analysis };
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
    // the engine's sentence, in the form of every refusal of a decision tool (simulate_decision's included)
    if (e instanceof sidecar.DecisionTestsError) throw new Refusal(e.code, `Refused: ${dmnPath}: ${e.message}.`);
    throw e;
  }
}

/**
 * run_decision_tests (model-visible): the stored suite, or `suite` passed inline,
 * run against the decision; the result holds parsed cases, never the YAML. A test
 * file that does not read is refused with its rule id and line only; cases the
 * engine does not run (`decision-tests/not-run`) in the engine's words.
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
    // the engine's sentence, in the form of every refusal of a decision tool (simulate_decision's included)
    if (e instanceof sidecar.DecisionTestsError) throw new Refusal(e.code, `Refused: ${dmnPath}: ${e.message}.`);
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

/** the decision view of a DMN text, or undefined when it does not read as one */
function viewOf(dmnPath: string, text: string): DerivedDecision | undefined {
  try {
    return readView(dmnPath, text) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * edit_model's behaviour diff (ModelEditIo.behaviour): every stored case of the
 * decision's test file run on `before` and on `after`, in words, or undefined for a
 * path that is no decision and a decision without stored cases. A test file that
 * does not read is one fixed line and no case (validate names its line). A text
 * that does not read as DMN fails every case on it, so a case that passed before
 * turns red.
 *
 * Bounded (BEHAVIOUR_BUDGET): the cases times the FEEL steps each run reads, of
 * both texts; over it, no case runs and the change is refused (unrun "budget").
 * Each text is read once, the one after the change first, so near the size cap,
 * where that one alone exceeds the budget, the text before it is never read. A
 * change that leaves the text as it was (an accept alone) runs the cases once.
 *
 * A text the engine does not evaluate (DecisionTooLarge: a FEEL text or a name
 * too long for it) runs no case. After a change, where the text before it ran
 * them, that is unrun "budget" too: the change is refused, never saved
 * unchecked. Where the engine evaluated neither text, one line says so and the
 * change goes on (validate reports decision/tests-not-run); where only the text
 * before it, its cases count as failing there, as on a text that does not read.
 */
export async function decisionBehaviour(
  ctx: RepoContext,
  dmnPath: string,
  before: string,
  after: string,
): Promise<BehaviourDiff | undefined> {
  if (byExtension(dmnPath)?.id !== "dmn") return undefined;
  const { core, tests } = await loadDecisions();
  const stored = await ctx.store.readTests(ctx.repo, tests.testsPathFor(dmnPath));
  if (stored === undefined) return undefined;
  let suite: TestsModule.TestSuite;
  try {
    suite = tests.parseTestSuite(stored.content);
  } catch {
    return { lines: [UNREADABLE_TESTS], cases: [], newlyFailing: [], unrun: "unreadable" };
  }
  if (suite.cases.length === 0) return undefined;
  const names = suite.cases.map((c) => c.name);
  const same = before === after;
  const over = (weight: number): BehaviourDiff => ({
    lines: [overBudget(suite.cases.length, weight)],
    cases: names,
    newlyFailing: [],
    unrun: "budget",
  });
  const afterView = viewOf(dmnPath, after);
  let weight = suite.cases.length * caseWeight(afterView);
  if (weight > BEHAVIOUR_BUDGET) return over(weight);
  const beforeView = same ? afterView : viewOf(dmnPath, before);
  if (!same) weight += suite.cases.length * caseWeight(beforeView);
  if (weight > BEHAVIOUR_BUDGET) return over(weight);

  const runs = (
    view: DerivedDecision | undefined,
  ): { runs: CaseRun[]; shapes: Map<string, string>; reads: Set<string>; refused?: string } => {
    const failing = (): CaseRun[] => {
      const run: CaseRun = { status: "fail", failures: [], unknownInputs: [], missingInputs: [], result: "" };
      return suite.cases.map(() => run);
    };
    if (view === undefined) return { runs: failing(), shapes: new Map(), reads: new Set() };
    const outcome = tests.runDecisionTests(view, suite);
    if (outcome.refused) {
      return { runs: failing(), shapes: new Map(), reads: new Set(), refused: outcome.refused.message };
    }
    // what the engine hands a decision: the input data its requirements name, and a variable its cells read that
    // no input data binds (toDrdModel); an input data nothing connects is in the runs, read by none
    const required = new Set(view.decisions.flatMap((d) => d.requires.inputData));
    const reads = core
      .decisionVariables(view)
      .filter((v) => v.source === "free" || required.has(v.id))
      .map((v) => v.name);
    return {
      runs: outcome.cases.map((c) => ({
        status: c.status,
        failures: c.failures,
        unknownInputs: c.unknownInputs,
        missingInputs: c.missingInputs,
        result: JSON.stringify([c.actual.value, c.actual.rules]),
      })),
      shapes: new Map(view.decisions.map((d) => [d.id, shapeOf(d)])),
      reads: new Set(reads),
    };
  };
  const was = runs(beforeView);
  const is = same ? was : runs(afterView);
  if (is.refused !== undefined) {
    const when = was.refused !== undefined ? "both" : "after";
    return {
      lines: [notRun(suite.cases.length, when, is.refused)],
      cases: names,
      newlyFailing: [],
      ...(when === "after" ? { unrun: "budget" as const } : {}),
    };
  }
  const view = afterView ?? beforeView;
  const main = suite.decision ?? (view ? tests.mainDecisionOf(view) : undefined) ?? "";
  const cases: StoredCase[] = suite.cases.map((c) => ({
    name: c.name,
    expects: [
      ...(c.expect && "value" in c.expect ? [main] : []),
      ...Object.entries(c.expect?.decisions ?? {}).flatMap(([id, want]) => ("value" in want ? [id] : [])),
    ],
  }));
  const { lines, newlyFailing } = behaviourLines({
    cases,
    before: was.runs,
    after: is.runs,
    shapes: { before: was.shapes, after: is.shapes },
    reads: { before: was.reads, after: is.reads },
  });
  return { lines, cases: names, newlyFailing };
}
