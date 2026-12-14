/**
 * DMN (docs/local-designiq-design.md#dmn-in-phase-1): Claude reads, simulates,
 * analyzes and tests a decision, and changes it with edit_model
 * (docs/local-designiq-phase-2.md, 4.5); a person edits it and its test cases in
 * the decision modeler. The tools have the Live Host's names and answers (apps/live-host/src/
 * http/mcp.ts) without its `xml` dry run, which would invite the model to send XML:
 *   simulate_decision   one scenario through the DRD: the rules that fired
 *   analyze_decision    the checks that need no test data, the value candidates
 *   run_decision_tests  the stored suite or the cases passed in: parsed cases and
 *                       outcomes, never the suite's YAML
 *
 * The decision modeler calls analyze_decision and run_decision_tests too, with
 * {repo: <root id>, path}, and reads the first text block as JSON (the Live
 * Host's answer), so the text is the answer's JSON and structuredContent repeats
 * it, with the folder it came from (`root`, and `via: "e"` for a folder rule e
 * chose). `repo` resolves like a widget's read: the folder the modeler loaded from.
 * An answer that would not fit one message of the connection (more than
 * APP_ANSWER_MAX_BYTES: a table near the size cap whose long rule ids the
 * analysis and a run list) is refused in words, as an app-only read is: past an
 * MCP client's stdio reader the whole connection, the modeler's too, would close.
 * @designiq/decisions loads on the first call, behind the stdout guard.
 */
import type { TestCase } from "@designiq/decisions/tests";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { RepoContext } from "../application/context.ts";
import { analyzeStoredDecision, runDecisionTests, simulateStoredDecision } from "../application/decisions.ts";
import { APP_ANSWER_MAX_BYTES } from "../domain/content-parts.ts";
import type { ResolvedRepo, ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { folderFacts, inFolder, pathArg } from "./model-tools.ts";
import { modelResult, payloadAnswerBytes, tooLarge, type ToolResult } from "./results.ts";

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const dmnPathArg = pathArg.describe(
  'repo-relative path of the decision (.dmn), e.g. "processes/credit-limit-check.dmn"',
);
const repoArg = z
  .string()
  .optional()
  .describe("the root id a designIQ decision modeler passes for the folder it loaded from; omit it");
const valueArg = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** one test case of a decision suite, as the Live Host's run_decision_tests takes it */
const testCaseArg = z.object({
  name: z.string().describe("what this case is about, in the team's own words"),
  given: z.record(z.string(), valueArg).describe("input values keyed by variable name"),
  expect: z
    .object({
      value: z.unknown().optional().describe("the decision's expected result (null = no rule matches)"),
      rules: z.array(z.string()).optional().describe("rule ids that must fire"),
      decisions: z
        .record(z.string(), z.object({ value: z.unknown().optional(), rules: z.array(z.string()).optional() }))
        .optional()
        .describe("expectations per decision, for chained DRDs"),
    })
    .optional()
    .describe("omit to see what the decision does today"),
});

export function registerDecisionTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;
  const guard = <A>(tool: string, fn: (args: A) => Promise<ToolResult>) =>
    guarded<A>(tool, deps.log, fn, { debug: deps.debug });

  /** the repository: the modeler's root id when it names one, else `root`, the pin or detection */
  const repoOf = async (tool: string, a: { repo?: string; root?: string }): Promise<ResolvedRepo> =>
    a.repo !== undefined
      ? {
          ctx: await tc.widgetRepo(tool, { repo: a.repo, ...(a.root !== undefined ? { root: a.root } : {}) }),
          via: "widget",
          outsideRoots: false,
        }
      : tc.repoFor(tool, { root: a.root });

  /**
   * The Live Host's answer and the folder it came from: its JSON as the text (what the decision modeler reads),
   * structuredContent the same; a refusal inside the folder names it too. One that would not fit one message is
   * refused in words, measured before it is built.
   */
  const answer = async (
    tool: string,
    a: { repo?: string; root?: string },
    work: (ctx: RepoContext) => Promise<object>,
  ): Promise<ToolResult> => {
    const at = await repoOf(tool, a);
    const payload = { ...(await inFolder(at, () => work(at.ctx))), ...folderFacts(at) };
    if (payloadAnswerBytes(payload, { structured: true }) > APP_ANSWER_MAX_BYTES) {
      deps.log(`${tool}: an answer of more than ${APP_ANSWER_MAX_BYTES} bytes refused`);
      throw tooLarge(tool);
    }
    return modelResult(JSON.stringify(payload), payload);
  };

  server.registerTool(
    "simulate_decision",
    {
      title: "Simulate a designIQ DMN decision",
      description:
        "designIQ DMN: run one scenario through a decision and report which rules fired. `given` is keyed by " +
        "variable name (get_outline and analyze_decision name them; the input expressions, not the column " +
        "labels). Evaluates the whole DRD in dependency order: each decision with its matched rule ids, output and " +
        "any hit-policy violation; unknown or missing keys are reported. Nothing is written. A decision the engine " +
        "does not evaluate is refused, saying why: a FEEL text over 2,000 tokens or nested over 500 deep, a name " +
        "over 2,000 characters (each named), or texts that cost one scenario over 1,500,000 steps of FEEL. " +
        "edit_model changes the decision, and a person edits it in its modeler (open_decision_modeler).",
      inputSchema: z.object({
        path: dmnPathArg,
        given: z
          .record(z.string(), valueArg)
          .describe('input values keyed by variable name, e.g. {"customerType":"regular","orderValue":500}'),
        repo: repoArg,
        root: rootArg,
      }),
      annotations: READ,
    },
    guard(
      "simulate_decision",
      async (a: {
        path: string;
        given: Record<string, string | number | boolean | null>;
        repo?: string;
        root?: string;
      }) => answer("simulate_decision", a, (ctx) => simulateStoredDecision(ctx, a.path, a.given)),
    ),
  );

  server.registerTool(
    "analyze_decision",
    {
      title: "Analyze a designIQ DMN decision",
      description:
        "designIQ DMN: the static analysis of a decision, what needs no test data: FEEL that does not parse, rules " +
        "that can never fire or break the hit policy, requirements nothing reads, cycles. Also, per variable, the " +
        "literals and numeric boundaries its rules use: the raw material for test cases.",
      inputSchema: z.object({ path: dmnPathArg, repo: repoArg, root: rootArg }),
      annotations: READ,
    },
    guard("analyze_decision", async (a: { path: string; repo?: string; root?: string }) =>
      answer("analyze_decision", a, (ctx) => analyzeStoredDecision(ctx, a.path)),
    ),
  );

  server.registerTool(
    "run_decision_tests",
    {
      title: "Run designIQ DMN decision tests",
      description:
        "designIQ DMN: run a decision's test cases, the stored suite next to the model or the `cases` you pass " +
        "(a trial run that saves nothing). Reports per case pass, fail or pending with the value it produced, and " +
        "the rules no case made decide (uncoveredRules). A decision without a suite comes back empty and passing; " +
        "cases of a decision the engine does not evaluate are refused, saying why. " +
        "The suite itself is saved by a person in the decision modeler (open_decision_modeler).",
      inputSchema: z.object({
        path: dmnPathArg,
        cases: z
          .array(testCaseArg)
          .optional()
          .describe("run these cases instead of the stored suite (nothing is saved)"),
        repo: repoArg,
        root: rootArg,
      }),
      annotations: READ,
    },
    guard("run_decision_tests", async (a: { path: string; cases?: TestCase[]; repo?: string; root?: string }) =>
      answer("run_decision_tests", a, (ctx) =>
        runDecisionTests(ctx, a.path, a.cases !== undefined ? { cases: a.cases } : undefined),
      ),
    ),
  );
}
