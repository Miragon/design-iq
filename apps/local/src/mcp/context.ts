/**
 * What every tool registration of designIQ local gets: the server's dependencies
 * (built by src/server.ts, the composition root), the per-process folder state and
 * the helpers every tool shares: the repository a model-visible call acts on, the
 * repository a widget's call acts on, the client's declared capabilities.
 */
import type { BpmnEngineRunner } from "@designiq/model-engines";
import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";

import type { RepoContext } from "../application/context.ts";
import type { FolderEnv, FolderProbe, FolderState, Kind, Via } from "../domain/folder.ts";
import { usable } from "../domain/folder.ts";
import { Refusal } from "../domain/refusal.ts";
import type { ContentStore } from "../ports/content-store.ts";
import type { RepoInit } from "../ports/repo-init.ts";
import type { Log } from "./errors.ts";

/** the widgets and the key of the mcpb kind */
export interface WidgetDeps {
  /** the folder the widget files came from; undefined when none was found */
  readonly dir: string | undefined;
  /** file name (WIDGET_FILES) → its HTML, for the files found */
  readonly html: ReadonlyMap<string, string>;
  /** the widget key (64 hex), injected into the widget HTML, never in a result or the log */
  readonly key: string;
  /** whether the key outlives the process (kept in its file) or not */
  readonly keyKept: boolean;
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
}

export interface ServerDeps {
  readonly kind: Kind;
  /** the package version (serverInfo, the key's rotation) */
  readonly version: string;
  readonly env: FolderEnv;
  readonly probe: FolderProbe;
  readonly store: ContentStore;
  readonly repoInit: RepoInit;
  /**
   * The process's one BPMN engine (bpmn-cli in a worker thread, @designiq/model-engines
   * BpmnEngine): get_outline, edit_model and layout_model on a BPMN process run on it.
   * Its worker starts with the first BPMN call; src/server.ts ends it on exit.
   */
  readonly bpmnEngine: BpmnEngineRunner;
  /** the mcpb kind's widgets and key; absent in the plugin kind, which registers neither */
  readonly widgets?: WidgetDeps;
  /** one line on stderr, prefixed */
  readonly log: Log;
  /** DESIGNIQ_DEBUG: an unexpected error's stack goes to stderr too */
  readonly debug?: boolean;
  readonly runtime: RuntimeFacts;
  /** the roots/list timeout (tests) */
  readonly rootsTimeoutMs?: number;
}

/** the repository a model-visible call acts on */
export interface ResolvedRepo {
  readonly ctx: RepoContext;
  /** how its folder was chosen */
  readonly via: Via;
  /** the client offered roots and the repository lies outside all of them */
  readonly outsideRoots: boolean;
}

export interface ToolContext {
  readonly server: McpServer;
  readonly deps: ServerDeps;
  readonly folders: FolderState;
  /**
   * The repository of a model-visible call: `root`, then the use_folder pin, then
   * detection. `write` applies the write rules of FolderState.resolve; a write to a
   * repository outside the client's roots is confirmed by the user through
   * elicitation where the client offers it, else needs `root`.
   */
  repoFor(tool: string, req: { root?: string; write?: boolean }): Promise<ResolvedRepo>;
  /** the repository of a widget's call: the root id it loaded from, else (its first read) `root` or the folder in use */
  widgetRepo(tool: string, req: { repo?: string; root?: string; write?: boolean }): Promise<RepoContext>;
  /** the client declared the MCP Apps extension with the widgets' mime type */
  uiDeclared(): boolean;
  /** the client declared form elicitation */
  canElicit(): boolean;
  /** asks the user a yes-or-no question through elicitation; false when declined, cancelled or not offered */
  confirm(message: string, label: string): Promise<boolean>;
}

export function createToolContext(server: McpServer, deps: ServerDeps, folders: FolderState): ToolContext {
  const open = (root: string, id: string): RepoContext => ({ store: deps.store, repo: deps.store.open(root), id });

  const canElicit = (): boolean => {
    const elicitation = server.server.getClientCapabilities()?.elicitation as { form?: unknown } | undefined;
    // a bare `elicitation: {}` is form support (the capability before modes existed)
    return elicitation !== undefined && (elicitation.form !== undefined || Object.keys(elicitation).length === 0);
  };

  const confirm = async (message: string, label: string): Promise<boolean> => {
    if (!canElicit()) return false;
    const answer = await server.server.elicitInput({
      mode: "form",
      message,
      requestedSchema: {
        type: "object",
        properties: { confirm: { type: "boolean", title: label, default: false } },
        required: ["confirm"],
      },
    });
    return answer.action === "accept" && (answer.content as { confirm?: unknown } | undefined)?.confirm === true;
  };

  return {
    server,
    deps,
    folders,
    async repoFor(tool, req) {
      let answer = await folders.resolve({ root: req.root, write: req.write, trigger: tool });
      if (!answer.ok && answer.code === "folder/outside-roots" && canElicit()) {
        const read = await folders.resolve({ trigger: tool });
        if (
          read.ok &&
          (await confirm(
            `designIQ wants to write to ${read.root}, which lies outside the folders this conversation offered. Allow it?`,
            `Write to ${read.root}`,
          ))
        ) {
          answer = await folders.resolve({ root: read.root, write: true, trigger: tool });
        } else if (read.ok) {
          throw new Refusal("folder/declined", `The user did not allow writing to ${read.root}; nothing was written.`);
        }
      }
      if (!answer.ok) throw new Refusal(answer.code, answer.message);
      return { ctx: open(answer.root, answer.id), via: answer.via, outsideRoots: answer.outsideRoots };
    },
    async widgetRepo(tool, req) {
      if (req.write && usable(req.repo) === undefined) {
        throw new Refusal(
          "folder/repo-required",
          `${tool} needs the modeler's folder (the repo of its first read); open the model again.`,
        );
      }
      const answer = await folders.resolveForWidget({ repo: req.repo, root: req.root });
      if (!answer.ok) throw new Refusal(answer.code, answer.message);
      return open(answer.root, answer.id);
    },
    uiDeclared() {
      const mimeTypes: unknown = getUiCapability(server.server.getClientCapabilities())?.mimeTypes;
      return Array.isArray(mimeTypes) && mimeTypes.includes(RESOURCE_MIME_TYPE);
    },
    canElicit,
    confirm,
  };
}
