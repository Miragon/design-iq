/**
 * The decision-test sidecar as a use-case: read it, run it, write it.
 *
 *   processes/rabatt.dmn
 *   processes/rabatt.tests.yaml   ← `<stem>.tests.yaml`, next to the model
 *
 * Like the rest of the package it reads no file: the file I/O is the host's,
 * injected as a DecisionTestsStore. The Live Host's store reads and writes the live
 * document (and creates the file on the first save); a store on a folder on
 * disk reads and writes the file. What a save writes, which `decision:` key it
 * keeps, when it needs a baseVersion and what it answers is decided here, once.
 */
import type { DerivedDecision } from "@designiq/notations/derive";

import {
  notRunMessage,
  parseTestSuite,
  recordExpectations,
  runDecisionTests,
  serializeTestSuite,
  type SuiteOutcome,
  testsPathFor,
  type TestSuite,
  updateTestSuiteText,
} from "./tests.ts";

/**
 * Where a host keeps the test files. Every path is repo-relative (the one
 * testsPathFor names); the store owns the path gate, the spelling of the
 * concurrency token and every I/O error, which it throws as its own.
 *
 * - `read` gives the file's text and its token, or undefined when there is no
 *   file (a dangling link included: "no tests yet" is a normal state).
 * - `create` writes a file that is not there yet. It never writes through a
 *   link or over an existing file, and gives the token of the text it wrote,
 *   the one the caller needs for its NEXT save.
 * - `replace` is a compare-and-set on the token `read` gave. A stale one gives
 *   the host's own conflict object, which reaches the caller untouched. A host
 *   may merge a stale save instead (the Live Host does, line by line); the
 *   token it gives back then names the text the caller sent, not the merged
 *   file, so the caller's next save against it is merged again (the Live
 *   Host's PutContentResultWire.merged).
 */
export interface DecisionTestsStore<Conflict> {
  read(path: string): Promise<{ raw: string; baseVersion: string } | undefined>;
  create(path: string, text: string): Promise<{ baseVersion: string }>;
  replace(
    path: string,
    text: string,
    baseVersion: string,
  ): Promise<{ ok: true; baseVersion: string } | { ok: false; conflict: Conflict }>;
}

/** why the use-case refuses: a save of a test file that exists without its baseVersion, or a run, or a save that
 *  records, of a decision the engine does not evaluate (SuiteOutcome.refused) */
export type DecisionTestsErrorCode = "decision-tests/base-version-required" | "decision-tests/not-run";

/** a run or a save the use-case refuses: its stable code and its message, which a host
 *  passes on verbatim (the Live Host as an AppError, status 400) */
export class DecisionTestsError extends Error {
  readonly code: DecisionTestsErrorCode;

  constructor(code: DecisionTestsErrorCode, message: string) {
    super(message);
    this.name = "DecisionTestsError";
    this.code = code;
  }
}

/** the sidecar's live content + its concurrency token, or undefined when the
 *  decision has no test file yet */
async function readDecisionTests(
  store: Pick<DecisionTestsStore<unknown>, "read">,
  dmnPath: string,
): Promise<{ path: string; raw: string; baseVersion: string } | undefined> {
  const path = testsPathFor(dmnPath);
  const stored = await store.read(path);
  if (!stored) return undefined;
  return { path, raw: stored.raw, baseVersion: stored.baseVersion };
}

/** what get_decision_tests answers: the stored suite (raw, its token, parsed),
 *  or exists:false and the path a first save will create */
export type StoredTestsResult =
  | { exists: false; path: string; decisionPath: string }
  | { exists: true; decisionPath: string; path: string; raw: string; baseVersion: string; suite: TestSuite };

export async function storedTestsResult(
  store: Pick<DecisionTestsStore<unknown>, "read">,
  dmnPath: string,
): Promise<StoredTestsResult> {
  const stored = await readDecisionTests(store, dmnPath);
  if (!stored) return { exists: false, path: testsPathFor(dmnPath), decisionPath: dmnPath };
  return { exists: true, decisionPath: dmnPath, ...stored, suite: parseTestSuite(stored.raw, stored.path) };
}

export interface RunTestsResult extends SuiteOutcome {
  /** the sidecar the cases came from; null when they were passed inline */
  testsPath: string | null;
  baseVersion?: string;
}

/**
 * Run a decision's tests. `suite` overrides the sidecar (an agent trying cases
 * before committing to them); without it, a decision that has no sidecar comes
 * back as an empty, passing suite — "no tests" is not an error, it is a fact
 * the caller (and the coverage report) can act on. Cases the engine does not
 * run, as it does not evaluate the decision (SuiteOutcome.refused), are a
 * DecisionTestsError `decision-tests/not-run` that says why.
 */
export async function runTestsFor(
  store: Pick<DecisionTestsStore<unknown>, "read">,
  dmnPath: string,
  view: DerivedDecision,
  suite?: TestSuite,
): Promise<RunTestsResult> {
  if (suite) {
    return { ...ran(view, suite), testsPath: null };
  }
  const stored = await readDecisionTests(store, dmnPath);
  if (!stored) {
    return { ...ran(view, { cases: [] }), testsPath: null };
  }
  const parsed = parseTestSuite(stored.raw, stored.path);
  return { ...ran(view, parsed), testsPath: stored.path, baseVersion: stored.baseVersion };
}

/** runDecisionTests, with a refused run thrown (`decision-tests/not-run`) */
function ran(view: DerivedDecision, suite: TestSuite): SuiteOutcome {
  const outcome = runDecisionTests(view, suite);
  if (outcome.refused) {
    throw new DecisionTestsError("decision-tests/not-run", notRunMessage(suite.cases.length, outcome.refused));
  }
  return outcome;
}

export interface SaveTestsResult {
  path: string;
  baseVersion: string;
  created: boolean;
  outcome: SuiteOutcome;
}

/**
 * Write the sidecar. `record: true` first runs the suite and freezes the
 * result of every case that carries no expectation (golden master) — the one
 * legitimate way for a machine to author expectations, because it states what
 * the model does today rather than what it should do.
 *
 * Returns the store's conflict instead of writing when `baseVersion` is
 * stale, exactly like the model saves. A record on a decision the engine does
 * not evaluate (SuiteOutcome.refused) writes nothing: a DecisionTestsError
 * `decision-tests/not-run` that says why. A save that does not record writes,
 * and its `outcome` carries the refusal.
 */
export async function saveTestsFor<Conflict>(
  store: DecisionTestsStore<Conflict>,
  dmnPath: string,
  view: DerivedDecision,
  suite: TestSuite,
  opt: { baseVersion?: string; record?: boolean } = {},
): Promise<SaveTestsResult | { conflict: Conflict }> {
  const path = testsPathFor(dmnPath);

  // Callers write CASES — neither the MCP tool nor the widget has a field for
  // the suite's own `decision:` key. Carry the stored one over, or a save
  // would silently retarget the top-level expectations to mainDecisionOf(),
  // which is a DIFFERENT decision in a chained DRD.
  const stored = await readDecisionTests(store, dmnPath);
  const kept: TestSuite = suite.decision ? suite : { ...suite, ...storedDecision(stored) };
  let final = kept;
  if (opt.record) {
    const recorded = runDecisionTests(view, kept);
    if (recorded.refused) {
      throw new DecisionTestsError(
        "decision-tests/not-run",
        `the test cases are not run, so none is recorded: ${recorded.refused.message}`,
      );
    }
    final = recordExpectations(kept, recorded);
  }
  // into the stored text, not a fresh dump: its comments and the cases the save leaves
  // alone stay as they are, so the release diff shows what changed (finding 13)
  const yaml = stored ? updateTestSuiteText(stored.raw, final) : serializeTestSuite(final);
  const outcome = runDecisionTests(view, final);

  if (!stored) {
    // first write: the store creates the file, and its token is the one the
    // caller needs for its NEXT save
    const created = await store.create(path, yaml);
    return { path, baseVersion: created.baseVersion, created: true, outcome };
  }

  if (!opt.baseVersion) {
    throw new DecisionTestsError(
      "decision-tests/base-version-required",
      `${path} already exists — read it first (get_decision_tests) and pass its baseVersion`,
    );
  }
  const out = await store.replace(path, yaml, opt.baseVersion);
  if (!out.ok) return { conflict: out.conflict };
  return { path, baseVersion: out.baseVersion, created: false, outcome };
}

/** the `decision:` key of the stored sidecar, or `{}` — a file that no longer
 *  parses has none to carry over, and the save replacing it is the fix */
function storedDecision(stored: { raw: string; path: string } | undefined): { decision?: string } {
  try {
    const decision = stored ? parseTestSuite(stored.raw, stored.path).decision : undefined;
    return decision ? { decision } : {};
  } catch {
    return {};
  }
}
