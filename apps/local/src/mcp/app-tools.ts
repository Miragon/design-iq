/**
 * The app-only tools of the mcpb kind (docs/local-designiq-design.md#app-only-tools):
 * the only results that carry a model file's text (or a decision's test YAML), and
 * only to the widget. `_meta.ui.visibility: ["app"]` keeps them from the model only
 * where the host honours it, so every call also carries the widget key the server
 * put into the widget HTML, compared in constant time before anything else.
 *
 * Arguments: LocalAppCallArgs {widgetKey, repo?, root?, path, notation?} beside each
 * tool's own fields. `repo` is the root id of the widget's first read (ContentWire.repo),
 * which maps back only to a folder this process used, so an open modeler saves where it
 * loaded; a save needs it. A widget's read names its notation, and a path of another
 * one is refused. Wire shapes: the Live Host's (apps/live-host/src/http/
 * mcp.ts), so the widgets run unchanged: ContentWire with its `xml` alias,
 * {ok: true, ...PutContentResultWire} or the conflict {ok: false, conflict: true, path,
 * currentContent, baseVersion, message}, ModelVersionWire, the stored test suite
 * and its save with the `currentYaml` conflict alias. Widget saves use lint "warn".
 *
 * No model-visible tool has these names, and no description points the model to
 * them. A call without the right key is refused with a text that sends the model
 * to the open_* tools.
 */
import type { LocalAppCallArgs } from "@designiq/contracts/live-host";
import type { TestCase } from "@designiq/decisions/tests";
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byExtension, byId } from "@designiq/notations";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { getDecisionTests, saveDecisionTests } from "../application/decisions.ts";
import { modelVersion, readModel, saveModel } from "../application/models.ts";
import { withArticle } from "../domain/article.ts";
import { Refusal } from "../domain/refusal.ts";
import type { ToolContext, WidgetDeps } from "./context.ts";
import { guarded } from "./errors.ts";
import { appResult, type ToolResult } from "./results.ts";
import type { ServedWidget } from "./widgets.ts";

const OPEN_TOOLS = MCP_APP_WIDGETS.map((w) => w.tool).join(", ");

/** LocalAppCallArgs as an input shape; widgetKey optional so a call without it gets the refusal, not a schema error */
const appArgs = {
  widgetKey: z.string().optional().describe("internal to the designIQ modeler widget"),
  repo: z.string().optional().describe("internal to the designIQ modeler widget"),
  root: z.string().optional().describe("internal to the designIQ modeler widget"),
  path: z.string().describe("repo-relative model path"),
  notation: z.string().optional().describe("internal to the designIQ modeler widget: its notation"),
};
type AppArgs = Partial<LocalAppCallArgs> & { path: string };

/** one test case of a decision suite, the wire shape of `<stem>.tests.yaml` (as the Live Host's) */
const testCaseSchema = z.object({
  name: z.string(),
  given: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  expect: z
    .object({
      value: z.unknown().optional(),
      rules: z.array(z.string()).optional(),
      decisions: z
        .record(z.string(), z.object({ value: z.unknown().optional(), rules: z.array(z.string()).optional() }))
        .optional(),
    })
    .optional(),
});

/** refuses a call without the widget key, or with another */
export function checkKey(widgets: WidgetDeps, tool: string, given: unknown): void {
  if (typeof given !== "string" || given === "") {
    throw new Refusal(
      "widget/key-required",
      `${tool} is internal to the designIQ modeler widget and needs its key. To show a model to the user, call ` +
        `its open tool (${OPEN_TOOLS}); never read or print a model file yourself.`,
    );
  }
  if (widgets.rotated?.()) {
    throw new Refusal(
      "widget/key-rotated",
      `${tool}: the widget key was rotated since this designIQ server started, so its modelers are refused until it ` +
        "restarts. Ask the user to restart designIQ (in Claude Desktop, turn the extension off and on again), then " +
        "open the model again; never read or print a model file yourself.",
    );
  }
  if (!widgets.matches(given)) {
    throw new Refusal(
      "widget/key-mismatch",
      `${tool}: the widget key does not match this designIQ server. Open the model again with its open tool; ` +
        "never read or print a model file yourself.",
    );
  }
}

/** a widget names its notation: a path of another one is refused, so a modeler never loads another notation's file */
function checkNotation(path: string, notation: string | undefined): void {
  if (notation === undefined || byExtension(path)?.id === notation) return;
  throw new Refusal(
    "path/wrong-notation",
    `Refused: ${path} is not ${withArticle(byId(notation)?.noun.singular ?? notation)} file; this modeler opens ${notation} models only.`,
  );
}

export function registerAppOnlyTools(
  server: McpServer,
  tc: ToolContext,
  widgets: WidgetDeps,
  served: readonly ServedWidget[],
): void {
  const { deps } = tc;
  // the resource the tools are bound to: the first served widget's, the DMN widget's for the test tools
  const first = served[0]?.uri;
  const dmn = served.find((s) => s.widget.notation === "dmn")?.uri ?? first;
  const meta = (uri: string | undefined) => ({
    ui: { ...(uri !== undefined ? { resourceUri: uri } : {}), visibility: ["app" as const] },
  });
  const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  /** the key, then the notation, then the handler, all under the app-only error policy */
  const app = <A extends AppArgs>(tool: string, fn: (args: A) => Promise<unknown>) =>
    guarded<A>(
      tool,
      deps.log,
      async (args): Promise<ToolResult> => {
        checkKey(widgets, tool, args.widgetKey);
        checkNotation(args.path, args.notation);
        return appResult(await fn(args));
      },
      { app: true, debug: deps.debug },
    );

  registerAppTool(
    server,
    "get_model_content",
    {
      title: "Get model content (designIQ modeler widget only)",
      description: "Internal to the designIQ modeler widget (needs its key): the model's text and its version.",
      inputSchema: z.object(appArgs),
      annotations: READ,
      _meta: meta(first),
    },
    app("get_model_content", async (a: AppArgs) => {
      const ctx = await tc.widgetRepo("get_model_content", { repo: a.repo, root: a.root });
      return readModel(ctx, a.path);
    }),
  );

  registerAppTool(
    server,
    "save_model_content",
    {
      title: "Save model content (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): a compare-and-set save of the model in the folder " +
        "the widget loaded from.",
      inputSchema: z.object({
        ...appArgs,
        content: z.string().describe("the complete new text"),
        baseVersion: z.string().describe("the version the text was derived from"),
        lint: z.enum(["block", "warn"]).optional().describe('default "warn": findings are reported, not refused'),
      }),
      annotations: WRITE,
      _meta: meta(first),
    },
    app(
      "save_model_content",
      async (a: AppArgs & { content: string; baseVersion: string; lint?: "block" | "warn" }) => {
        const ctx = await tc.widgetRepo("save_model_content", { repo: a.repo, root: a.root, write: true });
        const out = await saveModel(ctx, {
          path: a.path,
          content: a.content,
          baseVersion: a.baseVersion,
          lint: a.lint ?? "warn",
        });
        if (out.ok) deps.log(`saved ${out.path} in ${ctx.repo.root} from the modeler`);
        return out;
      },
    ),
  );

  registerAppTool(
    server,
    "model_version",
    {
      title: "Model version (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): the model's current version, null when gone.",
      inputSchema: z.object(appArgs),
      annotations: READ,
      _meta: meta(first),
    },
    app("model_version", async (a: AppArgs) => {
      const ctx = await tc.widgetRepo("model_version", { repo: a.repo, root: a.root });
      return modelVersion(ctx, a.path);
    }),
  );

  registerAppTool(
    server,
    "get_decision_tests",
    {
      title: "Get decision tests (designIQ decision modeler widget only)",
      description:
        "Internal to the designIQ decision modeler widget (needs its key): the decision's stored test suite.",
      inputSchema: z.object(appArgs),
      annotations: READ,
      _meta: meta(dmn),
    },
    app("get_decision_tests", async (a: AppArgs) => {
      const ctx = await tc.widgetRepo("get_decision_tests", { repo: a.repo, root: a.root });
      return getDecisionTests(ctx, a.path);
    }),
  );

  registerAppTool(
    server,
    "save_decision_tests",
    {
      title: "Save decision tests (designIQ decision modeler widget only)",
      description:
        "Internal to the designIQ decision modeler widget (needs its key): writes the decision's test suite next to it.",
      inputSchema: z.object({
        ...appArgs,
        cases: z.array(testCaseSchema).describe("the complete suite; it replaces the stored cases"),
        baseVersion: z.string().optional().describe("from get_decision_tests; omitted only for the first save"),
        record: z.boolean().optional().describe("fill cases without an expectation with today's behaviour"),
      }),
      annotations: WRITE,
      _meta: meta(dmn),
    },
    app("save_decision_tests", async (a: AppArgs & { cases: TestCase[]; baseVersion?: string; record?: boolean }) => {
      const ctx = await tc.widgetRepo("save_decision_tests", { repo: a.repo, root: a.root, write: true });
      const out = await saveDecisionTests(
        ctx,
        a.path,
        { cases: a.cases },
        {
          ...(a.baseVersion !== undefined ? { baseVersion: a.baseVersion } : {}),
          ...(a.record !== undefined ? { record: a.record } : {}),
        },
      );
      if ("conflict" in out) {
        const c = out.conflict;
        return {
          ok: false,
          conflict: true,
          path: c.path,
          currentContent: c.currentContent,
          currentYaml: c.currentContent,
          baseVersion: c.baseVersion,
          message: c.error,
        };
      }
      deps.log(`saved ${out.path} in ${ctx.repo.root} from the decision modeler`);
      return { ok: true, ...out };
    }),
  );
}
