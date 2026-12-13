/**
 * The app-only tools of the mcpb kind (docs/local-designiq-design.md#app-only-tools):
 * the only results that carry a model file's text (or a decision's test YAML), and
 * only to the widget. `_meta.ui.visibility: ["app"]` keeps them from the model only
 * where the host honours it, so every call also carries the widget key the server
 * put into the widget HTML, compared in constant time before anything else.
 *
 * Arguments: LocalAppCallArgs {widgetKey, repo?, root?, exactRoot?, path, notation?} beside
 * each tool's own fields. `repo` is the root id of the widget's first read (ContentWire.repo),
 * which maps back only to a folder this process used, so an open modeler saves where it
 * loaded; a save needs it, and one whose folder is gone since is refused as gone, never
 * searched upward. Before it, `exactRoot` names the folder the open result named,
 * read from only while it holds a designiq.yml itself, never searched upward as `root` is.
 * A widget's read names its notation, and a path of another one is refused. Wire shapes:
 * the Live Host's (apps/live-host/src/http/mcp.ts), so the widgets read both servers alike:
 * {ok: true, ...PutContentResultWire} or the conflict {ok: false, conflict: true, path,
 * currentContent, baseVersion, message}, ModelVersionWire, the stored test suite and its
 * save with the `currentYaml` conflict alias. Widget saves use lint "warn".
 *
 * Near the size cap (domain/content-parts.ts): get_model_content answers
 * LocalContentWire, the Live Host's ContentWire without its `xml` alias and in parts
 * of at most CONTENT_PART_MAX_BYTES on the wire (`from`, `next`), which the widget
 * joins (readInParts of @designiq/mcp-kit); a conflict carries the file's text only
 * when it fits one such part (LocalSaveConflictWire), else the widget reads it in
 * parts. A write's answer is never refused once it wrote: a save whose findings
 * would pass APP_ANSWER_MAX_BYTES lists the first ones and counts the rest
 * (LocalSaveResultWire.omitted), a saved test suite's run the same with its lists
 * (`omitted`: cases, coverage, uncoveredRules); any other read's answer over
 * APP_ANSWER_MAX_BYTES is refused in words. An MCP client's stdio reader takes 10
 * MiB in one message and closes the connection past it.
 *
 * The modeler's "Open…" and "New …" take their own arguments (WidgetListModelsArgs,
 * WidgetCreateModelArgs: the key, `repo`, `root?` and a `notation` a modeler opens,
 * which only the list may leave out): `widget_list_models` answers the models of
 * that notation, or of every one, in the folder (WidgetListModelsWire: paths,
 * notations and names, never text; at most 500 and `more`, narrowed by the filter's
 * `query`), `widget_list_folder {folder?}` one folder of the models folder for the
 * tree (WidgetFolderWire: its folders with their counts, its models' paths,
 * notations and names, within the same caps, a folder gated as list_models'
 * folder; the models folder's also `recent`, the models this folder's modelers
 * showed most recently, from their records), and `widget_create_model` makes
 * one from create_model's starter text, gated as create_model is, and answers
 * WidgetCreateModelWire.
 *
 * A modeler's own record (ports/modelers.ts), when the server keeps them: the open
 * result names the modeler id, `widget_modeler_state {modeler}` answers what the
 * record says it shows (WidgetModelerStateWire, `known: false` for an id this
 * computer does not know or one whose folder holds no designiq.yml any more; a stat,
 * no folder is resolved; a stat that fails otherwise, EACCES or EIO say, is refused
 * as a check that failed just now, never answered as a gone folder), and
 * `widget_modeler_moved {modeler, notation, repo, path,
 * via}` moves it after the checks of a write: `path` of the notation the call names
 * (the engine's that shows it), the modeler's folder (its root id) the record's and
 * the model a file in it. A modeler opens a model of every notation a modeler opens,
 * so neither call asks the record's notation. Neither creates a record for an id
 * this computer did not mint. No Live Host twin: the Live Host keeps no modeler's
 * state.
 *
 * No model-visible tool has these names, and no description points the model to
 * them. A call without the right key is refused with a text that sends the model
 * to the open_* tools.
 */
import type {
  LocalAppCallArgs,
  LocalContentArgs,
  LocalSaveConflictWire,
  LocalSaveResultWire,
  PutContentResultWire,
  WidgetCreateModelArgs,
  WidgetCreateModelWire,
  WidgetFolderWire,
  WidgetListFolderArgs,
  WidgetListModelsArgs,
  WidgetListModelsWire,
  WidgetModelerMovedArgs,
  WidgetModelerStateArgs,
  WidgetModelerStateWire,
} from "@designiq/contracts/live-host";
import { isModelerId, keepablePath, type ModelerVia } from "@designiq/contracts/modeler";
import type { SaveTestsResult } from "@designiq/decisions/sidecar";
import type { TestCase } from "@designiq/decisions/tests";
import { MCP_APP_WIDGETS, MODELER_NOTATIONS } from "@designiq/mcp-kit/widgets";
import { byExtension, byId } from "@designiq/notations";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { getDecisionTests, saveDecisionTests } from "../application/decisions.ts";
import {
  createModel,
  listWidgetFolder,
  listWidgetModels,
  modelVersion,
  readModel,
  saveModel,
} from "../application/models.ts";
import { withArticle } from "../domain/article.ts";
import {
  APP_ANSWER_MAX_BYTES,
  CONTENT_PART_MAX_BYTES,
  keepWithin,
  PART_FRAME_BYTES,
  twiceEscapedBytes,
} from "../domain/content-parts.ts";
import { contentStateOf, rootIdOf } from "../domain/folder.ts";
import { type ModelerRecord, RECENT_CANDIDATES, RECENT_RECORDS, recentPaths, sameRoot } from "../domain/modelers.ts";
import { Refusal } from "../domain/refusal.ts";
import type { ToolContext, WidgetDeps } from "./context.ts";
import { guarded } from "./errors.ts";
import { appResult, payloadAnswerBytes, tooLarge, type ToolResult } from "./results.ts";
import type { ServedWidget } from "./widgets.ts";

const OPEN_TOOLS = MCP_APP_WIDGETS.map((w) => w.tool).join(", ");

/** LocalAppCallArgs as an input shape; widgetKey optional so a call without it gets the refusal, not a schema error */
const appArgs = {
  widgetKey: z.string().optional().describe("internal to the designIQ modeler widget"),
  repo: z.string().optional().describe("internal to the designIQ modeler widget"),
  root: z.string().optional().describe("internal to the designIQ modeler widget"),
  exactRoot: z.string().optional().describe("internal to the designIQ modeler widget"),
  path: z.string().describe("repo-relative model path"),
  notation: z.string().optional().describe("internal to the designIQ modeler widget: its notation"),
};
type AppArgs = Partial<LocalAppCallArgs> & { path: string };

/** the modeler's own calls ("Open…", "New …"): the key, the root as on every call, and the widget's notation */
const widgetArgs = {
  widgetKey: appArgs.widgetKey,
  repo: appArgs.repo,
  root: appArgs.root,
  exactRoot: appArgs.exactRoot,
  notation: z.string().describe("internal to the designIQ modeler widget: its notation"),
};
/** WidgetListModelsArgs as the handler sees it: the key may be missing (refused), the rest as the wire says */
type ListArgs = Omit<WidgetListModelsArgs, "widgetKey"> & { widgetKey?: string };
/** WidgetListFolderArgs as the handler sees it: the key may be missing (refused), the rest as the wire says */
type FolderArgs = Omit<WidgetListFolderArgs, "widgetKey"> & { widgetKey?: string };
/** WidgetCreateModelArgs as the handler sees it: a missing key or root id is refused, not a schema error */
type CreateArgs = Omit<WidgetCreateModelArgs, "widgetKey" | "repo"> & { widgetKey?: string; repo?: string };
/** WidgetModelerStateArgs as the handler sees it: a missing key is refused, not a schema error */
type StateArgs = Omit<WidgetModelerStateArgs, "widgetKey"> & { widgetKey?: string };
/** WidgetModelerMovedArgs as the handler sees it: a missing key or root id is refused, not a schema error */
type MovedArgs = Omit<WidgetModelerMovedArgs, "widgetKey" | "repo"> & { widgetKey?: string; repo?: string };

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
        "restarts. Ask the user to restart designIQ (quit and reopen Claude Desktop), then open the model again; " +
        "never read or print a model file yourself.",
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

/** the modeler's own calls name its notation: one no modeler opens is refused before anything is read */
function checkModeler(notation: string): void {
  if (MODELER_NOTATIONS.includes(notation)) return;
  throw new Refusal(
    "notation/no-modeler",
    `Refused: no designIQ modeler opens that notation; the modelers open ${MODELER_NOTATIONS.join(", ")}.`,
  );
}

/** a modeler's own calls name a modeler id: anything else is refused before a path is made of it */
function checkModelerId(id: string): void {
  if (isModelerId(id)) return;
  throw new Refusal(
    "modeler/invalid-id",
    "Refused: that is not a modeler id (mdl- and ten characters A to Z or 2 to 7).",
  );
}

/** a modeler keeps a path it can quote: no control character, no line separator, nothing longer than 1,000 units */
function checkKeepable(path: string): void {
  if (keepablePath(path)) return;
  throw new Refusal(
    "modeler/path-not-kept",
    "Refused: a modeler keeps no path with a control character, a line or paragraph separator, a backslash, " +
      "a leading slash or an empty or .. segment, nor one longer than 1,000 characters.",
  );
}

/** what a modeler's record tells its widget: paths, the folder and its root id */
function stateWire(record: ModelerRecord): WidgetModelerStateWire {
  return {
    modeler: record.modeler,
    known: true,
    root: record.root,
    repo: rootIdOf(record.root),
    notation: record.notation,
    opened: record.opened,
    shows: record.shows,
    back: [...record.back],
  };
}

/**
 * A create the folder refuses, in the New form's words: its user typed a name and
 * never saw a tool, so the widget's text names neither create_model nor list_models.
 * The model-visible message stays as it is.
 */
function inFormWords(e: unknown, path: string): unknown {
  if (!(e instanceof Refusal)) return e;
  // the path gate's look, or the create's own O_EXCL when another create came first
  if (e.code === "path/exists") {
    return new Refusal(e.code, e.message, `${path} exists already. Choose another name.`, e.facts ?? { path });
  }
  if (e.code === "path/same-name" && typeof e.facts?.other === "string") {
    return new Refusal(
      e.code,
      e.message,
      `${path} would have the same file name as ${e.facts.other}, and only one of the two could be opened. ` +
        "Choose another name.",
      e.facts,
    );
  }
  // a folder link on the way that leads nowhere (the gate's leadsNowhere names it); another path/symlink asks nothing
  if (e.code === "path/symlink" && typeof e.facts?.link === "string") {
    return new Refusal(
      e.code,
      e.message,
      `${e.facts.link} on the way to ${path} is a link that leads to no folder. Choose another folder or name.`,
      e.facts,
    );
  }
  // a folder on the way that the system keeps designIQ out of (the gate's noAccess names it)
  if (e.code === "path/no-access" && typeof e.facts?.folder === "string") {
    return new Refusal(
      e.code,
      e.message,
      `${e.facts.folder} on the way to ${path} is a folder designIQ may not write to. Choose another folder.`,
      e.facts,
    );
  }
  return e;
}

/** a text an answer carries fits one part of get_model_content, `copies` times (the tests' conflict has an alias) */
const fitsOnePart = (text: string, copies = 1): boolean =>
  copies * twiceEscapedBytes(text) + PART_FRAME_BYTES <= CONTENT_PART_MAX_BYTES;

/** an answer fits one message of the connection: counted, not built */
const fitsOneMessage = (answer: unknown): boolean => payloadAnswerBytes(answer) <= APP_ANSWER_MAX_BYTES;

/**
 * A save's answer once its text is written: the store's, or, when its findings
 * would not fit one message, their first lines and the count of the rest. Never a
 * refusal: the file is written, and the widget's next save goes from this version.
 */
function savedAnswer(out: { ok: true } & PutContentResultWire): LocalSaveResultWire {
  if (fitsOneMessage(out)) return out;
  const { errors = [], warnings } = out;
  const omitted = { errors: errors.length, warnings: warnings.length };
  const frame = payloadAnswerBytes({ ...out, errors: [], warnings: [], omitted });
  const fitted = keepWithin({ errors, warnings }, APP_ANSWER_MAX_BYTES - frame);
  return {
    ...out,
    ...(out.errors !== undefined ? { errors: fitted.kept.errors } : {}),
    warnings: fitted.kept.warnings,
    omitted: fitted.omitted,
  };
}

/** save_decision_tests' answer once the suite is written: the run's lists cut as a save's findings are, and counted */
type TestsSavedAnswer = { ok: true } & SaveTestsResult & {
    omitted?: { uncoveredRules: number; cases: number; coverage: number };
  };

/**
 * A test suite's save once it is written: as the sidecar answered, or, when the
 * run of the suite would not fit one message, its counts and the first entries of
 * its lists (the rules no case decided first), with the count of the rest. The
 * decision widget reads the version and the path; it runs the suite again itself.
 */
function testsSavedAnswer(out: SaveTestsResult): TestsSavedAnswer {
  const answer = { ok: true as const, ...out };
  if (fitsOneMessage(answer)) return answer;
  const { uncoveredRules, cases, coverage } = out.outcome;
  const omitted = { uncoveredRules: uncoveredRules.length, cases: cases.length, coverage: coverage.length };
  const frame = payloadAnswerBytes({
    ...answer,
    outcome: { ...out.outcome, uncoveredRules: [], cases: [], coverage: [] },
    omitted,
  });
  const fitted = keepWithin({ uncoveredRules, cases, coverage }, APP_ANSWER_MAX_BYTES - frame);
  return { ...answer, outcome: { ...out.outcome, ...fitted.kept }, omitted: fitted.omitted };
}

export function registerAppOnlyTools(
  server: McpServer,
  tc: ToolContext,
  widgets: WidgetDeps,
  served: ServedWidget | undefined,
): void {
  const { deps } = tc;
  // the resource every tool is bound to: the one modeler widget's, none when its file was not found
  const uri = served?.uri;
  const meta = () => ({
    ui: { ...(uri !== undefined ? { resourceUri: uri } : {}), visibility: ["app" as const] },
  });
  const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  /**
   * The key, then the call's own checks, then the handler, all under the app-only error policy. A read's answer
   * that would not fit one message is refused in words; a write's handler fits its own answer, because past the
   * write a refusal would report a file that is written as not saved.
   */
  const keyed = <A extends { widgetKey?: string }>(
    tool: string,
    check: (args: A) => void,
    fn: (args: A) => Promise<unknown>,
    { write = false }: { write?: boolean } = {},
  ) =>
    guarded<A>(
      tool,
      deps.log,
      async (args): Promise<ToolResult> => {
        checkKey(widgets, tool, args.widgetKey);
        check(args);
        const payload = await fn(args);
        // past an MCP client's stdio reader the whole connection would close: refused in words instead, measured
        // before the answer is built
        if (!write && payloadAnswerBytes(payload) > APP_ANSWER_MAX_BYTES) {
          deps.log(`${tool}: an answer of more than ${APP_ANSWER_MAX_BYTES} bytes refused`);
          throw tooLarge(tool);
        }
        return appResult(payload);
      },
      { app: true, debug: deps.debug },
    );
  /** a call on one model: a path of another notation than the widget's is refused */
  const app = <A extends AppArgs>(tool: string, fn: (args: A) => Promise<unknown>, options?: { write?: boolean }) =>
    keyed<A>(tool, (a) => checkNotation(a.path, a.notation), fn, options);

  registerAppTool(
    server,
    "get_model_content",
    {
      title: "Get model content (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): the model's text and its version, a large text " +
        "in parts.",
      inputSchema: z.object({
        ...appArgs,
        from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("internal to the designIQ modeler widget: where the part starts, a part's next"),
      }),
      annotations: READ,
      _meta: meta(),
    },
    app("get_model_content", async (a: AppArgs & Pick<LocalContentArgs, "from">) => {
      const ctx = await tc.widgetRepo("get_model_content", { repo: a.repo, root: a.root, exactRoot: a.exactRoot });
      return readModel(ctx, a.path, {
        ...(a.from !== undefined ? { from: a.from } : {}),
        maxBytes: CONTENT_PART_MAX_BYTES - PART_FRAME_BYTES,
      });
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
      _meta: meta(),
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
        if (out.ok) {
          deps.log(`saved ${out.path} in ${ctx.repo.root} from the modeler`);
          return savedAnswer(out);
        }
        if (fitsOnePart(out.currentContent)) return out;
        // near the cap the widget reads the file's text in parts
        const { currentContent: _text, ...conflict } = out;
        return {
          ...conflict,
          message: "the document changed since your last read; read it again with get_model_content and retry",
        } satisfies LocalSaveConflictWire;
      },
      { write: true },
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
      _meta: meta(),
    },
    app("model_version", async (a: AppArgs) => {
      const ctx = await tc.widgetRepo("model_version", { repo: a.repo, root: a.root, exactRoot: a.exactRoot });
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
      _meta: meta(),
    },
    app("get_decision_tests", async (a: AppArgs) => {
      const ctx = await tc.widgetRepo("get_decision_tests", { repo: a.repo, root: a.root, exactRoot: a.exactRoot });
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
      _meta: meta(),
    },
    app(
      "save_decision_tests",
      async (a: AppArgs & { cases: TestCase[]; baseVersion?: string; record?: boolean }) => {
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
          // the widget reloads the suite on a conflict and never reads its YAML: near the cap it is left out
          const yaml = fitsOnePart(c.currentContent, 2)
            ? { currentContent: c.currentContent, currentYaml: c.currentContent }
            : {};
          return { ok: false, conflict: true, path: c.path, ...yaml, baseVersion: c.baseVersion, message: c.error };
        }
        deps.log(`saved ${out.path} in ${ctx.repo.root} from the decision modeler`);
        return testsSavedAnswer(out);
      },
      { write: true },
    ),
  );

  registerAppTool(
    server,
    "widget_list_models",
    {
      title: "List models (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): the models of one notation, or of every one, in " +
        "the folder it loaded from, for its Open… filter: paths and names, no file contents; at most 500, and how " +
        "many more.",
      inputSchema: z.object({
        ...widgetArgs,
        notation: z
          .string()
          .optional()
          .describe("internal to the designIQ modeler widget: a notation, absent for every one"),
        query: z.string().optional().describe("internal to the designIQ modeler widget: its filter text"),
      }),
      annotations: READ,
      _meta: meta(),
    },
    keyed(
      "widget_list_models",
      (a: ListArgs) => {
        if (a.notation !== undefined) checkModeler(a.notation);
      },
      async (a: ListArgs) => {
        const ctx = await tc.widgetRepo("widget_list_models", { repo: a.repo, root: a.root, exactRoot: a.exactRoot });
        return (await listWidgetModels(
          ctx,
          a.notation,
          a.query !== undefined ? { query: a.query } : {},
        )) satisfies WidgetListModelsWire;
      },
    ),
  );

  registerAppTool(
    server,
    "widget_list_folder",
    {
      title: "List a folder (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): one folder of the models folder it loaded from, " +
        "for its Open… tree: the folders in it with how many models each holds, and its models' paths and names, " +
        "no file contents; at most 500, and how many more. The models folder's answer also names the models its " +
        "modelers showed there recently on this computer.",
      inputSchema: z.object({
        widgetKey: appArgs.widgetKey,
        repo: appArgs.repo,
        root: appArgs.root,
        exactRoot: appArgs.exactRoot,
        folder: z
          .string()
          .optional()
          .describe("internal to the designIQ modeler widget: a folder an earlier answer named"),
      }),
      annotations: READ,
      _meta: meta(),
    },
    keyed(
      "widget_list_folder",
      () => undefined,
      async (a: FolderArgs) => {
        const ctx = await tc.widgetRepo("widget_list_folder", { repo: a.repo, root: a.root, exactRoot: a.exactRoot });
        const caseInsensitive = deps.places?.caseInsensitive ?? false;
        // the models folder's Recent: the visits of this folder's modelers on this computer, read fresh; the
        // newest records of this folder, so another folder's newer ones never crowd them out
        const root = ctx.repo.root;
        const recent =
          a.folder === undefined && deps.modelers !== undefined
            ? recentPaths(
                deps.modelers.latest(RECENT_RECORDS, (r) => sameRoot(r.root, root, caseInsensitive)),
                root,
                caseInsensitive,
                RECENT_CANDIDATES,
              )
            : undefined;
        return (await listWidgetFolder(ctx, a.folder, {
          ...(recent !== undefined ? { recent } : {}),
          caseInsensitive,
        })) satisfies WidgetFolderWire;
      },
    ),
  );

  registerAppTool(
    server,
    "widget_create_model",
    {
      title: "Create a model (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): a new model of a notation a designIQ modeler " +
        "opens in the folder it loaded from, from its blank template, for its New… command. Never over an " +
        "existing file.",
      inputSchema: z.object({
        ...widgetArgs,
        path: z.string().describe("repo-relative path of the new model, with an extension of its notation"),
        title: z.string().optional().describe("the model's title (default: the file name)"),
      }),
      // it writes to the user's disk (destructive, as a connector directory reads it), never over a file
      annotations: WRITE,
      _meta: meta(),
    },
    keyed(
      "widget_create_model",
      (a: CreateArgs) => {
        checkModeler(a.notation);
        checkNotation(a.path, a.notation);
      },
      async (a: CreateArgs) => {
        const ctx = await tc.widgetRepo("widget_create_model", { repo: a.repo, root: a.root, write: true });
        let created: Awaited<ReturnType<typeof createModel>>;
        try {
          created = await createModel(ctx, a.title !== undefined ? { path: a.path, title: a.title } : { path: a.path });
        } catch (e) {
          throw inFormWords(e, a.path);
        }
        // the path and the root only: never the title, which the user typed
        deps.log(`created ${created.path} in ${ctx.repo.root} from the modeler`);
        return {
          repo: created.repo,
          path: created.path,
          version: created.baseVersion,
          notation: created.notation,
          root: ctx.repo.root,
        } satisfies WidgetCreateModelWire;
      },
      // a path and a folder: the answer fits one message
      { write: true },
    ),
  );

  const modelers = deps.modelers;
  if (modelers === undefined) return;
  // what a modeler's record changes: designIQ's own state, no file of the user's; the same move again leaves what it
  // shows and its Back as they are (only its times move)
  const STATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  // no notation: a modeler asks before it knows the notation of what it shows (the answer's paths tell it), and an
  // argument the schema does not name is stripped, never refused
  const modelerArgs = {
    widgetKey: appArgs.widgetKey,
    modeler: z.string().describe("internal to the designIQ modeler widget: its modeler id"),
  };

  registerAppTool(
    server,
    "widget_modeler_state",
    {
      title: "Get modeler state (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): what this modeler showed last, from the record " +
        "designIQ keeps on this computer.",
      inputSchema: z.object(modelerArgs),
      annotations: READ,
      _meta: meta(),
    },
    keyed(
      "widget_modeler_state",
      (a: StateArgs) => {
        checkModelerId(a.modeler);
      },
      async (a: StateArgs): Promise<WidgetModelerStateWire> => {
        // read fresh: the other server process of the host may have moved it a moment ago
        const record = modelers.lookup(a.modeler);
        // not "known: false": the modeler takes this as no answer, not as a modeler this computer does not know
        if (record === "busy") {
          throw new Refusal(
            "modeler/busy",
            "widget_modeler_state: designIQ could not read this modeler's record on this computer just now.",
          );
        }
        if (record === undefined) return { modeler: a.modeler, known: false };
        // a record whose folder holds no designiq.yml any more (renamed, moved, unmounted) is unknown too: the
        // modeler then reads the folder the open result names exactly (`exactRoot`), which refuses that folder, and
        // no read climbs to a parent folder's designiq.yml
        const folder = contentStateOf(deps.probe, record.root);
        // a stat that failed otherwise (a denial, a disk error) is no gone folder: refused as no answer, as above
        if (typeof folder === "object") {
          throw new Refusal(
            "modeler/folder-unreadable",
            "widget_modeler_state: designIQ could not check this modeler's folder just now.",
          );
        }
        return folder === "present" ? stateWire(record) : { modeler: a.modeler, known: false };
      },
    ),
  );

  registerAppTool(
    server,
    "widget_modeler_moved",
    {
      title: "Report what a modeler shows (designIQ modeler widget only)",
      description:
        "Internal to the designIQ modeler widget (needs its key): the model this modeler shows now, kept on this " +
        "computer.",
      inputSchema: z.object({
        ...modelerArgs,
        notation: z
          .string()
          .describe("internal to the designIQ modeler widget: the notation of the model it shows now"),
        repo: appArgs.repo,
        path: z.string().describe("internal to the designIQ modeler widget: the model it shows now"),
        via: z
          .enum(["shown", "open", "back"])
          .describe("internal to the designIQ modeler widget: its first landing, an open or Back"),
      }),
      annotations: STATE,
      _meta: meta(),
    },
    keyed(
      "widget_modeler_moved",
      (a: MovedArgs) => {
        checkModeler(a.notation);
        checkModelerId(a.modeler);
        checkNotation(a.path, a.notation);
        checkKeepable(a.path);
      },
      async (a: MovedArgs): Promise<WidgetModelerStateWire> => {
        const tool = "widget_modeler_moved";
        const notKept = (): Refusal =>
          new Refusal(
            "modeler/not-kept",
            // the log says why only for the first failed write of a process, and nothing for a record gone meanwhile
            `${tool}: designIQ could not keep what this modeler shows on this computer.`,
          );
        const record = modelers.lookup(a.modeler);
        // a record that cannot be read just now: no move, but no reason for the modeler to give up its id
        if (record === "busy") throw notKept();
        // never a record for an id this computer did not mint
        if (record === undefined) {
          throw new Refusal("modeler/unknown", `${tool}: this computer knows no modeler with that id.`);
        }
        const ctx = await tc.widgetRepo(tool, { repo: a.repo, write: true });
        // a modeler never changes folder
        if (!sameRoot(ctx.repo.root, record.root, deps.places?.caseInsensitive ?? false)) {
          throw new Refusal("modeler/other-folder", `${tool}: this modeler shows models of another folder.`);
        }
        // the path gate, and the file is there
        if ((await modelVersion(ctx, a.path)).baseVersion === null) {
          throw new Refusal("modeler/no-file", `${tool}: ${a.path} is no model file in this folder.`);
        }
        const moved = modelers.moved(a.modeler, { path: a.path, via: a.via satisfies ModelerVia });
        if (moved === undefined) throw notKept();
        return stateWire(moved);
      },
      // paths and a folder: the answer fits one message
      { write: true },
    ),
  );
}
