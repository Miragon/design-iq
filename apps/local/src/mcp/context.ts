/**
 * What every tool registration of designIQ local gets: the server's dependencies
 * (built by src/server.ts, the composition root), the per-process folder state and
 * the helpers every tool shares: the repository a model-visible call acts on, the
 * repository a widget's call acts on, the client's declared capabilities.
 */
import type { BpmnEngineRunner, ChangeRunner, EngineRegistry } from "@designiq/model-engines";
import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";

import { AgentPresence } from "../application/agent-presence.ts";
import type { RepoContext } from "../application/context.ts";
import type { IdsReader } from "../application/outline-ids.ts";
import type { BuildFacts } from "../domain/build.ts";
import {
  type Confirmation,
  FORM_TIMEOUT_MS,
  FORM_UNSEEN_UNDER_MS,
  type FormReply,
  judgeForm,
  NO_FORMS,
  noWords,
  UNSEEN_BEFORE,
  unseenWords,
} from "../domain/confirmation.ts";
import type { FolderAnswer, FolderEnv, FolderPlaces, FolderProbe, FolderState, Kind, Via } from "../domain/folder.ts";
import { usable } from "../domain/folder.ts";
import { Refusal } from "../domain/refusal.ts";
import type { AgentRecords } from "../ports/agent-records.ts";
import type { ContentStore } from "../ports/content-store.ts";
import type { DecisionReader } from "../ports/decision-reader.ts";
import type { ImportSource } from "../ports/import-source.ts";
import type { Modelers } from "../ports/modelers.ts";
import type { RepoInit } from "../ports/repo-init.ts";
import { errorCode, type Log } from "./errors.ts";

/** the modeler widget and the key of the mcpb kind */
export interface WidgetDeps {
  /** the folder the widget file came from; undefined when it was not found */
  readonly dir: string | undefined;
  /** file name (LOCAL_WIDGET.file) → its HTML, when it was found */
  readonly html: ReadonlyMap<string, string>;
  /** the widget key (64 hex), injected into the widget HTML, never in a result or the log */
  readonly key: string;
  /** whether the key outlives the process (kept in its file) or not */
  readonly keyKept: boolean;
  /** what guards the kept key file where it has no mode 0600 (Windows: the user profile), for whereami */
  readonly keyGuard?: string;
  /** compares a call's widgetKey with the key in constant time */
  matches(given: unknown): boolean;
  /** rotate-key wrote another key since this process started: the key it serves is revoked until a restart */
  rotated?(): boolean;
}

/** what whereami shows of the process: no values but paths and names */
export interface RuntimeFacts {
  readonly pid: number;
  readonly node: string;
  readonly platform: string;
  readonly startedAt: string;
  /** how the kind was chosen ("--kind mcpb", "default") */
  readonly kindSource: string;
  /** the names (never the values) of the DESIGNIQ_*, CLAUDE_* and MCP_* variables set */
  readonly envNames: readonly string[];
  /** the commit the bundle was built from, or that it runs from source (domain/build.ts) */
  readonly build: BuildFacts;
}

export interface ServerDeps {
  readonly kind: Kind;
  /** the package version (serverInfo, the key's rotation) */
  readonly version: string;
  readonly env: FolderEnv;
  readonly probe: FolderProbe;
  /**
   * The designIQ workspace and the recent folders (domain/places.ts, ports/recents.ts),
   * which the start answer offers and rule e reads; without them it offers neither.
   */
  readonly places?: FolderPlaces;
  readonly store: ContentStore;
  readonly repoInit: RepoInit;
  /** import_model's source side: a file anywhere on this computer, read once, never written */
  readonly importSource: ImportSource;
  /**
   * The model engines. `bpmn`: the process's one BPMN engine (bpmn-cli in a worker
   * thread, @designiq/model-engines BpmnEngine): get_outline, edit_model and
   * layout_model on a BPMN process run on it; its worker starts with the first BPMN
   * call, and src/server.ts ends it on exit. `runner`: where the registered engines
   * of the other notations and their gate run (src/server.ts: the change worker,
   * @designiq/model-engines WorkerRunner, a worker thread that runs the shipped
   * registry; a test: an InlineRunner over its own). `registry`: the engines
   * edit_model, layout_model and describe_operations know, the shipped
   * @designiq/model-engines/engines ENGINES unless a test hands in its own.
   */
  readonly engines: {
    readonly bpmn: BpmnEngineRunner;
    readonly runner: ChangeRunner;
    readonly registry?: EngineRegistry;
  };
  /**
   * Where a large text's outline ids are read (application/outline-ids.ts idsReader; src/server.ts: the store's
   * worker); without it, every text's on the server's thread
   */
  readonly outlineIds?: IdsReader;
  /**
   * Where a stored decision is read for the decision tools: its view and its analysis
   * (src/server.ts: the change worker that runs the store's save gate, off this
   * thread); on this thread without one (a test)
   */
  readonly decisions?: DecisionReader;
  /** the mcpb kind's widgets and key; absent in the plugin kind, which registers neither */
  readonly widgets?: WidgetDeps;
  /**
   * The modelers' records (ports/modelers.ts), the mcpb kind's only: an open names a modeler
   * id and writes its record, the modeler's app-only calls read and move it, modeler_state
   * tells Claude what each modeler shows, and widget_list_folder's Recent is read from their
   * visits. Without them (the plugin kind, a test) no open names a modeler, none of those tools
   * is registered and Open… has no Recent.
   */
  readonly modelers?: Modelers;
  /**
   * The record of this process's agent (ports/agent-records.ts), which the modelers that have a model open read to
   * show where the agent works. Without it (no folder for it, a test) nothing is told to them.
   */
  readonly agentRecords?: AgentRecords;
  /** one line on stderr, prefixed */
  readonly log: Log;
  /** DESIGNIQ_DEBUG: an unexpected error's stack goes to stderr too */
  readonly debug?: boolean;
  readonly runtime: RuntimeFacts;
  /** the roots/list timeout (tests) */
  readonly rootsTimeoutMs?: number;
  /** the confirmation form's bounds (tests): FORM_TIMEOUT_MS and FORM_UNSEEN_UNDER_MS by default */
  readonly form?: { readonly timeoutMs?: number; readonly unseenUnderMs?: number };
  /** the clock modeler_state measures a modeler's age by (tests): the system's by default */
  readonly now?: () => Date;
}

/** the repository a model-visible call acts on */
export interface ResolvedRepo {
  readonly ctx: RepoContext;
  /** how its folder was chosen */
  readonly via: Via;
  /** the client offered roots and the repository lies outside all of them */
  readonly outsideRoots: boolean;
}

/** one yes-or-no question for the user's confirmation form */
export interface FormQuestion {
  /**
   * What the question is about, the same text whenever the same thing is asked
   * (`init_content_repo <folder>`, `write <repository>`): a person's no is kept under it.
   */
  readonly subject: string;
  readonly message: string;
  /** the box the user ticks to agree */
  readonly label: string;
}

/** a person's no in designIQ's form */
export type FormNo = Extract<Confirmation, { outcome: "no" }>;

export interface ToolContext {
  readonly server: McpServer;
  readonly deps: ServerDeps;
  readonly folders: FolderState;
  /**
   * The repository of a model-visible call: `root`, then the use_folder pin, then
   * detection. `write` applies the write rules of FolderState.resolve; a write to a
   * repository outside the client's roots is confirmed by the user in designIQ's
   * form where the client shows one (askUser), else needs `root`.
   */
  repoFor(tool: string, req: { root?: string; write?: boolean }): Promise<ResolvedRepo>;
  /** the repository of a widget's call: the root id it loaded from, else (its first read) the open result's folder
   *  (`exactRoot`), `root` or the folder in use */
  widgetRepo(
    tool: string,
    req: { repo?: string; root?: string; exactRoot?: string; write?: boolean },
  ): Promise<RepoContext>;
  /** the client declared the MCP Apps extension with the widgets' mime type */
  uiDeclared(): boolean;
  /** the client declared form elicitation */
  canElicit(): boolean;
  /**
   * Asks the user a yes-or-no question in a confirmation form (form elicitation) and
   * judges the answer (domain/confirmation.ts): a yes, a person's no, or unseen (no
   * forms declared, an answer too fast to be a person's, an error, no answer within
   * the bound). A person's no is kept per subject until a yes in the form
   * (declinedBefore). After an unseen form this process sends the client no other,
   * unless a person answered one of its forms before: that client shows them.
   */
  askUser(question: FormQuestion): Promise<Confirmation>;
  /**
   * The user's no to `subject` in designIQ's form, earlier in this process and not
   * yet followed by a yes there. A yes in the chat (`confirmed: true`, an explicit
   * `root`) does not override it, so where a later form on the subject goes unseen
   * the caller refuses instead of falling back to the chat.
   */
  declinedBefore(subject: string): FormNo | undefined;
}

/** what a folder refusal states as data: the candidates, the start answer's searched rules and offers */
export function refusalFacts(answer: Extract<FolderAnswer, { ok: false }>): Record<string, unknown> | undefined {
  const facts = { ...(answer.candidates ? { candidates: answer.candidates } : {}), ...(answer.facts ?? {}) };
  return Object.keys(facts).length > 0 ? facts : undefined;
}

export function createToolContext(server: McpServer, deps: ServerDeps, folders: FolderState): ToolContext {
  const open = (root: string, id: string): RepoContext => ({
    store: deps.store,
    repo: deps.store.open(root),
    id,
    ...(deps.outlineIds ? { ids: deps.outlineIds } : {}),
    ...(deps.decisions ? { decisions: deps.decisions } : {}),
  });
  const presence = deps.agentRecords
    ? new AgentPresence({ records: deps.agentRecords, client: () => server.server.getClientVersion() })
    : undefined;
  /** the context of a model-visible call: what it does is the agent's work */
  const openForAgent = (root: string, id: string): RepoContext => {
    const ctx = open(root, id);
    return presence ? { ...ctx, agent: presence.in(ctx.repo.root) } : ctx;
  };

  const canElicit = (): boolean => {
    const elicitation = server.server.getClientCapabilities()?.elicitation as { form?: unknown } | undefined;
    // a bare `elicitation: {}` is form support (the capability before modes existed)
    return elicitation !== undefined && (elicitation.form !== undefined || Object.keys(elicitation).length === 0);
  };

  const timeoutMs = deps.form?.timeoutMs ?? FORM_TIMEOUT_MS;
  const unseenUnderMs = deps.form?.unseenUnderMs ?? FORM_UNSEEN_UNDER_MS;
  /** set once a form went unseen while no person had answered one: the client shows none, another would only make the user wait */
  let unseenBefore = false;
  /** a person answered one of designIQ's forms in this process: this client shows them */
  let answered = false;
  /** a person's last no per subject, until a yes in the form on the same subject */
  const declined = new Map<string, FormNo>();

  const askUser = async ({ subject, message, label }: FormQuestion): Promise<Confirmation> => {
    if (!canElicit()) return NO_FORMS;
    if (unseenBefore) return UNSEEN_BEFORE;
    const started = performance.now();
    let reply: FormReply;
    try {
      // the request itself, not elicitInput: that refuses a bare `elicitation: {}`, which the spec reads as form
      // support; on timeout the SDK withdraws the form (notifications/cancelled)
      const answer = await server.server.request(
        {
          method: "elicitation/create",
          params: {
            mode: "form",
            message,
            requestedSchema: {
              type: "object",
              properties: { confirm: { type: "boolean", title: label, default: false } },
              required: ["confirm"],
            },
          },
        },
        { timeout: timeoutMs },
      );
      const ticked = (answer.content as { confirm?: unknown } | undefined)?.confirm === true;
      reply = { kind: "answer", action: answer.action, ticked, ms: performance.now() - started };
    } catch (e) {
      const ms = performance.now() - started;
      // a JSON-RPC error answer carries a number, the SDK's own errors a word: no message, which the client wrote
      const raw = (e as { code?: unknown } | null)?.code;
      const code = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : errorCode(e);
      reply = code === "REQUEST_TIMEOUT" ? { kind: "timeout", ms } : { kind: "error", code, ms };
    }
    const judged = judgeForm(reply, { timeoutMs, unseenUnderMs });
    deps.log(
      `confirmation form: ${judged.outcome}` +
        (reply.kind === "answer" ? ` (${reply.action} after ${Math.round(reply.ms)} ms)` : ` (${reply.kind})`),
    );
    if (judged.outcome === "unseen") {
      // a client that showed a person a form shows the next one too: this one was dismissed at once or not answered
      if (!answered) unseenBefore = true;
    } else {
      answered = true;
      if (judged.outcome === "no") declined.set(subject, judged);
      else declined.delete(subject);
    }
    return judged;
  };

  /**
   * A write to `root`, a repository outside the client's roots, asked in the form:
   * its yes lets the write through, a person's no refuses, and so does a form that
   * goes unseen after a person's no to this repository. Else, unseen, the chat's
   * route: `chat` itself when it is an answer (an explicit `root`), its refusal when not.
   */
  const allowWrite = async (tool: string, root: string, chat: FolderAnswer): Promise<FolderAnswer> => {
    const subject = `write ${root}`;
    const label = `Write to ${root}`;
    const about = `for writing to ${root}`;
    const form = await askUser({
      subject,
      message: `designIQ wants to write to ${root}, which lies outside the folders this conversation offered. Allow it?`,
      label,
    });
    if (form.outcome === "yes") return folders.resolve({ root, write: true, trigger: tool });
    if (form.outcome === "no") {
      throw new Refusal(
        "folder/declined",
        `${noWords(form, { about, label })}; nothing was written. Passing it as \`root\` does not override a no in ` +
          "the form; if the user changes their mind, the next write there asks in the form again.",
        undefined,
        { form },
      );
    }
    const earlier = declined.get(subject);
    if (earlier !== undefined) {
      throw new Refusal(
        "folder/declined",
        `${noWords(earlier, { about: `${about} earlier`, label })}, and no answer to this call's form counts as ` +
          "theirs. Passing it as `root` does not override a no in the form, so nothing was written. If the user " +
          "wants the write there, call again: only a yes in the form counts now.",
        undefined,
        { form, declinedBefore: earlier },
      );
    }
    // nobody saw the form: the route of a client without forms, `root` once the user agreed in the chat
    if (chat.ok) return chat;
    throw new Refusal(chat.code, `${chat.message} ${unseenWords(form)}`, undefined, { form });
  };

  return {
    server,
    deps,
    folders,
    async repoFor(tool, req) {
      let answer = await folders.resolve({ root: req.root, write: req.write, trigger: tool });
      if (!answer.ok && answer.code === "folder/outside-roots" && canElicit()) {
        const read = await folders.resolve({ trigger: tool });
        if (read.ok) answer = await allowWrite(tool, read.root, answer);
      } else if (req.write && answer.ok && answer.outsideRoots && declined.has(`write ${answer.root}`)) {
        // an explicit `root` is the chat's yes to a write outside the roots, which a person's no outweighs
        answer = await allowWrite(tool, answer.root, answer);
      }
      if (!answer.ok) throw new Refusal(answer.code, answer.message, undefined, refusalFacts(answer));
      return { ctx: openForAgent(answer.root, answer.id), via: answer.via, outsideRoots: answer.outsideRoots };
    },
    async widgetRepo(tool, req) {
      if (req.write && usable(req.repo) === undefined) {
        throw new Refusal(
          "folder/repo-required",
          `${tool} needs the modeler's folder (the repo of its first read); open the model again.`,
        );
      }
      const answer = await folders.resolveForWidget({ repo: req.repo, root: req.root, exactRoot: req.exactRoot });
      if (!answer.ok) throw new Refusal(answer.code, answer.message);
      return open(answer.root, answer.id);
    },
    uiDeclared() {
      const mimeTypes: unknown = getUiCapability(server.server.getClientCapabilities())?.mimeTypes;
      return Array.isArray(mimeTypes) && mimeTypes.includes(RESOURCE_MIME_TYPE);
    },
    canElicit,
    askUser,
    declinedBefore: (subject) => declined.get(subject),
  };
}
