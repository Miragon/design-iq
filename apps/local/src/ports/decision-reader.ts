/**
 * Where a stored decision is read for the decision tools (application/decisions.ts):
 * its view (simulate_decision, run_decision_tests, save_decision_tests) or the
 * view's analysis (analyze_decision, which the decision modeler's Checks card calls
 * on every load and after its saves). Near the size cap the read takes most of a
 * second and the analysis more, so src/server.ts hands in the change worker's
 * (@designiq/model-engines WorkerRunner.decisionView and decisionAnalysis), off the
 * server's thread (docs/local-designiq-phase-2.md, G9); without one (a test that
 * builds its own context) both run on the calling thread. Null: the text does not
 * read as a decision.
 */
import type { DecisionAnalysis } from "@designiq/decisions/analyze";
import type { DerivedDecision } from "@designiq/notations/derive";

export interface DecisionReader {
  view(path: string, text: string): Promise<DerivedDecision | null>;
  analysis(path: string, text: string): Promise<DecisionAnalysis | null>;
}
