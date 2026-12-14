/**
 * The widget's MCP side: the ext-apps App handshake and typed wrappers around
 * the Live-Host tools it calls through the host bridge. App-initiated
 * tools/call rides the host's authenticated connection to POST /mcp — the same
 * per-call authorization as agent calls, no credential in the iframe.
 *
 * Tool results arrive as JSON in the first text content block (the `ok()`
 * helper in apps/live-host/src/http/mcp.ts) — parsed here, typed via the
 * shared wire contracts so server drift breaks the build, not the widget.
 *
 * Every widget reads and saves through the notation-generic
 * get_model_content / save_model_content (the widget core, core/widget.ts);
 * the decision widget adds the test-suite tools. Not every tool exists on
 * every host: the todo tools are absent without a configured tracker (and the
 * write ones in read-only mode), exactly like mint_ws_ticket. There is no
 * tools/list over the app bridge, so absence is detected on the first call —
 * `isMissingTool` separates "capability absent" (hide the UI) from a real
 * tracker error (show it; those messages are actionable).
 *
 * designIQ local (ADR 0010) serves the same widgets from a stdio server on a
 * folder. Its boot payload sets `local` and a `widgetKey`, which every
 * app-only call (APP_ONLY_TOOLS) carries; it registers no todo tools and no
 * mint_ws_ticket, and the widget never calls them there (core/local.ts
 * widgetPlan). The model hears of a save in one bounded line (savedReport).
 * Its modeler lists the folder's models of every notation as a tree, one
 * folder at a time, filters them across notations and creates one there
 * (widget_list_folder, widget_list_models, widget_create_model: "Open…" and
 * "New …"), three more app-only calls the Live Host does not register yet;
 * after a switch or a create in place the model hears which file the widget
 * shows now in one bounded line (switchReport). A modeler the open result
 * names by its modeler id asks what it showed last before it loads
 * (widget_modeler_state, given up after the time the widget waits for it)
 * and reports each model it lands on (widget_modeler_moved): two more
 * app-only calls, which have no Live Host counterpart by design.
 * Near the size cap it answers a model's text in parts (LocalContentWire.next),
 * which getModelContent joins, a save's conflict without the text, which
 * the ports read in parts (core/ports.ts), and a save with more findings than
 * one message holds with the first ones listed and the rest counted
 * (SaveResult.omitted): an MCP client's stdio reader takes 10 MiB in one
 * message and closes the connection past it. The Live Host answers the text
 * whole, as before.
 */
import type {
  LocalAppCallArgs,
  LocalContentArgs,
  LocalContentWire,
  LocalSaveResultWire,
  ModelVersionWire,
  PutContentResultWire,
  TodoElementWire,
  TodoWire,
  WidgetBootWire,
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
import type { TodoFieldValues, TodoType } from "@designiq/contracts/todo-types";
import type { DecisionAnalysis } from "@designiq/decisions";
import type { CaseOutcome, SuiteOutcome, TestCase, TestSuite } from "@designiq/decisions/tests";
import { readInParts, unwrapToolResult } from "@designiq/mcp-kit";
import { App } from "@modelcontextprotocol/ext-apps";

import { quotablePath } from "./core/local.ts";

export type BootConfig = WidgetBootWire;

export interface ProcessRef {
  repo: string;
  id?: string;
  path?: string;
}

/** a model of ANY notation (the generic tools' ref): `notation` pins the
 *  registry id so an `id` shared across notations resolves within the widget's
 *  own — a widget never opens another notation's twin */
export interface ModelRef extends ProcessRef {
  notation?: string;
}

/** the save tools' conflict shape (mcp.ts wraps the use-case result — the
 *  conflict is a retryable RESULT, not an error) */
export interface SaveConflict {
  ok: false;
  conflict: true;
  path: string;
  /** re-derive the edit against this and retry with the fresh baseVersion;
   *  absent from designIQ local's conflict near the size cap
   *  (LocalSaveConflictWire): read it with getModelContent */
  currentContent?: string;
  baseVersion: string;
  message: string;
}

export type SaveResult = ({ ok: true } & PutContentResultWire & Pick<LocalSaveResultWire, "omitted">) | SaveConflict;
// PutContentResultWire.errors carries ERROR findings on lint:"warn" saves; designIQ local near the size cap
// lists the first ones only and counts the rest (LocalSaveResultWire.omitted)

/** the host-injected marker (mcp.ts replaces it); a raw marker means the file
 *  is served outside the Live Host (dev preview) — default to editable, with
 *  this very origin as the deep-link base (the dev server serves the SPA too).
 *  A parsed payload WITHOUT publicUrl (older Live Host) keeps it absent — the
 *  "Open in designIQ" button hides rather than dead-link. */
export function bootConfig(): BootConfig {
  return parseBootConfig((window as { DESIGNIQ_BOOT?: unknown }).DESIGNIQ_BOOT, window.location.origin);
}

/** bootConfig's rule on the raw marker value, each field taken only with its
 *  own type. A local boot (designIQ local) never has a deep-link base: there
 *  is no web app to open, and the sandbox origin would be a dead link. */
export function parseBootConfig(raw: unknown, origin: string): BootConfig {
  if (typeof raw === "string" && !raw.startsWith("__")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* fall through to the default */
    }
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const p = parsed as Record<string, unknown>;
      const local = p.local === true;
      return {
        readonly: p.readonly === true,
        ...(typeof p.publicUrl === "string" && !local ? { publicUrl: p.publicUrl } : {}),
        ...(typeof p.widgetKey === "string" && p.widgetKey !== "" ? { widgetKey: p.widgetKey } : {}),
        ...(local ? { local: true } : {}),
      };
    }
  }
  return { readonly: false, publicUrl: origin };
}

/** inline + fullscreen; NO auto-resize — the widget declares its inline
 *  height after connect and re-declares it only when the frame crosses 600px
 *  wide or returns to inline (core/host-context.ts planInlineHeight, spec
 *  §2.6); cards, toasts and panels float over the canvas instead of growing
 *  the frame. The boot's widget key (designIQ local) rides along on every
 *  app-only call this App makes. */
export function makeApp(boot?: Pick<BootConfig, "widgetKey">): App {
  const app = new App(
    { name: "designiq-modeler", version: "1.0.0" },
    { availableDisplayModes: ["inline", "fullscreen"] },
    { autoResize: false },
  );
  bindWidgetKey(app, boot?.widgetKey);
  return app;
}

/** the tools a designIQ local server registers with `visibility: ["app"]`:
 *  the host hides them from the model, and the server refuses a call without
 *  the widget key, because only they carry file text (ADR 0010), are the
 *  modeler's own "Open…" and "New …" (the next three), which the model has its
 *  own tools for, or read and move the record of what a modeler shows (the
 *  last two) */
export const APP_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "get_model_content",
  "save_model_content",
  "model_version",
  "get_decision_tests",
  "save_decision_tests",
  "widget_list_models",
  "widget_list_folder",
  "widget_create_model",
  "widget_modeler_state",
  "widget_modeler_moved",
]);

/** per App: the key its app-only calls carry. Never on another tool, whose
 *  arguments the host may show the model. */
const widgetKeys = new WeakMap<object, string>();

/** the key `app`'s app-only calls carry from now on; absent or empty: none
 *  (the Live Host's boot has no key) */
export function bindWidgetKey(app: object, key: string | undefined): void {
  if (key) widgetKeys.set(app, key);
  else widgetKeys.delete(app);
}

/** what a call may tell the SDK: how long it waits for the answer before it gives up (`timeout`, ms) */
export interface CallOptions {
  timeout?: number;
}

/** the server answered the call with its refusal (the result's `isError`), in its own words: told apart from a
 *  call that got no answer at all (no connection, the SDK's timeout), which throws any other error */
export class ToolRefusal extends Error {}

/** one tool call → parsed JSON payload; tool `isError` becomes a throw with
 *  the server's agent-readable message (the widget shows it verbatim) —
 *  decoding is the shared @designiq/mcp-kit codec, the inverse of the server's ok().
 *  The throw is a ToolRefusal, so a caller can tell the server's answer from no answer.
 *  `options` go to the SDK's request (its own 60 s timeout without them) */
async function call<T>(app: App, name: string, args: Record<string, unknown>, options?: CallOptions): Promise<T> {
  const widgetKey = APP_ONLY_TOOLS.has(name) ? widgetKeys.get(app) : undefined;
  const sent = widgetKey ? { ...args, widgetKey } : args;
  const result = await app.callServerTool({ name, arguments: sent }, options);
  try {
    return unwrapToolResult<T>(result, name);
  } catch (err) {
    throw result.isError && err instanceof Error ? new ToolRefusal(err.message) : err;
  }
}

// ── the widget core (core/widget.ts): the notation-generic tools ────────────

/** designIQ local's read arguments (LocalAppCallArgs without the key, which
 *  `call` adds): the root id once a read named it, else the folder the
 *  record or the open result names (`exactRoot`, read exactly) or the open
 *  call's root */
export type LocalContentRef = Omit<LocalAppCallArgs, "widgetKey">;

/** what a read answers the widget: the whole text and its version (the Live
 *  Host's answer keeps its `xml` alias) */
export type LoadedContent = Omit<LocalContentWire, "next">;

/** the live text + baseVersion of a model of ANY notation. designIQ local
 *  answers a text near the size cap in parts (LocalContentWire.next): each
 *  later part is asked for with `from`, in the folder of the first part's root
 *  id, and joined (readInParts, which starts over when the file changed in
 *  between). The Live Host answers it whole, in one call as before */
export const getModelContent = (app: App, ref: ModelRef | LocalContentRef): Promise<LoadedContent> =>
  readInParts<LocalContentWire>((from, first) =>
    call(
      app,
      "get_model_content",
      from === undefined || first === undefined
        ? { ...ref }
        : ({
            repo: first.repo,
            path: first.path,
            ...(ref.notation ? { notation: ref.notation } : {}),
            from,
          } satisfies Omit<LocalContentArgs, "widgetKey">),
    ),
  );

/** designIQ local: the file's current version, polled by the change probe
 *  (core/change-probe.ts); `baseVersion` is null when the file is gone */
export const modelVersion = (app: App, ref: { repo: string; path: string }): Promise<ModelVersionWire> =>
  call(app, "model_version", { repo: ref.repo, path: ref.path });

/** lint:"warn" — the widget autosaves like the live rooms do: findings inform,
 *  never block; the strict default stays for agent saves */
export const saveModelContent = (
  app: App,
  ref: { repo: string; path: string },
  content: string,
  baseVersion: string,
): Promise<SaveResult> =>
  call(app, "save_model_content", { repo: ref.repo, path: ref.path, content, baseVersion, lint: "warn" });

/** designIQ local: the models of one notation, or of every one, in the
 *  widget's folder, sorted by path (paths, notations and names; never text),
 *  for "Open…": at most 500, with `more` counting the rest, narrowed by the
 *  filter's text as `query`. The root id once a read named it, else the open
 *  call's root, as on a read */
export const widgetListModels = (
  app: App,
  ref: Omit<WidgetListModelsArgs, "widgetKey">,
): Promise<WidgetListModelsWire> => call(app, "widget_list_models", { ...ref });

/** how long a hand-off's ui/message may wait for its answer: the host may hold the request while it asks the
 *  user to approve the message, and the SDK's own 60 s would end it first and say "Request timed out" although the
 *  message still goes through. Ten minutes; "Ask the assistant" keeps the SDK's timeout */
export const HAND_OFF_TIMEOUT_MS = 600_000;

/** designIQ local: ask Claude, as the user, to open a model of another
 *  notation in its own modeler (ui/message; the text is core/switch.ts
 *  handOffText, a path and never a file's text), waiting up to
 *  HAND_OFF_TIMEOUT_MS for the user's approval. Sent whether or not the host
 *  declares the message capability, as Implement on a todo is: a host that
 *  cannot take it refuses (isError) or fails, and the widget says so */
export const askAssistant = (app: App, text: string): Promise<{ isError?: boolean }> =>
  app.sendMessage({ role: "user", content: [{ type: "text", text }] }, { timeout: HAND_OFF_TIMEOUT_MS });

/** designIQ local: one folder of the widget's models folder for the "Open…"
 *  tree, the models folder itself without `folder`: its folders with how many
 *  models each holds, then its models of every notation (paths, notations and
 *  names; never text), within the list's caps. Addressed as widgetListModels */
export const widgetListFolder = (app: App, ref: Omit<WidgetListFolderArgs, "widgetKey">): Promise<WidgetFolderWire> =>
  call(app, "widget_list_folder", { ...ref });

/** designIQ local: a new model of a notation a designIQ modeler opens (the
 *  widget's own or another the user chose), from the blank template
 *  create_model writes, never over a file, for "New …"; a refusal throws with
 *  the server's words */
export const widgetCreateModel = (
  app: App,
  ref: Omit<WidgetCreateModelArgs, "widgetKey">,
): Promise<WidgetCreateModelWire> => call(app, "widget_create_model", { ...ref });

/** designIQ local: what the modeler the open result named showed last, from the record designIQ keeps on this
 *  computer (paths, its folder and that folder's root id), or `known: false`. `options.timeout`: how long the
 *  widget waits before it opens what Claude opened instead (core/restore.ts STATE_TIMEOUT_MS) */
export const widgetModelerState = (
  app: App,
  ref: Omit<WidgetModelerStateArgs, "widgetKey">,
  options?: CallOptions,
): Promise<WidgetModelerStateWire> => call(app, "widget_modeler_state", { ...ref }, options);

/** designIQ local: the model this modeler shows now and how it got there (its first landing, an open, Back), kept
 *  in the record of the modeler id; answers the record as widgetModelerState does, or throws with the server's
 *  refusal (core/modeler-memory.ts drops the id on one that says the record is not this modeler's) */
export const widgetModelerMoved = (
  app: App,
  ref: Omit<WidgetModelerMovedArgs, "widgetKey">,
): Promise<WidgetModelerStateWire> => call(app, "widget_modeler_moved", { ...ref });

/** the most a designIQ local save report may hold, in UTF-8 bytes */
export const SAVE_REPORT_MAX_BYTES = 1024;

const encoder = new TextEncoder();
const utf8Bytes = (text: string): number => encoder.encode(text).length;

/** `path` between backticks, when a message may quote it as it is (quotablePath in core/local.ts, which refuses the
 *  backtick, so nothing in it ends the quote) and it takes at most `room` bytes so; else undefined, never a cleaned
 *  or a cut path, which would name another file */
function quoted(path: string | undefined, room: number): string | undefined {
  if (path === undefined || !quotablePath(path)) return undefined;
  const quote = `\`${path}\``;
  return utf8Bytes(quote) <= room ? quote : undefined;
}

/** what a report says when the path cannot go in it as it is */
const UNQUOTED = " Its exact path cannot be quoted here.";

/** what the model hears after a landed save (ui/update-model-context): the
 *  Live Host's "User saved `<path>` in <repo> in the modeler widget.";
 *  designIQ local's the one line "User saved `<path>` in the modeler
 *  widget.", never longer than SAVE_REPORT_MAX_BYTES and never more than that
 *  line (ADR 0010: no file text, the model reads the change through
 *  get_outline). Either quotes the path by quotablePath; a path the line may
 *  not quote as it is, or (local) has no room for, is not written at all */
export function savedReport(doc: { repo: string; path: string }, local: boolean): string {
  if (!local) {
    const tail = ` in ${doc.repo} in the modeler widget.`;
    const path = quoted(doc.path, Number.POSITIVE_INFINITY);
    return path !== undefined ? `User saved ${path}${tail}` : `User saved a model${tail}${UNQUOTED}`;
  }
  const head = "User saved ";
  const tail = " in the modeler widget.";
  const path = quoted(doc.path, SAVE_REPORT_MAX_BYTES - utf8Bytes(head + tail));
  return path !== undefined ? `${head}${path}${tail}` : `${head}a model${tail}${UNQUOTED}`;
}

/** tell the model a save landed — it re-reads instead of trusting stale text */
export const reportSaved = (app: App, doc: { repo: string; path: string }, local: boolean): void =>
  void app.updateModelContext({ content: [{ type: "text", text: savedReport(doc, local) }] });

/**
 * What the model hears after the user opened another model or created one
 * in designIQ local's modeler (ui/update-model-context, as the save report):
 * one line, "The user opened `<path>` in the designIQ modeler, in the folder
 * `<root>`.", never longer than SAVE_REPORT_MAX_BYTES. The path and the
 * folder only, each between backticks by the one rule of a quoted path, or
 * not at all: no root id, no model name and no word of the file, so the model
 * reads the model through its own tools (get_outline). The path comes first;
 * a folder the rest of the line has no room for is left out.
 */
export function switchReport(kind: "opened" | "created", doc: { path: string; root?: string }): string {
  const head = `The user ${kind} `;
  const verb = " in the designIQ modeler";
  const path = quoted(doc.path, SAVE_REPORT_MAX_BYTES - utf8Bytes(`${head}${verb}.`));
  const line = `${head}${path ?? "a model"}${verb}`;
  const end = path !== undefined ? "." : `.${UNQUOTED}`;
  const root = quoted(doc.root, SAVE_REPORT_MAX_BYTES - utf8Bytes(`${line}, in the folder ${end}`));
  return root !== undefined ? `${line}, in the folder ${root}${end}` : `${line}${end}`;
}

/** tell the model which model the widget shows now (designIQ local's Open…, New <noun>…, Back and origin line) */
export const reportSwitch = (app: App, kind: "opened" | "created", doc: { path: string; root?: string }): void =>
  void app.updateModelContext({ content: [{ type: "text", text: switchReport(kind, doc) }] });

// ── DMN decision checks (the decision widget's Checks card) ─────────────────
// The wire shapes below are the LIB's own types (@designiq/decisions, isomorphic —
// the widget runs the very same module the Live Host answers with), so a server
// change breaks the build here instead of drifting silently. Only the tool
// envelope (`exists`, `path`) is local: it belongs to mcp.ts, not to the suite.

/** one case of `<decision>.tests.yaml` */
export type DecisionTestCase = TestCase;
export type CaseOutcomeWire = CaseOutcome;
export type SuiteRunWire = SuiteOutcome;

export interface StoredTestsWire {
  exists: boolean;
  path: string;
  baseVersion?: string;
  suite?: TestSuite;
}

export const runDecisionTests = (app: App, ref: ProcessRef): Promise<SuiteRunWire> =>
  call(app, "run_decision_tests", { repo: ref.repo, path: ref.path });

export const getDecisionTests = (app: App, ref: ProcessRef): Promise<StoredTestsWire> =>
  call(app, "get_decision_tests", { repo: ref.repo, path: ref.path });

/** write the suite; `record` freezes the current behaviour of cases without an
 *  expectation: how "capture this scenario as a test" and "Update to today's
 *  result" are implemented. A landed save answers the run of the saved suite
 *  (`outcome`; designIQ local cuts its lists to one message, so a case may be
 *  missing there) */
export const saveDecisionTests = (
  app: App,
  ref: ProcessRef,
  cases: DecisionTestCase[],
  opts: { baseVersion?: string; record?: boolean } = {},
): Promise<{ ok?: boolean; conflict?: true; path: string; baseVersion: string; outcome?: SuiteRunWire }> =>
  call(app, "save_decision_tests", { repo: ref.repo, path: ref.path, cases, ...opts });

/** the stored decision's static analysis (broken FEEL, rules that never fire,
 *  hit-policy breaks …) — the Checks card's Findings section; `path` /
 *  `baseVersion` name the version it analysed */
export type DecisionAnalysisWire = DecisionAnalysis & { path: string | null; baseVersion?: string };

export const analyzeDecision = (app: App, ref: ProcessRef): Promise<DecisionAnalysisWire> =>
  call(app, "analyze_decision", { repo: ref.repo, path: ref.path });

export interface WsTicket {
  ticket: string;
  url: string;
  room: string;
  expiresInSeconds: number;
  /** the presence the widget announces once live (core/live.ts) */
  user?: { name: string; color: string };
}

/** single-use ticket for the live Yjs connection — write-gated at mint time */
export const mintWsTicket = (app: App, ref: ProcessRef): Promise<WsTicket> =>
  call(app, "mint_ws_ticket", { repo: ref.repo, path: ref.path });

// ── todos (model-anchored work items in the repo's own tracker) ──────────────

/** the SDK answers an unregistered tool with "Tool <name> not found" — that is
 *  a MISSING CAPABILITY (no tracker configured, or the read-only surface), not
 *  a failure to report. The predicate is the shared @designiq/mcp-kit one. */
export { isMissingTool } from "@designiq/mcp-kit";

/** OPEN todos of ONE process (the widget always scopes to the open document) */
export const listTodos = (app: App, ref: ProcessRef): Promise<{ todos: TodoWire[] }> =>
  call(app, "list_todos", { repo: ref.repo, path: ref.path });

/** the forms a todo can be filed with in this repo */
export const listTodoTypes = (app: App, repo: string): Promise<{ types: TodoType[] }> =>
  call(app, "list_todo_types", { repo });

export interface CreateTodoInput {
  title: string;
  body?: string;
  /** a type id from listTodoTypes — omitted: the built-in `Todo` */
  type?: string;
  fields?: TodoFieldValues;
  /** canvas selection at submit time — empty ⇒ a process-level todo */
  elements: TodoElementWire[];
}

export const createTodo = (app: App, ref: ProcessRef, input: CreateTodoInput): Promise<{ todo: TodoWire }> =>
  call(app, "create_todo", { repo: ref.repo, path: ref.path, ...input });

export const closeTodo = (app: App, repo: string, todoId: string): Promise<{ ok: true }> =>
  call(app, "close_todo", { repo, todoId });

/** newest widget instance wins: every boot broadcasts; older instances for the
 *  same doc disable themselves (all app iframes of a connector share an origin).
 *  Returns the release — a re-claiming widget MUST release its previous claim
 *  first, or its own broadcast supersedes itself. */
export function claimDocument(key: string, onSuperseded: () => void): () => void {
  // FROZEN like MOVED_NOTICE: a widget mounted in a chat before an upgrade keeps
  // running old code, and only a shared channel name lets the newer one stop it
  const channel = new BroadcastChannel(`bpmiq-modeler:${key}`); // legacy-name-ok: widgets across an upgrade
  const stamp = Date.now() + Math.random();
  channel.postMessage(stamp);
  channel.onmessage = (e: MessageEvent<number>) => {
    if (e.data !== stamp) onSuperseded();
  };
  return () => channel.close();
}
